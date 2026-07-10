const STORAGE_KEY = 'webhooker.recentSessions:v1'
const MAX_RECENT_SESSIONS = 20
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function readRecentSessions(): Array<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown

    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed
      .filter((value): value is string => typeof value === 'string' && UUID_PATTERN.test(value))
      .slice(0, MAX_RECENT_SESSIONS)
  } catch {
    return []
  }
}

export function addRecentSession(sessionIds: ReadonlyArray<string>, sessionId: string): Array<string> {
  return persist([sessionId, ...sessionIds.filter((value) => value !== sessionId)].slice(0, MAX_RECENT_SESSIONS))
}

export function removeRecentSession(sessionIds: ReadonlyArray<string>, sessionId: string): Array<string> {
  return persist(sessionIds.filter((value) => value !== sessionId))
}

function persist(sessionIds: Array<string>): Array<string> {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionIds))
  } catch {
    // Keep the in-memory list usable when browser storage is unavailable.
  }

  return sessionIds
}
