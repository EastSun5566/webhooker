import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { request as requestHttp } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CreateSessionInput, Session, SessionEvent } from '@webhooker/contracts'
import WebSocket from 'ws'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { MAX_API_BODY_BYTES, MAX_WEBHOOK_BODY_BYTES } from './constants.ts'
import { createWebhookerServer, type WebhookerServer } from './server.ts'

const silentLog = { info: () => undefined, error: () => undefined }

describe('Webhooker server', () => {
  let app: WebhookerServer
  let baseUrl: string

  beforeEach(async () => {
    app = createWebhookerServer({
      webRoot: await mkdtemp(join(tmpdir(), 'webhooker-empty-web-')),
      host: '127.0.0.1',
      log: silentLog,
    })
    const port = await app.listen(0)
    baseUrl = `http://127.0.0.1:${port}`
  })

  afterEach(async () => {
    await app.close()
  })

  test('answers GET and HEAD health checks', async () => {
    const getResponse = await fetch(`${baseUrl}/healthz`)
    const headResponse = await fetch(`${baseUrl}/healthz`, { method: 'HEAD' })

    expect(getResponse.status).toBe(200)
    expect(await getResponse.text()).toBe('OK')
    expect(headResponse.status).toBe(200)
    expect(await headResponse.text()).toBe('')
  })

  test('creates a session and captures an arbitrary webhook request', async () => {
    const session = await createSession(baseUrl, {
      status: 202,
      headers: [{ name: 'X-Custom', value: 'accepted' }],
      body: 'received',
      delayMs: 0,
    })
    const webhookResponse = await fetch(`${baseUrl}/hook/${session.id}/orders?source=test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array([0, 1, 2, 255]),
    })

    expect(webhookResponse.status).toBe(202)
    expect(webhookResponse.headers.get('x-custom')).toBe('accepted')
    expect(webhookResponse.headers.get('access-control-allow-origin')).toBe('*')
    expect(webhookResponse.headers.get('x-webhooker-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    expect(await webhookResponse.text()).toBe('received')

    const storedResponse = await fetch(`${baseUrl}/api/sessions/${session.id}`)
    const stored = (await storedResponse.json()) as Session

    expect(stored.requests).toHaveLength(1)
    expect(stored.requests[0]).toMatchObject({
      method: 'POST',
      path: '/orders?source=test',
      bodyBase64: 'AAEC/w==',
      size: 4,
    })
  })

  test('preserves encoded paths, queries, and duplicate raw headers', async () => {
    const session = await createSession(baseUrl)
    await sendRawRequest(`${baseUrl}/hook/${session.id}/orders%2Fpending?source=a%2Fb`, [
      'X-Sequence',
      'first',
      'X-Other',
      'middle',
      'X-Sequence',
      'last',
    ])

    const stored = (await (await fetch(`${baseUrl}/api/sessions/${session.id}`)).json()) as Session
    const captured = stored.requests[0]

    expect(captured?.path).toBe('/orders%2Fpending?source=a%2Fb')
    expect(captured?.headers.filter((header) => header.name.toLowerCase() === 'x-sequence')).toEqual([
      { name: 'X-Sequence', value: 'first' },
      { name: 'X-Sequence', value: 'last' },
    ])
  })

  test.each([
    {
      name: 'status below range',
      input: { status: 199, headers: [], body: '', delayMs: 0 },
      error: 'Status must be an integer between 200 and 599',
    },
    {
      name: 'reserved header',
      input: { status: 200, headers: [{ name: 'Content-Length', value: '1' }], body: '', delayMs: 0 },
      error: 'Header Content-Length is managed by Webhooker',
    },
    {
      name: 'delay above range',
      input: { status: 200, headers: [], body: '', delayMs: 30_001 },
      error: 'Delay must be an integer between 0 and 30000',
    },
  ])('rejects invalid session input: $name', async ({ input, error }) => {
    const response = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error })
  })

  test('rejects malformed and oversized API request bodies', async () => {
    const malformed = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    })
    const oversized = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.alloc(MAX_API_BODY_BYTES + 1),
    })

    expect(malformed.status).toBe(400)
    await expect(malformed.json()).resolves.toEqual({ error: 'Request body must be valid JSON' })
    expect(oversized.status).toBe(413)
    await expect(oversized.json()).resolves.toEqual({ error: 'API request body is too large' })
  })

  test('rejects an oversized webhook without storing it', async () => {
    const session = await createSession(baseUrl)
    const response = await fetch(`${baseUrl}/hook/${session.id}`, {
      method: 'POST',
      body: Buffer.alloc(MAX_WEBHOOK_BODY_BYTES + 1),
    })

    expect(response.status).toBe(413)

    const stored = (await (await fetch(`${baseUrl}/api/sessions/${session.id}`)).json()) as Session
    expect(stored.requests).toEqual([])
  })

  test.each([
    { method: 'HEAD', status: 200 },
    { method: 'POST', status: 204 },
    { method: 'POST', status: 304 },
  ])('does not return a body for $method with status $status', async ({ method, status }) => {
    const session = await createSession(baseUrl, { status, headers: [], body: 'must not be returned', delayMs: 0 })
    const response = await fetch(`${baseUrl}/hook/${session.id}`, { method })

    expect(response.status).toBe(status)
    expect(await response.text()).toBe('')

    const stored = (await (await fetch(`${baseUrl}/api/sessions/${session.id}`)).json()) as Session
    expect(stored.requests).toHaveLength(1)
    expect(stored.requests[0]?.method).toBe(method)
  })

  test('broadcasts create, delete, and clear events over WebSocket', async () => {
    const session = await createSession(baseUrl)
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + `/api/sessions/${session.id}/events`)
    await once(socket, 'open')

    const createdMessage = once(socket, 'message')
    await fetch(`${baseUrl}/hook/${session.id}/event`, { method: 'PUT', body: 'hello' })
    const [createdData] = await createdMessage
    const created = JSON.parse(createdData.toString()) as SessionEvent
    expect(created.type).toBe('request.created')

    if (created.type !== 'request.created') {
      throw new Error('Expected a request.created event')
    }

    const deletedMessage = once(socket, 'message')
    await fetch(`${baseUrl}/api/sessions/${session.id}/requests/${created.request.id}`, { method: 'DELETE' })
    const [deletedData] = await deletedMessage
    expect(JSON.parse(deletedData.toString())).toEqual({ type: 'request.deleted', requestId: created.request.id })

    const clearedMessage = once(socket, 'message')
    await fetch(`${baseUrl}/api/sessions/${session.id}/requests`, { method: 'DELETE' })
    const [clearedData] = await clearedMessage
    expect(JSON.parse(clearedData.toString())).toEqual({ type: 'requests.cleared' })

    socket.close()
  })

  test('broadcasts session deletion and closes subscribers', async () => {
    const session = await createSession(baseUrl)
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + `/api/sessions/${session.id}/events`)
    await once(socket, 'open')

    const deletedMessage = once(socket, 'message')
    const closed = once(socket, 'close')
    const response = await fetch(`${baseUrl}/api/sessions/${session.id}`, { method: 'DELETE' })
    const [message] = await deletedMessage

    expect(response.status).toBe(204)
    expect(JSON.parse(message.toString())).toEqual({ type: 'session.deleted' })
    await closed
    expect((await fetch(`${baseUrl}/api/sessions/${session.id}`)).status).toBe(404)
  })

  test('rejects invalid WebSocket upgrades', async () => {
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + '/api/sessions/not-a-session/events')
    const unexpectedResponse = once(socket, 'unexpected-response')
    const [, response] = await unexpectedResponse

    expect(response.statusCode).toBe(404)
    response.resume()
  })

  test('terminates WebSocket clients that do not answer heartbeat pings', async () => {
    await app.close()
    app = createWebhookerServer({
      webRoot: await mkdtemp(join(tmpdir(), 'webhooker-empty-web-')),
      host: '127.0.0.1',
      log: silentLog,
      heartbeatIntervalMs: 20,
    })
    const port = await app.listen(0)
    baseUrl = `http://127.0.0.1:${port}`

    const session = await createSession(baseUrl)
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + `/api/sessions/${session.id}/events`, {
      autoPong: false,
    })
    await once(socket, 'open')
    const [code] = await once(socket, 'close')

    expect(code).toBe(1006)
  })

  test('closes WebSocket clients during server shutdown', async () => {
    const session = await createSession(baseUrl)
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + `/api/sessions/${session.id}/events`)
    await once(socket, 'open')
    const closed = once(socket, 'close')

    await app.close()
    const [code, reason] = await closed

    expect(code).toBe(1001)
    expect(reason.toString()).toBe('Server shutting down')
  })

  test('serves the SPA only for app routes', async () => {
    const webRoot = await mkdtemp(join(tmpdir(), 'webhooker-web-'))
    await writeFile(join(webRoot, 'index.html'), '<!doctype html><title>Webhooker</title>')
    await writeFile(join(webRoot, 'app.css'), 'body { color: green; }')
    await app.close()
    app = createWebhookerServer({ webRoot, host: '127.0.0.1', log: silentLog })
    const port = await app.listen(0)
    baseUrl = `http://127.0.0.1:${port}`

    const appRoute = await fetch(`${baseUrl}/s/example/request-id`)
    const asset = await fetch(`${baseUrl}/app.css`)
    const incompleteAppRoute = await fetch(`${baseUrl}/s`)
    const missingApi = await fetch(`${baseUrl}/api/missing`)
    const missingHook = await fetch(`${baseUrl}/hook/missing`)

    expect(await appRoute.text()).toContain('<title>Webhooker</title>')
    expect(asset.headers.get('content-type')).toContain('text/css')
    expect(await asset.text()).toBe('body { color: green; }')
    expect(incompleteAppRoute.status).toBe(404)
    expect(missingApi.status).toBe(404)
    await expect(missingApi.json()).resolves.toEqual({ error: 'Not found' })
    expect(missingHook.status).toBe(404)
    await expect(missingHook.json()).resolves.toEqual({ error: 'Not found' })
  })

  test('returns 503 when the SPA build is unavailable', async () => {
    const response = await fetch(baseUrl)

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: 'Web app is not built' })
  })
})

async function createSession(
  baseUrl: string,
  input: CreateSessionInput = { status: 200, headers: [], body: '', delayMs: 0 },
): Promise<Session> {
  const response = await fetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  expect(response.status).toBe(201)

  return (await response.json()) as Session
}

function sendRawRequest(url: string, headers: Array<string>): Promise<void> {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = requestHttp(url, { method: 'POST', headers: ['Host', new URL(url).host, ...headers] }, (response) => {
      response.on('error', rejectRequest)
      response.on('end', () => {
        if (response.statusCode === 200) {
          resolveRequest()
          return
        }

        rejectRequest(new Error(`Raw request returned ${response.statusCode ?? 'an unknown status'}`))
      })
      response.resume()
    })
    request.on('error', rejectRequest)
    request.end()
  })
}
