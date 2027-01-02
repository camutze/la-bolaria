// Login Google (Identity Services), vínculo da conta administradora e sessão assinada.
import { base64UrlDecode, base64UrlEncode, isLocalHostname, NO_STORE, readLimitedBody, responseJson } from './http.mjs';
import { prepareTotpSetup } from './profile-crypto.mjs';

const SESSION_TTL_SECONDS = 12 * 60 * 60;

export class GoogleAuthError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = 'GoogleAuthError';
    this.status = status;
  }
}

let googleSigningKeys;

let googleSigningKeysExpiresAt = 0;

export async function signature(payload, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
}

export function isLocalDevelopment(url) {
  return isLocalHostname(url.hostname);
}

/**
 * IP de quem pediu, para os limites de tentativas. Na Cloudflare o CF-Connecting-IP sempre vem;
 * sem ele (fora do `wrangler dev`), devolve null e a rota recusa, em vez de juntar todo mundo
 * num contador só (docs/SEGURANCA.md, S10).
 */
export function clientIp(request, url) {
  const ip = request.headers.get('CF-Connecting-IP')?.trim();
  if (ip) return ip;
  return isLocalDevelopment(url) ? 'local' : null;
}

export const MISSING_CLIENT_IP_ERROR = 'Não foi possível identificar a sua conexão. Tente de novo.';

const AUTH_AUDIT_MAX_ROWS = 50;

export function maskClientIp(ip) {
  if (!ip) return '';
  if (ip === 'local') return 'local';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return `${ip.split('.').slice(0, 3).join('.')}.xxx`;
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}:xxxx`;
  return ip.slice(0, 16);
}

/** Grava tentativa de acesso (sucesso/falha) mantendo somente as últimas 50 linhas (I44). */
export async function recordAuthAttempt(env, request, url, { event, outcome, actor = '', unitId = null, detail = '' }) {
  try {
    const ip = clientIp(request, url) || '';
    const userAgent = String(request?.headers?.get?.('User-Agent') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    await env.DB.prepare(
      `INSERT INTO auth_audit_log (created_at, event, outcome, actor, unit_id, ip_masked, user_agent, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      Date.now(),
      String(event || '').slice(0, 30),
      String(outcome || '').slice(0, 20),
      String(actor || '').slice(0, 120),
      unitId ? String(unitId).slice(0, 100) : null,
      maskClientIp(ip),
      userAgent,
      String(detail || '').slice(0, 160),
    ).run();
    await env.DB.prepare(
      `DELETE FROM auth_audit_log
       WHERE id NOT IN (SELECT id FROM auth_audit_log ORDER BY id DESC LIMIT ?)`,
    ).bind(AUTH_AUDIT_MAX_ROWS).run();
  } catch {
    // Nunca impede o fluxo de autenticação se a tabela ainda não existir.
  }
}

export function sessionSecret(env, url) {
  return env.SESSION_SECRET || (isLocalDevelopment(url) ? 'local-development-session-secret-do-not-use-in-production' : '');
}

export async function createSession(sub, secret, claims) {
  const ttl = claims.stage ? 10 * 60 : SESSION_TTL_SECONDS;
  const payload = base64UrlEncode(JSON.stringify({
    ...claims,
    sub,
    exp: claims.role === 'cashier' ? null : Math.floor(Date.now() / 1000) + ttl,
    // Identificador aleatório: "Sair" o revoga no servidor (revokeSession).
    jti: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  }));
  return `${payload}.${base64UrlEncode(await signature(payload, secret))}`;
}

export function isValidEmail(email) {
  return typeof email === 'string'
    && email.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function fetchGoogleSigningKeys(forceRefresh = false) {
  if (!forceRefresh && googleSigningKeys && Date.now() < googleSigningKeysExpiresAt) {
    return googleSigningKeys;
  }
  let response;
  try {
    response = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  } catch {
    throw new GoogleAuthError('Não foi possível validar o login com o Google. Tente novamente.');
  }
  if (!response.ok) throw new GoogleAuthError('Não foi possível validar o login com o Google. Tente novamente.');

  let data;
  try {
    data = await response.json();
  } catch {
    throw new GoogleAuthError('Não foi possível validar o login com o Google. Tente novamente.');
  }
  if (!Array.isArray(data.keys)) {
    throw new GoogleAuthError('Não foi possível validar o login com o Google. Tente novamente.');
  }
  const maxAge = Number(response.headers.get('Cache-Control')?.match(/max-age=(\d+)/i)?.[1] || 300);
  googleSigningKeys = data.keys;
  googleSigningKeysExpiresAt = Date.now() + Math.min(Math.max(maxAge, 60), 3600) * 1000;
  return googleSigningKeys;
}

async function verifyGoogleIdentityToken(token, clientId) {
  if (typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header;
  let claims;
  let signedBytes;
  let tokenSignature;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
    signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    tokenSignature = base64UrlDecode(parts[2]);
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string'
    || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)
    || claims.aud !== clientId || (claims.azp && claims.azp !== clientId)
    || typeof claims.sub !== 'string' || !claims.sub
    || typeof claims.email !== 'string' || claims.email_verified !== true
    || !Number.isInteger(claims.exp) || claims.exp <= now
    || !Number.isInteger(claims.iat) || claims.iat > now + 60) {
    return null;
  }

  let key = (await fetchGoogleSigningKeys()).find((candidate) => candidate.kid === header.kid);
  if (!key) key = (await fetchGoogleSigningKeys(true)).find((candidate) => candidate.kid === header.kid);
  if (!key) return null;

  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      key,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, tokenSignature, signedBytes)) return null;
  } catch {
    return null;
  }
  return { sub: claims.sub, email: claims.email.toLowerCase() };
}

export async function getLinkedGoogleAdmin(env) {
  return env.DB.prepare(
    'SELECT google_sub, email FROM admin_google_account WHERE id = 1',
  ).first();
}

export async function authenticateGoogle(request, env, origin, url) {
  const secret = sessionSecret(env, url);
  const expectedEmail = typeof env.ADMIN_GOOGLE_EMAIL === 'string'
    ? env.ADMIN_GOOGLE_EMAIL.trim().toLowerCase()
    : '';
  if (!secret || (!isLocalDevelopment(url) && secret.length < 32)
    || !env.GOOGLE_CLIENT_ID || !isValidEmail(expectedEmail)) {
    return responseJson({
      error: 'Configure GOOGLE_CLIENT_ID, ADMIN_GOOGLE_EMAIL e um SESSION_SECRET forte antes de habilitar o login.',
    }, 503, origin);
  }

  const now = Math.floor(Date.now() / 1000);
  const ip = clientIp(request, url);
  if (!ip) return responseJson({ error: MISSING_CLIENT_IP_ERROR }, 400, origin);
  const ipHash = base64UrlEncode(await signature(ip, secret));
  // Reserva atômica da tentativa (como profiles.mjs); login válido limpa depois (I30).
  const [, reserved] = await env.DB.batch([
    env.DB.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(now - 86400),
    env.DB.prepare(
      `INSERT INTO login_attempts (ip_hash, attempted_at)
       SELECT ?, ? WHERE (SELECT COUNT(*) FROM login_attempts WHERE ip_hash = ? AND attempted_at > ?) < 10`,
    ).bind(ipHash, now, ipHash, now - 900),
  ]);
  if (!reserved.meta?.changes) {
    await recordAuthAttempt(env, request, url, { event: 'google', outcome: 'blocked', detail: 'Muitas tentativas (rate limit)' });
    return responseJson({ error: 'Muitas tentativas de acesso. Aguarde 15 minutos e tente novamente.' }, 429, origin);
  }

  const bodyResult = await readLimitedBody(request, 12 * 1024);
  if (bodyResult.error) return responseJson({ error: bodyResult.error }, 413, origin);
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bodyResult.bytes));
  } catch {
    return responseJson({ error: 'O token do Google está ausente ou é inválido.' }, 400, origin);
  }
  if (typeof body?.credential !== 'string' || body.credential.length > 8192) {
    return responseJson({ error: 'O token do Google está ausente ou é inválido.' }, 400, origin);
  }
  const identity = await verifyGoogleIdentityToken(body.credential, env.GOOGLE_CLIENT_ID);
  if (!identity || identity.email !== expectedEmail) {
    await recordAuthAttempt(env, request, url, {
      event: 'google',
      outcome: 'denied',
      actor: identity?.email || '',
      detail: 'Conta Google não autorizada',
    });
    return responseJson({ error: 'A conta Google não está autorizada para este painel.' }, 401, origin);
  }

  await env.DB.prepare(
    `INSERT INTO admin_google_account (id, google_sub, email, linked_at)
     VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  ).bind(identity.sub, identity.email, Date.now()).run();
  const linkedAccount = await getLinkedGoogleAdmin(env);
  if (linkedAccount?.google_sub !== identity.sub || linkedAccount.email !== expectedEmail) {
    await recordAuthAttempt(env, request, url, {
      event: 'google',
      outcome: 'denied',
      actor: identity.email,
      detail: 'Conta diferente da vinculada',
    });
    return responseJson({ error: 'Este painel já está vinculado a outra conta Google.' }, 403, origin);
  }

  await env.DB.prepare('DELETE FROM login_attempts WHERE ip_hash = ?').bind(ipHash).run();
  await recordAuthAttempt(env, request, url, {
    event: 'google',
    outcome: 'ok',
    actor: linkedAccount.email,
    detail: 'Login Google validado',
  });
  const totp = await env.DB.prepare('SELECT session_version FROM admin_totp WHERE id = 1').first();
  const email = linkedAccount.email;
  if (!totp) {
    const stage = 'totp_setup';
    const setup = await prepareTotpSetup(email, secret);
    const token = await createSession(identity.sub, secret, { stage, encrypted: setup.encrypted });
    return responseJson({ token, stage, email, secret: setup.secret, uri: setup.uri }, 200, origin, NO_STORE);
  }
  return createProfileSelectResponse(env, secret, identity.sub, email, origin, totp.session_version);
}

/** Gera token temporário de seleção de perfil (10 min) para quem já está autenticado no Google. */
export async function createProfileSelectResponse(env, secret, sub, email, origin, sessionVersion) {
  let version = sessionVersion;
  if (version === undefined) {
    const totp = await env.DB.prepare('SELECT session_version FROM admin_totp WHERE id = 1').first();
    if (!totp) return responseJson({ error: 'Configure o Authenticator antes de trocar de perfil.' }, 409, origin, NO_STORE);
    version = totp.session_version;
  }
  const stage = 'profile_select';
  const { results } = await env.DB.prepare(
    `SELECT units.id, units.name, unit_cashiers.enabled FROM units
     LEFT JOIN unit_cashiers ON unit_cashiers.unit_id = units.id ORDER BY units.name, units.id`,
  ).all();
  const units = results.map((row) => ({ id: row.id, nome: row.name, cashierEnabled: row.enabled === 1 }));
  const token = await createSession(sub, secret, { stage, sessionVersion: version });
  return responseJson({ token, stage, email, units }, 200, origin, NO_STORE);
}

const SESSION_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** Sessão encerrada com "Sair"? */
export async function isSessionRevoked(env, session) {
  return Boolean(await env.DB.prepare('SELECT 1 AS revoked FROM revoked_sessions WHERE jti = ?').bind(session.jti).first());
}

/** Guarda o identificador da sessão até ela vencer; limpa os que já venceram. */
export async function revokeSession(env, session) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM revoked_sessions WHERE expires_at < ?').bind(Math.floor(Date.now() / 1000)),
    env.DB.prepare('INSERT INTO revoked_sessions (jti, expires_at) VALUES (?, ?) ON CONFLICT(jti) DO NOTHING')
      .bind(session.jti, session.exp ?? Number.MAX_SAFE_INTEGER),
  ]);
}

export async function readSession(request, secret) {
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+([A-Za-z0-9_.-]{1,2048})$/i)?.[1];
  if (!token || !secret) return null;
  const [payload, encodedSignature, extra] = token.split('.');
  if (!payload || !encodedSignature || extra) return null;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(encodedSignature),
      new TextEncoder().encode(payload),
    );
    if (!valid) return null;
    const session = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    // Validade numérica e identificador obrigatórios (docs/SEGURANCA.md, S4 e S5): sessões antigas,
    // sem jti, deixam de valer.
    if (typeof session.sub !== 'string' || !session.sub || typeof session.jti !== 'string' || !SESSION_ID.test(session.jti)) return null;
    const versioned = Number.isSafeInteger(session.sessionVersion) && session.sessionVersion > 0;
    if (session.role === 'cashier') {
      return session.stage === undefined && session.exp === null && versioned
        && typeof session.unitId === 'string' && session.unitId.length > 0 && session.unitId.length <= 100 ? session : null;
    }
    if (!Number.isSafeInteger(session.exp) || session.exp <= Date.now() / 1000) return null;
    if (session.role === 'admin' && session.stage === undefined && versioned) return session;
    if (session.role !== undefined) return null;
    if (session.stage === 'profile_select' && versioned) return session;
    if (session.stage === 'totp_setup' && typeof session.encrypted === 'string'
      && (session.sessionVersion === undefined || versioned)) return session;
    return null;
  } catch {
    return null;
  }
}
