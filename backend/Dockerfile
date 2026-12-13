# Stage 1: Install full dependencies and compile NestJS TypeScript distribution.
FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Prune devDependencies while keeping runtime ts-node/typescript for db-migrate.ts.
RUN npm prune --omit=dev

# Stage 2: Minimal hardened production runtime image (serves both API and single-run migrator).
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV PORT=5000
ENV AGRISENSE_STORAGE_ROOT=/app/storage

WORKDIR /app

RUN mkdir -p /app/storage && chown -R node:node /app

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/tsconfig.json ./tsconfig.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/database/migrations ./database/migrations
COPY --from=build --chown=node:node /app/scripts/db-migrate.ts ./scripts/db-migrate.ts
COPY --from=build --chown=node:node /app/src/config/database.config.ts ./src/config/database.config.ts
COPY --from=build --chown=node:node /app/src/database/migrations/migration-runner.ts ./src/database/migrations/migration-runner.ts

USER node

EXPOSE 5000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
