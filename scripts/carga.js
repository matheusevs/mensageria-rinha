import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as esperar } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: opcoes } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://192.168.0.99' },
    rps: { type: 'string', default: '100,800,1600,2500,3000,3500,4000' },
    segundos: { type: 'string', default: '43' },
    contatos: { type: 'string', default: '1000' },
    concorrencia: { type: 'string', default: '256' },
    'timeout-ms': { type: 'string', default: '5000' },
    'p99-max-ms': { type: 'string', default: '250' },
  },
});

function inteiro(valor, nome) {
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero) || numero < 1) throw new Error(`Valor inválido em --${nome}`);
  return numero;
}

const patamares = opcoes.rps.split(',').map((valor) => inteiro(valor, 'rps'));
const segundos = inteiro(opcoes.segundos, 'segundos');
const contatosPorPatamar = inteiro(opcoes.contatos, 'contatos');
const concorrencia = inteiro(opcoes.concorrencia, 'concorrencia');
const timeout = inteiro(opcoes['timeout-ms'], 'timeout-ms');
const limiteP99 = inteiro(opcoes['p99-max-ms'], 'p99-max-ms');
const url = new URL(opcoes.url);
if (!['http:', 'https:'].includes(url.protocol)) throw new Error('--url deve usar HTTP ou HTTPS');
const transporte = url.protocol === 'https:' ? https : http;
const agente = new transporte.Agent({
  keepAlive: true,
  keepAliveMsecs: 1000,
  maxSockets: concorrencia,
  maxTotalSockets: concorrencia,
  maxFreeSockets: concorrencia,
  scheduling: 'lifo'
});
const monitor = setInterval(() => {
  const contar = (objeto) =>
    Object.values(objeto).reduce(
      (total, lista) => total + lista.length, 0
    );

  console.log('[TCP]', {
    ativos: contar(agente.sockets),
    livres: contar(agente.freeSockets),
    aguardando: contar(agente.requests)
  });
}, 2000);
monitor.unref();
const endpointEventos = new URL('/eventos', url);
const rodada = `carga-${randomUUID()}`;
const mensagens = new Map();
const contatos = new Map();

function criarMensagem(fase, contato, status = 'aberto') {
  const trace_id = randomUUID();
  const evento = { tipo: 'mensagem', trace_id, chave_contato: contato, texto: `${rodada} ${trace_id}` };
  const registro = { evento, fase, status, confirmado: false, ocorrencias: 0 };
  mensagens.set(trace_id, registro);
  return registro;
}

function chave(fase, indice, protocolos = 1) {
  const contato = `${rodada}-${fase.nome}-${indice}`;
  contatos.set(contato, { fase, protocolos });
  return contato;
}

async function enviar(evento) {
  const inicio = performance.now();
  const corpo = JSON.stringify(evento);
  const codigo = await new Promise((resolve) => {
    const requisicao = transporte.request(endpointEventos, {
      method: 'POST', agent: agente, signal: AbortSignal.timeout(timeout),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) },
    }, (resposta) => {
      resposta.once('end', () => resolve(resposta.statusCode));
      resposta.once('error', (erro) => resolve(erro.code ?? erro.name));
      resposta.resume();
    });
    requisicao.once('error', (erro) => resolve(erro.code ?? erro.name));
    requisicao.end(corpo);
  });
  return { codigo, ms: performance.now() - inicio };
}

async function verificarCiclo(fase) {
  const contato = chave(fase, 0, 2);
  const iniciais = Array.from({ length: 8 }, () => criarMensagem(fase, contato, 'fechado'));
  const fechamento = { tipo: 'encerramento', trace_id: randomUUID(), chave_contato: contato };
  const enviarConfirmacao = async (registro, evento = registro?.evento) => {
    const { codigo } = await enviar(evento);
    if (codigo !== 200) throw new Error(`Verificação de concorrência e reabertura recebeu ${codigo}`);
    if (registro) registro.confirmado = true;
  };
  const resultados = await Promise.allSettled(
    [...iniciais, iniciais[0]].map((registro) => enviarConfirmacao(registro)),
  );
  const falha = resultados.find(({ status }) => status === 'rejected');
  if (falha) throw falha.reason;
  await enviarConfirmacao(null, fechamento);
  await enviarConfirmacao(criarMensagem(fase, contato));
  await enviarConfirmacao(null, fechamento);
  await enviarConfirmacao(iniciais[0], {
    ...iniciais[0].evento, chave_contato: `${contato}-reenvio`, texto: 'reenvio com texto diferente',
  });
  await enviarConfirmacao(criarMensagem(fase, contato));
}

async function medir(rps, indice) {
  const fase = { nome: `p${indice}`, rps, falhasAuditoria: 0, confirmadas: 0, sem200Gravadas: 0 };
  const previstos = rps * segundos;
  if (!Number.isSafeInteger(previstos)) throw new Error('Patamar grande demais');
  const maxEnviosPorVez = Math.ceil(rps * 5 / 1000);
  const ativos = new Set();
  const latencias = [];
  const erros = new Map();
  const chaves = new Map();
  let posicao = 0;
  let atrasadas = 0;
  let semVaga = 0;
  let ultima;
  const inicio = performance.now();

  while (posicao < previstos) {
    const decorrido = performance.now() - inicio;
    const devidos = Math.min(previstos, Math.floor(decorrido * rps / 1000));
    // Limita cada disparo ao equivalente a 5 ms de carga.
    const vencidos = devidos - maxEnviosPorVez;
    if (vencidos > posicao) {
      atrasadas += vencidos - posicao;
      posicao = vencidos;
    }
    for (; posicao < devidos; posicao++) {
      if (ativos.size >= concorrencia) {
        semVaga++;
        continue;
      }
      if (!ultima || (posicao + 1) % 20 !== 0) {
        const grupo = Math.floor(posicao / 4) % contatosPorPatamar;
        if (!chaves.has(grupo)) chaves.set(grupo, chave(fase, grupo));
        ultima = criarMensagem(fase, chaves.get(grupo));
      }
      const registro = ultima;
      const tarefa = enviar(registro.evento).then(({ codigo, ms }) => {
        if (codigo === 200) {
          registro.confirmado = true;
          latencias.push(ms);
        } else {
          erros.set(codigo, (erros.get(codigo) ?? 0) + 1);
        }
      }).finally(() => ativos.delete(tarefa));
      ativos.add(tarefa);
    }
    if (posicao < previstos) {
      const proximoEnvio = inicio + (posicao + 1) * 1000 / rps;
      await esperar(Math.max(1, Math.ceil(proximoEnvio - performance.now())));
    }
  }

  const janela = (performance.now() - inicio) / 1000;
  await Promise.all(ativos);
  latencias.sort((a, b) => a - b);
  const p99 = latencias[Math.ceil(latencias.length * 0.99) - 1];
  const totalErros = previstos - atrasadas - semVaga - latencias.length;
  fase.estavel = atrasadas + semVaga + totalErros === 0 && p99 <= limiteP99;
  const resultado = atrasadas || semVaga ? 'inconclusivo' : fase.estavel ? 'estável' : 'instável';
  console.log(`${rps} RPS alvo | ${((previstos - atrasadas - semVaga) / janela).toFixed(0)} enviados/s` +
    ` | 200: ${latencias.length} | p99: ${p99?.toFixed(2) ?? '—'} ms` +
    ` | erros: ${totalErros} ${JSON.stringify(Object.fromEntries(erros))}` +
    ` | horário perdido: ${atrasadas} | limite em voo: ${semVaga} | resultado: ${resultado}`);
  if (atrasadas || semVaga) console.log('O gerador deixou de enviar parte do patamar. Resultado inconclusivo.');
  return fase;
}

async function* exportar(tipo, campos) {
  const endereco = new URL('/auditoria', url);
  endereco.searchParams.set('tipo', tipo);
  const cursores = new Set();
  do {
    const resposta = await fetch(endereco, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    if (resposta.status !== 200) {
      await resposta.body?.cancel();
      throw new Error(`Auditoria de ${tipo} recebeu HTTP ${resposta.status}`);
    }
    const { registros, proximo_cursor: cursor } = await resposta.json();
    if (!Array.isArray(registros) || (cursor !== null &&
        (typeof cursor !== 'string' || !cursor || !registros.length || cursores.has(cursor)))) {
      throw new Error(`Paginação inválida na auditoria de ${tipo}`);
    }
    for (const registro of registros) {
      if (!registro || campos.some((campo) => typeof registro[campo] !== 'string')) {
        throw new Error(`Registro inválido na auditoria de ${tipo}`);
      }
      yield registro;
    }
    if (cursor === null) return;
    cursores.add(cursor);
    endereco.searchParams.set('cursor', cursor);
  } while (true);
}

async function auditarMensagens(protocolos, contatosPorId) {
  const diretorio = mkdtempSync(join(tmpdir(), 'mensageria-auditoria-'));
  const arquivo = join(diretorio, 'mensagens.sqlite');
  let indice;
  let unicas = 0;
  let verificadas = 0;
  let inconsistencias = 0;
  try {
    indice = new DatabaseSync(arquivo);
    // Índice descartável com cache limitado. A auditoria inteira falha se a escrita falhar.
    indice.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA cache_size = -32768;
      CREATE TABLE ids (valor TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE traces (valor TEXT PRIMARY KEY) WITHOUT ROWID;
      BEGIN;
    `);
    const inserirId = indice.prepare('INSERT INTO ids VALUES (?) ON CONFLICT DO NOTHING');
    const inserirTrace = indice.prepare('INSERT INTO traces VALUES (?) ON CONFLICT DO NOTHING');
    for await (const { id, trace_id, protocolo_id, texto } of
      exportar('mensagens', ['id', 'trace_id', 'protocolo_id', 'texto'])) {
      // Registre os dois valores mesmo quando um deles já apareceu em outra linha.
      const idNovo = inserirId.run(id).changes === 1;
      const traceNovo = inserirTrace.run(trace_id).changes === 1;
      if (idNovo) unicas++;
      verificadas++;
      if (verificadas % 1_000_000 === 0) {
        console.log(`Auditoria em andamento | mensagens verificadas: ${verificadas}`);
      }

      const protocolo = protocolos.get(protocolo_id);
      const contato = contatosPorId.get(protocolo?.contato_id);
      if (!idNovo || !traceNovo || contato === undefined) inconsistencias++;
      const esperada = mensagens.get(trace_id);
      if (!esperada) {
        if (contato?.startsWith(`${rodada}-`) || texto.startsWith(`${rodada} `)) inconsistencias++;
        continue;
      }
      esperada.ocorrencias++;
      if (texto !== esperada.evento.texto || contato !== esperada.evento.chave_contato ||
          protocolo?.status !== esperada.status) esperada.fase.falhasAuditoria++;
    }
    indice.exec('COMMIT');
    return { unicas, inconsistencias };
  } finally {
    try {
      indice?.close();
    } finally {
      rmSync(arquivo, { force: true });
      rmdirSync(diretorio);
    }
  }
}

async function auditar() {
  const contatosPorId = new Map();
  const idsPorChave = new Map();
  const protocolos = new Map();
  const protocolosPorContato = new Map();
  let inconsistencias = 0;

  for await (const { id, chave_contato } of exportar('contatos', ['id', 'chave_contato'])) {
    if (contatosPorId.has(id) || idsPorChave.has(chave_contato) ||
        (chave_contato.startsWith(`${rodada}-`) && !contatos.has(chave_contato))) inconsistencias++;
    contatosPorId.set(id, chave_contato);
    const ids = idsPorChave.get(chave_contato) ?? [];
    ids.push(id);
    idsPorChave.set(chave_contato, ids);
  }
  for await (const protocolo of exportar('protocolos', ['id', 'contato_id', 'status'])) {
    const { id, contato_id, status } = protocolo;
    const vinculados = protocolosPorContato.get(contato_id) ?? [];
    if (protocolos.has(id) || !contatosPorId.has(contato_id) || !['aberto', 'fechado'].includes(status) ||
        (status === 'aberto' && vinculados.some((item) => item.status === 'aberto'))) inconsistencias++;
    protocolos.set(id, protocolo);
    vinculados.push(protocolo);
    protocolosPorContato.set(contato_id, vinculados);
  }
  const historico = await auditarMensagens(protocolos, contatosPorId);
  inconsistencias += historico.inconsistencias;

  const contatosConfirmados = new Set();
  for (const mensagem of mensagens.values()) {
    const { fase, evento, confirmado, ocorrencias } = mensagem;
    if (confirmado) {
      fase.confirmadas++;
      contatosConfirmados.add(evento.chave_contato);
    } else if (ocorrencias) fase.sem200Gravadas++;
    if (ocorrencias > 1 || (confirmado && ocorrencias !== 1)) fase.falhasAuditoria++;
  }
  for (const [contato, esperado] of contatos) {
    const idsContato = idsPorChave.get(contato) ?? [];
    if (!idsContato.length && !contatosConfirmados.has(contato)) continue;
    const vinculados = protocolosPorContato.get(idsContato[0]) ?? [];
    if (idsContato.length !== 1 || vinculados.length !== esperado.protocolos) esperado.fase.falhasAuditoria++;
  }
  console.log(`Auditoria completa | contatos: ${contatosPorId.size} | protocolos: ${protocolos.size}` +
    ` | mensagens: ${historico.unicas} | inconsistências gerais: ${inconsistencias}`);
  return inconsistencias;
}

try {
  console.log(`Rodada ${rodada} em ${url.origin}`);
  const ciclo = { nome: 'ciclo', falhasAuditoria: 0, confirmadas: 0, sem200Gravadas: 0 };
  await verificarCiclo(ciclo);
  const fases = [];
  for (const [indice, rps] of patamares.entries()) {
    const fase = await medir(rps, indice);
    fases.push(fase);

    if (indice < patamares.length - 1) {
      console.log('Aguardando próximo patamar...');
      await esperar(5000);
    }
  }
  clearInterval(monitor);
  agente.destroy();
  console.log('Auditando os registros pelo endpoint /auditoria...');
  const inconsistencias = await auditar();
  console.log(`Verificação de concorrência, reenvio e encerramento | falhas de auditoria: ${ciclo.falhasAuditoria}`);
  for (const fase of fases) {
    console.log(`${fase.rps} RPS | mensagens únicas com 200: ${fase.confirmadas}` +
      ` | gravadas sem 200: ${fase.sem200Gravadas} | falhas de auditoria: ${fase.falhasAuditoria}`);
  }
  const estaveis = fases.filter((fase) => fase.estavel && !fase.falhasAuditoria).map(({ rps }) => rps);
  const maior = !inconsistencias && !ciclo.falhasAuditoria && estaveis.length ? Math.max(...estaveis) : null;
  console.log(`Maior patamar estável auditado: ${maior === null ? 'indeterminado' : `${maior} RPS`}`);
  if (inconsistencias || ciclo.falhasAuditoria || fases.some(({ falhasAuditoria }) => falhasAuditoria)) {
    process.exitCode = 1;
  }
} catch (erro) {
  console.error(`Rodada inconclusiva: ${erro.message}`);
  process.exitCode = 1;
} finally {
  clearInterval(monitor);
  agente.destroy();
}
