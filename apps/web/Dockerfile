# The web image: the built SPA served by nginx, which also proxies /api (REST and the live
# WebSocket) to the `api` service. Build from the repo root: docker build -f apps/web/Dockerfile .
# NOT YET VERIFIED: written on a machine without Docker; build and run it at deployment.

FROM node:24.16.0-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY vendor vendor
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/mcp/package.json apps/mcp/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@rr/web..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# The build's name the error registry records with the browser's reports (README, RR_BUILD).
ARG RR_BUILD=docker
ENV RR_BUILD=$RR_BUILD
RUN pnpm --filter @rr/web build

# Runs as a non-root user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.27.4-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz > /dev/null || exit 1
