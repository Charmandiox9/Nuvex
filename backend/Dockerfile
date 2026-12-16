FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV COREPACK_HOME=/opt/corepack
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked --mount=type=cache,target=/var/lib/apt,sharing=locked apt-get update -qq && apt-get install -qq -y --no-install-recommends openssl ca-certificates
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/package.json
COPY backend/package.json backend/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY . .
RUN pnpm build:server
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @nuvex/backend --prod deploy --legacy --store-dir /pnpm/store /app/backend-prod

FROM build AS web-build
ENV NEXT_TELEMETRY_DISABLED=1
ENV API_UPSTREAM=http://api:3001
RUN pnpm --filter @nuvex/web build

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=web-build --chown=node:node /app/frontend/.next/standalone ./
COPY --from=web-build --chown=node:node /app/frontend/.next/static ./frontend/.next/static
USER node
CMD ["node", "frontend/server.js"]

FROM node:24-bookworm-slim AS runtime-base
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked --mount=type=cache,target=/var/lib/apt,sharing=locked apt-get update -qq && apt-get install -qq -y --no-install-recommends openssl ca-certificates libjxl-tools
RUN install -d -m 0700 -o node -g node /work
ENV TMPDIR=/work

FROM runtime-base AS api
WORKDIR /app/backend
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/backend-prod ./
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --from=build --chown=node:node /app/backend/prisma ./prisma
USER node
CMD ["node", "dist/src/main.js"]

FROM runtime-base AS worker-base
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked --mount=type=cache,target=/var/lib/apt,sharing=locked apt-get update -qq && apt-get install -qq -y --no-install-recommends ffmpeg fonts-dejavu-core

FROM worker-base AS worker
WORKDIR /app/backend
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/backend-prod ./
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --from=build --chown=node:node /app/backend/prisma ./prisma
USER node
CMD ["node", "dist/src/worker/main.js"]

FROM node:24-bookworm-slim AS migrate
WORKDIR /app/backend
ENV COREPACK_HOME=/opt/corepack
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked --mount=type=cache,target=/var/lib/apt,sharing=locked apt-get update -qq && apt-get install -qq -y --no-install-recommends openssl ca-certificates
RUN corepack enable
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm add --store-dir /pnpm/store prisma@7.10.1 dotenv@17
COPY --from=build /app/backend/package.json ./package.json
COPY --from=build /app/backend/prisma.config.ts ./prisma.config.ts
COPY --from=build /app/backend/prisma ./prisma
CMD ["pnpm", "migrate"]

FROM caddy:2.10-alpine AS caddy
COPY backend/infra/Caddyfile /etc/caddy/Caddyfile
