// Capturas da Ajuda (npm run ajuda:capture). Tudo no computador, nunca na produção:
//   1. banco D1 e fotos R2 locais e limpos em .wrangler/ajuda-state (o .gitignore já ignora .wrangler/);
//   2. `wrangler dev --local` na porta 8787, com o segredo de sessão de desenvolvimento;
//   3. dados fictícios (seed.mjs) e as capturas (capture.mjs) em public/ajuda/.
// Opções: --seed-only (só prepara os dados), --serve (deixa o site local aberto para olhar,
// com o link do painel já logado), --only=<cena,cena> (refaz só algumas capturas).
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localSessionToken, seed } from './seed.mjs';
import { capture } from './capture.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const state = '.wrangler/ajuda-state';
const base = 'http://127.0.0.1:8787';
// Segredo que o Worker usa sozinho em localhost (cloudflare/auth.mjs, sessionSecret).
const DEV_SECRET = 'local-development-session-secret-do-not-use-in-production';
const ADMIN_SUB = 'ajuda-local';
const args = process.argv.slice(2);
const only = (args.find((arg) => arg.startsWith('--only=')) || '').slice('--only='.length).split(',').filter(Boolean);

function wrangler(params, { quiet = true } = {}) {
  const result = spawnSync('npx', ['wrangler', ...params], {
    cwd: root,
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`wrangler ${params.join(' ')} falhou:\n${result.stdout}\n${result.stderr}`);
  }
  if (!quiet) process.stdout.write(result.stdout);
}

/**
 * Espalha os horários dos pedidos (todos nascem no mesmo segundo): números diferentes e tempos
 * realistas ("Saiu há 38 min"). Só no banco local.
 */
function spreadOrderTimes(info) {
  const now = Date.now();
  const minutes = (value) => now - value * 60000;
  const times = {
    pendingDelivery: { created: 4 },
    pendingPickup: { created: 11 },
    preparing: { created: 52, status: 48, progress: 40 },
    outForDelivery: { created: 95, status: 90, progress: 38 },
    scheduled: { created: 300, status: 290 },
    delivered: { created: 240, status: 235, progress: 190 },
    cancelled: { created: 150, status: 140 },
  };
  const statements = Object.entries(times).map(([key, time]) => {
    const sets = [`created_at = ${minutes(time.created)}`];
    if (time.status) sets.push(`status_updated_at = ${minutes(time.status)}`);
    else sets.push(`status_updated_at = ${minutes(time.created)}`);
    if (time.progress) sets.push(`progress_updated_at = ${minutes(time.progress)}`);
    return `UPDATE orders SET ${sets.join(', ')} WHERE id = '${info.orders[key].id}'`;
  });
  wrangler(['d1', 'execute', 'la-bolaria-cardapio', '--local', '--persist-to', state, '--command', statements.join('; ')]);
}

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ok = await fetch(`${base}/api/menu`).then((response) => response.ok).catch(() => false);
    if (ok) return;
    await new Promise((resolve) => { setTimeout(resolve, 500); });
  }
  throw new Error('O wrangler dev não respondeu em 60 s.');
}

async function main() {
  if (await fetch(`${base}/api/menu`).then(() => true).catch(() => false)) {
    throw new Error('A porta 8787 já está em uso: feche o outro `wrangler dev` antes.');
  }
  console.log('1/4 Banco local limpo e migrations…');
  rmSync(new URL(`../../${state}`, import.meta.url), { recursive: true, force: true });
  wrangler(['d1', 'migrations', 'apply', 'la-bolaria-cardapio', '--local', '--persist-to', state]);
  wrangler(['d1', 'execute', 'la-bolaria-cardapio', '--local', '--persist-to', state, '--command',
    `INSERT INTO admin_google_account (id, google_sub, email, linked_at) VALUES (1, '${ADMIN_SUB}', 'ajuda@example.com', 0);
     INSERT INTO admin_totp (id, secret_encrypted, recovery_hashes, last_used_step, session_version, enabled_at)
     VALUES (1, 'fixture-only', '[]', -1, 1, 0)`]);

  console.log('2/4 Site local (wrangler dev)…');
  // Grupo de processos próprio (detached): o wrangler abre o workerd, e só matar o grupo encerra tudo.
  const server = spawn('npx', ['wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8787', '--persist-to', state,
    '--show-interactive-dev-session=false'], {
    cwd: root,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let serverLog = '';
  server.stdout.on('data', (chunk) => { serverLog += chunk; });
  server.stderr.on('data', (chunk) => { serverLog += chunk; });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* já encerrado */ }
  };
  process.on('exit', stop);
  process.on('SIGINT', () => { stop(); process.exit(130); });
  process.on('SIGTERM', () => { stop(); process.exit(143); });

  try {
    await waitForServer();
    const token = await localSessionToken(ADMIN_SUB, DEV_SECRET);

    console.log('3/4 Dados fictícios…');
    const info = await seed(base, token);
    spreadOrderTimes(info);
    // Mensagem do cliente: o pedido como o cardápio o recebeu, com o número já no novo horário.
    const pending = await fetch(`${base}/api/admin/orders?view=pending`, { headers: { Authorization: `Bearer ${token}` } }).then((response) => response.json());
    const listed = pending.orders.find((order) => order.id === info.orders.pendingDelivery.id);
    info.customerOrder = { ...info.orders.pendingDelivery, number: listed.number };
    writeFileSync(new URL(`../../${state}/seed.json`, import.meta.url), JSON.stringify(info, null, 2));

    if (args.includes('--serve')) {
      console.log(`\nSite local: ${base}/  ·  loja: ${base}/exemplo`);
      console.log(`Painel já logado: abra ${base}/pages/admin e rode no console:\n  localStorage.setItem('labolaria-admin-token', '${token}'); location.reload()`);
      console.log('Ctrl+C para encerrar.');
      await new Promise(() => {});
    }
    if (args.includes('--seed-only')) return;

    console.log('4/4 Capturas…');
    await capture({ base, token, info, only });
    console.log('Pronto: imagens em public/ajuda/ e marcadores atualizados em public/pages/ajuda.html.');
  } catch (error) {
    console.error(serverLog.split('\n').slice(-30).join('\n'));
    throw error;
  } finally {
    stop();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
