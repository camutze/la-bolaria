-- Cardápio por loja: cada produto aparece em todas as lojas (all_units = 1, o padrão, que vale
-- também para lojas novas) ou só nas lojas listadas em product_units (all_units = 0).
-- Preço, tamanhos, foto e disponibilidade continuam únicos para todas as lojas.
ALTER TABLE products ADD COLUMN all_units INTEGER NOT NULL DEFAULT 1 CHECK (all_units IN (0, 1));

CREATE TABLE product_units (
  product_id TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (product_id, unit_id)
);

CREATE INDEX product_units_unit ON product_units(unit_id);
