# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 15/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0019).

## Aguardando (sem desenvolvimento)

- [ ] **Terminar a publicação na La Bolaria (plano para 16/12/2026).** O site está no ar em `https://la.bolaria.workers.dev` desde 15/12/2026, na conta Cloudflare da La Bolaria: D1, R2, migrations 0001 a 0017, `SESSION_SECRET` e `GOOGLE_CLIENT_SECRET` gravados, login pelo ID do cliente `654111692373-…` (projeto "La Bolaria" no Google Cloud da conta `labolariahauer@gmail.com`; o projeto antigo, `467302088209-…`, da conta pessoal do desenvolvedor, não é mais usado). O login no painel funciona. No Google Cloud já estão: APIs do Drive e do Agenda, escopos `drive.file` (não confidencial) e `calendar.events` (confidencial), a política em `/privacidade` e o app publicado, sem enviar para verificação (desnecessário para uma conta só). Na ordem:
  1. **Corrigir o `redirect_uri_mismatch` ao "Conectar Google".** Em 15/12/2026 o Google recusou com "Erro 400: redirect_uri_mismatch". O site mandou o certo (`redirect_uri=https://la.bolaria.workers.dev/api/google/callback`, `client_id=654111692373-db36…`), então o endereço não está salvo nesse cliente. Em https://console.cloud.google.com/auth/clients, abrir o cliente cujo ID começa com `654111692373-db36` e conferir em **URIs de redirecionamento autorizados** (não em "Origens JavaScript") `https://la.bolaria.workers.dev/api/google/callback`, sem espaço nem `/` no fim, e clicar em **Salvar**. Esperar de 5 a 10 minutos e tentar numa janela anônima. Se persistir, pedir print da página do cliente (sem a chave secreta). Antes dessa tentativa, houve uma que voltou ao painel com "O Google não completou a conexão" (falha na troca do código): se ela voltar depois do redirecionamento corrigido, ligar `npx wrangler tail la` e ler o `Google token exchange failed` (chave secreta errada dá `invalid_client`; nesse caso, gravar de novo com `npx wrangler secret put GOOGLE_CLIENT_SECRET` no terminal do VS Code, nunca pelo chat).
  2. **Testar o "Fazer backup agora"**, que ainda não rodou com o Google de verdade: o navegador envia o ZIP direto à sessão do Drive aberta pelo Worker, com o cabeçalho `Origin`. Se aparecer "A conexão caiu durante o envio", é CORS: ver o console do navegador e o `start` em `cloudflare/drive-backup.mjs`. Conferir o ZIP em "La Bolaria · Backups".
  3. **Testar a Agenda:** criar uma encomenda de teste, aprovar (o evento aparece na agenda da conta), cancelar (o evento some) e rejeitar outra.
  4. **Importar os dados antigos**, se ainda não foi feito: `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup" → "Importar e substituir dados". Depois, um "Fazer backup agora" para já ter os dados no Drive.
  5. **Conferir o resto do passo 9 do IMPLANTACAO:** página inicial, Linktree de cada loja (`/<slug>`), cardápio, um pedido de teste até o WhatsApp, aprovação com PDF e rejeição.
  6. **Dias seguintes:** ver se o Cron das 3h criou a pasta "fotos" (até 15 fotos por noite) e, numa segunda ou quinta, um `la-bolaria-dados-….json`. Depois disso, apagar este item e atualizar o AGENTS ("Google Drive e Agenda") com a conta usada.
- [ ] Primeiro "Fechar caixa" com a limpeza: conferir a planilha (.xlsx) no Excel e se o banco ficou só com os pendentes (ela inclui os 8 pedidos fechados antes da mudança).
- [ ] Domínio próprio: aguardando a Cléia comprar. Ele entra na publicação acima.
- [ ] Conferir no uso real o que os testes e os prints não cobrem:
  - painel com login Google: tela de espera de 20 min (`#standby`) e o filtro "Mostrar" do Histórico;
  - celular de verdade: tocar na busca que fica embaixo e ver o teclado abrir sem cobrir o campo;
  - pedido real no WhatsApp: a última linha "Clique em enviar ——>" ao lado do botão de enviar;
  - cupons: criar um cupom de verdade, aplicar na sacola, aprovar (o contador sobe), rejeitar outro (a reserva volta) e ver o desconto no PDF e na planilha do fechamento;
  - link do cupom: copiar pelo "🔗 Link", abrir no celular e ver o cupom entrar sozinho ao adicionar um produto;
  - descontos: criar um para um produto e outro para a loja toda; conferir a etiqueta, o preço riscado, a faixa "Ofertas de hoje" e o pedido no WhatsApp.
  - planilha do cardápio: baixar, abrir no Excel e no Google Planilhas, mudar um preço, salvar e importar de volta (no Google Planilhas, baixar como .xlsx ou .csv).
  - Google Drive e Agenda: ver o plano no primeiro item desta lista.

Fotos e descrições são responsabilidade da loja e entram pelo painel. Em 14/12/2026 faltavam 16 fotos, e só 2 dos 116 produtos tinham descrição (o botão "Expandir" mostra a descrição inteira).

## Implementar

### 8. Manual ilustrado (M a G)

**Pedido (15/12/2026):** o manual do sistema com imagens, no mesmo estilo da página de Ajuda. **Decidido pelo usuário:** só uma página no site, **sem PDF**; capturas de **celular e computador**; escrito para a **equipe das lojas** (Cléia e funcionárias), com linguagem simples e foco no dia a dia. O texto de partida é o [manual.txt](./manual.txt).

**Desenho**
- **Endereço:** `/manual` (slug reservado em `RESERVED_UNIT_SLUGS`, rota no `worker.mjs` como `/ajuda`), página pública como a Ajuda. Arquivos: `public/pages/manual.html`, `public/script/manual.js` (só o sumário e o capítulo atual) e as imagens em `public/manual/` (WebP). Links: botão "📖 Manual ilustrado" no topo da Ajuda e nas respostas que têm capítulo correspondente ("Ver com imagens"); o "❓ Ajuda" do painel continua levando à Ajuda.
- **Estilo:** o mesmo da Ajuda (variáveis `--sage`, `--olive-dark`, `--cream`, `--gold`; Playfair Display e Plus Jakarta Sans; cartões arredondados; CSS próprio, sem Tailwind). Capa curta com o logo, sumário com os capítulos em cartões (ícone + nome + "5 min"), e cada capítulo com passos numerados.
- **Passo ilustrado:** texto do passo ao lado da captura (no celular, embaixo). Sobre a captura, marcadores dourados numerados (①②③) posicionados em % por HTML/CSS, **não desenhados na imagem**: trocar a captura não obriga a refazer as marcações, e o texto continua pesquisável e lido pelo leitor de tela. Caixas "💡 Dica" e "⚠️ Atenção" no estilo do `.note`.
- **Celular e computador:** pedidos, andamento, aprovação pelo link e a visão do cliente (cardápio, sacola, página `/p/`) em moldura de celular; cardápio, planilha, cupons, promoções, lojas, agenda e backup em moldura de navegador. Molduras feitas em CSS.
- **Mensagens do WhatsApp:** não dá para capturar o app; viram um balão de conversa em HTML com o texto real gerado pelo sistema (sem a marca do WhatsApp).
- **Leveza:** imagens WebP, `loading="lazy"`, `width`/`height` fixos (a página não pula), uma versão de 2x para telas nítidas. Meta: menos de 3 MB no total.

**Capturas reproduzíveis** (para refazer quando o painel mudar, com um comando)
1. **Ambiente local, nunca a produção:** `wrangler dev` com D1 e R2 locais (`.wrangler/`, já no `.gitignore`) e um `.dev.vars` local (já ignorado) com um `SESSION_SECRET` só de teste.
2. **Dados fictícios:** `scripts/manual/seed.mjs` aplica as migrations no banco local, importa o `docs/cardapio-com-fotos.zip` pelas mesmas rotas do painel (`backup/import/image` e `apply`) e cria uma loja "La Bolaria Exemplo", cupons, uma promoção e pedidos em todos os estados (pendente, em preparo, saiu para entrega, encomenda, cancelado) com clientes inventados ("Ana Exemplo", WhatsApp `(41) 90000-0000`). **Nenhum dado real**: o repositório é público.
3. **Sessão sem Google:** o script gera o token de sessão com o mesmo formato do `cloudflare/auth.mjs`, assinado com o `SESSION_SECRET` local, e o grava no `localStorage` antes de abrir o painel.
4. **Captura:** `scripts/manual/capture.mjs` abre o Chromium pelo DevTools Protocol (WebSocket nativo do Node 24, sem dependências novas), com uma lista de cenas: endereço, tamanho da tela (390×844 ou 1280×800), ações (clicar, digitar, abrir um `<details>`, rolar) e o recorte (um seletor ou a tela). Grava PNG e converte para WebP (Pillow, já instalado). Data e hora fixas na captura, para os números dos pedidos não mudarem a cada rodada.
5. `npm run manual:capture` roda tudo; as imagens geradas são commitadas.

**Capítulos** (os do manual.txt, agrupados para a equipe)
1. Primeiros passos: entrar no painel, as abas, a tela de espera, onde fica a Ajuda.
2. O pedido chegou: a mensagem do cliente, o link de aprovação, aprovar (retirada e entrega, frete), rejeitar, a mensagem de aprovação, o PDF.
3. Em andamento: as etapas, "Avisar cliente", "Entregue"/"Retirado", a baixa automática e o que o cliente vê na página `/p/`.
4. Encomendas: a lista Agendados, o Google Agenda.
5. Fechar o caixa: o botão, a planilha (as 4 abas) e o que fica de fora.
6. Cardápio: produto novo, tamanhos, foto, indisponível, categorias.
7. Preços pela planilha.
8. Cupons e promoções.
9. A loja: links, botões, dias de funcionamento, datas bloqueadas e agenda.
10. Backup e Google Drive (curto).
11. O que o cliente vê: Linktree, cardápio, sacola, "Hoje não abrimos".

**Ordem de execução** (um commit por etapa; o deploy no fim de cada uma é liberado nesta fase)
1. **Ambiente de captura:** `seed.mjs`, `capture.mjs`, `npm run manual:capture`; conferir que nada sai do computador e que só há dados fictícios.
2. **Piloto:** página `/manual` com capa, sumário e os capítulos 2 e 3 completos, para o usuário aprovar o visual antes do resto.
3. **Demais capítulos.**
4. **Ligações:** botão na Ajuda, "Ver com imagens" nas respostas; AGENTS (arquivos, a regra "mudou o painel? rode `npm run manual:capture` e revise o texto"); apagar este item.

**Testes:** toda imagem citada existe e tem `width`/`height` e `alt`; os links do sumário apontam para ids existentes; os marcadores têm posição entre 0% e 100%; `/manual` serve a página e `manual` é slug reservado; nenhuma imagem passa de 400 KB.

**Cuidados**
- Não use capturas da produção nem dados de clientes reais.
- O texto segue o painel: ao mudar um botão, atualize a Ajuda, o manual.txt e o manual ilustrado (refaça as capturas).

### 1. Rotatividade dos itens (M)

**Objetivo:** ver quanto sai de cada produto e tamanho, por período e por loja, com ranking e itens parados.

**Problema:** o "Fechar caixa" **apaga** os pedidos (`POST /api/admin/orders/purge`, em `cloudflare/orders.mjs`). Sem uma tabela própria, não sobra dado para calcular. Quanto antes ela existir, mais histórico fica. O que já foi fechado só existe nas planilhas do fechamento.

**Passos**
1. **Migration:**
   ```sql
   CREATE TABLE product_sales (
     sale_date TEXT NOT NULL, unit_id TEXT NOT NULL, product_id TEXT NOT NULL,
     product_name TEXT NOT NULL, size TEXT NOT NULL DEFAULT '',
     quantity INTEGER NOT NULL, revenue_cents INTEGER NOT NULL,
     PRIMARY KEY (sale_date, unit_id, product_id, size)
   );
   ```
   `sale_date` = `scheduled_date` ou, sem ele, a data de `created_at` em Brasília (`brasiliaToday`). O nome fica guardado porque o produto pode ser apagado depois.
2. **Gravação no fechamento:** em `POST /api/admin/orders/close`, depois do `UPDATE … closed_at`, some os itens (`orders.items`, JSON) dos pedidos **aprovados** desse `closed_at`. Grave com `INSERT … ON CONFLICT DO UPDATE SET quantity = quantity + excluded.quantity, revenue_cents = revenue_cents + excluded.revenue_cents`, num `env.DB.batch`.
   - Para nunca contar em dobro (um purge que falha devolve os pedidos ao próximo fechamento), crie `orders.sales_counted INTEGER NOT NULL DEFAULT 0`: some só os pedidos com 0 e marque 1 no mesmo `batch`.
3. **API:** `GET /api/admin/reports/sales?from=AAAA-MM-DD&to=AAAA-MM-DD&unit=<id>` devolve, por produto e tamanho, a quantidade, a receita e a média por dia, mais a lista de produtos disponíveis sem venda no período.
4. **Painel:** uma seção "Rotatividade" na aba Pedidos (ou uma aba nova, "Relatórios"), com período (7, 30 ou 90 dias, ou personalizado), loja, a tabela ordenável e "Baixar planilha" (.xlsx), que reaproveita o `buildXlsx` de `public/script/admin/sheets.js`.
5. **Backup v7:** inclua `product_sales` (hoje o backup está na v6).
6. **Testes:**
   - o fechamento soma corretamente, só os aprovados, com tamanhos separados, sem contar em dobro com `sales_counted`;
   - encomenda futura não entra;
   - o relatório filtra por período e por loja;
   - o mock reconhece as queries.

**Pergunta aberta:** contar no dia do pedido ou no dia da entrega? Padrão: na data agendada e, sem ela, no dia do pedido.

## Futuros

### Cupons e descontos: próximos passos (P a M)

Cupons, o link que já aplica o cupom e os descontos automáticos já estão no projeto. Ideias para depois, com o aval do usuário:
- **Um uso por cliente:** limitar pelo WhatsApp do pedido (`orders.customer_phone` + `coupon_code`, só pendentes e aprovados), para cupons como "primeira compra". Exige WhatsApp quando o cupom tiver essa regra.
- **Cupom só para produtos ou categorias:** `coupons.category_ids` (JSON); o desconto incide só sobre esses itens.
- **Relatório:** quanto cada cupom gerou em pedidos e em desconto. Como o fechamento apaga os pedidos, depende da tabela do item 1 (Rotatividade) ou de somar no próprio `coupons`.
- **Frete grátis como cupom:** novo `discount_type = 'free_delivery'`, aplicado na aprovação da entrega.
- **Leve 3, pague 2 / combos:** um tipo de desconto por quantidade (`min_quantity`), calculado no `getOrderProducts`.
- **Descontos por categoria:** além de produtos e loja toda, escolher categorias inteiras (`category_ids`).

### 2. Integração com o WhatsApp Business (G, tem custo)

**Hoje** (gratuito, sem API):
- o pedido do cliente sai pelo `api.whatsapp.com/send` com o link "Vendedor, clique para aprovar";
- a mensagem de aprovação ao cliente é enviada à mão.

**Objetivo:** mensagens automáticas pela **WhatsApp Cloud API** (Meta):
- avisar a loja de cada pedido novo;
- avisar o cliente da aprovação ou da rejeição.

> ⚠️ A Cloud API **cobra por mensagem de template** e exige uma forma de pagamento na Meta. Agentes não configuram faturamento: **só comece com o aval do usuário**, e quem cadastra o pagamento é ele. Confira preços e regras atuais na documentação da Meta antes de codar.

**Pré-requisitos** (feitos pelo usuário)
- Portfólio empresarial e um app na Meta com o produto WhatsApp.
- Número para a API. Verifique se o número atual da loja pode ser usado ao mesmo tempo no app WhatsApp Business ("coexistência") ou se é preciso um número novo.
- Templates aprovados (`pt_BR`, utilidade): `pedido_novo_loja`, `pedido_aprovado_cliente` e `pedido_rejeitado_cliente`.
- Token permanente de um usuário do sistema.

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

### 4. Mensagem automática do andamento do pedido (P, depende do item 2)

O acompanhamento do pedido (página `/p/<código>`, etapas no painel, baixa automática em 4 h) está pronto desde 15/12/2026; ver AGENTS, "Acompanhamento do pedido". Falta o disparo automático: com o item 2 (WhatsApp Cloud API, que tem custo) pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Hoje o painel abre o `api.whatsapp.com/send` com a mensagem pronta ("📲 Avisar cliente"), e o envio é manual.

### 3. Motoboys: cadastro e entregas (G)

**Objetivo:** a loja cadastra os motoboys, escolhe um ao aprovar cada entrega e manda os dados para ele pelo WhatsApp, de graça. O aplicativo do próprio motoboy está em Sonho (item 6).

**Perguntas antes de codar**
- O motoboy é de uma loja ou atende todas?
- Há taxa por entrega no fechamento ou no CSV?

**Passos**
1. **Migration:** `couriers` (`id`, `name`, `whatsapp`, `active`, `unit_id` opcional, `position`), mais `orders.courier_id` (`REFERENCES couriers ON DELETE SET NULL`) e `orders.route_position`. O backup inclui tudo.
2. **Painel:**
   - aba **Motoboys**: cadastrar, editar, ativar ou desativar e apagar;
   - na aprovação de entrega, inclusive pelo link de aprovação, um seletor "Motoboy" (ativos, mais "Definir depois"); o Worker confere se ele existe e está ativo;
   - nome no cartão e no PDF;
   - "Enviar para o motoboy" abre o `api.whatsapp.com/send` com cliente, telefone, endereço, rota e valor.
3. **Entregas do dia por motoboy:** a loja arrasta a lista para definir a ordem (`orders.route_position`). "Rota completa" é um link grátis do Maps com até cerca de 9 paradas (`/maps/dir/?api=1&origin=…&destination=…&waypoints=a|b|c`).
4. **Testes:** cadastro, seletor na aprovação (motoboy inativo é recusado), ordem da rota e backup.

### 5. Fechamento de caixa no Google Drive (P)

**Ideia:** além do download, o "Fechar caixa" salva a planilha (.xlsx) numa pasta do Google Drive.

**Como seria:** a conexão com o Google (`cloudflare/google.mjs`, escopo `drive.file`) e o envio "resumable" (`cloudflare/drive-backup.mjs`) já existem. Falta uma rota `POST /api/admin/orders/drive-upload` que receba a planilha do painel e a envie para a pasta "La Bolaria · Fechamentos", criada na primeira vez. Uma falha no Drive não impede o download nem a limpeza, mas aparece no aviso.

**Pergunta:** uma pasta por loja ou uma só?

## Sonho

### 6. Aplicativo do motoboy, com ponto e rota (G)

**Ideia:** o motoboy instala uma página no celular (PWA, em `/pages/motoboy`), entra, vê as entregas dele na ordem da rota, marca "entregue" e **registra o ponto** (entrada e saída). Depende do item 3.

**Defina antes de planejar**
- Como ele entra? Sugestão: o painel gera um código de 6 dígitos por motoboy, e ele entra com WhatsApp e código, sem Google.
- O ponto precisa de relatório de horas? Vale como registro oficial (com regras trabalhistas) ou só como controle interno?
- "Rota organizada": a ordem definida pela loja basta? A otimização automática exige um serviço de rotas, e as APIs do Google são pagas (fora das regras).

**Esboço técnico**
- Migration: `couriers.access_code_hash`, `orders.delivered_at` e `courier_shifts` (`id`, `courier_id`, `started_at`, `ended_at`).
- `POST /api/courier/login` com limite de tentativas (como `order_rate_limits`) e um token com escopo `courier` que recebe 401 em `/api/admin/*`. Use `cloudflare/auth.mjs` como modelo.
- A página tem "Bater ponto", "Minhas entregas de hoje" (cliente, endereço, valor, "Rota" e "Entregue") e "Rota completa". Mais `public/script/courier.js`, `manifest.webmanifest` e o ícone.

### 7. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 2) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps.
