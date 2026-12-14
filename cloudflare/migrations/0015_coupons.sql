-- Cupons de desconto. Regras em cloudflare/coupons.mjs.
-- Uso: um pedido pendente reserva o cupom; aprovar soma em used_count; rejeitar libera a reserva;
-- cancelar um pedido aprovado devolve o uso. used_count fica na tabela (e não é contado nos pedidos)
-- porque o "Fechar caixa" apaga os pedidos decididos.
CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                 -- maiúsculas, A-Z 0-9 _ -, de 3 a 24 caracteres
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value INTEGER NOT NULL,           -- percent: 1 a 100; fixed: centavos
  min_subtotal_cents INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER,                          -- NULL = sem limite de usos
  expires_at INTEGER,                        -- epoch ms; NULL = não expira por data
  unit_id TEXT,                              -- NULL = vale em todas as lojas
  active INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,     -- pedidos aprovados com o cupom
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE orders ADD COLUMN coupon_code TEXT;                         -- NULL = sem cupom
ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0; -- desconto travado na criação
CREATE INDEX orders_coupon_status ON orders(coupon_code, status);
