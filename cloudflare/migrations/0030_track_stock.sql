-- I13: estoque direto na lista de produtos.
-- track_stock = 1: o item (produto sem tamanhos, ou cada tamanho) tem estoque por loja em
-- product_stock; sem linha naquela loja, vale 0 ("Esgotado"). 0 = "Sem controle" (sem limite).
-- "Somente agendado" continua em made_to_order e ignora o estoque.
ALTER TABLE products ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 0 CHECK (track_stock IN (0, 1));
ALTER TABLE product_variants ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 0 CHECK (track_stock IN (0, 1));

-- Antes, ter linha de estoque já era "controlado": esses itens continuam controlados, com a mesma
-- quantidade. Os outros ficam sem controle (nada muda para o cliente).
UPDATE products SET track_stock = 1
WHERE id IN (SELECT product_id FROM product_stock WHERE variant_id = '');
UPDATE product_variants SET track_stock = 1
WHERE id IN (SELECT variant_id FROM product_stock WHERE variant_id <> '');

-- Não existe mais "Fora do cardápio": o que estava indisponível passa a ser controlado e sem
-- estoque ("Esgotado"). Em 17/12/2026 a produção não tinha nenhum.
DELETE FROM product_stock WHERE variant_id = '' AND product_id IN (SELECT id FROM products WHERE available = 0);
DELETE FROM product_stock WHERE variant_id IN (SELECT id FROM product_variants WHERE available = 0);
UPDATE products SET track_stock = 1, available = 1 WHERE available = 0;
UPDATE product_variants SET track_stock = 1, available = 1 WHERE available = 0;

-- Item somente agendado não tem estoque.
DELETE FROM product_stock WHERE product_id IN (SELECT id FROM products WHERE made_to_order = 1);
DELETE FROM product_stock WHERE variant_id IN (SELECT id FROM product_variants WHERE made_to_order = 1);
