#!/bin/bash
# Mantém abertas as conexões do Nginx com a API, para a primeira carga não começar lenta.
# Uso na VM 1: sudo bash nginx-permanente.sh
set -e
S=/etc/nginx/sites-available/mensageria-rinha
B=$S.bak-permanente
[ -e "$B" ] || cp -p "$S" "$B"
grep -q 'keepalive_timeout 12h' "$S" || sed -i 's/^\( *\)keepalive 512;/&\n\1keepalive_timeout 12h;\n\1keepalive_requests 1000000;/' "$S"
nginx -t || { cp -p "$B" "$S"; echo "Configuração inválida, original restaurado"; exit 1; }
systemctl reload nginx
grep 'keepalive' "$S"
