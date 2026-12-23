# Mensageria Rinha

API em JavaScript para receber mensagens simultâneas e registrá-las no protocolo aberto de cada contato.

**URL base na rede local** [http://192.168.0.99](http://192.168.0.99)

## Como funciona

- `POST /eventos` cria ou reutiliza o contato e seu protocolo aberto. Um encerramento fecha o protocolo atual e a próxima mensagem abre outro. Reenvios do mesmo `trace_id` retornam `200` sem reaplicar o evento. O `200` confirma que a transação foi gravada.
- `GET /auditoria?tipo=contatos|protocolos|mensagens` exporta os registros. Envie `proximo_cursor` como `cursor` na próxima consulta até a resposta devolver `null`.

## Infraestrutura atual

O Nginx da VM 1 envia as requisições para a API da própria VM 1. A API da VM 2 fica de reserva, e as duas gravam no PostgreSQL da VM 2.

```mermaid
flowchart LR
  C[Cliente] -->|HTTP :80| N
  subgraph VM1["VM 1 | 192.168.0.99"]
    N[Nginx] --> A1["API Node.js<br/>4 workers"]
  end
  subgraph VM2["VM 2 | 192.168.0.170"]
    A2["API Node.js<br/>2 workers, reserva"] --> P[(PostgreSQL 16)]
  end
  N -.->|se a API da VM 1 falhar| A2
  A1 --> P
```
