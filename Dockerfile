# Twiggy API + MCP server (apps/server). Runs TypeScript directly with tsx.
FROM node:24-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/agent/package.json packages/agent/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY evals/package.json evals/
RUN npm ci
COPY tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps/server ./apps/server
COPY data ./data
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
USER node
# Apply migrations + idempotent seed, then start.
CMD ["sh", "-c", "npm run migrate -w @twiggy/db && npm run seed -w @twiggy/db && npm run start -w @twiggy/server"]
