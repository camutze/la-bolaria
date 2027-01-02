// Pedidos públicos, decisões administrativas e PDF com link assinado.
import { recordManualClosing } from './register-closing-state.mjs';
import { productExpired } from './product-expiry.mjs';
import { clientIp, isLocalDevelopment, MISSING_CLIENT_IP_ERROR, sessionSecret, signature } from './auth.mjs';
import { groupVariants, invalidateMenuCache } from './catalog.mjs';
import {
  addCorsHeaders,
  base64UrlDecode,
  base64UrlEncode,
  NO_STORE,
  readJson,
  readLimitedBody,
  responseJson,
} from './http.mjs';
import {
  checkCoupon,
  COUPON_RESERVATION_SQL,
  minimumMessage,
  normalizeCouponCode,
  publicCoupon,
} from './coupons.mjs';
import { syncOrderCalendar } from './google.mjs';
import { createOrderReceiptPdf, formatOrderNumber } from './order-receipt.mjs';
import {
  canCustomerCancel,
  canCustomerConfirmReceived,
  completeStaleProgress,
  createPublicCode,
  customerHurryState,
  DELIVERY_AUTO_COMPLETE_MS,
  PROGRESS_STEPS,
  progressError,
  publicOrderView,
  receiptSignature,
  shortReceiptExpiresAt,
  shortReceiptPath,
  validPublicCode,
  validReceiptSignature,
} from './order-tracking.mjs';
import { bestPromotion, freeShippingPromotion, loadCurrentPromotions } from './promotions.mjs';
import { countSaleStatements, loadSalesReset, uncountSaleStatements } from './sales.mjs';
import { MAX_DELIVERY_FEE_CENTS } from './units.mjs';
import {
  loadUnitStock, returnStockStatements, stockShortage, stockShortageMessage, takeStockStatements, touchesStock, trackedKeys,
} from './stock.mjs';
import {
  addDays,
  availableDays,
  brasiliaToday,
  isOpenDay,
  isWithinBusinessHours,
  normalizeScheduleConfig,
  requiredLeadHours,
  scheduledLabel,
  validateScheduleChoice,
} from './schedule.mjs';

const ORDER_REQUEST_WINDOW_SECONDS = 15 * 60;

const ORDER_REQUEST_LIMIT = 30;
// Conferir cupons tem limite próprio (mesma janela), para ninguém adivinhar códigos à força.
const COUPON_CHECK_LIMIT = 20;

const MAX_ORDER_BODY_BYTES = 16 * 1024;

export const MAX_ORDER_ITEMS = 50;

export const MAX_ORDER_ITEM_NAME = 170;
/** Motivo da recusa (opcional): o cliente o vê na página do pedido. */
export const MAX_REJECTION_REASON = 200;

/** Motivo da recusa em uma linha, sem caracteres de controle; vazio vira null. */
export function normalizeRejectionReason(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const reason = value.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (reason.length > MAX_REJECTION_REASON) return undefined;
  return reason || null;
}

const ORDER_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function createOrderReceiptToken(orderId, secret, issuedAt = Date.now()) {
  const expiresAt = issuedAt + ORDER_RECEIPT_TTL_MS;
  const payload = base64UrlEncode(JSON.stringify({ scope: 'order-receipt', orderId, issuedAt, expiresAt }));
  return { token: `${payload}.${base64UrlEncode(await signature(payload, secret))}`, expiresAt };
}

/** Retorna 'valid', 'expired' ou 'invalid'. A assinatura é conferida com verify (tempo constante). */
async function verifyOrderReceiptToken(token, orderId, secret, now = Date.now()) {
  if (!secret || typeof token !== 'string' || token.length > 2048) return 'invalid';
  const [payload, encodedSignature, extra] = token.split('.');
  if (!payload || !encodedSignature || extra) return 'invalid';
  let claims;
  let signed;
  try {
    claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    signed = await crypto.subtle.verify('HMAC', key, base64UrlDecode(encodedSignature), new TextEncoder().encode(payload));
  } catch {
    return 'invalid';
  }
  if (!signed || claims.scope !== 'order-receipt' || claims.orderId !== orderId
    || !Number.isSafeInteger(claims.issuedAt) || claims.issuedAt > now + 60_000
    || !Number.isSafeInteger(claims.expiresAt) || claims.expiresAt <= claims.issuedAt
    || claims.expiresAt > claims.issuedAt + ORDER_RECEIPT_TTL_MS) {
    return 'invalid';
  }
  return claims.expiresAt <= now ? 'expired' : 'valid';
}

async function checkOrderRateLimit(request, env, url, {
  scope = '',
  limit = ORDER_REQUEST_LIMIT,
  message = 'Muitas tentativas de pedido. Aguarde 15 minutos e tente novamente.',
  record = true,
} = {}) {
  const secret = sessionSecret(env, url);
  if (!secret || (!isLocalDevelopment(url) && secret.length < 32)) {
    return { error: 'O cadastro de pedidos ainda não está configurado.', status: 503 };
  }
  const ip = clientIp(request, url);
  if (!ip) return { error: MISSING_CLIENT_IP_ERROR, status: 400 };
  // O escopo separa as contagens (pedidos e cupons) na mesma tabela.
  const ipHash = base64UrlEncode(await signature(`${scope}${ip}`, secret));
  const now = Math.floor(Date.now() / 1000);
  if (record) {
    // Atômico (como reserveAttempt em profiles.mjs): limpa antigos e só grava se abaixo do limite (I30).
    const [, inserted] = await env.DB.batch([
      env.DB.prepare('DELETE FROM order_rate_limits WHERE attempted_at < ?').bind(now - 86400),
      env.DB.prepare(
        `INSERT INTO order_rate_limits (ip_hash, attempted_at)
         SELECT ?, ? WHERE (SELECT COUNT(*) FROM order_rate_limits WHERE ip_hash = ? AND attempted_at > ?) < ?`,
      ).bind(ipHash, now, ipHash, now - ORDER_REQUEST_WINDOW_SECONDS, limit),
    ]);
    if (!inserted.meta?.changes) return { error: message, status: 429 };
    return { ipHash };
  }
  // Consultas sem gravação (ex.: poll de /api/orders/by-code/:code) só leem a janela atual,
  // poupando escritas no D1; a limpeza de registros antigos ocorre nas operações com record: true (I32).
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM order_rate_limits WHERE ip_hash = ? AND attempted_at > ?',
  ).bind(ipHash, now - ORDER_REQUEST_WINDOW_SECONDS).first();
  if (recent?.count >= limit) return { error: message, status: 429 };
  return { ipHash };
}

async function recordRateLimitAttempt(env, ipHash) {
  await env.DB.prepare('INSERT INTO order_rate_limits (ip_hash, attempted_at) VALUES (?, ?)')
    .bind(ipHash, Math.floor(Date.now() / 1000))
    .run();
}

async function readOrderBody(request) {
  const result = await readLimitedBody(request, MAX_ORDER_BODY_BYTES);
  if (result.error) return { error: result.error, status: 413 };
  try {
    return { body: JSON.parse(new TextDecoder().decode(result.bytes)) };
  } catch {
    return { error: 'O pedido contém JSON inválido.', status: 400 };
  }
}

function validateOrderItems(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_ORDER_ITEMS) {
    return 'Adicione ao menos um produto ao pedido.';
  }
  const seen = new Set();
  for (const item of value) {
    const key = `${item?.productId}:${item?.variantId ?? ''}`;
    if (!item || typeof item.productId !== 'string' || !item.productId.trim()
      || item.productId.length > 100
      || (item.variantId !== undefined && (typeof item.variantId !== 'string' || !item.variantId || item.variantId.length > 100))
      || !Number.isSafeInteger(item.quantity)
      || item.quantity < 1 || item.quantity > 99 || seen.has(key)) {
      return 'Os produtos ou quantidades do pedido são inválidos.';
    }
    seen.add(key);
  }
  return null;
}

function normalizeCustomerPhone(value) {
  if (typeof value !== 'string' || value.length > 24) return '';
  const digits = value.replace(/\D/g, '');
  const normalized = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return /^[1-9]\d{9,14}$/.test(normalized) ? normalized : '';
}

/**
 * Recalcula os itens a partir do catálogo, com os descontos automáticos no ar para a loja agora
 * (o melhor por item). O cupom, se houver, incide depois, sobre este subtotal.
 */
async function getOrderProducts(env, items, { unitId, now = Date.now() } = {}) {
  const ids = [...new Set(items.map((item) => item.productId))];
  const placeholders = ids.map(() => '?').join(', ');
  const [result, variantResult, promotions, unitProductResult, needsCakeResult, comboItemsResult] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, price_cents, available, made_to_order, track_stock, lead_time_hours, all_units, expires_on FROM products WHERE id IN (${placeholders})`,
    ).bind(...ids).all(),
    env.DB.prepare(
      `SELECT id, product_id, name, price_cents, available, made_to_order, track_stock FROM product_variants WHERE product_id IN (${placeholders})`,
    ).bind(...ids).all(),
    loadCurrentPromotions(env, now),
    unitId
      ? env.DB.prepare(`SELECT product_id FROM product_units WHERE unit_id = ? AND product_id IN (${placeholders})`)
        .bind(unitId, ...ids).all()
      : { results: [] },
    // Complementos (0035) e o que conta como bolo (0037), pela categoria de cada produto.
    env.DB.prepare(
      `SELECT p.id, c.requires_cake, c.counts_as_cake FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id IN (${placeholders})`,
    ).bind(...ids).all(),
    Promise.resolve().then(() => env.DB.prepare(
      `SELECT combo_product_id, item_product_id, item_variant_id, quantity FROM product_combo_items WHERE combo_product_id IN (${placeholders}) ORDER BY position`,
    ).bind(...ids).all()).catch(() => ({ results: [] })),
  ]);
  // Vencido (0038) conta como fora do cardápio, mesmo antes do Cron apagá-lo.
  const products = new Map((result.results || []).filter((product) => !productExpired(product, now)).map((product) => [product.id, product]));
  if (products.size !== ids.length) {
    return { error: 'Um ou mais produtos não estão mais disponíveis no cardápio.' };
  }
  // Cardápio por loja: produto restrito só pode ser pedido nas lojas dele.
  const inUnit = new Set((unitProductResult.results || []).map((row) => row.product_id));
  if (unitId) {
    const outside = [...products.values()].find((product) => product.all_units === 0 && !inUnit.has(product.id));
    if (outside) return { error: `O produto "${outside.name}" não está no cardápio desta loja.` };
  }
  // Cobertura (e outro complemento) só vai junto com um bolo: algum item de categoria sem "Só com bolo"
  // e com "Conta como bolo" (0037; pudim e broa podem ficar de fora).
  const cakeRows = needsCakeResult.results || [];
  const topping = cakeRows.find((row) => row.requires_cake === 1);
  if (topping && !cakeRows.some((row) => row.requires_cake !== 1 && row.counts_as_cake !== 0)) {
    return { error: `"${products.get(topping.id).name}" só pode ser pedido junto com um bolo. Escolha um bolo também.` };
  }
  const variantsByProduct = groupVariants(variantResult.results);
  const comboMap = new Map();
  for (const row of comboItemsResult.results || []) {
    if (!comboMap.has(row.combo_product_id)) comboMap.set(row.combo_product_id, []);
    comboMap.get(row.combo_product_id).push(row);
  }
  const compProducts = new Map();
  const compVariants = new Map();
  if (comboMap.size) {
    const compIds = [...new Set([...comboMap.values()].flat().map((row) => row.item_product_id))];
    const compPh = compIds.map(() => '?').join(', ');
    const [cpRes, cvRes] = await Promise.all([
      env.DB.prepare(`SELECT id, name, available, made_to_order, track_stock, expires_on FROM products WHERE id IN (${compPh})`).bind(...compIds).all(),
      env.DB.prepare(`SELECT id, product_id, name, available, made_to_order, track_stock FROM product_variants WHERE product_id IN (${compPh})`).bind(...compIds).all(),
    ]);
    for (const p of cpRes.results || []) if (!productExpired(p, now)) compProducts.set(p.id, p);
    for (const v of cvRes.results || []) compVariants.set(v.id, v);
  }
  const snapshots = [];
  // Produtos com algum item sob encomenda: o produto inteiro ou o tamanho escolhido ("Somente agendado").
  const madeToOrderIds = new Set();
  // Itens com estoque controlado (stock.mjs): sem linha na loja, valem 0.
  const tracked = new Set();
  let subtotalCents = 0;
  let promotionSavingsCents = 0;
  for (const item of items) {
    const product = products.get(item.productId);
    if (product.available !== 1) {
      return { error: `O produto "${product.name}" está indisponível para pedidos.` };
    }
    const variants = variantsByProduct.get(product.id) || [];
    let variant = null;
    if (variants.length) {
      variant = variants.find((candidate) => candidate.id === item.variantId);
      if (!variant) return { error: `Escolha um tamanho válido para "${product.name}".` };
      if (variant.available !== 1) {
        return { error: `O tamanho "${variant.name}" de "${product.name}" está indisponível.` };
      }
    } else if (item.variantId !== undefined) {
      return { error: `O produto "${product.name}" não tem opções de tamanho.` };
    }
    if (product.made_to_order === 1 || variant?.made_to_order === 1) madeToOrderIds.add(product.id);
    const comboRows = comboMap.get(product.id) || [];
    let comboComponents;
    if (comboRows.length) {
      comboComponents = [];
      for (const comp of comboRows) {
        const cp = compProducts.get(comp.item_product_id);
        if (!cp || cp.available !== 1) {
          return { error: `Um item do combo "${product.name}" está indisponível no momento.` };
        }
        const cv = comp.item_variant_id ? compVariants.get(comp.item_variant_id) : null;
        if (comp.item_variant_id && (!cv || cv.product_id !== cp.id || cv.available !== 1)) {
          return { error: `Um item do combo "${product.name}" está indisponível no momento.` };
        }
        if (cp.made_to_order === 1 || cv?.made_to_order === 1) madeToOrderIds.add(product.id);
        for (const key of trackedKeys(cp, cv ? [cv] : [])) tracked.add(key);
        comboComponents.push({
          productId: cp.id,
          ...(cv ? { variantId: cv.id } : {}),
          quantity: Number(comp.quantity) || 1,
          name: cv ? `${cp.name} · ${cv.name}` : cp.name,
        });
      }
    } else {
      for (const key of trackedKeys(product, variants)) tracked.add(key);
    }
    const listPriceCents = variant ? variant.price_cents : product.price_cents;
    if (!Number.isSafeInteger(listPriceCents) || listPriceCents < 0) {
      return { error: `O produto "${product.name}" está indisponível para pedidos.` };
    }
    const promo = bestPromotion(promotions, { productId: product.id, unitId, priceCents: listPriceCents, now });
    const unitPriceCents = promo ? promo.priceCents : listPriceCents;
    const lineTotalCents = unitPriceCents * item.quantity;
    if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(subtotalCents + lineTotalCents)) {
      return { error: 'O valor total do pedido excede o limite permitido.' };
    }
    subtotalCents += lineTotalCents;
    if (promo) promotionSavingsCents += (listPriceCents - unitPriceCents) * item.quantity;
    snapshots.push({
      productId: product.id,
      ...(variant ? { variantId: variant.id, variantName: variant.name } : {}),
      name: variant ? `${product.name} · ${variant.name}` : product.name,
      quantity: item.quantity,
      unitPriceCents,
      lineTotalCents,
      // Preço de tabela e nome do desconto: o pedido mostra "de R$ X por R$ Y".
      ...(promo ? { listPriceCents, promotion: promo.promotion.name } : {}),
      ...(comboComponents?.length ? { comboComponents } : {}),
    });
  }
  // Itens sob encomenda obrigam o agendamento; a antecedência deles (a do produto) soma-se à da loja.
  const madeToOrder = [...madeToOrderIds].map((id) => products.get(id));
  return {
    snapshots,
    subtotalCents,
    promotionSavingsCents,
    // Promoção de frete grátis que vale para este subtotal e estes produtos (só conta na entrega).
    freeShipping: freeShippingPromotion(promotions, {
      unitId, subtotalCents, productIds: snapshots.map((item) => item.productId), now,
    }),
    tracked,
    hasMadeToOrder: madeToOrder.length > 0,
    leadTimes: madeToOrder.map((product) => product.lead_time_hours ?? null),
  };
}

function createDirectionsUrl(originAddress, destinationAddress) {
  const directions = new URL('https://www.google.com/maps/dir/');
  directions.searchParams.set('api', '1');
  if (originAddress) directions.searchParams.set('origin', originAddress);
  directions.searchParams.set('destination', destinationAddress);
  directions.searchParams.set('travelmode', 'driving');
  return directions.toString();
}

/** Pedidos pendentes e aprovados por `${data}|${faixa}` de uma loja, entre duas datas. */
async function scheduledOrderCounts(env, unitId, fromDate, toDate) {
  const result = await env.DB.prepare(
    `SELECT scheduled_date, scheduled_slot, COUNT(*) AS n FROM orders
     WHERE unit_id = ? AND status IN ('pending', 'approved') AND scheduled_date BETWEEN ? AND ?
     GROUP BY scheduled_date, scheduled_slot`,
  ).bind(unitId, fromDate, toDate).all();
  const counts = new Map();
  for (const row of result.results || []) counts.set(`${row.scheduled_date}|${row.scheduled_slot}`, Number(row.n) || 0);
  return counts;
}

/**
 * Agenda pública da loja: dias e faixas com vagas. `?itens=id1,id2` aplica a antecedência dos
 * produtos sob encomenda da sacola. Sem cache: a vaga final é garantida no INSERT do pedido.
 */
export async function handleUnitAgenda(env, url, origin, unitId) {
  const unit = await env.DB.prepare('SELECT id, schedule_config FROM units WHERE id = ?').bind(unitId).first();
  if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin, NO_STORE);
  const config = normalizeScheduleConfig(unit.schedule_config);
  if (!config.enabled) return responseJson({ days: [] }, 200, origin, NO_STORE);

  // Itens: "produto" ou "produto|tamanho" (a chave da sacola; o tamanho pode ser "Só agendado").
  const keys = [...new Set((url.searchParams.get('itens') || '').split(',').map((id) => id.trim()).filter(Boolean))];
  if (keys.length > MAX_ORDER_ITEMS || keys.some((key) => !/^[a-z0-9-]{1,100}(\|[a-z0-9-]{1,100})?$/i.test(key))) {
    return responseJson({ error: 'Lista de produtos inválida.' }, 400, origin, NO_STORE);
  }
  let leadTimes = [];
  if (keys.length) {
    const itemIds = [...new Set(keys.map((key) => key.split('|')[0]))];
    const variantIds = keys.map((key) => key.split('|')[1]).filter(Boolean);
    const [products, variants] = await Promise.all([
      env.DB.prepare(
        `SELECT id, made_to_order, lead_time_hours FROM products WHERE id IN (${itemIds.map(() => '?').join(', ')})`,
      ).bind(...itemIds).all(),
      variantIds.length
        ? env.DB.prepare(
          `SELECT product_id FROM product_variants WHERE made_to_order = 1 AND id IN (${variantIds.map(() => '?').join(', ')})`,
        ).bind(...variantIds).all()
        : { results: [] },
    ]);
    const scheduledSizes = new Set((variants.results || []).map((row) => row.product_id));
    leadTimes = (products.results || [])
      .filter((product) => product.made_to_order === 1 || scheduledSizes.has(product.id))
      .map((product) => product.lead_time_hours ?? null);
  }

  const now = Date.now();
  const today = brasiliaToday(now).date;
  const counts = await scheduledOrderCounts(env, unit.id, today, addDays(today, config.maxDaysAhead));
  const days = availableDays(config, { now, leadHours: requiredLeadHours(config, leadTimes), counts });
  return responseJson({ days }, 200, origin, NO_STORE);
}

/**
 * "Aplicar cupom" na sacola: confere o código para a loja e os itens (subtotal recalculado aqui).
 * Abaixo do pedido mínimo devolve 200 com `missingCents`, para o cardápio dizer quanto falta.
 */
export async function handleCouponValidate(request, env, origin, url) {
  const throttle = await checkOrderRateLimit(request, env, url, {
    scope: 'coupon:',
    limit: COUPON_CHECK_LIMIT,
    message: 'Muitas tentativas de cupom. Aguarde 15 minutos e tente novamente.',
  });
  if (throttle.error) return responseJson({ error: throttle.error }, throttle.status, origin, NO_STORE);
  const parsed = await readOrderBody(request);
  if (parsed.error) return responseJson({ error: parsed.error }, parsed.status, origin, NO_STORE);
  const body = parsed.body;
  if (!body || typeof body !== 'object' || typeof body.unitId !== 'string' || !body.unitId || body.unitId.length > 100
    || typeof body.code !== 'string' || body.code.length > 40) {
    return responseJson({ error: 'Informe o cupom e a loja.' }, 400, origin, NO_STORE);
  }
  const itemError = validateOrderItems(body.items);
  if (itemError) return responseJson({ error: itemError }, 400, origin, NO_STORE);
  const catalog = await getOrderProducts(env, body.items, { unitId: body.unitId });
  if (catalog.error) return responseJson({ error: catalog.error }, 409, origin, NO_STORE);
  const check = await checkCoupon(env, { code: body.code, unitId: body.unitId, subtotalCents: catalog.subtotalCents });
  if (check.error) return responseJson({ error: check.error }, check.status, origin, NO_STORE);
  return responseJson({
    coupon: publicCoupon(check.coupon),
    subtotalCents: catalog.subtotalCents,
    promotionSavingsCents: catalog.promotionSavingsCents,
    discountCents: check.discountCents,
    missingCents: check.missingCents,
    ...(check.missingCents ? { message: minimumMessage(check.missingCents, check.coupon) } : {}),
  }, 200, origin, NO_STORE);
}

export async function handleCreateOrder(request, env, origin, url) {
  const throttle = await checkOrderRateLimit(request, env, url);
  if (throttle.error) return responseJson({ error: throttle.error }, throttle.status, origin);
  const parsed = await readOrderBody(request);
  if (parsed.error) return responseJson({ error: parsed.error }, parsed.status, origin);
  const prepared = await prepareOrder(env, parsed.body);
  if (prepared.error) return responseJson({ error: prepared.error, ...prepared.extra }, prepared.status, origin);
  const created = await insertOrder(env, prepared);
  if (created.error) return responseJson({ error: created.error, ...created.extra }, created.status, origin);
  return responseJson(created.order, 201, origin);
}

/** Erro de validação do pedido: { error, status, extra }. */
function orderError(error, status = 400, extra = {}) {
  return { error, status, extra };
}

/**
 * Valida o pedido (cliente pelo cardápio ou loja pelo painel) com as mesmas regras: preço do catálogo,
 * promoções, cupom, produtos da loja, dias de funcionamento, antecedência e agenda. Pelo painel, a
 * entrega leva o frete informado pela loja (body.deliveryFeeCents), que pode ser 0.
 * Devolve { order, schedule, coupon } ou um orderError.
 */
async function prepareOrder(env, body, { panel = false } = {}) {
  const rawCustomerPhone = body?.customerPhone ?? '';
  const customerPhone = typeof rawCustomerPhone === 'string' && rawCustomerPhone.trim()
    ? normalizeCustomerPhone(rawCustomerPhone)
    : '';
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || typeof body.unitId !== 'string' || !body.unitId || body.unitId.length > 100
    || typeof body.customerName !== 'string' || !body.customerName.trim() || body.customerName.trim().length > 100
    || (body.customerPhone !== undefined && typeof body.customerPhone !== 'string')
    || (typeof body.customerPhone === 'string' && body.customerPhone.length > 24)
    || (rawCustomerPhone.trim() && !customerPhone)
    || !['pickup', 'delivery'].includes(body.fulfillment)
    || (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 1000))
    || (body.couponCode !== undefined && body.couponCode !== '' && !normalizeCouponCode(body.couponCode))) {
    return orderError('Confira o nome, o WhatsApp e a modalidade do pedido.', 400);
  }
  // O WhatsApp é obrigatório em todo pedido (desde 15/12/2026): a loja avisa o cliente por ele.
  if (!customerPhone) {
    return orderError('Informe o seu WhatsApp com DDD para registrar o pedido.', 400);
  }
  const itemError = validateOrderItems(body.items);
  if (itemError) return orderError(itemError, 400);
  const unit = await env.DB.prepare(
    'SELECT id, name, whatsapp, delivery_origin_address, delivery_fee_cents, schedule_config FROM units WHERE id = ?',
  ).bind(body.unitId).first();
  if (!unit) return orderError('Loja não encontrada.', 404);
  // Desde o I23 o pedido chega pelo painel (não pelo WhatsApp da loja): loja sem WhatsApp também recebe.

  const catalog = await getOrderProducts(env, body.items, { unitId: unit.id });
  if (catalog.error) return orderError(catalog.error, 409);
  if (catalog.hasMadeToOrder && body.agendamento == null) {
    return orderError('Este pedido tem item sob encomenda: escolha uma data.', 400);
  }
  // Cupom: conferido aqui; o uso é reservado no INSERT (ver COUPON_RESERVATION_SQL).
  let coupon = null;
  if (body.couponCode) {
    const check = await checkCoupon(env, { code: body.couponCode, unitId: unit.id, subtotalCents: catalog.subtotalCents });
    if (check.error) return orderError(check.error, check.status, { coupon: 'invalid' });
    if (check.missingCents) {
      return orderError(minimumMessage(check.missingCents, check.coupon), 409, { coupon: 'invalid' });
    }
    coupon = { code: check.coupon.code, discountCents: check.discountCents };
  }
  const scheduleConfig = normalizeScheduleConfig(unit.schedule_config);
  // Pedido agendado (encomenda): data e faixa validadas aqui; a vaga é garantida no INSERT.
  let schedule = null;
  if (body.agendamento != null) {
    const choice = body.agendamento;
    if (typeof choice !== 'object' || Array.isArray(choice)
      || typeof choice.data !== 'string' || typeof choice.faixa !== 'string') {
      return orderError('Escolha a data e a faixa de horário do agendamento.', 400);
    }
    const checked = validateScheduleChoice(scheduleConfig, {
      date: choice.data,
      slotId: choice.faixa,
      leadHours: requiredLeadHours(scheduleConfig, catalog.leadTimes),
    });
    if (checked.error) return orderError(checked.error, checked.status);
    schedule = {
      date: choice.data,
      slot: checked.slot,
      label: scheduledLabel(scheduleConfig, choice.data, choice.faixa),
    };
  } else if (!isOpenDay(scheduleConfig, brasiliaToday().date)) {
    const error = scheduleConfig.manualClosed
      ? 'Esta loja está fechada no momento. Aguarde a reabertura para fazer seu pedido.'
      : scheduleConfig.enabled
      ? 'A loja está fechada hoje. Escolha um agendamento em um dia aberto.'
      : 'A loja está fechada hoje e não está aceitando agendamentos no momento.';
    return orderError(error, 409);
  } else if (!isWithinBusinessHours(scheduleConfig)) {
    const error = scheduleConfig.enabled
      ? `Estamos fora do horário de atendimento (${scheduleConfig.openTime} às ${scheduleConfig.closeTime}). Escolha um agendamento.`
      : `Estamos fora do horário de atendimento (${scheduleConfig.openTime} às ${scheduleConfig.closeTime}).`;
    return orderError(error, 409);
  }
  // Estoque (stock.mjs): nenhum pedido, imediato ou agendado, passa do que há na loja.
  if (catalog.tracked.size) {
    const shortage = stockShortage(await loadUnitStock(env, unit.id), catalog.snapshots, catalog.tracked);
    if (shortage) {
      // O cardápio atualiza a quantidade daquele item com stockKey e available.
      return orderError(stockShortageMessage(shortage), 409, {
        stock: 'short', stockKey: shortage.key, available: shortage.available,
      });
    }
  }
  let deliveryAddress = '';
  let routeUrl = '';
  if (body.fulfillment === 'delivery') {
    if (typeof body.address !== 'string' || !body.address.trim() || body.address.trim().length > 300
      || (body.addressDetails !== undefined
        && (typeof body.addressDetails !== 'string' || body.addressDetails.length > 200))) {
      return orderError('Informe o endereço de entrega e o complemento, se necessário.', 400);
    }
    deliveryAddress = [body.address.trim(), body.addressDetails?.trim()].filter(Boolean).join(', ');
    if (deliveryAddress.length > 500) {
      return orderError('O endereço completo deve ter até 500 caracteres.', 400);
    }
    // Sem origem cadastrada, o Maps traça a rota a partir da localização de quem abrir o link.
    const originAddress = typeof unit.delivery_origin_address === 'string' ? unit.delivery_origin_address.trim() : '';
    routeUrl = createDirectionsUrl(originAddress, deliveryAddress);
    if (routeUrl.length > 2048) {
      return orderError('O endereço é longo demais para gerar o link da rota.', 400);
    }
  }

  let deliveryFeeCents = body.fulfillment === 'delivery' ? unit.delivery_fee_cents ?? null : null;
  const freeShipping = body.fulfillment === 'delivery' ? catalog.freeShipping : null;
  if (freeShipping) {
    // Promoção de frete grátis no ar: vale também pelo painel, sem pedir o frete.
    deliveryFeeCents = 0;
  } else if (panel && body.fulfillment === 'delivery') {
    // Pelo painel, a loja informa o frete (já vem preenchido com o frete fixo); 0 = grátis.
    if (!Number.isSafeInteger(body.deliveryFeeCents) || body.deliveryFeeCents < 0
      || body.deliveryFeeCents > MAX_DELIVERY_FEE_CENTS) {
      return orderError('Informe o frete em centavos; use 0 para frete grátis.');
    }
    deliveryFeeCents = body.deliveryFeeCents;
  } else if (panel && body.deliveryFeeCents !== undefined && body.deliveryFeeCents !== null) {
    return orderError('Pedidos para retirada não aceitam valor de frete.');
  }

  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const order = {
    id,
    unitId: unit.id,
    customerName: body.customerName.trim(),
    customerPhone,
    items: catalog.snapshots,
    notes: body.notes?.trim() || '',
    fulfillment: body.fulfillment,
    deliveryAddress,
    routeUrl,
    // Cardápio: frete fixo da loja (nunca o valor do navegador); null = a combinar. Painel: o da loja.
    deliveryFeeCents,
    subtotalCents: catalog.subtotalCents,
    promotionSavingsCents: catalog.promotionSavingsCents,
    ...(freeShipping ? { freeShippingPromotion: freeShipping.name } : {}),
    couponCode: coupon?.code ?? null,
    discountCents: coupon?.discountCents ?? 0,
    status: 'pending',
    paymentStatus: 'pending',
    createdAt,
    number: formatOrderNumber(createdAt),
    unitName: unit.name,
    whatsapp: unit.whatsapp,
    scheduledDate: schedule?.date ?? null,
    scheduledSlot: schedule?.slot.id ?? null,
    scheduledLabel: schedule?.label ?? '',
    // Links curtos /p/ (acompanhar) e /a/ (aprovar). Com 62^10 combinações, uma colisão no UNIQUE
    // é tão improvável que não há nova tentativa.
    publicCode: createPublicCode(),
    source: panel ? 'painel' : 'site',
  };
  return { order, schedule, coupon };
}

/**
 * Grava o pedido preparado. Pendente (cardápio) ou já aprovado (painel: lançar é a decisão humana);
 * aprovado, a mesma transação conta o uso do cupom e soma os mais vendidos, como a aprovação.
 * Devolve { order } ou um orderError.
 */
async function insertOrder(env, { order, schedule, coupon }, { approved = false } = {}) {
  const status = approved ? 'approved' : 'pending';
  order.status = status;
  if (approved) order.statusUpdatedAt = order.createdAt;
  const columns = `INSERT INTO orders (
      id, unit_id, customer_name, customer_phone, items, notes, fulfillment,
      delivery_address, subtotal_cents, status, payment_status, created_at, status_updated_at,
      scheduled_date, scheduled_slot, coupon_code, discount_cents, public_code, delivery_fee_cents, source
    )`;
  const values = [
    order.id,
    order.unitId,
    order.customerName,
    order.customerPhone,
    JSON.stringify(order.items),
    order.notes,
    order.fulfillment,
    order.deliveryAddress,
    order.subtotalCents,
    order.createdAt,
    order.createdAt,
    order.scheduledDate,
    order.scheduledSlot,
    order.couponCode,
    order.discountCents,
    order.publicCode,
    order.deliveryFeeCents,
    order.source,
  ];
  const placeholders = `?, ?, ?, ?, ?, ?, ?, ?, ?, '${status}', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?`;
  // Contar e gravar na mesma instrução: dois pedidos simultâneos não estouram a faixa nem o cupom.
  const conditions = [];
  const conditionValues = [];
  if (schedule) {
    conditions.push(`(SELECT COUNT(*) FROM orders
              WHERE unit_id = ? AND scheduled_date = ? AND scheduled_slot = ?
                AND status IN ('pending', 'approved')) < ?`);
    conditionValues.push(order.unitId, order.scheduledDate, order.scheduledSlot, schedule.slot.capacity);
  }
  if (coupon) {
    conditions.push(COUPON_RESERVATION_SQL);
    conditionValues.push(coupon.code, order.unitId, order.createdAt);
  }
  const insert = conditions.length
    ? env.DB.prepare(
      `${columns}
       SELECT ${placeholders}
       WHERE ${conditions.join('\n         AND ')}`,
    ).bind(...values, ...conditionValues)
    : env.DB.prepare(`${columns} VALUES (${placeholders})`).bind(...values);
  let inserted;
  if (approved) {
    // Como na aprovação: o cupom e os mais vendidos só contam se o pedido entrou mesmo.
    const approvedOrder = {
      id: order.id, unit_id: order.unitId, items: JSON.stringify(order.items), scheduled_date: order.scheduledDate,
    };
    [inserted] = await env.DB.batch([
      insert,
      env.DB.prepare(
        `UPDATE coupons SET used_count = used_count + 1
         WHERE code = (SELECT coupon_code FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)`,
      ).bind(order.id, order.createdAt),
      ...countSaleStatements(env, approvedOrder, order.createdAt),
      ...takeStockStatements(env, approvedOrder, order.createdAt),
    ]);
  } else {
    inserted = await insert.run();
  }
  if (conditions.length && !inserted.meta?.changes) {
    // Qual condição falhou? O cupom é conferido de novo; se ainda vale, foi a faixa.
    if (coupon) {
      const recheck = await checkCoupon(env, { code: coupon.code, unitId: order.unitId, subtotalCents: order.subtotalCents });
      if (recheck.error || recheck.missingCents) {
        return orderError(recheck.error || 'Este cupom acabou de esgotar.', 409, { coupon: 'invalid' });
      }
      if (!schedule) return orderError('Este cupom acabou de esgotar.', 409, { coupon: 'invalid' });
    }
    return orderError('Essa faixa acabou de esgotar. Escolha outro horário.', 409);
  }
  return { order };
}

export async function handleOrderReceipt(env, url, origin, orderId) {
  const tokenResult = await verifyOrderReceiptToken(url.searchParams.get('token'), orderId, sessionSecret(env, url));
  if (tokenResult === 'expired') return responseJson({ error: 'Este link do PDF expirou.' }, 410, origin, NO_STORE);
  if (tokenResult !== 'valid') return responseJson({ error: 'O link do PDF é inválido.' }, 404, origin, NO_STORE);

  const order = await env.DB.prepare(
    `SELECT orders.*, units.name AS unit_name, units.schedule_config AS unit_schedule_config
     FROM orders JOIN units ON units.id = orders.unit_id
     WHERE orders.id = ?`,
  ).bind(orderId).first();
  return receiptPdfResponse(order, origin);
}

/** PDF curto: /r/<código>.<assinatura>. Vale até 7 dias depois da aprovação ou da data agendada. */
export async function handleShortReceipt(env, url, origin, publicCode, signatureText) {
  const order = await env.DB.prepare(
    `SELECT orders.*, units.name AS unit_name, units.schedule_config AS unit_schedule_config
     FROM orders JOIN units ON units.id = orders.unit_id
     WHERE orders.public_code = ?`,
  ).bind(publicCode).first();
  if (!order || !await validReceiptSignature(order.id, sessionSecret(env, url), signatureText)) {
    return responseJson({ error: 'O link do PDF é inválido.' }, 404, origin, NO_STORE);
  }
  if (order.status === 'approved' && shortReceiptExpiresAt(order) <= Date.now()) {
    return responseJson({ error: 'Este link do PDF expirou.' }, 410, origin, NO_STORE);
  }
  return receiptPdfResponse(order, origin);
}

function receiptPdfResponse(order, origin) {
  if (!order || order.status !== 'approved') {
    return responseJson({ error: 'O PDF não está mais disponível para este pedido.' }, 410, origin, NO_STORE);
  }
  let items;
  try {
    items = JSON.parse(order.items);
  } catch (error) {
    console.error('Invalid order items JSON while generating receipt', order.id, error);
    throw new Error('Não foi possível ler os itens do pedido aprovado.');
  }
  if (!Array.isArray(items)) throw new Error('Os itens do pedido aprovado estão inválidos.');

  const headers = new Headers({
    ...NO_STORE,
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="pedido-${formatOrderNumber(order.created_at)}.pdf"`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  addCorsHeaders(headers, origin);
  const scheduled_label = order.scheduled_date
    ? scheduledLabel(normalizeScheduleConfig(order.unit_schedule_config), order.scheduled_date, order.scheduled_slot)
    : '';
  return new Response(createOrderReceiptPdf({ ...order, items, scheduled_label }), { status: 200, headers });
}

const TRACKING_MISS_LIMIT = 30;

/**
 * GET /api/orders/by-code/<código>: o que a página /p/<código> mostra (ver publicOrderView).
 * Só os códigos errados contam no limite de tentativas; uma consulta certa não grava nada.
 */
export async function handleOrderTracking(request, env, url, origin, publicCode) {
  const throttle = await checkOrderRateLimit(request, env, url, {
    scope: 'track:',
    limit: TRACKING_MISS_LIMIT,
    message: 'Muitas consultas com códigos errados. Aguarde 15 minutos e tente novamente.',
    record: false,
  });
  if (throttle.error) return responseJson({ error: throttle.error }, throttle.status, origin, NO_STORE);
  const order = validPublicCode(publicCode)
    ? await (async () => {
      await completeStaleProgress(env);
      return env.DB.prepare(
        `SELECT orders.*, units.name AS unit_name, units.whatsapp AS unit_whatsapp, units.slug AS unit_slug, units.review_url AS unit_review_url,
                units.schedule_config AS unit_schedule_config
         FROM orders JOIN units ON units.id = orders.unit_id
         WHERE orders.public_code = ?`,
      ).bind(publicCode).first();
    })()
    : null;
  if (!order) {
    await recordRateLimitAttempt(env, throttle.ipHash);
    return responseJson({ error: 'Pedido não encontrado. Ele pode já ter sido concluído.' }, 404, origin, NO_STORE);
  }
  const label = order.scheduled_date
    ? scheduledLabel(normalizeScheduleConfig(order.unit_schedule_config), order.scheduled_date, order.scheduled_slot)
    : '';
  return responseJson(publicOrderView(order, { scheduledLabel: label }), 200, origin, {
    ...NO_STORE,
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

/** Ações públicas do cliente na página /p/<código>: confirmar recebimento, acelerar e cancelar agendado (I45/I46). */
export async function handleOrderCustomerAction(request, env, url, origin, ctx, publicCode, action) {
  const throttle = await checkOrderRateLimit(request, env, url, {
    scope: 'cust:',
    limit: 20,
    message: 'Muitas ações em seguida. Aguarde 15 minutos e tente novamente.',
    record: true,
  });
  if (throttle.error) return responseJson({ error: throttle.error }, throttle.status, origin, NO_STORE);
  const order = validPublicCode(publicCode)
    ? await (async () => {
      await completeStaleProgress(env);
      return env.DB.prepare(
        `SELECT orders.*, units.name AS unit_name, units.whatsapp AS unit_whatsapp, units.slug AS unit_slug, units.review_url AS unit_review_url,
                units.schedule_config AS unit_schedule_config
         FROM orders JOIN units ON units.id = orders.unit_id
         WHERE orders.public_code = ?`,
      ).bind(publicCode).first();
    })()
    : null;
  if (!order) {
    return responseJson({ error: 'Pedido não encontrado. Ele pode já ter sido concluído.' }, 404, origin, NO_STORE);
  }
  const now = Date.now();
  if (action === 'confirm-received') {
    if (!canCustomerConfirmReceived(order)) {
      return responseJson({ error: 'Este pedido não pode ser marcado como recebido agora.' }, 409, origin, NO_STORE);
    }
    const result = await env.DB.prepare(
      `UPDATE orders SET progress = 'delivered', progress_auto = 0, progress_updated_at = ?, customer_confirmed_at = ?
       WHERE id = ? AND status = 'approved' AND (progress IS NULL OR progress <> 'delivered')`,
    ).bind(now, now, order.id).run();
    if (!result.meta?.changes) {
      return responseJson({ error: 'Este pedido já foi atualizado.' }, 409, origin, NO_STORE);
    }
    order.progress = 'delivered';
    order.progress_auto = 0;
    order.progress_updated_at = now;
    order.customer_confirmed_at = now;
  } else if (action === 'hurry') {
    const hurry = customerHurryState(order, now);
    if (!hurry.eligible) {
      return responseJson({ error: 'Não é possível pedir para acelerar este pedido nesta etapa.' }, 409, origin, NO_STORE);
    }
    if (!hurry.allowed) {
      const minutes = Math.max(1, Math.ceil(hurry.cooldownMs / 60000));
      return responseJson({ error: `Você já avisou a loja há pouco. Aguarde ${minutes} min para pedir novamente.` }, 429, origin, NO_STORE);
    }
    await env.DB.prepare(
      'UPDATE orders SET hurry_requested_at = ?, hurry_count = COALESCE(hurry_count, 0) + 1 WHERE id = ?',
    ).bind(now, order.id).run();
    order.hurry_requested_at = now;
    order.hurry_count = (order.hurry_count || 0) + 1;
  } else if (action === 'cancel') {
    if (!canCustomerCancel(order, now)) {
      return responseJson({
        error: 'Só é possível cancelar pedidos agendados com pelo menos 24 horas de antecedência antes da entrega.',
      }, 409, origin, NO_STORE);
    }
    const cancel = env.DB.prepare(
      `UPDATE orders SET status = 'cancelled', status_updated_at = ?, cancelled_by = 'customer'
       WHERE id = ? AND status = ?`,
    ).bind(now, order.id, order.status);
    let result;
    if (order.status === 'approved') {
      const salesReset = await loadSalesReset(env);
      [result] = await env.DB.batch([
        cancel,
        env.DB.prepare(
          `UPDATE coupons SET used_count = MAX(used_count - 1, 0)
           WHERE code = (SELECT coupon_code FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
        ).bind(order.id, now),
        ...uncountSaleStatements(env, order, order.status_updated_at, now, salesReset),
        ...returnStockStatements(env, order, order.status_updated_at, now),
      ]);
    } else {
      result = await cancel.run();
    }
    if (!result.meta?.changes) {
      return responseJson({ error: 'O pedido foi alterado. Atualize a página.' }, 409, origin, NO_STORE);
    }
    if (order.status === 'approved' && touchesStock(order)) {
      await invalidateMenuCache(url.origin);
    }
    if (ctx?.waitUntil) {
      ctx.waitUntil(syncOrderCalendar(env, order.id).catch((error) => console.error('Calendar sync failed', error)));
    }
    order.status = 'cancelled';
    order.status_updated_at = now;
    order.cancelled_by = 'customer';
  }
  const label = order.scheduled_date
    ? scheduledLabel(normalizeScheduleConfig(order.unit_schedule_config), order.scheduled_date, order.scheduled_slot)
    : '';
  return responseJson(publicOrderView(order, { scheduledLabel: label, now }), 200, origin, {
    ...NO_STORE,
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

/** /a/<código>: o link curto "Para a loja aprovar" leva ao painel com o pedido (o painel exige login). */
export async function approvalRedirectUrl(env, url, publicCode) {
  const target = new URL('/pages/admin', url.origin);
  if (validPublicCode(publicCode)) {
    const order = await env.DB.prepare('SELECT id FROM orders WHERE public_code = ?').bind(publicCode).first();
    if (order) target.searchParams.set('aprovar', order.id);
  }
  return target;
}

/** Linha de `orders` (com `unit_name`) no formato que o painel usa. */
export function orderForAdmin(order) {
  let items;
  try {
    items = JSON.parse(order.items);
  } catch (error) {
    console.error('Invalid order items JSON', order.id, error);
    throw new Error('Não foi possível ler os itens de um pedido.');
  }
  if (!Array.isArray(items)) throw new Error('Os itens de um pedido estão inválidos.');
  return {
    id: order.id,
    unitId: order.unit_id,
    unitName: order.unit_name,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    items,
    notes: order.notes,
    fulfillment: order.fulfillment,
    deliveryAddress: order.delivery_address,
    subtotalCents: order.subtotal_cents,
    couponCode: order.coupon_code ?? null,
    discountCents: order.discount_cents || 0,
    deliveryFeeCents: order.delivery_fee_cents ?? null,
    status: order.status,
    paymentStatus: order.payment_status,
    createdAt: order.created_at,
    number: formatOrderNumber(order.created_at),
    statusUpdatedAt: order.status_updated_at,
    scheduledDate: order.scheduled_date ?? null,
    scheduledSlot: order.scheduled_slot ?? null,
    scheduledLabel: order.scheduled_date
      ? scheduledLabel(normalizeScheduleConfig(order.unit_schedule_config), order.scheduled_date, order.scheduled_slot)
      : '',
    calendarEventId: order.calendar_event_id ?? null,
    calendarSyncError: order.calendar_sync_error ?? null,
    publicCode: order.public_code ?? null,
    progress: order.progress ?? null,
    progressUpdatedAt: order.progress_updated_at ?? null,
    progressAuto: Boolean(order.progress_auto),
    source: order.source || 'site',
    rejectionReason: order.status === 'rejected' ? order.rejection_reason ?? null : null,
    cancelledBy: order.status === 'cancelled' ? order.cancelled_by ?? null : null,
    hurryRequestedAt: order.hurry_requested_at ?? null,
    hurryCount: order.hurry_count || 0,
    customerConfirmedAt: order.customer_confirmed_at ?? null,
    courierId: order.courier_id ?? null,
    courierName: order.courier_name ?? null,
    deliveryOrder: order.delivery_order ?? null,
    // Rota até o endereço (antes ia na mensagem do WhatsApp para a loja; agora o painel mostra).
    routeUrl: order.fulfillment === 'delivery' && order.delivery_address
      ? createDirectionsUrl(typeof order.unit_delivery_origin === 'string' ? order.unit_delivery_origin.trim() : '', order.delivery_address)
      : '',
  };
}

export async function handleOrdersAdmin(request, env, url, origin, secret, ctx, cashierUnitId = '') {
  const unitBindings = cashierUnitId ? [cashierUnitId] : [];
  const ownOrder = cashierUnitId ? ' AND orders.unit_id = ?' : '';
  const outsideStore = () => responseJson({ error: 'O Caixa só pode acessar pedidos da própria loja.' }, 403, origin);
  // Lançar pedido pelo painel: mesmas regras do cardápio, sem limite de requisições, já aprovado.
  if (url.pathname === '/api/admin/orders' && request.method === 'POST') {
    const parsed = await readOrderBody(request);
    if (parsed.error) return responseJson({ error: parsed.error }, parsed.status, origin);
    if (cashierUnitId && typeof parsed.body?.unitId === 'string' && parsed.body.unitId !== cashierUnitId) return outsideStore();
    const prepared = await prepareOrder(env, parsed.body, { panel: true });
    if (prepared.error) return responseJson({ error: prepared.error, ...prepared.extra }, prepared.status, origin);
    const created = await insertOrder(env, prepared, { approved: true });
    if (created.error) return responseJson({ error: created.error, ...created.extra }, created.status, origin);
    // Todo pedido aprovado (inclusive agendado) baixa estoque: invalida o cache do /api/menu (I31).
    await invalidateMenuCache(url.origin);
    if (created.order.scheduledDate && ctx?.waitUntil) {
      ctx.waitUntil(syncOrderCalendar(env, created.order.id, cashierUnitId).catch((error) => console.error('Calendar sync failed', error)));
    }
    return responseJson(created.order, 201, origin);
  }

  if (url.pathname === '/api/admin/orders' && request.method === 'GET') {
    const view = url.searchParams.get('view') || 'pending';
    await completeStaleProgress(env, Date.now(), cashierUnitId);
    const select = `SELECT orders.*, units.name AS unit_name, units.schedule_config AS unit_schedule_config,
             units.delivery_origin_address AS unit_delivery_origin
           FROM orders JOIN units ON units.id = orders.unit_id`;
    const today = brasiliaToday().date;
    let statement;
    if (view === 'pending') {
      statement = env.DB.prepare(`${select}
           WHERE orders.status = 'pending'${ownOrder}
           ORDER BY orders.created_at, orders.id LIMIT 100`).bind(...unitBindings);
    } else if (view === 'history') {
      statement = env.DB.prepare(`${select}
           WHERE orders.status IN ('approved', 'rejected', 'cancelled') AND orders.closed_at IS NULL${ownOrder}
           ORDER BY orders.created_at DESC, orders.id DESC LIMIT 100`).bind(...unitBindings);
    } else if (view === 'scheduled') {
      // Encomendas de hoje em diante (horário de Brasília), na ordem da agenda.
      statement = env.DB.prepare(`${select}
           WHERE orders.status IN ('pending', 'approved') AND orders.scheduled_date >= ?${ownOrder}
           ORDER BY orders.scheduled_date, orders.scheduled_slot, orders.created_at LIMIT 200`)
        .bind(today, ...unitBindings);
    } else if (view === 'active') {
      // Em andamento: aprovados de hoje (ou sem data) ainda não entregues nem retirados.
      statement = env.DB.prepare(`${select}
           WHERE orders.status = 'approved' AND orders.closed_at IS NULL
             AND (orders.progress IS NULL OR orders.progress <> 'delivered')
             AND (orders.scheduled_date IS NULL OR orders.scheduled_date <= ?)${ownOrder}
           ORDER BY orders.created_at, orders.id LIMIT 200`)
        .bind(today, ...unitBindings);
    } else {
      return responseJson({ error: 'Selecione a lista de pedidos pendentes, em andamento, agendados ou do histórico.' }, 400, origin);
    }
    const countsQuery = env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'approved' AND closed_at IS NULL
           AND (progress IS NULL OR progress <> 'delivered')
           AND (scheduled_date IS NULL OR scheduled_date <= ?) THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
           AND (progress IS NULL OR progress <> 'delivered')
           AND (scheduled_date IS NULL OR scheduled_date <= ?) THEN 1 ELSE 0 END) AS deliveries,
         SUM(CASE WHEN status IN ('pending', 'approved') AND scheduled_date >= ? THEN 1 ELSE 0 END) AS scheduled
       FROM orders
       WHERE 1 = 1${ownOrder}`,
    ).bind(today, today, today, ...unitBindings);
    const [result, countsRow] = await Promise.all([statement.all(), countsQuery.first()]);
    return responseJson({
      orders: (result.results || []).map(orderForAdmin),
      counts: {
        pending: Number(countsRow?.pending || 0),
        active: Number(countsRow?.active || 0),
        deliveries: Number(countsRow?.deliveries || 0),
        scheduled: Number(countsRow?.scheduled || 0),
      },
      autoCompleteMs: DELIVERY_AUTO_COMPLETE_MS,
    }, 200, origin);
  }

  // Fechar caixa em duas etapas, para nada ser apagado sem ter ido para a planilha:
  // 1) `close` marca todos os pedidos decididos (inclusive de fechamentos cuja limpeza falhou)
  //    com o mesmo `closed_at` e os devolve para o painel gerar a planilha (.xlsx);
  // 2) `purge` apaga do banco exatamente os pedidos daquele `closed_at`. Pendentes nunca entram.
  // Encomendas aprovadas para depois de hoje (Brasília) também não entram: continuam em
  // "Agendados" até o dia, e só fecham num fechamento desse dia em diante.
  if (url.pathname === '/api/admin/orders/close' && request.method === 'POST') {
    const now = Date.now();
    // Super Admin pode fechar uma loja só (`unitId`) ou todas; o Caixa fecha sempre a própria loja.
    const body = await readJson(request);
    const requestedUnit = !cashierUnitId && typeof body?.unitId === 'string' && body.unitId ? body.unitId : '';
    if (requestedUnit && !(await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(requestedUnit).first())) {
      return responseJson({ error: 'Loja não encontrada.' }, 404, origin);
    }
    const closeUnitId = cashierUnitId || requestedUnit;
    const closeBindings = closeUnitId ? [closeUnitId] : [];
    const closeOwn = closeUnitId ? ' AND orders.unit_id = ?' : '';
    await completeStaleProgress(env, now, cashierUnitId);
    // Um único snapshot decide o carimbo e devolve os pedidos que ele marcou. Se já
    // existe um carimbo neste ms, não o reutiliza. Ignora datas muito futuras de
    // backups antigos para preservar a hora exibida na planilha de hoje.
    const [closed, pending] = await env.DB.batch([
      env.DB.prepare(
        `WITH next_close(at) AS MATERIALIZED (
           SELECT COALESCE(MAX(closed_at) + 1, ?) FROM orders WHERE closed_at BETWEEN ? AND ?
         )
       UPDATE orders SET closed_at = (SELECT at FROM next_close)
       WHERE status IN ('approved', 'rejected', 'cancelled')
         AND NOT (status = 'approved' AND scheduled_date IS NOT NULL AND scheduled_date > ?)${closeOwn}
       RETURNING *,
         (SELECT name FROM units WHERE units.id = orders.unit_id) AS unit_name,
         (SELECT schedule_config FROM units WHERE units.id = orders.unit_id) AS unit_schedule_config`,
      ).bind(now, now, now + 60_000, brasiliaToday(now).date, ...closeBindings),
      env.DB.prepare(`SELECT COUNT(*) AS count FROM orders WHERE status = 'pending'${closeOwn}`).bind(...closeBindings),
    ]);
    // "Alguém fechou o caixa": o fechamento automático das 3h pula essas lojas (register-closing.mjs).
    await recordManualClosing(env, closeUnitId ? [closeUnitId] : null, now);
    const orders = (closed.results || []).sort((left, right) =>
      left.created_at - right.created_at || left.id.localeCompare(right.id));
    return responseJson({
      closedAt: orders[0]?.closed_at ?? now,
      orders: orders.map(orderForAdmin),
      pendingCount: pending.results?.[0]?.count || 0,
    }, 200, origin);
  }

  if (url.pathname === '/api/admin/orders/purge' && request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    if (!body || !Number.isSafeInteger(body.closedAt) || body.closedAt <= 0) {
      return responseJson({ error: 'Informe o fechamento a limpar.' }, 400, origin);
    }
    const result = await env.DB.prepare(
      `DELETE FROM orders
       WHERE closed_at = ? AND status IN ('approved', 'rejected', 'cancelled')${ownOrder}`,
    ).bind(body.closedAt, ...unitBindings).run();
    return responseJson({ deleted: result.meta?.changes || 0 }, 200, origin);
  }

  const orderReceiptLinkMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/receipt-link$/i);
  if (orderReceiptLinkMatch && request.method === 'POST') {
    const orderId = orderReceiptLinkMatch[1];
    const order = await env.DB.prepare(
      `SELECT id, status, public_code, status_updated_at, created_at, scheduled_date FROM orders WHERE id = ?${ownOrder}`,
    ).bind(orderId, ...unitBindings).first();
    if (!order && cashierUnitId) return outsideStore();
    if (!order) return responseJson({ error: 'Pedido não encontrado.' }, 404, origin);
    if (order.status !== 'approved') {
      return responseJson({ error: 'O PDF só pode ser gerado para pedidos aprovados.' }, 409, origin);
    }
    let receiptUrl;
    let expiresAt;
    if (order.public_code) {
      // Link curto (/r/<código>.<assinatura>), sempre o mesmo para o pedido.
      receiptUrl = new URL(shortReceiptPath(order.public_code, await receiptSignature(orderId, secret)), url.origin);
      expiresAt = shortReceiptExpiresAt(order);
    } else {
      // Pedido de antes dos links curtos: token longo, como antes.
      const token = await createOrderReceiptToken(orderId, secret);
      receiptUrl = new URL(`/api/order-receipts/${orderId}.pdf`, url.origin);
      receiptUrl.searchParams.set('token', token.token);
      expiresAt = token.expiresAt;
    }
    return responseJson({ url: receiptUrl.toString(), expiresAt }, 201, origin, {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
    });
  }

  // Etapa do pedido aprovado (Em preparo, Saiu para entrega, Pronto para retirar, Entregue/Retirado).
  const orderProgressMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/progress$/i);
  if (orderProgressMatch && request.method === 'POST') {
    const orderId = orderProgressMatch[1];
    const body = await readJson(request);
    const next = body?.progress;
    await completeStaleProgress(env, Date.now(), cashierUnitId);
    const current = await env.DB.prepare(
      `SELECT id, fulfillment, status, status_updated_at, progress FROM orders WHERE id = ?${ownOrder}`,
    ).bind(orderId, ...unitBindings).first();
    if (!current && cashierUnitId) return outsideStore();
    if (!current) return responseJson({ error: 'Pedido não encontrado.' }, 404, origin);
    if (current.status !== 'approved') {
      return responseJson({ error: 'Só pedidos aprovados mudam de etapa.' }, 409, origin);
    }
    const error = progressError(current.fulfillment, current.progress, next);
    if (error) {
      // Etapa que não existe para este pedido: 400. Etapa que já passou: 409.
      return responseJson({ error }, PROGRESS_STEPS[current.fulfillment]?.includes(next) ? 409 : 400, origin);
    }
    const updatedAt = Date.now();
    // Só grava se ninguém cancelou nem mudou a etapa desde a leitura.
    const result = await env.DB.prepare(
      `UPDATE orders SET progress = ?, progress_updated_at = ?, progress_auto = 0
       WHERE id = ? AND status = 'approved' AND status_updated_at = ? AND COALESCE(progress, '') = ?${ownOrder}`,
    ).bind(next, updatedAt, orderId, current.status_updated_at, current.progress ?? '', ...unitBindings).run();
    if (!result.meta?.changes) {
      return responseJson({ error: 'O pedido foi alterado por outra ação. Atualize a lista antes de continuar.' }, 409, origin);
    }
    return responseJson({ ok: true, progress: next, progressUpdatedAt: updatedAt, progressAuto: false }, 200, origin);
  }

  const orderActionMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/(approve|reject|cancel)$/i);
  if (orderActionMatch && request.method === 'POST') {
    const [, orderId, rawAction] = orderActionMatch;
    const action = rawAction.toLowerCase();
    const current = await env.DB.prepare(`SELECT id, unit_id, items, fulfillment, status, subtotal_cents, delivery_fee_cents, scheduled_date, status_updated_at FROM orders WHERE id = ?${ownOrder}`)
      .bind(orderId, ...unitBindings).first();
    if (!current && cashierUnitId) return outsideStore();
    if (!current) return responseJson({ error: 'Pedido não encontrado.' }, 404, origin);

    const updatedAt = Date.now();
    let result;
    if (action === 'approve') {
      if (current.status !== 'pending') {
        return responseJson({ error: 'Somente pedidos pendentes podem ser aprovados.' }, 409, origin);
      }
      const body = await readJson(request);
      let deliveryFeeCents = null;
      if (current.fulfillment === 'delivery' && current.delivery_fee_cents != null) {
        // Frete fixo da loja, gravado quando o pedido foi feito: a aprovação não o altera.
        deliveryFeeCents = current.delivery_fee_cents;
      } else if (current.fulfillment === 'delivery') {
        if (!body || !Number.isSafeInteger(body.deliveryFeeCents) || body.deliveryFeeCents < 0
          || body.deliveryFeeCents > MAX_DELIVERY_FEE_CENTS) {
          return responseJson({ error: 'Informe o frete combinado em centavos; use 0 se não houver cobrança.' }, 400, origin);
        }
        deliveryFeeCents = body.deliveryFeeCents;
      } else if (!body || body.deliveryFeeCents !== undefined) {
        return responseJson({ error: 'Pedidos para retirada não aceitam valor de frete.' }, 400, origin);
      }
      // Aprovar e contar o uso do cupom juntos (batch = transação). O cupom só conta se o pedido
      // foi mesmo aprovado por esta ação (status e horário batem).
      [result] = await env.DB.batch([
        env.DB.prepare(
          `UPDATE orders SET status = 'approved', delivery_fee_cents = ?, status_updated_at = ?
           WHERE id = ? AND status = 'pending'${ownOrder}`,
        ).bind(deliveryFeeCents, updatedAt, orderId, ...unitBindings),
        env.DB.prepare(
          `UPDATE coupons SET used_count = used_count + 1
           WHERE code = (SELECT coupon_code FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)`,
        ).bind(orderId, updatedAt),
        // Mais vendidos: soma os itens, só se esta ação aprovou mesmo.
        ...countSaleStatements(env, current, updatedAt),
        // Estoque: baixa os itens do pedido imediato, só se esta ação aprovou mesmo.
        ...takeStockStatements(env, current, updatedAt),
      ]);
    } else if (action === 'reject') {
      if (current.status !== 'pending') {
        return responseJson({ error: 'Somente pedidos pendentes podem ser rejeitados.' }, 409, origin);
      }
      const body = await readJson(request);
      const reason = normalizeRejectionReason(body?.reason);
      if (reason === undefined) {
        return responseJson({ error: `O motivo da recusa deve ter até ${MAX_REJECTION_REASON} caracteres.` }, 400, origin);
      }
      result = await env.DB.prepare(
        `UPDATE orders SET status = 'rejected', status_updated_at = ?, rejection_reason = ?
         WHERE id = ? AND status = 'pending'${ownOrder}`,
      ).bind(updatedAt, reason, orderId, ...unitBindings).run();
    } else {
      if (!['pending', 'approved'].includes(current.status)) {
        return responseJson({ error: 'Somente pedidos pendentes ou aprovados podem ser cancelados.' }, 409, origin);
      }
      // Cancelar um pedido aprovado devolve o uso do cupom; um pendente só libera a reserva.
      const cancel = env.DB.prepare(
        `UPDATE orders SET status = 'cancelled', status_updated_at = ?
         WHERE id = ? AND status = ?${ownOrder}`,
      ).bind(updatedAt, orderId, current.status, ...unitBindings);
      if (current.status === 'approved') {
        const salesReset = await loadSalesReset(env);
        [result] = await env.DB.batch([
          cancel,
          env.DB.prepare(
            `UPDATE coupons SET used_count = MAX(used_count - 1, 0)
             WHERE code = (SELECT coupon_code FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
          ).bind(orderId, updatedAt),
          // Mais vendidos: desconta o que a aprovação somou (na data da venda).
          ...uncountSaleStatements(env, current, current.status_updated_at, updatedAt, salesReset),
          // Estoque: devolve o que a aprovação baixou (se não houve contagem nova depois).
          ...returnStockStatements(env, current, current.status_updated_at, updatedAt),
        ]);
      } else {
        result = await cancel.run();
      }
    }
    if (!result.meta?.changes) {
      return responseJson({ error: 'O pedido foi alterado por outra ação. Atualize a lista antes de continuar.' }, 409, origin);
    }
    // O estoque mudou: o cardápio deste POP mostra a quantidade nova (nos outros, até 60 s).
    if (action !== 'reject' && (action === 'approve' || current.status === 'approved') && touchesStock(current)) {
      await invalidateMenuCache(url.origin);
    }
    // Google Agenda (se conectado): aprovar cria o evento da encomenda, cancelar o remove. Em segundo
    // plano: uma falha não desfaz a decisão, fica em calendar_sync_error.
    if (action !== 'reject' && ctx?.waitUntil) {
      ctx.waitUntil(syncOrderCalendar(env, orderId, cashierUnitId).catch((error) => console.error('Calendar sync failed', error)));
    }
    return responseJson({
      ok: true,
      status: action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled',
      statusUpdatedAt: updatedAt,
    }, 200, origin);
  }

  return null;
}
