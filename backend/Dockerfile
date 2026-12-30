FROM node:20.18-alpine AS builder
WORKDIR /app

# El motor de query de Prisma (binario nativo) necesita libssl; sin esto
# falla en runtime con "Error loading shared library libssl.so.1.1".
RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
RUN npx prisma generate

COPY src ./src

FROM node:20.18-alpine
RUN apk add --no-cache tini openssl

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8000

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
RUN npm prune --omit=dev
# No se copian seed.js/seed2.js: tienen contraseñas de ejemplo en texto plano
# y no los necesita el runtime (solo generan datos de desarrollo a mano).
COPY --from=builder /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder /app/prisma/migrations ./prisma/migrations
COPY --from=builder /app/prisma/run-migrations.js ./prisma/run-migrations.js
COPY --from=builder /app/src ./src
COPY scripts ./scripts
COPY docker-entrypoint.sh ./

RUN mkdir -p uploads \
    && chmod +x docker-entrypoint.sh \
    && chown -R node:node /app

USER node
EXPOSE 8000

ENTRYPOINT ["tini", "--"]
CMD ["./docker-entrypoint.sh"]
