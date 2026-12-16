-- Origem do pedido: 'site' (o cliente, pelo cardápio) ou 'painel' (lançado pela loja, já aprovado).
ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'site' CHECK (source IN ('site', 'painel'));
