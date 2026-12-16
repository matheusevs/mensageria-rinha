# Mensageria Rinha

API em JavaScript para receber mensagens simultâneas e registrá-las no protocolo aberto de cada contato.

**URL base na rede local** [http://192.168.0.224](http://192.168.0.224)

## Como funciona

- `POST /eventos` cria ou reutiliza o contato e seu protocolo aberto. Um encerramento fecha o protocolo atual e a próxima mensagem abre outro. Reenvios do mesmo `trace_id` retornam `200` sem reaplicar o evento. O `200` confirma que a transação foi gravada.
- `GET /auditoria?tipo=contatos|protocolos|mensagens` exporta os registros. Envie `proximo_cursor` como `cursor` na próxima consulta até a resposta devolver `null`.

## Infraestrutura atual

```mermaid
flowchart LR
    cliente["Cliente / avaliador"] -->|"HTTP :80"| nginx

    subgraph vm1["VM 01 · 192.168.0.224"]
        nginx["Nginx · round robin"]
        api1["Node.js · 2 processos PM2<br/>127.0.0.1:3000"]
    end

    subgraph vm2["VM 02 · 192.168.0.117"]
        api2["Node.js · 2 processos PM2<br/>192.168.0.117:3000"]
        banco[("PostgreSQL 16 · :5432<br/>mensageria_rinha")]
    end

    nginx --> api1
    nginx --> api2
    api1 --> banco
    api2 --> banco
```

## Iniciar com a base limpa

Em `~/mensageria-rinha`, com o Node.js 24 carregado:

1. Pause o envio de eventos e execute `pm2 stop mensageria-rinha` nas duas VMs.
2. Na VM 02, execute `npm run reset -- --confirmar` para apagar os dados da rodada e reiniciar os IDs.
3. Nas duas VMs, execute `pm2 start ecosystem.config.cjs`. Envie os eventos pela URL base.

<details>
<summary>Primeira instalação nas duas VMs</summary>

1. Na VM 02, crie o banco com `sudo -u postgres createdb --owner=mensageria mensageria_rinha`, usando o usuário PostgreSQL `mensageria` já provisionado. Adicione a regra abaixo ao `pg_hba.conf` e execute `sudo systemctl reload postgresql@16-main`.

   ```conf
   host mensageria_rinha mensageria 192.168.0.224/32 scram-sha-256
   ```

2. Nas duas VMs, coloque o projeto em `~/mensageria-rinha`, carregue o Node.js 24 e execute `npm ci --omit=dev --ignore-scripts`. Copie `.env.example` para `.env` e preencha `DB_PASSWORD`.

   | Variável | VM 01 | VM 02 |
   |---|---|---|
   | `HOST` | `127.0.0.1` | `192.168.0.117` |
   | `DB_HOST` | `192.168.0.117` | `127.0.0.1` |

3. Na VM 02, execute `npm run migrate`. Depois, nas duas VMs, execute `pm2 start ecosystem.config.cjs` e `pm2 save`.
4. Na VM 01, habilite o balanceador.

   ```sh
   sudo install -m 0644 deploy/nginx.conf /etc/nginx/sites-available/mensageria-rinha
   sudo ln -s /etc/nginx/sites-available/mensageria-rinha /etc/nginx/sites-enabled/mensageria-rinha
   sudo systemctl reload nginx
   ```

</details>
