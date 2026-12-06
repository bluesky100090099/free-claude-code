# syntax=docker/dockerfile:1
# Production image for Lantern & Leaf. Build:  docker build -t lantern-leaf .
# Run migrations once per release:            docker build --target migrate -t lantern-leaf-migrate . && docker run --rm -e DATABASE_URL=… lantern-leaf-migrate
# Run:                                        docker run -p 3000:3000 --env-file <secrets file outside the repo> lantern-leaf
# No secret is baked into the image: every setting comes from the environment at start.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Behind a TLS-intercepting proxy, pass its CA: docker build --secret id=npm_ca,src=/path/ca.crt .
RUN --mount=type=secret,id=npm_ca,required=false \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# The build never connects to a database; this placeholder only satisfies the import-time check.
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1 DATABASE_URL=postgres://build:build@127.0.0.1:1/build
RUN npm run build && rm -f .next/standalone/.env .next/standalone/.env.*

# One-off job: apply database migrations (drizzle/*.sql) to DATABASE_URL.
FROM deps AS migrate
COPY drizzle ./drizzle
COPY drizzle.config.ts ./
COPY src/server/db/schema.ts ./src/server/db/schema.ts
CMD ["npx", "drizzle-kit", "migrate"]

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 app && useradd --system --uid 1001 --gid app --no-create-home app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
