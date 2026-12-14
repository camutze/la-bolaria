// Cupons de desconto: regras, conferência na criação do pedido e cadastro no painel.
// Ciclo do uso: pedido pendente reserva; aprovar soma em `used_count`; rejeitar libera a reserva;
// cancelar um pedido aprovado devolve o uso. O desconto fica travado no pedido (`discount_cents`).
import { readJson, responseJson } from './http.mjs';

const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
const MAX_FIXED_DISCOUNT_CENTS = 1_000_000;
const MAX_COUPON_USES = 100_000;
const MAX_DESCRIPTION = 80;

/** Código digitado → formato gravado (maiúsculas, sem espaços). Vazio se inválido. */
export function normalizeCouponCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase().replace(/\s+/g, '') : '';
  return COUPON_CODE_PATTERN.test(code) ? code : '';
}

/** Desconto em centavos sobre o subtotal dos produtos (o frete nunca tem desconto). */
export function couponDiscountCents(coupon, subtotalCents) {
  if (!coupon || !Number.isSafeInteger(subtotalCents) || subtotalCents <= 0) return 0;
  const value = Number(coupon.discount_value ?? coupon.discountValue) || 0;
  const type = coupon.discount_type ?? coupon.discountType;
  const discount = type === 'percent' ? Math.round((subtotalCents * value) / 100) : value;
  return Math.max(0, Math.min(subtotalCents, discount));
}

/**
 * Condição do INSERT do pedido: o cupom ainda vale e tem uso livre (aprovados + pendentes < limite).
 * Conferir e reservar na mesma instrução: dois pedidos não gastam juntos o último uso.
 * Parâmetros: código, loja, agora.
 */
export const COUPON_RESERVATION_SQL = `EXISTS (SELECT 1 FROM coupons c
         WHERE c.code = ? AND c.active = 1 AND (c.unit_id IS NULL OR c.unit_id = ?)
           AND (c.expires_at IS NULL OR c.expires_at > ?)
           AND (c.max_uses IS NULL OR c.used_count
             + (SELECT COUNT(*) FROM orders o WHERE o.coupon_code = c.code AND o.status = 'pending') < c.max_uses))`;

const COUPON_SELECT = `SELECT coupons.*,
    (SELECT COUNT(*) FROM orders WHERE orders.coupon_code = coupons.code AND orders.status = 'pending') AS pending_count
  FROM coupons`;

function formatCents(cents) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}

function formatBrasiliaDate(epochMs) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(epochMs));
}

/** Situação do cupom para o painel e para as mensagens. */
export function couponStatus(coupon, now = Date.now()) {
  if (!coupon.active) return 'paused';
  if (coupon.expires_at != null && coupon.expires_at <= now) return 'expired';
  if (coupon.max_uses != null && coupon.used_count + (coupon.pending_count || 0) >= coupon.max_uses) return 'exhausted';
  return 'active';
}

/**
 * Confere um código para uma loja e um subtotal. Devolve `{ coupon, discountCents, missingCents }`
 * (missingCents > 0: falta isso para o pedido mínimo) ou `{ error, status }`.
 */
export async function checkCoupon(env, { code, unitId, subtotalCents, now = Date.now() }) {
  const normalized = normalizeCouponCode(code);
  if (!normalized) return { error: 'Cupom inválido. Confira o código.', status: 400 };
  const coupon = await env.DB.prepare(`${COUPON_SELECT} WHERE coupons.code = ?`).bind(normalized).first();
  if (!coupon) return { error: 'Cupom não encontrado. Confira o código.', status: 404 };
  if (coupon.unit_id && coupon.unit_id !== unitId) return { error: 'Este cupom não vale para esta loja.', status: 409 };
  const status = couponStatus(coupon, now);
  if (status === 'paused') return { error: 'Este cupom não está disponível no momento.', status: 409 };
  if (status === 'expired') return { error: `Este cupom expirou em ${formatBrasiliaDate(coupon.expires_at)}.`, status: 409 };
  if (status === 'exhausted') return { error: 'Este cupom já atingiu o limite de usos.', status: 409 };
  const missingCents = Math.max(0, coupon.min_subtotal_cents - subtotalCents);
  return { coupon, discountCents: missingCents ? 0 : couponDiscountCents(coupon, subtotalCents), missingCents };
}

/** O que o cardápio precisa saber para recalcular o desconto quando a sacola muda. */
export function publicCoupon(coupon) {
  return {
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discount_type,
    discountValue: coupon.discount_value,
    minSubtotalCents: coupon.min_subtotal_cents,
    expiresAt: coupon.expires_at ?? null,
  };
}

export function minimumMessage(missingCents, coupon) {
  return `Este cupom vale para pedidos a partir de ${formatCents(coupon.min_subtotal_cents)}. Faltam ${formatCents(missingCents)}.`;
}

function couponForAdmin(coupon, now = Date.now()) {
  return {
    id: coupon.id,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discount_type,
    discountValue: coupon.discount_value,
    minSubtotalCents: coupon.min_subtotal_cents,
    maxUses: coupon.max_uses ?? null,
    expiresAt: coupon.expires_at ?? null,
    unitId: coupon.unit_id ?? null,
    active: Boolean(coupon.active),
    usedCount: coupon.used_count,
    pendingCount: coupon.pending_count || 0,
    createdAt: coupon.created_at,
    status: couponStatus(coupon, now),
  };
}

const optionalInteger = (value, min, max) => value === null || value === undefined || value === ''
  || (Number.isSafeInteger(value) && value >= min && value <= max);

/** Valida o corpo de criação/edição. Devolve `{ error }` ou os campos prontos para gravar. */
async function readCouponBody(env, body, { creating, now = Date.now() }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Dados do cupom inválidos.' };
  const code = creating ? normalizeCouponCode(body.code) : '';
  if (creating && !code) {
    return { error: 'O código deve ter de 3 a 24 caracteres: letras, números, hífen ou sublinhado.' };
  }
  const description = typeof body.description === 'string' ? body.description.trim().replace(/\s+/g, ' ') : '';
  if (description.length > MAX_DESCRIPTION) return { error: `A descrição deve ter até ${MAX_DESCRIPTION} caracteres.` };
  if (!['percent', 'fixed'].includes(body.discountType)) return { error: 'Escolha desconto em porcentagem ou em reais.' };
  const value = body.discountValue;
  if (body.discountType === 'percent' && !(Number.isSafeInteger(value) && value >= 1 && value <= 100)) {
    return { error: 'A porcentagem deve ser um número inteiro de 1 a 100.' };
  }
  if (body.discountType === 'fixed' && !(Number.isSafeInteger(value) && value >= 1 && value <= MAX_FIXED_DISCOUNT_CENTS)) {
    return { error: 'O desconto em reais deve ser maior que zero.' };
  }
  if (!optionalInteger(body.minSubtotalCents, 0, MAX_FIXED_DISCOUNT_CENTS)) return { error: 'O pedido mínimo é inválido.' };
  if (!optionalInteger(body.maxUses, 1, MAX_COUPON_USES)) {
    return { error: `O limite de usos deve ser de 1 a ${MAX_COUPON_USES.toLocaleString('pt-BR')}.` };
  }
  if (!optionalInteger(body.expiresAt, 0, 8_640_000_000_000_000)) return { error: 'A data de validade é inválida.' };
  const expiresAt = body.expiresAt ?? null;
  if (creating && expiresAt !== null && expiresAt <= now) return { error: 'A validade precisa ser uma data futura.' };
  const unitId = body.unitId || null;
  if (unitId !== null) {
    if (typeof unitId !== 'string' || unitId.length > 100) return { error: 'Loja inválida.' };
    const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
    if (!unit) return { error: 'A loja escolhida não existe mais.' };
  }
  if (body.active !== undefined && typeof body.active !== 'boolean') return { error: 'Situação do cupom inválida.' };
  return {
    code,
    description,
    discountType: body.discountType,
    discountValue: value,
    minSubtotalCents: body.minSubtotalCents || 0,
    maxUses: body.maxUses || null,
    expiresAt,
    unitId,
    active: body.active === false ? 0 : 1,
  };
}

/** Rotas administrativas dos cupons. Retorna null quando a rota não é deste módulo. */
export async function handleCouponsAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/coupons' && request.method === 'GET') {
    const result = await env.DB.prepare(`${COUPON_SELECT} ORDER BY coupons.created_at DESC`).all();
    const now = Date.now();
    return responseJson({ coupons: (result.results || []).map((coupon) => couponForAdmin(coupon, now)) }, 200, origin);
  }

  if (url.pathname === '/api/admin/coupons' && request.method === 'POST') {
    const now = Date.now();
    const fields = await readCouponBody(env, await readJson(request), { creating: true, now });
    if (fields.error) return responseJson({ error: fields.error }, 400, origin);
    const id = crypto.randomUUID();
    const result = await env.DB.prepare(
      `INSERT INTO coupons (
         id, code, description, discount_type, discount_value, min_subtotal_cents,
         max_uses, expires_at, unit_id, active, used_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(code) DO NOTHING`,
    ).bind(
      id, fields.code, fields.description, fields.discountType, fields.discountValue, fields.minSubtotalCents,
      fields.maxUses, fields.expiresAt, fields.unitId, fields.active, now, now,
    ).run();
    if (!result.meta?.changes) return responseJson({ error: `Já existe um cupom ${fields.code}.` }, 409, origin);
    const coupon = await env.DB.prepare(`${COUPON_SELECT} WHERE coupons.id = ?`).bind(id).first();
    return responseJson({ coupon: couponForAdmin(coupon, now) }, 201, origin);
  }

  const match = url.pathname.match(/^\/api\/admin\/coupons\/([a-f0-9-]{36})$/i);
  if (match && request.method === 'PUT') {
    const now = Date.now();
    const fields = await readCouponBody(env, await readJson(request), { creating: false, now });
    if (fields.error) return responseJson({ error: fields.error }, 400, origin);
    const result = await env.DB.prepare(
      `UPDATE coupons SET description = ?, discount_type = ?, discount_value = ?, min_subtotal_cents = ?,
         max_uses = ?, expires_at = ?, unit_id = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      fields.description, fields.discountType, fields.discountValue, fields.minSubtotalCents,
      fields.maxUses, fields.expiresAt, fields.unitId, fields.active, now, match[1],
    ).run();
    if (!result.meta?.changes) return responseJson({ error: 'Cupom não encontrado.' }, 404, origin);
    const coupon = await env.DB.prepare(`${COUPON_SELECT} WHERE coupons.id = ?`).bind(match[1]).first();
    return responseJson({ coupon: couponForAdmin(coupon, now) }, 200, origin);
  }

  if (match && request.method === 'DELETE') {
    // Pedidos pendentes com o cupom mantêm o desconto já travado; só deixam de contar o uso.
    const result = await env.DB.prepare('DELETE FROM coupons WHERE id = ?').bind(match[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Cupom não encontrado.' }, 404, origin);
    return responseJson({ ok: true }, 200, origin);
  }

  return null;
}
