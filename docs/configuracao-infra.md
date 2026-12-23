# Configuração da infraestrutura

Estado das VMs conferido em 23/12/2026.

## Topologia

As duas VMs rodam no VirtualBox, sobre o Hyper-V do Windows, com 4 vCPUs, 4 GiB de RAM configurados (3,8 GiB visíveis no Linux) e disco virtual de 50 GiB em controladora SATA AHCI. A rede usa bridge pela Realtek PCIe GbE do Windows e adaptador virtual Intel PRO/1000 MT (`82540EM`). As interfaces `enp0s3` usam MTU 1500 e recebem seus IPs por DHCP.

O avaliador acessa a API pelo [balanceador da VM 1](http://192.168.0.99).

| Máquina | Serviços da mensageria | Endereço da API | Endereço do banco para a API |
|---|---|---|---|
| VM 1 `ctnsouza` (`192.168.0.99`) | Nginx 1.24.0 e Node.js | `127.0.0.1:3000` | `192.168.0.170:5432` |
| VM 2 `maquina2` (`192.168.0.170`) | Node.js e PostgreSQL 16.16 | `192.168.0.170:3000` | `127.0.0.1:5432` |

As duas APIs gravam na mesma base, `mensageria_rinha`, na VM 2.

Para manter os endereços, a reserva precisa ser feita no servidor DHCP que atende a rede. Os leases atuais são `192.168.0.99` para a VM 1 (MAC `08:00:27:7e:0f:88`) e `192.168.0.170` para a VM 2 (MAC `08:00:27:13:15:81`). As reservas estão pendentes.

## Nginx da VM 1

O [arquivo do balanceador](../deploy/nginx.conf) corresponde ao site em `/etc/nginx/sites-available/mensageria-rinha`. Ele escuta na porta 80 e envia as requisições para a API da VM 1. A API da VM 2 está marcada como `backup` e só recebe tráfego quando a da VM 1 está indisponível. Isso libera a CPU da VM 2 para o PostgreSQL.

| Ajuste | Valor ativo | Motivo |
|---|---|---|
| `keepalive` no `upstream` | `64` | Permite guardar até 64 conexões ociosas com os backends por worker do Nginx. |
| `proxy_http_version` | `1.1` | Permite usar conexões HTTP persistentes com as APIs. |
| `proxy_set_header Connection` | `""` | Remove o cabeçalho `Connection` no encaminhamento ao backend. |
| Log de tempos | `/var/log/nginx/mensageria-rinha-tempos.log`, com buffer de 64 KiB e flush de 1 s | Registra status, backend, tempo total, tempo de conexão e tempo de resposta da API. |

As configurações do sistema ficam em `/etc/nginx/nginx.conf`. O Nginx usa `worker_processes auto` (quatro workers ativos) e `worker_connections 768`. Os workers têm limite de 1.024 arquivos abertos, com teto de 524.288. A diretiva `worker_rlimit_nofile` está ausente.

O site `/etc/nginx/sites-available/default` também está habilitado na VM 1. Ele usa o upstream separado `servidores`, com os mesmos dois backends. Na VM 2, o Nginx da porta 80 serve o site padrão de `/var/www/html`. O balanceador acessa o Node.js da VM 2 diretamente na porta 3000.

## PostgreSQL da VM 2

| Configuração | Inicial | Ativa | Motivo |
|---|---:|---:|---|
| `shared_buffers` | `128MB` | `768MB` | Reserva mais memória para páginas de tabelas e índices. |
| `commit_delay` | `0` | `1000` µs | Permite uma espera curta quando há transações concorrentes suficientes para compartilhar uma sincronização do WAL. |
| `listen_addresses` | `localhost` | `127.0.0.1,192.168.0.170` | Permite a conexão da API da VM 1. |
| `track_wal_io_timing` | `off` | `on` | Mede o tempo de escrita e sincronização do WAL. |
| `max_wal_size` | `1GB` | `8GB` | Evita checkpoints forçados durante a carga. |
| `checkpoint_timeout` | `5min` | `30min` | Reduz a regravação de páginas inteiras no WAL, que ocorre após cada checkpoint. |
| `wal_compression` | `off` | `lz4` | Comprime as páginas inteiras gravadas no WAL. |

O `listen_addresses` está no `postgresql.conf`. Os demais ajustes estão em [ajustes.sql](../deploy/postgresql/ajustes.sql) e ficam gravados no `postgresql.auto.conf`, que prevalece sobre o `postgresql.conf`. O WAL pode ocupar cerca de 8 GB, e a recuperação após uma queda pode demorar mais. Com `commit_siblings=5`, o `commit_delay` quase não atua com os quatro workers da VM 1.

O cluster `16/main` carrega `/etc/postgresql/16/main/postgresql.conf`. Escuta na porta `5432` em `127.0.0.1` e `192.168.0.170`. A configuração efetiva também usa `synchronous_commit=on`, `fsync=on`, `wal_sync_method=fdatasync`, `commit_siblings=5`, `max_connections=100`, `work_mem=4MB` e `effective_cache_size=4GB`. A função da migração [003 de processamento em lote](../src/database/migrations/003_processamento_em_lote.sql) está instalada.

Na troca de IP, o `pg_hba.conf` foi ajustado para usar o novo IP da VM 1, `192.168.0.99`. Na VM 2, o UFW está ativo e a troca incluiu liberações TCP de origem `192.168.0.99` para as portas `5432` e `3000`. A listagem completa do firewall e a leitura do `pg_hba.conf` dependem de acesso administrativo e ficaram fora da conferência.

## API e PM2

- A VM 1 usa **quatro workers** e a VM 2, **dois**, em modo `cluster`, com Node.js 24.23.0 e PM2 7.1.4. O [ecosystem.config.cjs](../ecosystem.config.cjs) lê a quantidade de `API_WORKERS` no `.env` de cada VM.
- Cada VM usa seu próprio `.env` em `~/mensageria-rinha`. Os valores de `HOST` e `DB_HOST` seguem a tabela de topologia. Ambas usam `PORT=3000`, `DB_PORT=5432`, `DB_NAME=mensageria_rinha` e `DB_POOL_MAX=8`, somando um máximo de 48 conexões das APIs com o PostgreSQL.
- Cada worker reúne até 64 mensagens por transação, com uma janela inicial de 5 ms ao começar a fila e um lote em execução por vez. Os encerramentos seguem o fluxo individual. A API responde `200` após o commit.
- O log do pool está desligado (`DB_POOL_MONITOR=0`). Com o valor `1`, cada worker registra a ocupação do pool, a fila de lotes e os contadores de gravação em `~/.pm2/logs`.
- A lista de processos foi salva com `pm2 save` nas duas VMs. A unidade `pm2-matheus` está habilitada no systemd das duas para restaurar essa lista no boot. Um complemento em `/etc/systemd/system/pm2-matheus.service.d/pasta.conf` define `~/mensageria-rinha` como pasta de trabalho, necessária para encontrar o `.env`. Após reiniciar uma VM, execute o [iniciar-windows.ps1](../deploy/prometheus/iniciar-windows.ps1) para recriar os túneis do monitoramento.

## Monitoramento

O Prometheus e o Grafana rodam no Windows. As duas VMs têm Node Exporter em `127.0.0.1:9100`. A VM 1 tem Nginx Log Exporter em `127.0.0.1:4040`, com acesso ao log pelo grupo `adm`. A VM 2 tem PostgreSQL Exporter em `127.0.0.1:9187`, usando o papel local `matheus` com `pg_monitor` e autenticação peer pelo socket Unix.

Os binários ficam em `~/monitoramento/bin` e as unidades instaladas em `~/.config/systemd/user`. Os serviços estão habilitados no systemd do usuário `matheus`, cujo `linger` está desabilitado. Os exporters são acessados pelo Windows via túneis SSH. A instalação, o provisionamento do dashboard e as consultas estão em [monitoramento.md](monitoramento.md).

## Estado do código e da configuração no Git

Os checkouts das duas VMs acompanham a `main`.

O site principal do Nginx, as unidades e os arquivos dos exporters, e as configurações instaladas do Prometheus e do Grafana conferem com os arquivos versionados. As configurações globais em `/etc`, os sites padrão do Nginx, o firewall, os `.env`, o estado do PM2 e as configurações do VirtualBox são administrados em cada ambiente.
