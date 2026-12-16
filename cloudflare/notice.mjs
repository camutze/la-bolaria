// Faixa de aviso no topo das páginas públicas (página inicial, Linktree e cardápio), editada no
// painel (aba "Lojas e backup"). Fica em `admin_settings`, chave `site_notice` (JSON), que o backup
// já leva e traz. O /api/menu entrega só o que está no ar (publicNotice); quem desenha a faixa é
// public/script/aviso.js, que também mostra antes, uma vez por visita, a promoção de frete grátis.
import { invalidateMenuCache } from './catalog.mjs';
import { readJson, responseJson } from './http.mjs';
import { brasiliaToday } from './schedule.mjs';

export const NOTICE_KEY = 'site_notice';
export const MAX_NOTICE_LENGTH = 120;
const EMPTY_NOTICE = Object.freeze({ text: '', enabled: false, until: null, unitId: null });

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Texto guardado → aviso com os campos certos (o que não fizer sentido vira o padrão). */
export function parseNotice(value) {
  let raw;
  try {
    raw = JSON.parse(value || 'null');
  } catch {
    return { ...EMPTY_NOTICE };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...EMPTY_NOTICE };
  return {
    text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_NOTICE_LENGTH) : '',
    enabled: raw.enabled === true,
    until: validDate(raw.until) ? raw.until : null,
    unitId: typeof raw.unitId === 'string' && raw.unitId ? raw.unitId : null,
  };
}

export async function readNotice(env) {
  const row = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?').bind(NOTICE_KEY).first();
  return parseNotice(row?.value);
}

/**
 * O que o /api/menu leva: null quando desligado, vazio, vencido (dia de Brasília) ou preso a uma
 * loja que não existe mais.
 */
export function publicNotice(notice, unitIds, now = Date.now()) {
  if (!notice?.enabled || !notice.text.trim()) return null;
  if (notice.until && brasiliaToday(now).date > notice.until) return null;
  if (notice.unitId && !unitIds.includes(notice.unitId)) return null;
  return { text: notice.text, until: notice.until, unitId: notice.unitId };
}

/** Valida o corpo do PUT. Devolve `{ error }` ou o aviso pronto para gravar. */
async function readNoticeBody(env, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Dados do aviso inválidos.' };
  const text = typeof body.text === 'string' ? body.text.trim().replace(/\s+/g, ' ') : '';
  if (text.length > MAX_NOTICE_LENGTH) return { error: `O aviso pode ter até ${MAX_NOTICE_LENGTH} caracteres.` };
  if (typeof body.enabled !== 'boolean') return { error: 'Diga se o aviso fica ligado ou desligado.' };
  if (body.enabled && text.length < 2) return { error: 'Escreva o aviso antes de ligar.' };
  const until = body.until || null;
  if (until !== null && !validDate(until)) return { error: 'A data final do aviso é inválida.' };
  const unitId = body.unitId || null;
  if (unitId !== null) {
    if (typeof unitId !== 'string' || unitId.length > 100) return { error: 'Loja inválida.' };
    const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
    if (!unit) return { error: 'A loja escolhida não existe mais.' };
  }
  return { text, enabled: body.enabled, until, unitId };
}

/** GET|PUT /api/admin/notice. Já passou pela sessão em handleAdmin. */
export async function handleNoticeAdmin(request, env, url, origin) {
  if (url.pathname !== '/api/admin/notice') return null;
  if (request.method === 'GET') return responseJson({ notice: await readNotice(env) }, 200, origin);
  if (request.method !== 'PUT') return null;
  const notice = await readNoticeBody(env, await readJson(request));
  if (notice.error) return responseJson({ error: notice.error }, 400, origin);
  await env.DB.prepare(
    'INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).bind(NOTICE_KEY, JSON.stringify(notice)).run();
  // Desligar tira do ar na hora neste ponto da Cloudflare; nos outros, em até 60 s (cache do cardápio).
  await invalidateMenuCache(url.origin);
  return responseJson({ notice }, 200, origin);
}
