-- Frete fixo por loja (TAREFAS, item 1). NULL = "a combinar" (a loja informa o frete ao aprovar);
-- 0 = frete grátis. O pedido de entrega grava este valor ao ser criado.
ALTER TABLE units ADD COLUMN delivery_fee_cents INTEGER
  CHECK (delivery_fee_cents IS NULL OR (delivery_fee_cents >= 0 AND delivery_fee_cents <= 50000));
