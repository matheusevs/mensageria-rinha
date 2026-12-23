#!/bin/bash
# Mantém 4 GB de arquivos de WAL prontos, para o banco não parar criando arquivos durante a carga.
# Uso na VM 2, sem carga: sudo bash reserva-wal.sh (não reinicia o banco)
set -e
cd /tmp
P="sudo -u postgres psql -X -q -v ON_ERROR_STOP=1"
LIVRE=$(df --output=avail -BG /var/lib/postgresql | tail -1 | tr -dc 0-9)
[ "$LIVRE" -ge 10 ] || { echo "Menos de 10 GB livres, nada foi alterado"; exit 1; }
$P -c "ALTER SYSTEM SET min_wal_size = '4GB'" -c "SELECT pg_reload_conf()" > /dev/null
echo "Criando os arquivos, aguarde cerca de 1 minuto..."
$P -c "DO \$\$ BEGIN FOR i IN 1..240 LOOP PERFORM pg_logical_emit_message(false, 'reserva', 'x'); PERFORM pg_switch_wal(); END LOOP; END \$\$" -c "CHECKPOINT"
$P -c "SELECT current_setting('min_wal_size') AS min_wal_size, count(*) FILTER (WHERE name > pg_walfile_name(pg_current_wal_lsn())) AS arquivos_prontos, pg_size_pretty(sum(size)) AS total FROM pg_ls_waldir() WHERE name ~ '^[0-9A-F]{24}\$'"
