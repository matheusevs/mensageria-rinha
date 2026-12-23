# Configuração das VMs

```
Cliente → Nginx (VM 1) → API (VM 1) → PostgreSQL (VM 2)
                └ reserva: API (VM 2) ┘
```

## Visão geral

| | VM 1 | VM 2 |
|---|---|---|
| IP | `192.168.0.99` | `192.168.0.170` |
| Função | Nginx + API principal | PostgreSQL + API reserva |
| **Instâncias no PM2** | **4** | **2** |
| Endereço da API | `127.0.0.1:3000` | `192.168.0.170:3000` |
| Máquina | 4 vCPUs, 4 GB de RAM | 4 vCPUs, 4 GB de RAM |

Ambas usam Ubuntu 24.04, Node.js 24.23.0 e PM2 7.1.4.

## API (PM2)

| Configuração | Valor |
|---|---|
| Modo | `cluster` |
| Conexões com o banco | até 8 por instância |
| Lote de gravação | até 64 mensagens ou 5 ms |
| Espera para reiniciar | 1 s |
| Espera para encerrar | 30 s |
| Log do pool | desligado |
| Início no boot | automático (`pm2-matheus`) |

A quantidade de instâncias fica em `API_WORKERS`, no `.env` de cada VM.

## Nginx (VM 1)

| Configuração | Valor | Para quê |
|---|---|---|
| API da VM 2 | `backup` | Só recebe tráfego se a da VM 1 falhar |
| `keepalive` | `512` | Reaproveita conexões com a API e evita travadas em picos |
| `worker_connections` | `8192` | Aguenta picos sem recusar conexões |
| `worker_rlimit_nofile` | `32768` | Libera arquivos para essas conexões |
| Log de tempos | ligado | Alimenta o Grafana |

Arquivo: [nginx.conf](../deploy/nginx.conf) (os limites de conexão ficam no `/etc/nginx/nginx.conf`, via [nginx-conexoes.sh](../deploy/nginx-conexoes.sh))

## PostgreSQL 16 (VM 2)

| Configuração | Padrão | Atual | Para quê |
|---|---|---|---|
| `shared_buffers` | 128 MB | **768 MB** | Mais cache em memória |
| `max_wal_size` | 1 GB | **8 GB** | Menos checkpoints |
| `min_wal_size` | 80 MB | **4 GB** | Mantém arquivos de WAL prontos e evita pausas |
| `checkpoint_timeout` | 5 min | **30 min** | Menos checkpoints |
| `wal_compression` | off | **lz4** | Grava menos no disco |
| `commit_delay` | 0 | **1000 µs** | Agrupa gravações |
| `track_wal_io_timing` | off | **on** | Mede o tempo do disco |
| `shared_preload_libraries` | vazio | **`pg_prewarm`** | Recarrega o cache após reiniciar |
| `listen_addresses` | localhost | **+ `192.168.0.170`** | Aceita a API da VM 1 |

Arquivo: [ajustes.sql](../deploy/postgresql/ajustes.sql) (o `listen_addresses` fica no `postgresql.conf`; o `pg_prewarm`, no [aquecimento.sh](../deploy/postgresql/aquecimento.sh); os arquivos de WAL são criados pelo [reserva-wal.sh](../deploy/postgresql/reserva-wal.sh))

O índice de `trace_id` em `mensagens` foi removido por ser duplicado. A tabela `eventos_processados` já impede repetição.

As funções de gravação usam sempre os índices, mesmo com o banco vazio.

## Rede e firewall

- A VM 2 libera as portas `5432` e `3000` para a VM 1.
- **Pendente:** reservar os IPs no DHCP. Se mudarem, as VMs perdem a comunicação.

| VM | MAC |
|---|---|
| VM 1 | `08:00:27:7e:0f:88` |
| VM 2 | `08:00:27:13:15:81` |

## Modo de prova

Pausa o log do Nginx e os exporters para liberar CPU. O Grafana fica sem dados enquanto estiver ligado. Rode nas duas VMs:

```bash
bash ~/mensageria-rinha/deploy/modo-prova.sh ligar     # antes da prova
bash ~/mensageria-rinha/deploy/modo-prova.sh desligar  # depois
```

## Depois de reiniciar uma VM

A API volta sozinha. Só o monitoramento precisa ser religado, no Windows:

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\deploy\prometheus\iniciar-windows.ps1
```

Mais detalhes em [monitoramento.md](monitoramento.md).
