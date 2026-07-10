# Webhooker

> A minimal webhook inspector

Webhooker is a minimal TypeScript rewrite of
[webhook-tester](https://github.com/tarampampam/webhook-tester)

## Quick start

Requires Node.js >= 24 and pnpm 11

```sh
pnpm install
pnpm dev
```

The web app runs at <http://localhost:9527> and proxies requests to the server on port `5566`.

```sh
pnpm build && pnpm start
```

Webhooker keeps up to 20 sessions and 50 requests per session; limits webhook bodies to 256 KiB, response bodies to 64 KiB, response headers to 20, and delays to 30 seconds.

## Usage

Create a session:

```sh
curl --request POST http://localhost:5566/api/sessions \
  --header 'Content-Type: application/json' \
  --data '{"status":202,"headers":[],"body":"accepted","delayMs":0}'
```

Use the returned session ID to send and inspect a webhook:

```sh
curl --request POST http://localhost:5566/hook/SESSION_ID \
  --header 'Content-Type: application/json' \
  --data '{"order":"A-123"}'
```

Open `http://localhost:5566/s/SESSION_ID` to inspect captured requests.

## Docker

```sh
docker build --tag webhooker .
docker run --rm --publish 5566:5566 webhooker
```
