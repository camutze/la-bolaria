import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import realWorker from '../cloudflare/worker.mjs';
import { createSession, readSession } from '../cloudflare/auth.mjs';

// Na Cloudflare toda requisição traz o CF-Connecting-IP; sem ele, o Worker recusa login, pedidos e
// cupons (docs/SEGURANCA.md, S10). Os testes simulam um visitante fixo; quem quiser outro IP, ou
// nenhum, chama realWorker.fetch.
const TEST_CLIENT_IP = '203.0.113.10';
const worker = {
  ...realWorker,
  fetch(request, env, ctx) {
    if (!request.headers.has('CF-Connecting-IP')) {
      const headers = new Headers(request.headers);
      headers.set('CF-Connecting-IP', TEST_CLIENT_IP);
      request = new Request(request, { headers });
    }
    return realWorker.fetch(request, env, ctx);
  },
};
import { DRIVE_PHOTOS_PER_RUN, runDriveBackup, runScheduledBackup } from '../cloudflare/drive-backup.mjs';
import { closingDrivePath, uniqueClosingName } from '../cloudflare/drive-closing.mjs';
import {
  AUTO_CLOSING_CRON, handleClosingStatusAdmin, MAX_AUTO_ORDERS, nextAutoClosingUnit, runAutoClosing,
} from '../cloudflare/register-closing.mjs';
import { loadClosingState } from '../cloudflare/register-closing-state.mjs';
import { salesSheetRequests, salesSheetTables } from '../cloudflare/google-sheets.mjs';
import { salesByWeekday } from '../cloudflare/sales.mjs';
import { buildXlsx, closingWorkbookSheets, salesWorkbookSheets, xlsxFormula } from '../public/script/xlsx.mjs';
import { readXlsx } from './helpers/read-xlsx.mjs';
import { decryptToken, encryptToken, readConnectState } from '../cloudflare/google.mjs';
import {
  createPublicCode, progressError, shortReceiptExpiresAt, validPublicCode,
} from '../cloudflare/order-tracking.mjs';
import { addDays as addScheduleDays, brasiliaToday as brasiliaTodayDate } from '../cloudflare/schedule.mjs';
import { validUnitSlug } from '../cloudflare/units.mjs';

class MockDatabase {
  constructor(recentLoginAttempts = 0) {
    this.recentLoginAttempts = recentLoginAttempts;
    this.batchLength = 0;
    this.units = [];
    this.categories = [];
    this.products = [];
    this.variants = [];
    this.productUnits = [];
    this.productSales = [];
    this.salesOrders = [];
    this.productStock = [];
    this.orders = [];
    this.orderRateLimits = [];
    this.settings = [];
    this.coupons = [];
    this.promotions = [];
    this.batchQueries = [];
    this.batchStatements = [];
    this.lastBindings = [];
    this.linkedGoogleAdmin = null;
    this.adminTotp = { session_version: 1 };
    this.googleConnection = null;
    this.revokedSessions = [];
  }

  prepare(query) {
    const database = this;
    let values = [];
    return {
      query,
      bind(...bindings) {
        values = bindings;
        return this;
      },
      get boundValues() {
        return values;
      },
      async all() {
        // Complementos (0035): produtos de categoria "só com um bolo na sacola".
        if (query.startsWith('SELECT p.id, c.requires_cake, c.counts_as_cake FROM products p JOIN categories c')) {
          const categories = new Map(database.categories.map((category) => [category.id, category]));
          return { results: database.products.filter((product) => values.includes(product.id)).map((product) => {
            const category = categories.get(product.category_id) || {};
            return { id: product.id, requires_cake: category.requires_cake ?? 0, counts_as_cake: category.counts_as_cake ?? 1 };
          }) };
        }
        // Fechamento automático (register-closing.mjs): decididos, fora as encomendas de hoje em diante.
        if (query.startsWith('SELECT unit_id, COUNT(*) AS n FROM orders')) {
          const counts = new Map();
          for (const order of database.orders) {
            if (order.status === 'pending' || (order.status === 'approved' && order.scheduled_date && order.scheduled_date >= values[0])) continue;
            counts.set(order.unit_id, (counts.get(order.unit_id) || 0) + 1);
          }
          return { results: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([unit_id, n]) => ({ unit_id, n })) };
        }
        if (query.includes('units.slug AS unit_slug') && query.includes('WHERE orders.unit_id = ?')) {
          const [unitId, today] = values;
          const limit = Number(/LIMIT (\d+)/.exec(query)[1]);
          return {
            results: database.orders
              .filter((order) => order.unit_id === unitId && order.status !== 'pending'
                && !(order.status === 'approved' && order.scheduled_date && order.scheduled_date >= today))
              .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id))
              .slice(0, limit)
              .map((order) => ({ ...order, ...database.unitColumns(order) })),
          };
        }
        if (query.includes('LEFT JOIN unit_cashiers')) return { results: database.units };
        if (query.includes('FROM product_units WHERE unit_id = ?')) {
          const [unitId, ...ids] = values;
          return { results: database.productUnits.filter((row) => row.unit_id === unitId && (!ids.length || ids.includes(row.product_id))) };
        }
        if (query.includes('FROM sales_orders WHERE sale_date >= ?')) {
          const [from, to, unitId] = values;
          const field = query.endsWith('sale_date') ? 'sale_date' : 'unit_id';
          const groups = new Map();
          for (const row of database.salesOrders) {
            if (row.sale_date < from || row.sale_date > to || (unitId && row.unit_id !== unitId)) continue;
            const group = groups.get(row[field]) || { [field]: row[field], orders: 0, revenue_cents: 0 };
            group.orders += row.orders;
            group.revenue_cents += row.revenue_cents;
            groups.set(row[field], group);
          }
          return { results: [...groups.values()] };
        }
        if (query.includes('FROM sales_orders')) return { results: [...database.salesOrders] };
        if (query.includes('FROM product_sales WHERE sale_date >= ?') && /GROUP BY (sale_date|unit_id)$/.test(query)) {
          const [from, to, unitId] = values;
          const field = query.endsWith('sale_date') ? 'sale_date' : 'unit_id';
          const groups = new Map();
          for (const row of database.productSales) {
            if (row.sale_date < from || row.sale_date > to || (unitId && row.unit_id !== unitId)) continue;
            const group = groups.get(row[field]) || { [field]: row[field], quantity: 0, revenue_cents: 0 };
            group.quantity += row.quantity;
            group.revenue_cents += row.revenue_cents;
            groups.set(row[field], group);
          }
          return { results: [...groups.values()] };
        }
        if (query.includes('FROM product_sales WHERE sale_date >= ?')) {
          const [from, to, unitId] = values;
          const groups = new Map();
          for (const row of database.productSales) {
            if (row.sale_date < from || row.sale_date > to || (unitId && row.unit_id !== unitId)) continue;
            const key = `${row.product_id}|${row.size}`;
            const group = groups.get(key) || { product_id: row.product_id, product_name: row.product_name, size: row.size, quantity: 0, revenue_cents: 0 };
            group.quantity += row.quantity;
            group.revenue_cents += row.revenue_cents;
            groups.set(key, group);
          }
          return { results: [...groups.values()] };
        }
        if (query.includes('FROM product_sales')) return { results: [...database.productSales] };
        if (query.startsWith('SELECT product_id, variant_id, quantity FROM product_stock WHERE unit_id = ?')
          || query.startsWith('SELECT product_id, variant_id, quantity, counted_at FROM product_stock WHERE unit_id = ?')) {
          return { results: database.productStock.filter((row) => row.unit_id === values[0]) };
        }
        if (query.includes('FROM product_stock')) return { results: [...database.productStock] };
        if (query.includes('FROM product_units')) return { results: [...database.productUnits] };
        if (query.includes('FROM promotions')) {
          const rows = query.includes('WHERE active = 1')
            ? database.promotions.filter((item) => item.active === 1 && (item.ends_at == null || item.ends_at > values[0]))
            : [...database.promotions];
          return { results: rows.sort((left, right) => (query.includes('DESC') ? -1 : 1) * (left.created_at - right.created_at)) };
        }
        // Antes dos pedidos: a lista de cupons tem "FROM orders" numa subconsulta.
        if (query.includes('FROM coupons')) {
          return {
            results: [...database.coupons]
              .sort((left, right) => right.created_at - left.created_at)
              .map((coupon) => ({ ...coupon, pending_count: database.pendingCouponCount(coupon.code) })),
          };
        }
        if (query.includes('GROUP BY scheduled_date, scheduled_slot')) {
          const [unitId, fromDate, toDate] = values;
          const counts = new Map();
          for (const order of database.orders) {
            if (order.unit_id !== unitId || !['pending', 'approved'].includes(order.status)
              || !order.scheduled_date || order.scheduled_date < fromDate || order.scheduled_date > toDate) continue;
            const key = `${order.scheduled_date}|${order.scheduled_slot}`;
            counts.set(key, (counts.get(key) || 0) + 1);
          }
          return {
            results: [...counts].map(([key, n]) => {
              const [scheduled_date, scheduled_slot] = key.split('|');
              return { scheduled_date, scheduled_slot, n };
            }),
          };
        }
        if (query.startsWith('WITH next_close(at)')) {
          const [now, start, end, today, unitId] = values;
          const closedAt = database.orders.reduce((next, order) =>
            order.closed_at >= start && order.closed_at <= end ? Math.max(next, order.closed_at + 1) : next, now);
          const orders = database.orders.filter((order) => order.status !== 'pending'
            && !(order.status === 'approved' && order.scheduled_date && order.scheduled_date > today)
            && (!unitId || order.unit_id === unitId));
          for (const order of orders) order.closed_at = closedAt;
          return { results: orders.map((order) => ({ ...order, ...database.unitColumns(order) })) };
        }
        if (query.startsWith("SELECT COUNT(*) AS count FROM orders WHERE status = 'pending'")) {
          const count = database.orders.filter((order) => order.status === 'pending'
            && (!values[0] || order.unit_id === values[0])).length;
          return { results: [{ count }] };
        }
        if (query.includes('FROM units')) return { results: database.units };
        if (query.includes('FROM categories')) return { results: database.categories };
        if (query.includes('FROM product_variants WHERE made_to_order = 1 AND id IN')) {
          return { results: database.variants.filter((variant) => variant.made_to_order === 1 && values.includes(variant.id)) };
        }
        if (query.includes('FROM product_variants WHERE product_id = ?')) {
          return { results: database.variants.filter((variant) => variant.product_id === values[0]).map((variant) => ({ ...variant })) };
        }
        if (query.includes('FROM product_variants')) {
          const ids = query.includes('product_id IN (SELECT value FROM json_each(?))') ? JSON.parse(values[0]) : values;
          return {
            results: database.variants.filter((variant) =>
              !query.includes('product_id IN') || ids.includes(variant.product_id)),
          };
        }
        if (query.startsWith('SELECT id, image_key FROM products WHERE expires_on IS NOT NULL AND expires_on < ?')) {
          const [today, limit] = values;
          return {
            results: database.products
              .filter((product) => typeof product.expires_on === 'string' && product.expires_on < today)
              .sort((left, right) => left.expires_on.localeCompare(right.expires_on) || left.id.localeCompare(right.id))
              .slice(0, limit)
              .map(({ id, image_key = null }) => ({ id, image_key })),
          };
        }
        if (query.startsWith('SELECT image_key FROM products WHERE image_key IN')) {
          const keys = new Set(JSON.parse(values[0]));
          return { results: database.products.filter((product) => keys.has(product.image_key)).map(({ image_key }) => ({ image_key })) };
        }
        if (query.includes('FROM products WHERE id IN')) {
          const ids = query.includes('json_each(?)') ? JSON.parse(values[0]) : values;
          return { results: database.products.filter((product) => ids.includes(product.id)) };
        }
        if (query.includes('FROM products')) return { results: database.products };
        if (query.includes('FROM orders') && query.includes('WHERE orders.closed_at = ?')) {
          return {
            results: database.orders
              .filter((order) => order.closed_at === values[0])
              .sort((left, right) => left.created_at - right.created_at)
              .map((order) => ({
                ...order,
                unit_name: database.units.find((unit) => unit.id === order.unit_id)?.name || '',
                unit_schedule_config: database.units.find((unit) => unit.id === order.unit_id)?.schedule_config,
              })),
          };
        }
        if (query.includes('FROM orders') && query.includes('orders.scheduled_date >= ?')) {
          return {
            results: database.orders
              .filter((order) => ['pending', 'approved'].includes(order.status) && order.scheduled_date
                && order.scheduled_date >= values[0])
              .sort((left, right) => left.scheduled_date.localeCompare(right.scheduled_date)
                || left.scheduled_slot.localeCompare(right.scheduled_slot) || left.created_at - right.created_at)
              .map((order) => {
                const unit = database.units.find((item) => item.id === order.unit_id);
                return { ...order, unit_name: unit?.name || '', unit_schedule_config: unit?.schedule_config };
              }),
          };
        }
        if (query.includes('FROM orders') && query.includes("orders.progress <> 'delivered'")) {
          // Em andamento: aprovados, sem fechamento, não entregues, de hoje ou sem data.
          return {
            results: database.orders
              .filter((order) => order.status === 'approved' && !order.closed_at && order.progress !== 'delivered'
                && (!order.scheduled_date || order.scheduled_date <= values[0]))
              .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id))
              .map((order) => ({ ...order, ...database.unitColumns(order) })),
          };
        }
        if (query.includes('FROM orders') && query.includes('JOIN units')) {
          const history = query.includes("orders.status IN ('approved'");
          return {
            results: database.orders
              .filter((order) => history ? order.status !== 'pending' && !order.closed_at : order.status === 'pending')
              .sort((left, right) => right.created_at - left.created_at || right.id.localeCompare(left.id))
              .slice(0, 100)
              .map((order) => ({
                ...order,
                unit_name: database.units.find((unit) => unit.id === order.unit_id)?.name || '',
                unit_schedule_config: database.units.find((unit) => unit.id === order.unit_id)?.schedule_config,
              })),
          };
        }
        if (query.includes('FROM orders')) return { results: database.orders };
        if (query.includes('FROM admin_settings')) return { results: database.settings };
        return { results: [] };
      },
      async first() {
        if (query.includes('FROM google_connection')) return database.googleConnection;
        if (query.includes('FROM promotions WHERE id = ?')) {
          return database.promotions.find((item) => item.id === values[0]) || null;
        }
        if (query.includes('FROM units WHERE slug = ?')) {
          return database.units.find((unit) => unit.slug === values[0]) || null;
        }
        if (query.includes('FROM units WHERE id = ?')) {
          return database.units.find((unit) => unit.id === values[0]) || null;
        }
        if (query.includes("FROM orders WHERE status = 'pending'")) {
          return { count: database.orders.filter((order) => order.status === 'pending').length };
        }
        if (query.includes('FROM orders JOIN units') && query.includes('WHERE orders.id = ?')) {
          const order = database.orders.find((item) => item.id === values[0]);
          const unit = order && database.units.find((item) => item.id === order.unit_id);
          return order && unit ? { ...order, unit_name: unit.name, unit_schedule_config: unit.schedule_config } : null;
        }
        if (query.includes('FROM orders JOIN units') && query.includes('WHERE orders.public_code = ?')) {
          const order = database.orders.find((item) => item.public_code && item.public_code === values[0]);
          return order ? { ...order, ...database.unitColumns(order) } : null;
        }
        if (query.includes('FROM orders WHERE public_code = ?')) {
          const order = database.orders.find((item) => item.public_code && item.public_code === values[0]);
          return order ? { id: order.id } : null;
        }
        if (query.startsWith('SELECT p.all_units AS allUnits,')) {
          const [unitId, , productId] = values;
          const product = database.products.find((item) => item.id === productId);
          if (!product) return null;
          return {
            allUnits: product.all_units ?? 1,
            mine: database.productUnits.some((row) => row.product_id === productId && row.unit_id === unitId) ? 1 : 0,
            others: database.productUnits.some((row) => row.product_id === productId && row.unit_id !== unitId) ? 1 : 0,
          };
        }
        if (query.startsWith('SELECT 1 AS used FROM products WHERE image_key = ? LIMIT 1')) {
          return database.products.some((product) => product.image_key === values[0]) ? { used: 1 } : null;
        }
        if (query.startsWith('SELECT image_key FROM products WHERE id = ?')
          || query.startsWith('SELECT image_key, track_stock FROM products WHERE id = ?')) {
          const product = database.products.find((item) => item.id === values[0]);
          return product ? { image_key: product.image_key ?? null, track_stock: product.track_stock ?? 0 } : null;
        }
        if (query.startsWith('SELECT id, made_to_order, track_stock, available FROM products WHERE id = ?')) {
          const product = database.products.find((item) => item.id === values[0]);
          return product ? { id: product.id, made_to_order: product.made_to_order ?? 0, track_stock: product.track_stock ?? 0, available: product.available ?? 1 } : null;
        }
        if (query.includes('FROM orders WHERE id = ?')) {
          const order = database.orders.find((item) => item.id === values[0]);
          return order ? { ...order } : null;
        }
        if (query.startsWith('SELECT value FROM admin_settings WHERE key = ?')) {
          const setting = database.settings.find((item) => item.key === values[0]);
          return setting ? { value: setting.value } : null;
        }
        if (query.includes('INSERT INTO units')) {
          if (database.units.some((unit) => unit.slug === values[2])) return null;
          const unit = {
            id: values[0],
            name: values[1],
            slug: values[2],
            whatsapp: '',
            location_url: '',
            instagram_url: '',
            delivery99_url: '',
            ifood_url: '',
            yooga_url: '',
            facebook_url: '',
            review_url: '',
            link_order: '[]',
          };
          database.units.push(unit);
          return { id: unit.id, slug: unit.slug };
        }
        if (query.includes('login_attempts')) return { count: database.recentLoginAttempts };
        if (query.includes('order_rate_limits')) {
          const cutoff = values[1];
          return {
            count: database.orderRateLimits.filter((attempt) =>
              attempt.ip_hash === values[0] && attempt.attempted_at > cutoff).length,
          };
        }
        if (query.includes('FROM coupons') && query.includes('WHERE coupons.')) {
          const field = query.includes('WHERE coupons.code = ?') ? 'code' : 'id';
          const coupon = database.coupons.find((item) => item[field] === values[0]);
          return coupon ? { ...coupon, pending_count: database.pendingCouponCount(coupon.code) } : null;
        }
        if (query.includes('FROM admin_google_account')) return database.linkedGoogleAdmin;
        if (query.includes('FROM admin_totp')) return database.adminTotp;
        if (query.startsWith('SELECT 1 AS revoked FROM revoked_sessions WHERE jti = ?')) {
          return database.revokedSessions.some((row) => row.jti === values[0]) ? { revoked: 1 } : null;
        }
        return null;
      },
      async run() {
        database.lastBindings = values;
        if (query === 'UPDATE categories SET counts_as_cake = ? WHERE id = ?') {
          const category = database.categories.find((item) => item.id === values[1]);
          if (category) category.counts_as_cake = values[0];
          return { meta: { changes: category ? 1 : 0 } };
        }
        if (query === 'UPDATE categories SET requires_cake = ? WHERE id = ?') {
          const category = database.categories.find((item) => item.id === values[1]);
          if (category) category.requires_cake = values[0];
          return { meta: { changes: category ? 1 : 0 } };
        }
        // Estoque: baixa na aprovação e devolve no cancelamento, só se o pedido bate.
        if (query.startsWith('UPDATE product_stock SET quantity = MAX(quantity - ?, 0)')) {
          const [quantity, unit_id, product_id, variant_id, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          const row = database.productStock.find((item) => item.unit_id === unit_id && item.product_id === product_id && item.variant_id === variant_id);
          if (!order || order.status !== 'approved' || order.status_updated_at !== at || !row) return { meta: { changes: 0 } };
          row.quantity = Math.max(row.quantity - quantity, 0);
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE product_stock SET quantity = MIN(quantity + ?')) {
          const [quantity, unit_id, product_id, variant_id, approvedAt, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          const row = database.productStock.find((item) => item.unit_id === unit_id && item.product_id === product_id && item.variant_id === variant_id);
          if (!order || order.status !== 'cancelled' || order.status_updated_at !== at || !row || !(row.counted_at < approvedAt)) {
            return { meta: { changes: 0 } };
          }
          row.quantity = Math.min(row.quantity + quantity, 99999);
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) VALUES')) {
          const [unit_id, product_id, variant_id, quantity, counted_at] = values;
          const row = database.productStock.find((item) => item.unit_id === unit_id && item.product_id === product_id && item.variant_id === variant_id);
          if (row) Object.assign(row, { quantity, counted_at });
          else database.productStock.push({ unit_id, product_id, variant_id, quantity, counted_at });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('DELETE FROM products WHERE id IN (SELECT value FROM json_each(?))')) {
          const ids = new Set(JSON.parse(values[0]));
          const before = database.products.length;
          database.products = database.products.filter((item) => !ids.has(item.id));
          return { meta: { changes: before - database.products.length } };
        }
        // Caixas "Sem controle" e "Somente agendado" (I13) e a limpeza do estoque de quem não é controlado.
        if (query.startsWith('UPDATE products SET track_stock = ?, made_to_order = ?, available = ? WHERE id = ?')) {
          const product = database.products.find((item) => item.id === values[3]);
          if (!product) return { meta: { changes: 0 } };
          [product.track_stock, product.made_to_order, product.available] = values;
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE product_variants SET track_stock = ?, made_to_order = ?, available = ? WHERE id = ? AND product_id = ?')) {
          const variant = database.variants.find((item) => item.id === values[3] && item.product_id === values[4]);
          if (!variant) return { meta: { changes: 0 } };
          [variant.track_stock, variant.made_to_order, variant.available] = values;
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('DELETE FROM product_stock WHERE product_id = ?')) {
          const [product_id, ...keep] = values;
          const before = database.productStock.length;
          database.productStock = database.productStock.filter((item) => item.product_id !== product_id
            || (query.includes('NOT IN') && keep.includes(item.variant_id)));
          return { meta: { changes: before - database.productStock.length } };
        }
        if (query.startsWith('DELETE FROM product_stock WHERE unit_id = ? AND product_id = ?')) {
          const [unit_id, product_id, variant_id] = values;
          const before = database.productStock.length;
          database.productStock = database.productStock.filter((item) => !(item.unit_id === unit_id && item.product_id === product_id && item.variant_id === variant_id));
          return { meta: { changes: before - database.productStock.length } };
        }
        // Ticket médio: um pedido a mais (ou a menos) no dia e na loja, só se o pedido bate.
        if (query.startsWith('INSERT INTO sales_orders (sale_date, unit_id, orders, revenue_cents)\n')) {
          const [sale_date, unit_id, revenue_cents, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          if (!order || order.status !== 'approved' || order.status_updated_at !== at) return { meta: { changes: 0 } };
          const row = database.salesOrders.find((item) => item.sale_date === sale_date && item.unit_id === unit_id);
          if (row) {
            row.orders += 1;
            row.revenue_cents += revenue_cents;
          } else {
            database.salesOrders.push({ sale_date, unit_id, orders: 1, revenue_cents });
          }
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE sales_orders')) {
          const [revenue, sale_date, unit_id, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          if (!order || order.status !== 'cancelled' || order.status_updated_at !== at) return { meta: { changes: 0 } };
          const row = database.salesOrders.find((item) => item.sale_date === sale_date && item.unit_id === unit_id && item.orders > 0);
          if (!row) return { meta: { changes: 0 } };
          row.orders -= 1;
          row.revenue_cents = Math.max(row.revenue_cents - revenue, 0);
          return { meta: { changes: 1 } };
        }
        // Mais vendidos: soma na aprovação e desconta no cancelamento, só se o pedido bate.
        if (query.startsWith('INSERT INTO product_sales')) {
          const [sale_date, unit_id, product_id, product_name, size, quantity, revenue_cents, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          if (!order || order.status !== 'approved' || order.status_updated_at !== at) return { meta: { changes: 0 } };
          const row = database.productSales.find((item) => item.sale_date === sale_date && item.unit_id === unit_id
            && item.product_id === product_id && item.size === size);
          if (row) {
            row.product_name = product_name;
            row.quantity += quantity;
            row.revenue_cents += revenue_cents;
          } else {
            database.productSales.push({ sale_date, unit_id, product_id, product_name, size, quantity, revenue_cents });
          }
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE product_sales')) {
          const [quantity, revenue, sale_date, unit_id, product_id, size, orderId, at] = values;
          const order = database.orders.find((item) => item.id === orderId);
          if (!order || order.status !== 'cancelled' || order.status_updated_at !== at) return { meta: { changes: 0 } };
          const row = database.productSales.find((item) => item.sale_date === sale_date && item.unit_id === unit_id
            && item.product_id === product_id && item.size === size);
          if (!row) return { meta: { changes: 0 } };
          row.quantity = Math.max(row.quantity - quantity, 0);
          row.revenue_cents = Math.max(row.revenue_cents - revenue, 0);
          return { meta: { changes: 1 } };
        }
        // Google: SET genérico ("col = ?" ou "col = NULL", na ordem dos valores).
        const assignSet = (target) => {
          let index = 0;
          const set = query.slice(query.indexOf(' SET ') + 5, query.indexOf(' WHERE '));
          for (const part of set.split(',')) {
            const [column, value] = part.split('=').map((text) => text.trim());
            target[column] = value === '?' ? values[index++] : null;
          }
        };
        if (query.startsWith('INSERT INTO google_connection')) {
          const [google_sub, email, refresh_token, scopes, connected_at, updated_at] = values;
          database.googleConnection = {
            calendar_enabled: 1, drive_weekdays: '[1,4]', drive_folder_id: null, last_backup_at: null,
            ...database.googleConnection, id: 1, google_sub, email, refresh_token, scopes, token_error: null, connected_at, updated_at,
          };
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE google_connection')) {
          if (database.googleConnection) assignSet(database.googleConnection);
          return { meta: { changes: database.googleConnection ? 1 : 0 } };
        }
        if (query.startsWith('DELETE FROM google_connection')) {
          database.googleConnection = null;
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE orders SET calendar_')) {
          const order = database.orders.find((item) => item.id === values.at(-1));
          if (order) assignSet(order);
          return { meta: { changes: order ? 1 : 0 } };
        }
        if (query.startsWith('UPDATE units SET schedule_config = ? WHERE id = ?')) {
          const unit = database.units.find((item) => item.id === values[1]);
          if (!unit) return { meta: { changes: 0 } };
          // "Fechar a loja hoje": só se a agenda não mudou desde a leitura.
          if (query.includes('COALESCE(schedule_config') && (unit.schedule_config ?? '') !== values[2]) return { meta: { changes: 0 } };
          unit.schedule_config = values[0];
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE units SET whatsapp = ?')) {
          const unit = database.units.find((item) => item.id === values.at(-1));
          if (!unit) return { meta: { changes: 0 } };
          [
            'whatsapp', 'location_url', 'instagram_url', 'delivery99_url', 'ifood_url',
            'yooga_url', 'facebook_url', 'review_url',
          ].forEach((field, index) => {
            if (values[index] !== null) unit[field] = values[index];
          });
          if (values[8] !== null) unit.custom_links = values[8];
          if (values[9] !== null) unit.delivery_origin_address = values[9];
          if (values[10] === 1) unit.delivery_fee_cents = values[11];
          if (values[12] !== null) unit.link_order = values[12];
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO orders')) {
          // Pedido agendado: INSERT … SELECT … WHERE (contagem da faixa) < capacidade.
          // Pedido com cupom: … AND EXISTS (cupom ativo, na validade, com uso livre).
          let extra = values.slice(18);
          if (query.includes('scheduled_slot = ?\n')) {
            const [unitId, date, slot, capacity] = extra;
            extra = extra.slice(4);
            const used = database.orders.filter((order) => order.unit_id === unitId && order.scheduled_date === date
              && order.scheduled_slot === slot && ['pending', 'approved'].includes(order.status)).length;
            if (used >= capacity) return { meta: { changes: 0 } };
          }
          if (query.includes('FROM coupons c')) {
            const [code, unitId, now] = extra;
            const coupon = database.coupons.find((item) => item.code === code);
            const pending = database.orders.filter((order) => order.coupon_code === code && order.status === 'pending').length;
            if (!coupon || !coupon.active || (coupon.unit_id && coupon.unit_id !== unitId)
              || (coupon.expires_at != null && coupon.expires_at <= now)
              || (coupon.max_uses != null && coupon.used_count + pending >= coupon.max_uses)) return { meta: { changes: 0 } };
          }
          database.orders.push({
            id: values[0],
            unit_id: values[1],
            customer_name: values[2],
            customer_phone: values[3],
            items: values[4],
            notes: values[5],
            fulfillment: values[6],
            delivery_address: values[7],
            subtotal_cents: values[8],
            status: query.includes("'approved', 'pending'") ? 'approved' : 'pending',
            payment_status: 'pending',
            created_at: values[9],
            status_updated_at: values[10],
            scheduled_date: values[11] ?? null,
            scheduled_slot: values[12] ?? null,
            coupon_code: values[13] ?? null,
            discount_cents: values[14] ?? 0,
            public_code: values[15] ?? null,
            delivery_fee_cents: values[16] ?? null,
            source: values[17] ?? 'site',
            progress: null,
            progress_updated_at: null,
            progress_auto: 0,
          });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith("UPDATE orders SET progress = 'delivered', progress_auto = 1")) {
          // Baixa automática: SET progress_updated_at = progress_updated_at + prazo, WHERE … <= agora − prazo.
          const [deadline, cutoff] = values;
          let changes = 0;
          for (const order of database.orders) {
            if (order.status === 'approved' && ['out_for_delivery', 'ready_for_pickup'].includes(order.progress)
              && order.progress_updated_at <= cutoff) {
              order.progress = 'delivered';
              order.progress_auto = 1;
              order.progress_updated_at += deadline;
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (query.startsWith('UPDATE orders SET progress = ?, progress_updated_at = ?, progress_auto = 0')) {
          const [progress, updatedAt, orderId, statusUpdatedAt, currentProgress] = values;
          const order = database.orders.find((item) => item.id === orderId && item.status === 'approved'
            && item.status_updated_at === statusUpdatedAt && (item.progress ?? '') === currentProgress);
          if (!order) return { meta: { changes: 0 } };
          Object.assign(order, { progress, progress_updated_at: updatedAt, progress_auto: 0 });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('DELETE FROM orders WHERE unit_id = ?') && query.includes('json_each')) {
          const ids = new Set(JSON.parse(values[1]));
          const before = database.orders.length;
          database.orders = database.orders.filter((order) => !(order.unit_id === values[0] && order.status !== 'pending' && ids.has(order.id)));
          return { meta: { changes: before - database.orders.length } };
        }
        if (query.startsWith('DELETE FROM orders') && query.includes('WHERE closed_at = ?')) {
          const before = database.orders.length;
          database.orders = database.orders.filter((order) => order.closed_at !== values[0] || order.status === 'pending');
          return { meta: { changes: before - database.orders.length } };
        }
        if (query.startsWith('UPDATE orders SET closed_at = ?')) {
          let changes = 0;
          for (const order of database.orders) {
            const futureApproved = order.status === 'approved' && order.scheduled_date && order.scheduled_date > values[1];
            if (order.status !== 'pending' && !futureApproved) {
              order.closed_at = values[0];
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (query.startsWith('UPDATE orders SET status =')) {
          const isApproval = query.includes("status = 'approved'");
          const isRejection = query.includes("status = 'rejected'");
          // Aprovar: (frete, horário, id); rejeitar: (horário, motivo, id); cancelar: (horário, id).
          const orderId = isApproval || isRejection ? values[2] : values[1];
          const order = database.orders.find((item) => item.id === orderId);
          const allowed = isApproval || isRejection
            ? order?.status === 'pending'
            : ['pending', 'approved'].includes(order?.status);
          if (!allowed) return { meta: { changes: 0 } };
          order.status = isApproval ? 'approved' : isRejection ? 'rejected' : 'cancelled';
          order.status_updated_at = isApproval ? values[1] : values[0];
          if (isApproval) order.delivery_fee_cents = values[0];
          if (isRejection) order.rejection_reason = values[1];
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE coupons SET used_count')) {
          const [orderId, updatedAt] = values;
          const wanted = query.includes("status = 'approved'") ? 'approved' : 'cancelled';
          const order = database.orders.find((item) => item.id === orderId
            && item.status === wanted && item.status_updated_at === updatedAt);
          const coupon = order?.coupon_code && database.coupons.find((item) => item.code === order.coupon_code);
          if (!coupon) return { meta: { changes: 0 } };
          coupon.used_count = Math.max(0, coupon.used_count + (wanted === 'approved' ? 1 : -1));
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO coupons')) {
          if (database.coupons.some((item) => item.code === values[1])) return { meta: { changes: 0 } };
          const [id, code, description, discount_type, discount_value, min_subtotal_cents,
            max_uses, expires_at, unit_id, active, created_at, updated_at] = values;
          database.coupons.push({
            id, code, description, discount_type, discount_value, min_subtotal_cents,
            max_uses, expires_at, unit_id, active, used_count: 0, created_at, updated_at,
          });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE coupons SET description')) {
          const coupon = database.coupons.find((item) => item.id === values.at(-1));
          if (!coupon) return { meta: { changes: 0 } };
          [coupon.description, coupon.discount_type, coupon.discount_value, coupon.min_subtotal_cents,
            coupon.max_uses, coupon.expires_at, coupon.unit_id, coupon.active, coupon.updated_at] = values;
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT')) {
          const [key, value] = values;
          const existing = database.settings.find((setting) => setting.key === key);
          if (existing) existing.value = value;
          else database.settings.push({ key, value });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO promotions')) {
          const [id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays,
            active, created_at, updated_at, min_subtotal_cents = 0] = values;
          database.promotions.push({
            id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays, active, created_at, updated_at,
            min_subtotal_cents,
          });
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('UPDATE promotions SET')) {
          const promotion = database.promotions.find((item) => item.id === values.at(-1));
          if (!promotion) return { meta: { changes: 0 } };
          [promotion.name, promotion.discount_type, promotion.discount_value, promotion.product_ids, promotion.unit_id,
            promotion.starts_at, promotion.ends_at, promotion.weekdays, promotion.active, promotion.updated_at,
            promotion.min_subtotal_cents] = values;
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('DELETE FROM promotions WHERE id = ?')) {
          const before = database.promotions.length;
          database.promotions = database.promotions.filter((item) => item.id !== values[0]);
          return { meta: { changes: before - database.promotions.length } };
        }
        if (query.startsWith('DELETE FROM coupons WHERE id = ?')) {
          const before = database.coupons.length;
          database.coupons = database.coupons.filter((item) => item.id !== values[0]);
          return { meta: { changes: before - database.coupons.length } };
        }
        if (query.startsWith('DELETE FROM order_rate_limits')) {
          database.orderRateLimits = database.orderRateLimits.filter((attempt) => attempt.attempted_at >= values[0]);
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO revoked_sessions')) {
          if (!database.revokedSessions.some((row) => row.jti === values[0])) {
            database.revokedSessions.push({ jti: values[0], expires_at: values[1] });
          }
          return { meta: { changes: 1 } };
        }
        if (query.startsWith('INSERT INTO order_rate_limits')) {
          database.orderRateLimits.push({ ip_hash: values[0], attempted_at: values[1] });
          return { meta: { changes: 1 } };
        }
        if (query.includes('INSERT INTO admin_google_account')) {
          if (!database.linkedGoogleAdmin) {
            database.linkedGoogleAdmin = {
              google_sub: values[0],
              email: values[1],
              linked_at: values[2],
            };
          }
        }
        return { meta: { changes: 1 } };
      },
    };
  }

  unitColumns(order) {
    const unit = this.units.find((item) => item.id === order.unit_id);
    return {
      unit_name: unit?.name || '',
      unit_whatsapp: unit?.whatsapp || '',
      unit_slug: unit?.slug || '',
      unit_review_url: unit?.review_url || '',
      unit_schedule_config: unit?.schedule_config,
    };
  }

  pendingCouponCount(code) {
    return this.orders.filter((order) => order.coupon_code === code && order.status === 'pending').length;
  }

  async batch(statements) {
    // Rate limits atômicos (I30): não sobrescrevem batchStatements inspecionados pelos testes de backup/catálogo.
    if (statements[0]?.query.startsWith('DELETE FROM order_rate_limits')) {
      const cutoff = statements[0].boundValues[0];
      this.orderRateLimits = this.orderRateLimits.filter((entry) => entry.attempted_at >= cutoff);
      const [ip_hash, attempted_at, , windowCutoff, limit] = statements[1].boundValues;
      const count = this.orderRateLimits.filter((entry) => entry.ip_hash === ip_hash && entry.attempted_at > windowCutoff).length;
      if (count >= limit) return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
      this.orderRateLimits.push({ ip_hash, attempted_at });
      return [{ meta: { changes: 0 } }, { meta: { changes: 1 } }];
    }
    if (statements[0]?.query.startsWith('DELETE FROM login_attempts')) {
      if (this.recentLoginAttempts >= 10) return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
      return [{ meta: { changes: 0 } }, { meta: { changes: 1 } }];
    }
    this.batchLength = statements.length;
    this.batchStatements = statements;
    this.batchQueries = statements.map((statement) => statement.query);
    if (statements[0]?.query.startsWith('WITH next_close(at)')) {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      return results;
    }
    // Decisões de pedido e contadores de cupom rodam de verdade, em ordem, como numa transação.
    if (statements.some((statement) => statement.query.startsWith('UPDATE orders SET status =')
      || statement.query.startsWith('INSERT INTO orders') || statement.query.startsWith('INSERT INTO revoked_sessions'))) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    }
    return statements.map((statement) => {
      const { query } = statement;
      const values = statement.boundValues;
      // Cardápio por loja: "Aparece em" roda de verdade, para os testes lerem o resultado.
      if (query.startsWith('UPDATE products SET all_units = ?')) {
        const product = this.products.find((item) => item.id === values[1]);
        if (product) product.all_units = values[0];
      }
      if (query.startsWith('UPDATE products SET expires_on = ? WHERE id = ?')) {
        const product = this.products.find((item) => item.id === values[1]);
        if (product) product.expires_on = values[0];
      }
      if (query === 'DELETE FROM product_sales') this.productSales = [];
      if (query === 'DELETE FROM sales_orders') this.salesOrders = [];
      if (query === 'DELETE FROM product_stock') this.productStock = [];
      if (query.startsWith('INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) SELECT')) {
        this.productStock = JSON.parse(values[0]);
      }
      if (query.startsWith('INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) VALUES')
        || query.startsWith('DELETE FROM product_stock WHERE unit_id = ? AND product_id = ?')
        || query.startsWith('DELETE FROM product_stock WHERE product_id = ?')
        || query.startsWith('UPDATE products SET track_stock = ?')
        || query.startsWith('UPDATE product_variants SET track_stock = ?')) {
        // Painel "Salvar estoque": roda de verdade (o mesmo código do run()).
        statement.run();
      }
      if (query.startsWith('DELETE FROM product_sales WHERE unit_id = ?')) {
        this.productSales = this.productSales.filter((row) => row.unit_id !== values[0]);
      }
      if (query.startsWith('DELETE FROM sales_orders WHERE unit_id = ?')) {
        this.salesOrders = this.salesOrders.filter((row) => row.unit_id !== values[0]);
      }
      if (query.startsWith('DELETE FROM product_units WHERE product_id = ?')) {
        this.productUnits = this.productUnits.filter((row) => row.product_id !== values[0]);
      }
      if (query.startsWith('INSERT INTO product_units (product_id, unit_id) SELECT ?, id FROM units')) {
        const wanted = JSON.parse(values[1]);
        for (const unit of this.units) {
          if (wanted.includes(unit.id)) this.productUnits.push({ product_id: values[0], unit_id: unit.id });
        }
      }
      if (query.startsWith('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT')) {
        const [key, value] = values;
        const existing = this.settings.find((setting) => setting.key === key);
        if (existing) existing.value = value;
        else this.settings.push({ key, value });
      }
      return { meta: { changes: 1 } };
    });
  }
}

function createEnv(overrides = {}) {
  return {
    DB: new MockDatabase(),
    IMAGES: { async get() { return null; }, async put() {}, async delete() {} },
    ASSETS: { async fetch(request) { return new Response(`asset:${new URL(request.url).pathname}`); } },
    GOOGLE_CLIENT_ID: 'test-google-client',
    ADMIN_GOOGLE_EMAIL: 'admin@example.test',
    SESSION_SECRET: 'test-secret-with-enough-entropy-123456',
    ALLOWED_ORIGINS: 'https://camutze.github.io',
    ...overrides,
  };
}

function createImageBucket() {
  const objects = new Map();
  return {
    objects,
    async head(key) {
      const object = objects.get(key);
      return object ? { size: object.bytes.byteLength } : null;
    },
    async get(key) {
      const object = objects.get(key);
      return object ? {
        httpMetadata: { contentType: object.contentType },
        body: new Blob([object.bytes]).stream(),
        arrayBuffer: async () => object.bytes.slice().buffer,
      } : null;
    },
    async list({ prefix }) {
      return {
        objects: [...objects.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, object]) => ({ key, uploaded: object.uploaded || new Date() })),
        truncated: false,
      };
    },
    async put(key, value, options = {}) {
      const bytes = new Uint8Array(await new Response(value).arrayBuffer());
      objects.set(key, {
        bytes,
        contentType: options.httpMetadata?.contentType || 'application/octet-stream',
        uploaded: new Date(),
      });
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

const origin = 'https://camutze.github.io';
const OPEN_WEEKDAYS_CONFIG = JSON.stringify({ enabled: false, closedWeekdays: [], blockedDates: [] });

const googleKeyPair = await crypto.subtle.generateKey({
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
}, true, ['sign', 'verify']);
const googlePublicKey = { ...await crypto.subtle.exportKey('jwk', googleKeyPair.publicKey), kid: 'test-google-key' };

async function googleIdentityToken({ email = 'admin@example.test', sub = 'google-admin-sub', aud = 'test-google-client' } = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'test-google-key', typ: 'JWT' });
  const now = Math.floor(Date.now() / 1000);
  const payload = encode({
    iss: 'https://accounts.google.com',
    aud,
    sub,
    email,
    email_verified: true,
    iat: now,
    exp: now + 3600,
  });
  const signed = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    googleKeyPair.privateKey,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${Buffer.from(signature).toString('base64url')}`;
}

async function googleLoginRequest(env, credential) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...args) => {
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return new Response(JSON.stringify({ keys: [googlePublicKey] }), {
        headers: { 'Cache-Control': 'public, max-age=3600' },
      });
    }
    return originalFetch(url, ...args);
  };
  try {
    return await worker.fetch(new Request('https://api.example.workers.dev/api/auth/google', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    }), env);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function login(env, options = {}) {
  const credential = await googleIdentityToken(options);
  const response = await googleLoginRequest(env, credential);
  assert.equal(response.status, 200);
  const { token } = await response.json();
  const stage = await readSession(new Request('https://api.example.workers.dev', { headers: { Authorization: `Bearer ${token}` } }), env.SESSION_SECRET);
  return createSession(stage.sub, env.SESSION_SECRET, { role: 'admin', sessionVersion: 1 });
}

async function loginWithCredential(env, options = {}) {
  const credential = await googleIdentityToken(options);
  return googleLoginRequest(env, credential);
}

function makeOrderRecord({
  id = crypto.randomUUID(),
  status = 'pending',
  fulfillment = 'delivery',
  createdAt = Date.now(),
} = {}) {
  return {
    id,
    unit_id: 'store-1',
    customer_name: 'Cliente',
    customer_phone: '5541999991234',
    items: JSON.stringify([{ productId: 'cake-1', name: 'Bolo', quantity: 2, unitPriceCents: 2500, lineTotalCents: 5000 }]),
    notes: 'Sem cobertura',
    fulfillment,
    delivery_address: fulfillment === 'delivery' ? 'Rua das Flores, 123' : '',
    subtotal_cents: 5000,
    delivery_fee_cents: null,
    status,
    payment_status: 'pending',
    created_at: createdAt,
    status_updated_at: createdAt,
  };
}

test('public menu responds with categories and products from D1', async () => {
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
    headers: { Origin: origin },
  }), createEnv());

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), {
    categories: [],
    products: [],
    units: [],
    promotions: [],
    notice: null,
  });
});

test('root serves the generic template and only created slugs resolve as stores', async () => {
  const assetPaths = [];
  const env = createEnv({
    ASSETS: {
      async fetch(request) {
        assetPaths.push(new URL(request.url).pathname);
        return new Response('shared Linktree template');
      },
    },
  });
  const root = await worker.fetch(new Request('https://api.example.workers.dev/'), env);
  assert.equal(root.status, 200);
  assert.deepEqual(assetPaths, ['/pages/stores']);

  env.DB.units.push({
    id: 'store-1',
    name: 'Minha loja',
    slug: 'minha-loja',
    whatsapp: '',
    location_url: '',
    instagram_url: '',
    delivery99_url: '',
    ifood_url: '',
    yooga_url: '',
    facebook_url: '',
    delivery_origin_address: '',
  });
  const page = await worker.fetch(new Request('https://api.example.workers.dev/minha-loja'), env);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), 'shared Linktree template');
  assert.deepEqual(assetPaths, ['/pages/stores', '/linktree']);

  // /privacidade é a política de privacidade, nunca uma loja.
  const privacy = await worker.fetch(new Request('https://api.example.workers.dev/privacidade'), env);
  assert.equal(privacy.status, 200);
  assert.equal(assetPaths.at(-1), '/pages/privacidade');
  assetPaths.pop();

  // /ajuda é a central de ajuda (pública), nunca uma loja.
  const help = await worker.fetch(new Request('https://api.example.workers.dev/ajuda'), env);
  assert.equal(help.status, 200);
  assert.equal(assetPaths.at(-1), '/pages/ajuda');
  assetPaths.pop();
  assert.equal(validUnitSlug('ajuda'), false);

  const noPresetStore = await worker.fetch(new Request('https://api.example.workers.dev/hauer'), env);
  assert.equal(noPresetStore.status, 404);

  const missing = await worker.fetch(new Request('https://api.example.workers.dev/not-a-store'), env);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'shared Linktree template', 'serve a página estilizada pelo ASSETS');
  assert.equal(missing.headers.get('Cache-Control'), 'no-store');
  assert.equal(assetPaths.at(-1), '/pages/loja-nao-encontrada');

  // Sem o serviço de páginas, continua um 404 em texto.
  const plain = await worker.fetch(new Request('https://api.example.workers.dev/not-a-store'), { ...env, ASSETS: undefined });
  assert.equal(plain.status, 404);
  assert.equal(await plain.text(), 'Loja não encontrada.');
});

test('menu image links use the public R2 media route', async () => {
  const product = {
    id: '00000000-0000-4000-8000-000000000000',
    category_id: 'bolos',
    name: 'Bolo de Cenoura',
    description: '',
    tags: '[]',
    price_cents: 3000,
    image_key: 'products/00000000-0000-4000-8000-000000000001.webp',
    ifood_url: '',
    available: 1,
    art: '{}',
  };
  const env = createEnv({
    DB: {
      prepare(query) {
        return {
          bind() { return this; },
          async all() {
            return { results: query.includes('FROM products') ? [product] : [] };
          },
          async first() { return null; },
        };
      },
    },
  });
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env);
  const menu = await response.json();

  assert.equal(menu.products[0].imagem, 'https://api.example.workers.dev/media/00000000-0000-4000-8000-000000000001.webp');
  assert.equal(menu.products[0].imageKey, product.image_key);
});

test('requests from an unconfigured origin are rejected', async () => {
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
    headers: { Origin: 'https://attacker.example' },
  }), createEnv());

  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
});

test('Google login permanently binds the first authorized account and protects admin routes', async () => {
  const env = createEnv();
  env.DB.adminTotp = null;
  const firstLogin = await loginWithCredential(env, { sub: 'first-google-account' });
  assert.equal(firstLogin.status, 200);
  const firstLoginResult = await firstLogin.json();
  assert.equal(firstLoginResult.email, 'admin@example.test');
  assert.equal(env.DB.linkedGoogleAdmin.google_sub, 'first-google-account');
  assert.equal(env.DB.linkedGoogleAdmin.email, 'admin@example.test');

  const session = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/session', {
    headers: { Origin: origin, Authorization: `Bearer ${firstLoginResult.token}` },
  }), env);
  assert.equal(firstLoginResult.stage, 'totp_setup');
  assert.equal(session.status, 401);

  const secondLogin = await loginWithCredential(env, { sub: 'second-google-account' });
  assert.equal(secondLogin.status, 403);
  assert.equal((await secondLogin.json()).error, 'Este painel já está vinculado a outra conta Google.');

  const wrongEmail = await loginWithCredential(env, { email: 'someone-else@example.test', sub: 'other-sub' });
  assert.equal(wrongEmail.status, 401);
  assert.equal(env.DB.linkedGoogleAdmin.google_sub, 'first-google-account');
});

async function profileTestEnv(t) {
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for (const name of readdirSync('cloudflare/migrations').sort()) {
    if (name.endsWith('.sql')) database.exec(readFileSync(`cloudflare/migrations/${name}`, 'utf8'));
  }
  const env = createEnv({ DB: {
    prepare(sql) {
      const statement = database.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first() { return statement.get(...values) || null; },
        all() { return { results: statement.all(...values) }; },
        run() { return { meta: statement.run(...values) }; },
      };
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.run());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  } });
  const request = (path, token, body, method = body ? 'POST' : 'GET') => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  return { database, env, request };
}

function authenticatorCode(secret) {
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const character of secret) {
    buffer = (buffer << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(character);
    bits += 5;
    if (bits >= 8) bytes.push((buffer >>> (bits -= 8)) & 255);
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('I19: enrollment is atomic, TOTP cannot be replayed, and recovery codes work once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { env, request } = await profileTestEnv(t);
  const setup = await (await loginWithCredential(env)).json();
  assert.equal(setup.stage, 'totp_setup');
  const code = authenticatorCode(setup.secret);
  const confirmations = await Promise.all([
    request('/api/auth/totp/confirm', setup.token, { code }),
    request('/api/auth/totp/confirm', setup.token, { code }),
  ]);
  assert.deepEqual(confirmations.map((response) => response.status).sort(), [200, 409]);
  const admin = await confirmations.find((response) => response.ok).json();
  assert.equal(admin.role, 'admin');
  assert.equal(admin.recoveryCodes.length, 8);
  const profiles = await (await loginWithCredential(env)).json();
  assert.equal(profiles.stage, 'profile_select');
  assert.equal((await request('/api/auth/totp/login', profiles.token, { code })).status, 401);
  const recovery = { code: admin.recoveryCodes[0] };
  assert.equal((await request('/api/auth/totp/login', profiles.token, recovery)).status, 200);
  assert.equal((await request('/api/auth/totp/login', profiles.token, recovery)).status, 401);
  assert.equal((await request('/api/admin/totp/reset', admin.token, { code })).status, 400, 'código errado não invalida a sessão que pediu a troca');

  t.mock.timers.tick(60_000);
  const reset = await request('/api/admin/totp/reset', admin.token, { code: authenticatorCode(setup.secret) });
  assert.equal(reset.status, 200);
  const replacement = await reset.json();
  assert.notEqual(replacement.secret, setup.secret);
  assert.equal((await request('/api/admin/session', admin.token)).status, 200, 'não perde o acesso até confirmar a nova chave');
  const confirmed = await request('/api/auth/totp/confirm', replacement.token, { code: authenticatorCode(replacement.secret) });
  assert.equal(confirmed.status, 200);
  assert.equal((await request('/api/admin/session', admin.token)).status, 401, 'a confirmação encerra sessões do Super Admin anteriores');
  assert.equal((await request('/api/auth/totp/login', profiles.token, { code: admin.recoveryCodes[1] })).status, 401);
});

test('I19: Cashier login is scoped, rate-limited, permanent until logout or revocation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { database, env, request } = await profileTestEnv(t);
  database.exec("INSERT INTO units (id, name, slug) VALUES ('auth-test', 'Loja de teste', 'auth-test')");
  const setup = await (await loginWithCredential(env)).json();
  const enroll = await request('/api/auth/totp/confirm', setup.token, { code: authenticatorCode(setup.secret) });
  assert.equal(enroll.status, 200);
  const admin = await enroll.json();
  const settings = '/api/admin/units/auth-test/cashier';
  assert.equal((await request(settings, admin.token, { enabled: true }, 'PUT')).status, 400);
  assert.equal((await request(settings, admin.token, { password: 'senha Caixa 1' }, 'PUT')).status, 200);
  const enable = await request(settings, admin.token, { enabled: true, canEditStock: true }, 'PUT');
  assert.equal(enable.status, 200);
  assert.deepEqual(await enable.json(), { enabled: true, canEditStock: true, canCloseToday: false, canEditProducts: false, canDeleteProducts: false, canEditCategories: false, canViewSales: false });
  const profiles = await (await loginWithCredential(env)).json();
  assert.ok(profiles.units.some((unit) => unit.id === 'auth-test' && unit.cashierEnabled));
  const loginCashier = (password) => request('/api/auth/cashier/login', profiles.token, { unitId: 'auth-test', password });
  for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await loginCashier('senha errada')).status, 401);
  assert.equal((await loginCashier('senha Caixa 1')).status, 429);
  t.mock.timers.tick(900_000);
  const freshProfiles = await (await loginWithCredential(env)).json();
  const enter = (password) => request('/api/auth/cashier/login', freshProfiles.token, { unitId: 'auth-test', password });
  const response = await enter('senha Caixa 1');
  assert.equal(response.status, 200);
  const cashier = await response.json();
  assert.equal(cashier.role, 'cashier');
  assert.equal(cashier.unitId, 'auth-test');
  assert.equal((await request(settings, cashier.token)).status, 403);
  assert.equal((await request(settings, admin.token, { canEditStock: false }, 'PUT')).status, 200);
  const session = (token) => request('/api/admin/session', token);
  assert.deepEqual((await (await session(cashier.token)).json()).permissions, { canEditStock: false, canCloseToday: false, canEditProducts: false, canDeleteProducts: false, canEditCategories: false, canViewSales: false });
  const second = await (await enter('senha Caixa 1')).json();
  assert.equal((await request('/api/admin/logout', second.token, {})).status, 200);
  assert.equal((await session(second.token)).status, 401);
  assert.equal((await request(settings, admin.token, { password: 'senha Caixa 2' }, 'PUT')).status, 200);
  assert.equal((await session(cashier.token)).status, 401);
  const rotated = await (await enter('senha Caixa 2')).json();
  assert.equal(rotated.role, 'cashier');
  t.mock.timers.tick(365 * 86_400_000);
  assert.equal((await session(admin.token)).status, 401);
  assert.equal((await session(rotated.token)).status, 200, 'continua válido mesmo após um ano sem usar');
  database.exec('DELETE FROM admin_totp WHERE id = 1');
  assert.equal((await session(rotated.token)).status, 401, 'o painel exige configuração ativa do Authenticator');
});

test('0036: caixinhas do Caixa liberam produtos, apagar, categorias e Vendas só da loja dele', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { database, env, request } = await profileTestEnv(t);
  database.exec(`INSERT INTO units (id, name, slug) VALUES ('loja-a', 'Loja A', 'loja-a'), ('loja-b', 'Loja B', 'loja-b');
    INSERT INTO categories (id, name, position) VALUES ('bolos', 'Bolos', 0);
    INSERT INTO products (id, category_id, name, description, tags, price_cents, available, position, all_units)
      VALUES ('11111111-1111-4111-8111-111111111111', 'bolos', 'Bolo de todas', '', '[]', 5000, 1, 0, 1),
             ('22222222-2222-4222-8222-222222222222', 'bolos', 'Bolo da B', '', '[]', 5000, 1, 1, 0),
             ('33333333-3333-4333-8333-333333333333', 'bolos', 'Bolo da A', '', '[]', 5000, 1, 2, 0);
    INSERT INTO product_units (product_id, unit_id) VALUES ('22222222-2222-4222-8222-222222222222', 'loja-b'),
      ('33333333-3333-4333-8333-333333333333', 'loja-a');`);
  const setup = await (await loginWithCredential(env)).json();
  const admin = await (await request('/api/auth/totp/confirm', setup.token, { code: authenticatorCode(setup.secret) })).json();
  const settings = '/api/admin/units/loja-a/cashier';
  assert.equal((await request(settings, admin.token, { password: 'senha Caixa 1', enabled: true }, 'PUT')).status, 200);
  assert.equal((await request(settings, admin.token, { canEditProducts: 'sim' }, 'PUT')).status, 400);
  const profiles = await (await loginWithCredential(env)).json();
  const cashier = await (await request('/api/auth/cashier/login', profiles.token, { unitId: 'loja-a', password: 'senha Caixa 1' })).json();
  const product = { categoria: 'bolos', nome: 'Bolo novo', descricao: '', tags: '', preco: 40, lojas: null };

  // Sem as caixinhas, tudo continua fechado.
  assert.equal((await request('/api/admin/products', cashier.token, product)).status, 403);
  assert.equal((await request('/api/admin/products/33333333-3333-4333-8333-333333333333', cashier.token, null, 'DELETE')).status, 403);
  assert.equal((await request('/api/admin/categories', cashier.token, { nome: 'Tortas' })).status, 403);
  assert.equal((await request('/api/admin/reports/sales', cashier.token)).status, 403);

  const enable = await request(settings, admin.token, { canEditProducts: true, canDeleteProducts: true, canEditCategories: true, canViewSales: true }, 'PUT');
  assert.deepEqual(await enable.json(), {
    enabled: true, canEditStock: false, canCloseToday: false,
    canEditProducts: true, canDeleteProducts: true, canEditCategories: true, canViewSales: true,
  });
  // Produto novo do Caixa nasce só na loja dele, mesmo pedindo "todas".
  const created = await request('/api/admin/products', cashier.token, product);
  assert.equal(created.status, 201, await created.clone().text());
  const { id } = await created.json();
  assert.equal(database.prepare('SELECT all_units FROM products WHERE id = ?').get(id).all_units, 0);
  assert.deepEqual(database.prepare('SELECT unit_id FROM product_units WHERE product_id = ?').all(id).map((row) => row.unit_id), ['loja-a']);
  // Editar não muda as lojas; produto de outra loja fica de fora.
  const edit = await request('/api/admin/products/11111111-1111-4111-8111-111111111111', cashier.token, { ...product, nome: 'Bolo editado', lojas: ['loja-a'] }, 'PUT');
  assert.equal(edit.status, 200, await edit.clone().text());
  assert.equal(database.prepare("SELECT all_units FROM products WHERE id = '11111111-1111-4111-8111-111111111111'").get().all_units, 1);
  assert.equal((await request('/api/admin/products/22222222-2222-4222-8222-222222222222', cashier.token, product, 'PUT')).status, 403);
  // Apagar: só o que é exclusivo da loja dele.
  assert.equal((await request('/api/admin/products/11111111-1111-4111-8111-111111111111', cashier.token, null, 'DELETE')).status, 409);
  assert.equal((await request('/api/admin/products/22222222-2222-4222-8222-222222222222', cashier.token, null, 'DELETE')).status, 403);
  assert.equal((await request('/api/admin/products/33333333-3333-4333-8333-333333333333', cashier.token, null, 'DELETE')).status, 200);
  assert.equal((await request('/api/admin/categories', cashier.token, { nome: 'Tortas' })).status, 201);
  // Vendas: sempre filtradas na loja do Caixa, e sem zerar a contagem.
  const sales = await request('/api/admin/reports/sales?from=2026-12-01&to=2026-12-18&unit=loja-b', cashier.token);
  assert.equal(sales.status, 200);
  assert.equal((await sales.json()).unitId, 'loja-a');
  assert.equal((await request('/api/admin/reports/sales/reset', cashier.token, {})).status, 403);
  // Outras rotas de Super Admin continuam fechadas.
  assert.equal((await request('/api/admin/units', cashier.token)).status, 403);
  assert.equal((await request('/api/admin/coupons', cashier.token)).status, 403);
});

test('Google sign-in config is public while login is disabled until configured', async () => {
  const configured = await worker.fetch(new Request('https://api.example.workers.dev/api/auth/google/config'), createEnv());
  assert.equal(configured.status, 200);
  // Sem saudação nem nome de pessoa (I6, 17/12/2026): só o necessário para o botão do Google.
  assert.deepEqual(await configured.json(), { clientId: 'test-google-client' });

  const missing = await worker.fetch(new Request('https://api.example.workers.dev/api/auth/google/config'), createEnv({
    GOOGLE_CLIENT_ID: '',
    ADMIN_GOOGLE_EMAIL: '',
  }));
  assert.equal(missing.status, 503);
});

test('the welcome greeting is gone: the panel route no longer exists and the config never names a person', async () => {
  const env = createEnv();
  const token = await login(env);
  for (const method of ['GET', 'PUT']) {
    const response = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/settings', {
      method,
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(method === 'PUT' ? { body: JSON.stringify({ managerGreeting: 'Olá,', managerName: 'Ana' }) } : {}),
    }), env);
    assert.equal(response.status, 404, method);
  }
  const config = await (await worker.fetch(new Request('https://api.example.workers.dev/api/auth/google/config'), env)).json();
  assert.equal(JSON.stringify(config).includes('Cléia'), false);
});

test('paid Maps config and quote endpoints are no longer available', async () => {
  const config = await worker.fetch(new Request('https://api.example.workers.dev/api/maps/config', {
    headers: { Origin: origin },
  }), createEnv());
  const quote = await worker.fetch(new Request('https://api.example.workers.dev/api/shipping/quote', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', placeId: 'unused' }),
  }), createEnv());
  assert.equal(config.status, 404);
  assert.equal(quote.status, 404);
});

test('every order requires the customer WhatsApp, and it is saved normalized', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const submit = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId: 'store-1',
      customerName: 'Cliente',
      fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 2 }],
      ...body,
    }),
  }), env);

  for (const body of [{}, { customerPhone: '' }, { customerPhone: '   ' }]) {
    const missing = await submit(body);
    assert.equal(missing.status, 400, JSON.stringify(body));
    assert.equal((await missing.json()).error, 'Informe o seu WhatsApp com DDD para registrar o pedido.');
  }
  assert.equal(env.DB.orders.length, 0);

  const response = await submit({ customerPhone: '(41) 99999-1234' });
  assert.equal(response.status, 201);
  const order = await response.json();
  assert.equal(order.customerPhone, '5541999991234');
  assert.equal(order.routeUrl, '');
  assert.equal(order.subtotalCents, 5000);
  assert.equal(order.status, 'pending');
  assert.match(order.number, /^\d{10}$/);
  assert.equal(env.DB.orders[0].customer_phone, '5541999991234');
});

test('delivery orders require an address and return a free Maps route link, with or without a store origin', async () => {
  const env = createEnv();
  const unit = { id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG };
  env.DB.units.push(unit);
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 1200, available: 1 });
  const submit = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId: 'store-1',
      customerName: 'Cliente',
      customerPhone: '41999991234',
      fulfillment: 'delivery',
      items: [{ productId: 'cake-1', quantity: 2 }],
      ...body,
    }),
  }), env);

  const missingAddress = await submit({});
  assert.equal(missingAddress.status, 400);
  const withoutOrigin = await submit({ address: 'Rua das Flores, Curitiba' });
  assert.equal(withoutOrigin.status, 201);
  const withoutOriginRoute = new URL((await withoutOrigin.json()).routeUrl);
  assert.equal(withoutOriginRoute.searchParams.has('origin'), false);
  assert.equal(withoutOriginRoute.searchParams.get('destination'), 'Rua das Flores, Curitiba');
  env.DB.orders.length = 0;
  unit.delivery_origin_address = 'Rua de origem, Curitiba';
  const response = await submit({
    address: 'Rua das Flores, Curitiba',
    addressDetails: '123, casa 2',
    notes: 'Sem cobertura',
    subtotalCents: 1,
  });
  assert.equal(response.status, 201);
  const order = await response.json();
  assert.equal(order.subtotalCents, 2400);
  assert.equal(order.customerPhone, '5541999991234');
  assert.equal(order.deliveryAddress, 'Rua das Flores, Curitiba, 123, casa 2');
  assert.equal(order.status, 'pending');
  assert.equal(order.deliveryFeeCents, null);
  assert.equal('routeDistanceMeters' in order, false);
  assert.equal(env.DB.orders.length, 1);
  assert.equal(env.DB.orders[0].delivery_address, order.deliveryAddress);
  assert.equal(JSON.parse(env.DB.orders[0].items)[0].lineTotalCents, 2400);

  const route = new URL(order.routeUrl);
  assert.equal(route.origin, 'https://www.google.com');
  assert.equal(route.pathname, '/maps/dir/');
  assert.equal(route.searchParams.get('api'), '1');
  assert.equal(route.searchParams.get('origin'), unit.delivery_origin_address);
  assert.equal(route.searchParams.get('destination'), order.deliveryAddress);
  assert.equal(route.searchParams.get('travelmode'), 'driving');

  unit.delivery_fee_cents = 800;
  const fixed = await submit({ address: 'Rua das Flores, 10' });
  assert.equal(fixed.status, 201);
  assert.equal((await fixed.json()).deliveryFeeCents, 800);
  assert.equal(env.DB.orders.at(-1).delivery_fee_cents, 800);
  const pickup = await submit({ fulfillment: 'pickup' });
  assert.equal(pickup.status, 201);
  assert.equal((await pickup.json()).deliveryFeeCents, null);
  assert.equal(env.DB.orders.at(-1).delivery_fee_cents, null);
});

test('invalid phone numbers are rejected', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234' });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId: 'store-1',
      customerName: 'Cliente',
      customerPhone: '41999991234',
      customerPhone: 'telefone inválido',
      fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 1 }],
    }),
  }), env);
  assert.equal(response.status, 400);
  assert.equal(env.DB.orders.length, 0);
});

test('order registration is rate limited without calling Maps APIs', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const submit = () => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId: 'store-1',
      customerName: 'Cliente',
      customerPhone: '41999991234',
      fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 1 }],
    }),
  }), env);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    assert.equal((await submit()).status, 201);
  }
  const limited = await submit();
  assert.equal(limited.status, 429);
});

test('Google login rejects invalid credentials and the old password route', async () => {
  const response = await googleLoginRequest(createEnv(), 'not-a-google-token');
  assert.equal(response.status, 401);

  const validCredential = await googleIdentityToken();
  const [header, payload, signature] = validCredential.split('.');
  const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  const tampered = await googleLoginRequest(createEnv(), `${header}.${payload}.${tamperedSignature}`);
  assert.equal(tampered.status, 401);

  const passwordLogin = await worker.fetch(new Request('https://api.example.workers.dev/api/auth/login', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' }),
  }), createEnv());
  assert.equal(passwordLogin.status, 404);
});

test('login is throttled after repeated failed attempts', async () => {
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/auth/google', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: 'invalid' }),
  }), createEnv({ DB: new MockDatabase(10) }));

  assert.equal(response.status, 429);
});

test('admin endpoints reject requests without a valid session', async () => {
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/products', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  }), createEnv());

  assert.equal(response.status, 401);
});

test('admin orders list is authenticated and separates pending orders from history', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja' });
  env.DB.orders.push(
    makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', createdAt: 100 }),
    makeOrderRecord({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'approved', createdAt: 200 }),
  );
  const unauthorized = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=pending', {
    headers: { Origin: origin },
  }), env);
  assert.equal(unauthorized.status, 401);

  const token = await login(env);
  const requestOrders = (view) => worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders?view=${view}`,
    { headers: { Origin: origin, Authorization: `Bearer ${token}` } },
  ), env);
  const pending = await requestOrders('pending');
  assert.equal(pending.status, 200);
  const pendingBody = await pending.json();
  assert.equal(pendingBody.orders.length, 1);
  assert.equal(pendingBody.orders[0].customerName, 'Cliente');
  assert.equal(pendingBody.orders[0].unitName, 'Loja');
  assert.equal(pendingBody.orders[0].items[0].lineTotalCents, 5000);
  assert.match(pendingBody.orders[0].number, /^\d{10}$/);

  const history = await requestOrders('history');
  assert.equal(history.status, 200);
  assert.deepEqual((await history.json()).orders.map((order) => order.status), ['approved']);
  assert.equal((await requestOrders('invalid')).status, 400);
});

test('closing the register returns decided orders for the CSV and removes them from history only', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja' });
  env.DB.orders.push(
    makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', createdAt: 100 }),
    makeOrderRecord({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'approved', createdAt: 200 }),
    makeOrderRecord({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', status: 'rejected', createdAt: 300 }),
  );
  const closeRequest = (headers) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders/close', {
    method: 'POST',
    headers,
  }), env);
  assert.equal((await closeRequest({ Origin: origin })).status, 401);

  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const closed = await closeRequest(headers);
  assert.equal(closed.status, 200);
  const body = await closed.json();
  assert.deepEqual(body.orders.map((order) => order.status), ['approved', 'rejected']);
  assert.match(body.orders[0].number, /^\d{10}$/);
  assert.equal(body.pendingCount, 1);
  assert.ok(Number.isSafeInteger(body.closedAt));

  // Antes da limpeza: saem do histórico, mas continuam no banco; o pendente fica.
  assert.equal(env.DB.orders.length, 3);
  const history = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=history', { headers }), env);
  assert.deepEqual((await history.json()).orders, []);

  // Se a limpeza não acontecer, o próximo fechamento inclui esses pedidos de novo.
  const again = await (await closeRequest(headers)).json();
  assert.deepEqual(again.orders.map((order) => order.status), ['approved', 'rejected']);

  const purge = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders/purge', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  assert.equal((await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders/purge', {
    method: 'POST', headers: { Origin: origin }, body: '{}',
  }), env)).status, 401);
  assert.equal((await purge({})).status, 400);
  // Limpar um fechamento antigo não apaga nada (os pedidos agora são do fechamento novo).
  assert.deepEqual(await (await purge({ closedAt: body.closedAt === again.closedAt ? 1 : body.closedAt })).json(), { deleted: 0 });
  assert.deepEqual(await (await purge({ closedAt: again.closedAt })).json(), { deleted: 2 });
  assert.equal(env.DB.orders.length, 1);
  assert.equal(env.DB.orders[0].status, 'pending');
  const pending = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=pending', { headers }), env);
  assert.equal((await pending.json()).orders.length, 1);

  // Fechar de novo sem pedidos novos devolve lista vazia.
  assert.deepEqual((await (await closeRequest(headers)).json()).orders, []);
});

test('admin approval requires a human-specified delivery fee and stores the approved amount', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja' });
  const deliveryOrder = makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  const pickupOrder = makeOrderRecord({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    fulfillment: 'pickup',
  });
  const freeDeliveryOrder = makeOrderRecord({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' });
  env.DB.orders.push(deliveryOrder, pickupOrder, freeDeliveryOrder);
  const token = await login(env);
  const approve = (id, body) => worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders/${id}/approve`,
    {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  ), env);

  assert.equal((await approve(deliveryOrder.id, {})).status, 400);
  assert.equal((await approve(deliveryOrder.id, { deliveryFeeCents: 50001 })).status, 400, 'B2: teto de R$ 500,00');
  const invalidFee = await approve(deliveryOrder.id, { deliveryFeeCents: -1 });
  assert.equal(invalidFee.status, 400);
  const unsafeTotal = await approve(deliveryOrder.id, { deliveryFeeCents: Number.MAX_SAFE_INTEGER });
  assert.equal(unsafeTotal.status, 400);
  const approved = await approve(deliveryOrder.id, { deliveryFeeCents: 875 });
  assert.equal(approved.status, 200);
  assert.equal(deliveryOrder.status, 'approved');
  assert.equal(deliveryOrder.delivery_fee_cents, 875);
  assert.ok(deliveryOrder.status_updated_at >= deliveryOrder.created_at);
  assert.equal((await approve(deliveryOrder.id, { deliveryFeeCents: 875 })).status, 409);

  assert.equal((await approve(pickupOrder.id, { deliveryFeeCents: 0 })).status, 400);
  assert.equal((await approve(pickupOrder.id, {})).status, 200);
  assert.equal(pickupOrder.delivery_fee_cents, null);
  assert.equal((await approve(freeDeliveryOrder.id, { deliveryFeeCents: 0 })).status, 200);
  assert.equal(freeDeliveryOrder.delivery_fee_cents, 0);

  const fixedFeeOrder = { ...makeOrderRecord({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }), delivery_fee_cents: 800 };
  env.DB.orders.push(fixedFeeOrder);
  const fixedApproved = await approve(fixedFeeOrder.id, { deliveryFeeCents: 100 });
  assert.equal(fixedApproved.status, 200);
  assert.equal(fixedFeeOrder.status, 'approved');
  assert.equal(fixedFeeOrder.delivery_fee_cents, 800);
});

test('best sellers: approving counts items, cancelling subtracts, rejecting and double approval do not count', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Hauer' }, { id: 'store-2', name: 'Centro' });
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo de Cenoura', available: 1, all_units: 1 },
    { id: 'broa', name: 'Broa', available: 1, all_units: 1 },
    { id: 'pamonha', name: 'Bolo de Pamonha', available: 1, all_units: 0, price_cents: 3000 },
    { id: 'off', name: 'Fora do ar', available: 0, all_units: 1 },
  );
  env.DB.productUnits.push({ product_id: 'pamonha', unit_id: 'store-2' });
  const items = JSON.stringify([
    { productId: 'cake-1', variantId: 'v-m', variantName: 'Médio', name: 'Bolo de Cenoura · Médio', quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000, listPriceCents: 2500, promotion: 'Quarta' },
    { productId: 'cake-1', variantId: 'v-g', variantName: 'Grande', name: 'Bolo de Cenoura · Grande', quantity: 1, unitPriceCents: 3600, lineTotalCents: 3600 },
  ]);
  const first = { ...makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fulfillment: 'pickup' }), items };
  const scheduled = { ...makeOrderRecord({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', fulfillment: 'pickup' }), items, scheduled_date: '2027-01-20', scheduled_slot: '09-12' };
  const rejected = { ...makeOrderRecord({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', fulfillment: 'pickup' }), items };
  const other = { ...makeOrderRecord({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', fulfillment: 'pickup' }), unit_id: 'store-2',
    items: JSON.stringify([{ productId: 'broa', name: 'Broa', quantity: 3, unitPriceCents: 1200, lineTotalCents: 3600 }]) };
  env.DB.orders.push(first, scheduled, rejected, other);
  const token = await login(env);
  const action = (id, name) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/orders/${id}/${name}`, {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}',
  }), env);
  const report = async (query) => {
    const response = await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/reports/sales?${query}`, {
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
    }), env);
    return { status: response.status, data: await response.json() };
  };

  assert.equal((await action(first.id, 'approve')).status, 200);
  assert.equal((await action(first.id, 'approve')).status, 409);
  assert.equal((await action(scheduled.id, 'approve')).status, 200);
  assert.equal((await action(rejected.id, 'reject')).status, 200);
  assert.equal((await action(other.id, 'approve')).status, 200);
  const today = brasiliaTodayDate().date;
  const rows = (date) => env.DB.productSales.filter((row) => row.sale_date === date)
    .map(({ unit_id, product_id, product_name, size, quantity, revenue_cents }) => [unit_id, product_id, product_name, size, quantity, revenue_cents]);
  assert.deepEqual(rows(today), [
    ['store-1', 'cake-1', 'Bolo de Cenoura', 'Médio', 2, 4000],
    ['store-1', 'cake-1', 'Bolo de Cenoura', 'Grande', 1, 3600],
    ['store-2', 'broa', 'Broa', '', 3, 3600],
  ]);
  // A encomenda conta na data agendada.
  assert.deepEqual(rows('2027-01-20').map((row) => row.slice(3, 5)), [['Médio', 2], ['Grande', 1]]);

  const all = await report(`from=${today}&to=2027-12-31`);
  assert.equal(all.status, 200);
  assert.deepEqual(all.data.ranking.map((entry) => [entry.name, entry.quantity, entry.revenueCents]), [
    ['Bolo de Cenoura', 6, 15200], ['Broa', 3, 3600],
  ]);
  assert.deepEqual(all.data.ranking[0].sizes.map((size) => [size.size, size.quantity]), [['Médio', 4], ['Grande', 2]]);
  assert.deepEqual(all.data.idle.map((entry) => entry.name), ['Bolo de Pamonha']);
  // I20: parados com categoria e preço; vendas por dia da semana (domingo = 0), contando os dias com venda.
  assert.deepEqual([all.data.idle[0].category, all.data.idle[0].priceCents], ['Sem categoria', 3000]);
  assert.equal(all.data.byWeekday.length, 7);
  const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
  assert.equal(all.data.byWeekday[weekdayOf('2027-01-20')].quantity, 3);
  assert.equal(all.data.byWeekday.reduce((sum, row) => sum + row.quantity, 0), all.data.totalQuantity);
  assert.equal(all.data.byWeekday.reduce((sum, row) => sum + row.revenueCents, 0), all.data.totalRevenueCents);
  // Ticket médio (0034): um pedido por aprovação, com a receita em produtos dele; rejeitado não conta.
  assert.deepEqual(env.DB.salesOrders.map((row) => [row.sale_date, row.unit_id, row.orders, row.revenue_cents]), [
    [today, 'store-1', 1, 7600], ['2027-01-20', 'store-1', 1, 7600], [today, 'store-2', 1, 3600],
  ]);
  assert.deepEqual([all.data.tickets.orders, all.data.tickets.revenueCents, all.data.tickets.unit], [3, 18800, 'month']);
  assert.deepEqual(all.data.tickets.byUnit.map((row) => [row.name, row.orders, row.revenueCents]), [['Hauer', 2, 15200], ['Centro', 1, 3600]]);
  assert.equal(all.data.tickets.rows.find((row) => row.key === '2027-01').orders, 1);
  // Os dias com pedido vão juntos, para o painel agrupar por dia, semana ou mês sem nova consulta.
  assert.deepEqual(all.data.tickets.days.map((row) => [row.date, row.orders, row.revenueCents]), [[today, 2, 11200], ['2027-01-20', 1, 7600]]);
  const store1 = await report(`from=${today}&to=${today}&unit=store-1`);
  assert.deepEqual(store1.data.ranking.map((entry) => [entry.name, entry.quantity]), [['Bolo de Cenoura', 3]]);
  // Parados na loja 1: a Broa (que vendeu só na 2); a Pamonha não é desta loja; "Fora do ar" está indisponível.
  assert.deepEqual(store1.data.idle.map((entry) => entry.name), ['Broa']);
  assert.equal((await report('from=2027-02-01&to=2027-01-01')).status, 400);
  assert.equal((await report('from=ontem&to=2027-01-01')).status, 400);

  // Cancelar um aprovado desconta, na data da venda.
  assert.equal((await action(scheduled.id, 'cancel')).status, 200);
  assert.deepEqual(rows('2027-01-20').map((row) => row.slice(3, 5)), [['Médio', 0], ['Grande', 0]]);
  assert.equal((await report('from=2027-01-20&to=2027-01-20')).data.ranking.length, 0);
  assert.deepEqual(env.DB.salesOrders.find((row) => row.sale_date === '2027-01-20').orders, 0);
  assert.equal((await report('from=2027-01-20&to=2027-01-20')).data.tickets.orders, 0);

  // Zerar uma loja: apaga só a contagem dela e grava a data; cancelar depois não fica negativo.
  const reset = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/reports/sales/reset', {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  assert.equal((await reset({ unit: 'store-x' })).status, 404);
  assert.equal((await reset({ unit: 7 })).status, 400);
  assert.equal((await reset({ unit: 'store-1' })).status, 200);
  assert.deepEqual(env.DB.productSales.map((row) => row.unit_id), ['store-2']);
  assert.deepEqual(env.DB.salesOrders.map((row) => row.unit_id), ['store-2']);
  const afterReset = await report(`from=${today}&to=${today}&unit=store-1`);
  assert.ok(afterReset.data.resetAt > 0);
  assert.equal(afterReset.data.ranking.length, 0);
  assert.equal((await action(first.id, 'cancel')).status, 200);
  assert.equal(env.DB.productSales.some((row) => row.unit_id === 'store-1'), false);
  // Zerar tudo.
  assert.equal((await reset({})).status, 200);
  assert.deepEqual(env.DB.productSales, []);
  assert.deepEqual(env.DB.salesOrders, []);
  assert.ok(JSON.parse(env.DB.settings.find((item) => item.key === 'sales_reset').value).all > 0);
});

test('admin can reject pending orders and cancel active orders only', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja' });
  const pending = makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  const approved = makeOrderRecord({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    status: 'approved',
  });
  const rejected = makeOrderRecord({
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    status: 'rejected',
  });
  env.DB.orders.push(pending, approved, rejected);
  const token = await login(env);
  const action = (id, name) => worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders/${id}/${name}`,
    {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
    },
  ), env);

  const rejectedResponse = await action(pending.id, 'reject');
  assert.equal(rejectedResponse.status, 200);
  assert.equal(pending.status, 'rejected');
  assert.equal((await action(pending.id, 'approve')).status, 409);

  const cancelledResponse = await action(approved.id, 'cancel');
  assert.equal(cancelledResponse.status, 200);
  assert.equal(approved.status, 'cancelled');
  assert.equal((await action(rejected.id, 'cancel')).status, 409);
  assert.equal((await action('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'reject')).status, 404);
});

test('approved orders get an expiring signed PDF link that rejects tampering', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja Centro' });
  const approved = makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'approved' });
  approved.delivery_fee_cents = 875;
  const pending = makeOrderRecord({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  env.DB.orders.push(approved, pending);
  const requestLink = (id, token) => worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders/${id}/receipt-link`,
    { method: 'POST', headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
  ), env);
  const openPdf = (url) => worker.fetch(new Request(url), env);

  assert.equal((await requestLink(approved.id)).status, 401);
  const token = await login(env);
  assert.equal((await requestLink(pending.id, token)).status, 409);
  assert.equal((await requestLink('cccccccc-cccc-4ccc-8ccc-cccccccccccc', token)).status, 404);

  const before = Date.now();
  const response = await requestLink(approved.id, token);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store, max-age=0');
  const { url, expiresAt } = await response.json();
  const receiptUrl = new URL(url);
  assert.equal(receiptUrl.pathname, `/api/order-receipts/${approved.id}.pdf`);
  assert.ok(expiresAt >= before + 7 * 24 * 60 * 60 * 1000 && expiresAt <= Date.now() + 7 * 24 * 60 * 60 * 1000);

  const pdf = await openPdf(url);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.equal(pdf.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const body = new TextDecoder('latin1').decode(await pdf.arrayBuffer());
  assert.ok(body.startsWith('%PDF-1.4'));
  assert.ok(body.trimEnd().endsWith('%%EOF'));
  assert.match(body, /\/MediaBox \[0 0 226\.77 /);

  // Token de outro pedido, token adulterado e segredo diferente são rejeitados.
  const otherOrderUrl = new URL(url);
  otherOrderUrl.pathname = `/api/order-receipts/${pending.id}.pdf`;
  assert.equal((await openPdf(otherOrderUrl)).status, 404);
  const tampered = new URL(url);
  tampered.searchParams.set('token', `${tampered.searchParams.get('token')}x`);
  assert.equal((await openPdf(tampered)).status, 404);
  assert.equal((await openPdf(new URL(`/api/order-receipts/${approved.id}.pdf`, url))).status, 404);
  const otherSecretEnv = createEnv({ SESSION_SECRET: 'another-secret-with-enough-entropy-654321' });
  otherSecretEnv.DB = env.DB;
  assert.equal((await worker.fetch(new Request(url), otherSecretEnv)).status, 404);

  // Pedido cancelado depois de gerar o link deixa de ter PDF.
  approved.status = 'cancelled';
  assert.equal((await openPdf(url)).status, 410);
});

test('expired PDF links answer 410', async (t) => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja' });
  const approved = makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'approved' });
  env.DB.orders.push(approved);
  const token = await login(env);
  const response = await worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders/${approved.id}/receipt-link`,
    { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}` } },
  ), env);
  const { url, expiresAt } = await response.json();
  t.mock.method(Date, 'now', () => expiresAt + 1);
  assert.equal((await worker.fetch(new Request(url), env)).status, 410);
});

test('admin can create stores with unique public slugs', async () => {
  const env = createEnv();
  const token = await login(env);
  const createStore = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/units', {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }), env);

  const invalid = await createStore({ nome: 'Loja Reservada', slug: 'api' });
  assert.equal(invalid.status, 400);

  const created = await createStore({ nome: 'São José', slug: 'sao-jose' });
  assert.equal(created.status, 201);
  const result = await created.json();
  assert.equal(result.slug, 'sao-jose');
  assert.match(result.id, /^[a-f0-9-]{36}$/i);
  assert.equal(env.DB.units.at(-1).name, 'São José');

  const duplicate = await createStore({ nome: 'Outra São José', slug: 'sao-jose' });
  assert.equal(duplicate.status, 409);
});

test('admin can export and replace validated database backups', async () => {
  const images = createImageBucket();
  const imageKey = 'products/00000000-0000-4000-8000-000000000002.webp';
  const imageBytes = strToU8('existing-product-photo');
  images.objects.set(imageKey, { bytes: imageBytes, contentType: 'image/webp' });
  const env = createEnv({ IMAGES: images });
  env.DB.units.push({
    id: 'existing', name: 'Existing', slug: 'existing', whatsapp: '', position: 0,
    location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '', custom_links: '[]',
  });
  env.DB.categories.push({
    id: 'old-category', name: 'Old', icon: 'cake', shape: null, color: '#688048', description: '', position: 0,
  });
  env.DB.products.push({
    id: 'existing-product',
    category_id: 'old-category',
    name: 'Old product',
    description: '',
    tags: '[]',
    price_cents: 5000,
    image_key: imageKey,
    ifood_url: '',
    available: 1,
    position: 0,
    art: '{}',
  });
  env.DB.orders.push({
    id: 'existing-order',
    unit_id: 'existing',
    customer_name: 'Cliente',
    customer_phone: '5541999991234',
    items: JSON.stringify([{
      productId: 'existing-product',
      name: 'Old product',
      quantity: 1,
      unitPriceCents: 5000,
      lineTotalCents: 5000,
    }]),
    notes: '',
    fulfillment: 'pickup',
    delivery_address: '',
    subtotal_cents: 5000,
    status: 'pending',
    payment_status: 'pending',
    created_at: Date.now(),
  });
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };

  const exported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', {
    headers,
  }), env);
  assert.equal(exported.status, 200);
  const { backup: exportedBackup, imageKeys: exportedImageKeys } = await exported.json();
  assert.equal(exportedBackup.format, 'la-bolaria-d1-backup');
  // Versão 3: sem as colunas removidas na migration 0012, mesmo que o banco ainda as tenha.
  assert.equal(exportedBackup.version, 18);
  assert.equal('shape' in exportedBackup.tables.categories[0], false);
  assert.equal('art' in exportedBackup.tables.products[0], false);
  assert.equal('ifood_url' in exportedBackup.tables.products[0], false);
  assert.equal(exportedBackup.tables.units[0].ifood_url, '');
  assert.equal(exportedBackup.tables.units[0].slug, 'existing');
  assert.equal(exportedBackup.tables.orders[0].id, 'existing-order');
  assert.deepEqual(exportedImageKeys, [imageKey]);

  const backup = {
    format: 'la-bolaria-d1-backup',
    version: 1,
    tables: {
      units: [{
        id: 'new-store-id',
        name: 'Nova loja',
        slug: 'nova-loja',
        whatsapp: '',
        position: 0,
        location_url: '',
        instagram_url: '',
        delivery99_url: '',
        ifood_url: '',
        yooga_url: '',
        facebook_url: '',
        custom_links: '[]',
      }],
      categories: [{
        id: 'bolos',
        name: 'Bolos',
        icon: 'cake',
        shape: 'bolo',
        color: '#688048',
        description: '',
        position: 0,
      }],
      products: [{
        id: 'product-1',
        category_id: 'bolos',
        name: 'Bolo de Cenoura',
        description: '',
        tags: '[]',
        price_cents: 5000,
        image_key: null,
        ifood_url: '',
        available: 1,
        position: 0,
        art: '{}',
      }],
      admin_settings: [{ key: 'default_catalog_imported', value: '1' }],
      orders: [{
        id: 'new-order',
        unit_id: 'new-store-id',
        customer_name: 'Cliente',
        customer_phone: '',
        items: JSON.stringify([{
          productId: 'product-1',
          name: 'Bolo de Cenoura',
          quantity: 1,
          unitPriceCents: 5000,
          lineTotalCents: 5000,
        }]),
        notes: '',
        fulfillment: 'pickup',
        delivery_address: '',
        subtotal_cents: 5000,
        status: 'pending',
        payment_status: 'pending',
        created_at: Date.now(),
      }],
    },
  };
  const importBackup = (data) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ backup: data, images: {} }),
  }), env);

  const invalid = await importBackup({
    ...backup,
    tables: { ...backup.tables, products: [{ ...backup.tables.products[0], category_id: 'missing' }] },
  });
  assert.equal(invalid.status, 400);
  assert.equal(env.DB.batchLength, 0);

  const imported = await importBackup(backup);
  assert.equal(imported.status, 200);
  assert.deepEqual((await imported.json()).imported, { units: 1, categories: 1, products: 1, orders: 1, variants: 0, coupons: 0, promotions: 0, images: 0 });
  assert.deepEqual(env.DB.batchQueries.slice(0, 14), [
    'DELETE FROM orders',
    'DELETE FROM coupons',
    'DELETE FROM promotions',
    'DELETE FROM product_sales',
    'DELETE FROM sales_orders',
    'DELETE FROM product_stock',
    'DELETE FROM product_units',
    'DELETE FROM product_variants',
    'DELETE FROM products',
    'DELETE FROM categories',
    "DELETE FROM units WHERE id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))",
    "UPDATE units SET slug = ':' || id",
    'DELETE FROM admin_settings',
    'DELETE FROM login_attempts',
  ]);
  assert.equal(env.DB.batchLength, 26);
  const statement = (table) => env.DB.batchStatements.find(({ query }) => query.startsWith(`INSERT INTO ${table} (`));
  const rows = (table) => JSON.parse(statement(table).boundValues[0]);
  assert.equal(rows('units')[0].slug, 'nova-loja');
  assert.equal(rows('products')[0].name, 'Bolo de Cenoura');
  assert.match(statement('products').query, /all_units, track_stock, expires_on\) SELECT .*COALESCE\(json_extract\(value, '\$\.all_units'\), 1\), COALESCE\(json_extract\(value, '\$\.track_stock'\), 0\), json_extract\(value, '\$\.expires_on'\)/);
  assert.deepEqual(rows('product_variants'), []);
  assert.ok(statement('product_units'));
  assert.ok(statement('product_sales'));
  assert.equal(rows('orders')[0].customer_phone, '');

  const productId = backup.tables.products[0].id;
  const variant = { id: 'v-1', product_id: productId, name: 'Baby', price_cents: 2200, available: 1, position: 0 };
  const orphanVariant = await importBackup({
    ...backup,
    tables: { ...backup.tables, product_variants: [{ ...variant, product_id: 'missing' }] },
  });
  assert.equal(orphanVariant.status, 400);
  const duplicatedSize = await importBackup({
    ...backup,
    tables: { ...backup.tables, product_variants: [variant, { ...variant, id: 'v-2' }] },
  });
  assert.equal(duplicatedSize.status, 400);
  const withSizes = await importBackup({ ...backup, tables: { ...backup.tables, product_variants: [variant] } });
  assert.equal(withSizes.status, 200);
  assert.equal((await withSizes.json()).imported.variants, 1);
  assert.equal(rows('product_variants')[0].name, 'Baby');

  // Cardápio por loja: as lojas de cada produto precisam existir no próprio backup.
  const unitId = backup.tables.units[0].id;
  const restricted = { ...backup.tables.products[0], all_units: 0 };
  for (const [products, productUnits] of [
    [[{ ...restricted, all_units: 2 }], []],
    [[restricted], [{ product_id: 'missing', unit_id: unitId }]],
    [[restricted], [{ product_id: productId, unit_id: 'missing' }]],
    [[restricted], [{ product_id: productId, unit_id: unitId }, { product_id: productId, unit_id: unitId }]],
    [[restricted], {}],
  ]) {
    const bad = await importBackup({ ...backup, tables: { ...backup.tables, products, product_units: productUnits } });
    assert.equal(bad.status, 400);
  }
  const perStore = await importBackup({
    ...backup, tables: { ...backup.tables, products: [restricted], product_units: [{ product_id: productId, unit_id: unitId }] },
  });
  assert.equal(perStore.status, 200);
  assert.deepEqual(rows('product_units'), [{ product_id: productId, unit_id: unitId }]);

  // Mais vendidos: a loja precisa existir no backup; o produto pode ter sido apagado.
  const sale = { sale_date: '2027-01-16', unit_id: unitId, product_id: 'apagado', product_name: 'Bolo antigo', size: '', quantity: 3, revenue_cents: 9000 };
  for (const productSales of [
    [{ ...sale, sale_date: '16/01/2027' }], [{ ...sale, unit_id: 'missing' }], [{ ...sale, quantity: -1 }],
    [{ ...sale, revenue_cents: 1.5 }], [sale, { ...sale }], {},
  ]) {
    const bad = await importBackup({ ...backup, tables: { ...backup.tables, product_sales: productSales } });
    assert.equal(bad.status, 400);
  }
  const withSales = await importBackup({ ...backup, tables: { ...backup.tables, product_sales: [sale] } });
  assert.equal(withSales.status, 200);
  assert.deepEqual(rows('product_sales'), [sale]);

  // Categoria "só com um bolo" (versão 16): 0 ou 1; sem o campo (backup antigo), vale 0.
  const badCake = await importBackup({ ...backup, tables: { ...backup.tables, categories: [{ ...backup.tables.categories[0], requires_cake: 2 }] } });
  assert.equal(badCake.status, 400);
  const withCake = await importBackup({ ...backup, tables: { ...backup.tables, categories: [{ ...backup.tables.categories[0], requires_cake: 1 }] } });
  assert.equal(withCake.status, 200);
  assert.equal(rows('categories')[0].requires_cake, 1);
  assert.match(statement('categories').query, /COALESCE\(json_extract\(value, '\$\.requires_cake'\), 0\)/);
  // "Conta como bolo" (versão 17): 0 ou 1; sem o campo (backup antigo), vale 1.
  const badCounts = await importBackup({ ...backup, tables: { ...backup.tables, categories: [{ ...backup.tables.categories[0], counts_as_cake: 'sim' }] } });
  assert.equal(badCounts.status, 400);
  assert.match(statement('categories').query, /COALESCE\(json_extract\(value, '\$\.counts_as_cake'\), 1\)/);

  // Ticket médio (versão 15): a loja precisa existir; pedidos e receita inteiros e não negativos.
  const ticket = { sale_date: '2027-01-16', unit_id: unitId, orders: 2, revenue_cents: 9000 };
  for (const salesOrders of [
    [{ ...ticket, sale_date: '16/01/2027' }], [{ ...ticket, unit_id: 'missing' }], [{ ...ticket, orders: -1 }],
    [{ ...ticket, revenue_cents: 1.5 }], [ticket, { ...ticket }], {},
  ]) {
    const bad = await importBackup({ ...backup, tables: { ...backup.tables, sales_orders: salesOrders } });
    assert.equal(bad.status, 400);
  }
  const withTickets = await importBackup({ ...backup, tables: { ...backup.tables, sales_orders: [ticket] } });
  assert.equal(withTickets.status, 200);
  assert.deepEqual(rows('sales_orders'), [ticket]);
});

test('a version 1 backup is still accepted through /import/apply, ignoring the legacy fields', async () => {
  const imageKey = 'products/00000000-0000-4000-8000-000000000001.webp';
  const backup = {
    format: 'la-bolaria-d1-backup',
    version: 1,
    tables: {
      units: [{
        id: 'store-1',
        name: 'Loja',
        slug: 'loja',
        whatsapp: '',
        position: 0,
        location_url: '',
        instagram_url: '',
        delivery99_url: '',
        ifood_url: '',
        yooga_url: '',
        facebook_url: '',
        custom_links: '[]',
      }],
      categories: [{
        id: 'bolos', name: 'Bolos', icon: 'cake', shape: 'bolo', color: '#688048', description: '', position: 0,
      }],
      products: [{
        id: 'product-1',
        category_id: 'bolos',
        name: 'Bolo',
        description: '',
        tags: '[]',
        price_cents: 5000,
        image_key: imageKey,
        ifood_url: '',
        available: 1,
        position: 0,
        art: '{}',
      }],
      admin_settings: [],
    },
  };
  const env = createEnv();
  const token = await login(env);
  const imported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ backup, images: {} }),
  }), env);
  assert.equal(imported.status, 200);
  const productsInsert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO products'));
  const categoriesInsert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO categories'));
  // Backup versão 1 continua aceito; os campos legados (shape, art, ifood_url do produto) são ignorados.
  assert.doesNotMatch(productsInsert.query, /\bart\b|ifood_url/);
  assert.doesNotMatch(categoriesInsert.query, /shape/);
});

test('the old ZIP backup routes (ZIP built in the Worker, too heavy for the free plan) are gone', async () => {
  const env = createEnv();
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const exported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/export', { headers }), env);
  assert.equal(exported.status, 404);
  const imported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/zip' }, body: new Uint8Array([80, 75, 3, 4]),
  }), env);
  assert.equal(imported.status, 404);
});

test('backup routes for the browser: data without photos, one photo per request, apply with the photo map, discard', async () => {
  const oldKey = 'products/00000000-0000-4000-8000-000000000003.webp';
  const backup = {
    format: 'la-bolaria-d1-backup',
    version: 1,
    tables: {
      units: [{
        id: 'store-1', name: 'Loja', slug: 'loja', whatsapp: '', position: 0,
        location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '',
        yooga_url: '', facebook_url: '', custom_links: '[]',
      }],
      categories: [{ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 }],
      products: [{
        id: 'product-1', category_id: 'bolos', name: 'Bolo', description: '', tags: '[]',
        price_cents: 5000, image_key: oldKey, available: 1, position: 0,
      }],
      admin_settings: [],
    },
  };
  const images = createImageBucket();
  const env = createEnv({ IMAGES: images });
  env.DB.categories.push({ ...backup.tables.categories[0] });
  env.DB.products.push({ ...backup.tables.products[0], id: 'atual', name: 'Atual' });
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const api = (path, init = {}) => worker.fetch(new Request(`https://api.example.workers.dev${path}`, { headers, ...init }), env);

  // Dados: sem conferir as fotos no R2 (o navegador baixa pelo /media).
  const data = await api('/api/admin/backup/data');
  assert.equal(data.status, 200);
  const exported = await data.json();
  assert.equal(exported.backup.version, 18);
  assert.deepEqual(exported.imageKeys, [oldKey]);

  const webp = new Uint8Array([...strToU8('RIFF'), 0, 0, 0, 0, ...strToU8('WEBPVP8 ')]);
  const sendImage = (ext, body) => api(`/api/admin/backup/import/image?ext=${ext}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body });
  assert.equal((await sendImage('gif', webp)).status, 400);
  assert.equal((await sendImage('webp', strToU8('não é imagem'))).status, 400);
  assert.equal((await sendImage('webp', new Uint8Array(5 * 1024 * 1024 + 1))).status, 413);
  const sent = await sendImage('webp', webp);
  assert.equal(sent.status, 201);
  const { key: newKey } = await sent.json();
  assert.match(newKey, /^products\/[a-f0-9-]{36}\.webp$/);
  assert.equal(images.objects.get(newKey).contentType, 'image/webp');

  const apply = (body) => api('/api/admin/backup/import/apply', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await apply({ backup, images: { 'products/outra.webp': newKey } })).status, 400, 'foto que o backup não usa');
  assert.equal((await apply({ backup, images: { [oldKey]: 'units/x.webp' } })).status, 400);
  assert.equal((await apply({ backup, images: { [oldKey]: 'products/00000000-0000-4000-8000-00000000000f.webp' } })).status, 409, 'foto não enviada');
  assert.equal((await apply({ backup: { ...backup, version: 99 }, images: {} })).status, 400);
  assert.equal(env.DB.batchLength, 0, 'nada foi substituído');

  const applied = await apply({ backup, images: { [oldKey]: newKey } });
  assert.equal(applied.status, 200);
  assert.deepEqual((await applied.json()).imported, { units: 1, categories: 1, products: 1, orders: 0, variants: 0, coupons: 0, promotions: 0, images: 1 });
  const productsInsert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO products'));
  assert.equal(JSON.parse(productsInsert.boundValues[0])[0].image_key, newKey);

  // Descartar: apaga as fotos enviadas, menos as que um produto usa.
  const discard = (keys) => api('/api/admin/backup/import/discard', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ keys }) });
  assert.equal((await discard(['../segredo'])).status, 400);
  const extra = (await (await sendImage('webp', webp)).json()).key;
  env.DB.products[0].image_key = newKey;
  const discarded = await discard([newKey, extra]);
  assert.deepEqual(await discarded.json(), { deleted: 1 });
  assert.equal(images.objects.has(newKey), true);
  assert.equal(images.objects.has(extra), false);
});

test('unit settings update WhatsApp and links while validating HTTPS URLs', async () => {
  const env = createEnv();
  env.DB.units.push({
    id: 'store-1',
    name: 'Minha loja',
    slug: 'minha-loja',
    whatsapp: '',
  });
  const token = await login(env);
  const update = (settings) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/units/store-1', {
    method: 'PUT',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(settings),
  }), env);

  const invalid = await update({ whatsapp: '123' });
  assert.equal(invalid.status, 400);
  const nonNumeric = await update({ whatsapp: 'número inválido' });
  assert.equal(nonNumeric.status, 400);
  const invalidUrl = await update({ whatsapp: '', locationUrl: 'http://maps.example' });
  assert.equal(invalidUrl.status, 400);
  const invalidCustomLink = await update({
    whatsapp: '',
    customLinks: [{ title: 'Cardápio', url: 'http://menu.example', icon: 'book-open' }],
  });
  assert.equal(invalidCustomLink.status, 400);
  const invalidDeliveryOrigin = await update({
    whatsapp: '',
    deliveryOriginAddress: 'a'.repeat(301),
  });
  assert.equal(invalidDeliveryOrigin.status, 400);
  const valid = await update({
    whatsapp: '(41) 99999-1234',
    locationUrl: 'https://maps.example/agua-verde',
    instagramUrl: 'https://instagram.com/agua.verde',
    delivery99Url: 'https://99app.com/agua-verde',
    ifoodUrl: 'https://ifood.com.br/agua-verde',
    yoogaUrl: 'https://saibamais.yooga.com.br/',
    facebookUrl: 'https://facebook.com/agua.verde',
    reviewUrl: 'https://g.page/r/AgUaVeRdE/review',
    customLinks: [{ title: 'Reservar', url: 'https://example.com/reservar', icon: 'calendar-days' }],
    deliveryOriginAddress: 'Rua de origem, Curitiba',
  });
  assert.equal(valid.status, 200);
  assert.deepEqual(env.DB.lastBindings, [
    '5541999991234',
    'https://maps.example/agua-verde',
    'https://instagram.com/agua.verde',
    'https://99app.com/agua-verde',
    'https://ifood.com.br/agua-verde',
    'https://saibamais.yooga.com.br/',
    'https://facebook.com/agua.verde',
    'https://g.page/r/AgUaVeRdE/review',
    JSON.stringify([{ title: 'Reservar', url: 'https://example.com/reservar', icon: 'calendar-days' }]),
    'Rua de origem, Curitiba',
    0,
    null,
    null,
    'store-1',
  ]);
  // Ordem dos botões do Linktree (units.link_order): lista de chaves conhecidas, sem repetir.
  assert.equal((await update({ whatsapp: '', linkOrder: ['review', 'custom-0', 'menu'] })).status, 200);
  assert.equal(env.DB.units[0].link_order, '["review","custom-0","menu"]');
  for (const bad of [['menu', 'menu'], ['tiktok'], ['custom-20'], 'menu', Array(40).fill('menu')]) {
    assert.equal((await update({ whatsapp: '', linkOrder: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await update({ whatsapp: '' })).status, 200);
  assert.equal(env.DB.units[0].link_order, '["review","custom-0","menu"]', 'sem o campo, não muda');
  const invalidFee = await update({ whatsapp: '', deliveryFeeCents: 50001 });
  assert.equal(invalidFee.status, 400);
  const fractionalFee = await update({ whatsapp: '', deliveryFeeCents: 1.5 });
  assert.equal(fractionalFee.status, 400);
  const fee = await update({ whatsapp: '', deliveryFeeCents: 800 });
  assert.equal(fee.status, 200);
  assert.equal(env.DB.units[0].delivery_fee_cents, 800);
  const keepFee = await update({ whatsapp: '' });
  assert.equal(keepFee.status, 200);
  assert.equal(env.DB.units[0].delivery_fee_cents, 800);
  const feeMenu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
    headers: { Origin: origin },
  }), env)).json();
  assert.equal(feeMenu.units[0].deliveryFeeCents, 800);
  const clearFee = await update({ whatsapp: '', deliveryFeeCents: null });
  assert.equal(clearFee.status, 200);
  assert.equal(env.DB.units[0].delivery_fee_cents, null);
  const menu = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
    headers: { Origin: origin },
  }), env);
  const menuData = await menu.json();
  assert.deepEqual(menuData.units[0].customLinks, [
    { title: 'Reservar', url: 'https://example.com/reservar', icon: 'calendar-days' },
  ]);
  assert.equal(menuData.units[0].deliveryEnabled, true);
  assert.equal(menuData.units[0].reviewUrl, 'https://g.page/r/AgUaVeRdE/review', 'link de avaliação do Google no cardápio e no Linktree');
  assert.deepEqual(menuData.units[0].linkOrder, ['review', 'custom-0', 'menu']);
  assert.equal((await update({ whatsapp: '', reviewUrl: 'http://g.page/r/x/review' })).status, 400, 'só https');
  assert.equal(env.DB.units[0].review_url, 'https://g.page/r/AgUaVeRdE/review', 'sem o campo, não muda');
  assert.equal('deliveryOriginAddress' in menuData.units[0], false);
  const privateSettings = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/units', {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env);
  assert.equal(privateSettings.status, 200);
  assert.equal((await privateSettings.json()).units[0].delivery_origin_address, 'Rua de origem, Curitiba');
});

test('products require a non-negative price and accept zero', async () => {
  const env = createEnv();
  const token = await login(env);
  const createProduct = (product) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/products', {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(product),
  }), env);
  const baseProduct = { nome: 'Bolo de Cenoura', categoria: 'bolos', descricao: '' };

  const missingPrice = await createProduct(baseProduct);
  assert.equal(missingPrice.status, 400);
  const negativePrice = await createProduct({ ...baseProduct, preco: -1 });
  assert.equal(negativePrice.status, 400);
  const zeroPrice = await createProduct({ ...baseProduct, preco: 0 });
  assert.equal(zeroPrice.status, 201);
  assert.equal(env.DB.batchStatements[0].boundValues[5], 0);
});

test('menu per store: a product restricted to some stores is listed with them and refused elsewhere', async () => {
  const env = createEnv();
  env.DB.units.push(
    { id: 'store-1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG },
    { id: 'store-2', name: 'Centro', slug: 'centro', whatsapp: '5541999995678', schedule_config: OPEN_WEEKDAYS_CONFIG },
  );
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 });
  env.DB.products.push(
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', category_id: 'bolos', name: 'Bolo de Pamonha', price_cents: 3000, available: 1, all_units: 0, position: 0 },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', category_id: 'bolos', name: 'Bolo de Cenoura', price_cents: 2500, available: 1, all_units: 1, position: 1 },
  );
  const [pamonha, cenoura] = env.DB.products;
  env.DB.productUnits.push({ product_id: pamonha.id, unit_id: 'store-2' });

  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu', { headers: { Origin: origin } }), env)).json();
  const listed = Object.fromEntries(menu.products.map((product) => [product.id, product]));
  assert.deepEqual(listed[pamonha.id].lojas, ['store-2']);
  assert.equal('lojas' in listed[cenoura.id], false);

  const order = (unitId, productId) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId, customerName: 'Cliente', customerPhone: '41999991234', fulfillment: 'pickup', items: [{ productId, quantity: 1 }],
    }),
  }), env);
  const refused = await order('store-1', pamonha.id);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /"Bolo de Pamonha" não está no cardápio desta loja/);
  assert.equal((await order('store-2', pamonha.id)).status, 201);
  assert.equal((await order('store-1', cenoura.id)).status, 201);

  const coupon = await worker.fetch(new Request('https://api.example.workers.dev/api/coupons/validate', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'NADA', unitId: 'store-1', items: [{ productId: pamonha.id, quantity: 1 }] }),
  }), env);
  assert.notEqual(coupon.status, 200);

  const token = await login(env);
  const save = (path, method, body) => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), env);
  const base = { nome: 'Bolo de Pamonha', categoria: 'bolos', descricao: '', preco: 30 };
  assert.equal((await save(`/api/admin/products/${pamonha.id}`, 'PUT', { ...base, lojas: 'store-1' })).status, 400);
  assert.equal((await save(`/api/admin/products/${pamonha.id}`, 'PUT', { ...base, lojas: [1] })).status, 400);

  // "Só nestas": lojas que não existem são ignoradas.
  assert.equal((await save(`/api/admin/products/${pamonha.id}`, 'PUT', { ...base, lojas: ['store-1', 'store-2', 'store-x'] })).status, 200);
  assert.equal(pamonha.all_units, 0);
  assert.deepEqual(env.DB.productUnits.map((row) => row.unit_id).sort(), ['store-1', 'store-2']);
  // Todas as lojas: null.
  assert.equal((await save(`/api/admin/products/${pamonha.id}`, 'PUT', { ...base, lojas: null })).status, 200);
  assert.equal(pamonha.all_units, 1);
  assert.deepEqual(env.DB.productUnits, []);
  // Sem o campo, nada muda.
  await save(`/api/admin/products/${pamonha.id}`, 'PUT', { ...base, lojas: [] });
  assert.equal(pamonha.all_units, 0);
  await save(`/api/admin/products/${pamonha.id}`, 'PUT', base);
  assert.equal(pamonha.all_units, 0);
  assert.ok(!env.DB.batchQueries.some((query) => query.includes('all_units')));

  // Produto novo com "Só nestas".
  const created = await save('/api/admin/products', 'POST', { ...base, nome: 'Broa', lojas: ['store-2'] });
  assert.equal(created.status, 201);
  const insert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO product_units'));
  assert.deepEqual(JSON.parse(insert.boundValues[1]), ['store-2']);
});

test('products with sizes store each size price and use the lowest as the starting price', async () => {
  const env = createEnv();
  const token = await login(env);
  const send = (product, path = '/api/admin/products', method = 'POST') => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(product),
  }), env);
  const base = { nome: 'Bolo de Cenoura', categoria: 'bolos', descricao: '' };
  const sizes = [
    { nome: 'Baby', preco: 22 },
    { nome: 'Médio', preco: 26, disponivel: false },
    { nome: 'Grande', preco: 36, sobEncomenda: true },
  ];

  assert.equal((await send({ ...base, tamanhos: [{ nome: 'Baby', preco: 22 }, { nome: 'baby', preco: 23 }] })).status, 400);
  assert.equal((await send({ ...base, tamanhos: [{ nome: 'Baby', preco: 22, sobEncomenda: 'sim' }] })).status, 400);
  assert.equal((await send({ ...base, tamanhos: [{ nome: 'Baby', preco: -1 }] })).status, 400);
  assert.equal((await send({ ...base, tamanhos: [{ nome: '', preco: 1 }] })).status, 400);
  assert.equal((await send({ ...base, tamanhos: Array.from({ length: 11 }, (_, i) => ({ nome: `T${i}`, preco: 1 })) })).status, 400);

  const created = await send({ ...base, tamanhos: sizes });
  assert.equal(created.status, 201);
  const [productInsert, ...variantInserts] = env.DB.batchStatements;
  assert.equal(productInsert.boundValues[5], 2200);
  assert.equal(variantInserts.length, 3);
  assert.deepEqual(variantInserts.map((statement) => statement.boundValues.slice(2)), [
    // nome, preço, disponível, somente agendado, controla estoque (tamanho novo: sim), posição
    ['Baby', 2200, 1, 0, 1, 0],
    ['Médio', 2600, 0, 0, 1, 1],
    ['Grande', 3600, 1, 1, 1, 2],
  ]);

  // Na edição, ids de tamanhos que já pertencem ao produto são mantidos; ids estranhos são trocados.
  const productId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const keptId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const foreignId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  env.DB.products.push({ id: productId, image_key: null });
  env.DB.variants.push({ id: keptId, product_id: productId, name: 'Baby', price_cents: 2200, available: 1 });
  env.DB.prepare = ((prepare) => function (query) {
    const statement = prepare.call(this, query);
    if (query.startsWith('SELECT image_key, track_stock FROM products WHERE id = ?')) statement.first = async () => ({ image_key: null, track_stock: 0 });
    return statement;
  })(env.DB.prepare);
  const updated = await send(
    { ...base, tamanhos: [{ id: keptId, nome: 'Baby', preco: 24 }, { id: foreignId, nome: 'Grande', preco: 38 }] },
    `/api/admin/products/${productId}`,
    'PUT',
  );
  assert.equal(updated.status, 200);
  const [update, remove, ...inserts] = env.DB.batchStatements;
  assert.equal(update.boundValues[4], 2400);
  assert.match(remove.query, /DELETE FROM product_variants WHERE product_id = \?/);
  assert.equal(inserts[0].boundValues[0], keptId);
  assert.notEqual(inserts[1].boundValues[0], foreignId);
});

test('public menu lists product sizes with their own prices', async () => {
  const env = createEnv();
  env.DB.products.push({ id: 'cake-1', category_id: 'bolos', name: 'Bolo', price_cents: 2200, available: 1, tags: '[]' });
  env.DB.variants.push(
    { id: 'v-baby', product_id: 'cake-1', name: 'Baby', price_cents: 2200, available: 1, position: 0 },
    { id: 'v-grande', product_id: 'cake-1', name: 'Grande', price_cents: 3600, available: 0, position: 1 },
  );
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.deepEqual(menu.products[0].tamanhos, [
    { id: 'v-baby', nome: 'Baby', preco: 22, disponivel: true },
    { id: 'v-grande', nome: 'Grande', preco: 36, disponivel: false },
  ]);
});

test('coberturas: categoria "só com um bolo" recusa pedido sem bolo, aceita com bolo, e o painel liga a marca', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.categories.push(
    { id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0, requires_cake: 0 },
    { id: 'coberturas', name: 'Coberturas no Bolo', icon: 'paintbrush', color: '#688048', description: '', position: 1, requires_cake: 1 },
  );
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo de Cenoura', price_cents: 2200, available: 1, category_id: 'bolos' },
    { id: 'brigadeiro', name: 'Cobertura de Brigadeiro', price_cents: 800, available: 1, category_id: 'coberturas' },
    { id: 'ninho', name: 'Cobertura de Ninho', price_cents: 800, available: 1, category_id: 'coberturas' },
  );
  const order = (items) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Cliente', customerPhone: '41999991234', fulfillment: 'pickup', items }),
  }), env);
  const onlyToppings = await order([{ productId: 'brigadeiro', quantity: 1 }, { productId: 'ninho', quantity: 1 }]);
  assert.equal(onlyToppings.status, 409);
  assert.match((await onlyToppings.json()).error, /"Cobertura de Brigadeiro" só pode ser pedido junto com um bolo/);
  assert.equal((await order([{ productId: 'cake-1', quantity: 1 }, { productId: 'brigadeiro', quantity: 1 }])).status, 201);

  // O cardápio diz quais categorias precisam de bolo; o painel liga e desliga.
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.deepEqual(menu.categories.map((category) => [category.id, category.precisaBolo]), [['bolos', false], ['coberturas', true]]);
  const token = await login(env);
  const patch = (id, body) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/categories/${id}`, {
    method: 'PATCH', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  assert.equal((await patch('coberturas', { precisaBolo: 'sim' })).status, 400);
  assert.equal((await patch('nao-existe', { precisaBolo: true })).status, 404);
  assert.equal((await patch('coberturas', { precisaBolo: false })).status, 200);
  assert.equal(env.DB.categories[1].requires_cake, 0);
  assert.equal((await order([{ productId: 'brigadeiro', quantity: 1 }])).status, 201);
});

test('0037: categoria sem "Conta como bolo" (pudim) não libera cobertura; bolo de verdade libera', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.categories.push(
    { id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0, requires_cake: 0, counts_as_cake: 1 },
    { id: 'pudins', name: 'Pudins', icon: 'cake', color: '#688048', description: '', position: 1, requires_cake: 0, counts_as_cake: 1 },
    { id: 'coberturas', name: 'Coberturas no Bolo', icon: 'paintbrush', color: '#688048', description: '', position: 2, requires_cake: 1, counts_as_cake: 1 },
  );
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo de Cenoura', price_cents: 2200, available: 1, category_id: 'bolos' },
    { id: 'pudim', name: 'Pudim', price_cents: 1500, available: 1, category_id: 'pudins' },
    { id: 'brigadeiro', name: 'Cobertura de Brigadeiro', price_cents: 800, available: 1, category_id: 'coberturas' },
  );
  const order = (items) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Cliente', customerPhone: '41999991234', fulfillment: 'pickup', items }),
  }), env);
  // Padrão: toda categoria sem "Só com bolo" conta (como antes da 0037).
  assert.equal((await order([{ productId: 'pudim', quantity: 1 }, { productId: 'brigadeiro', quantity: 1 }])).status, 201);
  const token = await login(env);
  const patch = (id, body) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/categories/${id}`, {
    method: 'PATCH', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  const off = await patch('pudins', { contaComoBolo: false });
  assert.equal(off.status, 200);
  assert.deepEqual(await off.json(), { ok: true, contaComoBolo: false });
  assert.equal(env.DB.categories[1].counts_as_cake, 0);
  const withPudim = await order([{ productId: 'brigadeiro', quantity: 1 }, { productId: 'pudim', quantity: 1 }]);
  assert.equal(withPudim.status, 409);
  assert.match((await withPudim.json()).error, /"Cobertura de Brigadeiro" só pode ser pedido junto com um bolo/);
  assert.equal((await order([{ productId: 'pudim', quantity: 1 }])).status, 201, 'pudim sozinho continua valendo');
  assert.equal((await order([{ productId: 'pudim', quantity: 1 }, { productId: 'cake-1', quantity: 1 }, { productId: 'brigadeiro', quantity: 1 }])).status, 201);
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.deepEqual(menu.categories.map((category) => [category.id, category.contaComoBolo]), [['bolos', true], ['pudins', false], ['coberturas', false]]);
});

test('orders charge the chosen size and require a valid, available size', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo de Cenoura', price_cents: 2200, available: 1 },
    { id: 'pudim', name: 'Pudim', price_cents: 1500, available: 1 },
  );
  env.DB.variants.push(
    { id: 'v-baby', product_id: 'cake-1', name: 'Baby', price_cents: 2200, available: 1 },
    { id: 'v-grande', product_id: 'cake-1', name: 'Grande', price_cents: 3600, available: 1 },
    { id: 'v-medio', product_id: 'cake-1', name: 'Médio', price_cents: 2600, available: 0 },
  );
  const order = (items) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Cliente', customerPhone: '41999991234', fulfillment: 'pickup', items }),
  }), env);

  const missingSize = await order([{ productId: 'cake-1', quantity: 1 }]);
  assert.equal(missingSize.status, 409);
  assert.match((await missingSize.json()).error, /Escolha um tamanho/);
  assert.equal((await order([{ productId: 'cake-1', variantId: 'v-outro', quantity: 1 }])).status, 409);
  const unavailable = await order([{ productId: 'cake-1', variantId: 'v-medio', quantity: 1 }]);
  assert.match((await unavailable.json()).error, /Médio.*indisponível/);
  assert.equal((await order([{ productId: 'pudim', variantId: 'v-baby', quantity: 1 }])).status, 409);
  assert.equal((await order([
    { productId: 'cake-1', variantId: 'v-baby', quantity: 1 },
    { productId: 'cake-1', variantId: 'v-baby', quantity: 2 },
  ])).status, 400);

  const created = await order([
    { productId: 'cake-1', variantId: 'v-baby', quantity: 2 },
    { productId: 'cake-1', variantId: 'v-grande', quantity: 1 },
    { productId: 'pudim', quantity: 1 },
  ]);
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.subtotalCents, 2 * 2200 + 3600 + 1500);
  assert.deepEqual(body.items.map((item) => [item.name, item.unitPriceCents, item.variantId]), [
    ['Bolo de Cenoura · Baby', 2200, 'v-baby'],
    ['Bolo de Cenoura · Grande', 3600, 'v-grande'],
    ['Pudim', 1500, undefined],
  ]);
});

test('I13: "Sem controle" and "Somente agendado" are saved per product or size, and drop the stock of the item', async () => {
  const env = createEnv();
  const productId = '00000000-0000-4000-8000-000000000001';
  const sizeM = '00000000-0000-4000-8000-0000000000a1';
  const sizeG = '00000000-0000-4000-8000-0000000000a2';
  const broaId = '00000000-0000-4000-8000-000000000002';
  env.DB.units.push({ id: 'hauer', name: 'Hauer' }, { id: 'centro', name: 'Centro' });
  env.DB.products.push(
    { id: productId, name: 'Bolo de Cenoura', available: 1, made_to_order: 0, track_stock: 0 },
    { id: broaId, name: 'Broa', available: 1, made_to_order: 0, track_stock: 1 },
  );
  env.DB.variants.push(
    { id: sizeM, product_id: productId, name: 'Médio', price_cents: 3000, available: 1, made_to_order: 0, track_stock: 1, position: 0 },
    { id: sizeG, product_id: productId, name: 'Grande', price_cents: 4000, available: 1, made_to_order: 0, track_stock: 1, position: 1 },
  );
  env.DB.productStock.push(
    { unit_id: 'hauer', product_id: productId, variant_id: sizeM, quantity: 3, counted_at: 1 },
    { unit_id: 'centro', product_id: productId, variant_id: sizeG, quantity: 2, counted_at: 1 },
    { unit_id: 'hauer', product_id: broaId, variant_id: '', quantity: 5, counted_at: 1 },
  );
  const request = (id, body, token) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${id}/stock-flags`, {
    method: 'PATCH',
    headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), env);

  assert.equal((await request(productId, { controlaEstoque: false })).status, 401);
  const token = await login(env);
  assert.equal((await request(productId, {}, token)).status, 400);
  assert.equal((await request(productId, { controlaEstoque: 'não' }, token)).status, 400);
  assert.equal((await request(productId, { variantId: 'medio', sobEncomenda: true }, token)).status, 400);
  assert.equal((await request('00000000-0000-4000-8000-000000000009', { controlaEstoque: false }, token)).status, 404);
  assert.equal((await request(productId, { variantId: '00000000-0000-4000-8000-0000000000ff', sobEncomenda: true }, token)).status, 409);

  // Grande "Somente agendado": o estoque dele some (nas duas lojas); o do Médio fica.
  const scheduled = await request(productId, { variantId: sizeG, sobEncomenda: true }, token);
  assert.equal(scheduled.status, 200);
  assert.deepEqual(await scheduled.json(), {
    ok: true, controlaEstoque: true, sobEncomenda: true, desativado: false,
    tamanhos: [
      { id: sizeM, controlaEstoque: true, sobEncomenda: false, desativado: false },
      { id: sizeG, controlaEstoque: true, sobEncomenda: true, desativado: false },
    ],
  });
  assert.equal(env.DB.variants[1].made_to_order, 1);
  assert.deepEqual(env.DB.productStock.map((row) => [row.product_id, row.variant_id]), [[productId, sizeM], [broaId, '']]);

  // Médio "Sem controle": sem limite, sem estoque guardado.
  assert.equal((await request(productId, { variantId: sizeM, controlaEstoque: false }, token)).status, 200);
  assert.equal(env.DB.variants[0].track_stock, 0);
  assert.deepEqual(env.DB.productStock.map((row) => row.product_id), [broaId]);

  // Produto inteiro "Somente agendado" e, sem tamanhos, "Sem controle".
  assert.equal((await request(broaId, { controlaEstoque: false }, token)).status, 200);
  assert.deepEqual([env.DB.products[1].track_stock, env.DB.productStock.length], [0, 0]);
  assert.equal((await request(productId, { sobEncomenda: true }, token)).status, 200);
  assert.equal(env.DB.products[0].made_to_order, 1);

  // Estoque só para item controlado.
  const refused = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/stock', {
    method: 'PUT',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'hauer', items: [{ productId: broaId, quantity: 4 }] }),
  }), env);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /"Broa" está como "Sem controle"/);

  // Rotas antigas (seletor "Venda" e planilha do cardápio) não existem mais.
  const old = await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${broaId}/availability`, {
    method: 'PATCH', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"sale":"off"}',
  }), env);
  assert.equal(old.status, 404);
  const sheet = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/catalog/prices', {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"changes":[]}',
  }), env);
  assert.equal(sheet.status, 404);
});
test('I14: "Desativado" per product or size, and "todos os tamanhos" changes every size at once, keeping the stock', async () => {
  const env = createEnv();
  const productId = '00000000-0000-4000-8000-000000000001';
  const sizeM = '00000000-0000-4000-8000-0000000000a1';
  const sizeG = '00000000-0000-4000-8000-0000000000a2';
  const broaId = '00000000-0000-4000-8000-000000000002';
  env.DB.units.push({ id: 'hauer', name: 'Hauer', whatsapp: '5541999999999' });
  env.DB.products.push(
    { id: productId, name: 'Bolo de Cenoura', available: 1, made_to_order: 0, track_stock: 1 },
    { id: broaId, name: 'Broa', available: 1, made_to_order: 0, track_stock: 1 },
  );
  env.DB.variants.push(
    { id: sizeM, product_id: productId, name: 'Médio', price_cents: 3000, available: 1, made_to_order: 0, track_stock: 1, position: 0 },
    { id: sizeG, product_id: productId, name: 'Grande', price_cents: 4000, available: 1, made_to_order: 0, track_stock: 1, position: 1 },
  );
  env.DB.productStock.push(
    { unit_id: 'hauer', product_id: productId, variant_id: sizeM, quantity: 3, counted_at: 1 },
    { unit_id: 'hauer', product_id: broaId, variant_id: '', quantity: 5, counted_at: 1 },
  );
  const token = await login(env);
  const request = (id, body) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${id}/stock-flags`, {
    method: 'PATCH',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), env);

  // Pedidos inválidos: "todos os tamanhos" não vem com um tamanho nem com "Somente agendado".
  assert.equal((await request(productId, { desativado: 'sim' })).status, 400);
  assert.equal((await request(productId, { todosTamanhos: true, variantId: sizeM, desativado: true })).status, 400);
  assert.equal((await request(productId, { todosTamanhos: true, sobEncomenda: true })).status, 400);
  assert.equal((await request(productId, { todosTamanhos: 'sim', desativado: true })).status, 400);
  assert.equal((await request(broaId, { todosTamanhos: true, desativado: true })).status, 409, 'Broa não tem tamanhos');

  // Produto sem tamanhos desativado: some do cardápio, mas o estoque fica guardado.
  const broaOff = await request(broaId, { desativado: true });
  assert.equal(broaOff.status, 200);
  assert.deepEqual(await broaOff.json(), { ok: true, controlaEstoque: true, sobEncomenda: false, desativado: true });
  assert.equal(env.DB.products[1].available, 0);
  assert.equal(env.DB.productStock.find((row) => row.product_id === broaId).quantity, 5);

  // Um tamanho desativado; depois todos sem controle (o estoque do Médio sai) e todos desativados.
  assert.equal((await request(productId, { variantId: sizeG, desativado: true })).status, 200);
  assert.deepEqual(env.DB.variants.map((variant) => variant.available), [1, 0]);
  const untracked = await request(productId, { todosTamanhos: true, controlaEstoque: false });
  assert.equal(untracked.status, 200);
  assert.deepEqual((await untracked.json()).tamanhos.map((size) => size.controlaEstoque), [false, false]);
  assert.deepEqual(env.DB.variants.map((variant) => variant.track_stock), [0, 0]);
  assert.deepEqual(env.DB.productStock.map((row) => row.product_id), [broaId]);
  assert.equal((await request(productId, { todosTamanhos: true, desativado: true })).status, 200);
  assert.deepEqual(env.DB.variants.map((variant) => variant.available), [0, 0]);
  assert.equal(env.DB.products[0].available, 1, 'com tamanhos, quem desativa são os tamanhos');

  // O pedido de um item desativado é recusado.
  const order = await worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': TEST_CLIENT_IP },
    body: JSON.stringify({
      unitId: 'hauer', customerName: 'Ana', customerPhone: '41999999999', fulfillment: 'pickup',
      items: [{ productId: broaId, quantity: 1 }],
    }),
  }), env);
  const refusal = await order.json();
  assert.match(refusal.error, /"Broa" está indisponível/, JSON.stringify(refusal));
  assert.ok(order.status >= 400 && order.status < 500);

  // Reativar tudo: o estoque da Broa continua o mesmo.
  assert.equal((await request(broaId, { desativado: false })).status, 200);
  assert.equal((await request(productId, { todosTamanhos: true, desativado: false })).status, 200);
  assert.deepEqual([env.DB.products[1].available, ...env.DB.variants.map((variant) => variant.available)], [1, 1, 1]);
  assert.equal(env.DB.productStock.find((row) => row.product_id === broaId).quantity, 5);
});

test('authenticated image uploads are stored in R2 and return a public URL', async () => {
  const storedKeys = [];
  const env = createEnv({
    IMAGES: {
      async get() { return null; },
      async put(key) { storedKeys.push(key); },
      async delete() {},
    },
  });
  const token = await login(env);
  const uploadImage = (image) => {
    const form = new FormData();
    form.set('image', image);
    return worker.fetch(new Request('https://api.example.workers.dev/api/admin/upload', {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
      body: form,
    }), env, { waitUntil() {} });
  };
  const originalImage = await uploadImage(new File(['jpeg-bytes'], 'bolo.jpg', { type: 'image/jpeg' }));
  assert.equal(originalImage.status, 400);
  assert.deepEqual(storedKeys, []);

  // S7: o tipo informado não basta; os bytes precisam ser de WebP.
  const fakeWebp = await uploadImage(new File(['<script>alert(1)</script>'], 'bolo.webp', { type: 'image/webp' }));
  assert.equal(fakeWebp.status, 400);
  assert.deepEqual(storedKeys, []);
  const webpBytes = new Uint8Array([...strToU8('RIFF'), 4, 0, 0, 0, ...strToU8('WEBPVP8 '), 0, 0]);
  const response = await uploadImage(new File([webpBytes], 'bolo.webp', { type: 'image/webp' }));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.match(result.imageKey, /^products\/[a-f0-9-]+\.webp$/);
  assert.match(result.imageUrl, /^https:\/\/api\.example\.workers\.dev\/media\/[a-f0-9-]+\.webp$/);
  assert.deepEqual(storedKeys, [result.imageKey]);
});

test('public media requests read the matching object from R2', async () => {
  const imageName = '00000000-0000-4000-8000-000000000001.webp';
  const env = createEnv({
    IMAGES: {
      async get(key) {
        assert.equal(key, `products/${imageName}`);
        return { httpMetadata: { contentType: 'image/webp' }, body: 'image-bytes' };
      },
      async put() {},
      async delete() {},
    },
  });
  const response = await worker.fetch(new Request(`https://api.example.workers.dev/media/${imageName}`), env, {
    waitUntil() {},
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'image/webp');
  assert.equal(await response.text(), 'image-bytes');
});

test('public menu uses Cloudflare edge cache with origin-safe CORS and invalidates on admin changes', async () => {
  const originalCaches = globalThis.caches;
  const cachedResponses = new Map();
  const pendingWrites = [];
  globalThis.caches = {
    default: {
      async match(req) {
        return cachedResponses.get(req.url)?.clone() || null;
      },
      async put(req, res) {
        cachedResponses.set(req.url, res.clone());
      },
      async delete(req) {
        return cachedResponses.delete(req.url);
      },
    },
  };

  try {
    const db = new MockDatabase();
    const productId = '00000000-0000-4000-8000-000000000011';
    db.products.push({
      id: productId,
      category_id: 'cat-1',
      name: 'Bolo de Cenoura',
      description: 'Cobertura',
      tags: '[]',
      price_cents: 4500,
      image_key: null,
      available: 1,
    });
    let menuDbReads = 0;
    const originalPrepare = db.prepare.bind(db);
    db.prepare = (query) => {
      if (query.includes('FROM categories') || query.includes('FROM products ORDER BY')) {
        menuDbReads += 1;
      }
      return originalPrepare(query);
    };

    const env = createEnv({ DB: db });
    const ctx = { waitUntil(promise) { pendingWrites.push(promise); } };
    const first = await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env, ctx);
    await Promise.all(pendingWrites.splice(0));
    assert.equal(first.status, 200);
    // Navegador sempre revalida; só a cópia da borda dura 60 s.
    assert.equal(first.headers.get('Cache-Control'), 'no-cache');
    assert.equal(cachedResponses.get('https://api.example.workers.dev/api/menu').headers.get('Cache-Control'), 'public, s-maxage=60');
    assert.equal(menuDbReads, 2);

    const second = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
      headers: { Origin: origin },
    }), env, ctx);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('Cache-Control'), 'no-cache');
    assert.equal(second.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(menuDbReads, 2);
    assert.equal((await second.json()).products[0].disponivel, true);

    const token = await login(env);
    const adminRead = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
    }), env, ctx);
    assert.equal(adminRead.status, 200);
    assert.equal(adminRead.headers.get('Cache-Control'), 'no-store');
    assert.equal(menuDbReads, 4);

    const toggle = await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${productId}/stock-flags`, {
      method: 'PATCH',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sobEncomenda: true }),
    }), env, ctx);
    assert.equal(toggle.status, 200);
    assert.equal(cachedResponses.size, 0);

    const afterMutation = await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env, ctx);
    await Promise.all(pendingWrites.splice(0));
    assert.equal(menuDbReads, 6);
    assert.equal((await afterMutation.json()).products[0].sobEncomenda, true);
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('receipt PDF starts with the ASCII logo in Courier and ends with a discreet credit', async () => {
  const { createOrderReceiptPdf, RECEIPT_LOGO } = await import('../cloudflare/order-receipt.mjs');
  const hex = (text) => [...text].map((character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
  const pdf = new TextDecoder().decode(createOrderReceiptPdf({
    id: '72f7769b-aaaa-4bbb-8ccc-000000000000',
    unit_name: 'Loja',
    customer_name: 'Ana',
    customer_phone: '5541999991234',
    created_at: Date.UTC(2026, 11, 12, 12),
    status_updated_at: Date.UTC(2026, 11, 12, 13),
    fulfillment: 'pickup',
    items: [{ quantity: 1, name: 'Bolo · Grande', lineTotalCents: 9900 }],
    notes: '',
    subtotal_cents: 9900,
  }));
  assert.ok(Math.max(...RECEIPT_LOGO.map((line) => line.length)) <= 42, 'logo must fit 80 mm at 7 pt Courier');
  assert.match(pdf, /\/BaseFont \/Courier /);
  const logoLine = RECEIPT_LOGO.at(-1);
  const logoAt = pdf.indexOf(`/F3 7 Tf`);
  assert.ok(logoAt > 0 && pdf.includes(hex(logoLine)));
  assert.ok(pdf.indexOf(hex('camutze solutions')) > pdf.indexOf(hex('R$ 99,00')), 'credit comes after the total');
  // Total em destaque à direita, rótulo e valor na mesma linha.
  assert.match(pdf, new RegExp(`/F2 13 Tf [^<]*<${hex('TOTAL')}>`));
  // Títulos em faixa preta com texto branco.
  assert.match(pdf, /q 0 g [^\n]* re f Q/);
  assert.match(pdf, new RegExp(`q 1 g BT /F2 9 Tf [^<]*<${hex('PEDIDO APROVADO')}>`));
  assert.match(pdf, /\[2 2\] 0 d/, 'linha tracejada antes do subtotal');
  // Retirada: nome em destaque (15 pt, negrito) e telefone formatado.
  assert.match(pdf, new RegExp(`/F2 11 Tf [^<]*<${hex('RETIRADA NA LOJA')}>`));
  assert.match(pdf, new RegExp(`/F2 15 Tf [^<]*<${hex('ANA')}>`));
  assert.ok(pdf.includes(hex('Tel.: +55 (41) 99999-1234')));
  // 12:00 UTC = 09:00 em Brasília.
  assert.ok(pdf.includes(hex('#1212090000')), 'order number in DDMMHHMMSS with #');
  assert.match(pdf, new RegExp(`/F2 20 Tf [^<]*<${hex('#1212090000')}>`));

  // Entrega: nome e endereço grandes, entre linhas grossas, antes dos itens.
  const delivery = new TextDecoder().decode(createOrderReceiptPdf({
    id: '72f7769b-aaaa-4bbb-8ccc-000000000001',
    unit_name: 'Loja',
    customer_name: 'Bruno Lima',
    customer_phone: '',
    created_at: Date.UTC(2026, 11, 12, 12),
    status_updated_at: Date.UTC(2026, 11, 12, 13),
    fulfillment: 'delivery',
    delivery_address: 'Rua XV, 10',
    delivery_fee_cents: 800,
    items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 5000 }],
    notes: '',
    subtotal_cents: 5000,
  }));
  assert.match(delivery, new RegExp(`/F2 11 Tf [^<]*<${hex('ENTREGA')}>`));
  assert.match(delivery, new RegExp(`/F2 15 Tf [^<]*<${hex('BRUNO LIMA')}>`));
  assert.match(delivery, new RegExp(`/F2 13 Tf [^<]*<${hex('Rua XV, 10')}>`));
  assert.match(delivery, /q 2 w /, 'linhas grossas em volta do destaque');
  assert.ok(delivery.indexOf(hex('Rua XV, 10')) < delivery.indexOf(hex('ITENS')));
  assert.doesNotMatch(delivery, new RegExp(hex('Tel.: ')));
});

test('delivery receipt has a full-width QR code with a destination-only Maps route', async () => {
  const { createOrderReceiptPdf, deliveryRouteUrl, qrMatrix } = await import('../cloudflare/order-receipt.mjs');
  const url = deliveryRouteUrl('Rua XV, 10 - Centro');
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(parsed.searchParams.get('destination'), 'Rua XV, 10 - Centro');
  assert.equal(parsed.searchParams.has('origin'), false, 'sem origem: parte de onde o motoboy estiver');
  const matrix = qrMatrix(url);
  assert.ok(matrix.length >= 21 && matrix.every((row) => row.length === matrix.length));
  assert.equal(matrix[0][0], true, 'padrão de posição no canto');

  const base = {
    id: 'x', unit_name: 'Loja', customer_name: 'Ana', customer_phone: '',
    created_at: Date.UTC(2026, 11, 12, 12), status_updated_at: Date.UTC(2026, 11, 12, 13),
    items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 5000 }], notes: '', subtotal_cents: 5000,
  };
  const hex = (text) => [...text].map((character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
  const delivery = new TextDecoder().decode(createOrderReceiptPdf({
    ...base, fulfillment: 'delivery', delivery_address: 'Rua XV, 10 - Centro', delivery_fee_cents: 800,
  }));
  const pickup = new TextDecoder().decode(createOrderReceiptPdf({ ...base, fulfillment: 'pickup', delivery_address: '' }));
  assert.ok(delivery.includes(hex('APONTE A C')));
  assert.match(delivery, /q 0 g (?:[\d.]+ [\d.]+ [\d.]+ [\d.]+ re ){20,}f Q/);
  assert.ok(!pickup.includes(hex('APONTE A C')));
  const free = new TextDecoder().decode(createOrderReceiptPdf({
    ...base, fulfillment: 'delivery', delivery_address: 'Rua XV, 10', delivery_fee_cents: 0,
  }));
  assert.match(free, new RegExp(`/F2 9 Tf [^<]*<${hex('GRÁTIS')}>`));
});

test('admin can delete a store without orders and gets 409 when orders exist', async () => {
  const originalCaches = globalThis.caches;
  const deletedCacheUrls = [];
  globalThis.caches = {
    default: {
      async match() { return null; },
      async put() {},
      async delete(req) { deletedCacheUrls.push(req.url); return true; },
    },
  };

  try {
    const db = new MockDatabase();
    db.units.push(
      { id: 'unit-empty', name: 'Loja Vazia', slug: 'loja-vazia' },
      { id: 'unit-busy', name: 'Loja Com Pedido', slug: 'loja-com-pedido' },
    );
    db.orders.push({ id: 'order-1', unit_id: 'unit-busy', status: 'pending' });
    db.units.push({ id: 'unit-closed', name: 'Loja Fechada', slug: 'loja-fechada' });
    db.orders.push(
      { id: 'order-2', unit_id: 'unit-closed', status: 'approved', closed_at: 1 },
      { id: 'order-3', unit_id: 'unit-closed', status: 'rejected', closed_at: 1 },
    );
    const originalPrepare = db.prepare.bind(db);
    db.prepare = (query) => {
      const stmt = originalPrepare(query);
      if (query.includes('FROM orders WHERE unit_id = ?')) {
        let boundUnitId = '';
        return {
          query,
          bind(unitId) { boundUnitId = unitId; return this; },
          get boundValues() { return [boundUnitId]; },
          async first() {
            const orders = db.orders.filter((order) => order.unit_id === boundUnitId);
            return { total: orders.length, closed: orders.filter((order) => order.closed_at != null).length };
          },
        };
      }
      return stmt;
    };
    const originalBatch = db.batch.bind(db);
    db.batch = async (statements) => {
      const result = await originalBatch(statements);
      for (const stmt of statements) {
        if (stmt.query.startsWith('DELETE FROM units WHERE id = ?')) {
          db.units = db.units.filter((unit) => unit.id !== stmt.boundValues[0]);
        }
        if (stmt.query.startsWith('DELETE FROM orders WHERE unit_id = ?')) {
          db.orders = db.orders.filter((order) => order.unit_id !== stmt.boundValues[0]);
        }
      }
      return result;
    };

    const env = createEnv({ DB: db });
    const unauth = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/units/unit-empty', {
      method: 'DELETE',
      headers: { Origin: origin },
    }), env);
    assert.equal(unauth.status, 401);

    const token = await login(env);
    const del = (id) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/units/${id}`, {
      method: 'DELETE',
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
    }), env);

    assert.equal((await del('unit-missing')).status, 404);

    const busy = await del('unit-busy');
    assert.equal(busy.status, 409);
    assert.deepEqual(await busy.json(), {
      error: 'Esta loja tem 1 pedido(s). Para apagá-la, confirme que os pedidos também serão apagados.',
      orderCount: 1,
      closedOrderCount: 0,
    });
    assert.equal(db.units.some((unit) => unit.id === 'unit-busy'), true);

    // Caixa fechado: os pedidos saem do histórico, mas a loja continua com pedidos.
    const closed = await del('unit-closed');
    assert.equal(closed.status, 409);
    const closedBody = await closed.json();
    assert.match(closedBody.error, /^Esta loja tem 2 pedido\(s\) \(todos já fechados no caixa\)/);
    assert.equal(closedBody.closedOrderCount, 2);
    assert.equal(db.units.some((unit) => unit.id === 'unit-closed'), true);

    // Com a confirmação explícita, apaga os pedidos e a loja.
    const forced = await del('unit-closed?pedidos=apagar');
    assert.equal(forced.status, 200);
    assert.deepEqual(await forced.json(), { ok: true, deletedOrders: 2 });
    assert.equal(db.units.some((unit) => unit.id === 'unit-closed'), false);
    assert.equal(db.orders.some((order) => order.unit_id === 'unit-closed'), false);
    assert.equal(db.orders.some((order) => order.unit_id === 'unit-busy'), true, 'pedidos de outras lojas ficam');
    db.batchQueries.length = 0;
    deletedCacheUrls.length = 0;

    const deleted = await del('unit-empty');
    assert.equal(deleted.status, 200);
    assert.equal(db.units.some((unit) => unit.id === 'unit-empty'), false);
    assert.deepEqual(db.batchQueries, [
      'DELETE FROM coupons WHERE unit_id = ?', 'DELETE FROM promotions WHERE unit_id = ?',
      'DELETE FROM product_units WHERE unit_id = ?', 'DELETE FROM product_sales WHERE unit_id = ?', 'DELETE FROM sales_orders WHERE unit_id = ?', 'DELETE FROM product_stock WHERE unit_id = ?', 'DELETE FROM units WHERE id = ?',
    ]);
    assert.deepEqual(deletedCacheUrls, ['https://api.example.workers.dev/api/menu']);
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('order number is DDMMHHMMSS in Brasília time', async () => {
  const { formatOrderNumber } = await import('../cloudflare/order-receipt.mjs');
  assert.equal(formatOrderNumber(Date.UTC(2026, 11, 12, 18, 30, 45)), '1212153045');
  // Meia-noite em Brasília (03:00 UTC) vira 00, não 24, e já conta como o dia seguinte.
  assert.equal(formatOrderNumber(Date.UTC(2026, 11, 13, 3, 0, 5)), '1312000005');
  assert.equal(formatOrderNumber(Date.UTC(2026, 0, 2, 2, 59, 59)), '0101235959');
});

/* ---------- Pedidos agendados ---------- */

const SCHEDULE_ON = JSON.stringify({
  enabled: true,
  leadTimeHours: 0,
  maxDaysAhead: 30,
  closedWeekdays: [],
  blockedDates: [],
  slots: [{ id: '09-12', label: 'Manhã', capacity: 2 }, { id: '15-18', capacity: 5 }],
});

test('T03: /api/menu exposes each store public agenda without slot capacity', async () => {
  const env = createEnv();
  env.DB.units.push(
    { id: 'store-on', name: 'Ligada', slug: 'ligada', whatsapp: '5541999991234', custom_links: '[]', schedule_config: SCHEDULE_ON },
    { id: 'store-off', name: 'Antiga', slug: 'antiga', whatsapp: '', custom_links: '[]' },
  );
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  const [on, off] = menu.units;
  assert.equal(on.agenda.enabled, true);
  assert.deepEqual(on.agenda.slots, [{ id: '09-12', label: 'Manhã' }, { id: '15-18', label: '15h–18h' }]);
  assert.deepEqual(on.agenda.closedWeekdays, []);
  assert.equal(JSON.stringify(on.agenda).includes('capacity'), false);
  assert.equal(off.agenda.enabled, false, 'loja sem schedule_config fica desligada');
});

test('T04: products can be made to order, with an optional lead time', async () => {
  const env = createEnv();
  const token = await login(env);
  const send = (product, path = '/api/admin/products', method = 'POST') => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(product),
  }), env);
  const base = { nome: 'Bolo Decorado', categoria: 'bolos', descricao: '', preco: 120 };

  assert.equal((await send({ ...base, sobEncomenda: 'sim' })).status, 400);
  assert.equal((await send({ ...base, sobEncomenda: true, antecedenciaHoras: -1 })).status, 400);
  assert.equal((await send({ ...base, sobEncomenda: true, antecedenciaHoras: 1.5 })).status, 400);
  assert.equal((await send({ ...base, sobEncomenda: true, antecedenciaHoras: 721 })).status, 400);

  assert.equal((await send({ ...base, sobEncomenda: true, antecedenciaHoras: 48 })).status, 201);
  const insert = env.DB.batchStatements[0];
  assert.match(insert.query, /available, made_to_order, track_stock, lead_time_hours, position/);
  // disponível, somente agendado, controla estoque (produto novo: sim, I13), antecedência
  assert.deepEqual(insert.boundValues.slice(7, 11), [1, 1, 1, 48]);

  // Sem os campos: produto comum, controlado, antecedência da loja. "Sem controle" grava 0.
  assert.equal((await send({ ...base, antecedenciaHoras: null })).status, 201);
  assert.deepEqual(env.DB.batchStatements[0].boundValues.slice(8, 11), [0, 1, null]);
  assert.equal((await send({ ...base, controlaEstoque: 'sim' })).status, 400);
  assert.equal((await send({ ...base, controlaEstoque: false })).status, 201);
  assert.equal(env.DB.batchStatements[0].boundValues[9], 0);

  // Edição grava os dois campos antes do id.
  const productId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  env.DB.prepare = ((prepare) => function (query) {
    const statement = prepare.call(this, query);
    if (query.startsWith('SELECT image_key, track_stock FROM products WHERE id = ?')) statement.first = async () => ({ image_key: null, track_stock: 0 });
    return statement;
  })(env.DB.prepare);
  assert.equal((await send({ ...base, sobEncomenda: true, antecedenciaHoras: 72 }, `/api/admin/products/${productId}`, 'PUT')).status, 200);
  const update = env.DB.batchStatements[0];
  assert.match(update.query, /available = \?, made_to_order = \?, track_stock = \?, lead_time_hours = \? WHERE id = \?/);
  // Sem controlaEstoque, a edição mantém o que o produto tinha (0).
  assert.deepEqual(update.boundValues.slice(-4), [1, 0, 72, productId]);
  // Somente agendado: o estoque do produto é apagado na mesma batch.
  assert.deepEqual([env.DB.batchStatements.at(-1).query, env.DB.batchStatements.at(-1).boundValues], ['DELETE FROM product_stock WHERE product_id = ?', [productId]]);

  // O cardápio recebe sobEncomenda e antecedenciaHoras.
  env.DB.products.length = 0;
  env.DB.products.push(
    { id: 'p-1', category_id: 'bolos', name: 'Decorado', price_cents: 12000, available: 1, made_to_order: 1, lead_time_hours: 48, tags: '[]' },
    { id: 'p-2', category_id: 'bolos', name: 'Fubá', price_cents: 3000, available: 1, tags: '[]' },
  );
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.deepEqual(menu.products.map((product) => [product.sobEncomenda, product.antecedenciaHoras, product.controlaEstoque]), [[true, 48, false], [false, null, false]]);
});

test('T05: admin reads and saves a store agenda, which reaches the public menu', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', slug: 'loja', whatsapp: '5541999991234', custom_links: '[]' });
  const token = await login(env);
  const agenda = (method, body, headers = { Origin: origin, Authorization: `Bearer ${token}` }, id = 'store-1') =>
    worker.fetch(new Request(`https://api.example.workers.dev/api/admin/units/${id}/agenda`, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env);

  assert.equal((await agenda('GET', null, { Origin: origin })).status, 401);
  assert.equal((await agenda('PUT', { enabled: true }, { Origin: origin })).status, 401);

  // Sem config: o padrão, desligado, com as vagas de cada faixa.
  const initial = await (await agenda('GET')).json();
  assert.equal(initial.agenda.enabled, false);
  assert.equal(initial.agenda.slots[0].capacity, 5);
  assert.equal((await agenda('GET', null, undefined, 'nao-existe')).status, 404);

  const invalid = await agenda('PUT', { enabled: true, slots: [{ id: '12-09', capacity: 1 }] });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /início antes do fim/);
  assert.equal((await agenda('PUT', { enabled: true }, undefined, 'nao-existe')).status, 404);

  const saved = await agenda('PUT', { enabled: true, closedWeekdays: [1], slots: [{ id: '09-12', capacity: 3 }] });
  assert.equal(saved.status, 200);
  const savedData = await saved.json();
  assert.deepEqual(savedData.agenda.slots, [{ id: '09-12', label: '9h–12h', capacity: 3 }]);
  assert.deepEqual(savedData.agenda.closedWeekdays, [1]);
  assert.equal(JSON.parse(env.DB.units[0].schedule_config).enabled, true);
  assert.equal((await (await agenda('GET')).json()).agenda.slots[0].capacity, 3);

  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.equal(menu.units[0].agenda.enabled, true);
  assert.deepEqual(menu.units[0].agenda.closedWeekdays, [1]);
});

function postOrder(env, body) {
  return worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Cliente', customerPhone: '41999991234', fulfillment: 'pickup', ...body }),
  }), env);
}

test('T06: an order with a made-to-order item must be scheduled', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG });
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 },
    { id: 'cake-2', name: 'Decorado', price_cents: 12000, available: 1, made_to_order: 1, lead_time_hours: 48 },
  );
  assert.equal((await postOrder(env, { items: [{ productId: 'cake-1', quantity: 1 }] })).status, 201);
  const refused = await postOrder(env, { items: [{ productId: 'cake-1', quantity: 1 }, { productId: 'cake-2', quantity: 1 }] });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, 'Este pedido tem item sob encomenda: escolha uma data.');
  assert.equal(env.DB.orders.length, 1);
});

test('I10: a size marked "Só agendado" needs a date and brings the product lead time to the agenda', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: SCHEDULE_ON });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1, made_to_order: 0, lead_time_hours: 72 });
  env.DB.variants.push(
    { id: 'size-m', product_id: 'cake-1', name: 'Médio', price_cents: 2500, available: 1, made_to_order: 0 },
    { id: 'size-g', product_id: 'cake-1', name: 'Grande', price_cents: 4000, available: 1, made_to_order: 1 },
  );
  // Médio é pronta entrega; o Grande, só agendado.
  assert.equal((await postOrder(env, { unitId: 'store-1', items: [{ productId: 'cake-1', variantId: 'size-m', quantity: 1 }] })).status, 201);
  const refused = await postOrder(env, { unitId: 'store-1', items: [{ productId: 'cake-1', variantId: 'size-g', quantity: 1 }] });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, 'Este pedido tem item sob encomenda: escolha uma data.');

  const get = async (query) => (await (await worker.fetch(new Request(`https://api.example.workers.dev/api/units/store-1/agenda${query}`, { headers: { Origin: origin } }), env)).json()).days;
  const today = brasiliaToday().date;
  assert.ok((await get('?itens=cake-1%7Csize-m'))[0].date < addDays(today, 3));
  assert.ok((await get('?itens=cake-1%7Csize-g'))[0].date >= addDays(today, 3));

  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu', { headers: { Origin: origin } }), env)).json();
  assert.deepEqual(menu.products[0].tamanhos.map((size) => [size.nome, size.sobEncomenda === true]), [['Médio', false], ['Grande', true]]);
});

test('T06b: immediate orders are blocked on closed weekdays even if scheduling is disabled', async () => {
  const { addDays, brasiliaToday, weekdayOf } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  const today = brasiliaToday().date;
  const closedDate = addDays(today, 5);
  const config = {
    enabled: false,
    closedWeekdays: [weekdayOf(today)],
    blockedDates: [],
    slots: [{ id: '09-12', capacity: 5 }],
  };
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: JSON.stringify(config) });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const items = [{ productId: 'cake-1', quantity: 1 }];

  const closed = await postOrder(env, { items });
  assert.equal(closed.status, 409);
  assert.match((await closed.json()).error, /fechada hoje/);
  assert.equal(env.DB.orders.length, 0);

  config.closedWeekdays = [weekdayOf(closedDate)];
  env.DB.units[0].schedule_config = JSON.stringify(config);
  assert.equal((await postOrder(env, { items })).status, 201);
  assert.equal(env.DB.orders.length, 1);
});

test('T06d: on a closed day with the agenda on, "as soon as possible" is refused but an open date is accepted', async () => {
  const { addDays, brasiliaToday, weekdayOf } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  const today = brasiliaToday().date;
  const config = { ...JSON.parse(SCHEDULE_ON), closedWeekdays: [weekdayOf(today)] };
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: JSON.stringify(config) });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const items = [{ productId: 'cake-1', quantity: 1 }];

  const asap = await postOrder(env, { items });
  assert.equal(asap.status, 409);
  assert.match((await asap.json()).error, /fechada hoje\. Escolha um agendamento/);
  assert.equal(env.DB.orders.length, 0);

  // Uma data aberta (amanhã é outro dia da semana) passa, mesmo com hoje fechado.
  const openDate = addDays(today, 1);
  const scheduled = await postOrder(env, { items, customerPhone: '41999991234', agendamento: { data: openDate, faixa: '15-18' } });
  assert.equal(scheduled.status, 201);
  assert.equal(env.DB.orders.length, 1);
  assert.equal(env.DB.orders[0].scheduled_date, openDate);
});

test('T06c: a scheduled order is rejected for a closed weekday even when today is open', async () => {
  const { addDays, brasiliaToday, weekdayOf } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  const today = brasiliaToday().date;
  const closedDate = addDays(today, 5);
  const config = { ...JSON.parse(SCHEDULE_ON), closedWeekdays: [weekdayOf(closedDate)] };
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: JSON.stringify(config) });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });

  const response = await postOrder(env, {
    items: [{ productId: 'cake-1', quantity: 1 }],
    customerPhone: '41999991234',
    agendamento: { data: closedDate, faixa: '09-12' },
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /não atende nessa data/);
  assert.equal(env.DB.orders.length, 0);
});

test('T07: public agenda lists days with remaining slots and applies made-to-order lead time', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  env.DB.units.push(
    { id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: SCHEDULE_ON },
    { id: 'store-off', name: 'Desligada', whatsapp: '5541999991234' },
  );
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 },
    { id: 'cake-2', name: 'Decorado', price_cents: 12000, available: 1, made_to_order: 1, lead_time_hours: 72 },
  );
  const today = brasiliaToday().date;
  const in5 = addDays(today, 5);
  env.DB.orders.push(
    { id: 'o1', unit_id: 'store-1', status: 'pending', scheduled_date: in5, scheduled_slot: '09-12' },
    { id: 'o2', unit_id: 'store-1', status: 'approved', scheduled_date: in5, scheduled_slot: '15-18' },
    { id: 'o3', unit_id: 'store-1', status: 'rejected', scheduled_date: in5, scheduled_slot: '09-12' },
    { id: 'o4', unit_id: 'store-off', status: 'pending', scheduled_date: in5, scheduled_slot: '09-12' },
  );
  const get = (path) => worker.fetch(new Request(`https://api.example.workers.dev${path}`, { headers: { Origin: origin } }), env);

  const response = await get('/api/units/store-1/agenda');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const { days } = await response.json();
  const day5 = days.find((day) => day.date === in5);
  assert.deepEqual(day5.slots.map((slot) => [slot.id, slot.vagas]), [['09-12', 1], ['15-18', 4]]);
  assert.equal(days.at(-1).date, addDays(today, 30));

  // Item sob encomenda com 72 h: nenhum dia antes de hoje + 3.
  const withItem = await (await get('/api/units/store-1/agenda?itens=cake-1,cake-2')).json();
  assert.ok(withItem.days[0].date >= addDays(today, 3));
  assert.ok(withItem.days.length < days.length);

  assert.deepEqual(await (await get('/api/units/store-off/agenda')).json(), { days: [] });
  assert.equal((await get('/api/units/nao-existe/agenda')).status, 404);
  assert.equal((await get('/api/units/store-1/agenda?itens=a%20b')).status, 400);
});

test('T08: scheduled orders need a phone and a valid date and slot', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  env.DB.units.push(
    { id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: SCHEDULE_ON },
    { id: 'store-off', name: 'Desligada', whatsapp: '5541999991234' },
  );
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 },
    { id: 'cake-2', name: 'Decorado', price_cents: 12000, available: 1, made_to_order: 1, lead_time_hours: 72 },
  );
  const today = brasiliaToday().date;
  const in5 = addDays(today, 5);
  const items = [{ productId: 'cake-1', quantity: 1 }];
  const phone = '41999991234';
  const error = async (body) => {
    const response = await postOrder(env, body);
    return [response.status, (await response.json()).error];
  };

  assert.deepEqual(await error({ items, customerPhone: phone, agendamento: 'amanhã' }), [400, 'Escolha a data e a faixa de horário do agendamento.']);
  assert.deepEqual(await error({ items, customerPhone: '', agendamento: { data: in5, faixa: '09-12' } }), [400, 'Informe o seu WhatsApp com DDD para registrar o pedido.']);
  assert.match((await error({ items, customerPhone: phone, agendamento: { data: in5, faixa: '10-11' } }))[1], /faixa de horário válida/);
  assert.match((await error({ items, customerPhone: phone, agendamento: { data: addDays(today, 31), faixa: '09-12' } }))[1], /próximos 30 dias/);
  assert.match((await error({ items, customerPhone: phone, unitId: 'store-off', agendamento: { data: in5, faixa: '09-12' } }))[1], /não está aceitando/);
  // Item sob encomenda com 72 h não aceita amanhã.
  const withItem = [...items, { productId: 'cake-2', quantity: 1 }];
  assert.match((await error({ items: withItem, customerPhone: phone, agendamento: { data: addDays(today, 1), faixa: '15-18' } }))[1], /72 h de antecedência/);
  assert.equal(env.DB.orders.length, 0);

  const created = await postOrder(env, { items: withItem, customerPhone: phone, agendamento: { data: in5, faixa: '09-12' } });
  assert.equal(created.status, 201);
  const order = await created.json();
  assert.equal(order.scheduledDate, in5);
  assert.equal(order.scheduledSlot, '09-12');
  assert.match(order.scheduledLabel, /^(dom|seg|ter|qua|qui|sex|sáb) \d{2}\/\d{2} · Manhã$/);
  assert.deepEqual([env.DB.orders[0].scheduled_date, env.DB.orders[0].scheduled_slot], [in5, '09-12']);

  // Pedido comum continua sem agendamento.
  const plain = await (await postOrder(env, { items })).json();
  assert.deepEqual([plain.scheduledDate, plain.scheduledSlot, plain.scheduledLabel], [null, null, '']);
});

test('T09: the last slot vacancy goes to only one of two orders', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  const oneVacancy = JSON.stringify({ ...JSON.parse(SCHEDULE_ON), slots: [{ id: '09-12', capacity: 1 }] });
  env.DB.units.push({ id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: oneVacancy });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  const body = {
    items: [{ productId: 'cake-1', quantity: 1 }],
    customerPhone: '41999991234',
    agendamento: { data: addDays(brasiliaToday().date, 5), faixa: '09-12' },
  };
  const [first, second] = await Promise.all([postOrder(env, body), postOrder(env, body)]);
  assert.deepEqual([first.status, second.status].sort(), [201, 409]);
  const refused = first.status === 409 ? first : second;
  assert.equal((await refused.json()).error, 'Essa faixa acabou de esgotar. Escolha outro horário.');
  assert.equal(env.DB.orders.length, 1);

  // Rejeitar libera a vaga; pedido "o quanto antes" nunca é barrado pela faixa.
  env.DB.orders[0].status = 'rejected';
  assert.equal((await postOrder(env, body)).status, 201);
  assert.equal((await postOrder(env, { items: body.items })).status, 201);
  assert.equal(env.DB.orders.length, 3);
});

test('T10: admin orders carry the schedule fields and label', async () => {
  const env = createEnv();
  const config = JSON.stringify({ ...JSON.parse(SCHEDULE_ON), slots: [{ id: '09-12', capacity: 5 }] });
  env.DB.units.push({ id: 'store-1', name: 'Loja', schedule_config: config });
  env.DB.orders.push(
    { ...makeOrderRecord({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }), scheduled_date: '2026-12-19', scheduled_slot: '09-12' },
    // Faixa que saiu da config continua legível pelo id.
    { ...makeOrderRecord({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }), scheduled_date: '2026-12-21', scheduled_slot: '15-18' },
    makeOrderRecord({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }),
  );
  const token = await login(env);
  const response = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=pending', {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env);
  const { orders } = await response.json();
  const byId = Object.fromEntries(orders.map((order) => [order.id[0], order]));
  assert.deepEqual([byId.a.scheduledDate, byId.a.scheduledSlot, byId.a.scheduledLabel], ['2026-12-19', '09-12', 'sáb 19/12 · 9h–12h']);
  assert.equal(byId.b.scheduledLabel, 'seg 21/12 · 15h–18h');
  assert.deepEqual([byId.c.scheduledDate, byId.c.scheduledSlot, byId.c.scheduledLabel], [null, null, '']);
});

test('T11: the scheduled view lists pending and approved orders from today on, in agenda order', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', schedule_config: SCHEDULE_ON });
  const today = brasiliaToday().date;
  const scheduled = (id, status, date, slot) => ({ ...makeOrderRecord({ id, status }), scheduled_date: date, scheduled_slot: slot });
  env.DB.orders.push(
    scheduled('a2', 'approved', addDays(today, 1), '15-18'),
    scheduled('a1', 'pending', addDays(today, 1), '09-12'),
    scheduled('a0', 'approved', today, '15-18'),
    scheduled('old', 'approved', addDays(today, -1), '09-12'),
    scheduled('rej', 'rejected', addDays(today, 2), '09-12'),
    makeOrderRecord({ id: 'asap' }),
  );
  const token = await login(env);
  const list = (view) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/orders?view=${view}`, {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env);
  const response = await list('scheduled');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).orders.map((order) => order.id), ['a0', 'a1', 'a2']);
  const invalid = await list('outra');
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /agendados/);
});

test('T12: closing the register never closes nor purges approved orders scheduled after today', async () => {
  const { addDays, brasiliaToday } = await import('../cloudflare/schedule.mjs');
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Loja', schedule_config: SCHEDULE_ON });
  const today = brasiliaToday().date;
  const tomorrow = addDays(today, 1);
  const scheduled = (id, status, date) => ({ ...makeOrderRecord({ id, status }), scheduled_date: date, scheduled_slot: '09-12' });
  env.DB.orders.push(
    scheduled('future-approved', 'approved', tomorrow),
    makeOrderRecord({ id: 'asap-approved', status: 'approved' }),
    scheduled('future-rejected', 'rejected', tomorrow),
    scheduled('today-approved', 'approved', today),
    scheduled('past-approved', 'approved', addDays(today, -2)),
    scheduled('future-pending', 'pending', tomorrow),
  );
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = (path, body = {}) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/orders/${path}`, {
    method: 'POST', headers, body: JSON.stringify(body),
  }), env);

  const closed = await (await post('close')).json();
  assert.deepEqual(closed.orders.map((order) => order.id).sort(), ['asap-approved', 'future-rejected', 'past-approved', 'today-approved']);
  // O CSV recebe a data agendada dos pedidos fechados.
  assert.equal(closed.orders.find((order) => order.id === 'today-approved').scheduledDate, today);

  assert.deepEqual(await (await post('purge', { closedAt: closed.closedAt })).json(), { deleted: 4 });
  assert.deepEqual(env.DB.orders.map((order) => order.id).sort(), ['future-approved', 'future-pending']);
  assert.equal(env.DB.orders.find((order) => order.id === 'future-approved').closed_at, undefined);

  // A encomenda continua na lista de agendados.
  const list = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=scheduled', { headers }), env);
  assert.deepEqual((await list.json()).orders.map((order) => order.id).sort(), ['future-approved', 'future-pending']);
});

test('T13: the receipt shows the scheduled date and slot in a highlighted bar', async () => {
  const { createOrderReceiptPdf } = await import('../cloudflare/order-receipt.mjs');
  const hex = (text) => [...text].map((character) => {
    const code = character === '–' ? 150 : character.charCodeAt(0);
    return code.toString(16).padStart(2, '0');
  }).join('').toUpperCase();
  const base = {
    id: 'x', unit_name: 'Loja', customer_name: 'Ana', customer_phone: '', fulfillment: 'pickup', delivery_address: '',
    created_at: Date.UTC(2026, 11, 12, 12), status_updated_at: Date.UTC(2026, 11, 12, 13),
    items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 5000 }], notes: '', subtotal_cents: 5000,
  };
  const scheduled = new TextDecoder().decode(createOrderReceiptPdf({ ...base, scheduled_label: 'sáb 19/12 · 9h–12h' }));
  assert.match(scheduled, new RegExp(`q 1 g BT /F2 11 Tf [^<]*<${hex('AGENDADO')}>`));
  assert.match(scheduled, new RegExp(`/F2 13 Tf [^<]*<${hex('SÁB 19/12 · 9h–12h')}>`));
  assert.ok(scheduled.indexOf(hex('AGENDADO')) < scheduled.indexOf(hex('RETIRADA NA LOJA')));
  const plain = new TextDecoder().decode(createOrderReceiptPdf(base));
  assert.ok(!plain.includes(hex('AGENDADO')));

  // O Worker monta o rótulo a partir da agenda da loja ao servir o PDF.
  const env = createEnv();
  const config = JSON.stringify({ ...JSON.parse(SCHEDULE_ON), slots: [{ id: '09-12', label: 'Manhã', capacity: 5 }] });
  env.DB.units.push({ id: 'store-1', name: 'Loja', schedule_config: config });
  const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  env.DB.orders.push({ ...makeOrderRecord({ id: orderId, status: 'approved' }), scheduled_date: '2026-12-19', scheduled_slot: '09-12' });
  const token = await login(env);
  const link = await (await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/orders/${orderId}/receipt-link`, {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env)).json();
  const pdf = new TextDecoder().decode(await (await worker.fetch(new Request(link.url), env)).arrayBuffer());
  assert.ok(pdf.includes(hex('SÁB 19/12 · Manhã')));
});

test('T14: backup v3 keeps the agenda, made-to-order products and scheduled orders; v2 still imports', async () => {
  const env = createEnv();
  const config = JSON.stringify({ ...JSON.parse(SCHEDULE_ON) });
  env.DB.units.push({
    id: 'store-1', name: 'Loja', slug: 'loja', whatsapp: '', position: 0, location_url: '', instagram_url: '',
    delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '', custom_links: '[]', schedule_config: config,
  });
  env.DB.categories = [{ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 }];
  env.DB.products = [{
    id: 'bolo', category_id: 'bolos', name: 'Bolo', description: '', tags: '[]', price_cents: 5000,
    image_key: null, available: 1, made_to_order: 1, lead_time_hours: 48, position: 0,
  }];
  const items = JSON.stringify([{ productId: 'bolo', name: 'Bolo', quantity: 1, unitPriceCents: 5000, lineTotalCents: 5000 }]);
  const order = {
    id: 'agendado', unit_id: 'store-1', customer_name: 'Ana', customer_phone: '5541999991234', items, notes: '',
    fulfillment: 'pickup', delivery_address: '', subtotal_cents: 5000, status: 'approved', payment_status: 'pending',
    created_at: Date.now(), scheduled_date: '2026-12-19', scheduled_slot: '09-12', calendar_event_id: null, calendar_sync_error: null,
  };
  env.DB.orders.push(order);
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };

  const exported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env);
  assert.equal(exported.status, 200);
  const { backup } = await exported.json();
  assert.equal(backup.version, 18);
  assert.equal(backup.tables.units[0].schedule_config, config);
  assert.equal(backup.tables.products[0].made_to_order, 1);
  assert.equal(backup.tables.products[0].lead_time_hours, 48);
  assert.equal(backup.tables.orders[0].scheduled_date, '2026-12-19');

  const importBackup = (data) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup: data, images: {} }),
  }), env);
  const withOrder = (changes) => ({ ...backup, tables: { ...backup.tables, orders: [{ ...order, ...changes }] } });

  const imported = await importBackup(backup);
  assert.equal(imported.status, 200);
  const ordersInsert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO orders'));
  assert.match(ordersInsert.query, /scheduled_date, scheduled_slot, calendar_event_id, calendar_sync_error, coupon_code, discount_cents, progress, progress_updated_at, progress_auto, public_code, source, rejection_reason\) SELECT/);
  assert.match(ordersInsert.query, /COALESCE\(json_extract\(value, '\$\.source'\), 'site'\)/);
  assert.equal((await importBackup(withOrder({ source: 'whatsapp' }))).status, 400);
  assert.equal((await importBackup(withOrder({ source: 'painel' }))).status, 200);
  assert.equal(JSON.parse(ordersInsert.boundValues[0])[0].scheduled_slot, '09-12');
  assert.match(env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO units')).query,
    /COALESCE\(json_extract\(value, '\$\.schedule_config'\), '\{\}'\)/);
  assert.match(env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO units')).query,
    /delivery_fee_cents, review_url, link_order\) SELECT .*json_extract\(value, '\$\.delivery_fee_cents'\), /);
  for (const fee of [-1, 50001, 1.5, '800']) {
    const badFee = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], delivery_fee_cents: fee }] } };
    assert.equal((await importBackup(badFee)).status, 400, `frete ${fee}`);
  }
  // Versão 9 (migration 0025): link de avaliação do Google; ausente nas versões antigas = vazio.
  assert.match(env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO units')).query,
    /review_url, link_order\) SELECT .*COALESCE\(json_extract\(value, '\$\.review_url'\), ''\), /);
  const badReview = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], review_url: 'http://g.page/x' }] } };
  assert.equal((await importBackup(badReview)).status, 400, 'link de avaliação sem https');
  const goodReview = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], review_url: 'https://g.page/r/x/review' }] } };
  assert.equal((await importBackup(goodReview)).status, 200);
  // Versão 10 (migration 0026): ordem dos botões do Linktree.
  assert.match(env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO units')).query,
    /review_url, link_order\) SELECT .*COALESCE\(json_extract\(value, '\$\.link_order'\), '\[\]'\) FROM/);
  for (const order of ['["menu","menu"]', '{"a":1}', 'x', '["tiktok"]']) {
    const badOrder = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], link_order: order }] } };
    assert.equal((await importBackup(badOrder)).status, 400, `ordem ${order}`);
  }
  const goodOrder = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], link_order: '["ifood","menu"]' }] } };
  assert.equal((await importBackup(goodOrder)).status, 200);
  const goodFee = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], delivery_fee_cents: 800 }] } };
  assert.equal((await importBackup(goodFee)).status, 200);
  assert.match(env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO products')).query,
    /COALESCE\(json_extract\(value, '\$\.made_to_order'\), 0\)/);

  for (const changes of [
    { scheduled_date: '2026-02-30' },
    { scheduled_slot: '12-09' },
    { scheduled_slot: null },
    { calendar_event_id: 42 },
  ]) {
    assert.equal((await importBackup(withOrder(changes))).status, 400, JSON.stringify(changes));
  }
  const badProduct = { ...backup, tables: { ...backup.tables, products: [{ ...backup.tables.products[0], lead_time_hours: 721 }] } };
  assert.equal((await importBackup(badProduct)).status, 400);
  const badUnit = { ...backup, tables: { ...backup.tables, units: [{ ...backup.tables.units[0], schedule_config: 'x'.repeat(10001) }] } };
  assert.equal((await importBackup(badUnit)).status, 400);

  // Backup v2: sem as colunas novas; a restauração usa os padrões do schema.
  const strip = (row, fields) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  const v2 = {
    ...backup,
    version: 2,
    tables: {
      ...backup.tables,
      units: backup.tables.units.map((row) => strip(row, ['schedule_config'])),
      products: backup.tables.products.map((row) => strip(row, ['made_to_order', 'lead_time_hours'])),
      orders: backup.tables.orders.map((row) => strip(row, ['scheduled_date', 'scheduled_slot', 'calendar_event_id', 'calendar_sync_error'])),
    },
  };
  assert.equal((await importBackup(v2)).status, 200);
});

/* ---------- Cupons ---------- */
function couponEnv() {
  const env = createEnv();
  env.DB.units.push(
    { id: 'store-1', name: 'Loja', whatsapp: '5541999991234', schedule_config: OPEN_WEEKDAYS_CONFIG },
    { id: 'store-2', name: 'Outra', whatsapp: '5541999990000', schedule_config: OPEN_WEEKDAYS_CONFIG },
  );
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  return env;
}

function addCoupon(env, fields = {}) {
  const coupon = {
    id: crypto.randomUUID(), code: 'BOLO10', description: '', discount_type: 'percent', discount_value: 10,
    min_subtotal_cents: 0, max_uses: null, expires_at: null, unit_id: null, active: 1, used_count: 0,
    created_at: Date.now(), updated_at: Date.now(), ...fields,
  };
  env.DB.coupons.push(coupon);
  return coupon;
}

function validateCoupon(env, body) {
  return worker.fetch(new Request('https://api.example.workers.dev/api/coupons/validate', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', items: [{ productId: 'cake-1', quantity: 2 }], ...body }),
  }), env);
}

test('coupon math: percent rounds, fixed never exceeds the subtotal, codes are normalized', async () => {
  const { couponDiscountCents, normalizeCouponCode, couponStatus } = await import('../cloudflare/coupons.mjs');
  assert.equal(couponDiscountCents({ discount_type: 'percent', discount_value: 10 }, 5000), 500);
  assert.equal(couponDiscountCents({ discount_type: 'percent', discount_value: 15 }, 2999), 450);
  assert.equal(couponDiscountCents({ discount_type: 'fixed', discount_value: 1000 }, 5000), 1000);
  assert.equal(couponDiscountCents({ discount_type: 'fixed', discount_value: 9000 }, 5000), 5000, 'nunca passa do subtotal');
  assert.equal(couponDiscountCents({ discount_type: 'percent', discount_value: 100 }, 0), 0);
  assert.equal(normalizeCouponCode(' bolo 10 '), 'BOLO10');
  assert.equal(normalizeCouponCode('ab'), '', 'curto demais');
  assert.equal(normalizeCouponCode('BOLO!'), '');
  const now = Date.now();
  assert.equal(couponStatus({ active: 0, used_count: 0 }, now), 'paused');
  assert.equal(couponStatus({ active: 1, expires_at: now - 1, used_count: 0 }, now), 'expired');
  assert.equal(couponStatus({ active: 1, max_uses: 2, used_count: 1, pending_count: 1 }, now), 'exhausted', 'pendente reserva');
  assert.equal(couponStatus({ active: 1, max_uses: 2, used_count: 1, pending_count: 0 }, now), 'active');
});

test('the bag validates a coupon: discount from the Worker subtotal, minimum, store, pause and expiry', async () => {
  const env = couponEnv();
  addCoupon(env);
  let response = await validateCoupon(env, { code: 'bolo10' });
  assert.equal(response.status, 200);
  let data = await response.json();
  assert.equal(data.coupon.code, 'BOLO10');
  assert.equal(data.subtotalCents, 5000);
  assert.equal(data.discountCents, 500);
  assert.equal(data.missingCents, 0);

  addCoupon(env, { code: 'MINIMO', discount_type: 'fixed', discount_value: 1000, min_subtotal_cents: 8000 });
  data = await (await validateCoupon(env, { code: 'MINIMO' })).json();
  assert.equal(data.discountCents, 0);
  assert.equal(data.missingCents, 3000, 'diz quanto falta para o mínimo');
  assert.match(data.message, /a partir de R\$\s*80,00\. Faltam R\$\s*30,00/);

  addCoupon(env, { code: 'SOLOJA2', unit_id: 'store-2' });
  response = await validateCoupon(env, { code: 'SOLOJA2' });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'Este cupom não vale para esta loja.');
  addCoupon(env, { code: 'PAUSADO', active: 0 });
  assert.equal((await validateCoupon(env, { code: 'PAUSADO' })).status, 409);
  addCoupon(env, { code: 'VENCIDO', expires_at: Date.now() - 1000 });
  response = await validateCoupon(env, { code: 'VENCIDO' });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /expirou em/);
  assert.equal((await validateCoupon(env, { code: 'NAOEXISTE' })).status, 404);
  assert.equal((await validateCoupon(env, { code: '!!' })).status, 400);
});

test('coupon checks have their own rate limit, apart from orders', async () => {
  const env = couponEnv();
  addCoupon(env);
  for (let i = 0; i < 20; i += 1) assert.equal((await validateCoupon(env, { code: 'BOLO10' })).status, 200);
  const blocked = await validateCoupon(env, { code: 'BOLO10' });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /tentativas de cupom/);
  assert.equal((await postOrder(env, { items: [{ productId: 'cake-1', quantity: 1 }] })).status, 201, 'pedidos não são afetados');
});

test('coupon lifecycle: a pending order reserves the last use, rejecting frees it, approving counts and cancelling gives it back', async () => {
  const env = couponEnv();
  const coupon = addCoupon(env, { code: 'ULTIMO', discount_type: 'fixed', discount_value: 700, max_uses: 1 });
  const items = [{ productId: 'cake-1', quantity: 2 }];

  const first = await postOrder(env, { items, couponCode: 'ultimo' });
  assert.equal(first.status, 201);
  const order = await first.json();
  assert.equal(order.couponCode, 'ULTIMO');
  assert.equal(order.discountCents, 700);
  assert.equal(env.DB.orders[0].coupon_code, 'ULTIMO');
  assert.equal(env.DB.orders[0].discount_cents, 700);
  assert.equal(coupon.used_count, 0, 'pendente só reserva');

  // O único uso está reservado: o segundo pedido não leva o cupom (e não é gravado).
  const second = await postOrder(env, { items, couponCode: 'ULTIMO' });
  assert.equal(second.status, 409);
  const refused = await second.json();
  assert.equal(refused.coupon, 'invalid');
  assert.equal(refused.error, 'Este cupom já atingiu o limite de usos.');
  assert.equal(env.DB.orders.length, 1);

  const token = await login(env);
  const decide = (id, action, body = {}) => worker.fetch(new Request(
    `https://api.example.workers.dev/api/admin/orders/${id}/${action}`,
    { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  ), env);

  // Rejeitar: o cupom não é usado e a reserva volta a ficar livre.
  assert.equal((await decide(order.id, 'reject')).status, 200);
  assert.equal(coupon.used_count, 0);
  const again = await postOrder(env, { items, couponCode: 'ULTIMO' });
  assert.equal(again.status, 201);
  const reserved = await again.json();

  // Aprovar: o contador sobe.
  assert.equal((await decide(reserved.id, 'approve')).status, 200);
  assert.equal(coupon.used_count, 1);
  assert.equal((await postOrder(env, { items, couponCode: 'ULTIMO' })).status, 409, 'esgotado');

  // Cancelar um aprovado devolve o uso.
  assert.equal((await decide(reserved.id, 'cancel')).status, 200);
  assert.equal(coupon.used_count, 0);
  assert.equal((await postOrder(env, { items, couponCode: 'ULTIMO' })).status, 201);
});

test('orders refuse a coupon below its minimum, from another store or expired, and admin lists carry the discount', async () => {
  const env = couponEnv();
  addCoupon(env, { code: 'MINIMO', min_subtotal_cents: 9000 });
  addCoupon(env, { code: 'SOLOJA2', unit_id: 'store-2' });
  addCoupon(env, { code: 'METADE', discount_value: 50 });
  const items = [{ productId: 'cake-1', quantity: 2 }];
  const below = await postOrder(env, { items, couponCode: 'MINIMO' });
  assert.equal(below.status, 409);
  assert.match((await below.json()).error, /Faltam R\$\s*40,00/);
  assert.equal((await postOrder(env, { items, couponCode: 'SOLOJA2' })).status, 409);
  assert.equal((await postOrder(env, { items, couponCode: '!!' })).status, 400);
  assert.equal(env.DB.orders.length, 0);

  assert.equal((await postOrder(env, { items, couponCode: 'METADE' })).status, 201);
  const token = await login(env);
  const list = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders?view=pending', {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env);
  const [listed] = (await list.json()).orders;
  assert.equal(listed.couponCode, 'METADE');
  assert.equal(listed.discountCents, 2500);
});

test('admin creates, lists, edits, pauses and deletes coupons with validation', async () => {
  const env = couponEnv();
  const token = await login(env);
  const call = (path, method = 'GET', body) => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env);
  assert.equal((await worker.fetch(new Request('https://api.example.workers.dev/api/admin/coupons', {
    headers: { Origin: origin },
  }), env)).status, 401);

  const base = { code: 'natal-25', description: '  Natal   2026 ', discountType: 'percent', discountValue: 25 };
  for (const invalid of [
    { ...base, code: 'x' },
    { ...base, discountValue: 101 },
    { ...base, discountType: 'fixed', discountValue: 0 },
    { ...base, discountType: 'outro' },
    { ...base, maxUses: 0 },
    { ...base, expiresAt: Date.now() - 1 },
    { ...base, unitId: 'nao-existe' },
  ]) {
    assert.equal((await call('/api/admin/coupons', 'POST', invalid)).status, 400, JSON.stringify(invalid));
  }
  const created = await call('/api/admin/coupons', 'POST', {
    ...base, maxUses: 50, expiresAt: Date.now() + 86_400_000, unitId: 'store-1', minSubtotalCents: 3000,
  });
  assert.equal(created.status, 201);
  const { coupon } = await created.json();
  assert.equal(coupon.code, 'NATAL-25');
  assert.equal(coupon.description, 'Natal 2026');
  assert.equal(coupon.maxUses, 50);
  assert.equal(coupon.status, 'active');
  assert.equal((await call('/api/admin/coupons', 'POST', { ...base })).status, 409, 'código repetido');

  const listed = await (await call('/api/admin/coupons')).json();
  assert.equal(listed.coupons.length, 1);
  assert.equal(listed.coupons[0].pendingCount, 0);

  const paused = await call(`/api/admin/coupons/${coupon.id}`, 'PUT', {
    description: 'Natal', discountType: 'fixed', discountValue: 500, minSubtotalCents: 0,
    maxUses: null, expiresAt: null, unitId: null, active: false,
  });
  assert.equal(paused.status, 200);
  const updated = (await paused.json()).coupon;
  assert.equal(updated.status, 'paused');
  assert.equal(updated.discountType, 'fixed');
  assert.equal(updated.code, 'NATAL-25', 'o código não muda');
  assert.equal((await validateCoupon(env, { code: 'NATAL-25' })).status, 409, 'pausado não vale');

  assert.equal((await call(`/api/admin/coupons/${coupon.id}`, 'DELETE')).status, 200);
  assert.equal(env.DB.coupons.length, 0);
  assert.equal((await call(`/api/admin/coupons/${coupon.id}`, 'DELETE')).status, 404);
});

test('backup v4 carries coupons and the order discount, and rejects broken coupons', async () => {
  // Lojas completas (com slug e posição), porque a exportação valida as linhas.
  const env = createEnv();
  addCoupon(env, { code: 'BACKUP5', used_count: 3, max_uses: 10 });
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const exported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env);
  assert.equal(exported.status, 200);
  const { backup } = await exported.json();
  assert.equal(backup.version, 18);
  assert.equal(backup.tables.coupons[0].code, 'BACKUP5');
  assert.equal(backup.tables.coupons[0].used_count, 3);

  const importBackup = (data) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup: data, images: {} }),
  }), env);
  const broken = { ...backup, tables: { ...backup.tables, coupons: [{ ...backup.tables.coupons[0], code: 'minúsculo' }] } };
  assert.equal((await importBackup(broken)).status, 400);
  const imported = await importBackup(backup);
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).imported.coupons, 1);
  const couponInsert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO coupons'));
  assert.equal(JSON.parse(couponInsert.boundValues[0])[0].code, 'BACKUP5');
});

/* ---------- Descontos automáticos (promoções) ---------- */
function addPromotion(env, fields = {}) {
  const promotion = {
    id: crypto.randomUUID(), name: 'Semana do Bolo', discount_type: 'percent', discount_value: 20,
    product_ids: '[]', unit_id: null, starts_at: null, ends_at: null, weekdays: '[]', active: 1,
    created_at: Date.now(), updated_at: Date.now(), ...fields,
  };
  env.DB.promotions.push(promotion);
  return promotion;
}

test('promotion rules: best price wins, store, products, period and weekdays in Brasília', async () => {
  const { bestPromotion, promotionFromRow, promotionStatus, promotionUnitPrice } = await import('../cloudflare/promotions.mjs');
  const promo = (fields) => promotionFromRow({
    id: 'p', name: 'P', discount_type: 'percent', discount_value: 10, product_ids: '[]', unit_id: null,
    starts_at: null, ends_at: null, weekdays: '[]', active: 1, ...fields,
  });
  assert.equal(promotionUnitPrice(promo({}), 2999), 2699);
  assert.equal(promotionUnitPrice(promo({ discount_type: 'fixed', discount_value: 500 }), 2000), 1500);
  assert.equal(promotionUnitPrice(promo({ discount_type: 'fixed', discount_value: 5000 }), 2000), 0, 'nunca negativo');

  // Terça-feira, 15/12/2026, 12:00 em Brasília.
  const now = Date.UTC(2026, 11, 15, 15);
  assert.equal(promotionStatus(promo({ weekdays: '[2]' }), now), 'live');
  assert.equal(promotionStatus(promo({ weekdays: '[3]' }), now), 'off-day');
  assert.equal(promotionStatus(promo({ starts_at: now + 1 }), now), 'scheduled');
  assert.equal(promotionStatus(promo({ ends_at: now }), now), 'ended');
  assert.equal(promotionStatus(promo({ active: 0 }), now), 'paused');
  // Meia-noite e meia em Brasília de quarta ainda é terça em UTC: vale o dia de Brasília.
  assert.equal(promotionStatus(promo({ weekdays: '[3]' }), Date.UTC(2026, 11, 16, 3, 30)), 'live');

  const list = [
    promo({ id: 'loja', discount_value: 10 }),
    promo({ id: 'bolo', discount_value: 25, product_ids: '["cake-1"]' }),
    promo({ id: 'outra-loja', discount_value: 50, unit_id: 'store-2' }),
    promo({ id: 'quarta', discount_value: 60, weekdays: '[3]' }),
  ];
  assert.equal(bestPromotion(list, { productId: 'cake-1', unitId: 'store-1', priceCents: 2000, now }).promotion.id, 'bolo');
  assert.equal(bestPromotion(list, { productId: 'cake-2', unitId: 'store-1', priceCents: 2000, now }).priceCents, 1800);
  assert.equal(bestPromotion(list, { productId: 'cake-2', unitId: 'store-2', priceCents: 2000, now }).promotion.id, 'outra-loja');
  assert.equal(bestPromotion([], { productId: 'cake-1', unitId: 'store-1', priceCents: 2000, now }), null);
});

test('the menu lists current promotions and the order locks the promoted price, with the coupon on top', async () => {
  const env = couponEnv();
  env.DB.products.push({ id: 'cake-2', name: 'Torta', price_cents: 4000, available: 1 });
  addPromotion(env, { name: 'Bolo da semana', product_ids: '["cake-1"]' });
  addPromotion(env, { name: 'Pausada', active: 0, discount_value: 90 });
  addPromotion(env, { name: 'Acabou', ends_at: Date.now() - 1000, discount_value: 90 });
  addPromotion(env, { name: 'Só na outra', unit_id: 'store-2', discount_value: 90 });

  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.deepEqual(menu.promotions.map((item) => item.name), ['Bolo da semana', 'Só na outra']);
  assert.deepEqual(menu.promotions[0].productIds, ['cake-1']);
  assert.equal('active' in menu.promotions[0], false);

  addCoupon(env, { code: 'MAIS10', discount_value: 10 });
  const items = [{ productId: 'cake-1', quantity: 2 }, { productId: 'cake-2', quantity: 1 }];
  const validation = await (await validateCoupon(env, { code: 'MAIS10', items })).json();
  assert.equal(validation.subtotalCents, 8000, '2 × 20,00 (promoção) + 40,00');
  assert.equal(validation.promotionSavingsCents, 1000);
  assert.equal(validation.discountCents, 800, 'o cupom incide sobre o total já com a promoção');

  const response = await postOrder(env, { items, couponCode: 'MAIS10' });
  assert.equal(response.status, 201);
  const order = await response.json();
  assert.equal(order.subtotalCents, 8000);
  assert.equal(order.promotionSavingsCents, 1000);
  assert.deepEqual(
    { ...order.items[0] },
    { productId: 'cake-1', name: 'Bolo', quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000, listPriceCents: 2500, promotion: 'Bolo da semana' },
  );
  assert.equal(order.items[1].listPriceCents, undefined, 'sem promoção, sem preço de tabela');
  assert.equal(env.DB.orders[0].subtotal_cents, 8000);

  // Na outra loja vale a promoção dela, não a do bolo.
  const other = await (await postOrder(env, { unitId: 'store-2', items: [{ productId: 'cake-1', quantity: 1 }] })).json();
  assert.equal(other.items[0].unitPriceCents, 250);
  assert.equal(other.items[0].promotion, 'Só na outra');
});

test('admin creates, lists, edits, pauses and deletes promotions with validation', async () => {
  const env = couponEnv();
  const token = await login(env);
  const call = (method, path, body) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/promotions${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env);
  const base = { name: '  Terça   do bolo ', discountType: 'percent', discountValue: 15, productIds: ['cake-1'], unitId: null, weekdays: [2] };

  for (const [patch, message] of [
    [{ name: 'x' }, /nome/],
    [{ discountValue: 0 }, /porcentagem/],
    [{ productIds: ['nao-existe'] }, /não existem/],
    [{ unitId: 'loja-fantasma' }, /não existe mais/],
    [{ weekdays: [7] }, /dias da semana/],
    [{ startsAt: 2000, endsAt: 1000 }, /depois do começo/],
    [{ endsAt: Date.now() - 1000 }, /data futura/],
  ]) {
    const refused = await call('POST', '', { ...base, ...patch });
    assert.equal(refused.status, 400, JSON.stringify(patch));
    assert.match((await refused.json()).error, message);
  }

  const created = await call('POST', '', base);
  assert.equal(created.status, 201);
  const { promotion } = await created.json();
  assert.equal(promotion.name, 'Terça do bolo');
  assert.deepEqual(promotion.productIds, ['cake-1']);
  assert.deepEqual(promotion.weekdays, [2]);
  assert.ok(['live', 'off-day'].includes(promotion.status));

  const everyDay = await (await call('POST', '', { ...base, name: 'Todo dia', productIds: [], weekdays: [0, 1, 2, 3, 4, 5, 6] })).json();
  assert.deepEqual(everyDay.promotion.weekdays, [], 'os 7 dias = todos os dias');
  assert.equal(everyDay.promotion.status, 'live');

  const paused = await call('PUT', `/${promotion.id}`, { ...base, discountType: 'fixed', discountValue: 300, active: false });
  assert.equal(paused.status, 200);
  const edited = (await paused.json()).promotion;
  assert.equal(edited.status, 'paused');
  assert.equal(edited.discountValue, 300);

  const list = await (await call('GET', '')).json();
  assert.deepEqual(list.promotions.map((item) => item.name).sort(), ['Terça do bolo', 'Todo dia']);
  assert.equal((await call('DELETE', `/${promotion.id}`)).status, 200);
  assert.equal((await call('DELETE', `/${promotion.id}`)).status, 404);
  assert.equal(env.DB.promotions.length, 1);
  assert.equal((await worker.fetch(new Request('https://api.example.workers.dev/api/admin/promotions', { headers: { Origin: origin } }), env)).status, 401);
});

test('backup v5 carries promotions and rejects broken ones', async () => {
  const env = createEnv();
  addPromotion(env, { name: 'Natal', product_ids: '["produto-apagado"]', weekdays: '[5,6]' });
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const exported = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env);
  assert.equal(exported.status, 200);
  const { backup } = await exported.json();
  assert.equal(backup.version, 18);
  assert.equal(backup.tables.promotions[0].name, 'Natal');

  const importBackup = (data) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup: data, images: {} }),
  }), env);
  const broken = { ...backup, tables: { ...backup.tables, promotions: [{ ...backup.tables.promotions[0], weekdays: '[9]' }] } };
  assert.equal((await importBackup(broken)).status, 400);
  const imported = await importBackup(backup);
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).imported.promotions, 1);
  const insert = env.DB.batchStatements.find((statement) => statement.query.startsWith('INSERT INTO promotions'));
  assert.equal(JSON.parse(insert.boundValues[0])[0].name, 'Natal');
});

/* ---------- Google Drive e Agenda ---------- */

const GOOGLE_TEST_SCOPES = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events';

/** fetch falso: `routes` = [[(url, init) => bool, (url, init) => Response]]; guarda as chamadas. */
function mockGoogleFetch(routes) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body });
    const route = routes.find(([match]) => match(url, method));
    if (!route) throw new Error(`fetch inesperado: ${method} ${url}`);
    return route[1](url, init);
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

const jsonResponse = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const fakeIdToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;

async function connectedGoogleEnv(overrides = {}) {
  const env = createEnv({ GOOGLE_CLIENT_SECRET: 'client-secret', ...overrides });
  env.DB.googleConnection = {
    id: 1, google_sub: 'google-admin-sub', email: 'admin@example.test',
    refresh_token: await encryptToken('refresh-1', env.SESSION_SECRET), scopes: GOOGLE_TEST_SCOPES, token_error: null,
    calendar_enabled: 1, drive_folder_id: null, drive_weekdays: '[1,4]', last_backup_at: null, connected_at: 1, updated_at: 1,
  };
  return env;
}

test('google: connecting needs the client secret, then the callback stores an encrypted token only for the panel account', async () => {
  const env = createEnv();
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const api = (path, init = {}) => worker.fetch(new Request(`https://cleia.example${path}`, { headers, ...init }), env);

  assert.deepEqual(await (await api('/api/admin/google')).json(), { configured: false, connected: false });
  assert.equal((await api('/api/admin/google/connect', { method: 'POST', body: '{}' })).status, 503);

  env.GOOGLE_CLIENT_SECRET = 'client-secret';
  const connect = await api('/api/admin/google/connect', { method: 'POST', body: '{}' });
  assert.equal(connect.status, 200);
  const authUrl = new URL((await connect.json()).url);
  assert.equal(authUrl.origin + authUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'https://cleia.example/api/google/callback');
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  assert.match(authUrl.searchParams.get('scope'), /drive\.file .*calendar\.events/);
  const state = authUrl.searchParams.get('state');
  assert.equal((await readConnectState(state, env.SESSION_SECRET)).sub, 'google-admin-sub');
  assert.equal(await readConnectState(`${state}x`, env.SESSION_SECRET), null);
  assert.equal(await readConnectState(state, env.SESSION_SECRET, Date.now() + 11 * 60 * 1000), null, 'vale 10 minutos');

  const callback = (query) => worker.fetch(new Request(`https://cleia.example/api/google/callback?${query}`), env);
  let claims = { sub: 'google-admin-sub', email: 'admin@example.test' };
  const google = mockGoogleFetch([[
    (url) => url === 'https://oauth2.googleapis.com/token',
    () => jsonResponse({ access_token: 'at', refresh_token: 'refresh-1', scope: GOOGLE_TEST_SCOPES, id_token: fakeIdToken(claims) }),
  ]]);
  try {
    assert.match((await callback('error=access_denied')).headers.get('Location'), /google=cancelado#lojas$/);
    assert.match((await callback(`code=c&state=bad.${state.split('.')[1]}`)).headers.get('Location'), /google=expirado/);
    assert.equal(env.DB.googleConnection, null);

    claims = { sub: 'outra-conta', email: 'x@example.test' };
    assert.match((await callback(`code=c&state=${state}`)).headers.get('Location'), /google=outra-conta/);
    assert.equal(env.DB.googleConnection, null);

    claims = { sub: 'google-admin-sub', email: 'admin@example.test' };
    const ok = await callback(`code=c&state=${state}`);
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get('Location'), 'https://cleia.example/pages/admin?google=conectado#lojas');
  } finally {
    google.restore();
  }
  const exchange = new URLSearchParams(google.calls.at(-1).body);
  assert.equal(exchange.get('client_secret'), 'client-secret');
  assert.equal(exchange.get('redirect_uri'), 'https://cleia.example/api/google/callback');
  // O refresh token fica criptografado no banco.
  assert.doesNotMatch(env.DB.googleConnection.refresh_token, /refresh-1/);
  assert.equal(await decryptToken(env.DB.googleConnection.refresh_token, env.SESSION_SECRET), 'refresh-1');
  await assert.rejects(decryptToken(env.DB.googleConnection.refresh_token, 'outra-chave-com-tamanho-suficiente-123'), /Conecte de novo/);

  const status = await (await api('/api/admin/google')).json();
  assert.equal(status.connected, true);
  assert.equal(status.drive, true);
  assert.equal(status.calendar, true);
  assert.deepEqual(status.driveWeekdays, [1, 4]);
  assert.equal(JSON.stringify(status).includes('refresh'), false, 'o token nunca vai ao navegador');

  assert.equal((await api('/api/admin/google/settings', { method: 'PUT', body: JSON.stringify({ driveWeekdays: [7] }) })).status, 400);
  const saved = await (await api('/api/admin/google/settings', { method: 'PUT', body: JSON.stringify({ driveWeekdays: [5, 0, 5], calendarEnabled: false }) })).json();
  assert.deepEqual(saved.driveWeekdays, [0, 5]);
  assert.equal(saved.calendarEnabled, false);

  const revoke = mockGoogleFetch([[(url) => url === 'https://oauth2.googleapis.com/revoke', () => new Response('')]]);
  try {
    assert.equal((await api('/api/admin/google', { method: 'DELETE' })).status, 200);
  } finally {
    revoke.restore();
  }
  assert.equal(new URLSearchParams(revoke.calls[0].body).get('token'), 'refresh-1');
  assert.equal(env.DB.googleConnection, null);
});

test('google: approving an order for a date creates the calendar event, cancelling removes it, failures can be retried', async () => {
  const env = await connectedGoogleEnv();
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer', schedule_config: OPEN_WEEKDAYS_CONFIG });
  const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  env.DB.orders.push({ ...makeOrderRecord({ id: orderId, fulfillment: 'pickup' }), scheduled_date: '2026-12-19', scheduled_slot: '09-12', calendar_event_id: null, calendar_sync_error: null });
  const token = await login(env);
  const pending = [];
  const ctx = { waitUntil: (promise) => pending.push(promise) };
  const act = async (path, body = '{}') => {
    const response = await worker.fetch(new Request(`https://cleia.example/api/admin/orders/${orderId}/${path}`, {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body,
    }), env, ctx);
    await Promise.all(pending.splice(0));
    return response;
  };
  let calendarFails = false;
  const google = mockGoogleFetch([
    [(url) => url === 'https://oauth2.googleapis.com/token', () => jsonResponse({ access_token: 'at' })],
    [(url, method) => url.endsWith('/calendars/primary/events') && method === 'POST',
      () => (calendarFails ? jsonResponse({ error: { message: 'Quota' } }, 403) : jsonResponse({ id: 'evento-1' }))],
    [(url, method) => url.endsWith('/events/evento-1') && method === 'DELETE', () => new Response(null, { status: 204 })],
  ]);
  try {
    calendarFails = true;
    assert.equal((await act('approve')).status, 200, 'a falha da Agenda não desfaz a aprovação');
    const order = env.DB.orders[0];
    assert.equal(order.status, 'approved');
    assert.match(order.calendar_sync_error, /Google respondeu 403: Quota/);

    calendarFails = false;
    const retry = await act('calendar');
    assert.equal(retry.status, 200);
    assert.equal(order.calendar_event_id, 'evento-1');
    assert.equal(order.calendar_sync_error, null);
    const event = JSON.parse(google.calls.filter((call) => call.method === 'POST' && call.url.includes('/events')).at(-1).body);
    assert.deepEqual(event.start, { dateTime: '2026-12-19T09:00:00', timeZone: 'America/Sao_Paulo' });
    assert.deepEqual(event.end, { dateTime: '2026-12-19T12:00:00', timeZone: 'America/Sao_Paulo' });
    assert.match(event.summary, /^🧁 Pedido #\d{10} · Cliente$/);
    assert.match(event.description, /2x Bolo — R\$\s*50,00/);
    assert.equal(event.location, 'Retirada na loja Hauer');

    assert.equal((await act('cancel')).status, 200);
    assert.equal(order.calendar_event_id, null);
    assert.ok(google.calls.some((call) => call.method === 'DELETE' && call.url.endsWith('/events/evento-1')));

    // Agenda desligada no painel: nada é chamado.
    env.DB.googleConnection.calendar_enabled = 0;
    const before = google.calls.length;
    order.status = 'pending';
    assert.equal((await act('approve')).status, 200);
    assert.equal(google.calls.length, before);
  } finally {
    google.restore();
  }
});

/** Drive falso: guarda pastas e arquivos; cada envio "resumable" abre uma sessão e o PUT cria o arquivo. */
function fakeDrive({ files = [] } = {}) {
  const store = [...files];
  const sessions = new Map();
  let nextId = 100; // ids diferentes dos arquivos iniciais e com o tamanho mínimo aceito
  const listFor = (url) => {
    const q = new URL(url).searchParams.get('q') || '';
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    const name = /name = '([^']+)'/.exec(q)?.[1];
    const mime = /mimeType = '([^']+)'/.exec(q)?.[1];
    return store.filter((file) => !file.trashed && (!parent || file.parents.includes(parent))
      && (!name || file.name === name) && (!mime || file.mimeType === mime))
      .sort((x, y) => y.createdTime - x.createdTime);
  };
  const routes = [
    [(url) => url === 'https://oauth2.googleapis.com/token', () => jsonResponse({ access_token: 'at' })],
    [(url, method) => url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && method === 'POST', (url, init) => {
      const meta = JSON.parse(init.body);
      const file = { id: `pasta-${nextId++}`, ...meta, parents: meta.parents || [], createdTime: nextId };
      store.push(file);
      return jsonResponse({ id: file.id });
    }],
    [(url, method) => url.startsWith('https://www.googleapis.com/drive/v3/files?') && method === 'GET',
      (url) => jsonResponse({ files: listFor(url).map(({ id, name, createdTime }) => ({ id, name, createdTime })) })],
    [(url) => url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable'), (url, init) => {
      const session = `https://upload.example/sessao-${nextId++}`;
      sessions.set(session, { meta: JSON.parse(init.body), headers: init.headers });
      return new Response(null, { status: 200, headers: { Location: session } });
    }],
    [(url, method) => url.startsWith('https://upload.example/') && method === 'PUT', (url, init) => {
      const { meta } = sessions.get(url);
      const file = { id: `arquivo-${nextId++}`, ...meta, size: init.body.byteLength, body: init.body, createdTime: nextId };
      store.push(file);
      return jsonResponse({ id: file.id, name: file.name });
    }],
    [(url, method) => /\/drive\/v3\/files\/[^?]+/.test(url) && method === 'PATCH', (url) => {
      const id = decodeURIComponent(url.split('/files/')[1]);
      store.find((file) => file.id === id).trashed = true;
      return jsonResponse({ id });
    }],
    [(url, method) => /\/drive\/v3\/files\/[^?]+\?fields=/.test(url) && method === 'GET', (url) => {
      const id = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
      const file = store.find((item) => item.id === id);
      return file ? jsonResponse({ ...file, size: String(file.size || 0), trashed: Boolean(file.trashed) }) : jsonResponse({}, 404);
    }],
  ];
  return { store, sessions, routes };
}

test('google: the automatic Drive backup sends the data and the new photos, keeps the 2 newest and runs on the chosen days', async () => {
  const images = createImageBucket();
  const env = await connectedGoogleEnv({ IMAGES: images });
  const keys = Array.from({ length: DRIVE_PHOTOS_PER_RUN + 3 }, (_, index) => `products/00000000-0000-4000-8000-0000000000${index.toString(16).padStart(2, '0')}.webp`);
  env.DB.categories.push({ id: 'c', name: 'Bolos', icon: 'cake', shape: null, color: '#688048', description: '', position: 0 });
  keys.forEach((key, index) => {
    images.objects.set(key, { bytes: new Uint8Array([index, 1, 2]), contentType: 'image/webp' });
    env.DB.products.push({ id: `p${index}`, category_id: 'c', name: `P${index}`, description: '', tags: '[]', price_cents: 100, image_key: key, available: 1, position: index, art: '{}' });
  });
  const drive = fakeDrive({ files: [
    { id: 'dados-velho-1', name: 'la-bolaria-dados-2026-12-10-0300.json', mimeType: 'application/json', parents: ['pasta-1'], createdTime: -2 },
    { id: 'dados-velho-2', name: 'la-bolaria-dados-2026-12-07-0300.json', mimeType: 'application/json', parents: ['pasta-1'], createdTime: -3 },
    { id: 'zip-1', name: 'la-bolaria-backup-2026-12-01-1000.zip', mimeType: 'application/zip', parents: ['pasta-1'], createdTime: -4 },
  ] });
  env.DB.googleConnection.drive_folder_id = 'pasta-1';
  drive.store.push({ id: 'pasta-1', name: 'La Bolaria · Backups', mimeType: 'application/vnd.google-apps.folder', parents: [], createdTime: -10 });
  const google = mockGoogleFetch(drive.routes);
  const thursday = Date.parse('2026-12-17T06:00:00Z'); // quinta, 3h em Brasília
  let result;
  let nextDay;
  const callsPerRun = [];
  const run = async (time) => {
    const before = google.calls.length;
    const value = await runScheduledBackup(env, time);
    callsPerRun.push(google.calls.length - before);
    return value;
  };
  try {
    // Quarta não é dia de backup dos dados, mas as fotos já vão sendo copiadas.
    const wednesday = await run(Date.parse('2026-12-16T06:00:00Z'));
    assert.equal(wednesday.skipped, 'not-today');
    assert.deepEqual(wednesday.photos, { sent: DRIVE_PHOTOS_PER_RUN, pending: 3 });
    result = await run(thursday);
    nextDay = await run(thursday + 60_000);
  } finally {
    google.restore();
  }
  assert.equal(result.name, 'la-bolaria-dados-2026-12-17-0300.json');
  assert.deepEqual(result.trashed, ['la-bolaria-dados-2026-12-07-0300.json']);
  assert.equal(result.photosSent, 3);
  assert.equal(result.photosPending, 0);
  assert.equal(nextDay.skipped, 'already-done');
  assert.deepEqual(nextDay.photos, { sent: 0, pending: 0 });

  const data = drive.store.find((file) => file.name === result.name);
  assert.equal(JSON.parse(new TextDecoder().decode(data.body)).format, 'la-bolaria-d1-backup');
  assert.deepEqual(data.parents, ['pasta-1']);
  assert.equal(drive.store.find((file) => file.id === 'dados-velho-1').trashed, undefined, 'o anterior fica');
  assert.equal(drive.store.find((file) => file.id === 'zip-1').trashed, undefined, 'os ZIPs têm a própria rotação');
  const photoFolder = drive.store.find((file) => file.name === 'fotos');
  assert.deepEqual(photoFolder.parents, ['pasta-1']);
  const photos = drive.store.filter((file) => file.parents.includes(photoFolder.id));
  assert.deepEqual(photos.map((file) => file.name).sort(), keys.map((key) => key.split('/').pop()));
  assert.equal(drive.store.filter((file) => file.name === 'fotos').length, 1, 'a pasta de fotos é reaproveitada');
  // Nenhuma execução passa do limite de 50 subrequisições do plano grátis.
  assert.ok(callsPerRun.every((count) => count <= 45), `subrequisições por execução: ${callsPerRun}`);
  assert.equal(env.DB.googleConnection.last_backup_name, result.name);
  assert.equal(env.DB.googleConnection.last_backup_error, null);

  // Acesso revogado: o erro fica registrado e o painel pede para conectar de novo.
  const revoked = mockGoogleFetch([[(url) => url === 'https://oauth2.googleapis.com/token', () => jsonResponse({ error: 'invalid_grant' }, 400)]]);
  try {
    await assert.rejects(runDriveBackup(env), /Conecte de novo/);
  } finally {
    revoked.restore();
  }
  assert.match(env.DB.googleConnection.token_error, /Conecte de novo/);
  assert.match(env.DB.googleConnection.last_backup_error, /Conecte de novo/);
  assert.deepEqual(await runScheduledBackup(env, thursday + 86_400_000), { skipped: 'no-drive' });
});

test('google: "backup now" opens a Drive session for the browser, then checks the file and keeps the 2 newest ZIPs', async () => {
  const env = await connectedGoogleEnv();
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const api = (path, body) => worker.fetch(new Request(`https://cleia.example${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), env);
  const drive = fakeDrive({ files: [
    { id: 'zip-velho-1', name: 'la-bolaria-backup-2026-12-10-1000.zip', mimeType: 'application/zip', parents: ['pasta-1'], createdTime: -2 },
    { id: 'zip-velho-2', name: 'la-bolaria-backup-2026-12-01-1000.zip', mimeType: 'application/zip', parents: ['pasta-1'], createdTime: -3 },
    { id: 'zip-fora-da-pasta', name: 'outro.zip', mimeType: 'application/zip', parents: ['outra-pasta'], createdTime: -5 },
  ] });
  drive.store.push({ id: 'pasta-1', name: 'La Bolaria · Backups', mimeType: 'application/vnd.google-apps.folder', parents: [], createdTime: -10 });
  env.DB.googleConnection.drive_folder_id = 'pasta-1';
  const google = mockGoogleFetch(drive.routes);
  try {
    assert.equal((await api('/api/admin/google/backup/start', { size: 0 })).status, 400);
    assert.equal((await api('/api/admin/google/backup/start', { size: 151 * 1024 * 1024 })).status, 413);
    const start = await api('/api/admin/google/backup/start', { size: 3 });
    assert.equal(start.status, 200);
    const { uploadUrl, name } = await start.json();
    assert.match(name, /^la-bolaria-backup-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
    const session = drive.sessions.get(uploadUrl);
    assert.equal(session.headers.Origin, origin, 'o Google libera o CORS para o painel');
    assert.equal(session.headers['X-Upload-Content-Length'], '3');
    assert.deepEqual(session.meta.parents, ['pasta-1']);
    assert.ok(!JSON.stringify(await (await api('/api/admin/google/backup/start', { size: 3 })).json()).includes('"at"'), 'o token não vai ao navegador');

    // O navegador envia direto ao Drive.
    const uploaded = await (await fetch(uploadUrl, { method: 'PUT', body: new Uint8Array([1, 2, 3]) })).json();

    assert.equal((await api('/api/admin/google/backup/finish', { fileId: 'zip-velho-2!' })).status, 400);
    assert.equal((await api('/api/admin/google/backup/finish', { fileId: 'arquivo-que-nao-existe' })).status, 404);
    assert.equal((await api('/api/admin/google/backup/finish', { fileId: 'zip-fora-da-pasta' })).status, 409);
    const finish = await api('/api/admin/google/backup/finish', { fileId: uploaded.id });
    assert.equal(finish.status, 200);
    const result = await finish.json();
    assert.equal(result.name, name);
    assert.deepEqual(result.trashed, ['la-bolaria-backup-2026-12-01-1000.zip']);
    assert.equal(result.status.lastBackupName, name);
    assert.equal(drive.store.find((file) => file.id === 'zip-velho-1').trashed, undefined);

    // Falha no envio do navegador: fica registrada para o painel mostrar.
    await api('/api/admin/google/backup/finish', { error: 'rede caiu' });
    assert.match(env.DB.googleConnection.last_backup_error, /rede caiu/);
  } finally {
    google.restore();
  }
  // A rota antiga, que montava o ZIP no Worker, não existe mais.
  assert.equal((await api('/api/admin/google/backup', {})).status, 404);
});

/* ---------- Fechamento de caixa no Drive ---------- */

const XLSX_TEST_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const fakeXlsx = () => new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

test('closing in the Drive: folder and file names follow the Brasília date', () => {
  assert.deepEqual(closingDrivePath(Date.UTC(2026, 11, 16, 17, 32)), { year: '2026', month: '12 - dezembro', baseName: 'fechamento_caixa_16_1432' });
  // 31/12 às 23h30 em Brasília já é 1º de janeiro em UTC.
  assert.deepEqual(closingDrivePath(Date.UTC(2027, 0, 1, 2, 30)), { year: '2026', month: '12 - dezembro', baseName: 'fechamento_caixa_31_2330' });
  assert.deepEqual(closingDrivePath(Date.UTC(2027, 0, 1, 3, 5)), { year: '2027', month: '01 - janeiro', baseName: 'fechamento_caixa_01_0005' });
  assert.equal(uniqueClosingName([], 'fechamento_caixa_16_1432'), 'fechamento_caixa_16_1432.xlsx');
  assert.equal(uniqueClosingName(['fechamento_caixa_16_1432.xlsx'], 'fechamento_caixa_16_1432'), 'fechamento_caixa_16_1432_2.xlsx');
  assert.equal(uniqueClosingName(['fechamento_caixa_16_1432.xlsx', 'fechamento_caixa_16_1432_2.xlsx'], 'fechamento_caixa_16_1432'), 'fechamento_caixa_16_1432_3.xlsx');
});

test('closing in the Drive: the spreadsheet goes to Fechamento caixa / year / month, created once', async () => {
  const env = await connectedGoogleEnv();
  const token = await login(env);
  const closedAt = Date.UTC(2026, 11, 16, 17, 32);
  const send = (body, query = `closedAt=${closedAt}`, auth = true) => worker.fetch(new Request(`https://cleia.example/api/admin/orders/close/drive?${query}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': XLSX_TEST_MIME, ...(auth ? { Authorization: `Bearer ${token}` } : {}) }, body,
  }), env);
  const drive = fakeDrive();
  const google = mockGoogleFetch(drive.routes);
  try {
    assert.equal((await send(fakeXlsx(), `closedAt=${closedAt}`, false)).status, 401);
    assert.equal((await send(fakeXlsx(), 'closedAt=abc')).status, 400);
    assert.equal((await send(fakeXlsx(), 'closedAt=0')).status, 400);
    assert.equal((await send(new Uint8Array([1, 2, 3]))).status, 400);
    assert.equal((await send(new Uint8Array(5 * 1024 * 1024 + 1).fill(0x50))).status, 413);

    const first = await send(fakeXlsx());
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { saved: true, name: 'fechamento_caixa_16_1432.xlsx', path: 'Fechamento caixa › 2026 › 12 - dezembro' });
    const folder = (name) => drive.store.filter((file) => file.name === name && file.mimeType === 'application/vnd.google-apps.folder');
    const [root] = folder('Fechamento caixa');
    const [year] = folder('2026');
    const [month] = folder('12 - dezembro');
    assert.deepEqual(root.parents, ['root']);
    assert.deepEqual(year.parents, [root.id]);
    assert.deepEqual(month.parents, [year.id]);
    const file = drive.store.find((item) => item.name === 'fechamento_caixa_16_1432.xlsx');
    assert.deepEqual(file.parents, [month.id]);
    assert.equal(file.mimeType, XLSX_TEST_MIME);
    assert.deepEqual([...new Uint8Array(file.body)], [...fakeXlsx()]);

    // Segundo fechamento no mesmo minuto: outro nome, as mesmas pastas.
    const second = await send(fakeXlsx());
    assert.equal((await second.json()).name, 'fechamento_caixa_16_1432_2.xlsx');
    assert.equal(folder('Fechamento caixa').length, 1);
    assert.equal(folder('2026').length, 1);
    assert.equal(folder('12 - dezembro').length, 1);
  } finally {
    google.restore();
  }

  // O Google recusa (403): o painel recebe 502, não um "sessão expirada".
  const denied = mockGoogleFetch([
    [(url) => url === 'https://oauth2.googleapis.com/token', () => jsonResponse({ access_token: 'at' })],
    [(url) => url.startsWith('https://www.googleapis.com/drive/v3/files'), () => jsonResponse({ error: { message: 'proibido' } }, 403)],
  ]);
  try {
    assert.equal((await send(fakeXlsx())).status, 502);
  } finally {
    denied.restore();
  }
});

test('closing in the Drive: without the Google connection nothing is sent and the panel is told so', async () => {
  const env = createEnv({ GOOGLE_CLIENT_SECRET: 'client-secret' });
  const token = await login(env);
  const google = mockGoogleFetch([]);
  try {
    const response = await worker.fetch(new Request(`https://cleia.example/api/admin/orders/close/drive?closedAt=${Date.UTC(2026, 11, 16, 17, 32)}`, {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': XLSX_TEST_MIME }, body: fakeXlsx(),
    }), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { saved: false });
    assert.equal(google.calls.length, 0);
  } finally {
    google.restore();
  }
});

// ---------- Acompanhamento do pedido (TAREFAS, item 4, fase 2) ----------

test('tracking rules: short code, progress steps and the short PDF validity', () => {
  const codes = new Set(Array.from({ length: 500 }, () => createPublicCode()));
  assert.equal(codes.size, 500);
  for (const code of codes) assert.match(code, /^[0-9A-Za-z]{10}$/);
  assert.equal(validPublicCode('aB3dE5gH9k'), true);
  for (const bad of ['aB3dE5gH9', 'aB3dE5gH9kk', 'aB3dE5gH9-', '', null, 12]) assert.equal(validPublicCode(bad), false);

  assert.equal(progressError('delivery', null, 'preparing'), '');
  assert.equal(progressError('delivery', null, 'out_for_delivery'), '', 'pode pular etapas');
  assert.equal(progressError('delivery', 'out_for_delivery', 'delivered'), '');
  assert.match(progressError('delivery', 'out_for_delivery', 'preparing'), /já passou/);
  assert.match(progressError('delivery', 'delivered', 'delivered'), /já passou/);
  assert.match(progressError('delivery', null, 'ready_for_pickup'), /não vale/);
  assert.match(progressError('pickup', null, 'out_for_delivery'), /não vale/);
  assert.equal(progressError('pickup', 'preparing', 'ready_for_pickup'), '');
  assert.match(progressError('pickup', null, 'qualquer'), /não vale/);

  const day = 24 * 60 * 60 * 1000;
  const approvedAt = Date.parse('2026-12-15T15:00:00-03:00');
  assert.equal(shortReceiptExpiresAt({ status_updated_at: approvedAt }), approvedAt + 7 * day);
  // Encomenda para daqui a 20 dias: vale até 7 dias depois do fim do dia marcado.
  assert.equal(
    shortReceiptExpiresAt({ status_updated_at: approvedAt, scheduled_date: '2027-01-04' }),
    Date.parse('2027-01-04T23:59:59.999-03:00') + 7 * day,
  );
});

function trackingEnv() {
  const env = createEnv();
  env.DB.units.push({
    id: 'store-1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990000', schedule_config: OPEN_WEEKDAYS_CONFIG,
    position: 0, location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '',
  });
  env.DB.products.push({ id: 'cake-1', name: 'Bolo', price_cents: 2500, available: 1 });
  return env;
}

const trackingFetch = (env, path, init = {}) => worker.fetch(
  new Request(`https://api.example.workers.dev${path}`, { ...init, headers: { Origin: origin, ...init.headers } }),
  env,
);

async function trackedOrder(env, body = {}) {
  const response = await postOrder(env, { items: [{ productId: 'cake-1', quantity: 2 }], ...body });
  assert.equal(response.status, 201);
  return response.json();
}

async function approveOrder(env, token, order, body = {}) {
  const response = await trackingFetch(env, `/api/admin/orders/${order.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
}

function setProgress(env, token, orderId, progress) {
  return trackingFetch(env, `/api/admin/orders/${orderId}/progress`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ progress }),
  });
}

test('a new order gets a unique short code, and /a/<code> leads the store to the approval in the panel', async () => {
  const env = trackingEnv();
  const order = await trackedOrder(env);
  assert.match(order.publicCode, /^[0-9A-Za-z]{10}$/);
  assert.equal(env.DB.orders[0].public_code, order.publicCode);

  const approval = await trackingFetch(env, `/a/${order.publicCode}`, { redirect: 'manual' });
  assert.equal(approval.status, 302);
  assert.equal(approval.headers.get('Location'), `https://api.example.workers.dev/pages/admin?aprovar=${order.id}`);
  // Código errado: só abre o painel, sem pedido.
  for (const bad of ['ZZZZZZZZZZ', 'curto']) {
    const response = await trackingFetch(env, `/a/${bad}`, { redirect: 'manual' });
    assert.equal(response.headers.get('Location'), 'https://api.example.workers.dev/pages/admin');
  }
  // /p/<código> serve a página de acompanhamento, que consulta a API.
  assert.equal(await (await trackingFetch(env, `/p/${order.publicCode}`)).text(), 'asset:/pages/pedido');
  // A prévia do WhatsApp recebe o endereço completo da imagem.
  env.ASSETS = { async fetch() { return new Response('<meta property="og:image" content="/src/logo.png" />', { headers: { 'Content-Type': 'text/html' } }); } };
  const preview = await trackingFetch(env, `/p/${order.publicCode}`);
  assert.equal(await preview.text(), '<meta property="og:image" content="https://api.example.workers.dev/src/logo.png" />');
  assert.equal(preview.headers.get('Content-Type'), 'text/html');
});

test('the public tracking API shows the order without the address, phone, notes or full name', async () => {
  const env = trackingEnv();
  const order = await trackedOrder(env, {
    customerName: 'Ana Maria Souza', fulfillment: 'delivery', address: 'Rua Secreta, 10', notes: 'Portão azul',
  });
  const response = await trackingFetch(env, `/api/orders/by-code/${order.publicCode}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const body = await response.json();
  assert.equal(body.customerFirstName, 'Ana');
  assert.equal(body.status, 'pending');
  assert.equal(body.progress, null);
  assert.equal(body.number, order.number);
  assert.equal(body.subtotalCents, 5000);
  assert.deepEqual(body.items, [{ quantity: 2, name: 'Bolo', lineTotalCents: 5000 }]);
  assert.deepEqual(body.unit, { name: 'Hauer', whatsapp: '5541999990000', slug: 'hauer', reviewUrl: '' });
  const text = JSON.stringify(body);
  for (const secret of ['Rua Secreta', 'Portão azul', 'Souza', '41999991234', order.id]) {
    assert.equal(text.includes(secret), false, `não pode vazar: ${secret}`);
  }
});

test('wrong tracking codes are rate limited, but right ones never count', async () => {
  const env = trackingEnv();
  const order = await trackedOrder(env);
  const before = env.DB.orderRateLimits.length;
  for (let index = 0; index < 40; index += 1) {
    assert.equal((await trackingFetch(env, `/api/orders/by-code/${order.publicCode}`)).status, 200);
  }
  assert.equal(env.DB.orderRateLimits.length, before, 'consulta certa não grava nada');
  for (let index = 0; index < 30; index += 1) {
    assert.equal((await trackingFetch(env, '/api/orders/by-code/ZZZZZZZZZZ')).status, 404);
  }
  assert.equal((await trackingFetch(env, '/api/orders/by-code/ZZZZZZZZZZ')).status, 429);
  assert.equal((await trackingFetch(env, `/api/orders/by-code/${order.publicCode}`)).status, 429, 'bloqueado também para o certo');
  // Pedido apagado no fechamento de caixa: 404.
  const other = trackingEnv();
  const gone = await trackedOrder(other);
  other.DB.orders.length = 0;
  assert.equal((await trackingFetch(other, `/api/orders/by-code/${gone.publicCode}`)).status, 404);
});

test('the store moves an approved order through the steps, never back, and the right ones per type', async () => {
  const env = trackingEnv();
  const token = await login(env);
  const delivery = await trackedOrder(env, { fulfillment: 'delivery', address: 'Rua A, 1' });
  const pickup = await trackedOrder(env);

  // Pendente não muda de etapa.
  assert.equal((await setProgress(env, token, delivery.id, 'preparing')).status, 409);
  await approveOrder(env, token, delivery, { deliveryFeeCents: 500 });
  await approveOrder(env, token, pickup);

  assert.equal((await setProgress(env, token, delivery.id, 'ready_for_pickup')).status, 400);
  assert.equal((await setProgress(env, token, delivery.id, 'nada')).status, 400);
  assert.equal((await setProgress(env, token, pickup.id, 'out_for_delivery')).status, 400);

  const preparing = await setProgress(env, token, delivery.id, 'preparing');
  assert.equal(preparing.status, 200);
  assert.equal((await preparing.json()).progress, 'preparing');
  assert.equal((await setProgress(env, token, delivery.id, 'preparing')).status, 409, 'não repete');
  assert.equal((await setProgress(env, token, delivery.id, 'out_for_delivery')).status, 200);
  assert.equal((await setProgress(env, token, delivery.id, 'preparing')).status, 409, 'não volta');
  assert.equal((await setProgress(env, token, delivery.id, 'delivered')).status, 200);
  const record = env.DB.orders.find((order) => order.id === delivery.id);
  assert.equal(record.progress, 'delivered');
  assert.equal(record.progress_auto, 0);

  assert.equal((await setProgress(env, token, pickup.id, 'ready_for_pickup')).status, 200, 'pode pular "Em preparo"');

  // A lista do painel traz a etapa e o código; "Em andamento" tira o entregue.
  const active = await (await trackingFetch(env, '/api/admin/orders?view=active', {
    headers: { Authorization: `Bearer ${token}` },
  })).json();
  assert.deepEqual(active.orders.map((order) => order.id), [pickup.id]);
  assert.equal(active.orders[0].progress, 'ready_for_pickup');
  assert.equal(active.orders[0].publicCode, pickup.publicCode);
  assert.equal(active.orders[0].progressAuto, false);
  assert.equal(active.autoCompleteMs, 4 * 60 * 60 * 1000);

  // Cancelar depois de uma etapa continua possível; depois disso, nada muda.
  const cancel = await trackingFetch(env, `/api/admin/orders/${pickup.id}/cancel`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cancel.status, 200);
  assert.equal((await setProgress(env, token, pickup.id, 'delivered')).status, 409);
  const publicView = await (await trackingFetch(env, `/api/orders/by-code/${pickup.publicCode}`)).json();
  assert.equal(publicView.status, 'cancelled');
  assert.equal(publicView.progress, null);
});

test('"Em andamento" lists approved orders of today or without date, never future ones nor closed ones', async () => {
  const env = trackingEnv();
  const token = await login(env);
  const today = brasiliaTodayDate().date;
  const now = Date.now();
  env.DB.orders.push(
    { ...makeOrderRecord({ id: 'asap', status: 'approved', fulfillment: 'pickup', createdAt: now - 3000 }), progress: null },
    { ...makeOrderRecord({ id: 'today', status: 'approved', fulfillment: 'pickup', createdAt: now - 2000 }), scheduled_date: today, scheduled_slot: '09-12' },
    { ...makeOrderRecord({ id: 'future', status: 'approved', fulfillment: 'pickup', createdAt: now - 1000 }), scheduled_date: addScheduleDays(today, 3), scheduled_slot: '09-12' },
    { ...makeOrderRecord({ id: 'closed', status: 'approved', fulfillment: 'pickup', createdAt: now }), closed_at: now },
    { ...makeOrderRecord({ id: 'pending', status: 'pending', fulfillment: 'pickup', createdAt: now }) },
  );
  const active = await (await trackingFetch(env, '/api/admin/orders?view=active', {
    headers: { Authorization: `Bearer ${token}` },
  })).json();
  assert.deepEqual(active.orders.map((order) => order.id), ['asap', 'today']);
});

test('after 4 hours out for delivery or ready for pickup, the order is marked delivered automatically', async () => {
  const env = trackingEnv();
  const token = await login(env);
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const base = (id, fulfillment, progress, progressAt, status = 'approved') => ({
    ...makeOrderRecord({ id, status, fulfillment, createdAt: now - 6 * hour }),
    public_code: id.padEnd(10, 'x').slice(0, 10).replace(/[^0-9A-Za-z]/g, 'x'),
    progress, progress_updated_at: progressAt, progress_auto: 0,
  });
  env.DB.orders.push(
    base('outlate', 'delivery', 'out_for_delivery', now - 4 * hour - 1000),
    base('outrecent', 'delivery', 'out_for_delivery', now - 3 * hour),
    base('readylate', 'pickup', 'ready_for_pickup', now - 5 * hour),
    base('preplate', 'pickup', 'preparing', now - 9 * hour),
    base('cancelled', 'delivery', 'out_for_delivery', now - 9 * hour, 'cancelled'),
  );
  // Abrir o painel dispara a baixa.
  await trackingFetch(env, '/api/admin/orders?view=active', { headers: { Authorization: `Bearer ${token}` } });
  const byId = Object.fromEntries(env.DB.orders.map((order) => [order.id, order]));
  assert.equal(byId.outlate.progress, 'delivered');
  assert.equal(byId.outlate.progress_auto, 1);
  // A hora gravada é o fim do prazo (saída + 4 h), não a hora da consulta.
  assert.equal(byId.outlate.progress_updated_at, now - 4 * hour - 1000 + 4 * hour);
  assert.equal(byId.readylate.progress, 'delivered');
  assert.equal(byId.readylate.progress_auto, 1);
  assert.equal(byId.outrecent.progress, 'out_for_delivery', 'antes das 4 h, nada muda');
  assert.equal(byId.preplate.progress, 'preparing', '"Em preparo" espera a loja');
  assert.equal(byId.cancelled.progress, 'out_for_delivery', 'cancelado não muda');

  // A página pública também dá baixa e mostra que foi automática.
  byId.outrecent.progress_updated_at = now - 5 * hour;
  const view = await (await trackingFetch(env, `/api/orders/by-code/${byId.outrecent.public_code}`)).json();
  assert.equal(view.progress, 'delivered');
  assert.equal(view.progressAuto, true);

  // O Cron das 3h também dá baixa.
  byId.outrecent.progress = 'out_for_delivery';
  byId.outrecent.progress_auto = 0;
  byId.outrecent.progress_updated_at = now - 5 * hour;
  const waits = [];
  await worker.scheduled({ scheduledTime: now }, env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.equal(byId.outrecent.progress, 'delivered');
});

test('the short PDF link works for approved orders, with the right signature, until it expires', async () => {
  const env = trackingEnv();
  const token = await login(env);
  const order = await trackedOrder(env);
  await approveOrder(env, token, order);

  const link = await (await trackingFetch(env, `/api/admin/orders/${order.id}/receipt-link`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  })).json();
  const url = new URL(link.url);
  assert.match(url.pathname, new RegExp(`^/r/${order.publicCode}\\.[A-Za-z0-9_-]{16}$`));
  assert.equal(url.search, '');
  assert.ok(link.url.length < 70, `link curto: ${link.url}`);

  const pdf = await trackingFetch(env, url.pathname);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.match(pdf.headers.get('Cache-Control'), /no-store/);

  const signatureText = url.pathname.split('.')[1];
  const wrong = signatureText.slice(0, -1) + (signatureText.endsWith('A') ? 'B' : 'A');
  assert.equal((await trackingFetch(env, `/r/${order.publicCode}.${wrong}`)).status, 404);
  assert.equal((await trackingFetch(env, `/r/ZZZZZZZZZZ.${signatureText}`)).status, 404);
  assert.equal((await trackingFetch(env, `/r/${order.publicCode}`)).status, 404);

  // Vencido: 7 dias depois da aprovação.
  const record = env.DB.orders[0];
  const approvedAt = record.status_updated_at;
  record.status_updated_at = approvedAt - 8 * 24 * 60 * 60 * 1000;
  assert.equal((await trackingFetch(env, url.pathname)).status, 410);
  record.status_updated_at = approvedAt;

  // Cancelado: o PDF deixa de abrir.
  await trackingFetch(env, `/api/admin/orders/${order.id}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await trackingFetch(env, url.pathname)).status, 410);
});

test('orders from before the short links keep the long PDF link', async () => {
  const env = trackingEnv();
  const token = await login(env);
  env.DB.orders.push(makeOrderRecord({ id: crypto.randomUUID(), status: 'approved', fulfillment: 'pickup' }));
  const link = await (await trackingFetch(env, `/api/admin/orders/${env.DB.orders[0].id}/receipt-link`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  })).json();
  assert.match(link.url, /\/api\/order-receipts\/[a-f0-9-]{36}\.pdf\?token=/);
  assert.equal((await trackingFetch(env, new URL(link.url).pathname + new URL(link.url).search)).status, 200);
});

test('the slugs p, a and r are reserved for the short links', () => {
  for (const slug of ['p', 'a', 'r']) assert.equal(validUnitSlug(slug), false, slug);
  assert.equal(validUnitSlug('pa'), true);
});

test('backup v6 keeps the order step and short code, and rejects repeated or invalid ones', async () => {
  const env = trackingEnv();
  const token = await login(env);
  const order = await trackedOrder(env);
  await approveOrder(env, token, order);
  await setProgress(env, token, order.id, 'ready_for_pickup');
  env.DB.products.length = 0; // o produto de teste não tem todos os campos do backup

  const exportResponse = await trackingFetch(env, '/api/admin/backup/data', { headers: { Authorization: `Bearer ${token}` } });
  const exported = await exportResponse.json();
  assert.equal(exportResponse.status, 200, JSON.stringify(exported));
  assert.equal(exported.backup.version, 18);
  const row = exported.backup.tables.orders[0];
  assert.equal(row.public_code, order.publicCode);
  assert.equal(row.progress, 'ready_for_pickup');

  const apply = (backup) => trackingFetch(env, '/api/admin/backup/import/apply', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ backup, images: {} }),
  });
  const withOrders = (orders) => ({ ...exported.backup, tables: { ...exported.backup.tables, orders } });
  assert.equal((await apply(withOrders([{ ...row, id: 'b', public_code: row.public_code }, row]))).status, 400, 'código repetido');
  assert.equal((await apply(withOrders([{ ...row, public_code: 'curto' }]))).status, 400);
  assert.equal((await apply(withOrders([{ ...row, progress: 'out_for_delivery' }]))).status, 400, 'etapa de entrega em retirada');
  assert.equal((await apply(withOrders([{ ...row, status: 'pending' }]))).status, 400, 'etapa sem aprovação');
  assert.equal((await apply(withOrders([{ ...row, progress_auto: 2 }]))).status, 400);
  assert.equal((await apply(exported.backup)).status, 200);
  const sql = env.DB.batchQueries.find((query) => query.startsWith('INSERT INTO orders'));
  assert.match(sql, /progress, progress_updated_at, progress_auto, public_code, source, rejection_reason\) SELECT/);
});

/* ---------- Lançar pedido pelo painel ---------- */
test('panel orders: created approved with the same rules, counting coupon and best sellers, and need a session', async () => {
  const env = couponEnv();
  env.DB.units[0].delivery_fee_cents = 800;
  env.DB.products.push({ id: 'only-2', name: 'Só na outra', price_cents: 1000, available: 1, all_units: 0 });
  env.DB.productUnits.push({ product_id: 'only-2', unit_id: 'store-2' });
  const coupon = addCoupon(env, { max_uses: 1 });
  const token = await login(env);
  const create = (body, headers = { Authorization: `Bearer ${token}` }) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      unitId: 'store-1', customerName: 'Ana (telefone)', customerPhone: '41999990001', fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 2 }], ...body,
    }),
  }), env);

  assert.equal((await create({}, {})).status, 401);
  // Entrega pelo painel pede o frete (pode ser 0); retirada não aceita frete.
  assert.equal((await create({ fulfillment: 'delivery', address: 'Rua A, 10' })).status, 400);
  assert.equal((await create({ fulfillment: 'delivery', address: 'Rua A, 10', deliveryFeeCents: -1 })).status, 400);
  assert.equal((await create({ fulfillment: 'delivery', address: 'Rua A, 10', deliveryFeeCents: 50001 })).status, 400, 'B2: teto de R$ 500,00');
  assert.equal((await create({ deliveryFeeCents: 500 })).status, 400);
  // Mesmas regras do cardápio: produto de outra loja e WhatsApp.
  assert.equal((await create({ items: [{ productId: 'only-2', quantity: 1 }] })).status, 409);
  assert.equal((await create({ customerPhone: '' })).status, 400);
  assert.equal(env.DB.orders.length, 0);

  const response = await create({ fulfillment: 'delivery', address: 'Rua A, 10', deliveryFeeCents: 0, couponCode: 'bolo10', subtotalCents: 1 });
  assert.equal(response.status, 201);
  const order = await response.json();
  assert.equal(order.status, 'approved');
  assert.equal(order.source, 'painel');
  assert.equal(order.subtotalCents, 5000);
  assert.equal(order.discountCents, 500);
  assert.equal(order.deliveryFeeCents, 0, 'o frete informado vale, mesmo com frete fixo na loja');
  const stored = env.DB.orders[0];
  assert.equal(stored.status, 'approved');
  assert.equal(stored.source, 'painel');
  assert.equal(stored.status_updated_at, stored.created_at);
  assert.equal(coupon.used_count, 1, 'o cupom conta na hora, como numa aprovação');
  assert.deepEqual(env.DB.productSales.map((row) => [row.product_id, row.quantity, row.revenue_cents]), [['cake-1', 2, 5000]]);
  // Cupom esgotado (1 uso) recusa o próximo lançamento.
  const exhausted = await create({ couponCode: 'BOLO10' });
  assert.equal(exhausted.status, 409);
  assert.equal((await exhausted.json()).coupon, 'invalid');

  // O cardápio continua criando pendente, com a origem "site".
  const site = await worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Bia', customerPhone: '41999990002', fulfillment: 'pickup', items: [{ productId: 'cake-1', quantity: 1 }] }),
  }), env);
  assert.equal(site.status, 201);
  const siteOrder = await site.json();
  assert.equal(siteOrder.status, 'pending');
  assert.equal(siteOrder.source, 'site');
  assert.equal(env.DB.orders.at(-1).source, 'site');
  assert.equal(env.DB.productSales[0].quantity, 2, 'pedido pendente não conta nos mais vendidos');
});

/* ---------- Promoção de frete grátis ---------- */
test('free shipping promotion: rules, the menu and the order fee from the site and the panel', async () => {
  const { bestPromotion, freeShippingPromotion, promotionFromRow } = await import('../cloudflare/promotions.mjs');
  const row = (fields) => promotionFromRow({
    id: 'f', name: 'Frete grátis', discount_type: 'free_shipping', discount_value: 0, product_ids: '[]', unit_id: null,
    starts_at: null, ends_at: null, weekdays: '[]', active: 1, min_subtotal_cents: 0, ...fields,
  });
  const now = Date.UTC(2026, 11, 15, 15);
  assert.equal(bestPromotion([row({})], { productId: 'cake-1', unitId: 'store-1', priceCents: 2000, now }), null, 'não muda preço');
  assert.equal(freeShippingPromotion([row({ min_subtotal_cents: 8000 })], { unitId: 'store-1', subtotalCents: 7999, now }), null);
  assert.equal(freeShippingPromotion([row({ min_subtotal_cents: 8000 })], { unitId: 'store-1', subtotalCents: 8000, now }).id, 'f');
  assert.equal(freeShippingPromotion([row({ unit_id: 'store-2' })], { unitId: 'store-1', subtotalCents: 9000, now }), null);
  assert.equal(freeShippingPromotion([row({ weekdays: '[3]' })], { unitId: 'store-1', subtotalCents: 9000, now }), null, 'terça');
  assert.equal(freeShippingPromotion([row({ id: 'alto', min_subtotal_cents: 5000 }), row({ id: 'zero' })],
    { unitId: 'store-1', subtotalCents: 9000, now }).id, 'zero', 'o de menor mínimo');

  const env = couponEnv();
  env.DB.units[0].delivery_fee_cents = 800;
  addPromotion(env, { name: 'Entrega grátis', discount_type: 'free_shipping', discount_value: 0, min_subtotal_cents: 5000 });
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.equal(menu.promotions[0].discountType, 'free_shipping');
  assert.equal(menu.promotions[0].minSubtotalCents, 5000);

  const delivery = { fulfillment: 'delivery', address: 'Rua A, 10' };
  // Abaixo do mínimo: frete fixo. A partir dele: frete grátis, com o nome da promoção.
  const below = await (await postOrder(env, { ...delivery, items: [{ productId: 'cake-1', quantity: 1 }] })).json();
  assert.equal(below.deliveryFeeCents, 800);
  assert.equal(below.freeShippingPromotion, undefined);
  const free = await (await postOrder(env, { ...delivery, items: [{ productId: 'cake-1', quantity: 2 }] })).json();
  assert.equal(free.deliveryFeeCents, 0);
  assert.equal(free.freeShippingPromotion, 'Entrega grátis');
  assert.equal(env.DB.orders.at(-1).delivery_fee_cents, 0);
  // Retirada não tem frete.
  const pickup = await (await postOrder(env, { items: [{ productId: 'cake-1', quantity: 2 }] })).json();
  assert.equal(pickup.deliveryFeeCents, null);
  // Loja sem frete fixo ("a combinar") também fica com frete grátis.
  delete env.DB.units[0].delivery_fee_cents;
  assert.equal((await (await postOrder(env, { ...delivery, items: [{ productId: 'cake-1', quantity: 2 }] })).json()).deliveryFeeCents, 0);

  // Pelo painel, a promoção dispensa o frete digitado.
  const token = await login(env);
  const panel = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Ana', customerPhone: '41999990001', ...delivery, items: [{ productId: 'cake-1', quantity: 2 }] }),
  }), env);
  assert.equal(panel.status, 201);
  assert.equal((await panel.json()).deliveryFeeCents, 0);
});

test('I8: free shipping with chosen products holds when the order has at least one of them; the minimum counts the whole order', async () => {
  const { freeShippingPromotion, promotionFromRow } = await import('../cloudflare/promotions.mjs');
  const row = (fields) => promotionFromRow({
    id: 'f', name: 'Frete grátis levando cenoura', discount_type: 'free_shipping', discount_value: 0, product_ids: '["cenoura","fuba"]',
    unit_id: null, starts_at: null, ends_at: null, weekdays: '[]', active: 1, min_subtotal_cents: 0, ...fields,
  });
  const now = Date.UTC(2026, 11, 15, 15);
  assert.equal(freeShippingPromotion([row({})], { unitId: 'store-1', subtotalCents: 9000, productIds: ['chocolate'], now }), null, 'sem nenhum dos produtos');
  assert.equal(freeShippingPromotion([row({})], { unitId: 'store-1', subtotalCents: 9000, now }), null, 'sem lista de produtos do pedido');
  assert.equal(freeShippingPromotion([row({})], { unitId: 'store-1', subtotalCents: 100, productIds: ['chocolate', 'fuba'], now }).id, 'f', 'basta um');
  // O mínimo conta o pedido inteiro (não só os produtos da promoção).
  assert.equal(freeShippingPromotion([row({ min_subtotal_cents: 5000 })], { unitId: 'store-1', subtotalCents: 4999, productIds: ['cenoura'], now }), null);
  assert.equal(freeShippingPromotion([row({ min_subtotal_cents: 5000 })], { unitId: 'store-1', subtotalCents: 5000, productIds: ['cenoura', 'chocolate'], now }).id, 'f');
  // Sem produtos continua valendo para qualquer pedido.
  assert.equal(freeShippingPromotion([row({ product_ids: '[]' })], { unitId: 'store-1', subtotalCents: 100, productIds: ['chocolate'], now }).id, 'f');

  // No pedido: só com o produto da promoção o frete sai grátis (site e painel).
  const env = couponEnv();
  env.DB.products.push({ id: 'cake-2', name: 'Fubá', price_cents: 3000, available: 1 });
  env.DB.units[0].delivery_fee_cents = 800;
  addPromotion(env, { name: 'Frete grátis no fubá', discount_type: 'free_shipping', discount_value: 0, min_subtotal_cents: 0, product_ids: '["cake-2"]' });
  const delivery = { fulfillment: 'delivery', address: 'Rua A, 10' };
  const without = await (await postOrder(env, { ...delivery, items: [{ productId: 'cake-1', quantity: 3 }] })).json();
  assert.equal(without.deliveryFeeCents, 800);
  assert.equal(without.freeShippingPromotion, undefined);
  const withIt = await (await postOrder(env, { ...delivery, items: [{ productId: 'cake-1', quantity: 1 }, { productId: 'cake-2', quantity: 1 }] })).json();
  assert.equal(withIt.deliveryFeeCents, 0);
  assert.equal(withIt.freeShippingPromotion, 'Frete grátis no fubá');
  const token = await login(env);
  const panel = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ unitId: 'store-1', customerName: 'Ana', customerPhone: '41999990001', ...delivery, items: [{ productId: 'cake-2', quantity: 1 }] }),
  }), env);
  assert.equal(panel.status, 201);
  assert.equal((await panel.json()).deliveryFeeCents, 0);
});

test('admin creates a free shipping promotion with a minimum order (0 = any order)', async () => {
  const env = couponEnv();
  const token = await login(env);
  const call = (method, path, body) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/promotions${path}`, {
    method,
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env);
  const base = { name: 'Frete grátis', discountType: 'free_shipping', unitId: null, weekdays: [] };
  assert.equal((await call('POST', '', { ...base, minSubtotalCents: -1 })).status, 400);
  assert.equal((await call('POST', '', { ...base, discountType: 'shipping' })).status, 400);

  const created = await call('POST', '', { ...base, discountValue: 99, productIds: ['cake-1'] });
  assert.equal(created.status, 201);
  const { promotion } = await created.json();
  assert.equal(promotion.discountType, 'free_shipping');
  assert.equal(promotion.discountValue, 0, 'sem valor de desconto');
  assert.equal(promotion.minSubtotalCents, 0, 'padrão: qualquer pedido');
  assert.deepEqual(promotion.productIds, ['cake-1'], 'frete grátis por produto (I8): a lista fica guardada');
  assert.equal((await call('POST', '', { ...base, productIds: ['nao-existe'] })).status, 400, 'produto que não existe');

  const edited = await (await call('PUT', `/${promotion.id}`, { ...base, minSubtotalCents: 8000 })).json();
  assert.equal(edited.promotion.minSubtotalCents, 8000);
  // Um desconto comum nunca guarda pedido mínimo.
  const percent = await (await call('POST', '', { name: 'Dez', discountType: 'percent', discountValue: 10, minSubtotalCents: 5000 })).json();
  assert.equal(percent.promotion.minSubtotalCents, 0);
});

test('backup v13 carries "Sem controle"; an unavailable item comes back tracked with no stock, and stock of untracked items is dropped', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'hauer', name: 'Hauer', slug: 'hauer', whatsapp: '5541999991234', position: 0, custom_links: '[]',
    location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '' });
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 });
  const product = (id, extra) => ({ id, category_id: 'bolos', name: id, description: '', tags: '[]', price_cents: 1000, image_key: null, available: 1, position: 0, ...extra });
  env.DB.products.push(
    product('broa', { track_stock: 1 }),
    product('pudim', { track_stock: 0 }),
    product('torta', { track_stock: 0 }),
  );
  env.DB.variants.push(
    { id: 'tm', product_id: 'torta', name: 'Média', price_cents: 1000, available: 0, made_to_order: 0, track_stock: 0, position: 0 },
    { id: 'tg', product_id: 'torta', name: 'Grande', price_cents: 1500, available: 1, made_to_order: 1, track_stock: 1, position: 1 },
  );
  env.DB.productStock.push(
    { unit_id: 'hauer', product_id: 'broa', variant_id: '', quantity: 4, counted_at: 1 },
    { unit_id: 'hauer', product_id: 'pudim', variant_id: '', quantity: 9, counted_at: 1 },
    { unit_id: 'hauer', product_id: 'torta', variant_id: 'tm', quantity: 2, counted_at: 1 },
    { unit_id: 'hauer', product_id: 'torta', variant_id: 'tg', quantity: 1, counted_at: 1 },
  );
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const exported = await (await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env)).json();
  assert.deepEqual(exported.backup.tables.products.map((row) => row.track_stock), [1, 0, 0]);
  const apply = (backup) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup, images: {} }),
  }), env);
  const broken = structuredClone(exported.backup);
  broken.tables.products[0].track_stock = 2;
  assert.equal((await apply(broken)).status, 400);
  assert.equal((await apply(exported.backup)).status, 200);
  const bound = (start) => JSON.parse(env.DB.batchStatements.find((statement) => statement.query.startsWith(start)).boundValues[0]);
  // Backup atual (v18 >= 13): "Desativado" (available = 0) continua desativado (I14/I29) e não é reativado.
  // Aqui tm tem track_stock = 0, então o estoque dela sai por ser "Sem controle"; o de broa fica.
  assert.deepEqual(bound('INSERT INTO product_variants').map((row) => [row.id, row.available, row.track_stock]), [['tm', 0, 0], ['tg', 1, 1]]);
  assert.deepEqual(bound('INSERT INTO product_stock').map((row) => [row.product_id, row.variant_id]), [['broa', '']]);

  // Backup antigo (< 13, sem track_stock): ter estoque era ser controlado e available = 0 virava controlado sem estoque (0030).
  const old = structuredClone(exported.backup);
  old.version = 12;
  for (const row of [...old.tables.products, ...old.tables.product_variants]) delete row.track_stock;
  assert.equal((await apply(old)).status, 200);
  assert.deepEqual(bound('INSERT INTO products').map((row) => [row.id, row.track_stock]), [['broa', 1], ['pudim', 1], ['torta', 0]]);
  assert.deepEqual(bound('INSERT INTO product_variants').map((row) => [row.id, row.available, row.track_stock]), [['tm', 1, 1], ['tg', 1, 1]]);
  assert.deepEqual(bound('INSERT INTO product_stock').map((row) => [row.product_id, row.quantity]), [['broa', 4], ['pudim', 9]]);
});

test('backup v8 carries the free shipping promotion and its minimum', async () => {
  const env = createEnv();
  addPromotion(env, { name: 'Frete', discount_type: 'free_shipping', discount_value: 0, min_subtotal_cents: 6000 });
  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const exported = await (await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env)).json();
  assert.equal(exported.backup.version, 18);
  assert.equal(exported.backup.tables.promotions[0].min_subtotal_cents, 6000);
  const apply = (backup) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup, images: {} }),
  }), env);
  const broken = structuredClone(exported.backup);
  broken.tables.promotions[0].discount_value = 5;
  assert.equal((await apply(broken)).status, 400, 'frete grátis com valor de desconto');
  assert.equal((await apply(exported.backup)).status, 200);
  const sql = env.DB.batchQueries.find((query) => query.startsWith('INSERT INTO promotions'));
  assert.match(sql, /min_subtotal_cents\) SELECT/);
});

test('panel orders respect closed days and full agenda slots', async () => {
  const env = couponEnv();
  const today = brasiliaTodayDate().date;
  const target = addScheduleDays(today, 3);
  const slot = { id: '09-12', label: 'Manhã', start: '09', end: '12', capacity: 1 };
  env.DB.units[0].schedule_config = JSON.stringify({
    enabled: true, closedWeekdays: [0, 1, 2, 3, 4, 5, 6].filter((day) => day !== new Date(`${target}T12:00:00Z`).getUTCDay()),
    blockedDates: [], leadTimeHours: 0, maxDaysAhead: 30, slots: [slot],
  });
  const token = await login(env);
  const create = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      unitId: 'store-1', customerName: 'Ana', customerPhone: '41999990001', fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 1 }], ...body,
    }),
  }), env);
  // Hoje fechado: "o quanto antes" não passa.
  assert.equal((await create({})).status, 409);
  const first = await create({ agendamento: { data: target, faixa: '09-12' } });
  assert.equal(first.status, 201);
  assert.equal((await first.json()).scheduledDate, target);
  // A faixa tem 1 vaga: o segundo lançamento é recusado.
  assert.equal((await create({ agendamento: { data: target, faixa: '09-12' } })).status, 409);
});

test('I15: "Fechar a loja hoje" blocks today only: immediate orders are refused, other days still take orders, reopening undoes it', async () => {
  const env = couponEnv();
  const today = brasiliaTodayDate().date;
  const tomorrow = addScheduleDays(today, 1);
  const yesterday = addScheduleDays(today, -1);
  const later = addScheduleDays(today, 10);
  const slot = { id: '09-12', label: 'Manhã', capacity: 5 };
  env.DB.units[0].schedule_config = JSON.stringify({
    enabled: true, closedWeekdays: [], blockedDates: [yesterday, later], leadTimeHours: 0, maxDaysAhead: 30, slots: [slot],
  });
  const token = await login(env);
  const close = (body, id = 'store-1', bearer = token) => worker.fetch(new Request(`https://api.example.workers.dev/api/admin/units/${id}/closed-today`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  }), env);
  const order = (body = {}) => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': TEST_CLIENT_IP },
    body: JSON.stringify({
      unitId: 'store-1', customerName: 'Ana', customerPhone: '41999990001', fulfillment: 'pickup',
      items: [{ productId: 'cake-1', quantity: 1 }], ...body,
    }),
  }), env);

  assert.equal((await close({ closed: true }, 'store-1', '')).status, 401);
  assert.equal((await close({ closed: 'sim' })).status, 400);
  assert.equal((await close({ closed: true }, 'nao-existe')).status, 404);

  // Fechar: hoje entra nas datas bloqueadas e a de ontem sai; a futura fica.
  const closed = await close({ closed: true });
  assert.equal(closed.status, 200);
  const closedBody = await closed.json();
  assert.equal(closedBody.status, 'closed');
  assert.equal(closedBody.today, today);
  assert.deepEqual(JSON.parse(env.DB.units[0].schedule_config).blockedDates, [today, later]);
  assert.equal(JSON.parse(env.DB.units[0].schedule_config).enabled, true, 'o resto da agenda não muda');
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json();
  assert.ok(menu.units[0].agenda.blockedDates.includes(today), 'o cardápio vê hoje fechado');

  // Pedido para agora: recusado. Encomenda para amanhã: aceita.
  assert.equal((await order()).status, 409);
  assert.equal((await order({ agendamento: { data: tomorrow, faixa: '09-12' } })).status, 201);

  // Reabrir: hoje sai das datas bloqueadas e o pedido para agora volta a passar.
  const reopened = await close({ closed: false });
  assert.equal(reopened.status, 200);
  assert.equal((await reopened.json()).status, 'open');
  assert.deepEqual(JSON.parse(env.DB.units[0].schedule_config).blockedDates, [later]);
  assert.equal((await order()).status, 201);

  // Loja que nunca salvou a agenda: recebe o padrão (desligada) com hoje bloqueado.
  env.DB.units[0].schedule_config = null;
  assert.equal((await close({ closed: true })).status, 200);
  const saved = JSON.parse(env.DB.units[0].schedule_config);
  assert.deepEqual([saved.enabled, saved.blockedDates], [false, [today]]);

  // Dia de folga (dia da semana fechado): não há o que fechar.
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  env.DB.units[0].schedule_config = JSON.stringify({ enabled: false, closedWeekdays: [weekday], blockedDates: [], leadTimeHours: 0, maxDaysAhead: 30, slots: [slot] });
  const dayOff = await close({ closed: true });
  assert.equal(dayOff.status, 409);
  assert.match((await dayOff.json()).error, /dia de folga/);
});

/* ---------- Faixa de aviso no topo (notice.mjs) ---------- */
test('notice bar: edited in the panel, delivered by the menu only while on, until the date and for an existing store', async () => {
  const env = couponEnv();
  const token = await login(env);
  const put = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/notice', {
    method: 'PUT',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), env);
  const menuNotice = async () => (await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env)).json()).notice;

  assert.equal((await worker.fetch(new Request('https://api.example.workers.dev/api/admin/notice', { headers: { Origin: origin } }), env)).status, 401);
  const empty = await (await worker.fetch(new Request('https://api.example.workers.dev/api/admin/notice', {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env)).json();
  assert.deepEqual(empty.notice, { text: '', enabled: false, until: null, unitId: null });
  assert.equal(await menuNotice(), null);

  for (const [body, message] of [
    [{ text: 'x'.repeat(121), enabled: false }, /até 120/],
    [{ text: '', enabled: true }, /antes de ligar/],
    [{ text: 'Oi', enabled: 'sim' }, /ligado ou desligado/],
    [{ text: 'Oi', enabled: true, until: '2026-02-30' }, /data final/],
    [{ text: 'Oi', enabled: true, unitId: 'loja-fantasma' }, /não existe mais/],
  ]) {
    const refused = await put(body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match((await refused.json()).error, message);
  }

  const saved = await put({ text: '  🎉 Inauguração   em janeiro!  ', enabled: true, until: '2099-01-16', unitId: 'store-1' });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).notice, { text: '🎉 Inauguração em janeiro!', enabled: true, until: '2099-01-16', unitId: 'store-1' });
  assert.deepEqual(await menuNotice(), { text: '🎉 Inauguração em janeiro!', until: '2099-01-16', unitId: 'store-1' });

  // Desligar tira do cardápio; o texto fica guardado para ligar de novo.
  await put({ text: '🎉 Inauguração em janeiro!', enabled: false, until: '2099-01-16', unitId: 'store-1' });
  assert.equal(await menuNotice(), null);
  assert.match(env.DB.settings.find((row) => row.key === 'site_notice').value, /Inauguração/);
  // Vencido (dia de Brasília) ou preso a uma loja apagada: fora do ar.
  await put({ text: 'Velho', enabled: true, until: '2020-01-01' });
  assert.equal(await menuNotice(), null);
  await put({ text: 'Da outra', enabled: true, unitId: 'store-2' });
  env.DB.units = env.DB.units.filter((unit) => unit.id !== 'store-2');
  assert.equal(await menuNotice(), null);
});

test('the notice migration moves the Hauer opening notice into the panel setting', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../cloudflare/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    if (file.startsWith('0024')) db.exec("INSERT INTO units (id, name, whatsapp, position, slug) VALUES ('h1', 'Hauer', '5541999990000', 0, 'hauer')");
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const { parseNotice } = await import('../cloudflare/notice.mjs');
  const notice = parseNotice(db.prepare("SELECT value FROM admin_settings WHERE key = 'site_notice'").get().value);
  assert.deepEqual({ ...notice }, {
    text: '🎉 Inauguração da La Bolaria Hauer em 16 de janeiro! Venha nos visitar.', enabled: true, until: '2027-01-16', unitId: 'h1',
  });
});

test('I14: migration 0031 makes every product and size tracked, keeping the stock and "Somente agendado"', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../cloudflare/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    if (file.startsWith('0031')) {
      db.exec(`INSERT INTO categories (id, name, icon, color, description, position) VALUES ('c', 'Bolos', 'cake', '#688048', '', 0);
        INSERT INTO products (id, category_id, name, description, tags, price_cents, available, made_to_order, track_stock, position)
          VALUES ('broa', 'c', 'Broa', '', '[]', 1000, 1, 0, 0, 0), ('torta', 'c', 'Torta', '', '[]', 5000, 1, 1, 0, 1),
                 ('bolo', 'c', 'Bolo', '', '[]', 3000, 1, 0, 0, 2);
        INSERT INTO product_variants (id, product_id, name, price_cents, available, made_to_order, track_stock, position)
          VALUES ('m', 'bolo', 'Médio', 3000, 1, 0, 0, 0), ('g', 'bolo', 'Grande', 4000, 1, 1, 1, 1);`);
    }
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  assert.deepEqual(db.prepare('SELECT id, track_stock, made_to_order FROM products ORDER BY position').all().map((row) => ({ ...row })), [
    { id: 'broa', track_stock: 1, made_to_order: 0 },
    { id: 'torta', track_stock: 1, made_to_order: 1 },
    { id: 'bolo', track_stock: 1, made_to_order: 0 },
  ]);
  assert.deepEqual(db.prepare('SELECT id, track_stock, made_to_order FROM product_variants ORDER BY position').all().map((row) => ({ ...row })), [
    { id: 'm', track_stock: 1, made_to_order: 0 },
    { id: 'g', track_stock: 1, made_to_order: 1 },
  ]);
});

test('S4/S5: "Sair" revokes the session on the server; sessions without an id or a numeric expiry are refused', async () => {
  const env = createEnv();
  const token = await login(env);
  const session = (bearer) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/session', {
    headers: { Origin: origin, Authorization: `Bearer ${bearer}` },
  }), env);
  assert.equal((await session(token)).status, 200);
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split('.')[0].replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))));
  assert.match(claims.jti, /^[A-Za-z0-9_-]{16,}$/, 'cada sessão tem um identificador aleatório');

  const other = await login(env);
  const logout = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/logout', {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env);
  assert.equal(logout.status, 200);
  assert.equal(env.DB.revokedSessions[0].jti, claims.jti);
  assert.equal(env.DB.revokedSessions[0].expires_at, claims.exp, 'guardado só até a sessão vencer');
  assert.equal((await session(token)).status, 401, 'depois de Sair, o mesmo token não entra mais');
  assert.equal((await session(other)).status, 200, 'as outras sessões continuam');

  // Tokens assinados com o segredo certo, mas sem jti ou com exp que não é número.
  const { signature } = await import('../cloudflare/auth.mjs');
  const forge = async (payloadObject) => {
    const payload = btoa(JSON.stringify(payloadObject)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const signed = btoa(String.fromCharCode(...await signature(payload, env.SESSION_SECRET))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    return `${payload}.${signed}`;
  };
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await session(await forge({ sub: claims.sub, exp: now + 600 }))).status, 401, 'sessão antiga, sem jti');
  assert.equal((await session(await forge({ sub: claims.sub, exp: 'nunca', jti: 'abcdefghijklmnop' }))).status, 401, 'exp não numérico');
  assert.equal((await session(await forge({ sub: claims.sub, jti: 'abcdefghijklmnop' }))).status, 401, 'sem exp');
  assert.equal((await session(await forge({ sub: claims.sub, exp: now + 600, jti: 'abcdefghijklmnop' }))).status, 401, 'tokens de antes dos perfis deixam de valer');
  assert.equal((await session(await forge({ sub: claims.sub, exp: now + 600, jti: 'abcdefghijklmnop', role: 'admin', sessionVersion: 1 }))).status, 200);
});

test('B1/S8: malformed media path is 404 and cached photos get the CORS header of each requester', async () => {
  const env = createEnv({
    ALLOWED_ORIGINS: `${origin},http://localhost:8787`,
    IMAGES: {
      async get() { return { httpMetadata: { contentType: 'image/webp' }, body: 'image-bytes' }; },
      async put() {},
      async delete() {},
    },
  });
  const malformed = await worker.fetch(new Request('https://api.example.workers.dev/media/%E0%A4%A'), env, { waitUntil() {} });
  assert.equal(malformed.status, 404);

  const originalCaches = globalThis.caches;
  const stored = new Map();
  const writes = [];
  globalThis.caches = {
    default: {
      async match(req) { return stored.get(req.url)?.clone() || null; },
      async put(req, res) { stored.set(req.url, res.clone()); },
    },
  };
  try {
    const name = '00000000-0000-4000-8000-000000000001.webp';
    const fetchImage = (requestOrigin) => worker.fetch(new Request(`https://api.example.workers.dev/media/${name}`, {
      headers: requestOrigin ? { Origin: requestOrigin } : {},
    }), env, { waitUntil(promise) { writes.push(promise); } });
    const first = await fetchImage('http://localhost:8787');
    await Promise.all(writes);
    assert.equal(first.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8787');
    const cachedCopy = stored.get(`https://api.example.workers.dev/media/${name}`);
    assert.equal(cachedCopy.headers.get('Access-Control-Allow-Origin'), null, 'o cache guarda a foto sem CORS');
    const second = await fetchImage(origin);
    assert.equal(second.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(await second.text(), 'image-bytes');
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('S9: localhost origins are accepted only when the Worker itself runs on localhost', async () => {
  const env = createEnv();
  const preflight = (base, requestOrigin) => realWorker.fetch(new Request(`${base}/api/menu`, {
    method: 'OPTIONS', headers: { Origin: requestOrigin, 'CF-Connecting-IP': TEST_CLIENT_IP },
  }), env);
  assert.equal((await preflight('https://api.example.workers.dev', origin)).status, 204, 'a origem listada continua');
  assert.equal((await preflight('https://api.example.workers.dev', 'http://localhost:8787')).status, 403, 'produção não aceita localhost');
  assert.equal((await preflight('https://api.example.workers.dev', 'http://127.0.0.1:8000')).status, 403);
  assert.equal((await preflight('http://localhost:8787', 'http://localhost:8787')).status, 204, 'wrangler dev aceita localhost');
  assert.equal((await preflight('http://127.0.0.1:8787', 'http://127.0.0.1:8000')).status, 204);
  assert.equal((await preflight('http://localhost:8787', 'https://evil.example')).status, 403, 'mesmo local, só localhost');
  assert.equal((await preflight('http://localhost:8787', 'http://localhost.evil.example')).status, 403);
  assert.equal((await preflight('http://localhost:8787', 'https://localhost:8787')).status, 403, 'local é só http');

  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const allowed = toml.match(/^ALLOWED_ORIGINS = "([^"]*)"/m)?.[1] || '';
  assert.ok(allowed, 'ALLOWED_ORIGINS no wrangler.toml');
  assert.doesNotMatch(allowed, /localhost|127\.0\.0\.1/, 'a produção não lista endereços locais');
});

test('S10: login, orders, coupons and tracking refuse requests without CF-Connecting-IP outside localhost', async () => {
  const env = createEnv();
  const call = (base, path, init = {}) => realWorker.fetch(new Request(`${base}${path}`, {
    ...init, headers: { Origin: base.startsWith('http://localhost') ? base : origin, 'Content-Type': 'application/json' },
  }), env, { waitUntil() {} });
  const post = (base, path, body) => call(base, path, { method: 'POST', body: JSON.stringify(body) });
  const prod = 'https://api.example.workers.dev';
  for (const response of [
    await post(prod, '/api/auth/google', { credential: 'x' }),
    await post(prod, '/api/orders', {}),
    await post(prod, '/api/coupons/validate', { unitId: 'u', code: 'ABC' }),
    await call(prod, '/api/orders/by-code/ABCDEFGHJK'),
  ]) {
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Não foi possível identificar a sua conexão. Tente de novo.');
  }

  // No wrangler dev o IP pode faltar: o login segue e recusa só o token inválido.
  const local = await post('http://localhost:8787', '/api/auth/google', { credential: 'x' });
  assert.equal(local.status, 401);
});

test('S2/S3: security headers on every response, CSP on HTML, _headers in sync and inline scripts hashed', async () => {
  const { createHash } = await import('node:crypto');
  const { CONTENT_SECURITY_POLICY, INLINE_SCRIPT_HASHES, headersFile } = await import('../cloudflare/security-headers.mjs');
  const env = createEnv({
    ASSETS: { async fetch() { return new Response('<!DOCTYPE html><p>ajuda</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); } },
  });
  const page = await worker.fetch(new Request('https://api.example.workers.dev/ajuda'), env, { waitUntil() {} });
  assert.equal(page.headers.get('Content-Security-Policy'), CONTENT_SECURITY_POLICY);
  assert.equal(page.headers.get('X-Frame-Options'), 'DENY');
  const api = await worker.fetch(new Request('https://api.example.workers.dev/api/rota-que-nao-existe'), env, { waitUntil() {} });
  assert.equal(api.status, 404);
  assert.equal(api.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(api.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(api.headers.get('Content-Security-Policy'), null, 'JSON não precisa de CSP');

  // A CSP não libera script embutido qualquer nem eval; impede o painel dentro de iframe.
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /script-src[^;]*'unsafe-(inline|eval)'/);
  assert.match(CONTENT_SECURITY_POLICY, /frame-ancestors 'none'/);
  assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/);

  // As páginas estáticas não passam pelo Worker: o public/_headers precisa ser igual.
  assert.equal(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'), headersFile(),
    'public/_headers desatualizado: gere de novo a partir de cloudflare/security-headers.mjs');

  // Cada <script> embutido precisa estar autorizado pelo hash; nenhum script de outro site, só o login do Google.
  const pages = [
    ...readdirSync(new URL('../public/', import.meta.url)).filter((name) => name.endsWith('.html')),
    ...readdirSync(new URL('../public/pages/', import.meta.url)).filter((name) => name.endsWith('.html')).map((name) => `pages/${name}`),
  ];
  const found = [];
  for (const name of pages) {
    const html = readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const hash = createHash('sha256').update(code).digest('base64');
      assert.ok(INLINE_SCRIPT_HASHES.includes(hash), `${name}: script embutido sem hash na CSP ('sha256-${hash}')`);
      found.push(hash);
    }
    assert.doesNotMatch(html, /<script[^>]+src="https?:/, `${name}: script de outro site (sirva de public/script/vendor/)`);
    assert.doesNotMatch(html, / on[a-z]+="/, `${name}: atributo on…= é bloqueado pela CSP`);
  }
  assert.deepEqual([...INLINE_SCRIPT_HASHES].sort(), [...new Set(found)].sort(), 'hash sobrando na CSP');
});

/* ---------- Estoque de pronta entrega (migration 0028) ---------- */
test('stock: the panel counts it per store and size, the menu shows it, orders respect it, approving takes and cancelling returns', async () => {
  const env = couponEnv();
  // I13: cake-1 e o Médio são controlados (sem linha = 0, "Esgotado"); o Grande é "Sem controle".
  env.DB.products.find((product) => product.id === 'cake-1').track_stock = 1;
  env.DB.products.push({ id: 'cake-2', name: 'Bolo Grande', price_cents: 3000, available: 1 });
  env.DB.variants.push(
    { id: 'size-m', product_id: 'cake-2', name: 'Médio', price_cents: 3000, available: 1, track_stock: 1, position: 0 },
    { id: 'size-g', product_id: 'cake-2', name: 'Grande', price_cents: 4500, available: 1, track_stock: 0, position: 1 },
  );
  const token = await login(env);
  const api = (path, { method = 'GET', body, auth = true } = {}) => worker.fetch(new Request(`https://api.example.workers.dev${path}`, {
    method,
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env);
  const save = (items, unitId = 'store-1') => api('/api/admin/stock', { method: 'PUT', body: { unitId, items } });

  // Painel: exige sessão, valida quantidade, tamanho e loja.
  assert.equal((await api('/api/admin/stock?unit=store-1', { auth: false })).status, 401);
  assert.equal((await save([{ productId: 'cake-1', quantity: -1 }])).status, 400);
  assert.equal((await save([{ productId: 'cake-1', quantity: 1.5 }])).status, 400);
  assert.equal((await save([{ productId: 'cake-1', quantity: 1 }, { productId: 'cake-1', quantity: 2 }])).status, 400, 'repetido');
  assert.equal((await save([{ productId: 'cake-2', quantity: 3 }])).status, 409, 'produto com tamanhos conta por tamanho');
  assert.equal((await save([{ productId: 'cake-1', variantId: 'size-m', quantity: 3 }])).status, 409, 'tamanho de outro produto');
  assert.equal((await save([{ productId: 'nope', quantity: 3 }])).status, 409);
  assert.equal((await save([{ productId: 'cake-1', quantity: 3 }], 'missing')).status, 404);
  assert.equal((await save([{ productId: 'cake-2', variantId: 'size-g', quantity: 3 }])).status, 409, 'tamanho sem controle não guarda estoque');
  assert.equal(env.DB.productStock.length, 0, 'nada gravado com erro');

  const saved = await save([
    { productId: 'cake-1', quantity: 3 },
    { productId: 'cake-2', variantId: 'size-m', quantity: 0 },
  ]);
  assert.equal(saved.status, 200);
  const listed = await (await api('/api/admin/stock?unit=store-1')).json();
  assert.deepEqual(listed.items.map((item) => [item.productId, item.variantId, item.quantity]).sort(),
    [['cake-1', null, 3], ['cake-2', 'size-m', 0]]);
  assert.equal((await api('/api/admin/stock?unit=missing')).status, 404);

  // Cardápio: o estoque vai por loja, com a chave da sacola, e os itens controlados vêm marcados.
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu', { headers: { Authorization: `Bearer ${token}` } }), env)).json();
  assert.deepEqual(menu.units.find((unit) => unit.id === 'store-1').estoque, { 'cake-1': 3, 'cake-2|size-m': 0 });
  assert.deepEqual(menu.units.find((unit) => unit.id === 'store-2').estoque, {});
  const cake2 = menu.products.find((product) => product.id === 'cake-2');
  assert.deepEqual([menu.products.find((product) => product.id === 'cake-1').controlaEstoque, cake2.tamanhos.map((size) => size.controlaEstoque === true)],
    [true, [true, false]]);

  const order = (items, unitId = 'store-1') => worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ unitId, customerName: 'Ana', customerPhone: '41999990001', fulfillment: 'pickup', items }),
  }), env);
  // Acima do estoque é recusado, com a mensagem certa.
  const tooMany = await order([{ productId: 'cake-1', quantity: 4 }]);
  assert.equal(tooMany.status, 409);
  const tooManyBody = await tooMany.json();
  assert.equal(tooManyBody.stock, 'short');
  assert.equal(tooManyBody.stockKey, 'cake-1');
  assert.equal(tooManyBody.available, 3);
  assert.match(tooManyBody.error, /Só restam 3 de "Bolo"\. Diminua a quantidade\./);
  const soldOut = await order([{ productId: 'cake-2', variantId: 'size-m', quantity: 1 }]);
  assert.equal(soldOut.status, 409);
  assert.match((await soldOut.json()).error, /"Bolo Grande · Médio" esgotou\. Tire da sacola/);
  assert.equal((await order([{ productId: 'cake-2', variantId: 'size-g', quantity: 5 }])).status, 201, 'tamanho sem controle');
  const otherStore = await order([{ productId: 'cake-1', quantity: 1 }], 'store-2');
  assert.equal(otherStore.status, 409, 'controlado, sem estoque lançado nesta loja: Esgotado');
  assert.equal((await otherStore.json()).available, 0);

  // Pendente não baixa; aprovar baixa (só esta loja e este item); cancelar devolve.
  const created = await order([{ productId: 'cake-1', quantity: 2 }]);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal(env.DB.productStock.find((row) => row.product_id === 'cake-1').quantity, 3);
  assert.equal((await api(`/api/admin/orders/${id}/approve`, { method: 'POST', body: {} })).status, 200);
  assert.equal(env.DB.productStock.find((row) => row.product_id === 'cake-1').quantity, 1);
  assert.equal((await order([{ productId: 'cake-1', quantity: 2 }])).status, 409, 'agora só resta 1');
  assert.equal((await api(`/api/admin/orders/${id}/cancel`, { method: 'POST' })).status, 200);
  assert.equal(env.DB.productStock.find((row) => row.product_id === 'cake-1').quantity, 3, 'cancelar devolve');

  // Lançar pelo painel também baixa (já nasce aprovado) e nunca deixa negativo.
  const panel = await api('/api/admin/orders', {
    method: 'POST',
    body: { unitId: 'store-1', customerName: 'Bia', customerPhone: '41999990002', fulfillment: 'pickup', items: [{ productId: 'cake-1', quantity: 3 }] },
  });
  assert.equal(panel.status, 201);
  const panelOrder = await panel.json();
  assert.equal(env.DB.productStock.find((row) => row.product_id === 'cake-1').quantity, 0);

  // Uma contagem nova depois da aprovação: cancelar não devolve (a contagem já considerou o que saiu).
  await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal((await save([{ productId: 'cake-1', quantity: 5 }])).status, 200);
  assert.equal((await api(`/api/admin/orders/${panelOrder.id}/cancel`, { method: 'POST' })).status, 200);
  assert.equal(env.DB.productStock.find((row) => row.product_id === 'cake-1').quantity, 5);

  // null apaga a linha: controlado e sem linha vale 0.
  assert.equal((await save([{ productId: 'cake-1', quantity: null }])).status, 200);
  assert.equal(env.DB.productStock.some((row) => row.product_id === 'cake-1'), false);
  assert.equal((await order([{ productId: 'cake-1', quantity: 1 }])).status, 409);
  // "Sem controle" volta a não ter limite.
  env.DB.products.find((product) => product.id === 'cake-1').track_stock = 0;
  assert.equal((await order([{ productId: 'cake-1', quantity: 50 }])).status, 201);
});

test('stock rules (I13): every order uses the stock, only tracked items count, and an untracked or made-to-order item keeps no stock', async () => {
  const { stockRows, stockShortage, stockShortageMessage, takeStockStatements, returnStockStatements, trackedKeys } = await import('../cloudflare/stock.mjs');
  const items = JSON.stringify([
    { productId: 'a', name: 'Bolo', quantity: 2 },
    { productId: 'b', variantId: 'm', name: 'Torta · Média', quantity: 1 },
  ]);
  assert.deepEqual(stockRows(items).map((row) => [row.productId, row.variantId, row.quantity]), [['a', '', 2], ['b', 'm', 1]]);
  const env = { DB: { prepare: () => ({ bind: () => ({}) }) } };
  // Encomenda agendada também baixa e devolve (antes do I13, não mexia).
  assert.equal(takeStockStatements(env, { id: 'o', unit_id: 'u', items, scheduled_date: '2026-12-20' }, 1).length, 2);
  assert.equal(returnStockStatements(env, { id: 'o', unit_id: 'u', items, scheduled_date: '2026-12-20' }, 1, 2).length, 2);
  const tracked = new Set(['a', 'b|m']);
  const stock = new Map([['a', 5], ['b|m', 0]]);
  assert.deepEqual(stockShortage(stock, JSON.parse(items), tracked), { key: 'b|m', name: 'Torta · Média', available: 0 });
  assert.deepEqual(stockShortage(new Map(), JSON.parse(items), tracked), { key: 'a', name: 'Bolo', available: 0 }, 'controlado sem linha = 0');
  assert.equal(stockShortage(new Map(), JSON.parse(items), new Set()), null, 'sem controle');
  assert.equal(stockShortageMessage({ name: 'Torta', available: 0 }), '"Torta" esgotou. Tire da sacola para continuar.');
  assert.equal(stockShortageMessage({ name: 'Bolo', available: 1 }), 'Só resta 1 de "Bolo". Diminua a quantidade.');

  // Quais itens podem ter estoque.
  assert.deepEqual(trackedKeys({ id: 'p', track_stock: 1, made_to_order: 0 }), ['p']);
  assert.deepEqual(trackedKeys({ id: 'p', track_stock: 0, made_to_order: 0 }), []);
  assert.deepEqual(trackedKeys({ id: 'p', track_stock: 1, made_to_order: 1 }), [], 'somente agendado');
  assert.deepEqual(trackedKeys({ id: 'p', track_stock: 0, made_to_order: 0 }, [
    { id: 'm', track_stock: 1, made_to_order: 0 }, { id: 'g', track_stock: 1, made_to_order: 1 }, { id: 'b', track_stock: 0, made_to_order: 0 },
  ]), ['p|m'], 'com tamanhos, vale cada tamanho');
});

/* ---------- Mais vendidos no Google Planilhas (I12) ---------- */

/** Vendas de exemplo: duas lojas, dois dias, um produto com tamanhos e uma categoria apagada. */
function salesSheetEnv(env) {
  env.DB.units.push({ id: 'store-1', name: 'Hauer' }, { id: 'store-2', name: 'Água Verde' });
  env.DB.categories.push({ id: 'bolos', name: 'Bolos' }, { id: 'broas', name: 'Broas' });
  env.DB.products.push(
    { id: 'cake-1', name: 'Bolo de Cenoura', available: 1, all_units: 1, category_id: 'bolos' },
    { id: 'broa', name: 'Broa', available: 1, all_units: 1, category_id: 'broas' },
    { id: 'pudim', name: 'Pudim', available: 1, all_units: 1, category_id: 'bolos' },
  );
  env.DB.productSales.push(
    { sale_date: '2026-12-01', unit_id: 'store-1', product_id: 'cake-1', product_name: 'Bolo de Cenoura', size: 'Médio', quantity: 3, revenue_cents: 9000 },
    { sale_date: '2026-12-03', unit_id: 'store-1', product_id: 'cake-1', product_name: 'Bolo de Cenoura', size: 'Grande', quantity: 1, revenue_cents: 4500 },
    { sale_date: '2026-12-03', unit_id: 'store-2', product_id: 'broa', product_name: 'Broa', size: '', quantity: 5, revenue_cents: 6000 },
    { sale_date: '2026-12-03', unit_id: 'store-2', product_id: 'velho', product_name: 'Bolo Antigo', size: '', quantity: 1, revenue_cents: 1000 },
    { sale_date: '2026-11-30', unit_id: 'store-1', product_id: 'broa', product_name: 'Broa', size: '', quantity: 9, revenue_cents: 9900 },
  );
  return env;
}

test('I12: the sales report has the timeline (days with no sale at 0, months past 62 days), categories and stores', async () => {
  const env = salesSheetEnv(createEnv());
  const token = await login(env);
  const report = async (query) => (await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/reports/sales?${query}`, {
    headers: { Origin: origin, Authorization: `Bearer ${token}` },
  }), env)).json();
  const december = await report('from=2026-12-01&to=2026-12-04');
  assert.equal(december.unitName, 'Todas as lojas');
  assert.equal(december.timeline.unit, 'day');
  assert.deepEqual(december.timeline.rows.map((row) => [row.key, row.quantity, row.revenueCents]), [
    ['2026-12-01', 3, 9000], ['2026-12-02', 0, 0], ['2026-12-03', 7, 11500], ['2026-12-04', 0, 0],
  ]);
  assert.deepEqual(december.byCategory.map((row) => [row.name, row.quantity, row.revenueCents]), [
    ['Bolos', 4, 13500], ['Broas', 5, 6000], ['Sem categoria', 1, 1000],
  ]);
  assert.deepEqual(december.byUnit.map((row) => [row.name, row.revenueCents]), [['Hauer', 13500], ['Água Verde', 7000]]);
  assert.deepEqual(december.ranking.map((entry) => [entry.name, entry.category]), [['Broa', 'Broas'], ['Bolo de Cenoura', 'Bolos'], ['Bolo Antigo', 'Sem categoria']]);

  const year = await report('from=2026-11-01&to=2027-01-31&unit=store-1');
  assert.equal(year.unitName, 'Hauer');
  assert.equal(year.timeline.unit, 'month');
  assert.deepEqual(year.timeline.rows.map((row) => [row.key, row.quantity]), [['2026-11', 9], ['2026-12', 4], ['2027-01', 0]]);
  assert.deepEqual(year.byUnit.map((row) => row.name), ['Hauer']);
});

test('I12: the spreadsheet content: data tabs, the panel numbers and the 4 charts by type', () => {
  const report = {
    from: '2026-12-01', to: '2026-12-02', unitId: '', unitName: 'Todas as lojas', label: '01/12/2026 a 02/12/2026',
    ranking: [
      { productId: 'a', name: 'Bolo =1+1', category: 'Bolos', quantity: 4, revenueCents: 13500, sizes: [{ size: 'Médio', quantity: 3, revenueCents: 9000 }, { size: 'Grande', quantity: 1, revenueCents: 4500 }] },
      { productId: 'b', name: 'Broa', category: 'Broas', quantity: 5, revenueCents: 6000, sizes: [] },
    ],
    idle: [{ productId: 'c', name: 'Pudim' }],
    totalQuantity: 9, totalRevenueCents: 19500,
    timeline: { unit: 'day', rows: [{ key: '2026-12-01', quantity: 3, revenueCents: 9000 }, { key: '2026-12-02', quantity: 6, revenueCents: 10500 }] },
    byCategory: [{ name: 'Bolos', quantity: 4, revenueCents: 13500 }, { name: 'Broas', quantity: 5, revenueCents: 6000 }],
    byUnit: [{ name: 'Hauer', quantity: 4, revenueCents: 13500 }, { name: 'Água Verde', quantity: 5, revenueCents: 6000 }],
  };
  const tables = salesSheetTables(report);
  assert.deepEqual(tables.map((table) => table.name), ['Ranking', 'Tamanhos', 'Por dia', 'Por categoria', 'Por loja', 'Parados no período']);
  assert.deepEqual(tables[0].rows[0], [1, 'Bolo =1+1', 'Bolos', 4, 135, 13500 / 19500]);
  assert.deepEqual(tables[1].rows.map((row) => row[0]), ['Bolo =1+1 · Médio', 'Bolo =1+1 · Grande']);
  assert.deepEqual(tables[2].rows, [['01/12', 3, 90], ['02/12', 6, 105]]);

  const requests = salesSheetRequests(report, { title: 'La Bolaria · Mais vendidos', existingSheetIds: [0, 7], now: Date.UTC(2026, 11, 2, 15, 5) });
  const kinds = requests.map((request) => Object.keys(request)[0]);
  // As abas antigas trocam de nome antes das novas e saem depois delas.
  assert.ok(kinds.indexOf('updateSheetProperties') < kinds.indexOf('addSheet'));
  assert.ok(kinds.lastIndexOf('addSheet') < kinds.indexOf('deleteSheet'));
  assert.deepEqual(requests.filter((request) => request.deleteSheet).map((request) => request.deleteSheet.sheetId), [0, 7]);
  const added = requests.filter((request) => request.addSheet).map((request) => request.addSheet.properties);
  assert.deepEqual(added.map((sheet) => sheet.title), ['Painel', ...tables.map((table) => table.name)]);
  assert.ok(added.every((sheet) => sheet.sheetId > 7), 'ids novos, sem bater nos antigos');
  assert.equal(requests[0].updateSpreadsheetProperties.properties.locale, 'pt_BR');
  // Texto vai sempre como texto: "=1+1" não vira fórmula.
  const ranking = requests.find((request) => request.updateCells?.start.sheetId === added[1].sheetId).updateCells;
  assert.deepEqual(ranking.rows[1].values[1].userEnteredValue, { stringValue: 'Bolo =1+1' });
  assert.deepEqual(ranking.rows[1].values[4].userEnteredFormat.numberFormat, { type: 'CURRENCY', pattern: '"R$" #,##0.00' });
  // Painel: receita, unidades, produtos, média por dia (2 dias) e o mais vendido.
  const panel = requests.find((request) => request.updateCells?.start.sheetId === added[0].sheetId).updateCells;
  assert.equal(panel.rows[1].values[0].userEnteredValue.stringValue, '01/12/2026 a 02/12/2026 · Todas as lojas');
  assert.deepEqual(panel.rows[5].values.filter((_, index) => index % 2 === 0).map((value) => Object.values(value.userEnteredValue)[0]),
    [195, 9, 2, 97.5, 'Bolo =1+1']);
  const charts = requests.filter((request) => request.addChart).map((request) => request.addChart.chart.spec);
  assert.deepEqual(charts.map((spec) => spec.basicChart?.chartType || 'PIE'), ['BAR', 'COMBO', 'PIE', 'COLUMN']);
  assert.deepEqual(charts.map((spec) => spec.title), ['Top 10 produtos (unidades)', 'Vendas por dia', 'Receita por categoria', 'Receita por loja']);
  assert.deepEqual(charts[1].basicChart.series.map((series) => [series.type, series.targetAxis]), [['COLUMN', 'RIGHT_AXIS'], ['LINE', 'LEFT_AXIS']]);
  assert.equal(charts[2].pieChart.pieHole, 0.5);
  // O Top 10 aponta para a aba Ranking (Produto e Unidades, sem o cabeçalho).
  assert.deepEqual(charts[0].basicChart.domains[0].domain.sourceRange.sources[0],
    { sheetId: added[1].sheetId, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 1, endColumnIndex: 2 });

  // Uma loja: sem "Por loja"; o 4º gráfico são os tamanhos. Sem vendas: nenhum gráfico, e as abas vazias têm 2 linhas.
  const one = salesSheetRequests({ ...report, unitId: 'store-1', unitName: 'Hauer' }, { title: 'x' });
  assert.equal(one.filter((request) => request.addSheet).some((request) => request.addSheet.properties.title === 'Por loja'), false);
  assert.equal(one.filter((request) => request.addChart).at(-1).addChart.chart.spec.title, 'Tamanhos mais vendidos (unidades)');
  // I20: com `byWeekday`, a aba "Por dia da semana" (segunda a domingo); parados com categoria e preço.
  const withWeekdays = salesSheetTables({ ...report, idle: [{ name: 'Pudim', category: 'Doces', priceCents: 1500 }],
    byWeekday: salesByWeekday([{ sale_date: '2026-12-01', quantity: 3, revenue_cents: 9000 }, { sale_date: '2026-12-02', quantity: 6, revenue_cents: 10500 }]) });
  assert.deepEqual(withWeekdays.map((table) => table.name).slice(-2), ['Por dia da semana', 'Parados no período']);
  assert.deepEqual(withWeekdays.at(-2).rows.slice(0, 3), [['Segunda', 0, 0, 0, 0], ['Terça', 3, 90, 9000 / 19500, 1], ['Quarta', 6, 105, 10500 / 19500, 1]]);
  assert.equal(withWeekdays.at(-2).rows.at(-1)[0], 'Domingo');
  assert.deepEqual(withWeekdays.at(-1).rows, [['Pudim', 'Doces', 15]]);
  // Gráficos: dois por fileira, com folga entre eles.
  const positions = requests.filter((request) => request.addChart).map((request) => request.addChart.chart.position.overlayPosition);
  assert.deepEqual(positions.map((position) => [position.anchorCell.rowIndex, position.anchorCell.columnIndex, position.offsetXPixels]),
    [[8, 0, 0], [8, 5, 20], [28, 0, 0], [28, 5, 20]]);
  assert.ok(positions.every((position) => position.offsetXPixels + position.widthPixels <= 600), 'cabe em 5 colunas de 120 px');

  const empty = salesSheetRequests({ ...report, ranking: [], idle: [], totalQuantity: 0, totalRevenueCents: 0, byCategory: [], byUnit: [],
    timeline: { unit: 'day', rows: [{ key: '2026-12-01', quantity: 0, revenueCents: 0 }] } }, { title: 'x' });
  assert.equal(empty.filter((request) => request.addChart).length, 0);
  assert.ok(empty.filter((request) => request.addSheet).every((request) => request.addSheet.properties.gridProperties.rowCount >= 2));
});

/** Drive e Sheets falsos: planilhas com abas, nomes trocados pelo batchUpdate. */
function fakeSheets(drive) {
  const batches = [];
  const routes = [
    [(url, method) => url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/') && method === 'GET', (url) => {
      const id = decodeURIComponent(url.split('/spreadsheets/')[1].split('?')[0]);
      const file = drive.store.find((item) => item.id === id);
      if (!file) return jsonResponse({ error: { message: 'not found' } }, 404);
      return jsonResponse({ sheets: (file.sheetIds || [0]).map((sheetId) => ({ properties: { sheetId } })) });
    }],
    [(url, method) => /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/[^/]+:batchUpdate$/.test(url) && method === 'POST', (url, init) => {
      const id = decodeURIComponent(url.split('/spreadsheets/')[1].replace(':batchUpdate', ''));
      const file = drive.store.find((item) => item.id === id);
      if (!file || file.trashed) return jsonResponse({ error: { message: 'not found' } }, 404);
      const { requests } = JSON.parse(init.body);
      batches.push({ id, requests });
      const title = requests.find((request) => request.updateSpreadsheetProperties)?.updateSpreadsheetProperties.properties.title;
      if (title) file.name = title;
      const added = requests.filter((request) => request.addSheet).map((request) => request.addSheet.properties.sheetId);
      if (added.length) file.sheetIds = added;
      file.charts = requests.filter((request) => request.addChart).length || file.charts;
      return jsonResponse({});
    }],
    ...drive.routes,
  ];
  return { batches, routes };
}

test('I12: "Sincronizar" writes the current one, the first time twice; then it writes the previous one and swaps the names', async () => {
  const env = salesSheetEnv(await connectedGoogleEnv());
  const token = await login(env);
  const call = (path, body) => worker.fetch(new Request(`https://cleia.example/api/admin/google/sheets/sales${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env);
  const drive = fakeDrive();
  const sheets = fakeSheets(drive);
  const google = mockGoogleFetch(sheets.routes);
  const byName = (name) => drive.store.filter((file) => file.name === name && !file.trashed);
  try {
    assert.deepEqual(await (await call('')).json(), { current: null, previous: null });
    assert.equal((await call('', { from: '2026-12-02', to: '2026-12-01' })).status, 400);
    assert.equal((await call('', { from: '2026-12-01', to: '2026-12-31', unit: 'sumiu' })).status, 404);
    assert.equal((await call('/swap', {})).status, 409, 'sem planilha ainda');

    const first = await call('', { from: '2026-12-01', to: '2026-12-31', label: 'dezembro de 2026' });
    assert.equal(first.status, 200);
    const status = await first.json();
    assert.equal(status.current.label, 'dezembro de 2026');
    assert.equal(status.current.unitName, 'Todas as lojas');
    assert.equal(status.previous.label, 'dezembro de 2026', 'na 1ª vez a anterior é igual');
    const [folder] = byName('La Bolaria · Planilhas');
    assert.deepEqual(folder.parents, ['root']);
    const [current] = byName('La Bolaria · Mais vendidos');
    const [previous] = byName('La Bolaria · Mais vendidos (anterior)');
    assert.equal(current.mimeType, 'application/vnd.google-apps.spreadsheet');
    assert.deepEqual([current.parents, previous.parents], [[folder.id], [folder.id]]);
    assert.equal(status.current.url, `https://docs.google.com/spreadsheets/d/${current.id}/edit`);
    assert.equal(current.charts, 4);
    assert.equal(previous.charts, 4);
    assert.equal(sheets.batches.length, 2);

    // Segunda: escreve na anterior, que vira a atual; a outra vira a anterior.
    const calls = google.calls.length;
    const second = await (await call('', { from: '2026-12-03', to: '2026-12-03', unit: 'store-2', label: '03/12/2026' })).json();
    assert.equal(second.current.url, `https://docs.google.com/spreadsheets/d/${previous.id}/edit`);
    assert.deepEqual([second.current.unitName, second.previous.label], ['Água Verde', 'dezembro de 2026']);
    assert.equal(previous.name, 'La Bolaria · Mais vendidos');
    assert.equal(current.name, 'La Bolaria · Mais vendidos (anterior)');
    assert.equal(google.calls.length - calls, 6, 'renovar, conferir 2, ler as abas, escrever, renomear');
    assert.equal(byName('La Bolaria · Planilhas').length, 1);
    // As abas da planilha antiga saem no mesmo batchUpdate que cria as novas.
    const write = sheets.batches.at(-2).requests;
    assert.ok(write.some((request) => request.deleteSheet));
    assert.equal(write.filter((request) => request.addSheet).some((request) => request.addSheet.properties.title === 'Por loja'), false);

    // "Voltar à anterior": só troca os nomes.
    const swapped = await (await call('/swap', {})).json();
    assert.equal(swapped.current.label, 'dezembro de 2026');
    assert.equal(current.name, 'La Bolaria · Mais vendidos');
    assert.equal(previous.name, 'La Bolaria · Mais vendidos (anterior)');

    // A atual foi apagada no Drive: a próxima sincronização escreve a anterior e recria a outra.
    current.trashed = true;
    const recreated = await (await call('', { from: '2026-12-01', to: '2026-12-31' })).json();
    assert.equal(recreated.current.label, '01/12/2026 a 31/12/2026', 'sem rótulo do painel, o período');
    assert.equal(recreated.previous.label, recreated.current.label);
    assert.equal(byName('La Bolaria · Mais vendidos').length, 1);
    assert.equal(byName('La Bolaria · Mais vendidos (anterior)').length, 1);
  } finally {
    google.restore();
  }

  // A Sheets API desligada no Google Cloud: 502 com o que fazer.
  const disabled = mockGoogleFetch([
    [(url) => url.startsWith('https://sheets.googleapis.com/'), () => jsonResponse({ error: { message: 'Google Sheets API has not been used in project 1 before or it is disabled.' } }, 403)],
    ...fakeDrive().routes,
  ]);
  try {
    env.DB.settings = env.DB.settings.filter((item) => item.key !== 'google_sheets_sales');
    const response = await call('', { from: '2026-12-01', to: '2026-12-31' });
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /Google Sheets API não está ativada/);
  } finally {
    disabled.restore();
  }
});

test('I12: without the Google connection, syncing is refused and nothing is sent', async () => {
  const env = salesSheetEnv(createEnv({ GOOGLE_CLIENT_SECRET: 'client-secret' }));
  const token = await login(env);
  const google = mockGoogleFetch([]);
  try {
    const response = await worker.fetch(new Request('https://cleia.example/api/admin/google/sheets/sales', {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '2026-12-01', to: '2026-12-31' }),
    }), env);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Conecte a conta Google/);
    assert.equal(google.calls.length, 0);
  } finally {
    google.restore();
  }
});

test('I20: o motor .xlsx compartilhado roda no Worker (fflate nível 0), sem fórmula vinda do cadastro', () => {
  const order = (id, status, extra = {}) => ({
    id, number: id, status, unitName: extra.unitName || 'Hauer', customerName: '=SUM(A1)', customerPhone: '5541999991234',
    fulfillment: 'delivery', deliveryAddress: '+cmd|calc', deliveryFeeCents: 500, subtotalCents: 4000, discountCents: 0,
    items: [{ quantity: 2, name: 'Bolo · Médio', variantName: 'Médio', unitPriceCents: 2000, lineTotalCents: 4000 }],
    notes: '@SUM(1)', createdAt: Date.UTC(2026, 11, 12, 18), ...extra,
  });
  // 60 pedidos de duas lojas (um fechamento de dia cheio), como o Cron do I21 vai montar.
  const orders = Array.from({ length: 60 }, (_unused, index) => order(`p${index}`, ['approved', 'approved', 'rejected', 'cancelled'][index % 4],
    { unitName: index % 2 ? 'Hauer' : 'Água Verde', ...(index % 5 === 0 ? { paymentMethod: 'pix', paidAt: 1 } : {}) }));
  const started = performance.now();
  const bytes = buildXlsx(closingWorkbookSheets(orders, { closedAt: Date.UTC(2026, 11, 13, 6) }), { zip: zipSync, level: 0 });
  const elapsed = performance.now() - started;
  // Referência local (a CPU da Cloudflare é parecida); o limite do plano grátis é 10 ms por requisição.
  assert.ok(elapsed < 200, `montagem demorou ${elapsed.toFixed(1)} ms`);
  const sheets = readXlsx(bytes);
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['Resumo', 'Pedidos', 'Itens', 'Produtos', 'Pagamentos', 'Por loja']);
  const summary = sheets[0].rows;
  assert.equal(summary.find((row) => row[0] === 'Caixa')[1], 'Fechamento automático');
  assert.deepEqual(summary.find((row) => row[0] === 'PIX').slice(1), [6, 270]);
  assert.ok(summary.some((row) => row[0] === 'Por loja (aprovados)'));
  assert.deepEqual(sheets[5].rows.slice(1, 3).map((row) => row.slice(0, 3)), [['Água Verde', 30, 15], ['Hauer', 30, 15]]);
  // Texto que parece fórmula fica como texto (inlineStr); as únicas fórmulas são os SUBTOTAL das linhas TOTAL.
  const files = unzipSync(bytes);
  const allXml = Object.entries(files).filter(([path]) => path.startsWith('xl/worksheets/')).map(([, file]) => new TextDecoder().decode(file)).join('');
  assert.match(allXml, /<c r="F2" t="inlineStr" s="\d+"><is><t xml:space="preserve">=SUM\(A1\)<\/t><\/is><\/c>/);
  const formulas = [...allXml.matchAll(/<f>([^<]*)<\/f>/g)].map((match) => match[1]);
  assert.ok(formulas.length > 0);
  assert.ok(formulas.every((formula) => /^SUBTOTAL\(109,[A-Z]+\d+:[A-Z]+\d+\)$/.test(formula)), formulas.join(' '));
  assert.throws(() => xlsxFormula('HYPERLINK("http://x")'), /Fórmula não permitida/);
  assert.throws(() => xlsxFormula('SUM(A1:A2)+1'), /Fórmula não permitida/);
  assert.equal(xlsxFormula('SUM(B2:B9)'), 'SUM(B2:B9)');
  // Mais vendidos também monta no Worker.
  const report = { from: '2026-12-01', to: '2026-12-01', unitId: '', ranking: [], idle: [], totalQuantity: 0, totalRevenueCents: 0 };
  assert.equal(readXlsx(buildXlsx(salesWorkbookSheets(report, { now: Date.UTC(2026, 11, 2) }), { zip: zipSync, level: 0 }))[0].name, 'Resumo');
});

test('I23: pedido sem WhatsApp da loja, recusa com motivo e o motivo na página do cliente', async () => {
  const env = trackingEnv();
  env.DB.units[0].whatsapp = ''; // o pedido chega pelo painel: a loja não precisa de WhatsApp para recebê-lo
  const order = await trackedOrder(env, { fulfillment: 'delivery', address: 'Rua das Flores, 123' });
  const token = await login(env);
  const reject = (id, body) => trackingFetch(env, `/api/admin/orders/${id}/reject`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  // O painel mostra a rota do endereço (antes ia na mensagem do WhatsApp para a loja).
  const pending = await (await trackingFetch(env, '/api/admin/orders?view=pending', { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.match(pending.orders[0].routeUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=Rua\+das\+Flores/);
  assert.equal(pending.orders[0].rejectionReason, null);

  assert.equal((await reject(order.id, { reason: 'x'.repeat(201) })).status, 400);
  assert.equal((await reject(order.id, { reason: 42 })).status, 400);
  assert.equal((await reject(order.id, { reason: '  Fora da\n área   de entrega ' })).status, 200);
  assert.equal(env.DB.orders[0].rejection_reason, 'Fora da área de entrega');
  const view = await (await trackingFetch(env, `/api/orders/by-code/${order.publicCode}`)).json();
  assert.equal(view.status, 'rejected');
  assert.equal(view.rejectionReason, 'Fora da área de entrega');
  assert.equal('customerPhone' in view || 'deliveryAddress' in view, false);

  // Sem motivo (ou só espaços) também rejeita, e o motivo fica vazio.
  const other = await trackedOrder(env);
  assert.equal((await reject(other.id, { reason: '   ' })).status, 200);
  assert.equal(env.DB.orders[1].rejection_reason, null);
});

// ---------- I21: fechamento por loja e automático ----------

function closingOrder(fields) {
  return { ...makeOrderRecord({ status: 'approved', fulfillment: 'pickup', createdAt: Date.UTC(2026, 11, 17, 15) }), ...fields };
}

test('I21: Super Admin closes one store (or all), and each manual close is recorded for the 3h run', async () => {
  const env = createEnv();
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer' }, { id: 'store-2', name: 'Água Verde', slug: 'agua-verde' });
  env.DB.orders.push(
    closingOrder({ id: 'a1', unit_id: 'store-1' }),
    closingOrder({ id: 'b1', unit_id: 'store-2', status: 'rejected' }),
    closingOrder({ id: 'b2', unit_id: 'store-2', status: 'pending' }),
  );
  const token = await login(env);
  const close = (body) => worker.fetch(new Request('https://api.example.workers.dev/api/admin/orders/close', {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  assert.equal((await close({ unitId: 'nao-existe' })).status, 404);

  const one = await (await close({ unitId: 'store-2' })).json();
  assert.deepEqual(one.orders.map((order) => order.id), ['b1']);
  assert.equal(one.pendingCount, 1, 'pendentes só da loja escolhida');
  let state = await loadClosingState(env);
  assert.deepEqual(Object.keys(state.units), ['store-2']);
  assert.ok(Number.isFinite(state.units['store-2'].manualAt));

  const all = await (await close({})).json();
  assert.deepEqual(all.orders.map((order) => order.id).sort(), ['a1', 'b1']);
  state = await loadClosingState(env);
  assert.deepEqual(Object.keys(state.units).sort(), ['store-1', 'store-2']);
});

test('I21: the closing file in the Drive carries the store address when one store is closed', async () => {
  assert.deepEqual(closingDrivePath(Date.UTC(2026, 11, 16, 17, 32), 'hauer'),
    { year: '2026', month: '12 - dezembro', baseName: 'fechamento_caixa_hauer_16_1432' });
  const env = await connectedGoogleEnv();
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer' });
  const token = await login(env);
  const drive = fakeDrive();
  const google = mockGoogleFetch(drive.routes);
  try {
    const response = await worker.fetch(new Request(`https://cleia.example/api/admin/orders/close/drive?closedAt=${Date.UTC(2026, 11, 16, 17, 32)}&unitId=store-1`, {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': XLSX_TEST_MIME }, body: fakeXlsx(),
    }), env);
    assert.equal((await response.json()).name, 'fechamento_caixa_hauer_16_1432.xlsx');
  } finally {
    google.restore();
  }
});

test('I21: the automatic closing sends one store to the Drive and only then deletes its orders', async () => {
  assert.equal(AUTO_CLOSING_CRON, '5,15,25,35,45,55 6 * * *');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /crons = \["0 6 \* \* \*", "5,15,25,35,45,55 6 \* \* \*"\]/);

  const env = await connectedGoogleEnv();
  env.DB.units.push(
    { id: 'store-1', name: 'Hauer', slug: 'hauer', schedule_config: null },
    { id: 'store-2', name: 'Água Verde', slug: 'agua-verde', schedule_config: null },
  );
  // 3h05 de 18/12 em Brasília: "hoje" já é 18/12.
  const now = Date.UTC(2026, 11, 18, 6, 5);
  env.DB.orders.push(
    closingOrder({ id: 'h-approved', unit_id: 'store-1' }),
    closingOrder({ id: 'h-cancelled', unit_id: 'store-1', status: 'cancelled' }),
    closingOrder({ id: 'h-pending', unit_id: 'store-1', status: 'pending' }),
    closingOrder({ id: 'h-today', unit_id: 'store-1', scheduled_date: '2026-12-18', scheduled_slot: '09-12' }),
    closingOrder({ id: 'h-yesterday', unit_id: 'store-1', scheduled_date: '2026-12-17', scheduled_slot: '09-12' }),
    closingOrder({ id: 'a-approved', unit_id: 'store-2' }),
  );
  const drive = fakeDrive();
  const google = mockGoogleFetch(drive.routes);
  try {
    const first = await runAutoClosing(env, now);
    assert.deepEqual(first, { unitId: 'store-1', saved: true, deleted: 3 });
    const file = drive.store.find((item) => item.name === 'fechamento_caixa_hauer_18_0305.xlsx');
    assert.ok(file, 'planilha no Drive com o endereço da loja');
    const sheets = readXlsx(new Uint8Array(file.body));
    assert.ok(sheets.find((sheet) => sheet.name === 'Resumo').rows.flat().includes('Fechamento automático'));
    assert.deepEqual(env.DB.orders.map((order) => order.id).sort(), ['a-approved', 'h-pending', 'h-today'],
      'pendente e encomenda de hoje ficam; a outra loja fica para a próxima execução');
    const state = await loadClosingState(env);
    assert.equal(state.units['store-1'].autoCount, 3);
    assert.equal(state.units['store-1'].autoPath, 'Fechamento caixa › 2026 › 12 - dezembro');

    // 3h15: a próxima loja. Ela tinha sido fechada à mão ontem às 22h: pula.
    env.DB.settings.find((item) => item.key === 'register_closing').value = JSON.stringify({
      units: { ...state.units, 'store-2': { manualAt: Date.UTC(2026, 11, 18, 1) } },
    });
    assert.deepEqual(await runAutoClosing(env, now + 10 * 60_000), { skipped: 'not-eligible' });
    assert.ok(env.DB.orders.some((order) => order.id === 'a-approved'));

    // Mais de MAX_AUTO_ORDERS pedidos: fecha em partes, uma por execução.
    env.DB.orders.push(...Array.from({ length: MAX_AUTO_ORDERS + 5 }, (_, index) => closingOrder({
      id: `lote-${String(index).padStart(3, '0')}`, unit_id: 'store-1', createdAt: Date.UTC(2026, 11, 17, 15) + index,
    })));
    assert.equal((await runAutoClosing(env, now + 20 * 60_000)).deleted, MAX_AUTO_ORDERS);
    assert.equal((await runAutoClosing(env, now + 30 * 60_000)).deleted, 5);
  } finally {
    google.restore();
  }
});

test('I21: an automatic closing cut off midway counts as failed and is not repeated that night', async () => {
  const env = await connectedGoogleEnv();
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer' });
  env.DB.orders.push(closingOrder({ id: 'h1', unit_id: 'store-1' }));
  const now = Date.UTC(2026, 11, 18, 6, 5);
  // O Drive "trava" a execução: o registro da tentativa já foi gravado antes.
  const google = mockGoogleFetch([[() => true, () => { throw new Error('cortado'); }]]);
  try {
    const result = await runAutoClosing(env, now);
    assert.equal(result.unitId, 'store-1');
    assert.equal(env.DB.orders.length, 1);
    const state = await loadClosingState(env);
    assert.equal(state.units['store-1'].autoError, 'cortado');
    assert.deepEqual(await runAutoClosing(env, now + 10 * 60_000), { skipped: 'not-eligible' });
  } finally {
    google.restore();
  }
});

test('I21: without the Drive the automatic closing deletes nothing, records the error and tries other stores', async () => {
  const env = createEnv({ GOOGLE_CLIENT_SECRET: 'client-secret' });
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer' }, { id: 'store-2', name: 'Água Verde', slug: 'agua-verde' });
  env.DB.orders.push(closingOrder({ id: 'h1', unit_id: 'store-1' }), closingOrder({ id: 'a1', unit_id: 'store-2' }));
  const now = Date.UTC(2026, 11, 18, 6, 5);
  const google = mockGoogleFetch([]);
  try {
    assert.deepEqual(await runAutoClosing(env, now), { unitId: 'store-1', saved: false });
    assert.deepEqual(await runAutoClosing(env, now + 10 * 60_000), { unitId: 'store-2', saved: false }, 'a loja que falhou não trava as outras');
    assert.deepEqual(await runAutoClosing(env, now + 20 * 60_000), { skipped: 'not-eligible' });
    assert.equal(env.DB.orders.length, 2, 'nada apagado');
    const status = await handleClosingStatusAdmin(new Request('https://cleia.example/api/admin/orders/closing-status'),
      env, new URL('https://cleia.example/api/admin/orders/closing-status'), origin, 'store-2');
    const body = await status.json();
    assert.deepEqual(body.units.map((unit) => unit.unitId), ['store-2'], 'o Caixa só vê a própria loja');
    assert.equal(body.units[0].autoError, 'O Google Drive não está conectado.');
    assert.equal(body.units[0].autoErrorAt, now + 10 * 60_000);
  } finally {
    google.restore();
  }
  // Na noite seguinte, tenta de novo.
  assert.equal(nextAutoClosingUnit([{ unit_id: 'store-1' }], { units: { 'store-1': { autoErrorAt: now } } }, now + 24 * 60 * 60_000), 'store-1');
});

test('I21: the automatic closing workbook stays light for the 10 ms CPU limit', () => {
  const orders = Array.from({ length: MAX_AUTO_ORDERS }, (_, index) => ({
    id: `o${index}`, number: String(1812000000 + index), status: index % 7 ? 'approved' : 'rejected', unitName: 'Hauer',
    customerName: `Cliente ${index}`, customerPhone: '5541999991234', fulfillment: index % 2 ? 'delivery' : 'pickup',
    deliveryAddress: 'Rua das Flores, 123', deliveryFeeCents: 800, subtotalCents: 5000, discountCents: 0,
    items: [{ quantity: 2, name: 'Bolo de Cenoura · Médio', unitPriceCents: 2500, lineTotalCents: 5000 }],
    createdAt: Date.UTC(2026, 11, 17, 15) + index * 60_000, statusUpdatedAt: Date.UTC(2026, 11, 17, 15) + index * 60_000,
  }));
  buildXlsx(closingWorkbookSheets(orders, { closedAt: Date.now() }), { zip: zipSync, level: 0 }); // aquece
  const start = performance.now();
  const bytes = buildXlsx(closingWorkbookSheets(orders, { closedAt: Date.now() }), { zip: zipSync, level: 0 });
  const elapsed = performance.now() - start;
  assert.ok(bytes.length > 0);
  // Folga para máquinas lentas: no Worker a meta é bem abaixo de 10 ms.
  assert.ok(elapsed < 40, `${elapsed.toFixed(1)} ms`);
});

test('I28: product expiry hides expired items from menu and orders, blocks Cashier from changing it, and deletes on cron', async () => {
  const { deleteExpiredProducts, isExpiryDate, MAX_EXPIRED_PER_RUN, productExpired, validateExpiry } = await import('../cloudflare/product-expiry.mjs');
  assert.equal(isExpiryDate('2026-12-31'), true);
  assert.equal(isExpiryDate('2026-02-30'), false);
  assert.equal(isExpiryDate('31/12/2026'), false);
  const dec18 = Date.UTC(2026, 11, 18, 15, 0); // 12:00 Brasília, 2026-12-18
  assert.equal(productExpired({ expires_on: null }, dec18), false);
  assert.equal(productExpired({ expires_on: '2026-12-18' }, dec18), false, 'último dia ainda vale');
  assert.equal(productExpired({ expires_on: '2026-12-17' }, dec18), true);
  assert.equal(validateExpiry(undefined, dec18), '');
  assert.equal(validateExpiry(null, dec18), '');
  assert.equal(validateExpiry('2026-12-18', dec18), '');
  assert.match(validateExpiry('2026-12-17', dec18), /já passou/);
  assert.match(validateExpiry('2026-02-30', dec18), /inválida/);

  const deletedImages = [];
  const env = createEnv({
    IMAGES: {
      async get() { return null; },
      async put() {},
      async delete(keys) { deletedImages.push(keys); },
    },
  });
  env.DB.units.push({ id: 'store-1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990001' });
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0, requires_cake: 0, counts_as_cake: 1 });
  const activeId = '11111111-1111-4111-8111-111111111111';
  const expiredId = '22222222-2222-4222-8222-222222222222';
  env.DB.products.push(
    { id: activeId, category_id: 'bolos', name: 'Bolo Natalino', description: '', tags: '[]', price_cents: 4500, image_key: 'products/ok.webp', available: 1, made_to_order: 0, track_stock: 0, all_units: 1, position: 0, expires_on: '2099-12-31' },
    { id: expiredId, category_id: 'bolos', name: 'Bolo Passado', description: '', tags: '[]', price_cents: 4500, image_key: 'products/old.webp', available: 1, made_to_order: 0, track_stock: 0, all_units: 1, position: 1, expires_on: '2020-01-01' },
  );

  // Menu esconde o vencido e envia validoAte no vigente.
  const menu = await (await worker.fetch(new Request('https://api.example.workers.dev/api/menu'), env, { waitUntil() {} })).json();
  assert.deepEqual(menu.products.map((item) => ({ id: item.id, validoAte: item.validoAte })), [{ id: activeId, validoAte: '2099-12-31' }]);

  // Pedido público recusa produto vencido.
  const orderResponse = await worker.fetch(new Request('https://api.example.workers.dev/api/orders', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      unitId: 'store-1',
      customerName: 'Maria',
      customerPhone: '41999991234',
      fulfillment: 'pickup',
      items: [{ productId: expiredId, quantity: 1 }],
    }),
  }), env, { waitUntil() {} });
  assert.equal(orderResponse.status, 409);

  // Super Admin consegue gravar, rejeitar data passada e limpar validade.
  const adminToken = await login(env);
  const badExpiry = await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${activeId}`, {
    method: 'PUT',
    headers: { Origin: origin, Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Bolo Natalino', categoria: 'bolos', descricao: '', preco: 45, validoAte: '2020-01-01' }),
  }), env, { waitUntil() {} });
  assert.equal(badExpiry.status, 400);

  const clearExpiry = await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${activeId}`, {
    method: 'PUT',
    headers: { Origin: origin, Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Bolo Natalino', categoria: 'bolos', descricao: '', preco: 45, validoAte: null }),
  }), env, { waitUntil() {} });
  assert.equal(clearExpiry.status, 200);
  assert.equal(env.DB.products.find((item) => item.id === activeId).expires_on, null);

  // Caixa com canEditProducts NÃO consegue definir nem limpar validade (o Worker ignora validoAte).
  env.DB.products.find((item) => item.id === activeId).expires_on = '2099-12-25';
  const { handleCatalogAdmin } = await import('../cloudflare/catalog.mjs');
  const cashierUrl = new URL(`https://api.example.workers.dev/api/admin/products/${activeId}`);
  const cashierPut = await handleCatalogAdmin(new Request(cashierUrl, {
    method: 'PUT',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Bolo Natalino', categoria: 'bolos', descricao: '', preco: 45, validoAte: null }),
  }), env, cashierUrl, origin, { cashierUnitId: 'store-1' });
  assert.equal(cashierPut.status, 200);
  assert.equal(env.DB.products.find((item) => item.id === activeId).expires_on, '2099-12-25', 'Caixa não altera validade');

  // Cron apaga no máximo MAX_EXPIRED_PER_RUN por execução + fotos no R2 numa chamada só.
  deletedImages.length = 0;
  for (let i = 0; i < MAX_EXPIRED_PER_RUN + 1; i += 1) {
    env.DB.products.push({ id: `exp-${i}`, category_id: 'bolos', name: `Vencido ${i}`, image_key: `products/exp-${i}.webp`, expires_on: '2020-01-02' });
  }
  const removed = await deleteExpiredProducts(env, dec18);
  assert.equal(removed, MAX_EXPIRED_PER_RUN);
  assert.equal(deletedImages.length, 1);
  assert.equal(deletedImages[0].length, MAX_EXPIRED_PER_RUN);
  assert.equal(env.DB.products.some((item) => item.id === activeId), true, 'vigente continua');

  // Backup v18 rejeita expires_on inválido.
  const badBackup = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      backup: {
        format: 'la-bolaria-d1-backup', version: 18,
        tables: {
          units: [], categories: [{ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 }],
          products: [{ id: activeId, category_id: 'bolos', name: 'Bolo', description: '', tags: '[]', price_cents: 1000, image_key: null, available: 1, position: 0, expires_on: '2026-02-30' }],
          admin_settings: [], orders: [], product_variants: [],
        },
      },
      images: {},
    }),
  }), env, { waitUntil() {} });
  assert.equal(badBackup.status, 400);
});

test('I29: backup preserves disabled items with stock, allows >2000-char settings, uses IMAGES.list, prunes deleted units, and stock/promotions handle >100 products', async () => {
  let headCalls = 0;
  let listCalls = 0;
  const stagedKey1 = 'products/11111111-1111-4111-8111-111111111111.webp';
  const stagedKey2 = 'products/22222222-2222-4222-8222-222222222222.webp';
  const env = createEnv({
    IMAGES: {
      async head() { headCalls += 1; return { size: 10 }; },
      async list({ cursor } = {}) {
        listCalls += 1;
        if (!cursor) return { objects: [{ key: stagedKey1 }], truncated: true, cursor: 'page-2' };
        return { objects: [{ key: stagedKey2 }], truncated: false };
      },
      async put() {},
      async delete() {},
    },
  });
  env.DB.units.push(
    { id: 'hauer', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990001', position: 0, custom_links: '[]', location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '' },
    { id: 'centro', name: 'Centro', slug: 'centro', whatsapp: '5541999990002', position: 1, custom_links: '[]', location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '' },
  );
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 });
  // 110 produtos (> limite de 100 parâmetros do D1), sendo o primeiro Desativado com estoque guardado.
  const manyIds = [];
  for (let i = 0; i < 110; i += 1) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    manyIds.push(id);
    env.DB.products.push({
      id, category_id: 'bolos', name: `Bolo ${i}`, description: '', tags: '[]', price_cents: 3000,
      image_key: i === 0 ? stagedKey1 : i === 1 ? stagedKey2 : null,
      available: i === 0 ? 0 : 1, made_to_order: 0, track_stock: 1, all_units: 1, position: i,
    });
  }
  env.DB.productStock.push({ unit_id: 'hauer', product_id: manyIds[0], variant_id: '', quantity: 7, counted_at: 1 });
  // admin_settings > 2000 chars (ex.: register_closing acumulado).
  const bigClosing = { units: { hauer: { autoError: 'x'.repeat(2500) }, centro: { manualAt: 123 } } };
  env.DB.settings.push(
    { key: 'register_closing', value: JSON.stringify(bigClosing) },
    { key: 'sales_reset', value: JSON.stringify({ all: null, units: { hauer: 100, centro: 200 } }) },
  );

  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // 1) Estoque com 110 produtos (>100) usa json_each(?) e passa.
  const stockRes = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/stock', {
    method: 'PUT', headers,
    body: JSON.stringify({ unitId: 'hauer', items: manyIds.map((productId) => ({ productId, quantity: 3 })) }),
  }), env);
  assert.equal(stockRes.status, 200);

  // 2) Promoção com 110 produtos (>100) usa json_each(?) e passa.
  const promoRes = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/promotions', {
    method: 'POST', headers,
    body: JSON.stringify({ name: 'Festa', discountType: 'percent', discountValue: 10, productIds: manyIds }),
  }), env);
  assert.equal(promoRes.status, 201);

  // 3) Export e restore v18 preservam "Desativado" (available = 0) + estoque guardado, aceitam setting > 2000 chars e usam IMAGES.list().
  const exported = await (await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/data', { headers }), env)).json();
  assert.equal(exported.backup.version, 18);
  const applyRes = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST', headers,
    body: JSON.stringify({ backup: exported.backup, images: { [stagedKey1]: stagedKey1, [stagedKey2]: stagedKey2 } }),
  }), env);
  assert.equal(applyRes.status, 200);
  assert.equal(headCalls, 0, 'import/apply não chama head() por foto');
  assert.equal(listCalls, 2, 'pagina list() quando truncated = true');
  const bound = (start) => JSON.parse(env.DB.batchStatements.find((statement) => statement.query.startsWith(start)).boundValues[0]);
  const disabledProduct = bound('INSERT INTO products').find((row) => row.id === manyIds[0]);
  assert.equal(disabledProduct.available, 0, 'produto Desativado continua desativado no restore');
  const disabledStock = bound('INSERT INTO product_stock').find((row) => row.product_id === manyIds[0]);
  assert.equal(disabledStock?.quantity, 3, 'estoque do produto Desativado preservado');

  // 4) Apagar loja limpa a entrada dela em register_closing e sales_reset.
  const delRes = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/units/hauer', {
    method: 'DELETE', headers,
  }), env);
  assert.equal(delRes.status, 200);
  const closingAfter = JSON.parse(env.DB.settings.find((row) => row.key === 'register_closing').value);
  const resetAfter = JSON.parse(env.DB.settings.find((row) => row.key === 'sales_reset').value);
  assert.equal('hauer' in closingAfter.units, false);
  assert.equal('centro' in closingAfter.units, true);
  assert.equal('hauer' in resetAfter.units, false);
  assert.equal('centro' in resetAfter.units, true);
});

test('I30: shared R2 image is not deleted when another product uses it, invalid Authorization uses menu cache, and sales unitResets is scoped', async () => {
  const deleted = [];
  const sharedKey = 'products/33333333-3333-4333-8333-333333333333.webp';
  const env = createEnv({
    IMAGES: {
      async delete(key) { deleted.push(key); },
    },
  });
  env.DB.units.push({ id: 'u1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990001' });
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 });
  const p1 = '11111111-1111-4111-8111-111111111111';
  const p2 = '22222222-2222-4222-8222-222222222222';
  env.DB.products.push(
    { id: p1, category_id: 'bolos', name: 'Bolo 1', description: '', tags: '[]', price_cents: 2000, image_key: sharedKey, available: 1, position: 0, all_units: 1 },
    { id: p2, category_id: 'bolos', name: 'Bolo 2', description: '', tags: '[]', price_cents: 2500, image_key: sharedKey, available: 1, position: 1, all_units: 1 },
  );
  env.DB.settings.push({ key: 'sales_reset', value: JSON.stringify({ all: null, units: { u1: 111, u2: 222 } }) });

  const token = await login(env);
  const headers = { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // Apagar p1 enquanto p2 ainda usa sharedKey NÃO apaga do R2.
  const origPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (query) => {
    const stmt = origPrepare(query);
    if (query === 'DELETE FROM products WHERE id = ?') {
      stmt.run = async () => {
        env.DB.products = env.DB.products.filter((item) => item.id !== stmt.boundValues[0]);
        return { meta: { changes: 1 } };
      };
    }
    return stmt;
  };
  assert.equal((await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${p1}`, { method: 'DELETE', headers }), env)).status, 200);
  assert.deepEqual(deleted, [], 'foto ainda usada por p2 permanece no R2');
  // Agora apagando p2, ninguém mais usa sharedKey: pode apagar do R2.
  assert.equal((await worker.fetch(new Request(`https://api.example.workers.dev/api/admin/products/${p2}`, { method: 'DELETE', headers }), env)).status, 200);
  assert.deepEqual(deleted, [sharedKey]);

  // /api/menu com Authorization inválido NÃO fura o cache de borda.
  const originalCaches = globalThis.caches;
  let cacheHits = 0;
  const cachedResponse = new Response(JSON.stringify({ categories: [], products: [], units: [] }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  globalThis.caches = {
    default: {
      async match() { cacheHits += 1; return cachedResponse.clone(); },
      async put() {},
    },
  };
  try {
    const forged = await worker.fetch(new Request('https://api.example.workers.dev/api/menu', {
      headers: { Authorization: 'Bearer token-invalido' },
    }), env, { waitUntil() {} });
    assert.equal(forged.status, 200);
    assert.equal(cacheHits, 1, 'token falso usa o cache de borda');
  } finally {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }

  // Relatório de vendas escopado a u1 não devolve unitResets de u2.
  const salesRes = await (await worker.fetch(new Request('https://api.example.workers.dev/api/admin/reports/sales?from=2026-12-01&to=2026-12-21&unit=u1', { headers }), env)).json();
  assert.deepEqual(salesRes.unitResets, { u1: 111 });
});

test('I31: /p/ rewrite drops stale Content-Length and ETag headers', async () => {
  const env = createEnv({
    ASSETS: {
      async fetch() {
        return new Response('<meta property="og:image" content="/src/logo.png" />', {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': '50', ETag: '"old"' },
        });
      },
    },
  });
  const res = await worker.fetch(new Request('https://api.example.workers.dev/p/ABCDEF1234'), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Length'), null);
  assert.equal(res.headers.get('ETag'), null);
  assert.match(await res.text(), /content="https:\/\/api\.example\.workers\.dev\/src\/logo\.png"/);
});

test('I32: order tracking skips rate-limit DELETE, backup restore deletes orphan R2 images, and migration 0039 indexes attempted_at', async () => {
  const migrationSql = readFileSync(new URL('../cloudflare/migrations/0039_rate_limit_indexes.sql', import.meta.url), 'utf8');
  assert.match(migrationSql, /idx_order_rate_limits_attempted ON order_rate_limits \(attempted_at\)/);
  assert.match(migrationSql, /idx_login_attempts_attempted ON login_attempts \(attempted_at\)/);

  const deletedR2 = [];
  const oldOrphanKey = 'products/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp';
  const keptKey = 'products/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp';
  const stagedKey = 'products/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp';
  const env = createEnv({
    IMAGES: {
      async list() { return { objects: [{ key: stagedKey }], truncated: false }; },
      async delete(keys) { deletedR2.push(keys); },
    },
  });
  env.DB.units.push({ id: 'u1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990001' });
  env.DB.categories.push({ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0 });
  env.DB.products.push(
    { id: '11111111-1111-4111-8111-111111111111', category_id: 'bolos', name: 'Antigo', description: '', tags: '[]', price_cents: 2000, image_key: oldOrphanKey, available: 1, position: 0, all_units: 1 },
    { id: '22222222-2222-4222-8222-222222222222', category_id: 'bolos', name: 'Mantido', description: '', tags: '[]', price_cents: 2500, image_key: keptKey, available: 1, position: 1, all_units: 1 },
  );
  env.DB.orders.push({
    id: 'o1',
    unit_id: 'u1',
    public_code: 'TRACK12345',
    customer_name: 'Ana Silva',
    customer_phone: '5541999990000',
    items: JSON.stringify([{ productId: 'p1', name: 'Bolo', quantity: 1, unitPriceCents: 2000, lineTotalCents: 2000 }]),
    notes: '',
    fulfillment: 'pickup',
    delivery_address: '',
    subtotal_cents: 2000,
    delivery_fee_cents: null,
    status: 'pending',
    payment_status: 'pending',
    created_at: Date.now(),
    status_updated_at: Date.now(),
  });

  // 1) /api/orders/by-code/:code com código válido não executa DELETE FROM order_rate_limits.
  const executedQueries = [];
  const origPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (query) => {
    executedQueries.push(query);
    return origPrepare(query);
  };
  const trackRes = await worker.fetch(new Request('https://api.example.workers.dev/api/orders/by-code/TRACK12345', {
    headers: { 'CF-Connecting-IP': '203.0.113.10' },
  }), env);
  assert.equal(trackRes.status, 200);
  assert.equal(executedQueries.some((q) => q.includes('DELETE FROM order_rate_limits')), false);

  // 2) Restauração de backup apaga do R2 apenas a foto órfã (oldOrphanKey) e preserva keptKey.
  const token = await login(env);
  const applyRes = await worker.fetch(new Request('https://api.example.workers.dev/api/admin/backup/import/apply', {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      backup: {
        format: 'la-bolaria-d1-backup',
        version: 18,
        exportedAt: new Date().toISOString(),
        tables: {
          units: [{ id: 'u1', name: 'Hauer', slug: 'hauer', whatsapp: '5541999990001', position: 0, custom_links: '[]', location_url: '', instagram_url: '', delivery99_url: '', ifood_url: '', yooga_url: '', facebook_url: '' }],
          categories: [{ id: 'bolos', name: 'Bolos', icon: 'cake', color: '#688048', description: '', position: 0, requires_cake: 0, counts_as_cake: 1 }],
          products: [
            { id: '22222222-2222-4222-8222-222222222222', category_id: 'bolos', name: 'Mantido', description: '', tags: '[]', price_cents: 2500, image_key: keptKey, available: 1, position: 0, all_units: 1, track_stock: 0, made_to_order: 0, expires_on: null },
            { id: '33333333-3333-4333-8333-333333333333', category_id: 'bolos', name: 'Novo', description: '', tags: '[]', price_cents: 3000, image_key: 'products/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webp', available: 1, position: 1, all_units: 1, track_stock: 0, made_to_order: 0, expires_on: null },
          ],
          admin_settings: [],
          orders: [],
          product_variants: [],
          product_units: [],
          product_sales: [],
          sales_orders: [],
          product_stock: [],
          coupons: [],
          promotions: [],
        },
      },
      images: { 'products/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webp': stagedKey },
    }),
  }), env);
  assert.equal(applyRes.status, 200);
  assert.deepEqual(deletedR2, [[oldOrphanKey]]);
});
