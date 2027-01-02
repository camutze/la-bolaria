// Segundo fator do Super Admin e acesso dos caixas, sempre após a conta Google autorizada.
import {
  clientIp, createSession, getLinkedGoogleAdmin, isSessionRevoked, MISSING_CLIENT_IP_ERROR,
  readSession, recordAuthAttempt, sessionSecret, signature,
} from './auth.mjs';
import { base64UrlEncode, NO_STORE, readLimitedBody, responseJson } from './http.mjs';
import {
  generateRecoveryCodes, hashCredential, matchTotpStep, prepareTotpSetup, randomSessionVersion, verifyCredential,
} from './profile-crypto.mjs';

const ID = /^[a-z0-9-]{1,100}$/i;

const readTotp = (env) => env.DB.prepare('SELECT * FROM admin_totp WHERE id = 1').first();
const readCashier = (env, unitId) => env.DB.prepare('SELECT * FROM unit_cashiers WHERE unit_id = ?').bind(unitId).first();
// Caixinhas do Caixa: nome no painel/JSON → coluna em unit_cashiers (0032 e 0036).
export const CASHIER_PERMISSIONS = {
  canEditStock: 'can_edit_stock',
  canCloseToday: 'can_close_today',
  canEditProducts: 'can_edit_products',
  canDeleteProducts: 'can_delete_products',
  canEditCategories: 'can_edit_categories',
  canViewSales: 'can_view_sales',
};
const permissionsFor = (cashier) => Object.fromEntries(
  Object.entries(CASHIER_PERMISSIONS).map(([name, column]) => [name, cashier?.[column] === 1]),
);
const fail = (message, status, origin) => responseJson({ error: message }, status, origin, NO_STORE);

export async function readAdminAccess(env, session) {
  const state = await env.DB.prepare('SELECT session_version FROM admin_totp WHERE id = 1').first();
  return Boolean(state && state.session_version === session.sessionVersion);
}

export async function readCashierAccess(env, session) {
  const cashier = await env.DB.prepare(
    `SELECT session_version, enabled, ${Object.values(CASHIER_PERMISSIONS).join(', ')} FROM unit_cashiers
     WHERE unit_id = ? AND EXISTS (SELECT 1 FROM admin_totp WHERE id = 1)`,
  ).bind(session.unitId).first();
  return cashier?.enabled === 1 && cashier.session_version === session.sessionVersion ? permissionsFor(cashier) : null;
}

async function smallBody(request) {
  const { bytes, error } = await readLimitedBody(request, 2048);
  if (error) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function reserveAttempt(env, request, url, profile, secret, origin) {
  const ip = clientIp(request, url);
  if (!ip) return { error: fail(MISSING_CLIENT_IP_ERROR, 400, origin) };
  const key = base64UrlEncode(await signature(`profile:\0${profile}\0${ip}`, secret));
  const now = Math.floor(Date.now() / 1000);
  const [, result] = await env.DB.batch([
    env.DB.prepare('DELETE FROM profile_login_attempts WHERE attempted_at <= ?').bind(now - 900),
    env.DB.prepare(
      `INSERT INTO profile_login_attempts (profile_ip_hash, attempted_at)
       SELECT ?, ? WHERE (SELECT COUNT(*) FROM profile_login_attempts WHERE profile_ip_hash = ?) < 5`,
    ).bind(key, now, key),
  ]);
  if (!result.meta?.changes) return { error: fail('Muitas tentativas de acesso. Aguarde 15 minutos e tente novamente.', 429, origin) };
  return { key };
}

async function clearAttempts(env, key) {
  await env.DB.prepare('DELETE FROM profile_login_attempts WHERE profile_ip_hash = ?').bind(key).run();
}

async function adminResult(env, stage, version, secret, email, origin, attempts, recoveryCodes) {
  const token = await createSession(stage.sub, secret, { role: 'admin', sessionVersion: version });
  await clearAttempts(env, attempts);
  return responseJson({ token, role: 'admin', email, ...(recoveryCodes ? { recoveryCodes } : {}) }, 200, origin, NO_STORE);
}

async function confirmTotp(env, stage, code, secret, email, origin, attempts) {
  const current = await readTotp(env);
  if (current ? stage.sessionVersion !== current.session_version : stage.sessionVersion !== undefined) {
    return fail('A configuração já mudou. Entre novamente.', 409, origin);
  }
  const step = await matchTotpStep(code, stage.encrypted, secret);
  if (step === null) return fail('Código do Authenticator inválido.', 401, origin);
  const version = randomSessionVersion();
  const { codes, hashes } = await generateRecoveryCodes(secret);
  const values = [stage.encrypted, hashes, step, version, Date.now()];
  const statement = current
    ? env.DB.prepare(
      `UPDATE admin_totp SET secret_encrypted = ?, recovery_hashes = ?, last_used_step = ?, session_version = ?, enabled_at = ?
       WHERE id = 1 AND session_version = ?`,
    ).bind(...values, stage.sessionVersion)
    : env.DB.prepare(
      `INSERT INTO admin_totp (id, secret_encrypted, recovery_hashes, last_used_step, session_version, enabled_at)
       VALUES (1, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    ).bind(...values);
  if (!(await statement.run()).meta?.changes) return fail('A configuração já mudou. Entre novamente.', 409, origin);
  return adminResult(env, stage, version, secret, email, origin, attempts, codes);
}

async function consumeTotp(env, current, code, secret) {
  const step = await matchTotpStep(code, current.secret_encrypted, secret);
  if (step === null || step <= current.last_used_step) return false;
  const result = await env.DB.prepare(
    'UPDATE admin_totp SET last_used_step = ? WHERE id = 1 AND session_version = ? AND last_used_step < ?',
  ).bind(step, current.session_version, step).run();
  return Boolean(result.meta?.changes);
}

async function consumeRecovery(env, current, code, secret) {
  if (!/^[1-8][A-Za-z0-9_-]{19}$/.test(code)) return false;
  const hashes = JSON.parse(current.recovery_hashes);
  const index = Number(code[0]) - 1;
  if (!hashes[index] || !await verifyCredential(code, hashes[index], secret, 'recovery')) return false;
  hashes[index] = null;
  // Atualização condicional: dois pedidos não consomem o mesmo código e uma troca de 2FA invalida os anteriores.
  const result = await env.DB.prepare(
    'UPDATE admin_totp SET recovery_hashes = ? WHERE id = 1 AND session_version = ? AND recovery_hashes = ?',
  ).bind(JSON.stringify(hashes), current.session_version, current.recovery_hashes).run();
  return Boolean(result.meta?.changes);
}

export async function handleProfileAuth(request, env, url, origin) {
  const path = url.pathname;
  const setup = path === '/api/auth/totp/confirm';
  const cashierLogin = path === '/api/auth/cashier/login';
  if (request.method !== 'POST' || (!setup && !cashierLogin && path !== '/api/auth/totp/login')) return null;
  const secret = sessionSecret(env, url);
  const stage = await readSession(request, secret);
  if (stage?.stage !== (setup ? 'totp_setup' : 'profile_select') || await isSessionRevoked(env, stage)) {
    return fail('Entre com o Google para continuar.', 401, origin);
  }
  const linked = await getLinkedGoogleAdmin(env);
  if (!linked || linked.google_sub !== stage.sub) return fail('Entre com o Google para continuar.', 401, origin);
  const body = await smallBody(request);
  if (!body) return fail('Preencha os dados para continuar.', 400, origin);

  if (cashierLogin) {
    if (typeof body.unitId !== 'string' || !ID.test(body.unitId) || typeof body.password !== 'string'
      || !body.password.length || body.password.length > 128) return fail('Informe a loja e a senha do caixa.', 400, origin);
    if (!await readAdminAccess(env, stage)) return fail('O acesso mudou. Entre novamente.', 401, origin);
    const cashier = await readCashier(env, body.unitId);
    if (cashier?.enabled !== 1) {
      await recordAuthAttempt(env, request, url, { event: 'cashier', outcome: 'denied', actor: linked.email, unitId: body.unitId, detail: 'Caixa desativado ou sem senha' });
      return fail('Caixa sem senha configurada.', 403, origin);
    }
    const attempt = await reserveAttempt(env, request, url, `cashier:${body.unitId}`, secret, origin);
    if (attempt.error) {
      await recordAuthAttempt(env, request, url, { event: 'cashier', outcome: 'blocked', actor: linked.email, unitId: body.unitId, detail: 'Muitas tentativas (rate limit)' });
      return attempt.error;
    }
    if (!await verifyCredential(body.password, { salt: cashier.password_salt, hash: cashier.password_hash }, secret, 'cashier')) {
      await recordAuthAttempt(env, request, url, { event: 'cashier', outcome: 'denied', actor: linked.email, unitId: body.unitId, detail: 'Senha do caixa incorreta' });
      return fail('Senha do caixa incorreta.', 401, origin);
    }
    const claims = { role: 'cashier', unitId: body.unitId, sessionVersion: cashier.session_version };
    const permissions = await readCashierAccess(env, claims);
    if (!permissions) return fail('O acesso ao caixa mudou. Entre novamente.', 401, origin);
    const token = await createSession(stage.sub, secret, claims);
    await clearAttempts(env, attempt.key);
    await recordAuthAttempt(env, request, url, { event: 'cashier', outcome: 'ok', actor: linked.email, unitId: body.unitId, detail: 'Entrou no Caixa' });
    const { role, unitId } = claims;
    return responseJson({ token, role, unitId, permissions, email: linked.email }, 200, origin, NO_STORE);
  }

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code || code.length > 20) return fail('Informe o código para continuar.', 400, origin);
  const attempt = await reserveAttempt(env, request, url, 'admin', secret, origin);
  if (attempt.error) {
    await recordAuthAttempt(env, request, url, { event: 'admin', outcome: 'blocked', actor: linked.email, detail: 'Muitas tentativas (rate limit)' });
    return attempt.error;
  }
  if (setup) return confirmTotp(env, stage, code, secret, linked.email, origin, attempt.key);
  const current = await readTotp(env);
  if (!current || current.session_version !== stage.sessionVersion) return fail('O acesso mudou. Entre novamente.', 401, origin);
  const usedTotp = await consumeTotp(env, current, code, secret);
  const usedRecovery = !usedTotp && await consumeRecovery(env, current, code, secret);
  if (!usedTotp && !usedRecovery) {
    await recordAuthAttempt(env, request, url, { event: 'admin', outcome: 'denied', actor: linked.email, detail: 'Código do Authenticator inválido' });
    return fail('Código inválido ou já utilizado.', 401, origin);
  }
  await recordAuthAttempt(env, request, url, {
    event: 'admin',
    outcome: 'ok',
    actor: linked.email,
    detail: usedRecovery ? 'Entrou no Super Admin (código de reserva)' : 'Entrou no Super Admin',
  });
  return adminResult(env, stage, current.session_version, secret, linked.email, origin, attempt.key);
}

async function configureCashier(request, env, origin, unitId, secret, current) {
  const body = await smallBody(request);
  if (!body) return fail('Preencha os dados do caixa.', 400, origin);
  const { password, enabled } = body;
  const names = Object.keys(CASHIER_PERMISSIONS);
  if ([enabled, ...names.map((name) => body[name])].some((flag) => flag !== undefined && typeof flag !== 'boolean')) {
    return fail('Permissões do caixa inválidas.', 400, origin);
  }
  if (password !== undefined && (typeof password !== 'string' || password.trim().length < 8 || password.length > 128)) {
    return fail('A senha do caixa precisa ter entre 8 e 128 caracteres.', 400, origin);
  }
  if (enabled && !password && !current?.password_hash) return fail('Defina uma senha para ativar o caixa.', 400, origin);
  const credential = password === undefined ? {} : await hashCredential(password, secret, 'cashier');
  const flag = (value) => value === undefined ? null : Number(value);
  const version = randomSessionVersion();
  // Permissões são lidas da linha a cada requisição, sem precisar revogar para mudar uma caixa.
  // Senha ou ativação sempre trocam a versão; não reutilize versão ao recriar loja de um backup.
  const columns = Object.values(CASHIER_PERMISSIONS);
  await env.DB.prepare(
    `INSERT INTO unit_cashiers
       (unit_id, password_hash, password_salt, enabled, ${columns.join(', ')}, session_version, updated_at)
     VALUES (?, ?, ?, ?, ${columns.map(() => '?').join(', ')}, ?, ?)
     ON CONFLICT(unit_id) DO UPDATE SET
       password_hash = COALESCE(excluded.password_hash, unit_cashiers.password_hash),
       password_salt = COALESCE(excluded.password_salt, unit_cashiers.password_salt),
       enabled = COALESCE(?, unit_cashiers.enabled),
       ${columns.map((column) => `${column} = COALESCE(?, unit_cashiers.${column}),`).join('\n       ')}
       session_version = CASE WHEN excluded.password_hash IS NOT NULL OR ? <> unit_cashiers.enabled
         THEN excluded.session_version ELSE unit_cashiers.session_version END,
       updated_at = excluded.updated_at`,
  ).bind(unitId, credential.hash ?? null, credential.salt ?? null, Number(Boolean(enabled && credential.hash)),
    ...names.map((name) => Number(body[name] ?? false)), version, Date.now(),
    flag(enabled), ...names.map((name) => flag(body[name])), flag(enabled)).run();
  return null;
}

export async function handleProfilesAdmin(request, env, url, origin, session) {
  if (session.role !== 'admin') return null;
  const secret = sessionSecret(env, url);
  if (url.pathname === '/api/admin/auth-logs' && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT l.id, l.created_at, l.event, l.outcome, l.actor, l.unit_id, l.ip_masked, l.user_agent, l.detail,
              u.name AS unit_name
       FROM auth_audit_log l
       LEFT JOIN units u ON u.id = l.unit_id
       ORDER BY l.id DESC LIMIT 50`,
    ).all();
    const logs = (results || []).map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      event: row.event,
      outcome: row.outcome,
      actor: row.actor || '',
      unitId: row.unit_id || null,
      unitName: row.unit_name || '',
      ipMasked: row.ip_masked || '',
      userAgent: row.user_agent || '',
      detail: row.detail || '',
    }));
    return responseJson({ logs }, 200, origin, NO_STORE);
  }
  const match = url.pathname.match(/^\/api\/admin\/units\/([a-z0-9-]+)\/cashier$/i);
  if (match && ['GET', 'PUT'].includes(request.method)) {
    const unitId = match[1];
    if (!await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first()) {
      return fail('Loja não encontrada.', 404, origin);
    }
    const current = await readCashier(env, unitId);
    if (request.method === 'PUT') {
      const error = await configureCashier(request, env, origin, unitId, secret, current);
      if (error) return error;
    }
    const cashier = request.method === 'GET' ? current : await readCashier(env, unitId);
    return responseJson({ enabled: cashier?.enabled === 1, ...permissionsFor(cashier) }, 200, origin, NO_STORE);
  }
  if (url.pathname !== '/api/admin/totp/reset' || request.method !== 'POST') return null;
  const body = await smallBody(request);
  if (typeof body?.code !== 'string' || !/^\d{6}$/.test(body.code)) return fail('Informe o código atual do Authenticator.', 400, origin);
  const attempt = await reserveAttempt(env, request, url, 'admin', secret, origin);
  if (attempt.error) return attempt.error;
  const current = await readTotp(env);
  if (!current || current.session_version !== session.sessionVersion) return fail('O acesso mudou. Entre novamente.', 401, origin);
  if (!await consumeTotp(env, current, body.code, secret)) return fail('Código inválido ou já utilizado.', 400, origin);
  const { email } = await getLinkedGoogleAdmin(env);
  const stage = 'totp_setup';
  const setup = await prepareTotpSetup(email, secret);
  const token = await createSession(session.sub, secret, { stage, sessionVersion: current.session_version, encrypted: setup.encrypted });
  await clearAttempts(env, attempt.key);
  return responseJson({ token, stage, email, secret: setup.secret, uri: setup.uri }, 200, origin, NO_STORE);
}
