export const MAX_SESSIONS = 20
export const MAX_REQUESTS_PER_SESSION = 50
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024
export const MAX_API_BODY_BYTES = 128 * 1024
export const MAX_RESPONSE_BODY_BYTES = 64 * 1024
export const MAX_RESPONSE_HEADERS = 20
export const MAX_RESPONSE_DELAY_MS = 30_000
export const HEARTBEAT_INTERVAL_MS = 30_000
export const SHUTDOWN_TIMEOUT_MS = 5_000

export const RESERVED_RESPONSE_HEADERS = new Set([
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-allow-origin',
  'connection',
  'content-length',
  'transfer-encoding',
  'x-webhooker-request-id',
])
