# Despliegue en el VPS — intranet-ctglobal

Valores fijos de esta app:

- Slug: `intranet-ctglobal`
- Puerto local: **8104** (registrar en `/srv/stacks/PUERTOS.md` — 8102 lo tiene `tu-mina`, 8103 lo tiene el stack `ctglobal` obsoleto; 8104 es el siguiente libre)
- URL: `https://intranet-ctglobal.179-236-90-2.sslip.io` (dominio temporal; el real `intranet.ctglobal.com.co` se deja para un corte de DNS posterior)
- Imágenes: `ghcr.io/jeaariass/intranet-ctglobal-api:<commit7>`, `ghcr.io/jeaariass/intranet-ctglobal-web:<commit7>`
- Backend escucha en `8000` dentro del contenedor (fijo en el Dockerfile vía `PORT=8000`).
- No usa PostGIS: la BD se crea sin `--postgis`.
- Las migraciones (`backend/prisma/run-migrations.js`) corren solas al arrancar el contenedor `backend`.
- `/app/uploads` del backend queda en el volumen con nombre `uploads` (no está en la base de datos; si se recrea el stack sin querer borrar archivos, no tocar ese volumen).

## Base de datos propia (cumple la regla del VPS) + rol para Trámites

Esta app es dueña exclusiva de `ctglobal_platform` — ya **no** la comparte
con Trámites. Trámites tiene su propia base (`tramites`) y llega a
`users`/`geo_projects` por `postgres_fdw`, no compartiendo esta base. Ver
`../4_T_INTRANET/deploy/README.md` ("Bootstrap FDW") y
`../4_T_INTRANET/INTRANET_HANDOFF.md` para el detalle.

Lo único que esta app todavía debe hacerle a `ctglobal_platform` **por
Trámites** es crear el rol de solo-ese-propósito que usa el FDW del otro
lado (no es el rol dueño `app_ctglobal`, es uno aparte, de mínimo
privilegio):

```sql
CREATE ROLE fdw_tramites LOGIN PASSWORD '<contraseña nueva>';
GRANT SELECT, INSERT, UPDATE ON public.users, public.geo_projects TO fdw_tramites;
```

El esquema `public.users` ya trae en este repo los 4 valores de `UserRol`
(`CONTRATISTA`, `CONTABILIDAD`, `SUPERVISION`, `TESORERIA`) y las 11
columnas que pide Trámites (`backend/prisma/schema.prisma`), así que basta
con que esta app corra sus propias migraciones — no hace falta aplicar el
SQL manual de `INTRANET_HANDOFF.md` por separado, solo verificar con los
`SELECT` de su sección 4.

## Migrar los datos del VPS anterior

Usar el dump ya recreado para esta arquitectura, en
`migracion-ctglobal/_recreado-vps-nuevo/ctglobal_platform_2026-12-29.dump`
(corte 2026-12-29; ver `MANIFEST.md` de esa carpeta). **No** usar el
`ctglobal_platform.sql.gz` original de `migracion-ctglobal/2-intranet/`
directamente: ese todavía trae el schema `tramites` adentro, que ahora va
en su propia base — el `.dump` recreado ya tiene solo el schema `public`.

Antes del primer arranque, con la base `ctglobal_platform` todavía vacía:

```bash
# 1. Rol y base (contraseña nueva, nunca la vieja "gispass")
docker exec -i db-postgis psql -U gisuser -d postgres -c \
  "CREATE ROLE app_ctglobal LOGIN PASSWORD '<password-nueva>';"
docker exec -i db-postgis psql -U gisuser -d postgres -c \
  "CREATE DATABASE ctglobal_platform OWNER app_ctglobal;"

# 1b. Rol de solo lectura/escritura mínima para el FDW de Trámites
#     (ver ../4_T_INTRANET/INTRANET_HANDOFF.md §3). Hacerlo ahora, antes
#     de que Trámites se despliegue por primera vez.
docker exec -i db-postgis psql -U gisuser -d ctglobal_platform -c \
  "CREATE ROLE fdw_tramites LOGIN PASSWORD '<otra password nueva>';
   GRANT SELECT, INSERT, UPDATE ON public.users, public.geo_projects TO fdw_tramites;"

# 2. Restaurar el dump recreado (formato custom de pg_dump, --no-owner)
docker exec -i db-postgis pg_restore -U gisuser -d ctglobal_platform \
  --no-owner --no-privileges < ctglobal_platform_2026-12-29.dump

# 3. Dar los permisos al dueño real (el dump no trae owner por --no-owner):
docker exec -i db-postgis psql -U gisuser -d ctglobal_platform -c \
  "GRANT ALL ON ALL TABLES IN SCHEMA public TO app_ctglobal;
   GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO app_ctglobal;"

# 4. Subir los uploads del backend al volumen con nombre del stack
#    (docker-compose.yml de esta app usa volumen nombrado "uploads", no
#    bind mount; confirmar el nombre real con `docker volume ls | grep uploads`
#    antes de copiar — debería ser "intranet-ctglobal_uploads").
mkdir -p /tmp/intranet-uploads
tar xzf uploads.tar.gz -C /tmp/intranet-uploads --strip-components=1
docker run --rm -v intranet-ctglobal_uploads:/dest -v /tmp/intranet-uploads:/src \
  alpine sh -c "cp -a /src/. /dest/ && chown -R 1000:1000 /dest"
rm -rf /tmp/intranet-uploads
```

Luego, al primer arranque del contenedor, `run-migrations.js` solo confirma
que el esquema ya coincide (no debería crear nada nuevo). **No** restaurar
`globals.sql` del backup: recrearía `gisuser` con la contraseña vieja, que
quedó expuesta en texto plano en los `.env` del servidor anterior.

## Pasos

1. `mkdir -p /srv/stacks/intranet-ctglobal`
   Copiar `docker-compose.yml` de este repo ahí tal cual (ya trae el puerto 8104 y los nombres correctos).

2. Crear la base siguiendo la sección "Migrar los datos del VPS anterior" (no `nueva-bd-app.sh`).

3. Completar `/srv/stacks/intranet-ctglobal/.env` (ver `deploy/.env.example` de este repo):
   - `TAG=<commit7>` del primer build publicado por CI (ver pestaña Actions / paquetes en GHCR).
   - `DB_PASSWORD` = la contraseña nueva creada arriba para `app_ctglobal`.
   - `JWT_SECRET` (generar uno nuevo y fuerte, no reusar el del `.env` viejo).
   - `JWT_EXPIRES_IN=8h`
   - `TRAMITES_NOTIF_URL` y `TRAMITES_SERVICE_TOKEN` (esta intranet se integra con Trámites).
   - `chmod 600 .env`

4. Sitio nginx: copiar `_plantilla-app.conf` → `/etc/nginx/sites-available/intranet-ctglobal`, con
   `server_name intranet-ctglobal.179-236-90-2.sslip.io;` y `proxy_pass http://127.0.0.1:8104;`.
   Certbot (webroot) para TLS. `nginx -t && systemctl reload nginx`.

5. `/srv/scripts/portainer-stack.sh intranet-ctglobal --pull`

6. Verificar: `curl -I https://intranet-ctglobal.179-236-90-2.sslip.io/api/health`

7. Registrar el puerto 8104 en `/srv/stacks/PUERTOS.md`.

## Nueva versión

Cambiar `TAG` en el `.env` y `/srv/scripts/portainer-stack.sh intranet-ctglobal --pull`.
Revertir = volver al `TAG` anterior y repetir.

## Primer arranque: usuario admin

La BD nueva no trae usuarios. El seed (`backend/prisma/seed.js`) crea un admin con contraseña
fija de ejemplo — **no se ejecuta automáticamente en el contenedor**. Para la primera carga,
ejecutar una vez manualmente y cambiar la contraseña después de iniciar sesión:

```
docker exec -it intranet-ctglobal-backend node prisma/seed.js
```
