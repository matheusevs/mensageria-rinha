#!/bin/bash
# Alivia a VM durante a prova: pausa o log do Nginx e os exporters.
# Uso, com o usuário matheus: bash modo-prova.sh ligar | desligar
set -e
SITE=/etc/nginx/sites-available/mensageria-rinha
MARCA='access_log off; #prova# '
EXPORTERS=$(systemctl --user list-unit-files --no-legend '*-exporter.service' | awk '{print $1}')

case "$1" in
  ligar)
    if [ -f "$SITE" ] && ! grep -q '#prova#' "$SITE"; then
      sudo sed -i "s|^\( *\)access_log /|\1${MARCA}access_log /|" "$SITE"
    fi
    systemctl --user stop $EXPORTERS ;;
  desligar)
    if [ -f "$SITE" ]; then sudo sed -i "s|${MARCA}||" "$SITE"; fi
    systemctl --user start $EXPORTERS ;;
  *) echo "Uso: bash modo-prova.sh ligar | desligar"; exit 1 ;;
esac

if [ -f "$SITE" ]; then
  sudo nginx -t
  sudo systemctl reload nginx
  grep access_log "$SITE"
fi
systemctl --user is-active $EXPORTERS || true
