# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 14/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`.

**Como usar:** implemente uma seção por vez, na ordem. Cada plano já indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui (sem histórico).

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0015).

## 0. Pendências com a loja (P)

- [ ] Primeiro "Fechar caixa" com a limpeza: conferir o CSV no Excel e se o banco ficou só com os pendentes (o CSV inclui os 8 pedidos fechados antes da mudança).
- [ ] Fotos que faltam (16 de 116): as 12 "Coberturas no Bolo" (o Sults só tem no potinho), Bolo de Café sem cobertura, Granulé, Nutella e Piscininha Coração Red Velvet. Fonte: Sults → Marketing → material 58.
- [ ] Conferir no celular, num domingo, o aviso de loja fechada da HAUER (banner, selo, só "Agendar") e que tocar numa categoria não faz a página pular.
- [ ] Domínio próprio: aguardando a Cléia comprar. Depois, seguir o [IMPLANTACAO.md](./IMPLANTACAO.md).

## 1. Página inicial institucional e boas-vindas no painel (M)

**Objetivo**
- `/` deixa de ser a página da Cléia. Ela passa a:
  - explicar que o site foi feito para as lojas franqueadas La Bolaria;
  - levar ao site oficial (`https://labolaria.com.br/`);
  - listar as lojas;
  - ter um botão "Área do franqueado" para `/pages/admin`.
- O "Seja bem-vinda, Cléia Kochem" e o login Google voltam para `/pages/admin`, com o nome de quem administra **editável no painel**.

**Decisões**
- Nome e saudação ficam numa tabela de configurações global, que não é por loja, porque o painel tem uma só conta.
- O nome é público, porque aparece antes do login. Ele vai na resposta de `GET /api/auth/google/config`, que a tela de login já chama, e não precisa de rota nova.
- O login volta a ficar dentro do painel. O desvio para `/?voltar=` do commit `a109f5f` deixa de existir.

**Passos**
1. **Migration `00NN_app_settings.sql`.** Aplique antes do deploy.
   ```sql
   CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   INSERT INTO app_settings (key, value) VALUES ('manager_name', 'Cléia Kochem'), ('manager_greeting', 'Seja bem-vinda,');
   ```
2. **Worker:**
   - `cloudflare/worker.mjs`, rota `/api/auth/google/config`: inclua `managerName` e `managerGreeting`, lidos com `SELECT key, value FROM app_settings`. Se a tabela estiver vazia, devolva `''`.
   - Novo `cloudflare/settings.mjs` com `PUT /api/admin/settings` (`{ managerName, managerGreeting }`, texto aparado, de 1 a 60 caracteres cada), gravado com `INSERT … ON CONFLICT(key) DO UPDATE`. Roteie em `handleAdmin`, que já exige sessão.
3. **Backup** (`cloudflare/backup.mjs`):
   - `BACKUP_VERSION = 4`, com `app_settings` na exportação e na importação;
   - `SUPPORTED_BACKUP_VERSIONS` passa a aceitar de 1 a 4;
   - backup sem a tabela mantém os valores atuais.
4. **Painel volta a ter login próprio.** Desfaça só a parte do painel do commit `a109f5f`, quando os arquivos ainda estavam fora de `public/` (`git show a109f5f -- script/admin/core.js script/admin/main.js pages/admin.html`):
   - `core.js`: `setAuthenticated` volta a alternar `login-panel`/`admin-panel`. Remova `adminLoginUrl` e o `window.location.replace`.
   - `main.js`: restaure `handleGoogleCredential` e `initializeGoogleSignIn`, e chame `initializeGoogleSignIn()` quando não houver token. O link de aprovação já funciona depois do login, via `handleApprovalLink()`.
   - `admin.html`: troque `#auth-redirect` por `#login-panel`, no visual do cartão de boas-vindas de `public/pages/stores.html` (selo "Que alegria ter você aqui", `h1` com `<span id="manager-greeting">` e `<span id="manager-name">`, logo e botão `#google-signin-button`).
   - `initializeGoogleSignIn` preenche os dois spans com `textContent`, a partir da resposta do config.
5. **Edição no painel**, na aba "Lojas e backup" (`public/pages/admin.html` e `public/script/admin/units.js`): um formulário "Boas-vindas do painel" com os campos Saudação e Nome e o botão Salvar, que chama `PUT /api/admin/settings` e depois `showFeedback`.
6. **Nova `/`** (`public/pages/stores.html` e `public/script/stores.js`):
   - Remova o cartão "Seja bem-vinda" e o bloco `#acesso-administrativo`.
   - Remova de `stores.js` as funções `completeStoreGoogleSignIn`, `initializeStoreGoogleSignIn`, `adminReturnPath` e `setupAdminAccess`, e as chamadas a elas no fim do arquivo.
   - Novo topo:
     - selo "Lojas franqueadas";
     - `h1` "La Bolaria nas lojas franqueadas";
     - o texto "Este site foi desenvolvido para as lojas franqueadas da La Bolaria: cardápio, pedidos e links de cada unidade. Para conhecer a marca, visite o site oficial.";
     - um botão primário "Site oficial La Bolaria" e um secundário "Área do franqueado" (`/pages/admin`).
   - A lista "Lojas cadastradas" e `loadStores` continuam iguais.
7. **Links do rodapé:** troque `/#acesso-administrativo` por `/pages/admin` em `public/linktree.html`, `public/pages/cardapio.html` e `public/pages/stores.html`. Incremente o `?v=` dos JS alterados.
8. **Testes:**
   - `tests/admin-ui.test.mjs`:
     - desfaça os testes de `a109f5f` ("admin page has no login of its own", "without a session the panel sends…", "the welcome page only returns…");
     - ajuste o teste do rodapé para `/pages/admin`;
     - teste o preenchimento de saudação e nome e o formulário de edição;
     - a `/` não tem login e tem os links para o site oficial e para `/pages/admin`.
   - `tests/cloudflare-worker.test.mjs`:
     - o config devolve o nome;
     - o PUT exige sessão e valida o tamanho;
     - o backup v4 leva e traz `app_settings`.
   - O `MockDatabase` precisa reconhecer as queries novas.
9. **Documentação:** AGENTS ("Login e sessão", mapa de arquivos, backup v4), README ("Página inicial") e IMPLANTACAO (o nome vem da migration e se edita no painel).

**Perguntas abertas** (sem resposta, siga o padrão)
- Usar a foto [`imagens/hauer-cleia.jpeg`](./imagens/hauer-cleia.jpeg) no cartão de boas-vindas? Padrão: não, fica só o logo.

## 2. Integração com o WhatsApp Business (G, tem custo)

**Hoje** (gratuito, sem API):
- o pedido do cliente sai pelo `api.whatsapp.com/send` com o link "Vendedor, clique para aprovar";
- a mensagem de aprovação ao cliente é copiada e enviada à mão.

**Objetivo:** mensagens automáticas pela **WhatsApp Cloud API** (Meta):
- avisar a loja de cada pedido novo;
- avisar o cliente quando o pedido for aprovado ou rejeitado.

> ⚠️ A Cloud API **cobra por mensagem de template** e exige uma forma de pagamento na Meta. Pelo AGENTS.md, agentes não configuram faturamento. **Só comece com o aval do usuário**, e quem cadastra o pagamento é ele. Confira preços e regras atuais na documentação da Meta antes de codar, porque elas mudam com frequência.

**Pré-requisitos** (feitos pelo usuário)
- Portfólio empresarial na Meta e um app em developers.facebook.com com o produto WhatsApp.
- Número de telefone para a API. Antes, verifique na Meta se o número atual da loja pode ser usado ao mesmo tempo no app WhatsApp Business ("coexistência") ou se é preciso um número novo.
- Templates aprovados (`pt_BR`, categoria utilidade): `pedido_novo_loja`, `pedido_aprovado_cliente` e `pedido_rejeitado_cliente`, com variáveis para número, itens ou total e, no aprovado, a data agendada e o frete.
- Token permanente de um usuário do sistema.

**Passos**
1. **Configuração:**
   - secrets com `wrangler secret put`: `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET` e `WHATSAPP_VERIFY_TOKEN`;
   - `[vars]`: `WHATSAPP_PHONE_NUMBER_ID`;
   - **sem essas variáveis, tudo segue como hoje** (feature flag implícita).
2. **Migration:**
   - `orders.whatsapp_opt_in INTEGER NOT NULL DEFAULT 0`;
   - `orders.whatsapp_status TEXT`, com `sent`, `delivered`, `read` ou `failed`;
   - `orders.whatsapp_error TEXT`.
3. **Novo `cloudflare/whatsapp.mjs`:**
   - `sendTemplate(env, to, name, params)` faz um POST em `https://graph.facebook.com/<versão>/<PHONE_NUMBER_ID>/messages`;
   - devolve `{ ok, id, error }` e nunca lança erro.
4. **Disparos sem bloquear o pedido:**
   - o `fetch(request, env, ctx)` do Worker já recebe `ctx`: repasse-o a `handleCreateOrder` e `handleAdmin` e use `ctx.waitUntil(...)`;
   - em `handleCreateOrder` (`cloudflare/orders.mjs`), após o 201, enviar `pedido_novo_loja` para o WhatsApp da loja;
   - na aprovação e na rejeição (`handleOrdersAdmin`), enviar ao cliente **só se** `whatsapp_opt_in = 1` e houver telefone;
   - uma falha grava `whatsapp_error`, e a decisão humana continua valendo.
5. **Cardápio:** uma caixa "Quero receber atualizações do pedido pelo WhatsApp", desmarcada por padrão, que só aparece com o telefone preenchido. O opt-in é exigido pela Meta. O Worker grava o `whatsapp_opt_in`.
6. **Painel:** no cartão do pedido, uma etiqueta "WhatsApp enviado/lido/falhou" e o botão "Reenviar" (`POST /api/admin/orders/<id>/whatsapp`). O envio manual de hoje continua como alternativa.
7. **Webhook** (fase 2, opcional): `GET /api/whatsapp/webhook` confere o `hub.verify_token`; `POST` valida o `X-Hub-Signature-256` (HMAC-SHA256 do corpo com `WHATSAPP_APP_SECRET`) e atualiza `whatsapp_status` pelo id da mensagem. A rota é pública, sem CORS e sem sessão.
8. **Testes:** `fetch` simulado para a Graph API, sem variáveis (nada é enviado), falha da API (o pedido é criado e grava o erro), opt-in, assinatura do webhook válida e inválida, e o backup (inclua as colunas novas).
9. **Documentação:** AGENTS (fluxo e secrets), IMPLANTACAO (o passo da Meta) e README.

**Perguntas antes de codar**
- Qual número será usado na API, um por loja ou um central?
- Quais mensagens valem o custo: só para a loja, só para o cliente ou as duas?
- Aprovar respondendo no WhatsApp com um botão do template? Isso mexe na regra de "decisão humana explícita", que hoje é o link autenticado. Só faça se o usuário confirmar.

## 3. Sincronização automática com o Google Agenda (opcional, M)

Hoje existe o link gratuito "Adicionar ao Google Agenda". Só faça esta sincronização **se o usuário pedir**, porque ela exige configuração no Google Cloud.

**Configuração** (no projeto do login)
- tela de consentimento em "Produção" (em "Teste", o refresh token expira em 7 dias);
- escopo `https://www.googleapis.com/auth/calendar.events`;
- redirect `https://<domínio>/api/admin/google-calendar/callback`;
- `GOOGLE_CLIENT_SECRET` como secret.

**Passos**
1. "Conectar Google Agenda" no painel abre o OAuth com `access_type=offline` e `prompt=consent`. O callback confere se o `sub` é o da conta vinculada.
2. Migration com a tabela `google_calendar`: o refresh token fica **criptografado** com AES-GCM e chave HKDF do `SESSION_SECRET`, junto com o id da agenda "Encomendas La Bolaria", criada pelo Worker.
3. Aprovar um pedido agendado cria o evento (`orders.calendar_event_id`, coluna que já existe) e cancelar o remove. Uma falha vai para `orders.calendar_sync_error` (também já existe), e o painel mostra "Tentar de novo".
4. Token revogado: o painel mostra "Reconectar Google Agenda".

## 4. Motoboys e rotas (futuro, G)

**Perguntas antes de codar**
- O motoboy é de uma loja ou atende todas?
- Dá para trocar depois de aprovar, ou definir depois?
- Há taxa por entrega no fechamento ou no CSV?
- Ele recebe pelo WhatsApp (botão) ou só pelo PDF?

**Passos**
1. Migration:
   - tabela `couriers` (`id`, `name`, `whatsapp`, `active`, `unit_id` opcional, `position`);
   - `orders.courier_id`, `REFERENCES couriers ON DELETE SET NULL`;
   - o backup inclui as duas.
2. Aba **Motoboys** no painel: cadastrar, editar, ativar ou desativar e apagar.
3. Na aprovação de entrega, inclusive pelo link de aprovação, um seletor "Motoboy" (só os ativos, mais "Definir depois"). O Worker confere se ele existe e está ativo.
4. No pedido aprovado:
   - o nome do motoboy aparece no cartão e no PDF;
   - "Enviar para o motoboy" abre `api.whatsapp.com/send` com cliente, telefone, endereço, rota e valor.
5. "Entregas do dia por motoboy": um link gratuito do Maps com paradas (`/maps/dir/?api=1&origin=…&destination=…&waypoints=a|b|c`, cerca de 9 paradas), na ordem definida arrastando a lista. Otimizar a ordem exigiria a API paga, que está fora das regras.

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps.
