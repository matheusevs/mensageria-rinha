import pg from 'pg';

export const configuracaoBanco = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME ?? 'mensageria_rinha',
  user: process.env.DB_USER ?? 'mensageria',
  password: process.env.DB_PASSWORD,
  options: '-c synchronous_commit=on -c default_transaction_isolation=read\\ committed',
};

export function abrirBanco() {
  return new pg.Pool({ ...configuracaoBanco, max: Number(process.env.DB_POOL_MAX ?? 8) });
}

export function gravarEvento(banco, { tipo, trace_id, chave_contato, texto }) {
  return banco.query({
    name: 'processar_evento',
    text: 'SELECT rinha.processar_evento($1, $2, $3, $4)',
    values: [tipo, trace_id, chave_contato, tipo === 'mensagem' ? texto : null],
  });
}

const tamanhoLote = 64;
const esperaLoteMs = 5;

export function criarGravadorEventos(banco) {
  const fila = [];
  let temporizador;
  let processamento;
  let mensagensEmVoo = 0;
  let lotesGravados = 0;
  let mensagensEmLotes = 0;
  let falhasLote = 0;

  async function processarLote(lote) {
    mensagensEmVoo = lote.length;
    try {
      if (lote.length === 1) {
        await gravarEvento(banco, lote[0].evento);
      } else {
        await banco.query({
          name: 'processar_mensagens_lote',
          text: 'SELECT rinha.processar_mensagens_lote($1::text[], $2::text[], $3::text[])',
          values: [
            lote.map(({ evento }) => evento.trace_id),
            lote.map(({ evento }) => evento.chave_contato),
            lote.map(({ evento }) => evento.texto),
          ],
        });
      }
      lotesGravados++;
      mensagensEmLotes += lote.length;
      for (const { resolver } of lote) resolver();
    } catch (erro) {
      falhasLote++;
      if (lote.length === 1) {
        lote[0].rejeitar(erro);
        return;
      }

      // A idempotência permite recuperar individualmente os eventos de uma transação com falha.
      for (const { evento, resolver, rejeitar } of lote) {
        try {
          await gravarEvento(banco, evento);
          resolver();
        } catch (erroIndividual) {
          rejeitar(erroIndividual);
        }
      }
    } finally {
      mensagensEmVoo = 0;
    }
  }

  function iniciarProcessamento() {
    if (processamento || !fila.length) return;
    clearTimeout(temporizador);
    temporizador = undefined;
    processamento = (async () => {
      while (fila.length) {
        await processarLote(fila.splice(0, tamanhoLote));
      }
    })().finally(() => {
      processamento = undefined;
      if (fila.length) iniciarProcessamento();
    });
  }

  function gravar(evento) {
    if (evento.tipo === 'encerramento') return gravarEvento(banco, evento);

    return new Promise((resolver, rejeitar) => {
      fila.push({ evento, resolver, rejeitar });
      if (processamento) return;
      if (fila.length >= tamanhoLote) iniciarProcessamento();
      else temporizador ??= setTimeout(iniciarProcessamento, esperaLoteMs);
    });
  }

  async function drenar() {
    iniciarProcessamento();
    while (processamento) await processamento;
  }

  function metricas() {
    return {
      filaLote: fila.length,
      mensagensEmVoo,
      lotesGravados,
      mensagensEmLotes,
      falhasLote,
    };
  }

  return { gravar, drenar, metricas };
}

const colunasAuditoria = {
  contatos: 'id::text AS id, chave_contato',
  protocolos: 'id::text AS id, contato_id::text AS contato_id, status',
  mensagens: 'id::text AS id, trace_id, protocolo_id::text AS protocolo_id, texto',
};

const tamanhoPagina = 1000;

export function tipoAuditavel(tipo) {
  return Object.hasOwn(colunasAuditoria, tipo);
}

export async function consultarAuditoria(banco, tipo, cursor) {
  const comCursor = cursor !== null;
  const { rows: registros } = await banco.query({
    name: `auditoria_${tipo}${comCursor ? '_cursor' : ''}`,
    text: `
      SELECT ${colunasAuditoria[tipo]}
      FROM rinha.${tipo} AS registro
      ${comCursor ? 'WHERE registro.id > $2::bigint' : ''}
      ORDER BY registro.id
      LIMIT $1
    `,
    values: comCursor ? [tamanhoPagina + 1, cursor] : [tamanhoPagina + 1],
  });

  let proximoCursor = null;
  if (registros.length > tamanhoPagina) {
    registros.pop();
    proximoCursor = registros.at(-1).id;
  }
  return { registros, proximo_cursor: proximoCursor };
}
