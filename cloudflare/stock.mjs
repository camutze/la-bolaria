// Estoque (migrations 0028 e 0030, I13): quantidade por loja, produto e tamanho.
// - Cada item (produto sem tamanhos, ou cada tamanho) tem "Sem controle" (track_stock = 0, sem
//   limite) ou é controlado (track_stock = 1): aí a quantidade é a de product_stock daquela loja e,
//   sem linha, 0 ("Esgotado": não dá para pedir nem agendar). "Somente agendado" (made_to_order, no
//   produto ou no tamanho) ignora o estoque.
// - Só existe linha para item controlado e não "Somente agendado": marcar "Sem controle" ou
//   "Somente agendado" (ou tirar o tamanho) apaga as linhas dele (keepStockStatement). Assim a baixa
//   e a devolução mexem só nas linhas que existem.
// - Todo pedido (imediato ou agendado) respeita o estoque: o Worker recusa quantidade acima do que há
//   (prepareOrder) e a aprovação baixa, no mesmo env.DB.batch, só se esta ação aprovou mesmo (como
//   os Mais vendidos).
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

/** Itens do pedido (JSON ou lista) somados por produto e tamanho: [{ productId, variantId, quantity }].
 * Se o item for um combo (`comboComponents`), expande cada componente multiplicado pela quantidade do combo. */
export function stockRows(items) {
  let list = items;
  if (typeof items === 'string') {
    try { list = JSON.parse(items || '[]'); } catch { return []; }
  }
  const rows = new Map();
  const add = (productId, variantId, quantity, name) => {
    const key = stockKey(productId, variantId);
    const row = rows.get(key) || { productId, variantId, quantity: 0, name: String(name || '') };
    row.quantity += quantity;
    rows.set(key, row);
  };
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.productId !== 'string' || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
    if (Array.isArray(item.comboComponents) && item.comboComponents.length) {
      for (const comp of item.comboComponents) {
        if (!comp || typeof comp.productId !== 'string' || !Number.isSafeInteger(comp.quantity) || comp.quantity <= 0) continue;
        add(comp.productId, typeof comp.variantId === 'string' ? comp.variantId : '', comp.quantity * item.quantity, comp.name || item.name);
      }
      continue;
    }
    const variantId = typeof item.variantId === 'string' ? item.variantId : '';
    add(item.productId, variantId, item.quantity, item.name);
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
 * Primeiro item do pedido que passa do estoque: { key, name, available } ou null.
 * `snapshots` são os itens já recalculados do catálogo (nome com o tamanho); `tracked` são as chaves
 * controladas (sem "Sem controle" e sem "Somente agendado"), que sem linha valem 0.
 */
export function stockShortage(stock, snapshots, tracked) {
  for (const row of stockRows(snapshots)) {
    const key = stockKey(row.productId, row.variantId);
    if (!tracked.has(key)) continue;
    const available = stock.get(key) ?? 0;
    if (row.quantity > available) return { key, name: row.name, available };
  }
  return null;
}

/** Mensagem para o cliente quando o pedido passa do estoque. */
export function stockShortageMessage(shortage) {
  return shortage.available === 0
    ? `"${shortage.name}" esgotou. Tire da sacola para continuar.`
    : `Só ${shortage.available === 1 ? 'resta 1' : `restam ${shortage.available}`} de "${shortage.name}". Diminua a quantidade.`;
}

/** Baixa o estoque de um pedido que esta ação acabou de aprovar (só as linhas que existem). */
export function takeStockStatements(env, order, approvedAt) {
  return stockRows(order.items).map((row) => env.DB.prepare(
    `UPDATE product_stock SET quantity = MAX(quantity - ?, 0)
     WHERE unit_id = ? AND product_id = ? AND variant_id = ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)`,
  ).bind(row.quantity, order.unit_id, row.productId, row.variantId, order.id, approvedAt));
}

/**
 * Devolve ao estoque um pedido aprovado que esta ação acabou de cancelar, se o estoque não foi
 * contado de novo depois da aprovação.
 */
export function returnStockStatements(env, order, approvedAt, cancelledAt) {
  return stockRows(order.items).map((row) => env.DB.prepare(
    `UPDATE product_stock SET quantity = MIN(quantity + ?, ${MAX_STOCK_QUANTITY})
     WHERE unit_id = ? AND product_id = ? AND variant_id = ? AND counted_at < ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
  ).bind(row.quantity, order.unit_id, row.productId, row.variantId, approvedAt, order.id, cancelledAt));
}

/** O pedido pode ter mexido no estoque? Decide se o cache do cardápio cai. */
export function touchesStock(order) {
  return stockRows(order.items).length > 0;
}

/**
 * Chaves controladas de um produto: as que podem ter estoque. "Somente agendado" no produto: nenhuma;
 * com tamanhos, os tamanhos controlados e não "Somente agendado"; sem tamanhos, o produto, se
 * controlado. `product` e `variants` são linhas do D1 (track_stock, made_to_order).
 */
export function trackedKeys(product, variants = []) {
  if (product.made_to_order === 1) return [];
  if (variants.length) {
    return variants.filter((variant) => variant.track_stock === 1 && variant.made_to_order !== 1)
      .map((variant) => stockKey(product.id, variant.id));
  }
  return product.track_stock === 1 ? [product.id] : [];
}

/** Apaga as linhas de estoque do produto que não são de um item controlado (em todas as lojas). */
export function keepStockStatement(env, productId, keys) {
  const variantIds = keys.map((key) => (key.includes('|') ? key.split('|')[1] : ''));
  return variantIds.length
    ? env.DB.prepare(`DELETE FROM product_stock WHERE product_id = ? AND variant_id NOT IN (${variantIds.map(() => '?').join(', ')})`)
      .bind(productId, ...variantIds)
    : env.DB.prepare('DELETE FROM product_stock WHERE product_id = ?').bind(productId);
}

/**
 * GET /api/admin/stock?unit=<id>: { items: [{ productId, variantId, quantity, countedAt }] }.
 * PUT /api/admin/stock { unitId, items: [{ productId, variantId?, quantity: número | null }] }:
 *   número grava a contagem (counted_at = agora); null apaga a linha (item controlado sem linha vale
 *   0). Produto com tamanhos é contado por tamanho; só item controlado. Tudo num batch; um item
 *   inválido recusa tudo.
 */
export async function handleStockAdmin(request, env, url, origin, cashierUnitId = '') {
  if (url.pathname !== '/api/admin/stock') return null;
  const outsideStore = () => responseJson({ error: 'O Caixa só pode acessar o estoque da própria loja.' }, 403, origin);
  if (request.method === 'GET') {
    const requested = url.searchParams.get('unit');
    if (cashierUnitId && requested !== null && requested !== cashierUnitId) return outsideStore();
    const unitId = cashierUnitId || requested || '';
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
  if (cashierUnitId && body?.unitId !== undefined && body.unitId !== cashierUnitId) return outsideStore();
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
      return responseJson({ error: `Confira as quantidades: use números inteiros de 0 a ${MAX_STOCK_QUANTITY}.` }, 400, origin);
    }
    seen.add(key);
  }
  const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(body.unitId).first();
  if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);

  const productIds = [...new Set(body.items.map((item) => item.productId))];
  const idsJson = JSON.stringify(productIds);
  const [products, variants] = await Promise.all([
    env.DB.prepare('SELECT id, name, track_stock, made_to_order FROM products WHERE id IN (SELECT value FROM json_each(?))').bind(idsJson).all(),
    env.DB.prepare('SELECT id, product_id, track_stock, made_to_order FROM product_variants WHERE product_id IN (SELECT value FROM json_each(?))').bind(idsJson).all(),
  ]);
  const existing = new Map((products.results || []).map((row) => [row.id, row]));
  const variantsOf = new Map();
  for (const row of variants.results || []) {
    if (!variantsOf.has(row.product_id)) variantsOf.set(row.product_id, []);
    variantsOf.get(row.product_id).push(row);
  }
  for (const item of body.items) {
    const product = existing.get(item.productId);
    const sizes = variantsOf.get(item.productId) || [];
    if (!product || (sizes.length ? !sizes.some((size) => size.id === item.variantId) : item.variantId != null)) {
      return responseJson({ error: 'Um produto ou tamanho mudou desde que a lista foi aberta. Atualize a página e confira.' }, 409, origin);
    }
    // Só item controlado tem estoque; "Sem controle" e "Somente agendado" não guardam quantidade.
    if (item.quantity !== null && !trackedKeys(product, sizes).includes(stockKey(item.productId, item.variantId || ''))) {
      return responseJson({ error: `"${product.name}" está como "Sem controle" ou "Somente agendado": não tem estoque.` }, 409, origin);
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
