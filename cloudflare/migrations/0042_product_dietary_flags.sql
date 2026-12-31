-- Selos alimentares e alérgenos do produto (ex.: ["oleaginosas","sem_leite","sem_acucar","sem_gluten"]).
-- Exibidos apenas no modal "Expandir" do cardápio e como ícones ao lado do sabor no cardápio PDF.
ALTER TABLE products ADD COLUMN dietary_flags TEXT NOT NULL DEFAULT '[]';
