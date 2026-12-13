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
# The backup writer (Configurações › Backup) runs pg_dump, at low priority (nice, ionice).
# pg_dump must be at least the server's major version, and the code picks the client of the
# server's own major when it is installed (a dump from a newer client cannot be restored with the
# server's own pg_restore). Production runs PostgreSQL 17 (17.12); an install may run 17 or a newer
# major, so both 17 and 18 are installed, from the official PostgreSQL repository (Debian's own
# bookworm package is 15, too old). The repository's signing key is downloaded over HTTPS from the
# address postgresql.org documents (https://www.postgresql.org/download/linux/debian/) and its
# fingerprint is checked here, so a changed key fails the build: PostgreSQL Debian Repository,
# B97B 0AFC AA1A 47F0 44F2  44A0 7FCC 7D46 ACCC 4CF8. util-linux brings ionice, coreutils nice.
# Both are already in this base image; they are named so a smaller base cannot drop them unseen.
RUN set -eux; \
    export GNUPGHOME="$(mktemp -d)"; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg; \
    curl --fail --silent --show-error --location --output /tmp/pgdg.asc \
      https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
    test "$(gpg --show-keys --with-colons /tmp/pgdg.asc | awk -F: '$1 == "fpr" {print $10}')" \
      = B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8; \
    gpg --dearmor --output /usr/share/keyrings/postgresql-pgdg.gpg /tmp/pgdg.asc; \
    echo "deb [signed-by=/usr/share/keyrings/postgresql-pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends coreutils util-linux postgresql-client-17 postgresql-client-18; \
    apt-get purge -y --auto-remove curl gnupg; \
    rm -rf /var/lib/apt/lists/* /tmp/pgdg.asc "$GNUPGHOME"
# A missing tool must fail the build: without ionice the backup would quietly run at normal priority.
RUN command -v nice && command -v ionice \
    && /usr/lib/postgresql/17/bin/pg_dump --version \
    && /usr/lib/postgresql/17/bin/pg_restore --version \
    && /usr/lib/postgresql/18/bin/pg_dump --version \
    && /usr/lib/postgresql/18/bin/pg_restore --version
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
# The uploaded files (RR_FILES_DIR), shared with the api: the worker removes deleted ones. The
# backups (RR_BACKUPS_DIR) are written here; created for node so the volume starts out writable.
RUN mkdir -p /var/lib/rr/files /var/lib/rr/models /var/lib/rr/backups \
  && chown node:node /var/lib/rr/files /var/lib/rr/models /var/lib/rr/backups
USER node
WORKDIR /app/apps/worker
# The release or commit this image was built from, for each backup's manifest (install.sh passes
# `git describe --always --dirty` through docker-compose.yml); empty: the root package.json's.
ARG RR_APP_VERSION=
ENV RR_APP_VERSION=$RR_APP_VERSION
# The worker has no HTTP port: this only checks that its process (PID 1) is alive. It exits on a
# fatal error, and `restart: unless-stopped` starts it again.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD kill -0 1 || exit 1
# SIGTERM (docker stop) finishes the event in flight and releases the outbox lock.
CMD ["node", "--import", "tsx", "src/main.ts"]
