# Mensageria Rinha

API em JavaScript para receber mensagens simultâneas e registrá-las no protocolo aberto de cada contato.

**URL base na rede local** [http://192.168.0.224](http://192.168.0.224)

## Como funciona

- `POST /eventos` cria ou reutiliza o contato e seu protocolo aberto. Um encerramento fecha o protocolo atual e a próxima mensagem abre outro. Reenvios do mesmo `trace_id` retornam `200` sem reaplicar o evento. O `200` confirma que a transação foi gravada.
- `GET /auditoria?tipo=contatos|protocolos|mensagens` exporta os registros. Envie `proximo_cursor` como `cursor` na próxima consulta até a resposta devolver `null`.

## Infraestrutura atual

![O Nginx da VM 01 distribui as requisições entre as APIs das duas VMs. Ambas gravam no PostgreSQL da VM 02.](docs/infraestrutura.png)
