import { once } from 'node:events';
import { createServer } from 'node:http';
import { abrirBanco, consultarAuditoria, criarGravadorEventos, tipoAuditavel } from './banco.js';

const limiteCorpo = 1024 * 1024;
const banco = abrirBanco();
const gravador = criarGravadorEventos(banco);
// Precisa ser maior que o keepalive_timeout do Nginx (12 h), que mantém as conexões abertas entre as cargas.
const servidor = createServer({ keepAliveTimeout: 13 * 60 * 60 * 1000 }, atender);

async function atender(pedido, resposta) {
  try {
    const separador = pedido.url.indexOf('?');
    const caminho = separador === -1 ? pedido.url : pedido.url.slice(0, separador);

    if (pedido.method === 'POST' && caminho === '/eventos') {
      return await receberEvento(pedido, resposta);
    }
    if (pedido.method === 'GET' && caminho === '/auditoria') {
      const consulta = separador === -1 ? '' : pedido.url.slice(separador + 1);
      return await enviarAuditoria(consulta, resposta);
    }
    responder(resposta, 404, { erro: 'Rota não encontrada' });
  } catch (erro) {
    if (resposta.destroyed || resposta.writableEnded) return;
    console.error('Falha na requisição', erro.code ?? erro.name);
    responder(resposta, 500, { erro: 'Falha interna' });
  }
}

async function receberEvento(pedido, resposta) {
  const [conteudo] = (pedido.headers['content-type'] ?? '').split(';', 1);
  if (conteudo.trim().toLowerCase() !== 'application/json') {
    return rejeitarCorpo(resposta, 415);
  }
  if (Number(pedido.headers['content-length']) > limiteCorpo) {
    return rejeitarCorpo(resposta, 413);
  }

  const partes = [];
  let bytes = 0;
  for await (const parte of pedido.iterator({ destroyOnReturn: false })) {
    bytes += parte.length;
    if (bytes > limiteCorpo) return rejeitarCorpo(resposta, 413);
    partes.push(parte);
  }

  let evento;
  try {
    evento = JSON.parse(Buffer.concat(partes, bytes).toString('utf8'));
  } catch {
    return responder(resposta, 400, { erro: 'JSON inválido' });
  }

  const { tipo, trace_id, chave_contato, texto } = evento ?? {};
  if (!chaveValida(trace_id) || !chaveValida(chave_contato) ||
      (tipo !== 'mensagem' && tipo !== 'encerramento') ||
      (tipo === 'mensagem' && (typeof texto !== 'string' || texto.includes('\0')))) {
    return responder(resposta, 400, { erro: 'Evento inválido' });
  }

  await gravador.gravar(evento);
  resposta.writeHead(200).end();
}

function chaveValida(chave) {
  return typeof chave === 'string' && chave.length > 0 &&
    Buffer.byteLength(chave) <= 2000 && !chave.includes('\0');
}

async function enviarAuditoria(consulta, resposta) {
  const parametros = new URLSearchParams(consulta);
  const tipo = parametros.get('tipo');
  const cursor = parametros.get('cursor');
  if (!tipoAuditavel(tipo)) {
    return responder(resposta, 400, { erro: 'Tipo de auditoria inválido' });
  }
  if (cursor !== null && !cursorValido(cursor)) {
    return responder(resposta, 400, { erro: 'Cursor inválido' });
  }
  responder(resposta, 200, await consultarAuditoria(banco, tipo, cursor));
}

function cursorValido(cursor) {
  if (!/^-?\d{1,19}$/.test(cursor)) return false;
  const id = BigInt(cursor);
  return id >= -(2n ** 63n) && id < 2n ** 63n;
}

function rejeitarCorpo(resposta, status) {
  resposta.setHeader('Connection', 'close');
  responder(resposta, status, { erro: 'Corpo da requisição inválido' });
}

function responder(resposta, status, dados) {
  resposta.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  resposta.end(JSON.stringify(dados));
}

banco.on('error', (erro) => console.error('Conexão ociosa encerrada', erro.code ?? erro.name));

try {
  await banco.query('SELECT 1 FROM rinha.eventos_processados LIMIT 1');
  await banco.query("SELECT 'rinha.processar_mensagens_lote(text[],text[],text[])'::regprocedure");
  servidor.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1');
  await once(servidor, 'listening');
  console.log('API escutando', servidor.address());
  if (process.env.DB_POOL_MONITOR === '1') {
    setInterval(() => {
      console.log('POOL', JSON.stringify({
        pid: process.pid,
        total: banco.totalCount,
        ociosas: banco.idleCount,
        ocupadas: banco.totalCount - banco.idleCount,
        esperando: banco.waitingCount,
        ...gravador.metricas(),
      }));
    }, 500).unref();
  }
} catch (erro) {
  console.error('Falha ao iniciar', erro.code ?? erro.name, erro.message);
  await banco.end();
  process.exit(1);
}

async function encerrar() {
  if (!servidor.listening) return;
  const encerrado = once(servidor, 'close');
  servidor.close();
  await encerrado;
  await gravador.drenar();
  await banco.end();
  if (process.connected) process.disconnect();
}

process.once('SIGINT', encerrar);
process.once('SIGTERM', encerrar);
