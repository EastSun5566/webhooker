import { once } from 'node:events'
import { validateHeaderName, validateHeaderValue, type Server } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve, upgradeWebSocket, type HttpBindings, type WebSocketLike } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import type { CreateSessionInput, Header, Session, SessionEvent } from '@webhooker/contracts'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import type { WSContext } from 'hono/ws'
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

type HeartbeatWebSocket = WebSocket & { isAlive: boolean }
type SessionWebSocket = WSContext<WebSocketLike>
type AppEnv = {
  Bindings: HttpBindings
  Variables: {
    session: Session
  }
}

type ServerOptions = Readonly<{
  webRoot?: string
  host?: string
  log?: Pick<Console, 'error' | 'info'>
  heartbeatIntervalMs?: number
}>

export type WebhookerServer = Readonly<{
  store: SessionStore
  listen(port?: number): Promise<number>
  close(): Promise<void>
}>

export function createWebhookerServer(options: ServerOptions = {}): WebhookerServer {
  const store = new SessionStore()
  const log = options.log ?? console
  const host = options.host ?? '0.0.0.0'
  const webRoot = options.webRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist')
  const clients = new Map<string, Set<SessionWebSocket>>()
  const webSockets = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  const app = createApp(store, clients, webRoot, log)
  let server: Server | undefined
  let closed = false

  webSockets.on('connection', (client) => {
    registerHeartbeat(client as HeartbeatWebSocket)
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
  }, options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS)
  heartbeat.unref()

  return {
    store,
    async listen(port = 5566): Promise<number> {
      server = serve({ fetch: app.fetch, hostname: host, port, websocket: { server: webSockets } }) as Server
      await once(server, 'listening')
      const address = server.address()

      if (!address || typeof address === 'string') {
        throw new Error('Server did not bind to a TCP port')
      }

      return address.port
    },
    async close(): Promise<void> {
      if (closed) {
        return
      }

      closed = true
      clearInterval(heartbeat)

      for (const client of webSockets.clients) {
        client.close(1001, 'Server shutting down')
      }

      const forceClose = setTimeout(() => {
        for (const client of webSockets.clients) {
          client.terminate()
        }

        server?.closeAllConnections()
      }, SHUTDOWN_TIMEOUT_MS)
      forceClose.unref()

      if (server?.listening) {
        server.close()
        await once(server, 'close')
      } else {
        webSockets.close()
      }

      clearTimeout(forceClose)
    },
  }
}

function createApp(
  store: SessionStore,
  clients: Map<string, Set<SessionWebSocket>>,
  webRoot: string,
  log: Pick<Console, 'error'>,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>()
  const apiBodyLimit = bodyLimit({
    maxSize: MAX_API_BODY_BYTES,
    onError: (context) => context.json({ error: 'API request body is too large' }, 413),
  })
  const webhookBodyLimit = bodyLimit({
    maxSize: MAX_WEBHOOK_BODY_BYTES,
    onError: (context) => context.json({ error: 'Webhook body is too large' }, 413),
  })

  app.onError((error, context) => {
    if (error instanceof HTTPException) {
      return context.json({ error: error.message }, error.status)
    }

    log.error(error)
    return context.json({ error: 'Internal server error' }, 500)
  })
  app.notFound((context) => context.json({ error: 'Not found' }, 404))

  app.on(['GET', 'HEAD'], '/healthz', (context) => {
    const body = context.req.method === 'HEAD' ? null : 'OK'
    return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  })

  app.post('/api/sessions', apiBodyLimit, async (context) => {
    const input = validateCreateSessionInput(await readJson(context))
    const result = store.create(input)

    if (result.evictedSessionId) {
      broadcast(clients, result.evictedSessionId, { type: 'session.deleted' })
      closeSessionClients(clients, result.evictedSessionId)
    }

    return context.json(result.session, 201)
  })

  app.get('/api/sessions/:sessionId', (context) => {
    const session = getSession(context, store)
    return context.json(session)
  })

  app.delete('/api/sessions/:sessionId', (context) => {
    const sessionId = getSessionId(context)

    if (!store.get(sessionId)) {
      throw notFound('Session not found')
    }

    store.delete(sessionId)
    broadcast(clients, sessionId, { type: 'session.deleted' })
    closeSessionClients(clients, sessionId)
    return context.body(null, 204)
  })

  app.delete('/api/sessions/:sessionId/requests', (context) => {
    const sessionId = getSessionId(context)

    if (!store.clearRequests(sessionId)) {
      throw notFound('Session not found')
    }

    broadcast(clients, sessionId, { type: 'requests.cleared' })
    return context.body(null, 204)
  })

  app.delete('/api/sessions/:sessionId/requests/:requestId', (context) => {
    const sessionId = getSessionId(context)
    const requestId = getRequestId(context)

    if (!store.get(sessionId)) {
      throw notFound('Session not found')
    }

    if (!store.deleteRequest(sessionId, requestId)) {
      throw notFound('Request not found')
    }

    broadcast(clients, sessionId, { type: 'request.deleted', requestId })
    return context.body(null, 204)
  })

  app.get(
    '/api/sessions/:sessionId/events',
    async (context, next) => {
      if (context.req.header('upgrade')?.toLowerCase() !== 'websocket') {
        throw notFound('Not found')
      }

      const sessionId = getSessionId(context)

      if (!store.get(sessionId)) {
        throw notFound('Session not found')
      }

      await next()
    },
    upgradeWebSocket(
      (context) => {
        const sessionId = getSessionId(context)

        return {
          onOpen: (_event, client) => {
            registerSessionClient(client, sessionId, clients)
          },
          onClose: (_event, client) => {
            removeSessionClient(client, sessionId, clients)
          },
          onError: (event) => {
            log.error('error' in event ? event.error : event)
          },
        }
      },
      { onError: (error) => log.error(error) },
    ),
  )

  const requireWebhookSession: MiddlewareHandler<AppEnv> = async (context, next) => {
    context.set('session', getSession(context, store))
    await next()
  }
  const handleWebhook = createWebhookHandler(store, clients)

  app.all('/hook/:sessionId', requireWebhookSession, webhookBodyLimit, handleWebhook)
  app.all('/hook/:sessionId/*', requireWebhookSession, webhookBodyLimit, handleWebhook)

  app.all('/api', genericNotFound)
  app.all('/api/*', genericNotFound)
  app.all('/hook', genericNotFound)
  app.all('/hook/*', genericNotFound)

  const serveSpa = serveStatic<AppEnv>({ root: webRoot, path: 'index.html' })
  const appUnavailable = (): never => {
    throw new HTTPException(503, { message: 'Web app is not built' })
  }

  app.all('/s', genericNotFound)
  app.on(['GET', 'HEAD'], '/', validateStaticPath, serveSpa, appUnavailable)
  app.on(['GET', 'HEAD'], '/s/*', validateStaticPath, serveSpa, appUnavailable)
  app.on(['GET', 'HEAD'], '*', validateStaticPath, serveStatic<AppEnv>({ root: webRoot }))

  return app
}

function createWebhookHandler(
  store: SessionStore,
  clients: Map<string, Set<SessionWebSocket>>,
): MiddlewareHandler<AppEnv> {
  return async (context) => {
    const sessionId = getSessionId(context)
    const session = context.get('session')
    const incoming = context.env.incoming
    const body = Buffer.from(await context.req.arrayBuffer())
    const url = new URL(context.req.url)
    const hookPath = `/hook/${sessionId}`
    const relativePath = url.pathname.slice(hookPath.length) || '/'
    const captured = store.capture(sessionId, {
      method: context.req.method,
      path: `${relativePath}${url.search}`,
      headers: rawHeaders(incoming.rawHeaders),
      bodyBase64: body.toString('base64'),
      size: body.byteLength,
      remoteAddress: incoming.socket.remoteAddress ?? 'unknown',
    })

    if (!captured) {
      throw notFound('Session not found')
    }

    if (captured.evictedRequestId) {
      broadcast(clients, sessionId, { type: 'request.deleted', requestId: captured.evictedRequestId })
    }

    broadcast(clients, sessionId, { type: 'request.created', request: captured.request })

    const headers = new Headers()

    for (const header of session.response.headers) {
      headers.append(header.name, header.value)
    }

    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Access-Control-Allow-Methods', '*')
    headers.set('Access-Control-Allow-Headers', '*')
    headers.set('X-Webhooker-Request-Id', captured.request.id)

    if (session.response.delayMs > 0) {
      await delay(session.response.delayMs, incoming)
    }

    const hasBody = context.req.method !== 'HEAD' && session.response.status !== 204 && session.response.status !== 304
    return new Response(hasBody ? session.response.body : null, { status: session.response.status, headers })
  }
}

function getSession(context: Context<AppEnv>, store: SessionStore): Session {
  const session = store.get(getSessionId(context))

  if (!session) {
    throw notFound('Session not found')
  }

  return session
}

function getSessionId(context: Context<AppEnv>): string {
  return getUuidParam(context, 'sessionId')
}

function getRequestId(context: Context<AppEnv>): string {
  return getUuidParam(context, 'requestId')
}

function getUuidParam(context: Context<AppEnv>, name: string): string {
  const value = context.req.param(name)

  if (!value || !UUID_PATTERN.test(value)) {
    throw notFound('Not found')
  }

  return value
}

async function readJson(context: Context<AppEnv>): Promise<unknown> {
  try {
    return (await context.req.json()) as unknown
  } catch {
    throw new HTTPException(400, { message: 'Request body must be valid JSON' })
  }
}

function validateCreateSessionInput(value: unknown): CreateSessionInput {
  if (!isObject(value)) {
    throw new HTTPException(400, { message: 'Request body must be a JSON object' })
  }

  const { status, headers, body, delayMs } = value

  if (!Number.isInteger(status) || (status as number) < 200 || (status as number) > 599) {
    throw new HTTPException(400, { message: 'Status must be an integer between 200 and 599' })
  }

  if (!Array.isArray(headers) || headers.length > MAX_RESPONSE_HEADERS) {
    throw new HTTPException(400, {
      message: `Headers must be an array with at most ${MAX_RESPONSE_HEADERS} entries`,
    })
  }

  const validatedHeaders = headers.map(validateHeader)

  if (typeof body !== 'string' || Buffer.byteLength(body) > MAX_RESPONSE_BODY_BYTES) {
    throw new HTTPException(400, {
      message: `Response body must be at most ${MAX_RESPONSE_BODY_BYTES} UTF-8 bytes`,
    })
  }

  if (!Number.isInteger(delayMs) || (delayMs as number) < 0 || (delayMs as number) > MAX_RESPONSE_DELAY_MS) {
    throw new HTTPException(400, { message: `Delay must be an integer between 0 and ${MAX_RESPONSE_DELAY_MS}` })
  }

  return { status: status as number, headers: validatedHeaders, body, delayMs: delayMs as number }
}

function validateHeader(value: unknown): Header {
  if (!isObject(value) || typeof value.name !== 'string' || typeof value.value !== 'string') {
    throw new HTTPException(400, { message: 'Each header must contain string name and value fields' })
  }

  const name = value.name.trim()

  if (RESERVED_RESPONSE_HEADERS.has(name.toLowerCase())) {
    throw new HTTPException(400, { message: `Header ${name} is managed by Webhooker` })
  }

  try {
    validateHeaderName(name)
    validateHeaderValue(name, value.value)
  } catch {
    throw new HTTPException(400, { message: `Invalid response header: ${name || '(empty)'}` })
  }

  return { name, value: value.value }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rawHeaders(values: Array<string>): Array<Header> {
  const headers: Array<Header> = []

  for (let index = 0; index < values.length; index += 2) {
    headers.push({ name: values[index] ?? '', value: values[index + 1] ?? '' })
  }

  return headers
}

function broadcast(clients: Map<string, Set<SessionWebSocket>>, sessionId: string, event: SessionEvent): void {
  const message = JSON.stringify(event)

  for (const client of clients.get(sessionId) ?? []) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message)
    }
  }
}

function registerHeartbeat(client: HeartbeatWebSocket): void {
  client.isAlive = true
  client.on('pong', () => {
    client.isAlive = true
  })
}

function registerSessionClient(
  client: SessionWebSocket,
  sessionId: string,
  clients: Map<string, Set<SessionWebSocket>>,
): void {
  const sessionClients = clients.get(sessionId) ?? new Set<SessionWebSocket>()
  sessionClients.add(client)
  clients.set(sessionId, sessionClients)
}

function removeSessionClient(
  client: SessionWebSocket,
  sessionId: string,
  clients: Map<string, Set<SessionWebSocket>>,
): void {
  const sessionClients = clients.get(sessionId)
  sessionClients?.delete(client)

  if (sessionClients?.size === 0) {
    clients.delete(sessionId)
  }
}

function closeSessionClients(clients: Map<string, Set<SessionWebSocket>>, sessionId: string): void {
  for (const client of clients.get(sessionId) ?? []) {
    client.close(1000, 'Session deleted')
  }

  clients.delete(sessionId)
}

async function validateStaticPath(context: Context<AppEnv>, next: () => Promise<void>): Promise<void> {
  try {
    decodeURIComponent(context.req.path)
  } catch {
    throw new HTTPException(400, { message: 'Invalid URL path' })
  }

  await next()
}

function genericNotFound(): never {
  throw notFound('Not found')
}

function notFound(message: string): HTTPException {
  return new HTTPException(404, { message })
}

function delay(milliseconds: number, request: HttpBindings['incoming']): Promise<void> {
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
