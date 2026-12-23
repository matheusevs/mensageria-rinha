#!/bin/bash
# Aumenta o limite de conexões do Nginx de 768 para 8192 por worker.
set -e
F=/etc/nginx/nginx.conf
B=$F.bak-conexoes
[ -e "$B" ] || cp -p "$F" "$B"
sed -i 's/worker_connections 768;/worker_connections 8192;/' "$F"
grep -q '^worker_rlimit_nofile' "$F" || sed -i '/^worker_processes/a worker_rlimit_nofile 32768;' "$F"
nginx -t || { cp -p "$B" "$F"; echo "Configuração inválida, original restaurado"; exit 1; }
systemctl reload nginx
grep -E 'worker_(connections|rlimit_nofile)' "$F"
