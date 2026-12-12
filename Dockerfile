# syntax=docker/dockerfile:1.7
# Multi-stage build → two small, non-root runtime images from one repo:
#   target `web`    — Next.js standalone server (UI + API)
#   target `worker` — compiled agent worker + DB CLI (migrations/seed)
# Hosts that cannot select a build target (Railway) set the build arg APP_TARGET=web|worker instead;
# the last stage re-exports the chosen image. docker compose keeps using `target:`.

ARG NODE_VERSION=22-alpine
ARG APP_TARGET=web

# ---------- dependencies (all, for building) ----------
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no git hooks (husky) or postinstall scripts inside the image build.
RUN npm ci --ignore-scripts

# ---------- build ----------
FROM node:${NODE_VERSION} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && npm run build:server

# ---------- production dependencies only ----------
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---------- runtime: web ----------
FROM node:${NODE_VERSION} AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
# Migrations are read at runtime by the demo reset endpoint (ENABLE_DEV_RESET).
COPY --chown=app:app drizzle ./drizzle
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]

# ---------- runtime: worker (also runs migrations + seed) ----------
FROM node:${NODE_VERSION} AS worker
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app drizzle ./drizzle
COPY --chown=app:app package.json ./
USER app
CMD ["node", "--enable-source-maps", "dist/worker.mjs"]

# ---------- default image: chosen by APP_TARGET (web unless overridden) ----------
FROM ${APP_TARGET} AS runtime
