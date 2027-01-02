-- F4: Itens componentes de um combo (um produto combo referencia outros produtos/tamanhos e baixa o estoque deles).
CREATE TABLE IF NOT EXISTS product_combo_items (
  combo_product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  item_product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  item_variant_id TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 50),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (combo_product_id, item_product_id, item_variant_id)
);

CREATE INDEX IF NOT EXISTS idx_product_combo_items_item
  ON product_combo_items (item_product_id);
