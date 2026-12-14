# syntax=docker/dockerfile:1
# hbd: Next.js standalone server + Prisma migrations, for topnetio (Docker Compose behind a Cloudflare Tunnel).
# Node 24 LTS: the newest line Prisma 7 supports.
ARG NODE_IMAGE=node:24-alpine
ARG PNPM_VERSION=10.17.1
ARG PRISMA_VERSION=7.10.1

# --- deps: install with the lockfile (postinstall runs `prisma generate`) ---
FROM ${NODE_IMAGE} AS deps
ARG PNPM_VERSION
RUN apk add --no-cache libc6-compat openssl && npm i -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY prisma ./prisma
COPY lib/db/url.ts ./lib/db/url.ts
RUN pnpm install --frozen-lockfile

# --- build: Next.js standalone output ---
FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
RUN apk add --no-cache libc6-compat openssl && npm i -g pnpm@${PNPM_VERSION}
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

# --- migrate: standalone Prisma CLI for `prisma migrate deploy` at container start ---
FROM ${NODE_IMAGE} AS migrate
ARG PRISMA_VERSION
RUN apk add --no-cache openssl
WORKDIR /opt/prisma
RUN npm init -y >/dev/null && npm i --omit=dev --no-audit --no-fund prisma@${PRISMA_VERSION} dotenv@17
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY lib/db/url.ts ./lib/db/url.ts

# --- runner ---
FROM ${NODE_IMAGE} AS runner
RUN apk add --no-cache openssl tini
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=UTC \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=migrate --chown=node:node /opt/prisma /opt/prisma
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --chown=node:node scripts/start.sh /usr/local/bin/hbd-start
RUN chmod 0755 /usr/local/bin/hbd-start
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["hbd-start"]
