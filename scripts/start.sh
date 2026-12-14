#!/bin/sh
# Container entrypoint: apply pending migrations, then start the Next.js standalone server.
set -eu

if [ "${SKIP_MIGRATIONS:-false}" != "true" ]; then
  # The database may still be starting (compose only waits for the container); retry briefly.
  attempt=1
  until (cd /opt/prisma && ./node_modules/.bin/prisma migrate deploy); do
    if [ "$attempt" -ge 10 ]; then
      echo "[start] migrations failed after $attempt attempts" >&2
      exit 1
    fi
    echo "[start] migrate deploy failed (attempt $attempt), retrying in 3s..." >&2
    attempt=$((attempt + 1))
    sleep 3
  done
fi

exec node /app/server.js
