import { createWebhookerServer } from './server.ts'

const parsedPort = Number.parseInt(process.env.PORT ?? '5566', 10)

if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) {
  throw new Error('PORT must be an integer between 1 and 65535')
}

const app = createWebhookerServer()
const port = await app.listen(parsedPort)

console.info(`Webhooker listening on http://localhost:${port}`)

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
