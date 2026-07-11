import type { Session } from '@webhooker/contracts'
import { useState } from 'react'
import { clearRequests, deleteRequest, deleteSession } from '../api.ts'
import styles from '../App.module.css'
import { useSession } from '../use-session.ts'
import { AppLink } from './AppLink.tsx'
import { RequestDetails } from './RequestDetails.tsx'

export function SessionView({
  sessionId,
  requestId,
  recentSessions,
  navigate,
  onMissing,
}: Readonly<{
  sessionId: string
  requestId: string | null
  recentSessions: ReadonlyArray<string>
  navigate: (path: string) => void
  onMissing: (sessionId: string) => void
}>): React.JSX.Element {
  const { session, setSession, connection, loading, error } = useSession(sessionId, onMissing)
  const [actionMessage, setActionMessage] = useState('')

  if (loading) {
    return <main id="main-content" className={styles.centered}>Loading session…</main>
  }

  if (!session || error) {
    return (
      <main id="main-content" className={styles.centered}>
        <p className={styles.eyebrow}>Session unavailable</p>
        <h1>{error ?? 'This session no longer exists.'}</h1>
        <AppLink to="/" navigate={navigate} className={styles.primaryButton}>
          Create another URL
        </AppLink>
      </main>
    )
  }

  const webhookUrl = new URL(`/hook/${session.id}`, window.location.href).toString()
  const selectedRequest = session.requests.find((request) => request.id === requestId) ?? null

  const copyUrl = async (): Promise<void> => {
    setActionMessage('')

    if (!navigator.clipboard) {
      setActionMessage('Clipboard access is unavailable. Use HTTPS or localhost, or copy the URL manually.')
      return
    }

    try {
      await navigator.clipboard.writeText(webhookUrl)
      setActionMessage('Webhook URL copied.')
    } catch (copyError) {
      setActionMessage(actionErrorMessage(copyError, 'Could not copy the webhook URL'))
    }
  }

  const removeSession = async (): Promise<void> => {
    if (!window.confirm('Delete this session and every captured request?')) {
      return
    }

    setActionMessage('')

    try {
      await deleteSession(session.id)
      onMissing(session.id)
      navigate('/')
    } catch (deleteError) {
      setActionMessage(actionErrorMessage(deleteError, 'Could not delete the session'))
    }
  }

  const removeAllRequests = async (): Promise<void> => {
    if (!window.confirm('Clear every captured request in this session?')) {
      return
    }

    setActionMessage('')

    try {
      await clearRequests(session.id)
      setSession((current) => (current ? { ...current, requests: [] } : current))
      navigate(`/s/${session.id}`)
    } catch (clearError) {
      setActionMessage(actionErrorMessage(clearError, 'Could not clear requests'))
    }
  }

  const removeRequest = async (targetId: string): Promise<void> => {
    if (!window.confirm('Delete this captured request?')) {
      return
    }

    setActionMessage('')

    try {
      await deleteRequest(session.id, targetId)
      setSession((current) =>
        current ? { ...current, requests: current.requests.filter((request) => request.id !== targetId) } : current,
      )
      navigate(`/s/${session.id}`)
    } catch (deleteError) {
      setActionMessage(actionErrorMessage(deleteError, 'Could not delete the request'))
    }
  }

  return (
    <main id="main-content" className={styles.sessionShell}>
      <aside className={styles.sidebar} aria-labelledby="recent-title">
        <section>
          <h2 id="recent-title">Recent sessions</h2>
          <ul className={styles.recentList}>
            {recentSessions.map((recentId) => (
              <li key={recentId}>
                <AppLink
                  to={`/s/${recentId}`}
                  navigate={navigate}
                  className={recentId === session.id ? styles.activeSession : undefined}
                >
                  {recentId.slice(0, 8)}
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
        <AppLink to="/" navigate={navigate} className={styles.secondaryButton}>
          New session
        </AppLink>
      </aside>

      <div className={styles.sessionContent}>
        <SessionHeader
          session={session}
          webhookUrl={webhookUrl}
          connection={connection}
          onCopy={copyUrl}
          onClear={removeAllRequests}
          onDelete={removeSession}
        />
        <p className={styles.statusMessage} aria-live="polite">
          {actionMessage}
        </p>

        <div className={styles.inspectorGrid}>
          <section className={styles.requestPanel} aria-labelledby="requests-title">
            <div className={styles.panelHeading}>
              <h2 id="requests-title">Requests</h2>
              <span>{session.requests.length}</span>
            </div>
            {session.requests.length === 0 ? (
              <p className={styles.emptyMessage}>Waiting for the first request.</p>
            ) : (
              <ol className={styles.requestList}>
                {session.requests.map((request) => (
                  <li key={request.id}>
                    <AppLink
                      to={`/s/${session.id}/${request.id}`}
                      navigate={navigate}
                      className={request.id === requestId ? styles.activeRequest : undefined}
                    >
                      <strong>{request.method}</strong>
                      <span>{request.path}</span>
                      <time dateTime={request.receivedAt}>{new Date(request.receivedAt).toLocaleTimeString()}</time>
                    </AppLink>
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={`Delete ${request.method} ${request.path}`}
                      onClick={() => void removeRequest(request.id)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <RequestDetails request={selectedRequest} />
        </div>
      </div>
    </main>
  )
}

function actionErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function SessionHeader({
  session,
  webhookUrl,
  connection,
  onCopy,
  onClear,
  onDelete,
}: Readonly<{
  session: Session
  webhookUrl: string
  connection: string
  onCopy: () => void
  onClear: () => void
  onDelete: () => void
}>): React.JSX.Element {
  return (
    <header className={styles.sessionHeader}>
      <div className={styles.titleRow}>
        <div>
          <p className={styles.eyebrow}>Live endpoint</p>
          <h1>{session.id.slice(0, 8)}</h1>
        </div>
        <p className={`${styles.connection} ${styles[connection]}`} aria-live="polite">
          <span aria-hidden="true" />
          {connection}
        </p>
      </div>
      <div className={styles.urlRow}>
        <code>{webhookUrl}</code>
        <button type="button" className={styles.primaryButton} onClick={onCopy}>
          Copy URL
        </button>
      </div>
      <dl className={styles.responseSummary}>
        <div>
          <dt>Status</dt>
          <dd>{session.response.status}</dd>
        </div>
        <div>
          <dt>Delay</dt>
          <dd>{session.response.delayMs} ms</dd>
        </div>
        <div>
          <dt>Headers</dt>
          <dd>{session.response.headers.length}</dd>
        </div>
      </dl>
      <div className={styles.actionRow}>
        <button type="button" className={styles.secondaryButton} onClick={onClear} disabled={session.requests.length === 0}>
          Clear requests
        </button>
        <button type="button" className={styles.dangerButton} onClick={onDelete}>
          Delete session
        </button>
      </div>
    </header>
  )
}
