// Mais vendidos (migration 0021): quanto saiu de cada produto e tamanho, por dia e por loja.
// A contagem entra no mesmo env.DB.batch que aprova ou cancela o pedido, condicionada ao status e ao
// status_updated_at que aquela ação gravou: nunca conta duas vezes. O "Fechar caixa" apaga os pedidos,
// mas não mexe nesta tabela.
import { NO_STORE, readJson, responseJson } from './http.mjs';
import { brasiliaToday, isValidDate } from './schedule.mjs';

export const SALES_RESET_KEY = 'sales_reset';
const MAX_REPORT_DAYS = 3700; // ~10 anos

/** Produto, tamanho, quantidade e receita de cada linha do pedido (itens iguais somados). */
export function saleRows(itemsJson) {
  let items = [];
  try { items = JSON.parse(itemsJson || '[]'); } catch { return []; }
  const rows = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item.productId !== 'string' || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
    const size = typeof item.variantName === 'string' ? item.variantName : '';
    // O nome do item com tamanho é "Produto · Tamanho"; a contagem guarda só o produto.
    const suffix = size ? ` · ${size}` : '';
    const name = String(item.name || '').endsWith(suffix) && suffix ? item.name.slice(0, -suffix.length) : String(item.name || '');
    const revenue = Number.isSafeInteger(item.lineTotalCents) ? item.lineTotalCents : (item.unitPriceCents || 0) * item.quantity;
    const key = `${item.productId}|${size}`;
    const row = rows.get(key) || { productId: item.productId, productName: name.slice(0, 160), size: size.slice(0, 40), quantity: 0, revenueCents: 0 };
    row.quantity += item.quantity;
    row.revenueCents += revenue;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** Dia da venda: a data agendada ou, sem ela, o dia da aprovação em Brasília. */
export function saleDate(order, approvedAt) {
  return order.scheduled_date || brasiliaToday(approvedAt).date;
}

/** Soma as vendas de um pedido que esta ação acabou de aprovar (status e horário conferidos no banco). */
export function countSaleStatements(env, order, approvedAt) {
  const date = saleDate(order, approvedAt);
  return saleRows(order.items).map((row) => env.DB.prepare(
    `INSERT INTO product_sales (sale_date, unit_id, product_id, product_name, size, quantity, revenue_cents)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)
     ON CONFLICT (sale_date, unit_id, product_id, size) DO UPDATE SET product_name = excluded.product_name,
       quantity = quantity + excluded.quantity, revenue_cents = revenue_cents + excluded.revenue_cents`,
  ).bind(date, order.unit_id, row.productId, row.productName, row.size, row.quantity, row.revenueCents, order.id, approvedAt));
}

/**
 * Desconta as vendas de um pedido aprovado que esta ação acabou de cancelar. Se a contagem foi zerada
 * depois da aprovação, não há o que descontar (a venda já não estava na conta).
 */
export function uncountSaleStatements(env, order, approvedAt, cancelledAt, reset = {}) {
  const resetAt = Math.max(reset.all || 0, reset.units?.[order.unit_id] || 0);
  if (resetAt && approvedAt <= resetAt) return [];
  const date = saleDate(order, approvedAt);
  return saleRows(order.items).map((row) => env.DB.prepare(
    `UPDATE product_sales SET quantity = MAX(quantity - ?, 0), revenue_cents = MAX(revenue_cents - ?, 0)
     WHERE sale_date = ? AND unit_id = ? AND product_id = ? AND size = ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
  ).bind(row.quantity, row.revenueCents, date, order.unit_id, row.productId, row.size, order.id, cancelledAt));
}

/** Quando a contagem foi zerada: { all: ms|null, units: { <loja>: ms } }. */
export async function loadSalesReset(env) {
  const row = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?').bind(SALES_RESET_KEY).first();
  try {
    const value = JSON.parse(row?.value || '{}');
    return {
      all: Number.isSafeInteger(value.all) ? value.all : null,
      units: value.units && typeof value.units === 'object' ? value.units : {},
    };
  } catch {
    return { all: null, units: {} };
  }
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** Ranking do período: produtos (com tamanhos) do mais vendido para o menos, e os parados. */
export function buildSalesReport(salesRows, products, { unitId = '', productUnits = [] } = {}) {
  const byProduct = new Map();
  const currentName = new Map(products.map((product) => [product.id, product.name]));
  for (const row of salesRows) {
    const quantity = Number(row.quantity) || 0;
    if (quantity <= 0) continue;
    const entry = byProduct.get(row.product_id) || {
      productId: row.product_id,
      name: currentName.get(row.product_id) || row.product_name,
      deleted: !currentName.has(row.product_id),
      quantity: 0,
      revenueCents: 0,
      sizes: [],
    };
    entry.quantity += quantity;
    entry.revenueCents += Number(row.revenue_cents) || 0;
    if (row.size) entry.sizes.push({ size: row.size, quantity, revenueCents: Number(row.revenue_cents) || 0 });
    byProduct.set(row.product_id, entry);
  }
  const ranking = [...byProduct.values()].sort((left, right) => right.quantity - left.quantity
    || right.revenueCents - left.revenueCents || left.name.localeCompare(right.name, 'pt-BR'));
  for (const entry of ranking) entry.sizes.sort((left, right) => right.quantity - left.quantity);
  const inUnit = new Set(productUnits.filter((row) => row.unit_id === unitId).map((row) => row.product_id));
  // Parados: disponíveis (na loja escolhida, se houver) que não venderam nada no período.
  const idle = products
    .filter((product) => product.available === 1 && !byProduct.has(product.id)
      && (!unitId || product.all_units !== 0 || inUnit.has(product.id)))
    .map((product) => ({ productId: product.id, name: product.name }))
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  return {
    ranking,
    idle,
    totalQuantity: ranking.reduce((sum, entry) => sum + entry.quantity, 0),
    totalRevenueCents: ranking.reduce((sum, entry) => sum + entry.revenueCents, 0),
  };
}

/** Rotas do painel: GET /api/admin/reports/sales e POST /api/admin/reports/sales/reset. */
export async function handleSalesAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/reports/sales' && request.method === 'GET') {
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const unitId = url.searchParams.get('unit') || '';
    if (!isValidDate(from) || !isValidDate(to) || to < from || daysBetween(from, to) > MAX_REPORT_DAYS) {
      return responseJson({ error: 'Escolha um período válido (data inicial até a final).' }, 400, origin);
    }
    if (unitId.length > 100) return responseJson({ error: 'Loja inválida.' }, 400, origin);
    const [sales, products, productUnits, reset] = await Promise.all([
      env.DB.prepare(
        `SELECT product_id, MAX(product_name) AS product_name, size, SUM(quantity) AS quantity, SUM(revenue_cents) AS revenue_cents
         FROM product_sales WHERE sale_date >= ? AND sale_date <= ? AND (? = '' OR unit_id = ?)
         GROUP BY product_id, size`,
      ).bind(from, to, unitId, unitId).all(),
      env.DB.prepare('SELECT id, name, available, all_units FROM products ORDER BY name').all(),
      unitId
        ? env.DB.prepare('SELECT product_id, unit_id FROM product_units WHERE unit_id = ?').bind(unitId).all()
        : { results: [] },
      loadSalesReset(env),
    ]);
    const report = buildSalesReport(sales.results || [], products.results || [], { unitId, productUnits: productUnits.results || [] });
    const resetAt = Math.max(reset.all || 0, unitId ? reset.units[unitId] || 0 : 0) || null;
    return responseJson({ from, to, unitId, ...report, resetAt, unitResets: reset.units }, 200, origin, NO_STORE);
  }

  if (url.pathname === '/api/admin/reports/sales/reset' && request.method === 'POST') {
    const body = await readJson(request);
    const unitId = body?.unit ?? null;
    if (unitId !== null && (typeof unitId !== 'string' || !unitId || unitId.length > 100)) {
      return responseJson({ error: 'Loja inválida.' }, 400, origin);
    }
    if (unitId) {
      const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
      if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);
    }
    const reset = await loadSalesReset(env);
    const now = Date.now();
    const next = unitId
      ? { all: reset.all, units: { ...reset.units, [unitId]: now } }
      : { all: now, units: {} };
    await env.DB.batch([
      unitId
        ? env.DB.prepare('DELETE FROM product_sales WHERE unit_id = ?').bind(unitId)
        : env.DB.prepare('DELETE FROM product_sales'),
      env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind(SALES_RESET_KEY, JSON.stringify(next)),
    ]);
    return responseJson({ ok: true, resetAt: now }, 200, origin);
  }

  return null;
}
