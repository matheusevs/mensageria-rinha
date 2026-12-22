# Configuração da infraestrutura

## Topologia

As duas VMs rodam no VirtualBox, com 4 vCPUs, 3,8 GiB de RAM visíveis no Linux e disco virtual de 50 GiB cada. O avaliador usa `http://192.168.0.99`.

| Máquina | Serviços | Endereço da API | Endereço do banco para a API |
|---|---|---|---|
| VM 1 `192.168.0.99` | Nginx 1.24.0 e Node.js | `127.0.0.1:3000` | `192.168.0.101:5432` |
| VM 2 `192.168.0.101` | Node.js e PostgreSQL 16.16 | `192.168.0.101:3000` | `127.0.0.1:5432` |

As duas APIs gravam na mesma base, `mensageria_rinha`, na VM 2.

## Nginx da VM 1

O [arquivo do balanceador](../deploy/nginx.conf) corresponde ao site em `/etc/nginx/sites-available/mensageria-rinha`. Ele escuta na porta 80 e distribui as requisições entre as duas APIs.

| Ajuste | Valor ativo | Motivo |
|---|---|---|
| `keepalive` no `upstream` | `64` | Permite guardar até 64 conexões ociosas com os backends por worker do Nginx. |
| `proxy_http_version` | `1.1` | Permite usar conexões HTTP persistentes com as APIs. |
| `proxy_set_header Connection` | `""` | Remove o cabeçalho `Connection` no encaminhamento ao backend. |
| Log de tempos | `/var/log/nginx/mensageria-rinha-tempos.log` | Registra status, backend, tempo total, tempo de conexão e tempo de resposta da API. |

Em `/etc/nginx/nginx.conf`, o Nginx usa `worker_processes auto` e `worker_connections 768`. A diretiva `worker_rlimit_nofile` está ausente e o limite efetivo de arquivos abertos voltou a 1.024 por worker.

## PostgreSQL da VM 2

| Configuração | Inicial | Ativa | Motivo |
|---|---:|---:|---|
| `shared_buffers` | `128MB` | `768MB` | Reserva mais memória para páginas de tabelas e índices. |
| `commit_delay` | `0` | `1000` µs | Permite uma espera curta quando há transações concorrentes suficientes para compartilhar uma sincronização do WAL. |
| `track_wal_io_timing` | `off` | `on` | Mede o tempo de escrita e sincronização do WAL. |

A configuração efetiva também usa `synchronous_commit=on`, `fsync=on`, `wal_sync_method=fdatasync`, `commit_siblings=5`, `max_connections=100`, `max_wal_size=1GB` e `checkpoint_timeout=5min`. A migração [003 de processamento em lote](../src/database/migrations/003_processamento_em_lote.sql) está aplicada.

## API e PM2

- Cada VM roda Node.js 24.23.0 com dois workers PM2 em modo `cluster`. O `DB_POOL_MAX=8` permite até oito conexões por worker, totalizando até 32 conexões das APIs com o PostgreSQL.
- Cada worker reúne até 64 mensagens por transação, com uma janela inicial de 5 ms ao começar a fila e um lote em execução por vez. Os encerramentos seguem o fluxo individual. A API responde `200` após o commit.
- O monitor `DB_POOL_MONITOR=1` registra a ocupação do pool, a fila de lotes e os contadores de gravação nos logs do PM2.

## Monitoramento

O Prometheus e o Grafana rodam no Windows. As duas VMs têm Node Exporter, a VM 1 tem Nginx Log Exporter e a VM 2 tem PostgreSQL Exporter. A instalação, o provisionamento do dashboard, os túneis SSH e as consultas de monitoramento estão documentados em [monitoramento.md](monitoramento.md).

## Resultado oficial e rollback

Com keep-alive, PostgreSQL ajustado e processamento em lote, a rodada oficial registrou **4.000 RPS estáveis**, **p99 de 237,3 ms** e auditoria aprovada. Em 4.500 RPS, o p99 passou para 2.051 ms.

Em seguida, a VM 1 foi avaliada com `worker_connections 8192` e `worker_rlimit_nofile 65536`. Nessa rodada, a maior taxa estável caiu para **800 RPS**. No alvo de 4.000 RPS, o avaliador confirmou 3.713,9 RPS com **p99 de 8.632,8 ms**. Durante a carga, o pico observado na VM 1 foi de 7.851 mensagens aguardando lote, somadas as filas dos dois workers.

O rollback na VM 1 foi confirmado com `worker_connections 768` e sem a diretiva `worker_rlimit_nofile`. Os valores atuais acima descrevem a configuração em uso após o rollback.
