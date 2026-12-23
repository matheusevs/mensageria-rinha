const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Lê só a quantidade de workers, para não expor o restante do .env ao PM2.
const ambiente = readFileSync(join(__dirname, '.env'), 'utf8');
const workers = Number(ambiente.match(/^API_WORKERS=(\d+)\s*$/m)?.[1] ?? 2);

module.exports = {
  apps: [{
    name: 'mensageria-rinha',
    cwd: __dirname,
    script: 'src/server.js',
    node_args: '--env-file=.env',
    exec_mode: 'cluster',
    instances: workers,
    restart_delay: 1000,
    kill_timeout: 30_000,
  }],
};
