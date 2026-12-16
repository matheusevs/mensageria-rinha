import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { configuracaoBanco } from '../src/banco.js';

const limpar = process.argv.includes('--limpar');
if (limpar && !process.argv.includes('--confirmar')) {
  throw new Error('Para apagar a rodada, execute npm run reset -- --confirmar');
}

const pasta = new URL('../src/database/migrations/', import.meta.url);
const migracoes = (await readdir(pasta)).filter((nome) => nome.endsWith('.sql')).sort();
const cliente = new pg.Client(configuracaoBanco);

try {
  await cliente.connect();
  await cliente.query('BEGIN');
  await cliente.query('SELECT pg_advisory_xact_lock(871250, 1)');
  await cliente.query('CREATE SCHEMA IF NOT EXISTS rinha');
  await cliente.query('CREATE TABLE IF NOT EXISTS rinha.migracoes (nome text PRIMARY KEY)');

  const { rows } = await cliente.query('SELECT nome FROM rinha.migracoes');
  const executadas = new Set(rows.map(({ nome }) => nome));
  for (const nome of migracoes) {
    if (executadas.has(nome)) continue;
    await cliente.query(await readFile(new URL(nome, pasta), 'utf8'));
    await cliente.query('INSERT INTO rinha.migracoes (nome) VALUES ($1)', [nome]);
  }

  if (limpar) {
    await cliente.query(`
      TRUNCATE rinha.mensagens, rinha.eventos_processados, rinha.protocolos, rinha.contatos
      RESTART IDENTITY
    `);
  }
  await cliente.query('COMMIT');
  console.log(limpar ? 'Rodada limpa.' : 'Migrações aplicadas.');
} finally {
  await cliente.end();
}
