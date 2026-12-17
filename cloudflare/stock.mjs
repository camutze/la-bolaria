// Estoque de pronta entrega (migration 0028): quantidade por loja, produto e tamanho.
// - Sem linha em product_stock = sem controle (como antes do estoque).
// - Só pedidos "o quanto antes" (sem data) usam o estoque: o Worker recusa quantidade acima do que
//   há (prepareOrder) e a aprovação baixa, no mesmo env.DB.batch, só se esta ação aprovou mesmo
//   (como os Mais vendidos). Encomendas agendadas são feitas para a data e não mexem no estoque.
// - Com 0, o item acabou para hoje: no cardápio vira encomenda (exige data) ou, com a agenda da loja
//   desligada, fica "Esgotado".
// - Cancelar um pedido aprovado devolve a quantidade, a não ser que o estoque tenha sido contado de
//   novo no painel depois da aprovação (counted_at): a contagem nova já considerou o que saiu.
import { readJson, responseJson } from './http.mjs';
import { invalidateMenuCache } from './catalog.mjs';

export const MAX_STOCK_QUANTITY = 99999;
const MAX_STOCK_CHANGES = 2000;

/** Chave do estoque, a mesma da sacola do cardápio: "produto" ou "produto|tamanho". */
export function stockKey(productId, variantId = '') {
  return variantId ? `${productId}|${variantId}` : productId;
}

/** Itens do pedido (JSON ou lista) somados por produto e tamanho: [{ productId, variantId, quantity }]. */
export function stockRows(items) {
  let list = items;
  if (typeof items === 'string') {
    try { list = JSON.parse(items || '[]'); } catch { return []; }
  }
  const rows = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.productId !== 'string' || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
    const variantId = typeof item.variantId === 'string' ? item.variantId : '';
    const key = stockKey(item.productId, variantId);
    const row = rows.get(key) || { productId: item.productId, variantId, quantity: 0, name: String(item.name || '') };
    row.quantity += item.quantity;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** Estoque de uma loja: Map("produto|tamanho" → quantidade). */
export async function loadUnitStock(env, unitId) {
  const result = await env.DB.prepare('SELECT product_id, variant_id, quantity FROM product_stock WHERE unit_id = ?')
    .bind(unitId).all();
  return new Map((result.results || []).map((row) => [stockKey(row.product_id, row.variant_id), row.quantity]));
}

/** Estoque de todas as lojas para o /api/menu: Map(loja → { "produto|tamanho": quantidade }). */
export function groupStockByUnit(rows) {
  const byUnit = new Map();
  for (const row of rows || []) {
    if (!byUnit.has(row.unit_id)) byUnit.set(row.unit_id, {});
    byUnit.get(row.unit_id)[stockKey(row.product_id, row.variant_id)] = row.quantity;
  }
  return byUnit;
}

/**
 * Primeiro item do pedido imediato que passa do estoque: { key, name, available } ou null.
 * `snapshots` são os itens já recalculados do catálogo (nome com o tamanho).
 */
export function stockShortage(stock, snapshots) {
  for (const row of stockRows(snapshots)) {
    const available = stock.get(stockKey(row.productId, row.variantId));
    if (available !== undefined && row.quantity > available) {
      return { key: stockKey(row.productId, row.variantId), name: row.name, available };
    }
  }
  return null;
}

/** Mensagem para o cliente quando o pedido imediato passa do estoque. */
export function stockShortageMessage(shortage, scheduleEnabled) {
  const next = scheduleEnabled ? 'Escolha uma data para encomendar' : 'Tire da sacola ou diminua a quantidade';
  return shortage.available === 0
    ? `"${shortage.name}" acabou para hoje. ${next}.`
    : `Só ${shortage.available === 1 ? 'resta 1' : `restam ${shortage.available}`} de "${shortage.name}" para hoje. ${scheduleEnabled ? 'Diminua a quantidade ou escolha uma data para encomendar' : 'Diminua a quantidade'}.`;
}

/** Baixa o estoque de um pedido imediato que esta ação acabou de aprovar. Encomenda: nada. */
export function takeStockStatements(env, order, approvedAt) {
  if (order.scheduled_date) return [];
  return stockRows(order.items).map((row) => env.DB.prepare(
    `UPDATE product_stock SET quantity = MAX(quantity - ?, 0)
     WHERE unit_id = ? AND product_id = ? AND variant_id = ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)`,
  ).bind(row.quantity, order.unit_id, row.productId, row.variantId, order.id, approvedAt));
}

/**
 * Devolve ao estoque um pedido imediato aprovado que esta ação acabou de cancelar, se o estoque não
 * foi contado de novo depois da aprovação.
 */
export function returnStockStatements(env, order, approvedAt, cancelledAt) {
  if (order.scheduled_date) return [];
  return stockRows(order.items).map((row) => env.DB.prepare(
    `UPDATE product_stock SET quantity = MIN(quantity + ?, ${MAX_STOCK_QUANTITY})
     WHERE unit_id = ? AND product_id = ? AND variant_id = ? AND counted_at < ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
  ).bind(row.quantity, order.unit_id, row.productId, row.variantId, approvedAt, order.id, cancelledAt));
}

/** O pedido usa estoque? (Imediato e com algum item controlado.) Decide se o cache do cardápio cai. */
export function touchesStock(order) {
  return !order.scheduled_date && stockRows(order.items).length > 0;
}

/**
 * GET /api/admin/stock?unit=<id>: { items: [{ productId, variantId, quantity, countedAt }] }.
 * PUT /api/admin/stock { unitId, items: [{ productId, variantId?, quantity: número | null }] }:
 *   número grava a contagem (counted_at = agora); null tira o controle. Produto com tamanhos é
 *   controlado por tamanho. Tudo num batch; um item inválido recusa tudo.
 */
export async function handleStockAdmin(request, env, url, origin) {
  if (url.pathname !== '/api/admin/stock') return null;
  if (request.method === 'GET') {
    const unitId = url.searchParams.get('unit') || '';
    const unit = unitId ? await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first() : null;
    if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);
    const result = await env.DB.prepare(
      'SELECT product_id, variant_id, quantity, counted_at FROM product_stock WHERE unit_id = ? ORDER BY product_id, variant_id',
    ).bind(unitId).all();
    return responseJson({
      items: (result.results || []).map((row) => ({
        productId: row.product_id, variantId: row.variant_id || null, quantity: row.quantity, countedAt: row.counted_at,
      })),
    }, 200, origin);
  }
  if (request.method !== 'PUT') return responseJson({ error: 'Método não permitido.' }, 405, origin);

  const body = await readJson(request);
  if (!body || typeof body.unitId !== 'string' || !body.unitId || body.unitId.length > 100
    || !Array.isArray(body.items) || !body.items.length || body.items.length > MAX_STOCK_CHANGES) {
    return responseJson({ error: 'Informe a loja e os itens do estoque.' }, 400, origin);
  }
  const seen = new Set();
  for (const item of body.items) {
    const key = stockKey(item?.productId, item?.variantId || '');
    if (!item || typeof item.productId !== 'string' || !item.productId || item.productId.length > 100
      || (item.variantId != null && (typeof item.variantId !== 'string' || !item.variantId || item.variantId.length > 100))
      || (item.quantity !== null && (!Number.isSafeInteger(item.quantity) || item.quantity < 0 || item.quantity > MAX_STOCK_QUANTITY))
      || seen.has(key)) {
      return responseJson({ error: `Confira as quantidades: use números inteiros de 0 a ${MAX_STOCK_QUANTITY}, ou deixe vazio para não controlar.` }, 400, origin);
    }
    seen.add(key);
  }
  const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(body.unitId).first();
  if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);

  const productIds = [...new Set(body.items.map((item) => item.productId))];
  const placeholders = productIds.map(() => '?').join(', ');
  const [products, variants] = await Promise.all([
    env.DB.prepare(`SELECT id FROM products WHERE id IN (${placeholders})`).bind(...productIds).all(),
    env.DB.prepare(`SELECT id, product_id FROM product_variants WHERE product_id IN (${placeholders})`).bind(...productIds).all(),
  ]);
  const existing = new Set((products.results || []).map((row) => row.id));
  const variantsOf = new Map();
  for (const row of variants.results || []) {
    if (!variantsOf.has(row.product_id)) variantsOf.set(row.product_id, new Set());
    variantsOf.get(row.product_id).add(row.id);
  }
  for (const item of body.items) {
    const sizes = variantsOf.get(item.productId);
    if (!existing.has(item.productId)
      || (sizes ? !item.variantId || !sizes.has(item.variantId) : item.variantId != null)) {
      return responseJson({ error: 'Um produto ou tamanho mudou desde que a lista foi aberta. Atualize a página e confira.' }, 409, origin);
    }
  }

  const now = Date.now();
  await env.DB.batch(body.items.map((item) => (item.quantity === null
    ? env.DB.prepare('DELETE FROM product_stock WHERE unit_id = ? AND product_id = ? AND variant_id = ?')
      .bind(body.unitId, item.productId, item.variantId || '')
    : env.DB.prepare(
      `INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (unit_id, product_id, variant_id) DO UPDATE SET quantity = excluded.quantity, counted_at = excluded.counted_at`,
    ).bind(body.unitId, item.productId, item.variantId || '', item.quantity, now))));
  await invalidateMenuCache(url.origin);
  return responseJson({ ok: true, saved: body.items.length, countedAt: now }, 200, origin);
}
