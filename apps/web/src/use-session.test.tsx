import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { useSession } from './use-session.ts'

const SESSION_ID = '11111111-2222-4333-8444-555555555555'
const REQUEST_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const session = {
  id: SESSION_ID,
  createdAt: '2026-07-10T00:00:00.000Z',
  response: { status: 200, headers: [], body: '', delayMs: 0 },
  requests: [],
}

class FakeWebSocket {
  static instances: Array<FakeWebSocket> = []

  readonly url: string
  readonly #listeners = new Map<string, Set<EventListenerOrEventListenerObject>>()

  constructor(url: string | URL) {
    this.url = String(url)
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const listeners = this.#listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>()
    listeners.add(listener)
    this.#listeners.set(type, listeners)
  }

  close(): void {
    this.emit('close', new Event('close'))
  }

  emit(type: string, event: Event): void {
    for (const listener of this.#listeners.get(type) ?? []) {
      if (typeof listener === 'function') {
        listener(event)
      } else {
        listener.handleEvent(event)
      }
    }
  }
}

function Probe({ onMissing }: Readonly<{ onMissing: (sessionId: string) => void }>): React.JSX.Element {
  const state = useSession(SESSION_ID, onMissing)

  return (
    <div>
      <span data-testid="connection">{state.connection}</span>
      <span data-testid="request-count">{state.session?.requests.length ?? 0}</span>
    </div>
  )
}

describe('useSession', () => {
  test('applies live events and reconnects after a close', async () => {
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket)
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify(session), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    )

    render(<Probe onMissing={() => undefined} />)
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const socket = FakeWebSocket.instances[0]

    if (!socket) {
      throw new Error('Expected a WebSocket instance')
    }

    act(() => socket.emit('open', new Event('open')))
    expect(screen.getByTestId('connection')).toHaveTextContent('connected')

    act(() =>
      socket.emit(
        'message',
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'request.created',
            request: {
              id: REQUEST_ID,
              method: 'POST',
              path: '/orders',
              headers: [],
              bodyBase64: '',
              size: 0,
              remoteAddress: '127.0.0.1',
              receivedAt: '2026-07-10T00:00:01.000Z',
            },
          }),
        }),
      ),
    )
    expect(screen.getByTestId('request-count')).toHaveTextContent('1')

    vi.useFakeTimers()
    act(() => socket.emit('close', new Event('close')))
    expect(screen.getByTestId('connection')).toHaveTextContent('disconnected')
    act(() => vi.advanceTimersByTime(2_000))
    expect(FakeWebSocket.instances).toHaveLength(2)
    vi.useRealTimers()
  })

  test('reports a session deleted event as missing', async () => {
    FakeWebSocket.instances = []
    const onMissing = vi.fn<(sessionId: string) => void>()
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket)
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify(session), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    )

    render(<Probe onMissing={onMissing} />)
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const socket = FakeWebSocket.instances[0]

    if (!socket) {
      throw new Error('Expected a WebSocket instance')
    }

    act(() =>
      socket.emit('message', new MessageEvent('message', { data: JSON.stringify({ type: 'session.deleted' }) })),
    )
    expect(onMissing).toHaveBeenCalledWith(SESSION_ID)
  })
})
