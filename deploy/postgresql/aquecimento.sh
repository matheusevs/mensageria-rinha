#!/bin/bash
# Recarrega o cache do PostgreSQL depois de cada início. Reinicia o banco uma vez.
# Uso: sudo bash aquecimento.sh
set -e
cd /tmp
P="sudo -u postgres psql -X -v ON_ERROR_STOP=1"
$P -c "ALTER SYSTEM SET shared_preload_libraries = 'pg_prewarm'"
systemctl restart postgresql@16-main
$P -c "SELECT name, setting FROM pg_settings WHERE name IN ('shared_preload_libraries', 'pg_prewarm.autoprewarm')"
