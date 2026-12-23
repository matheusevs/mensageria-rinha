# Monitoramento com Prometheus e Grafana

O Prometheus roda no Windows em `http://localhost:9090` e conserva as métricas por sete dias. O [estado dos coletores](http://localhost:9090/targets) mostra se cada fonte está acessível.

| Local | Ferramenta | Porta local na VM | Porta no Windows |
|---|---|---:|---:|
| Windows | Prometheus 3.17.0 | — | 9090 |
| VM 1 (192.168.0.99) | Node Exporter 1.13.1 | 9100 | 19101 |
| VM 1 | Nginx Log Exporter 1.11.0 | 4040 | 14040 |
| VM 2 (192.168.0.170) | Node Exporter 1.13.1 | 9100 | 19102 |
| VM 2 | PostgreSQL Exporter 0.21.1 | 9187 | 19187 |
| Windows | Grafana OSS 13.4.0 | — | 3000 |

Os exporters escutam somente em `127.0.0.1`. O Windows coleta os dados utilizando os túneis SSH com as chaves de host já conhecidas. Isso evita expor as portas de monitoramento na rede.

O Prometheus é iniciado com `--web.external-url=http://127.0.0.1:9090` para que os links dos coletores usem o endereço local.

## Configuração instalada

- O Prometheus coleta o Nginx a cada 3 segundos, com timeout de 2,5 segundos. Os demais exporters são coletados a cada 5 segundos, com timeout de 4 segundos. O Grafana atualiza o dashboard a cada 5 segundos.
- O Node Exporter registra CPU, memória, disco e rede de cada VM. Os alvos têm os rótulos `vm1` e `vm2`.
- O Nginx Log Exporter lê o log de tempos que o balanceador já grava na VM 1. Os rótulos de método, rota e destino permitem acompanhar os eventos e a distribuição entre os backends. O histograma inclui uma faixa de 250 ms.
- O PostgreSQL Exporter usa o usuário de monitoramento `matheus`, com a função de leitura de estatísticas `pg_monitor`. A coleta de tamanho de bancos está desabilitada para evitar trabalho adicional de disco. As consultas de WAL, definidas em [postgres-queries.yml](../deploy/prometheus/postgres-queries.yml), medem bytes, escritas, sincronizações e os respectivos tempos. O tempo limite do collector é de 3 segundos.
- O Prometheus e o Grafana mantêm os dados e processos no Windows. Os serviços das VMs são gerenciados pelo systemd do usuário. Os túneis mantêm as sessões SSH ativas durante o monitoramento.

## Reinstalar em uma máquina limpa

### Windows

Em um PowerShell, baixe os binários oficiais e confira os SHA-256 antes de extrair. As versões instaladas são:

- [Prometheus 3.17.0 (Windows amd64)](https://github.com/prometheus/prometheus/releases/tag/v3.17.0), arquivo `prometheus-3.17.0.windows-amd64.zip`.
- [Grafana OSS 13.4.0 (Windows amd64)](https://grafana.com/grafana/download/13.4.0?edition=oss&platform=windows), arquivo `grafana_13.4.0_47910217634_windows_amd64.tar.gz`.

```powershell
$destino = Join-Path $env:LOCALAPPDATA 'mensageria-monitoramento'
New-Item -ItemType Directory -Path $destino -Force
curl.exe -fL 'https://github.com/prometheus/prometheus/releases/download/v3.17.0/prometheus-3.17.0.windows-amd64.zip' -o "$destino\prometheus.zip"
curl.exe -fL 'https://github.com/prometheus/prometheus/releases/download/v3.17.0/sha256sums.txt' -o "$destino\prometheus-sha256sums.txt"
curl.exe -fL 'https://dl.grafana.com/grafana/release/13.4.0/grafana_13.4.0_47910217634_windows_amd64.tar.gz' -o "$destino\grafana.tar.gz"
certutil -hashfile "$destino\prometheus.zip" SHA256
certutil -hashfile "$destino\grafana.tar.gz" SHA256
```

Compare o resultado do Prometheus com `prometheus-sha256sums.txt`. O SHA-256 do Grafana é `f08399b77b1725de5bdd127d819c642ce8c90bd00ace72f7a7215916ce610029`.

```powershell
tar.exe -xf "$destino\prometheus.zip" -C $destino
tar.exe -xzf "$destino\grafana.tar.gz" -C $destino
```

Os lançadores pressupõem acesso SSH sem senha interativa às duas VMs. Os aliases de chave de host `192.168.0.224` e `192.168.0.117` correspondem às identidades SSH que já estavam cadastradas no Windows antes da troca de IP. Ao configurar outro computador, cadastre as chaves verificadas das VMs usando esses aliases ou ajuste os aliases nos lançadores para os que estiverem cadastrados.

### Node Exporter nas duas VMs

```bash
mkdir -p ~/monitoramento/bin ~/monitoramento/downloads ~/.config/systemd/user
cd ~/monitoramento/downloads
curl -fLO https://github.com/prometheus/node_exporter/releases/download/v1.13.1/node_exporter-1.13.1.linux-amd64.tar.gz
curl -fLo node-checksums.txt https://github.com/prometheus/node_exporter/releases/download/v1.13.1/sha256sums.txt
grep ' node_exporter-1.13.1.linux-amd64.tar.gz$' node-checksums.txt | sha256sum -c -
tar -xzf node_exporter-1.13.1.linux-amd64.tar.gz
install -m 700 node_exporter-1.13.1.linux-amd64/node_exporter ~/monitoramento/bin/
cd ~/mensageria-rinha
install -m 644 deploy/prometheus/node-exporter.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now node-exporter
```

### Nginx Log Exporter na VM 1

```bash
cd ~/monitoramento/downloads
curl -fLO https://github.com/martin-helmich/prometheus-nginxlog-exporter/releases/download/v1.11.0/prometheus-nginxlog-exporter_1.11.0_linux_amd64.tar.gz
curl -fLo nginx-checksums.txt https://github.com/martin-helmich/prometheus-nginxlog-exporter/releases/download/v1.11.0/checksums.txt
grep ' prometheus-nginxlog-exporter_1.11.0_linux_amd64.tar.gz$' nginx-checksums.txt | sha256sum -c -
tar -xzf prometheus-nginxlog-exporter_1.11.0_linux_amd64.tar.gz prometheus-nginxlog-exporter
install -m 700 prometheus-nginxlog-exporter ~/monitoramento/bin/
cd ~/mensageria-rinha
install -m 644 deploy/prometheus/nginxlog.yml ~/monitoramento/
install -m 644 deploy/prometheus/nginxlog-exporter.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now nginxlog-exporter
```

O usuário Linux `matheus` pertence ao grupo `adm`, que já tem permissão de leitura sobre o arquivo `/var/log/nginx/mensageria-rinha-tempos.log`.

### PostgreSQL Exporter na VM 2

Na instalação original, os comandos administrativos abaixo criaram o usuário de monitoramento. Execute a criação apenas se o papel ainda não existir.

```bash
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE matheus LOGIN;"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "GRANT pg_monitor TO matheus;"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "GRANT CONNECT ON DATABASE mensageria_rinha TO matheus;"
```

A conexão é feita localmente pelo socket `/var/run/postgresql`, usando autenticação peer e o mesmo usuário Linux. Isso dispensa credenciais do usuário da API na configuração do exporter.

```bash
cd ~/monitoramento/downloads
curl -fLO https://github.com/prometheus-community/postgres_exporter/releases/download/v0.21.1/postgres_exporter-0.21.1.linux-amd64.tar.gz
curl -fLo postgres-checksums.txt https://github.com/prometheus-community/postgres_exporter/releases/download/v0.21.1/sha256sums.txt
grep ' postgres_exporter-0.21.1.linux-amd64.tar.gz$' postgres-checksums.txt | sha256sum -c -
tar -xzf postgres_exporter-0.21.1.linux-amd64.tar.gz
install -m 700 postgres_exporter-0.21.1.linux-amd64/postgres_exporter ~/monitoramento/bin/
cd ~/mensageria-rinha
install -m 644 deploy/prometheus/postgres-queries.yml ~/monitoramento/
install -m 644 deploy/prometheus/postgres-exporter.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now postgres-exporter
```

## Iniciar

Os binários das VMs estão em `~/monitoramento/bin` e os serviços foram habilitados no systemd do usuário `matheus`. A instalação do Windows fica em `%LOCALAPPDATA%\mensageria-monitoramento`.

No PowerShell, a partir da raiz do repositório:

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\deploy\prometheus\iniciar-windows.ps1
```

Os túneis mantêm a sessão SSH aberta enquanto o monitor está em execução. Se precisar iniciar os serviços manualmente após reiniciar uma VM, use:

```bash
# VM 1
systemctl --user start node-exporter nginxlog-exporter

# VM 2
systemctl --user start node-exporter postgres-exporter
```

O usuário PostgreSQL `matheus` tem a função `pg_monitor` e acesso à base `mensageria_rinha`. O exporter usa o socket Unix e a autenticação peer. As configurações ficam em [deploy/prometheus](../deploy/prometheus).

## Grafana

O Grafana OSS 13.4.0 roda no Windows com o Prometheus local como fonte de dados. O [dashboard de monitoramento](http://127.0.0.1:3000/d/mensageria-infra/mensageria-c2b7-monitoramento) atualiza a cada cinco segundos e reúne tráfego, p99, erros HTTP, CPU, memória, I/O, rede e estatísticas do PostgreSQL. A visualização local é liberada para visitantes. Para editar pelo navegador, entre com a conta administrativa do Grafana e defina sua senha no primeiro acesso.

Para iniciar o Prometheus, os túneis e o Grafana juntos, execute na raiz do repositório:

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\deploy\grafana\iniciar-windows.ps1
```

O dashboard, a fonte de dados e as configurações de provisionamento estão em [deploy/grafana](../deploy/grafana).

## Conferir a coleta

- Em [Targets](http://127.0.0.1:9090/targets), os cinco alvos (Prometheus, dois Node Exporters, Nginx e PostgreSQL) devem estar `UP`.
- `pg_up` deve retornar 1 e `pg_exporter_last_scrape_error` deve retornar 0.
- As métricas HTTP surgem após a aplicação receber tráfego e o Nginx registrar as requisições. Se o Nginx estiver ativo e o log não receber linhas, confira os serviços da API e o uso do endereço correto.
- As configurações e os dashboards ficam no Git. A base de métricas do Prometheus, o banco SQLite do Grafana e os binários baixados ficam no diretório local do Windows.

## Consultas úteis

Na aba de consulta do Prometheus, escolha a visualização de gráfico e um intervalo curto durante a carga.

| Métrica | Expressão PromQL |
|---|---|
| Coletores online | `up` |
| CPU por VM (%) | `100 * (1 - avg by (vm) (rate(node_cpu_seconds_total{mode="idle"}[30s])))` |
| CPU por núcleo (%) | `100 * (1 - rate(node_cpu_seconds_total{mode="idle"}[30s]))` |
| Memória usada (%) | `100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)` |
| Espera por I/O (%) | `100 * avg by (vm) (rate(node_cpu_seconds_total{mode="iowait"}[30s]))` |
| Ocupação do disco (%) | `100 * rate(node_disk_io_time_seconds_total[30s])` |
| Retransmissões TCP/s | `rate(node_netstat_Tcp_RetransSegs[30s])` |
| RPS concluídos de eventos | `sum(rate(mensageria_http_response_count_total{rota="/eventos",metodo="POST"}[10s]))` |
| HTTP 200/s | `sum(rate(mensageria_http_response_count_total{rota="/eventos",metodo="POST",status="200"}[10s]))` |
| Respostas por código/s | `sum by (status) (rate(mensageria_http_response_count_total{rota="/eventos",metodo="POST"}[10s]))` |
| Distribuição por backend/s | `sum by (destino) (rate(mensageria_http_response_count_total{rota="/eventos",metodo="POST"}[10s]))` |
| p99 de HTTP 200 (ms) | `1000 * histogram_quantile(0.99, sum by (le) (rate(mensageria_http_response_time_seconds_hist_bucket{rota="/eventos",metodo="POST",status="200"}[10s])))` |
| Erros de parsing do log | `increase(mensageria_parse_errors_total[1m])` |
| Transações confirmadas/s | `rate(pg_stat_database_xact_commit{datname="mensageria_rinha"}[30s])` |
| Locks | `pg_locks_count{datname="mensageria_rinha"}` |
| Conexões do banco | `pg_stat_activity_count{datname="mensageria_rinha"}` |
| WAL gerado (bytes/s) | `rate(mensageria_wal_wal_bytes[30s])` |
| Tempo médio de sincronização WAL (ms) | `1000 * rate(mensageria_wal_wal_sync_seconds[30s]) / rate(mensageria_wal_wal_sync[30s])` |
| Falhas do exporter PostgreSQL | `pg_exporter_last_scrape_error` |

O Nginx Log Exporter lê somente os registros novos de `mensageria-rinha-tempos.log`. As métricas HTTP passam a aparecer quando o Nginx registra tráfego. O histograma fornece um p99 aproximado do tempo registrado pelo Nginx. O p99 oficial é medido pela máquina do avaliador e inclui a comunicação com o servidor.

As estatísticas das filas de lote e do pool vão para os logs do PM2 quando `DB_POOL_MONITOR=1`. Hoje esse log está desligado. O Prometheus não lê esses logs diretamente. A consulta configurada para as métricas de sincronização do WAL usa o mecanismo de consultas adicionais do PostgreSQL Exporter 0.21.1, que está depreciado nessa versão e deve ser revisado ao atualizar o binário.
