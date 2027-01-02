-- I45/I46: Ações do cliente na página /p/ (confirmar recebimento, pedir para acelerar e cancelar encomenda).
ALTER TABLE orders ADD COLUMN hurry_requested_at INTEGER;
ALTER TABLE orders ADD COLUMN hurry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN customer_confirmed_at INTEGER;
ALTER TABLE orders ADD COLUMN cancelled_by TEXT;
