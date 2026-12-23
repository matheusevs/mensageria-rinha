// Abre as conexões do Nginx com a API antes de uma carga. Usa eventos inválidos (resposta 400), que não gravam nada no banco.
// Uso na VM 1: node scripts/aquecer.js [url] [segundos] [conexões]
import http from 'node:http';
const alvo = new URL(process.argv[2] ?? 'http://192.168.0.99'), segundos = Number(process.argv[3] ?? 5), paralelas = Number(process.argv[4] ?? 1500);
const agente = new http.Agent({ keepAlive: true, maxSockets: paralelas });
const corpo = JSON.stringify({ tipo: 'aquecimento', trace_id: 'aquecimento', chave_contato: 'aquecimento', texto: 'x'.repeat(100) });
const fim = Date.now() + segundos * 1000, status = {};
const uma = () => new Promise((ok) => {
  const r = http.request({ agent: agente, host: alvo.hostname, port: alvo.port || 80, path: '/eventos', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) } }, (s) => { status[s.statusCode] = (status[s.statusCode] ?? 0) + 1; s.resume(); s.on('end', ok); });
  r.on('error', (e) => { status[e.code] = (status[e.code] ?? 0) + 1; ok(); }); r.end(corpo);
});
await Promise.all(Array.from({ length: paralelas }, async () => { while (Date.now() < fim) await uma(); }));
agente.destroy(); console.log('aquecimento', JSON.stringify(status));
