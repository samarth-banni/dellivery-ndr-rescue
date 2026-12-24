FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

RUN npm install --global pnpm@11.29.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

COPY --chown=node:node src ./src
USER node

EXPOSE 3000
CMD ["sh", "-c", "pnpm db:migrate && pnpm start"]
