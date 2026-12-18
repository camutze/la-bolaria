import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../cloudflare/worker.mjs';
import { createSession } from '../cloudflare/auth.mjs';
import { collectBackup, handleBackupAdmin } from '../cloudflare/backup.mjs';

const secret = 'segredo-de-teste-local-nao-usado-em-producao';
const url = 'http://localhost';
const orderId = 'c77e24b9-2945-44d1-b04f-c324e052a99f';

test('Caixa tem sessão persistente, mas não pode sair do escopo da loja', async () => {
  const cashier = { unit_id: 'loja-a', session_version: 1, enabled: 1, can_edit_stock: 0, can_close_today: 0 };
  let orderUnit = 'loja-b';
  const env = {
    SESSION_SECRET: secret,
    DB: {
      prepare(sql) {
        return {
          values: [],
          bind(...values) { this.values = values; return this; },
          async first() {
            if (sql.includes('FROM revoked_sessions')) return null;
            if (sql.includes('FROM admin_google_account')) return { google_sub: 'sub', email: 'admin@example.test' };
            if (sql.includes('FROM unit_cashiers')) return cashier;
            if (sql.includes('FROM orders')) return this.values.includes(orderUnit) ? { id: orderId } : null;
            throw new Error(`SQL inesperado: ${sql}`);
          },
        };
      },
    },
  };
  const token = await createSession('sub', secret, { role: 'cashier', unitId: 'loja-a', sessionVersion: 1 });
  const { exp } = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  assert.equal(exp ?? null, null);
  const fetchPanel = (path, method = 'GET') => worker.fetch(new Request(url + path, {
    method, headers: { Authorization: `Bearer ${token}` },
  }), env);

  assert.deepEqual(await (await fetchPanel('/api/admin/session')).json(), {
    username: 'caixa', role: 'cashier', unitId: 'loja-a',
    permissions: { canEditStock: false, canCloseToday: false, canEditProducts: false, canDeleteProducts: false, canEditCategories: false, canViewSales: false }, email: 'admin@example.test',
  });
  for (const [path, method] of [
    ['/api/admin/backup/data', 'GET'],
    ['/api/admin/google', 'GET'],
    ['/api/admin/stock?unit=loja-a', 'GET'],
    ['/api/admin/units/loja-a/closed-today', 'POST'],
    [`/api/admin/orders/${orderId}/access`, 'GET'],
    [`/api/admin/orders/${orderId}/calendar`, 'POST'],
    // Vendas (números e gráficos, I24) é só do Super Admin.
    ['/api/admin/reports/sales?from=2026-12-01&to=2026-12-31', 'GET'],
    ['/api/admin/reports/sales/reset', 'POST'],
  ]) {
    assert.equal((await fetchPanel(path, method)).status, 403, path);
  }
  orderUnit = 'loja-a';
  assert.equal((await fetchPanel(`/api/admin/orders/${orderId}/access`)).status, 200);
  cashier.session_version += 1;
  assert.equal((await fetchPanel('/api/admin/session')).status, 401);
});

test('backup não exporta credenciais e a restauração preserva os caixas das lojas mantidas', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const migrations = new URL('../cloudflare/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) {
      db.exec(readFileSync(new URL(name, migrations), 'utf8'));
    }
    db.exec(`
      INSERT INTO units (id, name, whatsapp, position, slug) VALUES
        ('backup-a', 'Loja A', '', 1, 'backup-a'),
        ('backup-b', 'Loja B', '', 2, 'backup-b'),
        ('backup-c', 'Loja C', '', 3, 'backup-c');
      INSERT INTO admin_totp (id, secret_encrypted, recovery_hashes, last_used_step, session_version, enabled_at)
        VALUES (1, 'test-encrypted-data', '[]', -1, 1, 0);
      INSERT INTO unit_cashiers (unit_id, password_hash, password_salt, enabled, can_edit_stock, can_close_today, session_version, updated_at)
        VALUES ('backup-a', 'test-hash-a', 'test-salt', 1, 1, 0, 2, 0),
               ('backup-c', 'test-hash-c', 'test-salt', 1, 0, 0, 3, 0);
    `);
    const env = {
      DB: {
        prepare(sql) {
          const query = db.prepare(sql);
          return {
            values: [],
            bind(...values) { this.values = values; return this; },
            all() { return { results: query.all(...this.values) }; },
            run() { return query.run(...this.values); },
          };
        },
        batch(statements) {
          db.exec('BEGIN');
          try {
            const results = statements.map((statement) => statement.run());
            db.exec('COMMIT');
            return results;
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        },
      },
    };
    const { backup, backupJson } = await collectBackup(env, { checkImages: false });
    assert.doesNotMatch(backupJson, /admin_totp|unit_cashiers|test-encrypted-data|test-hash/);
    backup.tables.units = backup.tables.units.filter((unit) => unit.id !== 'backup-c');
    backup.tables.units.find((unit) => unit.id === 'backup-a').slug = 'backup-b';
    backup.tables.units.find((unit) => unit.id === 'backup-b').slug = 'backup-a';
    const endpoint = new URL('/api/admin/backup/import/apply', url);
    const response = await handleBackupAdmin(new Request(endpoint, {
      method: 'POST', body: JSON.stringify({ backup }),
    }), env, endpoint, null);
    assert.equal(response.status, 200, await response.text());
    assert.equal(db.prepare('SELECT secret_encrypted FROM admin_totp WHERE id = 1').get().secret_encrypted, 'test-encrypted-data');
    assert.equal(db.prepare("SELECT slug FROM units WHERE id = 'backup-a'").get().slug, 'backup-b');
    const cashiers = db.prepare('SELECT unit_id, password_hash, session_version FROM unit_cashiers').all();
    assert.deepEqual(cashiers.map(Object.values), [['backup-a', 'test-hash-a', 2]]);
  } finally {
    db.close();
  }
});
