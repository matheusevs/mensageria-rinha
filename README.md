# Mensageria Rinha

API em JavaScript para receber mensagens simultâneas e registrá-las no protocolo aberto de cada contato.

**URL base na rede local** [http://192.168.0.224](http://192.168.0.224)

## Como funciona

- `POST /eventos` cria ou reutiliza o contato e seu protocolo aberto. Um encerramento fecha o protocolo atual e a próxima mensagem abre outro. Reenvios do mesmo `trace_id` retornam `200` sem reaplicar o evento. O `200` confirma que a transação foi gravada.
- `GET /auditoria?tipo=contatos|protocolos|mensagens` exporta os registros. Envie `proximo_cursor` como `cursor` na próxima consulta até a resposta devolver `null`.

## Infraestrutura atual

![O Nginx da VM 01 distribui as requisições entre as APIs das duas VMs. Ambas gravam no PostgreSQL da VM 02.](docs/infraestrutura.png)

## Iniciar com a base limpa

Em `~/mensageria-rinha`, com o Node.js 24 carregado:

1. Pause o envio de eventos e execute `pm2 stop mensageria-rinha` nas duas VMs.
2. Na VM 02, execute `npm run reset -- --confirmar` para apagar os dados da rodada e reiniciar os IDs.
3. Nas duas VMs, execute `pm2 start ecosystem.config.cjs`. Envie os eventos pela URL base.
