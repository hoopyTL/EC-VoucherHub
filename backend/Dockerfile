# syntax=docker/dockerfile:1

FROM node:22-alpine
WORKDIR /app

RUN apk add --no-cache openssl libc6-compat \
  && mkdir -p /app/backend/uploads \
  && chown -R node:node /app

USER node

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node shared/package.json ./shared/
COPY --chown=node:node backend/package.json ./backend/
COPY --chown=node:node frontend/package.json ./frontend/
RUN npm ci --ignore-scripts && npm cache clean --force

COPY --chown=node:node tsconfig.json ./
COPY --chown=node:node shared ./shared
COPY --chown=node:node backend ./backend

RUN npm run db:generate \
  && npm run build --workspace=shared \
  && npm run build --workspace=backend

ENV NODE_ENV=production

WORKDIR /app/backend
EXPOSE 4000

CMD ["node", "dist/server.js"]
