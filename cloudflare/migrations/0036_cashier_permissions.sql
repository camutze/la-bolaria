-- Mais caixinhas de permissão para o Caixa de cada loja (Super Admin marca em Lojas → Acesso do Caixa).
-- can_edit_products: criar e editar produtos (preço, foto, tamanhos, caixas). Produto novo do Caixa nasce
--   só na loja dele; ao editar, o Caixa não muda em quais lojas o produto aparece.
-- can_delete_products: apagar produtos que aparecem só na loja dele.
-- can_edit_categories: criar, editar e apagar categorias (valem para todas as lojas).
-- can_view_sales: ver a aba Vendas, sempre filtrada na loja dele (sem zerar a contagem).
ALTER TABLE unit_cashiers ADD COLUMN can_edit_products INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_products IN (0, 1));
ALTER TABLE unit_cashiers ADD COLUMN can_delete_products INTEGER NOT NULL DEFAULT 0 CHECK (can_delete_products IN (0, 1));
ALTER TABLE unit_cashiers ADD COLUMN can_edit_categories INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_categories IN (0, 1));
ALTER TABLE unit_cashiers ADD COLUMN can_view_sales INTEGER NOT NULL DEFAULT 0 CHECK (can_view_sales IN (0, 1));
