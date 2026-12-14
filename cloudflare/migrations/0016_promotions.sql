-- Descontos automáticos (promoções). Regras em cloudflare/promotions.mjs.
-- Diferente do cupom, não precisa de código: vale sozinho para os produtos escolhidos (ou a loja
-- toda) no período e nos dias da semana marcados. O preço com desconto fica travado no item do pedido.
CREATE TABLE promotions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,                        -- aparece para o cliente ("Semana do Cenoura")
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value INTEGER NOT NULL,           -- percent: 1 a 100; fixed: centavos por unidade
  product_ids TEXT NOT NULL DEFAULT '[]',    -- JSON; [] = todos os produtos (a loja toda)
  unit_id TEXT,                              -- NULL = vale em todas as lojas
  starts_at INTEGER,                         -- epoch ms; NULL = desde já
  ends_at INTEGER,                           -- epoch ms; NULL = sem data para acabar
  weekdays TEXT NOT NULL DEFAULT '[]',       -- JSON de 0 (domingo) a 6, em Brasília; [] = todos os dias
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
