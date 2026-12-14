# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 14/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0015).

## Aguardando (sem desenvolvimento)

- [ ] Primeiro "Fechar caixa" com a limpeza: conferir o CSV no Excel e se o banco ficou só com os pendentes (o CSV inclui os 8 pedidos fechados antes da mudança).
- [ ] Domínio próprio: aguardando a Cléia comprar. Depois, seguir o [IMPLANTACAO.md](./IMPLANTACAO.md).

As 16 fotos que faltam no cardápio são responsabilidade da loja e entram pelo painel.

## Implementar

### 1. Página inicial institucional e boas-vindas no painel (M)

**Objetivo**
- `/` deixa de ser a página da Cléia. Ela passa a:
  - explicar que o site foi feito para as **lojas franqueadas La Bolaria de Curitiba**;
  - levar ao site oficial (`https://labolaria.com.br/`);
  - listar as lojas;
  - ter um botão "Área do franqueado" para `/pages/admin`.
- O "Seja bem-vinda, Cléia Kochem" e o login Google voltam para `/pages/admin`, com a saudação e o nome **editáveis no painel**.

**Decisões**
- Saudação e nome ficam numa tabela de configurações global, que não é por loja, porque o painel tem uma só conta.
- Os dois são públicos, porque aparecem antes do login. Eles vão na resposta de `GET /api/auth/google/config`, que a tela de login já chama.
- O desvio para `/?voltar=` do commit `a109f5f` deixa de existir.

**Passos**
1. **Migration `00NN_app_settings.sql`.** Aplique antes do deploy.
   ```sql
   CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   INSERT INTO app_settings (key, value) VALUES ('manager_name', 'Cléia Kochem'), ('manager_greeting', 'Seja bem-vinda,');
   ```
2. **Worker:**
   - `cloudflare/worker.mjs`, rota `/api/auth/google/config`: inclua `managerName` e `managerGreeting`, lidos com `SELECT key, value FROM app_settings`. Se não houver, devolva `''`.
   - Novo `cloudflare/settings.mjs` com `PUT /api/admin/settings` (`{ managerName, managerGreeting }`, texto aparado, de 1 a 60 caracteres cada), gravado com `INSERT … ON CONFLICT(key) DO UPDATE`. Roteie em `handleAdmin`.
3. **Backup** (`cloudflare/backup.mjs`):
   - `BACKUP_VERSION = 4`, com `app_settings` na exportação e na importação;
   - `SUPPORTED_BACKUP_VERSIONS` passa a aceitar de 1 a 4;
   - backup sem a tabela mantém os valores atuais.
4. **Painel volta a ter login próprio.** Desfaça só a parte do painel do commit `a109f5f`, quando os arquivos ainda estavam fora de `public/` (`git show a109f5f -- script/admin/core.js script/admin/main.js pages/admin.html`):
   - `core.js`: `setAuthenticated` volta a alternar `login-panel`/`admin-panel`. Remova `adminLoginUrl` e o `window.location.replace`.
   - `main.js`: restaure `handleGoogleCredential` e `initializeGoogleSignIn`, e chame `initializeGoogleSignIn()` quando não houver token. O link de aprovação continua funcionando via `handleApprovalLink()`.
   - `admin.html`: troque `#auth-redirect` por `#login-panel`, no visual do cartão de boas-vindas de `public/pages/stores.html` (selo, `h1` com `<span id="manager-greeting">` e `<span id="manager-name">`, logo e `#google-signin-button`). `initializeGoogleSignIn` preenche os spans com `textContent`.
5. **Edição no painel:** aba "Lojas e backup" (`public/pages/admin.html` e `public/script/admin/units.js`), formulário "Boas-vindas do painel" com Saudação, Nome e Salvar, que chama `PUT /api/admin/settings` e depois `showFeedback`.
6. **Nova `/`** (`public/pages/stores.html` e `public/script/stores.js`):
   - Remova o cartão "Seja bem-vinda" e o bloco `#acesso-administrativo`.
   - Remova de `stores.js` as funções `completeStoreGoogleSignIn`, `initializeStoreGoogleSignIn`, `adminReturnPath` e `setupAdminAccess`, e as chamadas a elas.
   - Novo topo:
     - selo "Lojas franqueadas · Curitiba";
     - `h1` "La Bolaria nas lojas franqueadas de Curitiba";
     - o texto "Este site foi desenvolvido para as lojas franqueadas da La Bolaria em Curitiba: cardápio, pedidos e links de cada unidade. Para conhecer a marca, visite o site oficial.";
     - um botão primário "Site oficial La Bolaria" e um secundário "Área do franqueado" (`/pages/admin`).
   - A lista "Lojas cadastradas" e `loadStores` continuam iguais.
7. **Rodapés:** troque `/#acesso-administrativo` por `/pages/admin` em `public/linktree.html`, `public/pages/cardapio.html` e `public/pages/stores.html`. Incremente o `?v=` dos JS alterados.
8. **Testes:**
   - `tests/admin-ui.test.mjs`:
     - desfaça os testes de `a109f5f` ("admin page has no login of its own", "without a session the panel sends…", "the welcome page only returns…");
     - o rodapé aponta para `/pages/admin`;
     - saudação e nome são preenchidos e o formulário salva;
     - a `/` não tem login e tem os links para o site oficial e para `/pages/admin`.
   - `tests/cloudflare-worker.test.mjs`:
     - o config devolve os dois textos;
     - o PUT exige sessão e valida o tamanho;
     - o backup v4 leva e traz `app_settings`.
   - O `MockDatabase` precisa reconhecer as queries novas.
9. **Documentação:** AGENTS ("Login e sessão", mapa, backup v4), README ("Página inicial") e IMPLANTACAO (o nome vem da migration e se edita no painel).

**Pergunta aberta:** usar a foto [`imagens/hauer-cleia.jpeg`](./imagens/hauer-cleia.jpeg) no cartão de boas-vindas? Padrão: não, fica só o logo.

### 2. Cardápio: barra de pesquisa flutuante e "Montar pedido agendado" (P)

Tudo em `public/pages/cardapio.html`, `public/script/cardapio.js` e `public/css/style.css`. Não há mudança no Worker.

**2a. Barra flutuante com efeito de vidro**
- A barra fixa é a `<section aria-label="Buscar e filtrar">` (`sticky top-[61px]`), com a busca e o `#chips` das categorias.
- **Ao rolar para baixo:**
  - as categorias recolhem: envolva o `#chips` num wrapper com `grid-template-rows: 1fr → 0fr` e `opacity`, e transição de cerca de 200 ms;
  - a busca vira uma pílula flutuante de vidro, com fundo branco translúcido (`rgba(255,255,255,.6)`), `backdrop-filter: blur(16px) saturate(160%)`, borda branca fina, sombra suave e cantos arredondados, nas cores da marca.
- **Ao rolar para cima, ou perto do topo da lista,** as categorias voltam.
- **Estado:** `data-compact="true|false"` na section, controlado por um listener de `scroll` `passive` com `requestAnimationFrame`.
  - Para evitar o vaivém, só mude de estado depois de 24 px na mesma direção, e ignore o scroll durante a transição: recolher as categorias muda a altura e desloca a página.
  - Sem o efeito em `prefers-reduced-motion`: só troca, sem animação.
  - Sem `backdrop-filter`: fundo creme opaco.
- **Funções que medem a barra:** `scrollToResultsIfPast` e `startScheduledOrder` medem a altura dela. Com `data-compact`, use a altura do estado em que a barra vai ficar.
- **Escolher uma categoria** (`selectCategoria`) mantém as categorias visíveis, com `data-compact="false"`.

**2b. "Montar pedido agendado" (banner de loja fechada)**
- **Hoje** (`startScheduledOrder`): com itens na sacola, abre a sacola; sem itens, rola até a grade.
- **Novo:** o botão sempre desliza suavemente até o começo do cardápio, deixando na tela só a barra de busca com as categorias (o banner e o topo saem de vista). A sacola não abre; a barra flutuante "itens no pedido" já leva a ela.
- Durante essa rolagem programática, mantenha `data-compact="false"`, para as categorias continuarem visíveis. Use uma flag até o fim da rolagem (`scrollend`, ou um timeout de 600 ms).

**Testes** (`tests/admin-ui.test.mjs`)
- o estado compacto entra e sai pela direção da rolagem, com o limite de 24 px;
- escolher uma categoria e "Montar pedido agendado" deixam as categorias visíveis;
- `startScheduledOrder` rola até o cardápio mesmo com itens na sacola.
- Ajuste o teste "Montar pedido agendado", que hoje espera a sacola abrir.

Incremente o `?v=` de `cardapio.js` e de `style.css`, em todos os HTML que carregam o `style.css`. Confira no celular.

### 3. Rotatividade dos itens (M)

**Objetivo:** ver quanto sai de cada produto e tamanho, por período e por loja, com ranking e itens parados.

**Problema:** o "Fechar caixa" **apaga** os pedidos (`POST /api/admin/orders/purge`, em `cloudflare/orders.mjs`). Sem uma tabela própria, não sobra dado para calcular. Quanto antes ela existir, mais histórico fica. O que já foi fechado só existe nos CSVs.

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
4. **Painel:** uma seção "Rotatividade" na aba Pedidos (ou uma aba nova, "Relatórios"), com período (7, 30 ou 90 dias, ou personalizado), loja, a tabela ordenável e "Baixar CSV", que reaproveita o gerador de CSV do fechamento em `public/script/admin/orders.js`.
5. **Backup v4 ou v5:** inclua `product_sales`.
6. **Testes:**
   - o fechamento soma corretamente, só os aprovados, com tamanhos separados, sem contar em dobro com `sales_counted`;
   - encomenda futura não entra;
   - o relatório filtra por período e por loja;
   - o mock reconhece as queries.

**Pergunta aberta:** contar no dia do pedido ou no dia da entrega? Padrão: na data agendada e, sem ela, no dia do pedido.

## Futuros

### 4. Integração com o WhatsApp Business (G, tem custo)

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

### 5. Motoboys: cadastro e entregas (G)

**Objetivo:** a loja cadastra os motoboys, escolhe um ao aprovar cada entrega e manda os dados para ele pelo WhatsApp, de graça. O aplicativo do próprio motoboy está em Sonho (item 8).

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

### 6. Sincronização automática com o Google Agenda (opcional, M)

Hoje existe o link gratuito "Adicionar ao Google Agenda". Só faça **se o usuário pedir**, porque exige configuração no Google Cloud.

**Configuração** (no projeto do login)
- tela de consentimento em "Produção";
- escopo `https://www.googleapis.com/auth/calendar.events`;
- redirect `https://<domínio>/api/admin/google-calendar/callback`;
- `GOOGLE_CLIENT_SECRET` como secret.

**Passos**
1. "Conectar Google Agenda" abre o OAuth com `access_type=offline` e `prompt=consent`. O callback confere se o `sub` é o da conta vinculada.
2. Migration com a tabela `google_calendar`: o refresh token fica **criptografado** com AES-GCM e chave HKDF do `SESSION_SECRET`, junto com o id da agenda "Encomendas La Bolaria".
3. Aprovar um pedido agendado cria o evento (`orders.calendar_event_id`, coluna que já existe) e cancelar o remove. Uma falha vai para `orders.calendar_sync_error` (também já existe), e o painel mostra "Tentar de novo".
4. Token revogado: o painel mostra "Reconectar Google Agenda".

Essa mesma conexão OAuth serve ao item 7 (CSV no Google Drive).

### 7. Fechamento de caixa no Google Drive (M)

**Ideia:** além do download, o "Fechar caixa" salva o CSV numa pasta do Google Drive da conta de login.

**Como seria**
- O acesso ao Drive se limita ao escopo `drive.file`: só os arquivos criados pelo próprio site.
- Usa a mesma conexão OAuth do item 6: refresh token criptografado e "Conectar Google". Faça o item 6 antes ou junto.
- Depois do CSV, o painel chama `POST /api/admin/orders/drive-upload` com o conteúdo, e o Worker envia para a pasta "La Bolaria · Fechamentos", criada na primeira vez.
- Uma falha no Drive não impede o download nem a limpeza, mas aparece no aviso.

**Pergunta:** uma pasta por loja ou uma só?

## Sonho

### 8. Aplicativo do motoboy, com ponto e rota (G)

**Ideia:** o motoboy instala uma página no celular (PWA, em `/pages/motoboy`), entra, vê as entregas dele na ordem da rota, marca "entregue" e **registra o ponto** (entrada e saída). Depende do item 5.

**Defina antes de planejar**
- Como ele entra? Sugestão: o painel gera um código de 6 dígitos por motoboy, e ele entra com WhatsApp e código, sem Google.
- O ponto precisa de relatório de horas? Vale como registro oficial (com regras trabalhistas) ou só como controle interno?
- "Rota organizada": a ordem definida pela loja basta? A otimização automática exige um serviço de rotas, e as APIs do Google são pagas (fora das regras).

**Esboço técnico**
- Migration: `couriers.access_code_hash`, `orders.delivered_at` e `courier_shifts` (`id`, `courier_id`, `started_at`, `ended_at`).
- `POST /api/courier/login` com limite de tentativas (como `order_rate_limits`) e um token com escopo `courier` que recebe 401 em `/api/admin/*`. Use `cloudflare/auth.mjs` como modelo.
- A página tem "Bater ponto", "Minhas entregas de hoje" (cliente, endereço, valor, "Rota" e "Entregue") e "Rota completa". Mais `public/script/courier.js`, `manifest.webmanifest` e o ícone.

### 9. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 4) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps.
