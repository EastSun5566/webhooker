import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import type { Header, Session } from '@webhooker/contracts'
import { createSession } from '../api.ts'
import styles from '../App.module.css'

type HeaderDraft = Header & Readonly<{ id: string }>

export function CreateSessionForm({ onCreated }: Readonly<{ onCreated: (session: Session) => void }>): React.JSX.Element {
  const formId = useId()
  const [status, setStatus] = useState('200')
  const [delayMs, setDelayMs] = useState('0')
  const [body, setBody] = useState('')
  const [headers, setHeaders] = useState<Array<HeaderDraft>>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setSubmitting(true)
    setError(null)

    try {
      const responseHeaders: Array<Header> = []

      for (const { name, value } of headers) {
        if (name.trim() || value) {
          responseHeaders.push({ name, value })
        }
      }

      const session = await createSession({
        status: Number(status),
        delayMs: Number(delayMs),
        body,
        headers: responseHeaders,
      })
      onCreated(session)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not create the session')
    } finally {
      setSubmitting(false)
    }
  }

  const addHeader = (): void => {
    if (headers.length < 20) {
      setHeaders((current) => [...current, { id: crypto.randomUUID(), name: '', value: '' }])
    }
  }

  const updateHeader = (id: string, field: 'name' | 'value', value: string): void => {
    setHeaders((current) => current.map((header) => (header.id === id ? { ...header, [field]: value } : header)))
  }

  return (
    <form className={styles.createForm} onSubmit={(event) => void submit(event)} aria-describedby={`${formId}-hint`}>
      <div>
        <p className={styles.eyebrow}>New endpoint</p>
        <h1>Catch the next webhook.</h1>
        <p id={`${formId}-hint`} className={styles.lede}>
          Create a temporary URL, send any HTTP request to it, and inspect the result live.
        </p>
      </div>

      <div className={styles.formGrid}>
        <label>
          Response status
          <input
            type="number"
            min="200"
            max="599"
            required
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value)}
          />
        </label>
        <label>
          Delay in milliseconds
          <input
            type="number"
            min="0"
            max="30000"
            required
            value={delayMs}
            onChange={(event) => setDelayMs(event.currentTarget.value)}
          />
        </label>
      </div>

      <div className={styles.field}>
        <label htmlFor={`${formId}-body`}>Response body</label>
        <textarea
          id={`${formId}-body`}
          aria-describedby={`${formId}-body-hint`}
          rows={7}
          value={body}
          onChange={(event) => setBody(event.currentTarget.value)}
          placeholder={'{"ok": true}'}
        />
        <span id={`${formId}-body-hint`} className={styles.hint}>
          UTF-8 text, up to 64 KiB.
        </span>
      </div>

      <fieldset className={styles.headersFieldset}>
        <legend>Response headers</legend>
        {headers.length === 0 ? <p className={styles.hint}>No custom headers.</p> : null}
        {headers.map((header, index) => (
          <div className={styles.headerRow} key={header.id}>
            <label>
              <span className={styles.visuallyHidden}>Header {index + 1} name</span>
              <input
                value={header.name}
                onChange={(event) => updateHeader(header.id, 'name', event.currentTarget.value)}
                placeholder="Content-Type"
              />
            </label>
            <label>
              <span className={styles.visuallyHidden}>Header {index + 1} value</span>
              <input
                value={header.value}
                onChange={(event) => updateHeader(header.id, 'value', event.currentTarget.value)}
                placeholder="application/json"
              />
            </label>
            <button
              type="button"
              className={styles.quietButton}
              onClick={() => setHeaders((current) => current.filter((item) => item.id !== header.id))}
              aria-label={`Remove header ${index + 1}`}
            >
              Remove
            </button>
          </div>
        ))}
        <button type="button" className={styles.secondaryButton} onClick={addHeader} disabled={headers.length >= 20}>
          Add header
        </button>
      </fieldset>

      <p className={styles.error} role="alert">
        {error}
      </p>
      <button type="submit" className={styles.primaryButton} disabled={submitting}>
        {submitting ? 'Creating…' : 'Create webhook URL'}
      </button>
    </form>
  )
}
