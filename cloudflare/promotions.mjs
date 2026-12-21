// Descontos automáticos (promoções): sem código, valem sozinhos para produtos escolhidos ou para a
// loja toda, num período e em dias da semana. O cardápio mostra o preço com desconto; o Worker
// recalcula na criação do pedido (getOrderProducts) e trava o preço no item.
// A mesma conta existe em public/script/cardapio.js (promotionUnitPrice): mantenha as duas iguais.
// Tipo 'free_shipping' (migration 0023): não muda preço; zera o frete da entrega quando o subtotal
// (com as promoções, antes do cupom) chega ao mínimo e, se a promoção tiver produtos (desde 17/12/2026),
// quando o pedido tem pelo menos um deles. Também espelhado no cardápio (freeShippingFor).
import { invalidateMenuCache } from './catalog.mjs';
import { readJson, responseJson } from './http.mjs';
import { brasiliaToday, weekdayOf } from './schedule.mjs';

const MAX_NAME = 40;
const MAX_FIXED_DISCOUNT_CENTS = 1_000_000;
const MAX_MIN_SUBTOTAL_CENTS = 10_000_000;
export const PROMOTION_TYPES = ['percent', 'fixed', 'free_shipping'];
const MAX_PROMOTION_PRODUCTS = 300;
const MAX_EPOCH = 8_640_000_000_000_000;

function parseJsonArray(text) {
  try {
    const value = JSON.parse(text || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Linha do D1 → objeto usado nas regras, no cardápio e no painel. */
export function promotionFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    minSubtotalCents: Number.isSafeInteger(row.min_subtotal_cents) ? row.min_subtotal_cents : 0,
    productIds: parseJsonArray(row.product_ids).filter((id) => typeof id === 'string'),
    unitId: row.unit_id ?? null,
    startsAt: row.starts_at ?? null,
    endsAt: row.ends_at ?? null,
    weekdays: parseJsonArray(row.weekdays).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    active: Boolean(row.active),
  };
}

/** Situação: paused, ended, scheduled (ainda não começou), off-day (hoje não é dia dela) ou live. */
export function promotionStatus(promotion, now = Date.now()) {
  if (!promotion.active) return 'paused';
  if (promotion.endsAt != null && promotion.endsAt <= now) return 'ended';
  if (promotion.startsAt != null && promotion.startsAt > now) return 'scheduled';
  if (promotion.weekdays.length && !promotion.weekdays.includes(weekdayOf(brasiliaToday(now).date))) return 'off-day';
  return 'live';
}

/** Preço unitário com o desconto de uma promoção (nunca negativo). */
export function promotionUnitPrice(promotion, priceCents) {
  const discount = promotion.discountType === 'percent'
    ? Math.round((priceCents * promotion.discountValue) / 100)
    : promotion.discountValue;
  return Math.max(0, priceCents - Math.min(priceCents, discount));
}

/**
 * A melhor promoção no ar para um produto numa loja: a que deixa o preço mais baixo.
 * Devolve `{ promotion, priceCents }` ou null.
 */
export function bestPromotion(promotions, { productId, unitId, priceCents, now = Date.now() }) {
  let best = null;
  for (const promotion of promotions) {
    if (promotion.discountType === 'free_shipping') continue;
    if (promotion.unitId && promotion.unitId !== unitId) continue;
    if (promotion.productIds.length && !promotion.productIds.includes(productId)) continue;
    if (promotionStatus(promotion, now) !== 'live') continue;
    const price = promotionUnitPrice(promotion, priceCents);
    if (price < priceCents && (!best || price < best.priceCents)) best = { promotion, priceCents: price };
  }
  return best;
}

/**
 * Frete grátis no ar para a loja, com o subtotal dos produtos (já com as promoções; o pedido inteiro)
 * que chega ao mínimo. Com produtos escolhidos, basta um deles no pedido (`productIds`).
 * Entre as que valem, a de menor mínimo. Devolve a promoção ou null.
 */
export function freeShippingPromotion(promotions, { unitId, subtotalCents, productIds = [], now = Date.now() }) {
  let best = null;
  for (const promotion of promotions) {
    if (promotion.discountType !== 'free_shipping') continue;
    if (promotion.unitId && promotion.unitId !== unitId) continue;
    if (promotion.productIds.length && !promotion.productIds.some((id) => productIds.includes(id))) continue;
    if (promotionStatus(promotion, now) !== 'live') continue;
    if (subtotalCents < promotion.minSubtotalCents) continue;
    if (!best || promotion.minSubtotalCents < best.minSubtotalCents) best = promotion;
  }
  return best;
}

/** Promoções que ainda podem valer (ativas e não encerradas), para o cardápio e os pedidos. */
export async function loadCurrentPromotions(env, now = Date.now()) {
  const result = await env.DB.prepare(
    'SELECT * FROM promotions WHERE active = 1 AND (ends_at IS NULL OR ends_at > ?) ORDER BY created_at',
  ).bind(now).all();
  return (result.results || []).map(promotionFromRow);
}

/** O que o cardápio recebe (o cálculo de "hoje vale?" é refeito lá, a cada minuto). */
export function publicPromotion(promotion) {
  const { active, ...rest } = promotion;
  return rest;
}

function promotionForAdmin(row, now = Date.now()) {
  const promotion = promotionFromRow(row);
  return { ...promotion, createdAt: row.created_at, status: promotionStatus(promotion, now) };
}

const optionalEpoch = (value) => value === null || value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= MAX_EPOCH);

/** Valida o corpo de criação/edição. Devolve `{ error }` ou os campos prontos para gravar. */
async function readPromotionBody(env, body, { creating, now = Date.now() }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Dados do desconto inválidos.' };
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > MAX_NAME) return { error: `Dê um nome ao desconto (de 2 a ${MAX_NAME} caracteres).` };
  if (!PROMOTION_TYPES.includes(body.discountType)) return { error: 'Escolha desconto em porcentagem, em reais ou frete grátis.' };
  const freeShipping = body.discountType === 'free_shipping';
  const value = freeShipping ? 0 : body.discountValue;
  const minSubtotal = freeShipping ? (body.minSubtotalCents ?? 0) : 0;
  if (!(Number.isSafeInteger(minSubtotal) && minSubtotal >= 0 && minSubtotal <= MAX_MIN_SUBTOTAL_CENTS)) {
    return { error: 'O pedido mínimo do frete grátis é inválido (use 0 para qualquer pedido).' };
  }
  if (body.discountType === 'percent' && !(Number.isSafeInteger(value) && value >= 1 && value <= 100)) {
    return { error: 'A porcentagem deve ser um número inteiro de 1 a 100.' };
  }
  if (body.discountType === 'fixed' && !(Number.isSafeInteger(value) && value >= 1 && value <= MAX_FIXED_DISCOUNT_CENTS)) {
    return { error: 'O desconto em reais deve ser maior que zero.' };
  }

  // Frete grátis com produtos: vale quando o pedido tem pelo menos um deles (sem lista = qualquer pedido).
  const rawProducts = body.productIds ?? [];
  if (!Array.isArray(rawProducts) || rawProducts.length > MAX_PROMOTION_PRODUCTS
    || rawProducts.some((id) => typeof id !== 'string' || !id || id.length > 100)) {
    return { error: 'A lista de produtos é inválida.' };
  }
  const productIds = [...new Set(rawProducts)];
  if (productIds.length) {
    const found = await env.DB.prepare(
      'SELECT id FROM products WHERE id IN (SELECT value FROM json_each(?))',
    ).bind(JSON.stringify(productIds)).all();
    if ((found.results || []).length !== productIds.length) return { error: 'Um ou mais produtos escolhidos não existem mais.' };
  }

  const unitId = body.unitId || null;
  if (unitId !== null) {
    if (typeof unitId !== 'string' || unitId.length > 100) return { error: 'Loja inválida.' };
    const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
    if (!unit) return { error: 'A loja escolhida não existe mais.' };
  }

  if (!optionalEpoch(body.startsAt) || !optionalEpoch(body.endsAt)) return { error: 'As datas do desconto são inválidas.' };
  const startsAt = body.startsAt ?? null;
  const endsAt = body.endsAt ?? null;
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) return { error: 'O fim precisa ser depois do começo.' };
  if (creating && endsAt !== null && endsAt <= now) return { error: 'O fim do desconto precisa ser uma data futura.' };

  const rawDays = body.weekdays ?? [];
  if (!Array.isArray(rawDays) || rawDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    return { error: 'Os dias da semana são inválidos.' };
  }
  const days = [...new Set(rawDays)].sort();
  if (body.active !== undefined && typeof body.active !== 'boolean') return { error: 'Situação do desconto inválida.' };
  return {
    name,
    discountType: body.discountType,
    discountValue: value,
    minSubtotalCents: minSubtotal,
    productIds: JSON.stringify(productIds),
    unitId,
    startsAt,
    endsAt,
    // Os 7 dias marcados = todos os dias.
    weekdays: JSON.stringify(days.length === 7 ? [] : days),
    active: body.active === false ? 0 : 1,
  };
}

/** Rotas administrativas dos descontos. Retorna null quando a rota não é deste módulo. */
export async function handlePromotionsAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/promotions' && request.method === 'GET') {
    const result = await env.DB.prepare('SELECT * FROM promotions ORDER BY created_at DESC').all();
    const now = Date.now();
    return responseJson({ promotions: (result.results || []).map((row) => promotionForAdmin(row, now)) }, 200, origin);
  }

  if (url.pathname === '/api/admin/promotions' && request.method === 'POST') {
    const now = Date.now();
    const fields = await readPromotionBody(env, await readJson(request), { creating: true, now });
    if (fields.error) return responseJson({ error: fields.error }, 400, origin);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO promotions (
         id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays, active, created_at, updated_at,
         min_subtotal_cents
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, fields.name, fields.discountType, fields.discountValue, fields.productIds, fields.unitId,
      fields.startsAt, fields.endsAt, fields.weekdays, fields.active, now, now, fields.minSubtotalCents,
    ).run();
    await invalidateMenuCache(url.origin);
    const row = await env.DB.prepare('SELECT * FROM promotions WHERE id = ?').bind(id).first();
    return responseJson({ promotion: promotionForAdmin(row, now) }, 201, origin);
  }

  const match = url.pathname.match(/^\/api\/admin\/promotions\/([a-f0-9-]{36})$/i);
  if (match && request.method === 'PUT') {
    const now = Date.now();
    const fields = await readPromotionBody(env, await readJson(request), { creating: false, now });
    if (fields.error) return responseJson({ error: fields.error }, 400, origin);
    const result = await env.DB.prepare(
      `UPDATE promotions SET name = ?, discount_type = ?, discount_value = ?, product_ids = ?, unit_id = ?,
         starts_at = ?, ends_at = ?, weekdays = ?, active = ?, updated_at = ?, min_subtotal_cents = ?
       WHERE id = ?`,
    ).bind(
      fields.name, fields.discountType, fields.discountValue, fields.productIds, fields.unitId,
      fields.startsAt, fields.endsAt, fields.weekdays, fields.active, now, fields.minSubtotalCents, match[1],
    ).run();
    if (!result.meta?.changes) return responseJson({ error: 'Desconto não encontrado.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    const row = await env.DB.prepare('SELECT * FROM promotions WHERE id = ?').bind(match[1]).first();
    return responseJson({ promotion: promotionForAdmin(row, now) }, 200, origin);
  }

  if (match && request.method === 'DELETE') {
    // Pedidos já feitos mantêm o preço travado no item.
    const result = await env.DB.prepare('DELETE FROM promotions WHERE id = ?').bind(match[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Desconto não encontrado.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  return null;
}
