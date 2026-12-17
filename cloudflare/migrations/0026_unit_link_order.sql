-- Ordem dos botões do Linktree de cada loja: lista JSON de chaves ("menu", "location", "99", "ifood",
-- "yooga", "instagram", "facebook", "review" e "custom-<posição>" para os botões personalizados).
-- '[]' = ordem padrão. O que não estiver na lista vai para o fim, na ordem padrão (links.js, orderLinks).
ALTER TABLE units ADD COLUMN link_order TEXT NOT NULL DEFAULT '[]';
