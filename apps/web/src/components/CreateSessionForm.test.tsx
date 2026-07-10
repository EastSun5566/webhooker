import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Session } from '@webhooker/contracts'
import { describe, expect, test, vi } from 'vitest'
import { CreateSessionForm } from './CreateSessionForm.tsx'

describe('CreateSessionForm', () => {
  test('creates a session with the configured response', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn<(session: Session) => void>()
    const session = {
      id: '11111111-2222-4333-8444-555555555555',
      createdAt: '2026-07-10T00:00:00.000Z',
      response: { status: 201, headers: [], body: 'created', delayMs: 25 },
      requests: [],
    }
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(session), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(<CreateSessionForm onCreated={onCreated} />)
    const status = screen.getByRole('spinbutton', { name: 'Response status' })
    const delay = screen.getByRole('spinbutton', { name: 'Delay in milliseconds' })
    await user.clear(status)
    await user.type(status, '201')
    await user.clear(delay)
    await user.type(delay, '25')
    await user.type(screen.getByRole('textbox', { name: 'Response body' }), 'created')
    await user.click(screen.getByRole('button', { name: 'Create webhook URL' }))

    expect(fetchMock).toHaveBeenCalledOnce()
    const [path, init] = fetchMock.mock.calls[0] ?? []
    expect(path).toBe('/api/sessions')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ status: 201, headers: [], body: 'created', delayMs: 25 })
    expect(onCreated).toHaveBeenCalledWith(session)
  })

  test('announces an API error', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Session limit reached' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    render(<CreateSessionForm onCreated={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Create webhook URL' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Session limit reached')
  })
})
