-- I14 (decisão do usuário, 17/12/2026): "Sem controle" desmarcado em todos os produtos e tamanhos.
-- Todos passam a controlar o estoque; sem linha em product_stock na loja, valem 0 ("Esgotado") até a
-- loja digitar a quantidade. "Somente agendado" (made_to_order) continua ignorando o estoque, e o
-- estoque que já existia continua o mesmo. Só dados: nenhuma coluna muda.
UPDATE products SET track_stock = 1 WHERE track_stock = 0;
UPDATE product_variants SET track_stock = 1 WHERE track_stock = 0;
