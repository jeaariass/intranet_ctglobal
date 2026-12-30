FROM node:20.18-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Vite incrusta las VITE_* en el build estático; tienen que estar en build
# time (el .env real queda fuera del contexto por .dockerignore).
ARG VITE_PUBLIC_URL=https://intranet-ctglobal.179-236-90-2.sslip.io
ARG VITE_TRAMITES_URL=https://tramites-ctglobal.179-236-90-2.sslip.io
ENV VITE_PUBLIC_URL=$VITE_PUBLIC_URL
ENV VITE_TRAMITES_URL=$VITE_TRAMITES_URL
RUN npm run build

FROM nginx:1.27-alpine

RUN apk add --no-cache libcap \
    && setcap cap_net_bind_service=+ep /usr/sbin/nginx \
    && chown -R nginx:nginx /var/cache/nginx /var/run /usr/share/nginx/html /etc/nginx/conf.d \
    && touch /var/run/nginx.pid \
    && chown nginx:nginx /var/run/nginx.pid

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

USER nginx
EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
