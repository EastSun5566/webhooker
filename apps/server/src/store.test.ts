import { describe, expect, test } from 'vitest'
import { MAX_REQUESTS_PER_SESSION, MAX_SESSIONS } from './constants.ts'
import { SessionStore } from './store.ts'

const response = { status: 200, headers: [], body: '', delayMs: 0 } as const

describe('SessionStore', () => {
  test('evicts the oldest session at the fixed limit', () => {
    const store = new SessionStore()
    const firstId = store.create(response).session.id
    let evictedSessionId: string | null = null

    for (let index = 1; index <= MAX_SESSIONS; index += 1) {
      evictedSessionId = store.create(response).evictedSessionId
    }

    expect(evictedSessionId).toBe(firstId)
    expect(store.get(firstId)).toBeNull()
  })

  test('evicts the oldest request at the per-session limit', () => {
    const store = new SessionStore()
    const sessionId = store.create(response).session.id
    let firstRequestId = ''
    let evictedRequestId: string | null = null

    for (let index = 0; index <= MAX_REQUESTS_PER_SESSION; index += 1) {
      const result = store.capture(sessionId, {
        method: 'POST',
        path: `/${index}`,
        headers: [],
        bodyBase64: '',
        size: 0,
        remoteAddress: '127.0.0.1',
      })

      if (index === 0) {
        firstRequestId = result?.request.id ?? ''
      }

      evictedRequestId = result?.evictedRequestId ?? null
    }

    expect(evictedRequestId).toBe(firstRequestId)
    expect(store.get(sessionId)?.requests).toHaveLength(MAX_REQUESTS_PER_SESSION)
  })
})
