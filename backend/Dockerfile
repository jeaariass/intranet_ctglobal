FROM node:20.18-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
RUN npx prisma generate

COPY src ./src

FROM node:20.18-alpine
RUN apk add --no-cache tini

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8000

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
RUN npm prune --omit=dev
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/src ./src
COPY docker-entrypoint.sh ./

RUN mkdir -p uploads \
    && chmod +x docker-entrypoint.sh \
    && chown -R node:node /app

USER node
EXPOSE 8000

ENTRYPOINT ["tini", "--"]
CMD ["./docker-entrypoint.sh"]
