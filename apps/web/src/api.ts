import type { ApiError, CreateSessionInput, Session } from '@webhooker/contracts'

export class ApiClientError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function createSession(input: CreateSessionInput): Promise<Session> {
  return requestJson<Session>('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export async function getSession(sessionId: string): Promise<Session> {
  return requestJson<Session>(`/api/sessions/${encodeURIComponent(sessionId)}`)
}

export async function deleteSession(sessionId: string): Promise<void> {
  await requestEmpty(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
}

export async function clearRequests(sessionId: string): Promise<void> {
  await requestEmpty(`/api/sessions/${encodeURIComponent(sessionId)}/requests`, { method: 'DELETE' })
}

export async function deleteRequest(sessionId: string, requestId: string): Promise<void> {
  await requestEmpty(
    `/api/sessions/${encodeURIComponent(sessionId)}/requests/${encodeURIComponent(requestId)}`,
    { method: 'DELETE' },
  )
}

export function sessionEventsUrl(sessionId: string): string {
  const url = new URL(`/api/sessions/${encodeURIComponent(sessionId)}/events`, window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

  return url.toString()
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)

  if (!response.ok) {
    throw await toApiError(response)
  }

  return (await response.json()) as T
}

async function requestEmpty(path: string, init: RequestInit): Promise<void> {
  const response = await fetch(path, init)

  if (!response.ok) {
    throw await toApiError(response)
  }
}

async function toApiError(response: Response): Promise<ApiClientError> {
  let message = response.statusText || 'Request failed'

  try {
    const body = (await response.json()) as Partial<ApiError>

    if (typeof body.error === 'string') {
      message = body.error
    }
  } catch {
    // The HTTP status remains useful when a proxy returns a non-JSON error page.
  }

  return new ApiClientError(response.status, message)
}
