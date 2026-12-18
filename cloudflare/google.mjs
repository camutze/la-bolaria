// Conexão opcional com o Google da conta que administra o painel: Agenda (eventos das encomendas
// aprovadas) e Drive (backup automático, em drive-backup.mjs).
// Só funciona com GOOGLE_CLIENT_SECRET configurado; sem ele, o painel mostra como configurar.
// O refresh token fica criptografado no D1 (AES-GCM, chave HKDF do SESSION_SECRET) e nunca vai ao navegador.
import { getLinkedGoogleAdmin, signature } from './auth.mjs';
import { base64UrlDecode, base64UrlEncode, NO_STORE, readJson, responseJson } from './http.mjs';
import { formatOrderNumber } from './order-receipt.mjs';
import { isValidDate, parseSlotId } from './schedule.mjs';

export const GOOGLE_SCOPES = Object.freeze({
  drive: 'https://www.googleapis.com/auth/drive.file',
  calendar: 'https://www.googleapis.com/auth/calendar.events',
});
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDAR_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const STATE_TTL_SECONDS = 10 * 60;
const TIME_ZONE = 'America/Sao_Paulo';

export class GoogleApiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
  }
}

export function googleIntegrationConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

export function googleRedirectUri(origin) {
  return `${origin}/api/google/callback`;
}

/* ---------- Token criptografado ---------- */

async function tokenKey(secret) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('la-bolaria-google-connection'),
      info: new TextEncoder().encode('refresh-token'),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptToken(token, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await tokenKey(secret), new TextEncoder().encode(token));
  return `v1.${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(encrypted))}`;
}

export async function decryptToken(value, secret) {
  const [version, iv, data] = String(value || '').split('.');
  if (version !== 'v1' || !iv || !data) throw new GoogleApiError('A conexão com o Google está inválida. Conecte de novo.', 409);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64UrlDecode(iv) }, await tokenKey(secret), base64UrlDecode(data));
    return new TextDecoder().decode(plain);
  } catch {
    // SESSION_SECRET trocado: o token antigo não abre mais.
    throw new GoogleApiError('A conexão com o Google não pôde ser lida (a chave do site mudou). Conecte de novo.', 409);
  }
}

/* ---------- Estado do OAuth (assinado, 10 minutos) ---------- */

async function signState(payload, secret) {
  return base64UrlEncode(await signature(`google-connect.${payload}`, secret));
}

export async function createConnectState(sub, secret, now = Date.now()) {
  const payload = base64UrlEncode(JSON.stringify({
    sub,
    exp: Math.floor(now / 1000) + STATE_TTL_SECONDS,
    n: base64UrlEncode(crypto.getRandomValues(new Uint8Array(12))),
  }));
  return `${payload}.${await signState(payload, secret)}`;
}

export async function readConnectState(state, secret, now = Date.now()) {
  const [payload, signed, extra] = String(state || '').split('.');
  if (!payload || !signed || extra || !secret) return null;
  try {
    // Conferência em tempo constante (docs/SEGURANCA.md, S6).
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, base64UrlDecode(signed), new TextEncoder().encode(`google-connect.${payload}`));
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    return typeof data.sub === 'string' && data.exp > now / 1000 ? data : null;
  } catch {
    return null;
  }
}

/* ---------- Conexão ---------- */

export async function readGoogleConnection(env) {
  return env.DB.prepare('SELECT * FROM google_connection WHERE id = 1').first();
}

export function hasScope(connection, name) {
  return String(connection?.scopes || '').split(/\s+/).includes(GOOGLE_SCOPES[name]);
}

export function parseWeekdays(text) {
  try {
    const days = JSON.parse(text);
    return Array.isArray(days) ? [...new Set(days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : [];
  } catch {
    return [];
  }
}

async function googleErrorFrom(response) {
  const data = await response.json().catch(() => ({}));
  const message = data?.error?.message || data?.error_description || data?.error || response.statusText || 'erro desconhecido';
  return new GoogleApiError(`Google respondeu ${response.status}: ${String(message).slice(0, 200)}`, response.status);
}

/** Access token novo a partir do refresh token. Token revogado: marca `token_error` para o painel pedir reconexão. */
export async function googleAccessToken(env, connection) {
  const refreshToken = await decryptToken(connection.refresh_token, env.SESSION_SECRET);
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    if (data.error === 'invalid_grant') {
      const message = 'O Google cancelou o acesso (senha trocada, acesso removido ou conexão expirada). Conecte de novo.';
      await env.DB.prepare('UPDATE google_connection SET token_error = ?, updated_at = ? WHERE id = 1')
        .bind(message, Date.now()).run();
      throw new GoogleApiError(message, 409);
    }
    throw new GoogleApiError('O Google não respondeu ao renovar o acesso. Tente de novo mais tarde.');
  }
  if (connection.token_error) {
    await env.DB.prepare('UPDATE google_connection SET token_error = NULL WHERE id = 1').run();
  }
  return data.access_token;
}

/** Chamada à API do Google com o access token. `json` vira o corpo; 204 devolve null. */
export async function googleApi(accessToken, url, { method = 'GET', json, headers = {} } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(json !== undefined ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}),
      ...headers,
    },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
  if (!response.ok) throw await googleErrorFrom(response);
  return response.status === 204 ? null : response.json().catch(() => null);
}

/* ---------- Agenda ---------- */

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (cents) => BRL.format((cents || 0) / 100);

/** Evento do Google Agenda de uma encomenda aprovada (linha de `orders` com `unit_name`). */
export function calendarEventForOrder(order) {
  const slot = parseSlotId(order.scheduled_slot);
  const pad = (hour) => String(hour).padStart(2, '0');
  let items = [];
  try {
    items = JSON.parse(order.items) || [];
  } catch {
    items = [];
  }
  const isDelivery = order.fulfillment === 'delivery';
  const total = (order.subtotal_cents || 0) - (order.discount_cents || 0) + (isDelivery ? order.delivery_fee_cents || 0 : 0);
  const description = [
    ...items.map((item) => `• ${item.quantity}x ${item.name} — ${brl(item.lineTotalCents)}`),
    '',
    ...(order.discount_cents ? [`Cupom ${order.coupon_code || ''}: −${brl(order.discount_cents)}`] : []),
    ...(isDelivery ? [`Frete: ${order.delivery_fee_cents ? brl(order.delivery_fee_cents) : 'grátis'}`] : []),
    `Total: ${brl(total)}`,
    `WhatsApp: ${order.customer_phone || 'não informado'}`,
    isDelivery ? `Entrega: ${order.delivery_address || ''}` : `Retirada na loja ${order.unit_name || ''}`,
    ...(order.notes ? [`Observações: ${order.notes}`] : []),
  ].join('\n');
  return {
    summary: `🧁 Pedido #${formatOrderNumber(order.created_at)} · ${order.customer_name}`,
    description,
    location: isDelivery ? order.delivery_address || '' : `Retirada na loja ${order.unit_name || ''}`,
    start: { dateTime: `${order.scheduled_date}T${pad(slot.start)}:00:00`, timeZone: TIME_ZONE },
    end: { dateTime: `${order.scheduled_date}T${pad(slot.end)}:00:00`, timeZone: TIME_ZONE },
    extendedProperties: { private: { laBolariaOrderId: order.id } },
  };
}

/**
 * Deixa o Google Agenda igual ao pedido: encomenda aprovada tem evento; cancelada não tem.
 * Nunca lança erro: a falha vai para `orders.calendar_sync_error`, e o painel oferece "Tentar de novo".
 */
export async function syncOrderCalendar(env, orderId, cashierUnitId = '') {
  if (!googleIntegrationConfigured(env)) return { skipped: true };
  const connection = await readGoogleConnection(env);
  if (!connection || !connection.calendar_enabled || !hasScope(connection, 'calendar')) return { skipped: true };
  const unitFilter = cashierUnitId ? ' AND orders.unit_id = ?' : '';
  const order = await env.DB.prepare(
    `SELECT orders.*, units.name AS unit_name FROM orders JOIN units ON units.id = orders.unit_id WHERE orders.id = ?${unitFilter}`,
  ).bind(orderId, ...(cashierUnitId ? [cashierUnitId] : [])).first();
  if (!order) return { skipped: true };
  const wantsEvent = order.status === 'approved' && isValidDate(order.scheduled_date) && Boolean(parseSlotId(order.scheduled_slot));
  if (!wantsEvent && !order.calendar_event_id) return { skipped: true };
  try {
    const accessToken = await googleAccessToken(env, connection);
    let eventId = order.calendar_event_id || null;
    if (wantsEvent) {
      const event = calendarEventForOrder(order);
      let saved = null;
      if (eventId) {
        try {
          saved = await googleApi(accessToken, `${CALENDAR_EVENTS_URL}/${encodeURIComponent(eventId)}`, { method: 'PUT', json: event });
        } catch (error) {
          if (![404, 410].includes(error.status)) throw error; // apagado à mão na Agenda: cria de novo
        }
      }
      saved ??= await googleApi(accessToken, CALENDAR_EVENTS_URL, { method: 'POST', json: event });
      eventId = saved.id;
    } else {
      try {
        await googleApi(accessToken, `${CALENDAR_EVENTS_URL}/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
      } catch (error) {
        if (![404, 410].includes(error.status)) throw error;
      }
      eventId = null;
    }
    await env.DB.prepare('UPDATE orders SET calendar_event_id = ?, calendar_sync_error = NULL WHERE id = ?')
      .bind(eventId, orderId).run();
    return { calendarEventId: eventId, calendarSyncError: null };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await env.DB.prepare('UPDATE orders SET calendar_sync_error = ? WHERE id = ?').bind(message, orderId).run();
    return { calendarEventId: order.calendar_event_id || null, calendarSyncError: message };
  }
}

/* ---------- Retorno do Google (público) ---------- */

function backToPanel(origin, status) {
  return new Response(null, {
    status: 303,
    headers: { Location: `${origin}/pages/admin?google=${status}#lojas`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

function idTokenClaims(idToken) {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlDecode(String(idToken).split('.')[1])));
  } catch {
    return null;
  }
}

/** GET /api/google/callback: troca o código pelo refresh token, só para a conta vinculada ao painel. */
export async function handleGoogleCallback(env, url) {
  if (!googleIntegrationConfigured(env)) return backToPanel(url.origin, 'nao-configurado');
  if (url.searchParams.get('error')) return backToPanel(url.origin, 'cancelado');
  const state = await readConnectState(url.searchParams.get('state'), env.SESSION_SECRET);
  const linked = await getLinkedGoogleAdmin(env);
  const code = url.searchParams.get('code');
  if (!state || !code || !linked || linked.google_sub !== state.sub) return backToPanel(url.origin, 'expirado');

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: googleRedirectUri(url.origin),
      grant_type: 'authorization_code',
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.refresh_token) {
    console.error('Google token exchange failed', response.status, data?.error);
    return backToPanel(url.origin, 'erro');
  }
  // O id_token veio direto do Google (TLS), na troca do código: basta ler o `sub`.
  const claims = idTokenClaims(data.id_token);
  if (!claims || claims.sub !== linked.google_sub) return backToPanel(url.origin, 'outra-conta');

  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO google_connection (id, google_sub, email, refresh_token, scopes, token_error, connected_at, updated_at)
     VALUES (1, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET google_sub = excluded.google_sub, email = excluded.email,
       refresh_token = excluded.refresh_token, scopes = excluded.scopes, token_error = NULL,
       connected_at = excluded.connected_at, updated_at = excluded.updated_at`,
  ).bind(
    claims.sub,
    claims.email || linked.email,
    await encryptToken(data.refresh_token, env.SESSION_SECRET),
    String(data.scope || ''),
    now,
    now,
  ).run();
  const missing = ['drive', 'calendar'].some((name) => !String(data.scope || '').split(/\s+/).includes(GOOGLE_SCOPES[name]));
  return backToPanel(url.origin, missing ? 'parcial' : 'conectado');
}

/* ---------- Rotas do painel ---------- */

export function googleStatus(env, connection) {
  return {
    configured: googleIntegrationConfigured(env),
    connected: Boolean(connection),
    ...(connection ? {
      email: connection.email,
      drive: hasScope(connection, 'drive'),
      calendar: hasScope(connection, 'calendar'),
      tokenError: connection.token_error || null,
      calendarEnabled: Boolean(connection.calendar_enabled),
      driveWeekdays: parseWeekdays(connection.drive_weekdays),
      driveFolderUrl: connection.drive_folder_id ? `https://drive.google.com/drive/folders/${connection.drive_folder_id}` : null,
      lastBackupAt: connection.last_backup_at ?? null,
      lastBackupName: connection.last_backup_name ?? null,
      lastBackupError: connection.last_backup_error ?? null,
      lastBackupAttemptAt: connection.last_backup_attempt_at ?? null,
      connectedAt: connection.connected_at,
    } : {}),
  };
}

export async function handleGoogleAdmin(request, env, url, origin, cashierUnitId = '') {
  if (url.pathname === '/api/admin/google' && request.method === 'GET') {
    return responseJson(googleStatus(env, await readGoogleConnection(env)), 200, origin, NO_STORE);
  }

  if (url.pathname === '/api/admin/google/connect' && request.method === 'POST') {
    if (!googleIntegrationConfigured(env)) {
      return responseJson({ error: 'Falta configurar o GOOGLE_CLIENT_SECRET (veja docs/IMPLANTACAO.md, "Google Drive e Agenda").' }, 503, origin);
    }
    const linked = await getLinkedGoogleAdmin(env);
    if (!linked) return responseJson({ error: 'Entre no painel com a conta Google antes.' }, 409, origin);
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: googleRedirectUri(url.origin),
      response_type: 'code',
      scope: ['openid', 'email', GOOGLE_SCOPES.drive, GOOGLE_SCOPES.calendar].join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      login_hint: linked.email,
      state: await createConnectState(linked.google_sub, env.SESSION_SECRET),
    });
    return responseJson({ url: `${GOOGLE_AUTH_URL}?${params}` }, 200, origin, NO_STORE);
  }

  if (url.pathname === '/api/admin/google' && request.method === 'DELETE') {
    const connection = await readGoogleConnection(env);
    if (connection) {
      try {
        const token = await decryptToken(connection.refresh_token, env.SESSION_SECRET);
        await fetch(GOOGLE_REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }),
        });
      } catch (error) {
        console.error('Google revoke failed', error);
      }
      await env.DB.prepare('DELETE FROM google_connection WHERE id = 1').run();
    }
    return responseJson({ ok: true }, 200, origin);
  }

  if (url.pathname === '/api/admin/google/settings' && request.method === 'PUT') {
    const body = await readJson(request);
    const connection = await readGoogleConnection(env);
    if (!connection) return responseJson({ error: 'Conecte a conta Google antes.' }, 409, origin);
    if (!body || (body.calendarEnabled !== undefined && typeof body.calendarEnabled !== 'boolean')
      || (body.driveWeekdays !== undefined && (!Array.isArray(body.driveWeekdays)
        || body.driveWeekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)))) {
      return responseJson({ error: 'Configuração inválida.' }, 400, origin);
    }
    const calendarEnabled = body.calendarEnabled ?? Boolean(connection.calendar_enabled);
    const weekdays = body.driveWeekdays ? [...new Set(body.driveWeekdays)].sort() : parseWeekdays(connection.drive_weekdays);
    await env.DB.prepare('UPDATE google_connection SET calendar_enabled = ?, drive_weekdays = ?, updated_at = ? WHERE id = 1')
      .bind(calendarEnabled ? 1 : 0, JSON.stringify(weekdays), Date.now()).run();
    return responseJson(googleStatus(env, { ...connection, calendar_enabled: calendarEnabled ? 1 : 0, drive_weekdays: JSON.stringify(weekdays) }), 200, origin);
  }

  const calendarMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/calendar$/i);
  if (calendarMatch && request.method === 'POST') {
    const result = await syncOrderCalendar(env, calendarMatch[1], cashierUnitId);
    if (result.skipped) return responseJson({ error: 'A Agenda não está conectada ou o pedido não é uma encomenda aprovada.' }, 409, origin);
    return responseJson(result, result.calendarSyncError ? 502 : 200, origin);
  }

  return null;
}
