export type Header = Readonly<{
  name: string
  value: string
}>

export type SessionResponse = Readonly<{
  status: number
  headers: ReadonlyArray<Header>
  body: string
  delayMs: number
}>

export type CapturedRequest = Readonly<{
  id: string
  method: string
  path: string
  headers: ReadonlyArray<Header>
  bodyBase64: string
  size: number
  remoteAddress: string
  receivedAt: string
}>

export type Session = Readonly<{
  id: string
  createdAt: string
  response: SessionResponse
  requests: ReadonlyArray<CapturedRequest>
}>

export type CreateSessionInput = SessionResponse

export type SessionEvent =
  | Readonly<{ type: 'request.created'; request: CapturedRequest }>
  | Readonly<{ type: 'request.deleted'; requestId: string }>
  | Readonly<{ type: 'requests.cleared' }>
  | Readonly<{ type: 'session.deleted' }>

export type ApiError = Readonly<{
  error: string
}>
