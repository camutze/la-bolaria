import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleClosingDriveAdmin } from '../cloudflare/drive-closing.mjs';
import { handleOrdersAdmin } from '../cloudflare/orders.mjs';
import { handleStockAdmin } from '../cloudflare/stock.mjs';

const origin = 'https://la.example';
const own = 'hauer';
const other = 'agua-verde';
const ids = {
  ownPending: '10000000-0000-0000-0000-000000000001',
  otherPending: '10000000-0000-0000-0000-000000000002',
  ownApproved: '10000000-0000-0000-0000-000000000003',
  otherApproved: '10000000-0000-0000-0000-000000000004',
  future: '10000000-0000-0000-0000-000000000005',
};

// Executa SQL real: o escopo precisa valer antes dos LIMITs e também em cada escrita.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const migrations = new URL('../cloudflare/migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter((file) => /^00(?:[012]\d|3[01])_.*\.sql$/.test(file)).sort()) {
    db.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  db.exec("INSERT INTO units (id, name, slug) VALUES ('hauer', 'Loja A', 'hauer'), ('agua-verde', 'Loja B', 'agua-verde')");
  const insert = db.prepare(
    `INSERT INTO orders (id, unit_id, customer_name, items, fulfillment, subtotal_cents, status, created_at,
      status_updated_at, scheduled_date, progress, progress_updated_at)
      VALUES (?, ?, 'Cliente', '[]', 'pickup', 1000, ?, ?, ?, ?, ?, ?)`,
  );
  const now = Date.now();
  const old = now - 5 * 60 * 60 * 1000;
  insert.run(ids.ownPending, own, 'pending', now, now, null, null, null);
  insert.run(ids.otherPending, other, 'pending', now, now, null, null, null);
  insert.run(ids.ownApproved, own, 'approved', now, now, null, 'preparing', now);
  insert.run(ids.otherApproved, other, 'approved', old, old, null, 'ready_for_pickup', old);
  insert.run(ids.future, own, 'approved', now, now, '2099-01-01', null, null);
  const prepare = (sql) => ({
    bind: (...bindings) => {
      const statement = db.prepare(sql);
      return {
        all: () => ({ results: statement.all(...bindings) }),
        first: () => statement.get(...bindings),
        run: () => ({ meta: { changes: statement.run(...bindings).changes } }),
      };
    },
  });
  const env = {
    DB: {
      prepare(sql) {
        return { ...prepare(sql).bind(), bind: prepare(sql).bind };
      },
      batch(statements) {
        db.exec('BEGIN');
        try {
          const results = statements.map((statement) => statement.all());
          db.exec('COMMIT');
          return results;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
  const api = (path, { method = 'GET', json, body, asAdmin = false } = {}) => {
    const url = new URL(path, origin);
    const request = new Request(url, { method, body: json ? JSON.stringify(json) : body });
    if (path.startsWith('/api/admin/stock')) return handleStockAdmin(request, env, url, origin, own);
    if (path.startsWith('/api/admin/orders/close/drive')) return handleClosingDriveAdmin(request, env, url, origin, own);
    return handleOrdersAdmin(request, env, url, origin, 'local-test-secret-not-used-in-production', undefined, asAdmin ? '' : own);
  };
  return { api, db };
}

test('Caixa lista só a própria loja e não dá baixa em andamento de outra', async (t) => {
  const { api, db } = fixture(t);
  for (const [view, expected] of [
    ['pending', [ids.ownPending]],
    ['active', [ids.ownApproved]],
    ['scheduled', [ids.future]],
    ['history', [ids.ownApproved, ids.future]],
  ]) {
    const response = await api(`/api/admin/orders?view=${view}`);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).orders.map(({ id }) => id).sort(), expected.sort());
  }
  assert.equal(db.prepare('SELECT progress FROM orders WHERE id = ?').get(ids.otherApproved).progress, 'ready_for_pickup');
});

test('Caixa não opera pedidos de outra loja e só recebe as chaves de PDF dos próprios', async (t) => {
  const { api, db } = fixture(t);
  const denied = [
    ['/api/admin/orders', { unitId: other }],
    [`/api/admin/orders/${ids.otherPending}/approve`, {}],
    [`/api/admin/orders/${ids.otherPending}/reject`, {}],
    [`/api/admin/orders/${ids.otherApproved}/cancel`, {}],
    [`/api/admin/orders/${ids.otherApproved}/progress`, { progress: 'delivered' }],
    [`/api/admin/orders/${ids.otherApproved}/receipt-link`, {}],
  ];
  for (const [route, json] of denied) assert.equal((await api(route, { method: 'POST', json })).status, 403, route);
  const allowed = await api(`/api/admin/orders/${ids.ownApproved}/receipt-link`, { method: 'POST', json: {} });
  assert.equal(allowed.status, 201);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(ids.otherPending).status, 'pending');
});

test('Caixa fecha e limpa só sua loja, preservando pendentes e encomendas futuras', async (t) => {
  const { api, db } = fixture(t);
  const close = await api('/api/admin/orders/close', { method: 'POST', json: {} });
  assert.equal(close.status, 200);
  const { orders, closedAt, pendingCount } = await close.json();
  assert.deepEqual(orders.map(({ id }) => id), [ids.ownApproved]);
  assert.equal(pendingCount, 1);
  assert.equal(db.prepare('SELECT closed_at FROM orders WHERE id = ?').get(ids.otherApproved).closed_at, null);

  const otherClose = closedAt + 1;
  db.prepare('UPDATE orders SET closed_at = ? WHERE id = ?').run(otherClose, ids.otherApproved);
  const drive = await api(`/api/admin/orders/close/drive?closedAt=${otherClose}`, {
    method: 'POST', body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
  });
  assert.equal(drive.status, 403);
  const ownDrive = await api(`/api/admin/orders/close/drive?closedAt=${closedAt}`, {
    method: 'POST', body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
  });
  assert.deepEqual(await ownDrive.json(), { saved: false }); // Sem conexão Google nesta fixture.
  const purge = (timestamp) => api('/api/admin/orders/purge', { method: 'POST', json: { closedAt: timestamp } });
  assert.deepEqual(await (await purge(otherClose)).json(), { deleted: 0 });
  assert.deepEqual(await (await purge(closedAt)).json(), { deleted: 1 });
  assert.deepEqual(db.prepare('SELECT id FROM orders ORDER BY id').all().map(({ id }) => id),
    [ids.ownPending, ids.otherPending, ids.otherApproved, ids.future]);
});

test('um fechamento anterior não apaga pedidos adicionados a outro no mesmo milissegundo', async (t) => {
  const { api, db } = fixture(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const first = await (await api('/api/admin/orders/close', { method: 'POST', json: {} })).json();
  assert.deepEqual(first.orders.map(({ id }) => id), [ids.ownApproved]);
  assert.equal(first.closedAt, now);
  db.prepare("UPDATE orders SET status = 'approved' WHERE id = ?").run(ids.ownPending);

  const second = await (await api('/api/admin/orders/close', { method: 'POST', json: {}, asAdmin: true })).json();
  assert.equal(second.closedAt, now + 1);
  assert.deepEqual(second.orders.map(({ id }) => id).sort(), [ids.ownPending, ids.ownApproved, ids.otherApproved]);
  const purge = await api('/api/admin/orders/purge', { method: 'POST', json: { closedAt: first.closedAt } });
  assert.deepEqual(await purge.json(), { deleted: 0 });
});

test('Caixa com permissão de estoque só consulta e altera contagens da própria loja', async (t) => {
  const { api, db } = fixture(t);
  db.exec(`INSERT INTO categories (id, name) VALUES ('category', 'Bolo');
    INSERT INTO products (id, name, category_id, track_stock) VALUES ('product', 'Bolo de cenoura', 'category', 1);
    INSERT INTO product_stock (unit_id, product_id, quantity, counted_at) VALUES
      ('hauer', 'product', 12, 123), ('agua-verde', 'product', 23, 123);`);
  assert.equal((await api(`/api/admin/stock?unit=${other}`)).status, 403);
  assert.equal((await api('/api/admin/stock', {
    method: 'PUT', json: { unitId: other, items: [{ productId: 'product', quantity: 20 }] },
  })).status, 403);
  const updated = await api('/api/admin/stock', {
    method: 'PUT', json: { unitId: own, items: [{ productId: 'product', quantity: 10 }] },
  });
  assert.equal(updated.status, 200);
  assert.equal((await (await api('/api/admin/stock')).json()).items[0]?.quantity, 10);
  assert.equal(db.prepare('SELECT quantity FROM product_stock WHERE unit_id = ?').get(other).quantity, 23);
});
