import { describe, expect, test } from 'vitest'
import { parseRoute } from './route.ts'

describe('parseRoute', () => {
  test.each([
    { pathname: '/', expected: { name: 'home' } },
    {
      pathname: '/s/11111111-2222-4333-8444-555555555555',
      expected: { name: 'session', sessionId: '11111111-2222-4333-8444-555555555555', requestId: null },
    },
    {
      pathname: '/s/session-id/request-id',
      expected: { name: 'session', sessionId: 'session-id', requestId: 'request-id' },
    },
    { pathname: '/missing', expected: { name: 'not-found' } },
  ])('parses $pathname', ({ pathname, expected }) => {
    expect(parseRoute(pathname)).toEqual(expected)
  })
})
