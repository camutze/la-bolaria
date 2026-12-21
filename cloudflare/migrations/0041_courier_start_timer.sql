-- Prazo de baixa automática individual (1h após o motoboy clicar em Iniciar entrega no link /m/).
ALTER TABLE orders ADD COLUMN auto_deliver_at INTEGER;
