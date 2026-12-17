-- Estoque de pronta entrega por loja, produto e tamanho (cloudflare/stock.mjs).
-- Sem linha = sem controle (como antes). variant_id = '' para produto sem tamanhos.
-- Só pedidos "o quanto antes" baixam o estoque (na aprovação); encomendas agendadas não.
-- Com 0, o item deixa de ser pronta entrega e vira encomenda (o cardápio obriga a data).
-- counted_at: hora da última contagem feita no painel; cancelar um pedido aprovado antes dela
-- não devolve nada (a contagem nova já considerou o que saiu).
CREATE TABLE product_stock (
  unit_id TEXT NOT NULL REFERENCES units(id) ON UPDATE CASCADE ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE ON DELETE CASCADE,
  variant_id TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity >= 0 AND quantity <= 99999),
  counted_at INTEGER NOT NULL,
  PRIMARY KEY (unit_id, product_id, variant_id)
);
