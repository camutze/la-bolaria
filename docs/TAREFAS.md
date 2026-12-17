# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 16/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0028; a próxima é a 0029).

## Aguardando (sem desenvolvimento)

- [ ] **Terminar a publicação na La Bolaria (plano para 16/12/2026).** O site está no ar em `https://la.bolaria.workers.dev` desde 15/12/2026, na conta Cloudflare da La Bolaria: D1, R2, migrations 0001 a 0018 (conferido em 15/12/2026), `SESSION_SECRET` e `GOOGLE_CLIENT_SECRET` gravados, login pelo ID do cliente `654111692373-…` (projeto "La Bolaria" no Google Cloud da conta `labolariahauer@gmail.com`; o projeto antigo, `467302088209-…`, da conta pessoal do desenvolvedor, não é mais usado). O login no painel funciona. No Google Cloud já estão: APIs do Drive e do Agenda, escopos `drive.file` (não confidencial) e `calendar.events` (confidencial), a política em `/privacidade` e o app publicado, sem enviar para verificação (desnecessário para uma conta só). Na ordem:
  1. ~~Conectar o Google~~ e 2. ~~"Fazer backup agora"~~: **feitos em 16/12/2026.** O Google está conectado com a `labolariahauer@gmail.com` (Drive e Agenda), e o primeiro ZIP (`la-bolaria-backup-2026-12-16-0934.zip`) foi para "La Bolaria · Backups". A causa da falha era a chave secreta (`invalid_client`); ela foi trocada (ver AGENTS, "Conexão Google em produção"). Se um dia der erro de novo, o `?google=<status>` do painel vem de `handleGoogleCallback` (`cloudflare/google.mjs`), e `npx wrangler tail la --format pretty` mostra o motivo (`Google token exchange failed <status> <erro>`).
  3. **Testar a Agenda:** criar uma encomenda de teste, aprovar (o evento aparece na agenda da conta), cancelar (o evento some) e rejeitar outra.
  4. **Importar os dados antigos**, se ainda não foi feito: `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup" → "Importar e substituir dados". Depois, um "Fazer backup agora" para já ter os dados no Drive.
  5. **Conferir o resto do passo 9 do IMPLANTACAO:** página inicial, Linktree de cada loja (`/<slug>`), cardápio, um pedido de teste até o WhatsApp, aprovação com PDF e rejeição.
  6. **Dias seguintes:** ver se o Cron das 3h criou a pasta "fotos" (até 15 fotos por noite) e, numa segunda ou quinta, um `la-bolaria-dados-….json`. Depois disso, apagar este item e atualizar o AGENTS ("Google Drive e Agenda") com a conta usada.
- [ ] Primeiro "Fechar caixa" de verdade: conferir a planilha (.xlsx) no Excel, se o banco ficou só com os pendentes e as encomendas futuras e se a cópia apareceu no Drive em `Fechamento caixa › 2026 › 12 - dezembro` (no ar desde 16/12/2026).
- [ ] Domínio próprio: aguardando a Cléia comprar. Ele entra na publicação acima.
- [ ] Link de avaliação do Google de cada loja (pronto desde 17/12/2026): no painel, cartão da loja → "Avaliação no Google", colar o link de "Pedir avaliações" do Perfil da Empresa (`https://g.page/r/…/review`). Conferir o botão "⭐ Avalie a gente no Google" no Linktree e o cartão "Gostou?" no `/p/` de um pedido entregue.
- [ ] **Depois da auditoria de segurança (17/12/2026, [SEGURANCA.md](./SEGURANCA.md)):** entrar de novo no painel (as sessões antigas caíram) e conferir, com a CSP nova, o botão "Entrar com o Google", o "Sair" (outra aba logada deve cair na próxima ação), "Conectar o Google"/"Fazer backup agora" em "Lojas e backup" e uma foto nova de produto. Se algo for bloqueado, o console do navegador (F12) mostra "Content Security Policy" e a origem a liberar em `cloudflare/security-headers.mjs`.
- [ ] **Estoque de pronta entrega (pronto desde 17/12/2026):** as regras foram decididas por padrão, sem perguntar: estoque por loja e por tamanho, baixa só ao aprovar pedido "o quanto antes" (encomenda com data não mexe), cancelar devolve, com 0 vira encomenda (ou "Esgotado" com a agenda desligada). Confirmar com a loja no uso real; se alguma regra mudar, o lugar é `cloudflare/stock.mjs` e `public/script/cardapio.js` (ver AGENTS, "Estoque de pronta entrega").
- [ ] Conferir no uso real o que os testes e os prints não cobrem:
  - painel com login Google: tela de espera de 20 min (`#standby`) e o filtro "Mostrar" do Histórico;
  - celular de verdade: tocar na busca que fica embaixo e ver o teclado abrir sem cobrir o campo; rolando para cima, nada volta no topo e o ↑ "voltar ao topo" aparece acima do carrinho (desde 17/12/2026); a grade de 2 colunas com produtos reais (nomes longos, etiqueta de promoção, "Escolher" abrindo os tamanhos);
  - pedido real no WhatsApp: a última linha "Clique em enviar ——>" ao lado do botão de enviar;
  - cupons: criar um cupom de verdade, aplicar na sacola, aprovar (o contador sobe), rejeitar outro (a reserva volta) e ver o desconto no PDF e na planilha do fechamento;
  - link do cupom: copiar pelo "🔗 Link", abrir no celular e ver o cupom entrar sozinho ao adicionar um produto;
  - descontos: criar um para um produto e outro para a loja toda; conferir a etiqueta, o preço riscado, a faixa "Ofertas de hoje" e o pedido no WhatsApp.
  - planilha do cardápio: baixar, abrir no Excel e no Google Planilhas, mudar um preço, salvar e importar de volta (no Google Planilhas, baixar como .xlsx ou .csv).
  - Google Agenda: ver os passos 3 e 6 do primeiro item desta lista.

Fotos e descrições são responsabilidade da loja e entram pelo painel. Em 14/12/2026 faltavam 16 fotos, e só 2 dos 116 produtos tinham descrição (o botão "Expandir" mostra a descrição inteira).

## Ordem sugerida e como executar (planejamento de 16/12/2026)

Os itens de **Implementar** abaixo vieram do `ideias.md` (16 e 17/12/2026). Ordem sugerida: I7 (com captura para aprovar), I9 (junto ou logo depois do I7, também com captura), I8 e I6. Todas as perguntas de I6 a I9 foram respondidas em 17/12/2026; falta só a escolha da troca de lados na página (I9), pela captura.

**Ponto de retomada (17/12/2026).** I1 (Linktree legível), I2 (lupa só volta ao tocar) e I3 (link de avaliação do Google, migration 0025) foram feitos em 17/12/2026. Falta, na ordem:
- **I6:** perguntas respondidas em 17/12/2026 (ver o plano).
- **I7, I8 e I9** (ideias de 17/12/2026): ver os planos abaixo. Feitos em 17/12/2026, das mesmas ideias: no celular, rolar para cima não traz mais nada no topo, e o botão "voltar ao topo".
- Feitos também em 17/12/2026: cardápio em 2 colunas no celular (o I4, decidido pelo usuário sem o experimento), ordem dos botões do Linktree (migration 0026) e a correção do "Lançar pedido" que aparecia para o cliente.
- Ideias de 17/12/2026 (iFood e 99, portal de vendas): classificadas abaixo (itens 9 e 11), cada uma com as perguntas a responder. Feitos em 17/12/2026: o estoque (antigo item 10, migration 0028) e a página inicial com as lojas no topo (antigo I5).

| # | Item | Tamanho | Depende de | Observação |
|---|---|---|---|---|
| 1 | Pix (Itaú) | P a G | — | Depende de decisões do usuário e da API liberada no Itaú (conta PJ). |
| 2–3 | WhatsApp automático | M | — | Depende da Meta (coexistência, template) e de conferir o preço. |
| 5 | Motoboys: despacho, itinerário e app | G, em fases | — | Viável e gratuito; faltam as perguntas do item. |
| 9 | iFood e 99 | M a G | — | Depende das plataformas (cadastro de desenvolvedor, homologação). |
| 4, 6–7 | Demais futuros | — | — | Sem pressa; cada um tem perguntas abertas. |
| 8, 11 | Sonho | G | — | Precisam de conversa antes de virar plano. |

**Como executar cada item** (o mesmo ciclo para todos)
1. **Fechar as perguntas** do item com o usuário (cada plano termina com "Defina com o usuário").
2. **Plano final aqui**, com arquivos, funções, testes e a migration (se houver).
3. **Implementar num branch**, com TDD (`npm test` verde a cada passo) e um commit por parte.
4. **Revisar** o diff contra o plano e as "Regras de trabalho" do AGENTS.
5. **Publicar** na ordem do AGENTS (migration que adiciona coluna antes do deploy; backup do D1 antes), conferir em produção e **apagar o item daqui**, atualizando AGENTS, Ajuda e manual.


## Implementar

### I7. Cards do celular com os tamanhos, sem o "Escolher" (P) — ideia do usuário de 17/12/2026
- Hoje: no celular (2 colunas, abaixo de 640 px), produto com tamanhos mostra "a partir de" e o botão "Escolher", que abre a janela do produto (bloco "Cardápio em 2 colunas no celular" do `style.css`; `fromPriceHtml` e `.menu-card__choose` em `cardHtml`, `public/script/cardapio.js`). O usuário não gostou: quer escolher o tamanho e adicionar no próprio card, como no computador.
- Fazer: no card compacto, mostrar o `[data-sizes]` com botões pequenos **só com o nome** do tamanho (sem preço dentro, fonte menor, quebrando linha), o preço do tamanho marcado (`[data-price]`) e "Adicionar"/quantidade na largura do card. Tirar `.menu-card__from`, `.menu-card__choose` e `fromPriceHtml` (e o `menu-card--sizes`, se não sobrar uso). O "Expandir" na foto continua. Conferir os selos de estoque nos tamanhos ("Só encomenda", "Últimas 2") nesse tamanho.
- Antes de publicar: captura do celular (390 px) com nomes de tamanho longos para o usuário aprovar. Atualizar AGENTS ("Grade do cardápio no celular"), os testes da grade e o item de conferência acima.
- **Decidido com o usuário (17/12/2026):** botões pequenos **só com o nome** do tamanho, quebrando linha; o preço do tamanho marcado fica embaixo, com "Adicionar" (nada de lista de seleção).

### I8. Frete grátis por produto (M) — ideia do usuário de 17/12/2026
- Hoje: a promoção de frete grátis (`discount_type = 'free_shipping'`, migration 0023) vale para o pedido inteiro, a partir de `min_subtotal_cents`, sem produtos (`product_ids = '[]'`, exigido pela validação em `cloudflare/promotions.mjs`).
- Fazer: no formulário do frete grátis (painel, `public/script/admin/promotions.js`), permitir escolher produtos com a mesma busca dos descontos. Com produtos escolhidos, a promoção só vale se a sacola tiver **pelo menos um** deles (recomendação; confirmar). Sem migration: `product_ids` já existe. Mudar juntos, iguais: `freeShippingPromotion` (Worker, recebe os ids dos itens) e `freeShippingFor` (cardápio), mais a validação do painel e do backup. No cardápio: cartão "Ofertas de hoje" com "Frete grátis levando <produto>" e a nota da entrega "Adicione <produto> para ganhar frete grátis". Testes no Worker e no cardápio (o teste que compara as duas contas), Ajuda e manual.
- **Decidido com o usuário (17/12/2026):** basta **um** dos produtos escolhidos estar na sacola; o pedido mínimo conta o **pedido inteiro** (subtotal dos produtos com as promoções, antes do cupom, como hoje).

### I9. Janela do produto: botão "Voltar ao cardápio" à direita e carrinho à esquerda (P) — ideia do usuário de 17/12/2026
- Hoje: a janela do produto (`<dialog id="product-detail">`, aberta pelo "Expandir", pela foto ou pelo "Escolher") só fecha pelo X no alto (`#product-detail-close`), pelo "voltar" do celular ou clicando fora; o carrinho flutuante dela (`#product-detail-bag`) fica no canto de baixo, à direita. No celular, para continuar comprando, a pessoa precisa subir o dedo até o X.
- Ideia: um botão embaixo, perto do polegar, que fecha a janela e devolve ao cardápio no mesmo lugar, para a pessoa comprar mais. Estratégia de marketing: o botão de voltar fica **à direita** (o lugar mais fácil de tocar) e o carrinho vai para a **esquerda**, para que o gesto natural seja voltar ao cardápio, não fechar o pedido.
- Fazer (liberdade criativa dada pelo usuário; proposta):
  - botão `#product-detail-back` em pílula, no canto de baixo à direita, no lugar do carrinho: seta para a esquerda e "Ver mais delícias" (alternativas: "Continuar escolhendo", "Voltar ao cardápio"). Ele chama `closeProductDetail()` (que já desfaz o `pushState` e devolve a rolagem). O foco volta ao card do produto;
  - o carrinho `#product-detail-bag` passa para o canto de baixo à esquerda, menor e com a contagem `[data-bag-count]`; esconder quando a sacola está vazia (com o botão de voltar ocupando a vez);
  - depois de "Adicionar" na janela, dar destaque ao botão de voltar (um pulso curto, parado com `prefers-reduced-motion`) e, se o usuário aprovar, fechar sozinho depois de adicionar (decidir);
  - o usuário citou o botão "voltar ao topo" com a seta virada para a direita: o `#to-top` não aparece com a janela aberta (o `showModal` cobre a página), então o "voltar" da janela é um botão próprio, com o mesmo desenho redondo do `#to-top` e a seta trocada. Confirmar se era isso;
  - pensar se o mesmo vale para a página: trocar o `#dock-bag` para a esquerda e o `#to-top` para a direita no celular (o usuário disse "penso em trocar a ordem"; decidir com a captura).
- Antes de publicar: captura do celular (390 px) e do computador com a janela aberta, com a sacola vazia e com itens, para o usuário aprovar. Atualizar AGENTS ("Detalhes do produto"), testes do cardápio (botão existe, fecha a janela, carrinho à esquerda), Ajuda e `manual.txt` se mudar algo que a loja explica ao cliente.
- **Decidido com o usuário (17/12/2026):** texto "Ver mais delícias"; depois de "Adicionar" a janela **fica aberta** e o botão dá um pulso curto (parado com `prefers-reduced-motion`); a troca de lados **na página** do cardápio (`#dock-bag` à esquerda, `#to-top` à direita no celular) será decidida pela captura: fazer as duas versões e mostrar ao usuário. Na janela, a troca vale (voltar à direita, carrinho à esquerda).

### I6. Tela de descanso do painel (P)
- Hoje: `#standby` (`admin.html`, `core.js`, CSS em `style.css`) aparece ao abrir o painel e depois de 20 min (`STANDBY_IDLE_MS`), com "Seja bem-vinda, Cléia Kochem", editável em "Boas-vindas do painel".
- Fazer: `STANDBY_IDLE_MS` para 10 min; o fundo vira um gradiente que gira devagar (ver abaixo); o texto vira "La Bolaria" e, embaixo, "<LOJA> · CURITIBA" no estilo do Linktree, também no cartão de login. Apagar a caixa "Boas-vindas do painel" e o que só ela usa (`setupWelcomeForm`, `PUT /api/admin/settings` dos dois campos, `settings.mjs` se não sobrar uso), deixando o backup aceitar as chaves antigas.
- **Decidido com o usuário (17/12/2026):** a saudação pessoal acaba em tudo. O cartão de login (antes de entrar) e a tela de descanso mostram o mesmo texto: "La Bolaria" e, embaixo, "<LOJA> · CURITIBA" (com várias lojas, só "CURITIBA"), sem "Seja bem-vinda" nem nome de ninguém, e sem edição (sai a caixa "Boas-vindas do painel"; `GET /api/auth/google/config` deixa de mandar `managerGreeting`/`managerName`; o `localStorage` `labolaria-welcome` deixa de ser usado). Tempo: **10 min**. Fundo da tela de descanso: **gradiente que gira devagar e suave** (troca de cor contínua; `conic-gradient` ou `linear-gradient` girando só com `transform`/`@property` de ângulo, parado com `prefers-reduced-motion`), no lugar das manchas paradas. Como o cartão de login aparece antes da sessão, o nome da loja vem da lista pública de lojas (`/api/menu`) ou fica só "CURITIBA" se ela não carregar.
- Atualizar AGENTS (Login e sessão), Ajuda (passo "A tela de boas-vindas" e a nota da saudação) e `manual.txt`; refazer a captura `tela-de-espera` com `npm run ajuda:capture --only=tela-de-espera`.

## Futuros

### 1. Pagamento por Pix (Itaú) (P a G, a definir)

**Ideia do usuário (16/12/2026):** receber por Pix, na conta do Itaú que a irmã dele usa. **Reabre** o "Pagamento online" dos Descartados e do AGENTS ("Fora do escopo"); atualize os dois quando o usuário decidir.

**Dois caminhos**
- **(a) Pix "copia e cola" e QR code, sem API (P, gratuito):** com a chave Pix da loja, o próprio site gera o código do Pix (padrão BR Code do Banco Central, com valor e identificador do pedido) e o QR, na sacola e na página `/p/`. Não depende do Itaú nem de contrato. **Não confirma sozinho:** a loja confere o extrato e marca "Pago" no painel.
- **(b) Pix de cobrança pela API do Itaú (G, pode ter custo):** cobrança com valor e vencimento, e o Itaú avisa o Worker (webhook) quando o Pix cai. Exige conta PJ com o serviço de Pix por API, credenciais e certificado digital do Itaú, e pode ter tarifa por Pix recebido. A conexão com certificado (mTLS) precisa ser conferida no Worker do plano grátis.

**Segurança do caminho (b)** (análise de 16/12/2026)
- As credenciais (client id, secret e certificado do Itaú) ficam só nos secrets do Worker; nunca no repositório, que é público.
- Pedir ao Itaú o **menor escopo**: criar e consultar cobranças (`cob`). Sem "Pix envio" (pagamentos), quem roubasse as credenciais não conseguiria tirar dinheiro da conta; no máximo criar cobranças, ver os Pix recebidos (nome e CPF de quem pagou) e, se o escopo de devolução estiver liberado, devolver um Pix **para quem pagou**. Não liberar a devolução pela API.
- **Confirmar consultando o banco, não confiando no aviso:** o webhook do padrão Pix exige mTLS na chegada, o que o `workers.dev` no plano grátis não oferece. Em vez dele, o Worker consulta a cobrança (`GET /cob/<txid>`) quando o cliente abre o `/p/`, quando o painel lista os pedidos e no Cron. O "Pago" só vem dessa consulta.
- A ida até o Itaú usa o certificado do cliente (mTLS de saída): no Worker, pelo binding `mtls_certificates`. **Confirmar** que funciona no plano grátis e com o certificado do Itaú antes de prometer o caminho (b).
- Guardar do pagamento só o necessário (txid, valor, hora e situação); não guardar CPF de quem pagou. A política de privacidade muda.
- Tarifa por Pix recebido em conta PJ depende do pacote da empresa: perguntar ao gerente do Itaú.

**Defina com o usuário antes de planejar**
- ~~A conta do Itaú é PJ ou PF?~~ **PJ, no Itaú** (respondido em 16/12/2026): o caminho (b) é possível, depois de liberar a API de Pix com o banco.
- Basta a loja conferir o Pix e marcar "Pago" (caminho a), ou a confirmação precisa ser automática (caminho b)?
- O Pix é cobrado na hora do pedido (antes da aprovação) ou depois da aprovação, já com o frete? Com o frete fixo por loja (pronto desde 16/12/2026), o total já é conhecido quando o cliente faz o pedido, então dá para cobrar na hora; mas a loja ainda pode recusar o pedido, e aí o Pix teria de ser devolvido. O mais simples continua sendo **depois da aprovação**.
- Uma chave Pix por loja ou uma só?
- Dados novos: a chave Pix é pública (vai na tela do cliente); nenhum dado bancário do cliente é guardado.

### 2. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)

**Hoje** (gratuito, sem API):
- o pedido do cliente sai pelo `api.whatsapp.com/send` com o link "Vendedor, clique para aprovar";
- a mensagem de aprovação ao cliente é enviada à mão.

**Escopo pedido pelo usuário (16/12/2026):** só a **mensagem automática de confirmação (aprovação) do pedido** ao cliente, e só enquanto ela for **gratuita**. Avisar a loja de pedido novo e mandar a rejeição ficam de fora.

**Por que pode sair de graça:** o cliente manda o pedido pelo WhatsApp para o número da loja, e isso abre a "janela de atendimento" de 24 h. Pela documentação da Meta (conferida em 16/12/2026), **template de utilidade entregue dentro da janela aberta é gratuito**; fora dela, é cobrado. Logo, a confirmação só é enviada pela API **se a aprovação acontecer até 24 h depois da mensagem do cliente** (na prática, quase sempre); fora disso, o painel volta ao envio manual de hoje, sem custo. **Estimativa para 100 pedidos por dia** (uma mensagem cada, 3.000 por mês), com o preço de utilidade no Brasil de R$ 0,035 (tabela de terceiros para 1/10/2026, não conferida na Meta): **R$ 0** com todas dentro da janela; **até R$ 105 por mês** (R$ 3,50 por dia) se todas saíssem fora dela, o que este plano evita voltando ao envio manual. A Meta anunciou mudanças de preço em 1/8/2026 e 1/10/2026 (fontes de terceiros falam em cobrar respostas de atendimento depois de 1.000 por mês, não confirmado na Meta): **confira a página de preços da Meta antes de codar**.

> ⚠️ A Meta pode exigir uma forma de pagamento na conta mesmo para o uso gratuito. Agentes não configuram faturamento: **só comece com o aval do usuário**, e quem cadastra o pagamento, se preciso, é ele.

**Pré-requisitos** (feitos pelo usuário)
- Portfólio empresarial e um app na Meta com o produto WhatsApp.
- O número da loja na API **e** no app WhatsApp Business ao mesmo tempo ("coexistência"), para a janela aberta pela mensagem do cliente valer para a API. Confirmar que o número da loja aceita a coexistência.
- Um template aprovado (`pt_BR`, utilidade): `pedido_aprovado_cliente`, com o número, o total e o link `/p/`.
- Token permanente de um usuário do sistema.
- Para saber se a janela está aberta, o Worker precisa ver as mensagens recebidas: o webhook (passo 7) deixa de ser "fase 2" e vira obrigatório, gravando a hora da última mensagem de cada telefone.

**Ajustes nos passos abaixo para este escopo:** no passo 4, só "aprovar → cliente", e só com a janela aberta; os templates `pedido_novo_loja` e `pedido_rejeitado_cliente` não são criados.

**Passos**
1. **Configuração:** secrets `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET` e `WHATSAPP_VERIFY_TOKEN`; `[vars]` `WHATSAPP_PHONE_NUMBER_ID`. **Sem essas variáveis, tudo segue como hoje.**
2. **Migration:** colunas `orders.whatsapp_opt_in INTEGER NOT NULL DEFAULT 0`, `whatsapp_status TEXT` (`sent`, `delivered`, `read` ou `failed`) e `whatsapp_error TEXT`.
3. **Novo `cloudflare/whatsapp.mjs`:** `sendTemplate(env, to, name, params)` faz um POST em `https://graph.facebook.com/<versão>/<PHONE_NUMBER_ID>/messages`, devolve `{ ok, id, error }` e nunca lança erro.
4. **Disparos sem bloquear:**
   - o `fetch(request, env, ctx)` já recebe `ctx`: repasse-o a `handleCreateOrder` e `handleAdmin` e use `ctx.waitUntil(...)`;
   - pedido novo → loja;
   - aprovar ou rejeitar → cliente, só com `whatsapp_opt_in = 1` e telefone;
   - uma falha grava `whatsapp_error` e não desfaz nada.
5. **Cardápio:** "Quero receber atualizações do pedido pelo WhatsApp", desmarcado, visível só com o telefone preenchido. É o opt-in exigido pela Meta.
6. **Painel:** etiqueta "WhatsApp enviado/lido/falhou" e "Reenviar" (`POST /api/admin/orders/<id>/whatsapp`). O envio manual continua.
7. **Webhook** (fase 2): `GET /api/whatsapp/webhook` confere o `hub.verify_token`; `POST` valida o `X-Hub-Signature-256` (HMAC-SHA256 com `WHATSAPP_APP_SECRET`) e atualiza `whatsapp_status`.
8. **Testes:** `fetch` simulado da Graph API, sem variáveis, falha da API, opt-in, assinatura do webhook e backup.

**Perguntas antes de codar**
- Qual número usar: um por loja ou um central?
- Quais mensagens valem o custo?
- Aprovar por um botão no WhatsApp? Isso mexe na regra de "decisão humana explícita"; só com o aval do usuário.

### 3. Mensagem automática do andamento do pedido (P, depende do item 2)

> Fora do escopo gratuito pedido em 16/12/2026: "Saiu para entrega" costuma sair dentro da janela de 24 h, mas só entra se o usuário quiser e se continuar grátis.

O acompanhamento do pedido (página `/p/<código>`, etapas no painel, baixa automática em 4 h) está pronto desde 15/12/2026; ver AGENTS, "Acompanhamento do pedido". Falta o disparo automático: com o item 2 (WhatsApp Cloud API) pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Hoje o painel abre o `api.whatsapp.com/send` com a mensagem pronta ("📲 Avisar cliente"), e o envio é manual.

### 4. Cupons e descontos: próximos passos (P a M)

Cupons, o link que já aplica o cupom e os descontos automáticos já estão no projeto. Ideias para depois, com o aval do usuário:
- **Um uso por cliente:** limitar pelo WhatsApp do pedido (`orders.customer_phone` + `coupon_code`, só pendentes e aprovados), para cupons como "primeira compra". Exige WhatsApp quando o cupom tiver essa regra.
- **Cupom só para produtos ou categorias:** `coupons.category_ids` (JSON); o desconto incide só sobre esses itens.
- **Relatório:** quanto cada cupom gerou em pedidos e em desconto. Como o fechamento apaga os pedidos, pode somar no próprio `coupons` ou usar a contagem dos Mais vendidos (`product_sales`, pronta desde 16/12/2026).
- **Frete grátis como cupom:** novo `discount_type = 'free_delivery'`; com o frete fixo por loja (pronto), já dá para mostrar na sacola.
- **Leve 3, pague 2 / combos:** um tipo de desconto por quantidade (`min_quantity`), calculado no `getOrderProducts`.
- **Descontos por categoria:** além de produtos e loja toda, escolher categorias inteiras (`category_ids`).

### 5. Motoboys: cadastro, despacho em lote, itinerário e aplicativo (G, em fases)

**Ideia do usuário (16/12/2026):** cadastrar os motoboys; **despachar vários pedidos para um mesmo motoboy**; ele recebe o **itinerário em ordem, do mais perto ao mais longe**; depois, um **aplicativo de celular com login só dele**. (Junta o antigo "Motoboys: cadastro e entregas" e o "Aplicativo do motoboy".)

**Viabilidade (estudo de 16/12/2026): viável e sem custo**, com uma ressalva: o endereço do cliente hoje é **texto livre**, e para ordenar por distância é preciso transformá-lo em coordenadas (latitude e longitude).

| Parte | Viável? | Como, de graça |
|---|---|---|
| Cadastro e despacho em lote | Sim | Tabelas novas no D1 e uma tela no painel. |
| Mandar o itinerário ao motoboy | Sim | Mensagem pronta pelo `api.whatsapp.com/send` (como o "Avisar cliente") com as paradas em ordem e um link do Google Maps com a rota inteira (`/maps/dir/?api=1&origin=…&destination=…&waypoints=a\|b\|c`, gratuito, sem chave; até cerca de 9 paradas por link). |
| Ordem do mais perto ao mais longe | Sim, com coordenadas | Veja abaixo. A ordem é por distância em linha reta (não por ruas): calcular por ruas exige um serviço de rotas, e os do Google são pagos (fora das regras). Em bairro de Curitiba a linha reta acerta quase sempre; a loja pode arrastar para corrigir. |
| Aplicativo com login só dele | Sim | Página instalável no celular (PWA), sem loja de aplicativos: a Play Store cobra US$ 25 uma vez, e a App Store, US$ 99 por ano; a PWA não cobra nada e funciona nos dois. |

**De onde vêm as coordenadas** (a decisão mais importante)
- **(a) O cliente compartilha a localização no cardápio** (botão "📍 Usar minha localização", na entrega, opcional): o mais preciso e gratuito (`navigator.geolocation`). Muda a política de privacidade (guarda latitude e longitude do pedido).
- **(b) O Worker converte o endereço** com o Nominatim (OpenStreetMap), gratuito, mas com regras de uso (no máximo 1 consulta por segundo, identificação do site, guardar o resultado). Endereço escrito errado dá ponto errado ou nenhum, e o servidor pode recusar consultas vindas da Cloudflare: **testar antes de prometer**.
- **(c) A loja corrige na mão:** arrastando a ordem na lista do despacho.
- **Recomendação:** (a) quando o cliente aceitar, (b) quando não, e (c) sempre disponível. Sem coordenadas, o pedido vai para o fim da lista com o aviso "sem localização".

**Ordem do itinerário:** começa na loja (`units.delivery_origin_address`, que já existe; a loja precisa das coordenadas dela uma vez) e vai sempre para a parada **mais próxima da anterior** (vizinho mais próximo, fórmula de Haversine). Isso dá uma rota melhor do que ordenar só pela distância até a loja e cabe com folga nos 10 ms de CPU do plano grátis.

**Fases**
1. **Cadastro e despacho (M).**
   - Migration: `couriers` (`id`, `name`, `whatsapp`, `active`, `unit_id` obrigatório, `position`), `dispatches` (`id`, `courier_id`, `unit_id`, `created_at`, `status`) e, em `orders`, `dispatch_id` e `route_position`.
   - Painel, aba **"🛵 Entregas"**: cadastro de motoboys; lista das entregas aprovadas ainda não despachadas; marcar várias, escolher o motoboy e "Despachar". O despacho passa esses pedidos para "Saiu para entrega" (a etapa que já existe, com o `/p/` do cliente atualizando sozinho) e abre a mensagem pronta para o motoboy.
   - Nome do motoboy no cartão do pedido, no PDF e na planilha do fechamento. Backup com tudo.
2. **Itinerário em ordem (M).** Coordenadas (a, b e c acima), a ordem automática e o link de rota completo, quebrado em mais de um link acima de 9 paradas.
3. **Aplicativo do motoboy (G).**
   - `/pages/motoboy`, instalável (manifest e ícone), com login **só do motoboy**: o painel gera um código de 6 dígitos para cada um; ele entra com o WhatsApp e o código. Token com escopo `courier` (modelo: `cloudflare/auth.mjs`), que recebe 401 em `/api/admin/*`; limite de tentativas como o `order_rate_limits`; o código pode ser trocado ou bloqueado pelo painel.
   - Ele vê **só os despachos dele, de hoje**: paradas em ordem, cliente, telefone, endereço, valor a cobrar, "Rota" de cada parada e a rota completa, e marca "Entregue" (grava a etapa `delivered`, que o `/p/` do cliente já mostra).
   - Depois, se quiser: o ponto (entrada e saída) do antigo "Aplicativo do motoboy".

**Privacidade:** o motoboy vê nome, telefone e endereço só dos pedidos despachados para ele, e só no dia. A política de privacidade passa a citar o motoboy e, com a opção (a), a localização do pedido.

**Defina com o usuário**
- ~~O motoboy é de uma loja ou atende todas?~~ **Vinculado a uma loja** (respondido em 16/12/2026): `couriers.unit_id` obrigatório, e o despacho só junta pedidos da loja dele.
- Há taxa por entrega para pagar o motoboy (e ela entra no fechamento)?
- Pode pedir a localização ao cliente no cardápio (opção a)?
- O ponto (entrada e saída) ainda interessa? Como controle interno ou como registro oficial (com regras trabalhistas)?

### 6. Fluxo de trabalho com agentes (P, processo; ideia técnica do usuário)

**Ideia (16/12/2026, sugestões de um veterano):** usar o modelo caro só onde ele faz diferença e o barato no resto: grafo das ideias ("trail"), `AGENTS.md` que leve o agente a usar o modelo barato, tickets (issues), separar planejamento e execução, subir um protótipo na fase de planejamento, mandar a execução para o Sonnet, um agente de pesquisa e subagentes específicos. O usuário pediu uma análise de como decidir isso.

**Análise e recomendação**
- **O que já existe:** o projeto já separa planejamento e execução: o plano de cada item fica neste arquivo, com arquivos, funções e testes, e o AGENTS é a referência técnica. Isso faz o papel dos tickets; issues no GitHub duplicariam o TAREFAS (e o repositório é público, então nada de dados da loja nelas).
- **Subagentes do Claude Code:** ficam em `.claude/agents/<nome>.md`, cada um com o próprio modelo (`model: sonnet`, `haiku` ou `opus`) e as ferramentas permitidas. Proposta de três:
  - `executor` (Sonnet): implementa **um** item do TAREFAS que já tenha plano, com TDD, seguindo as "Regras de trabalho" do AGENTS; não publica nem aplica migration.
  - `pesquisador` (Haiku): só leitura; acha código, testes e trechos da documentação e devolve o resumo.
  - `revisor` (Opus): revisa o diff do item contra o plano e as regras do AGENTS antes do deploy.
  - A sessão principal (Opus) conversa com o usuário, escreve o plano aqui e publica.
- **Como decidir sem achismo:** fazer os próximos dois itens (por exemplo, o 1 e o 3) com o `executor` em Sonnet e comparar com um item feito só no Opus: custo, tempo, quantas correções o `revisor` pediu e se os testes pegaram tudo. Se o Sonnet precisar de muita correção, o plano é que está curto, não o modelo.
- **Protótipo no planejamento:** vale para telas (por exemplo, um formulário novo do painel): uma página estática, fora do `public/` ou numa rota de teste, antes do plano final.

**Defina com o usuário**
- O que é o "trail para criar grafo"? (Uma ferramenta específica? Um mapa das ideias e das dependências entre os itens daqui?)
- Os subagentes entram no repositório (`.claude/agents/`, públicos) ou ficam só no computador do desenvolvedor (`~/.claude/agents/`)?

### 7. Navegador de depuração para o agente (P)

**Ideia:** um jeito fixo e seguro de o agente (Claude Code) acompanhar e clicar no painel logado, como foi feito em 16/12/2026 para conectar o Google.

**Estado hoje (16/12/2026):** existe uma cópia do perfil do Chromium do usuário em `~/snap/chromium/common/la-bolaria-depuracao`, aberta com `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1`. A cópia **tem todas as sessões e senhas do perfil original** e fica no disco até ser apagada (`rm -rf ~/snap/chromium/common/la-bolaria-depuracao`). O Chromium recusa a porta de depuração no perfil principal, por isso a cópia.

**Defina antes de planejar**
- Usar um perfil só da La Bolaria (logado uma vez com `labolariahauer@gmail.com`, com autorização da dona), em vez da cópia do perfil pessoal?
- Um script (por exemplo, `npm run navegador:depuracao`) que abra esse perfil com a porta só local e o feche ao terminar?
- O que o agente pode fazer sozinho nesse navegador: as ações destrutivas no Google Cloud (desativar e excluir chaves) continuam pedindo aprovação.

### 9. Integração com o iFood e a 99 (M a G, depende das plataformas)

**Ideia do usuário (17/12/2026):** "ter opção de integrar com o iFood e o 99".

Hoje cada loja já tem os botões iFood e 99 no Linktree (só links). Integrar de verdade pode ser:
- **(a) Receber no painel os pedidos do iFood/99**, junto com os do site (aprovar, etapas, fechamento de caixa, mais vendidos). Exige a API de parceiros de cada plataforma (no iFood, o portal de desenvolvedores, com cadastro e homologação do aplicativo; na 99, conferir se existe API aberta para lojas). Conferir custo, prazos e se o Worker do plano grátis aguenta o modo de receber (webhook ou consulta periódica).
- **(b) Mandar o cardápio e os preços do painel para o iFood/99**, para não cadastrar duas vezes. Também pela API de parceiros.
- **(c) Só contar no fechamento** os pedidos das plataformas, lançados à mão (já dá com "Lançar pedido", talvez com uma origem "iFood"/"99" em `orders.source`). Sem API, gratuito, P.

**Defina com o usuário antes de planejar**
- O que mais incomoda hoje: digitar o pedido do iFood em outro lugar, manter dois cardápios ou não ver tudo no mesmo caixa?
- A loja aceita esperar a homologação do iFood (semanas) ou começamos pela (c)?
- O estoque de pronta entrega (pronto desde 17/12/2026) só conta pedidos do site e do painel: pedidos das plataformas precisariam baixar o estoque também.

## Sonho

### 8. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 2) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

### 11. Portal de vendas (ideia do usuário, 17/12/2026, a definir)

**Ideia:** "futuramente ter um portal de vendas".

**Defina com o usuário antes de planejar**
- Para quem vende: o cliente final (uma loja virtual com conta, histórico e pagamento, ou seja, o cardápio atual mais o Pix do item 1 e o cadastro do item 8), revendas e empresas (atacado, encomendas grandes, preço diferente) ou novos franqueados?
- O que falta no cardápio atual que o portal resolveria?
- Pagamento online é parte dele? (Ver o item 1 e os Descartados.)

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- QR Codes dinâmicos com aba no painel (planejado e descartado pelo usuário em 16/12/2026).
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps. (O Pix foi reaberto pelo usuário em 16/12/2026: ver o item 1.)
