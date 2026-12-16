-- Mais vendidos: contagem de vendas por dia, loja, produto e tamanho.
-- Soma na aprovação do pedido e desconta no cancelamento de um aprovado (cloudflare/sales.mjs).
-- sale_date = data agendada ou, sem ela, a data da aprovação em Brasília (AAAA-MM-DD).
-- O nome do produto fica guardado porque o produto pode ser apagado ou renomeado depois.
-- Sem REFERENCES: apagar uma loja apaga a contagem dela no mesmo passo (units.mjs).
CREATE TABLE product_sales (
  sale_date TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  size TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  revenue_cents INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sale_date, unit_id, product_id, size)
);

CREATE INDEX product_sales_unit_date ON product_sales(unit_id, sale_date);
