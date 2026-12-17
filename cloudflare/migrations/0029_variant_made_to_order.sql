-- "Só agendado" por tamanho (I10, 17/12/2026): um tamanho pode exigir data mesmo com o produto de
-- pronta entrega (ex.: Médio na hora, Grande só encomendado). A antecedência continua a do produto.
-- No painel e na planilha, a "Venda" de cada produto ou tamanho tem 3 opções:
--   Pronta entrega = available 1, made_to_order 0; Só agendado = available 1, made_to_order 1;
--   Fora do cardápio = available 0.
ALTER TABLE product_variants ADD COLUMN made_to_order INTEGER NOT NULL DEFAULT 0 CHECK (made_to_order IN (0, 1));
