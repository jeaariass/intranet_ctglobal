#!/bin/sh
set -e

echo "Ejecutando migraciones..."
node prisma/run-migrations.js

echo "Iniciando servidor..."
exec node src/server.js
