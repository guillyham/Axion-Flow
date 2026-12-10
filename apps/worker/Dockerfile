# The worker image: drains the outbox.
# Build from the repo root: docker build -f apps/worker/Dockerfile .
# NOT YET VERIFIED: written on a machine without Docker; build and run it at deployment.
#
# The code runs as TypeScript through tsx (as in development); there is no compile step yet.

# Base images are pinned by digest, so a rebuild gets exactly the reviewed image. To update one,
# take the new tag's digest from Docker Hub (or `docker buildx imagetools inspect <image>:<tag>`).
# The workspace manifests without their scripts (deploy/docker/dependency-manifests.mjs): a
# script change then leaves the install below cached instead of reinstalling every dependency.
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS manifests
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

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS deps
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL=skip
RUN corepack enable
# The lockfile and every workspace manifest, so the frozen lockfile matches; only the worker and
# what it uses are installed.
COPY pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY vendor vendor
COPY --from=manifests /manifests/ ./
# Production dependencies only: no test databases, build tools or test servers in the image.
RUN pnpm install --frozen-lockfile --prod --filter "@rr/worker..."

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
COPY --chown=node:node tsconfig.base.json ./
COPY --chown=node:node packages/shared/src packages/shared/src
COPY --chown=node:node packages/shared/tsconfig.json packages/shared/
COPY --chown=node:node packages/db/src packages/db/src
COPY --chown=node:node packages/db/migrations packages/db/migrations
# Databases created before the 2026-12-04 squash finish this chain first (retired-chain.ts).
COPY --chown=node:node packages/db/migrations-retired-chain packages/db/migrations-retired-chain
COPY --chown=node:node packages/db/tsconfig.json packages/db/
# The notifications handler runs the API's commands (the command bus and its events).
COPY --chown=node:node apps/mcp/src apps/mcp/src
COPY --chown=node:node apps/mcp/tsconfig.json apps/mcp/
COPY --chown=node:node apps/api/src apps/api/src
COPY --chown=node:node apps/api/tsconfig.json apps/api/
COPY --chown=node:node apps/worker/src apps/worker/src
COPY --chown=node:node apps/worker/tsconfig.json apps/worker/
# The uploaded files (RR_FILES_DIR), shared with the api: the worker removes deleted ones.
RUN mkdir -p /var/lib/rr/files /var/lib/rr/models && chown node:node /var/lib/rr/files /var/lib/rr/models
USER node
WORKDIR /app/apps/worker
# The worker has no HTTP port: this only checks that its process (PID 1) is alive. It exits on a
# fatal error, and `restart: unless-stopped` starts it again.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD kill -0 1 || exit 1
# SIGTERM (docker stop) finishes the event in flight and releases the outbox lock.
CMD ["node", "--import", "tsx", "src/main.ts"]
