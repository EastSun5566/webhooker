import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@webhooker/contracts'
import styles from './App.module.css'
import { AppLink } from './components/AppLink.tsx'
import { CreateSessionForm } from './components/CreateSessionForm.tsx'
import { SessionView } from './components/SessionView.tsx'
import { addRecentSession, readRecentSessions, removeRecentSession } from './recent-sessions.ts'
import { useRoute } from './route.ts'

export function App(): React.JSX.Element {
  const { route, navigate } = useRoute()
  const [recentSessions, setRecentSessions] = useState<Array<string>>(readRecentSessions)

  useEffect(() => {
    document.title = route.name === 'session' ? `${route.sessionId.slice(0, 8)} | Webhooker` : 'Webhooker'
  }, [route])

  const handleCreated = useCallback(
    (session: Session): void => {
      setRecentSessions((current) => addRecentSession(current, session.id))
      navigate(`/s/${session.id}`)
    },
    [navigate],
  )

  const handleMissing = useCallback((sessionId: string): void => {
    setRecentSessions((current) => removeRecentSession(current, sessionId))
  }, [])

  return (
    <div className={styles.app}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>
      <header className={styles.appHeader}>
        <AppLink to="/" navigate={navigate} className={styles.brand}>
          <span aria-hidden="true">W</span>
          Webhooker
        </AppLink>
        <p>Temporary webhook inspection, without the machinery.</p>
      </header>

      {route.name === 'home' ? (
        <main id="main-content" className={styles.home}>
          <CreateSessionForm onCreated={handleCreated} />
          {recentSessions.length > 0 ? (
            <nav className={styles.homeRecent} aria-labelledby="home-recent-title">
              <h2 id="home-recent-title">Recent sessions</h2>
              <ul>
                {recentSessions.map((sessionId) => (
                  <li key={sessionId}>
                    <AppLink to={`/s/${sessionId}`} navigate={navigate}>
                      {sessionId}
                    </AppLink>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </main>
      ) : null}

      {route.name === 'session' ? (
        <SessionView
          key={route.sessionId}
          sessionId={route.sessionId}
          requestId={route.requestId}
          recentSessions={recentSessions}
          navigate={navigate}
          onMissing={handleMissing}
        />
      ) : null}

      {route.name === 'not-found' ? (
        <main id="main-content" className={styles.centered}>
          <p className={styles.eyebrow}>404</p>
          <h1>That page does not exist.</h1>
          <AppLink to="/" navigate={navigate} className={styles.primaryButton}>
            Go home
          </AppLink>
        </main>
      ) : null}
    </div>
  )
}
