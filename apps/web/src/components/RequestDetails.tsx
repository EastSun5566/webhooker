import type { CapturedRequest } from '@webhooker/contracts'
import styles from '../App.module.css'

export function RequestDetails({ request }: Readonly<{ request: CapturedRequest | null }>): React.JSX.Element {
  if (!request) {
    return (
      <section className={styles.emptyPanel} aria-labelledby="request-details-title">
        <h2 id="request-details-title">Request details</h2>
        <p>Select a request to inspect its headers and payload.</p>
      </section>
    )
  }

  const bytes = base64ToBytes(request.bodyBase64)
  const text = new TextDecoder().decode(bytes)
  const headers = withStableKeys(request.headers)

  const download = (): void => {
    const url = URL.createObjectURL(new Blob([bytes]))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${request.id}.bin`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <article className={styles.details} aria-labelledby="request-details-title">
      <div className={styles.detailsHeading}>
        <div>
          <p className={styles.eyebrow}>{request.method}</p>
          <h2 id="request-details-title">{request.path}</h2>
        </div>
        <button type="button" className={styles.secondaryButton} onClick={download}>
          Download raw
        </button>
      </div>

      <dl className={styles.metadata}>
        <div>
          <dt>Received</dt>
          <dd>{new Date(request.receivedAt).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Remote address</dt>
          <dd>{request.remoteAddress}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{formatBytes(request.size)}</dd>
        </div>
        <div>
          <dt>Request ID</dt>
          <dd className={styles.monospace}>{request.id}</dd>
        </div>
      </dl>

      <section>
        <h3>Headers</h3>
        {request.headers.length === 0 ? (
          <p className={styles.hint}>No headers captured.</p>
        ) : (
          <div className={styles.tableScroller}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {headers.map(({ header, key }) => (
                  <tr key={key}>
                    <th scope="row">{header.name}</th>
                    <td>{header.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h3>Payload</h3>
        <textarea className={styles.payload} aria-label="Payload text" readOnly rows={12} value={text || 'Empty body'} />
      </section>
    </article>
  )
}

function withStableKeys(
  headers: CapturedRequest['headers'],
): Array<Readonly<{ header: CapturedRequest['headers'][number]; key: string }>> {
  const occurrences = new Map<string, number>()

  return headers.map((header) => {
    const base = `${header.name}\u0000${header.value}`
    const occurrence = occurrences.get(base) ?? 0
    occurrences.set(base, occurrence + 1)

    return { header, key: `${base}\u0000${occurrence}` }
  })
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const decoded = atob(value)
  const bytes = new Uint8Array(decoded.length)

  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index)
  }

  return bytes
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  return `${(bytes / 1024).toFixed(1)} KiB`
}
