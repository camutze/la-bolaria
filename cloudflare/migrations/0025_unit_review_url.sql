-- Link de avaliação da loja no Google (Perfil da Empresa > "Pedir avaliações", ex.: https://g.page/r/…/review).
-- Vazio = o botão "Avalie a gente no Google" fica oculto no Linktree e na página do pedido.
ALTER TABLE units ADD COLUMN review_url TEXT NOT NULL DEFAULT '';
