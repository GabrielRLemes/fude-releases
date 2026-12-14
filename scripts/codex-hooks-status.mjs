// Lista os hooks que o Codex enxerga para um diretorio e o status de confianca de cada um.
// Uso: node scripts/codex-hooks-status.mjs [cwd]
// Saida: uma linha JSON por hook {key, event, command, trustStatus, enabled}; codigo 2 em erro.
import { spawn } from 'node:child_process';

const cwd = process.argv[2] ?? process.cwd();
const child = spawn('codex', ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
const timer = setTimeout(() => { console.error('timeout'); child.kill(); process.exit(2); }, 45000);

let buf = '';
const pending = new Map();
child.stdout.on('data', (chunk) => {
  buf += chunk.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  }
});
child.on('error', (e) => { console.error(String(e)); process.exit(2); });

let nextId = 0;
const call = (method, params) => new Promise((resolve) => {
  const id = ++nextId;
  pending.set(id, resolve);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});

const init = await call('initialize', { clientInfo: { name: 'verificar-dupla', title: 'verificar-dupla', version: '1.0.0' } });
if (init.error) { console.error(JSON.stringify(init.error)); process.exit(2); }
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }) + '\n');

const res = await call('hooks/list', { cwds: [cwd] });
clearTimeout(timer);
child.kill();
if (res.error) { console.error(JSON.stringify(res.error)); process.exit(2); }
for (const entry of res.result?.data ?? []) {
  for (const err of entry.errors ?? []) console.error('hook error: ' + JSON.stringify(err));
  for (const h of entry.hooks ?? []) {
    console.log(JSON.stringify({ key: h.key, event: h.eventName, command: h.command, trustStatus: h.trustStatus, enabled: h.enabled }));
  }
}
process.exit(0);
