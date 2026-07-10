import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { RequestDetails } from './RequestDetails.tsx'

const request = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  method: 'POST',
  path: '/orders?source=test',
  headers: [{ name: 'Content-Type', value: 'application/json' }],
  bodyBase64: 'eyJvayI6dHJ1ZX0=',
  size: 11,
  remoteAddress: '127.0.0.1',
  receivedAt: '2026-07-10T00:00:00.000Z',
} as const

describe('RequestDetails', () => {
  test('shows captured metadata, headers, and UTF-8 payload', () => {
    render(<RequestDetails request={request} />)

    expect(screen.getByRole('heading', { name: '/orders?source=test' })).toBeVisible()
    expect(screen.getByRole('cell', { name: 'application/json' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Payload text' })).toHaveValue('{"ok":true}')
  })

  test('downloads the original payload bytes', async () => {
    const user = userEvent.setup()
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:payload')
    const revokeObjectURL = vi.fn<(url: string) => void>()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<RequestDetails request={request} />)
    await user.click(screen.getByRole('button', { name: 'Download raw' }))

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:payload')
  })
})
