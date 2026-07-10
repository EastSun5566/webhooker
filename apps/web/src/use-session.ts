import { useEffect, useState } from 'react'
import type { Session, SessionEvent } from '@webhooker/contracts'
import { ApiClientError, getSession, sessionEventsUrl } from './api.ts'

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export function useSession(
  sessionId: string,
  onMissing: (sessionId: string) => void,
): Readonly<{
  session: Session | null
  setSession: React.Dispatch<React.SetStateAction<Session | null>>
  connection: ConnectionStatus
  loading: boolean
  error: string | null
}> {
  const [session, setSession] = useState<Session | null>(null)
  const [connection, setConnection] = useState<ConnectionStatus>('connecting')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const sessionReady = session !== null

  useEffect(() => {
    let active = true

    setLoading(true)
    setError(null)
    getSession(sessionId)
      .then((loaded) => {
        if (active) {
          setSession({
            ...loaded,
            requests: loaded.requests.toSorted((left, right) => right.receivedAt.localeCompare(left.receivedAt)),
          })
        }
      })
      .catch((loadError: unknown) => {
        if (!active) {
          return
        }

        if (loadError instanceof ApiClientError && loadError.status === 404) {
          onMissing(sessionId)
        }

        setError(loadError instanceof Error ? loadError.message : 'Could not load this session')
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [onMissing, sessionId])

  useEffect(() => {
    if (!sessionReady) {
      return undefined
    }

    let active = true
    let socket: WebSocket | null = null
    let retryTimer: number | null = null

    const connect = (): void => {
      if (!active) {
        return
      }

      setConnection('connecting')
      try {
        socket = new WebSocket(sessionEventsUrl(sessionId))
      } catch {
        setConnection('disconnected')
        retryTimer = window.setTimeout(connect, 2_000)
        return
      }
      socket.addEventListener('open', () => setConnection('connected'))
      socket.addEventListener('message', (message) => {
        try {
          applyEvent(JSON.parse(String(message.data)) as SessionEvent, setSession, sessionId, onMissing)
        } catch {
          setConnection('disconnected')
          socket?.close(1003, 'Invalid event')
        }
      })
      socket.addEventListener('close', () => {
        if (!active) {
          return
        }

        setConnection('disconnected')
        retryTimer = window.setTimeout(connect, 2_000)
      })
      socket.addEventListener('error', () => {
        setConnection('disconnected')
      })
    }

    connect()

    return () => {
      active = false

      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
      }

      socket?.close()
    }
  }, [onMissing, sessionId, sessionReady])

  return { session, setSession, connection, loading, error }
}

function applyEvent(
  event: SessionEvent,
  setSession: React.Dispatch<React.SetStateAction<Session | null>>,
  sessionId: string,
  onMissing: (sessionId: string) => void,
): void {
  switch (event.type) {
    case 'request.created':
      setSession((current) =>
        current ? { ...current, requests: [event.request, ...current.requests].slice(0, 50) } : current,
      )
      break
    case 'request.deleted':
      setSession((current) =>
        current ? { ...current, requests: current.requests.filter((request) => request.id !== event.requestId) } : current,
      )
      break
    case 'requests.cleared':
      setSession((current) => (current ? { ...current, requests: [] } : current))
      break
    case 'session.deleted':
      setSession(null)
      onMissing(sessionId)
      break
  }
}
