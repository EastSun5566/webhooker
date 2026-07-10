import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, validateHeaderName, validateHeaderValue } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CreateSessionInput, Header, SessionEvent } from '@webhooker/contracts'
import WebSocket, { WebSocketServer } from 'ws'
import {
  HEARTBEAT_INTERVAL_MS,
  MAX_API_BODY_BYTES,
  MAX_RESPONSE_BODY_BYTES,
  MAX_RESPONSE_DELAY_MS,
  MAX_RESPONSE_HEADERS,
  MAX_WEBHOOK_BODY_BYTES,
  RESERVED_RESPONSE_HEADERS,
  SHUTDOWN_TIMEOUT_MS,
} from './constants.ts'
import { SessionStore } from './store.ts'

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const SESSION_PATTERN = new RegExp(`^/api/sessions/(${UUID_PATTERN})$`)
const REQUESTS_PATTERN = new RegExp(`^/api/sessions/(${UUID_PATTERN})/requests$`)
const REQUEST_PATTERN = new RegExp(`^/api/sessions/(${UUID_PATTERN})/requests/(${UUID_PATTERN})$`)
const EVENTS_PATTERN = new RegExp(`^/api/sessions/(${UUID_PATTERN})/events$`)
const WEBHOOK_PATTERN = new RegExp(`^/hook/(${UUID_PATTERN})(?:/(.*))?$`)

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

type HeartbeatWebSocket = WebSocket & { isAlive: boolean }

type ServerOptions = Readonly<{
  webRoot?: string
  host?: string
  log?: Pick<Console, 'error' | 'info'>
}>

export type WebhookerServer = Readonly<{
  store: SessionStore
  listen(port?: number): Promise<number>
  close(): Promise<void>
}>

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function createWebhookerServer(options: ServerOptions = {}): WebhookerServer {
  const store = new SessionStore()
  const log = options.log ?? console
  const host = options.host ?? '0.0.0.0'
  const webRoot = options.webRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist')
  const clients = new Map<string, Set<HeartbeatWebSocket>>()
  const webSockets = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  const server = createServer((request, response) => {
    handleRequest(request, response, store, clients, webRoot).catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy(error instanceof Error ? error : undefined)
        return
      }

      if (error instanceof HttpError) {
        writeJson(response, error.status, { error: error.message })
        return
      }

      log.error(error)
      writeJson(response, 500, { error: 'Internal server error' })
    })
  })

  server.on('upgrade', (request, socket, head) => {
    const pathname = getUrl(request).pathname
    const match = EVENTS_PATTERN.exec(pathname)
    const sessionId = match?.[1]

    if (!sessionId || !store.get(sessionId)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }

    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      registerWebSocket(webSocket as HeartbeatWebSocket, sessionId, clients, log)
    })
  })

  const heartbeat = setInterval(() => {
    for (const client of webSockets.clients as Set<HeartbeatWebSocket>) {
      if (!client.isAlive) {
        client.terminate()
        continue
      }

      client.isAlive = false
      client.ping()
    }
  }, HEARTBEAT_INTERVAL_MS)
  heartbeat.unref()

  return {
    store,
    async listen(port = 5566): Promise<number> {
      server.listen(port, host)
      await once(server, 'listening')
      const address = server.address()

      if (!address || typeof address === 'string') {
        throw new Error('Server did not bind to a TCP port')
      }

      return address.port
    },
    async close(): Promise<void> {
      clearInterval(heartbeat)

      for (const client of webSockets.clients) {
        client.close(1001, 'Server shutting down')
      }

      const forceClose = setTimeout(() => {
        for (const client of webSockets.clients) {
          client.terminate()
        }

        server.closeAllConnections()
      }, SHUTDOWN_TIMEOUT_MS)
      forceClose.unref()

      if (server.listening) {
        server.close()
        await once(server, 'close')
      }

      clearTimeout(forceClose)
      webSockets.close()
    },
  }
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  store: SessionStore,
  clients: Map<string, Set<HeartbeatWebSocket>>,
  webRoot: string,
): Promise<void> {
  const method = request.method ?? 'GET'
  const url = getUrl(request)

  if (url.pathname === '/healthz' && (method === 'GET' || method === 'HEAD')) {
    writeText(response, 200, method === 'HEAD' ? '' : 'OK')
    return
  }

  if (url.pathname === '/api/sessions' && method === 'POST') {
    const input = validateCreateSessionInput(await readJson(request))
    const result = store.create(input)

    if (result.evictedSessionId) {
      broadcast(clients, result.evictedSessionId, { type: 'session.deleted' })
      closeSessionClients(clients, result.evictedSessionId)
    }

    writeJson(response, 201, result.session)
    return
  }

  const sessionMatch = SESSION_PATTERN.exec(url.pathname)

  if (sessionMatch?.[1]) {
    const sessionId = sessionMatch[1]
    const session = store.get(sessionId)

    if (!session) {
      throw new HttpError(404, 'Session not found')
    }

    if (method === 'GET') {
      writeJson(response, 200, session)
      return
    }

    if (method === 'DELETE') {
      store.delete(sessionId)
      broadcast(clients, sessionId, { type: 'session.deleted' })
      closeSessionClients(clients, sessionId)
      writeEmpty(response, 204)
      return
    }
  }

  const requestsMatch = REQUESTS_PATTERN.exec(url.pathname)

  if (requestsMatch?.[1] && method === 'DELETE') {
    const sessionId = requestsMatch[1]

    if (!store.clearRequests(sessionId)) {
      throw new HttpError(404, 'Session not found')
    }

    broadcast(clients, sessionId, { type: 'requests.cleared' })
    writeEmpty(response, 204)
    return
  }

  const requestMatch = REQUEST_PATTERN.exec(url.pathname)

  if (requestMatch?.[1] && requestMatch[2] && method === 'DELETE') {
    const [sessionId, requestId] = [requestMatch[1], requestMatch[2]]

    if (!store.get(sessionId)) {
      throw new HttpError(404, 'Session not found')
    }

    if (!store.deleteRequest(sessionId, requestId)) {
      throw new HttpError(404, 'Request not found')
    }

    broadcast(clients, sessionId, { type: 'request.deleted', requestId })
    writeEmpty(response, 204)
    return
  }

  const webhookMatch = WEBHOOK_PATTERN.exec(url.pathname)

  if (webhookMatch?.[1]) {
    await handleWebhook(request, response, url, webhookMatch[1], webhookMatch[2] ?? '', store, clients)
    return
  }

  if (url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname.startsWith('/hook/')) {
    throw new HttpError(404, 'Not found')
  }

  await serveWeb(response, method, url.pathname, webRoot)
}

async function handleWebhook(
  incoming: IncomingMessage,
  response: ServerResponse,
  url: URL,
  sessionId: string,
  subpath: string,
  store: SessionStore,
  clients: Map<string, Set<HeartbeatWebSocket>>,
): Promise<void> {
  const session = store.get(sessionId)

  if (!session) {
    throw new HttpError(404, 'Session not found')
  }

  const body = await readBody(incoming, MAX_WEBHOOK_BODY_BYTES)

  if (!body) {
    throw new HttpError(413, 'Webhook body is too large')
  }

  const captured = store.capture(sessionId, {
    method: incoming.method ?? 'GET',
    path: `/${subpath}${url.search}`,
    headers: rawHeaders(incoming),
    bodyBase64: body.toString('base64'),
    size: body.byteLength,
    remoteAddress: incoming.socket.remoteAddress ?? 'unknown',
  })

  if (!captured) {
    throw new HttpError(404, 'Session not found')
  }

  if (captured.evictedRequestId) {
    broadcast(clients, sessionId, { type: 'request.deleted', requestId: captured.evictedRequestId })
  }

  broadcast(clients, sessionId, { type: 'request.created', request: captured.request })

  for (const header of session.response.headers) {
    response.appendHeader(header.name, header.value)
  }

  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Access-Control-Allow-Methods', '*')
  response.setHeader('Access-Control-Allow-Headers', '*')
  response.setHeader('X-Webhooker-Request-Id', captured.request.id)

  if (session.response.delayMs > 0) {
    await delay(session.response.delayMs, incoming)
  }

  response.statusCode = session.response.status

  if (incoming.method === 'HEAD' || session.response.status === 204 || session.response.status === 304) {
    response.end()
    return
  }

  response.end(session.response.body)
}

function validateCreateSessionInput(value: unknown): CreateSessionInput {
  if (!isObject(value)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }

  const { status, headers, body, delayMs } = value

  if (!Number.isInteger(status) || (status as number) < 200 || (status as number) > 599) {
    throw new HttpError(400, 'Status must be an integer between 200 and 599')
  }

  if (!Array.isArray(headers) || headers.length > MAX_RESPONSE_HEADERS) {
    throw new HttpError(400, `Headers must be an array with at most ${MAX_RESPONSE_HEADERS} entries`)
  }

  const validatedHeaders = headers.map(validateHeader)

  if (typeof body !== 'string' || Buffer.byteLength(body) > MAX_RESPONSE_BODY_BYTES) {
    throw new HttpError(400, `Response body must be at most ${MAX_RESPONSE_BODY_BYTES} UTF-8 bytes`)
  }

  if (!Number.isInteger(delayMs) || (delayMs as number) < 0 || (delayMs as number) > MAX_RESPONSE_DELAY_MS) {
    throw new HttpError(400, `Delay must be an integer between 0 and ${MAX_RESPONSE_DELAY_MS}`)
  }

  return { status: status as number, headers: validatedHeaders, body, delayMs: delayMs as number }
}

function validateHeader(value: unknown): Header {
  if (!isObject(value) || typeof value.name !== 'string' || typeof value.value !== 'string') {
    throw new HttpError(400, 'Each header must contain string name and value fields')
  }

  const name = value.name.trim()

  if (RESERVED_RESPONSE_HEADERS.has(name.toLowerCase())) {
    throw new HttpError(400, `Header ${name} is managed by Webhooker`)
  }

  try {
    validateHeaderName(name)
    validateHeaderValue(name, value.value)
  } catch {
    throw new HttpError(400, `Invalid response header: ${name || '(empty)'}`)
  }

  return { name, value: value.value }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const body = await readBody(request, MAX_API_BODY_BYTES)

  if (!body) {
    throw new HttpError(413, 'API request body is too large')
  }

  try {
    return JSON.parse(body.toString('utf8')) as unknown
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON')
  }
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Array<Buffer> = []
  let size = 0
  let tooLarge = false

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength

    if (size > limit) {
      tooLarge = true
      continue
    }

    chunks.push(buffer)
  }

  return tooLarge ? null : Buffer.concat(chunks, size)
}

function rawHeaders(request: IncomingMessage): Array<Header> {
  const headers: Array<Header> = []

  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    headers.push({ name: request.rawHeaders[index] ?? '', value: request.rawHeaders[index + 1] ?? '' })
  }

  return headers
}

function broadcast(clients: Map<string, Set<HeartbeatWebSocket>>, sessionId: string, event: SessionEvent): void {
  const message = JSON.stringify(event)

  for (const client of clients.get(sessionId) ?? []) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message)
    }
  }
}

function registerWebSocket(
  client: HeartbeatWebSocket,
  sessionId: string,
  clients: Map<string, Set<HeartbeatWebSocket>>,
  log: Pick<Console, 'error'>,
): void {
  client.isAlive = true
  client.on('pong', () => {
    client.isAlive = true
  })
  client.on('error', (error) => {
    log.error(error)
  })
  client.on('close', () => {
    const sessionClients = clients.get(sessionId)
    sessionClients?.delete(client)

    if (sessionClients?.size === 0) {
      clients.delete(sessionId)
    }
  })

  const sessionClients = clients.get(sessionId) ?? new Set<HeartbeatWebSocket>()
  sessionClients.add(client)
  clients.set(sessionId, sessionClients)
}

function closeSessionClients(clients: Map<string, Set<HeartbeatWebSocket>>, sessionId: string): void {
  for (const client of clients.get(sessionId) ?? []) {
    client.close(1000, 'Session deleted')
  }

  clients.delete(sessionId)
}

async function serveWeb(response: ServerResponse, method: string, pathname: string, webRoot: string): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new HttpError(404, 'Not found')
  }

  let relativePath: string

  try {
    relativePath = decodeURIComponent(pathname).replace(/^\/+/, '')
  } catch {
    throw new HttpError(400, 'Invalid URL path')
  }

  if (pathname === '/' || pathname.startsWith('/s/')) {
    relativePath = 'index.html'
  }

  const absoluteRoot = resolve(webRoot)
  const absolutePath = resolve(absoluteRoot, relativePath)

  if (absolutePath !== absoluteRoot && !absolutePath.startsWith(`${absoluteRoot}${sep}`)) {
    throw new HttpError(404, 'Not found')
  }

  try {
    const file = await stat(absolutePath)

    if (!file.isFile()) {
      throw new HttpError(404, 'Not found')
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error
    }

    const isAppRoute = pathname === '/' || pathname.startsWith('/s/')
    throw new HttpError(isAppRoute ? 503 : 404, isAppRoute ? 'Web app is not built' : 'Not found')
  }

  response.statusCode = 200
  response.setHeader('Content-Type', MIME_TYPES[extname(absolutePath)] ?? 'application/octet-stream')

  if (method === 'HEAD') {
    response.end()
    return
  }

  createReadStream(absolutePath).pipe(response)
}

function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(value))
}

function writeText(response: ServerResponse, status: number, value: string): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.end(value)
}

function writeEmpty(response: ServerResponse, status: number): void {
  response.statusCode = status
  response.end()
}

function getUrl(request: IncomingMessage): URL {
  return new URL(request.url ?? '/', 'http://webhooker.local')
}

function delay(milliseconds: number, request: IncomingMessage): Promise<void> {
  return new Promise((resolveDelay) => {
    const finish = (): void => {
      clearTimeout(timer)
      request.removeListener('aborted', finish)
      resolveDelay()
    }
    const timer = setTimeout(finish, milliseconds)
    request.once('aborted', finish)
  })
}
