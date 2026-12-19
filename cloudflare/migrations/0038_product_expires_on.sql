-- Validade do produto (ex.: bolo natalino): último dia em que aparece no cardápio (AAAA-MM-DD, Brasília).
-- NULL = sem validade (todos os produtos que já existiam). No dia seguinte some do cardápio e não pode
-- ser pedido; o Cron da madrugada apaga o produto e a foto (cloudflare/product-expiry.mjs).
-- Só o Super Admin define (formulário do produto).
ALTER TABLE products ADD COLUMN expires_on TEXT;
