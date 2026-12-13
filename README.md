# Webhooker

> A minimal webhook inspector

[![GHCR image version](https://ghcr-badge.egpl.dev/eastsun5566/webhooker/latest_tag?label=GHCR&color=blue&trim=major&ignore=latest,sha256*)](https://github.com/EastSun5566/webhooker/pkgs/container/webhooker)
[![GHCR image size](https://ghcr-badge.egpl.dev/eastsun5566/webhooker/size?tag=latest&color=blue)](https://github.com/EastSun5566/webhooker/pkgs/container/webhooker)

## Quick start

Requires Node.js >= 24.12 and pnpm 11:

```sh
pnpm install
pnpm dev
```

The web app runs at <http://localhost:9527> and proxies requests to the server on port `5566`.

Or run the build and start at <http://localhost:5566>:

```sh
pnpm build
pnpm start
```

Webhooker keeps up to 20 sessions and 50 requests per session; limits webhook bodies to 256 KiB, response bodies to 64 KiB, response headers to 20, and delays to 30 seconds.

The server listens on `HOST=0.0.0.0` and `PORT=5566` by default.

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

## Homebrew

```sh
brew tap eastsun5566/webhooker
brew install webhooker

brew services start webhooker
```

Open <http://localhost:5566>. The service listens only on localhost and writes logs to `$(brew --prefix)/var/log/webhooker.log`.

```sh
brew services stop webhooker
```

## Acknowledgments

Webhooker is a minimal TypeScript rewrite of
[webhook-tester](https://github.com/tarampampam/webhook-tester).
