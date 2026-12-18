-- Quais categorias valem como "bolo" para os complementos de 0035 (coberturas): por padrão todas as
-- categorias sem "Só com bolo" contam. A loja desmarca "Conta como bolo" em pudim, broa etc. para que
-- uma cobertura não possa ir só com eles (cloudflare/orders.mjs e cardapio.js: bagHasCake).
ALTER TABLE categories ADD COLUMN counts_as_cake INTEGER NOT NULL DEFAULT 1;
