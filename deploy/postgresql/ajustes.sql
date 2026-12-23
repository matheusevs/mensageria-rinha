-- Ajustes do PostgreSQL da VM 2, gravados em postgresql.auto.conf.
-- cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 < ajustes.sql
-- shared_buffers só passa a valer após reiniciar o PostgreSQL.
ALTER SYSTEM SET shared_buffers = '768MB';
ALTER SYSTEM SET commit_delay = 1000;
ALTER SYSTEM SET track_wal_io_timing = on;
ALTER SYSTEM SET max_wal_size = '8GB';
ALTER SYSTEM SET min_wal_size = '4GB';
ALTER SYSTEM SET checkpoint_timeout = '30min';
ALTER SYSTEM SET wal_compression = 'lz4';
SELECT pg_reload_conf();
