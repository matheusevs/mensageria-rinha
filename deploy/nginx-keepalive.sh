#!/bin/bash
# Aumenta de 64 para 512 as conexões com a API que cada worker do Nginx reaproveita.
# Uso na VM 1: sudo bash nginx-keepalive.sh
set -e
S=/etc/nginx/sites-available/mensageria-rinha
B=$S.bak-keepalive
[ -e "$B" ] || cp -p "$S" "$B"
sed -i 's/^\( *keepalive\) 64;/\1 512;/' "$S"
nginx -t || { cp -p "$B" "$S"; echo "Configuração inválida, original restaurado"; exit 1; }
systemctl reload nginx
grep 'keepalive ' "$S"
