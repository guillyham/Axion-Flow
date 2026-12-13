# The API image. Also runs the one-shot migrations (docker-compose `migrate`) and seed:admin.
# Build from the repo root: docker build -f apps/api/Dockerfile .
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
# The lockfile and every workspace manifest, so the frozen lockfile matches; only the API and
# what it uses are installed.
COPY pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY vendor vendor
COPY --from=manifests /manifests/ ./
# Production dependencies only: no test databases, build tools or test servers in the image.
RUN pnpm install --frozen-lockfile --prod --filter "@rr/api..."

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
COPY --chown=node:node tsconfig.base.json ./
COPY --chown=node:node packages/shared/src packages/shared/src
COPY --chown=node:node packages/shared/tsconfig.json packages/shared/
COPY --chown=node:node packages/db/src packages/db/src
COPY --chown=node:node packages/db/migrations packages/db/migrations
# Databases created before the 2026-12-04 squash finish this chain first (retired-chain.ts).
COPY --chown=node:node packages/db/migrations-retired-chain packages/db/migrations-retired-chain
COPY --chown=node:node packages/db/sql packages/db/sql
COPY --chown=node:node packages/db/tsconfig.json packages/db/
COPY --chown=node:node apps/mcp/src apps/mcp/src
COPY --chown=node:node apps/mcp/tsconfig.json apps/mcp/
COPY --chown=node:node apps/api/src apps/api/src
COPY --chown=node:node apps/api/tsconfig.json apps/api/
# Uploaded files, the search model, the Runrun.it import and the lag log (RR_FILES_DIR,
# RR_MODELS_DIR, RR_RUNRUNIT_DIR and RR_LAG_LOG_DIR in docker-compose.yml; the backups folder is only read here, but the api starts first and
# so initialises the shared rr-backups volume, which the worker then writes as node). Created here so a new volume mounted on one starts out
# owned by the user the API runs as.
RUN mkdir -p /var/lib/rr/files /var/lib/rr/models /var/lib/rr/runrunit /var/lib/rr/lag-log /var/lib/rr/backups \
  && chown node:node /var/lib/rr/files /var/lib/rr/models /var/lib/rr/runrunit /var/lib/rr/lag-log /var/lib/rr/backups
USER node
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
# SIGTERM (docker stop) closes the app and the pool cleanly.
CMD ["node", "--import", "tsx", "src/server.ts"]
