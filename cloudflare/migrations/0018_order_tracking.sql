-- Acompanhamento do pedido pelo cliente (TAREFAS, item 4, fase 2).
-- progress: NULL (aprovado) → 'preparing' → 'out_for_delivery' ou 'ready_for_pickup' → 'delivered'.
-- Só vale com status = 'approved'; sem CHECK, porque o Worker valida (order-tracking.mjs).
ALTER TABLE orders ADD COLUMN progress TEXT;
ALTER TABLE orders ADD COLUMN progress_updated_at INTEGER;
-- 1 quando a baixa (entregue/retirado) foi automática, 4 h depois de sair ou ficar pronto.
ALTER TABLE orders ADD COLUMN progress_auto INTEGER NOT NULL DEFAULT 0;
-- Código curto e aleatório dos links /p/, /a/ e /r/. NULL nos pedidos feitos antes desta migration.
ALTER TABLE orders ADD COLUMN public_code TEXT;
CREATE UNIQUE INDEX orders_public_code ON orders(public_code);
CREATE INDEX orders_progress ON orders(status, progress, progress_updated_at);
