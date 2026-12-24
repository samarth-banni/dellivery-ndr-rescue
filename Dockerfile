FROM node:24-alpine

ENV NODE_ENV=production
ENV HOST=0.0.0.0
WORKDIR /app

RUN npm install --global pnpm@11.29.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

COPY --chown=node:node src ./src
USER node

EXPOSE 3000
CMD ["sh", "-c", "node src/db/migrate.ts && exec node src/server.ts"]
