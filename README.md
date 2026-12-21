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
  - No celular, o banner encolhe para mostrar os bolos já na primeira tela; ao descer a lista, a busca e o carrinho ficam embaixo perto do polegar.
  - Em dia fechado, avisa no topo e só aceita pedido agendado (se a agenda estiver ligada).
  - A sacola permite retirar na loja ou receber em casa, respeitando o estoque em tempo real e a regra de complementos ("Só com bolo").
  - Aceita cupom de desconto na sacola, com o total recalculado na hora. Um link com `&cupom=CODIGO` já deixa o cupom guardado e ele entra sozinho no pedido.
  - Mostra os descontos automáticos: faixa "Ofertas de hoje", filtro "Promoções", etiqueta na foto e preço riscado.
  - O cliente pode pedir "o quanto antes" ou agendar dia e horário, quando a loja liga a agenda. Produtos sob encomenda exigem agendamento.
  - Ao finalizar, o pedido vai direto para a página `/p/<código>` ("⏳ Esperando aprovação da loja"), que se atualiza sozinha a cada etapa até a entrega/retirada.
- **Painel (`/pages/admin`):** abre com o cartão "La Bolaria · <LOJA> · CURITIBA", usa a conta Google autorizada e depois o Authenticator do Super Admin ou a senha do Caixa da loja (com permissões configuráveis por loja). Mostra uma tela de descanso depois de 5 minutos sem uso (com pendentes e agendados em letra grande) e dá acesso a cinco abas ao Super Admin (o Caixa opera só a sua loja):
  - **Pedidos:**
    - aviso sonoro e visual de pedido novo; aprovar (com confirmação e abertura direta do WhatsApp), rejeitar (com motivo) ou cancelar;
    - histórico filtrável por aprovados, cancelados ou rejeitados;
    - frete fixo, combinado ou grátis;
    - lançamento de pedidos manuais direto pelo cardápio da loja;
    - PDF térmico de 80 mm, com QR code da rota na entrega;
    - pedidos agendados (encomendas) numa lista própria, com sincronização no Google Agenda;
    - fechar caixa por loja (baixa `.xlsx` e salva cópia no Drive) + fechamento automático de madrugada se ninguém fechou.
  - **Cardápio:** produtos, tamanhos, fotos, validade opcional ("Mostrar até"), controle de estoque por loja ("Sem controle", "Somente agendado", "Desativado" e quantidades), cardápio por loja e categorias (com "Só com bolo" e "Conta como bolo").
  - **Cupons:** cria cupons em % ou valor fixo, com pedido mínimo, loja e expiração por data, por número de usos ou pelas duas. O uso fica reservado enquanto o pedido está pendente, conta quando é aprovado e volta se for rejeitado. Cada cupom tem um link que já o aplica no cardápio.
    No seletor **Descontos**, cria descontos automáticos (sem código) para produtos escolhidos ou a loja toda, além de frete grátis, com período e dias da semana.
  - **Vendas:** indicadores (incluindo ticket médio), 6+ gráficos interativos na tela, ranking de mais vendidos, produtos parados por período e loja, exportação em Excel e sincronização com o Google Planilhas.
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
