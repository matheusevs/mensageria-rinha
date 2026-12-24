#!/bin/bash
# Mantém abertas as conexões do Nginx com a API quando não há carga, para a primeira carga não começar lenta.
# Uso na VM 1: sudo bash nginx-permanente.sh
set -e
S=/etc/nginx/sites-available/mensageria-rinha
B=$S.bak-permanente
[ -e "$B" ] || cp -p "$S" "$B"
A=$(mktemp); cp -p "$S" "$A"
grep -q 'keepalive_timeout 12h' "$S" || sed -i 's/^\( *\)keepalive 512;/&\n\1keepalive_timeout 12h;/' "$S"
# Sob carga, o Nginx precisa renovar as conexões para dividir bem entre as instâncias da API.
sed -i '/^ *keepalive_requests 1000000;/d' "$S"
nginx -t || { cp -p "$A" "$S"; echo "Configuração inválida, anterior restaurada"; exit 1; }
rm -f "$A"
systemctl reload nginx
grep 'keepalive' "$S"
