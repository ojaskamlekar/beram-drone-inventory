FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev && npm install tsx --no-save

COPY --from=builder /app/dist ./dist
COPY src/db/migrations ./dist/db/migrations
COPY src/db ./src/db

EXPOSE 5000
CMD ["sh", "-c", "node dist/db/migrate.js && (if [ \"$AUTO_SEED\" = \"true\" ]; then node dist/db/seed.js; fi) && node dist/server.js"]
