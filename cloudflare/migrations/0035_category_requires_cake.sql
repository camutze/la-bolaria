-- Categoria de complemento (ex.: "Coberturas no Bolo"): os produtos dela só podem ser pedidos junto
-- com um bolo, isto é, com algum produto de uma categoria sem esta marca no mesmo pedido.
-- O cardápio bloqueia ao adicionar e o Worker confere de novo no pedido (cloudflare/orders.mjs).
ALTER TABLE categories ADD COLUMN requires_cake INTEGER NOT NULL DEFAULT 0;
