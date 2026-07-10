import { beforeEach, describe, expect, test } from 'vitest'
import { addRecentSession, readRecentSessions, removeRecentSession } from './recent-sessions.ts'

const SESSION_ID = '11111111-2222-4333-8444-555555555555'

describe('recent sessions', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test('stores unique session IDs in most-recent-first order', () => {
    expect(addRecentSession([], SESSION_ID)).toEqual([SESSION_ID])
    expect(addRecentSession([SESSION_ID], SESSION_ID)).toEqual([SESSION_ID])
    expect(localStorage.getItem('webhooker.recentSessions:v1')).toBe(JSON.stringify([SESSION_ID]))
    expect(readRecentSessions()).toEqual([SESSION_ID])
  })

  test('removes stale sessions', () => {
    addRecentSession([], SESSION_ID)
    expect(removeRecentSession([SESSION_ID], SESSION_ID)).toEqual([])
    expect(readRecentSessions()).toEqual([])
  })

  test('ignores malformed storage values', () => {
    localStorage.setItem('webhooker.recentSessions:v1', JSON.stringify(['not-a-session', 42]))
    expect(readRecentSessions()).toEqual([])
  })

  test('ignores the unversioned storage key', () => {
    localStorage.setItem('webhooker.recentSessions', JSON.stringify([SESSION_ID]))
    expect(readRecentSessions()).toEqual([])
  })
})
