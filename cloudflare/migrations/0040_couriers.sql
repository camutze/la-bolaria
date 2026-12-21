-- Motoboys por loja e vínculo/ordem de entrega nos pedidos (I33).
CREATE TABLE IF NOT EXISTS couriers (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_couriers_unit ON couriers (unit_id, active, name);

ALTER TABLE orders ADD COLUMN courier_id TEXT;
ALTER TABLE orders ADD COLUMN courier_name TEXT;
ALTER TABLE orders ADD COLUMN delivery_order INTEGER;

CREATE INDEX IF NOT EXISTS idx_orders_courier ON orders (courier_id, status, closed_at);
