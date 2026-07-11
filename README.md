# Webhooker

> A minimal webhook inspector

Webhooker is a minimal TypeScript rewrite of
[webhook-tester](https://github.com/tarampampam/webhook-tester)

## Quick start

Requires Node.js >= 24 and pnpm 11:

```sh
pnpm install
pnpm dev
```

The web app runs at <http://localhost:9527> and proxies requests to the server on port `5566`.

---

Or run the build and start:

```sh
pnpm build && pnpm start
```

Webhooker keeps up to 20 sessions and 50 requests per session; limits webhook bodies to 256 KiB, response bodies to 64 KiB, response headers to 20, and delays to 30 seconds.

## Docker

Run the published image:

```sh
docker run --rm --publish 127.0.0.1:5566:5566 ghcr.io/eastsun5566/webhooker:latest
```

Or build it locally:

```sh
docker build --tag webhooker .
docker run --rm --publish 127.0.0.1:5566:5566 webhooker
```
