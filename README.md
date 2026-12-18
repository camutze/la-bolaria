# La Bolaria · Linktree, cardápio e pedidos

Site da La Bolaria. Funciona num Worker da Cloudflare, com banco D1 e fotos no R2.

> **No ar desde 15/12/2026** na conta Cloudflare da própria La Bolaria, em <https://la.bolaria.workers.dev>, enquanto não há domínio próprio. O antigo `cleia.camutze.com` foi apagado em 14/12/2026.

## Sobre o projeto

Estou programando este site para a minha irmã, a Cléia, franqueada da La Bolaria em Curitiba. O primeiro endereço do site levava o nome dela (**cleia**.camutze.com). A ideia é que ela e as lojas tenham, num lugar só:
- um Linktree próprio;
- um cardápio on-line que recebe pedidos pelo WhatsApp;
- um painel para aprovar pedidos, cuidar do cardápio e fechar o caixa.

Sou estudante e faço o projeto com o apoio dos meus veteranos, que revisam o código e me orientam nas decisões. Por isso, além de atender a loja, o projeto também é onde eu aprendo na prática.

## O que o site faz

- **Página inicial (`/`):** "Escolha sua loja" no topo com os cartões de cada loja (aberta/fechada hoje, cardápio e Linktree) e, embaixo, "La Bolaria Curitiba", link do site oficial, "Área do franqueado" e Ajuda. Cada loja tem um Linktree próprio em `/<slug>`, com WhatsApp flutuante, localização, Instagram, 99, iFood, avaliação no Google e botões personalizados na ordem escolhida.
- **Cardápio:**
  - É o mesmo para todas as lojas e sai só do cadastro feito no painel.
  - Tem busca, categorias, fotos e tamanhos com preço próprio (o Médio já vem marcado).
  - O botão "Expandir" abre o produto com foto grande e descrição completa.
  - No celular, ao descer a lista, a busca e o carrinho vão para perto do polegar e o cabeçalho some; ao subir, voltam.
  - Em dia fechado, avisa no topo e só aceita pedido agendado (se a agenda estiver ligada).
  - A sacola permite retirar na loja ou receber em casa.
  - Aceita cupom de desconto na sacola, com o total recalculado na hora. Um link com `&cupom=CODIGO` já deixa o cupom guardado e ele entra sozinho no pedido.
  - Mostra os descontos automáticos: faixa "Ofertas de hoje", filtro "Promoções", etiqueta na foto e preço riscado.
  - O cliente pode pedir "o quanto antes" ou agendar dia e horário, quando a loja liga a agenda. Produtos sob encomenda exigem agendamento.
  - O pedido vai para o WhatsApp da loja, com o link "Vendedor, clique para aprovar" e, na última linha, o lembrete "Clique em enviar ——>".
- **Painel (`/pages/admin`):** abre com o cartão "La Bolaria · <LOJA> · CURITIBA", usa a conta Google autorizada e depois o Authenticator do Super Admin ou a senha do Caixa da loja. Mostra uma tela de descanso (gradiente que gira) depois de 10 minutos sem uso e dá acesso a cinco abas ao Super Admin (o Caixa opera só a sua loja):
  - **Pedidos:**
    - aprovar, rejeitar ou cancelar;
    - histórico filtrável por aprovados, cancelados ou rejeitados;
    - frete combinado ou grátis;
    - mensagem de aprovação para o WhatsApp;
    - PDF térmico de 80 mm, com QR code da rota na entrega;
    - pedidos agendados (encomendas) numa lista própria, com botão "Adicionar ao Google Agenda";
    - fechar caixa: baixa uma planilha do Excel (resumo, pedidos, itens e produtos) e depois apaga do banco os pedidos fechados.
  - **Cardápio:** produtos, tamanhos, fotos, controle de estoque por loja ("Sem controle", "Somente agendado", "Desativado" e quantidades), cardápio por loja e categorias.
  - **Cupons:** cria cupons em % ou valor fixo, com pedido mínimo, loja e expiração por data, por número de usos ou pelas duas. O uso fica reservado enquanto o pedido está pendente, conta quando é aprovado e volta se for rejeitado. Cada cupom tem um link que já o aplica no cardápio.
    No seletor **Descontos**, cria descontos automáticos (sem código) para produtos escolhidos ou a loja toda, além de frete grátis, com período e dias da semana.
  - **Vendas:** ranking de mais vendidos, produtos parados por período e loja, exportação em Excel e sincronização com o Google Planilhas (com gráficos).
  - **Lojas e backup:** faixa de aviso, links e agenda de encomendas de cada loja, apagar loja e backup ZIP do banco com as fotos.
    Com a conta Google conectada (opcional), as encomendas aprovadas entram sozinhas no Google Agenda, e o backup vai para o Google Drive nos dias escolhidos, guardando sempre os 2 mais recentes.

Chaves pagas do Google Maps estão fora do escopo. Pagamento online (Pix) está planejado como etapa futura no [TAREFAS.md](./docs/TAREFAS.md).

## Desenvolvimento

```bash
npm install
npm test               # node --test
npx wrangler d1 migrations apply la-bolaria-cardapio --local  # banco de teste, uma vez
npx wrangler dev       # servidor local em http://localhost:8787
npm run deploy:worker  # publica; recusa se houver alteração sem commit
```

O `npm run deploy:worker` publica na conta da La Bolaria (configurada no `wrangler.toml`); é preciso ter entrado nela com `npx wrangler login`.

Antes de mexer no projeto, leia o [AGENTS.md](./AGENTS.md). Ele traz as regras de publicação, as decisões de produto, a arquitetura e o mapa de arquivos.

- O que falta fazer e o plano de cada item: [TAREFAS.md](./docs/TAREFAS.md).
- Instalar num computador novo (ferramentas, projeto e publicação, passo a passo): [howInstall.md](./docs/howInstall.md).
- Publicar em outro domínio ou outra conta da Cloudflare: [IMPLANTACAO.md](./docs/IMPLANTACAO.md).

O site tem também a página do desenvolvedor (`/pages/desenvolvedor`), aberta pela assinatura "desenvolvido por" no rodapé do Linktree e do cardápio.
