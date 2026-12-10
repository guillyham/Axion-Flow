# The web image: the built SPA served by nginx, which also proxies /api (REST and the live
# WebSocket) to the `api` service. Build from the repo root: docker build -f apps/web/Dockerfile .
# NOT YET VERIFIED: written on a machine without Docker; build and run it at deployment.

# Base images are pinned by digest, so a rebuild gets exactly the reviewed image. To update one,
# take the new tag's digest from Docker Hub (or `docker buildx imagetools inspect <image>:<tag>`).
# The workspace manifests without their scripts (deploy/docker/dependency-manifests.mjs): a
# script change then leaves the install below cached instead of reinstalling every dependency.
FROM node:24.23.0-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS manifests
WORKDIR /project
COPY deploy/docker/dependency-manifests.mjs /tools/
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/mcp/package.json apps/mcp/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN node /tools/dependency-manifests.mjs /manifests package.json \
    packages/shared/package.json packages/db/package.json apps/mcp/package.json \
    apps/api/package.json apps/worker/package.json apps/web/package.json

FROM node:24.23.0-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY vendor vendor
COPY --from=manifests /manifests/ ./
RUN pnpm install --frozen-lockfile --filter "@rr/web..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# The build's name the error registry records with the browser's reports (README, RR_BUILD).
ARG RR_BUILD=docker
ENV RR_BUILD=$RR_BUILD
RUN pnpm --filter @rr/web build

# Runs as a non-root user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz > /dev/null || exit 1
