import { randomUUID } from 'node:crypto'
import type { CapturedRequest, CreateSessionInput, Session } from '@webhooker/contracts'
import { MAX_REQUESTS_PER_SESSION, MAX_SESSIONS } from './constants.ts'

export type CreateResult = Readonly<{
  session: Session
  evictedSessionId: string | null
}>

export type CaptureResult = Readonly<{
  request: CapturedRequest
  evictedRequestId: string | null
}>

export class SessionStore {
  readonly #sessions = new Map<string, Session>()

  create(response: CreateSessionInput): CreateResult {
    let evictedSessionId: string | null = null

    if (this.#sessions.size >= MAX_SESSIONS) {
      const oldestSessionId = this.#sessions.keys().next().value as string | undefined

      if (oldestSessionId) {
        this.#sessions.delete(oldestSessionId)
        evictedSessionId = oldestSessionId
      }
    }

    const session: Session = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      response: {
        status: response.status,
        headers: response.headers.map((header) => ({ ...header })),
        body: response.body,
        delayMs: response.delayMs,
      },
      requests: [],
    }

    this.#sessions.set(session.id, session)

    return { session, evictedSessionId }
  }

  get(sessionId: string): Session | null {
    return this.#sessions.get(sessionId) ?? null
  }

  delete(sessionId: string): boolean {
    return this.#sessions.delete(sessionId)
  }

  capture(sessionId: string, input: Omit<CapturedRequest, 'id' | 'receivedAt'>): CaptureResult | null {
    const session = this.#sessions.get(sessionId)

    if (!session) {
      return null
    }

    const request: CapturedRequest = {
      ...input,
      id: randomUUID(),
      receivedAt: new Date().toISOString(),
    }
    const requests = session.requests as Array<CapturedRequest>
    let evictedRequestId: string | null = null

    if (requests.length >= MAX_REQUESTS_PER_SESSION) {
      evictedRequestId = requests.shift()?.id ?? null
    }

    requests.push(request)

    return { request, evictedRequestId }
  }

  deleteRequest(sessionId: string, requestId: string): boolean {
    const session = this.#sessions.get(sessionId)

    if (!session) {
      return false
    }

    const requests = session.requests as Array<CapturedRequest>
    const index = requests.findIndex((request) => request.id === requestId)

    if (index === -1) {
      return false
    }

    requests.splice(index, 1)

    return true
  }

  clearRequests(sessionId: string): boolean {
    const session = this.#sessions.get(sessionId)

    if (!session) {
      return false
    }

    const requests = session.requests as Array<CapturedRequest>
    requests.splice(0)

    return true
  }
}
