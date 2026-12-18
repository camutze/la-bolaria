-- Ticket médio: quantos pedidos foram aprovados e quanto renderam em produtos, por dia e por loja.
-- Soma 1 na aprovação e desconta no cancelamento de um aprovado, no mesmo batch da tabela
-- product_sales (cloudflare/sales.mjs). A receita é a mesma dos mais vendidos (sem frete e sem cupom),
-- guardada aqui para o ticket não misturar dias de antes desta migration (sem pedidos contados).
-- Sem REFERENCES: apagar uma loja apaga a contagem dela no mesmo passo (units.mjs).
CREATE TABLE sales_orders (
  sale_date TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  orders INTEGER NOT NULL DEFAULT 0,
  revenue_cents INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sale_date, unit_id)
);
