module.exports = {
  apps: [{
    name: 'mensageria-rinha',
    cwd: __dirname,
    script: 'src/server.js',
    node_args: '--env-file=.env',
    exec_mode: 'cluster',
    instances: 2,
    restart_delay: 1000,
    kill_timeout: 30_000,
  }],
};
