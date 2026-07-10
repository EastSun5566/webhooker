import { useCallback, useSyncExternalStore } from 'react'

export type Route =
  | Readonly<{ name: 'home' }>
  | Readonly<{ name: 'session'; sessionId: string; requestId: string | null }>
  | Readonly<{ name: 'not-found' }>

const SESSION_ROUTE = /^\/s\/([^/]+)(?:\/([^/]+))?\/?$/

export function parseRoute(pathname: string): Route {
  if (pathname === '/') {
    return { name: 'home' }
  }

  const match = SESSION_ROUTE.exec(pathname)

  if (!match?.[1]) {
    return { name: 'not-found' }
  }

  try {
    return {
      name: 'session',
      sessionId: decodeURIComponent(match[1]),
      requestId: match[2] ? decodeURIComponent(match[2]) : null,
    }
  } catch {
    return { name: 'not-found' }
  }
}

export function useRoute(): Readonly<{ route: Route; navigate: (path: string) => void }> {
  const pathname = useSyncExternalStore(subscribeToHistory, getPathname, () => '/')
  const route = parseRoute(pathname)

  const navigate = useCallback((path: string): void => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
    window.scrollTo({ top: 0 })
  }, [])

  return { route, navigate }
}

function subscribeToHistory(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)

  return () => window.removeEventListener('popstate', onChange)
}

function getPathname(): string {
  return window.location.pathname
}
