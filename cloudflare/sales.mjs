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

/** Receita em produtos do pedido (a mesma soma dos mais vendidos). */
function orderRevenue(rows) {
  return rows.reduce((sum, row) => sum + row.revenueCents, 0);
}

/** Soma as vendas de um pedido que esta ação acabou de aprovar (status e horário conferidos no banco). */
export function countSaleStatements(env, order, approvedAt) {
  const date = saleDate(order, approvedAt);
  const rows = saleRows(order.items);
  if (!rows.length) return [];
  // Ticket médio (0034): mais um pedido no dia e na loja, com a receita dele em produtos.
  const orderCount = env.DB.prepare(
    `INSERT INTO sales_orders (sale_date, unit_id, orders, revenue_cents)
     SELECT ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)
     ON CONFLICT (sale_date, unit_id) DO UPDATE SET orders = orders + 1, revenue_cents = revenue_cents + excluded.revenue_cents`,
  ).bind(date, order.unit_id, orderRevenue(rows), order.id, approvedAt);
  return [orderCount, ...rows.map((row) => env.DB.prepare(
    `INSERT INTO product_sales (sale_date, unit_id, product_id, product_name, size, quantity, revenue_cents)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'approved' AND status_updated_at = ?)
     ON CONFLICT (sale_date, unit_id, product_id, size) DO UPDATE SET product_name = excluded.product_name,
       quantity = quantity + excluded.quantity, revenue_cents = revenue_cents + excluded.revenue_cents`,
  ).bind(date, order.unit_id, row.productId, row.productName, row.size, row.quantity, row.revenueCents, order.id, approvedAt))];
}

/**
 * Desconta as vendas de um pedido aprovado que esta ação acabou de cancelar. Se a contagem foi zerada
 * depois da aprovação, não há o que descontar (a venda já não estava na conta).
 */
export function uncountSaleStatements(env, order, approvedAt, cancelledAt, reset = {}) {
  const resetAt = Math.max(reset.all || 0, reset.units?.[order.unit_id] || 0);
  if (resetAt && approvedAt <= resetAt) return [];
  const date = saleDate(order, approvedAt);
  const rows = saleRows(order.items);
  if (!rows.length) return [];
  // Ticket médio: pedido aprovado antes da 0034 não foi contado; o MAX(…, 0) segura o zero.
  const orderCount = env.DB.prepare(
    `UPDATE sales_orders SET orders = MAX(orders - 1, 0), revenue_cents = MAX(revenue_cents - ?, 0)
     WHERE sale_date = ? AND unit_id = ? AND orders > 0
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
  ).bind(orderRevenue(rows), date, order.unit_id, order.id, cancelledAt);
  return [orderCount, ...rows.map((row) => env.DB.prepare(
    `UPDATE product_sales SET quantity = MAX(quantity - ?, 0), revenue_cents = MAX(revenue_cents - ?, 0)
     WHERE sale_date = ? AND unit_id = ? AND product_id = ? AND size = ?
       AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled' AND status_updated_at = ?)`,
  ).bind(row.quantity, row.revenueCents, date, order.unit_id, row.productId, row.size, order.id, cancelledAt))];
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
    .map((product) => ({
      productId: product.id,
      name: product.name,
      ...(Number.isSafeInteger(product.price_cents) ? { priceCents: product.price_cents } : {}),
    }))
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  return {
    ranking,
    idle,
    totalQuantity: ranking.reduce((sum, entry) => sum + entry.quantity, 0),
    totalRevenueCents: ranking.reduce((sum, entry) => sum + entry.revenueCents, 0),
  };
}

/** Mais de 62 dias: o gráfico "por dia" passa a ser por mês. */
export const DAILY_MAX_DAYS = 62;

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/**
 * Vendas por dia (até 62 dias) ou por mês, com os dias ou meses sem venda zerados:
 * [{ key: 'AAAA-MM-DD' | 'AAAA-MM', quantity, revenueCents }].
 */
export function salesTimeline(dailyRows, from, to) {
  const monthly = daysBetween(from, to) + 1 > DAILY_MAX_DAYS;
  const buckets = new Map();
  if (monthly) {
    for (let month = from.slice(0, 7); month <= to.slice(0, 7);) {
      buckets.set(month, { key: month, quantity: 0, revenueCents: 0 });
      const [year, number] = month.split('-').map(Number);
      month = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
    }
  } else {
    for (let day = from; day <= to; day = addDays(day, 1)) buckets.set(day, { key: day, quantity: 0, revenueCents: 0 });
  }
  for (const row of dailyRows) {
    const bucket = buckets.get(monthly ? String(row.sale_date).slice(0, 7) : row.sale_date);
    if (!bucket) continue;
    bucket.quantity += Number(row.quantity) || 0;
    bucket.revenueCents += Number(row.revenue_cents) || 0;
  }
  return { unit: monthly ? 'month' : 'day', rows: [...buckets.values()] };
}

/**
 * Ticket médio (0034): pedidos e receita em produtos no período, por dia (ou mês) e por loja.
 * { orders, revenueCents, unit, rows: [{ key, orders, revenueCents }], byUnit: [{ unitId, name, orders, revenueCents }] }.
 * Os dias ou meses sem pedido ficam com zero; o painel divide receita por pedidos.
 */
export function salesTickets(dailyRows, unitRows, from, to, unitName = new Map()) {
  const base = salesTimeline([], from, to);
  const buckets = new Map(base.rows.map((row) => [row.key, { key: row.key, orders: 0, revenueCents: 0 }]));
  let orders = 0;
  let revenueCents = 0;
  // Os dias com pedido (sem os zerados): o painel agrupa por dia, semana ou mês sem pedir de novo.
  const days = [];
  for (const row of dailyRows) {
    const count = Number(row.orders) || 0;
    const revenue = Number(row.revenue_cents) || 0;
    if (count > 0 && isValidDate(row.sale_date) && row.sale_date >= from && row.sale_date <= to) {
      days.push({ date: row.sale_date, orders: count, revenueCents: revenue });
    }
    const bucket = buckets.get(base.unit === 'month' ? String(row.sale_date).slice(0, 7) : row.sale_date);
    if (!bucket || count <= 0) continue;
    bucket.orders += count;
    bucket.revenueCents += revenue;
    orders += count;
    revenueCents += revenue;
  }
  return {
    orders,
    revenueCents,
    unit: base.unit,
    rows: [...buckets.values()],
    days: days.sort((left, right) => left.date.localeCompare(right.date)),
    byUnit: unitRows
      .map((row) => ({ unitId: row.unit_id, name: unitName.get(row.unit_id) || 'Loja apagada', orders: Number(row.orders) || 0, revenueCents: Number(row.revenue_cents) || 0 }))
      .filter((row) => row.orders > 0)
      .sort((left, right) => right.revenueCents * left.orders - left.revenueCents * right.orders || left.name.localeCompare(right.name, 'pt-BR')),
  };
}

/** Receita e quantidade por categoria (a categoria de hoje do produto; apagado = "Sem categoria"). Anota `category` em cada item do ranking. */
export function salesByCategory(ranking, products, categories) {
  const categoryOf = new Map(products.map((product) => [product.id, product.category_id]));
  const nameOf = new Map(categories.map((category) => [category.id, category.name]));
  const groups = new Map();
  for (const entry of ranking) {
    const name = nameOf.get(categoryOf.get(entry.productId)) || 'Sem categoria';
    entry.category = name; // a aba Ranking do Google Planilhas mostra a categoria
    const group = groups.get(name) || { name, quantity: 0, revenueCents: 0 };
    group.quantity += entry.quantity;
    group.revenueCents += entry.revenueCents;
    groups.set(name, group);
  }
  return [...groups.values()].sort((left, right) => right.revenueCents - left.revenueCents || left.name.localeCompare(right.name, 'pt-BR'));
}

/**
 * Vendas por dia da semana (0 = domingo … 6 = sábado), a partir das linhas por data:
 * [{ weekday, quantity, revenueCents, days }] (`days` = dias com venda). Sem migration: vem de sale_date.
 */
export function salesByWeekday(dailyRows) {
  const rows = Array.from({ length: 7 }, (_unused, weekday) => ({ weekday, quantity: 0, revenueCents: 0, days: 0 }));
  for (const row of dailyRows) {
    if (!isValidDate(row.sale_date)) continue;
    const quantity = Number(row.quantity) || 0;
    if (quantity <= 0) continue;
    const day = rows[new Date(`${row.sale_date}T12:00:00Z`).getUTCDay()];
    day.quantity += quantity;
    day.revenueCents += Number(row.revenue_cents) || 0;
    day.days += 1;
  }
  return rows;
}

/** Anota a categoria de hoje em cada produto parado (apagada = "Sem categoria"). */
function annotateIdleCategories(idle, products, categories) {
  const categoryOf = new Map(products.map((product) => [product.id, product.category_id]));
  const nameOf = new Map(categories.map((category) => [category.id, category.name]));
  for (const entry of idle) entry.category = nameOf.get(categoryOf.get(entry.productId)) || 'Sem categoria';
}

/** O relatório completo de um período e loja (o painel e o Google Planilhas usam o mesmo). */
export async function loadSalesReport(env, { from, to, unitId = '' }) {
  const range = [from, to, unitId, unitId];
  const where = "FROM product_sales WHERE sale_date >= ? AND sale_date <= ? AND (? = '' OR unit_id = ?)";
  const orderWhere = "FROM sales_orders WHERE sale_date >= ? AND sale_date <= ? AND (? = '' OR unit_id = ?)";
  const [sales, daily, perUnit, products, categories, units, productUnits, reset, ordersDaily, ordersPerUnit] = await Promise.all([
    env.DB.prepare(
      `SELECT product_id, MAX(product_name) AS product_name, size, SUM(quantity) AS quantity, SUM(revenue_cents) AS revenue_cents
       ${where} GROUP BY product_id, size`,
    ).bind(...range).all(),
    env.DB.prepare(`SELECT sale_date, SUM(quantity) AS quantity, SUM(revenue_cents) AS revenue_cents ${where} GROUP BY sale_date`).bind(...range).all(),
    env.DB.prepare(`SELECT unit_id, SUM(quantity) AS quantity, SUM(revenue_cents) AS revenue_cents ${where} GROUP BY unit_id`).bind(...range).all(),
    env.DB.prepare('SELECT id, name, available, all_units, category_id, price_cents FROM products ORDER BY name').all(),
    env.DB.prepare('SELECT id, name FROM categories').all(),
    env.DB.prepare('SELECT id, name FROM units').all(),
    unitId
      ? env.DB.prepare('SELECT product_id, unit_id FROM product_units WHERE unit_id = ?').bind(unitId).all()
      : { results: [] },
    loadSalesReset(env),
    env.DB.prepare(`SELECT sale_date, SUM(orders) AS orders, SUM(revenue_cents) AS revenue_cents ${orderWhere} GROUP BY sale_date`).bind(...range).all(),
    env.DB.prepare(`SELECT unit_id, SUM(orders) AS orders, SUM(revenue_cents) AS revenue_cents ${orderWhere} GROUP BY unit_id`).bind(...range).all(),
  ]);
  const productRows = products.results || [];
  const report = buildSalesReport(sales.results || [], productRows, { unitId, productUnits: productUnits.results || [] });
  annotateIdleCategories(report.idle, productRows, categories.results || []);
  const unitName = new Map((units.results || []).map((unit) => [unit.id, unit.name]));
  const resetAt = Math.max(reset.all || 0, unitId ? reset.units[unitId] || 0 : 0) || null;
  return {
    from,
    to,
    unitId,
    unitName: unitId ? unitName.get(unitId) || 'Loja' : 'Todas as lojas',
    unitMissing: Boolean(unitId && !unitName.has(unitId)),
    ...report,
    timeline: salesTimeline(daily.results || [], from, to),
    byWeekday: salesByWeekday(daily.results || []),
    byCategory: salesByCategory(report.ranking, productRows, categories.results || []),
    byUnit: (perUnit.results || [])
      .map((row) => ({ unitId: row.unit_id, name: unitName.get(row.unit_id) || 'Loja apagada', quantity: Number(row.quantity) || 0, revenueCents: Number(row.revenue_cents) || 0 }))
      .filter((row) => row.quantity > 0)
      .sort((left, right) => right.revenueCents - left.revenueCents),
    tickets: salesTickets(ordersDaily.results || [], ordersPerUnit.results || [], from, to, unitName),
    resetAt,
    unitResets: unitId ? (reset.units[unitId] ? { [unitId]: reset.units[unitId] } : {}) : reset.units,
  };
}

/** Período e loja de uma consulta ({from, to, unit}); `error` quando não fazem sentido. */
export function salesQuery({ from = '', to = '', unit = '' } = {}) {
  if (!isValidDate(from) || !isValidDate(to) || to < from || daysBetween(from, to) > MAX_REPORT_DAYS) {
    return { error: 'Escolha um período válido (data inicial até a final).' };
  }
  if (typeof unit !== 'string' || unit.length > 100) return { error: 'Loja inválida.' };
  return { from, to, unitId: unit };
}

/** Rotas do painel: GET /api/admin/reports/sales e POST /api/admin/reports/sales/reset. */
export async function handleSalesAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/reports/sales' && request.method === 'GET') {
    const query = salesQuery({
      from: url.searchParams.get('from') || '', to: url.searchParams.get('to') || '', unit: url.searchParams.get('unit') || '',
    });
    if (query.error) return responseJson({ error: query.error }, 400, origin);
    return responseJson(await loadSalesReport(env, query), 200, origin, NO_STORE);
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
      unitId
        ? env.DB.prepare('DELETE FROM sales_orders WHERE unit_id = ?').bind(unitId)
        : env.DB.prepare('DELETE FROM sales_orders'),
      env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind(SALES_RESET_KEY, JSON.stringify(next)),
    ]);
    return responseJson({ ok: true, resetAt: now }, 200, origin);
  }

  return null;
}
