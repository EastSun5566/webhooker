import { createWebhookerServer } from './server.ts'

const parsedPort = Number.parseInt(process.env.PORT ?? '5566', 10)
const host = process.env.HOST || '0.0.0.0'

if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) {
  throw new Error('PORT must be an integer between 1 and 65535')
}

const app = createWebhookerServer({ host })
const port = await app.listen(parsedPort)
const displayHost = host === '0.0.0.0' || host === '127.0.0.1' ? 'localhost' : host

console.info(`Webhooker listening on http://${displayHost}:${port}`)

let closing = false

async function shutdown(): Promise<void> {
  if (closing) {
    return
  }

  closing = true
  await app.close()
}

process.once('SIGINT', () => {
  shutdown().catch(console.error)
})
process.once('SIGTERM', () => {
  shutdown().catch(console.error)
})
