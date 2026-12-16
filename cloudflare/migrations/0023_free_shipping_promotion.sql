-- Promoção de frete grátis: um tipo novo de desconto automático (discount_type = 'free_shipping').
-- Vale para o pedido inteiro de entrega, na loja e nos dias dela, quando o subtotal dos produtos
-- (já com as promoções, antes do cupom) chega a min_subtotal_cents (0 = qualquer pedido).
-- O SQLite não muda um CHECK: a tabela é refeita com o mesmo conteúdo.
CREATE TABLE promotions_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed', 'free_shipping')),
  discount_value INTEGER NOT NULL,           -- percent: 1 a 100; fixed: centavos por unidade; free_shipping: 0
  product_ids TEXT NOT NULL DEFAULT '[]',
  unit_id TEXT,
  starts_at INTEGER,
  ends_at INTEGER,
  weekdays TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  min_subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal_cents >= 0)
);
INSERT INTO promotions_new (id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays, active, created_at, updated_at)
  SELECT id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays, active, created_at, updated_at FROM promotions;
DROP TABLE promotions;
ALTER TABLE promotions_new RENAME TO promotions;
