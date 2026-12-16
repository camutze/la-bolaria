# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 15/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0019).

## Aguardando (sem desenvolvimento)

- [ ] **Terminar a publicação na La Bolaria (plano para 16/12/2026).** O site está no ar em `https://la.bolaria.workers.dev` desde 15/12/2026, na conta Cloudflare da La Bolaria: D1, R2, migrations 0001 a 0018 (conferido em 15/12/2026), `SESSION_SECRET` e `GOOGLE_CLIENT_SECRET` gravados, login pelo ID do cliente `654111692373-…` (projeto "La Bolaria" no Google Cloud da conta `labolariahauer@gmail.com`; o projeto antigo, `467302088209-…`, da conta pessoal do desenvolvedor, não é mais usado). O login no painel funciona. No Google Cloud já estão: APIs do Drive e do Agenda, escopos `drive.file` (não confidencial) e `calendar.events` (confidencial), a política em `/privacidade` e o app publicado, sem enviar para verificação (desnecessário para uma conta só). Na ordem:
  1. **Conectar o Google ("Lojas e backup" → "Conectar Google").**
     - **Já resolvido (16/12/2026): o `redirect_uri_mismatch`.** Conferido direto no Google: com `redirect_uri=https://la.bolaria.workers.dev/api/google/callback` e o cliente `654111692373-db36…`, ele segue para o login; com um endereço errado de propósito, dá `redirect_uri_mismatch`. `GOOGLE_CLIENT_SECRET` e `SESSION_SECRET` estão gravados (`npx wrangler secret list`).
     - **Falta:** conectar com a conta `labolariahauer@gmail.com`, marcando as **duas** permissões (Drive e Agenda). Se aparecer "O Google não verificou este app": "Avançado" → "Acessar La Bolaria". Deixe `npx wrangler tail la --format pretty` ligado durante a tentativa.
     - **O que cada aviso do painel quer dizer** (`?google=<status>`, gravado em `handleGoogleCallback`, `cloudflare/google.mjs`):

       | Aviso | Causa | O que fazer |
       |---|---|---|
       | `conectado` | tudo certo | ir para o passo 2 |
       | `erro` ("O Google não completou a conexão") | a troca do código falhou; o tail mostra `Google token exchange failed <status> <erro>` | `invalid_client`: chave secreta errada, gravar de novo com `npx wrangler secret put GOOGLE_CLIENT_SECRET` no terminal do VS Code, nunca pelo chat. Status 200 sem `refresh_token`: revogar o acesso em https://myaccount.google.com/permissions e conectar de novo |
       | `parcial` | faltou marcar uma permissão | conectar de novo e marcar as duas |
       | `outra-conta` | foi escolhida uma conta diferente da vinculada ao painel | usar a `labolariahauer@gmail.com` |
       | `expirado` | o link passou de 10 minutos ou a sessão caiu | entrar no painel de novo e repetir |
       | `cancelado` | a tela do Google foi fechada ou recusada | repetir |
       | `nao-configurado` | falta um secret ou o `GOOGLE_CLIENT_ID` | conferir `wrangler secret list` e o `[vars]` |
     - **Navegador para o agente acompanhar** (opcional): um Chromium com perfil próprio e porta de depuração só local. Feche-o ao terminar. Quem entra na conta Google nesse perfil é o usuário, nunca o agente.
       ```bash
       chromium --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 \
         --user-data-dir="$HOME/snap/chromium/common/la-bolaria-depuracao" \
         https://la.bolaria.workers.dev/pages/admin#lojas
       ```
       O agente conecta-se ao `http://127.0.0.1:9222` pelo DevTools Protocol. O `scripts/ajuda/cdp.mjs` não serve aqui: ele abre um Chromium próprio, sem janela.
  2. **Testar o "Fazer backup agora"**, que ainda não rodou com o Google de verdade: o navegador envia o ZIP direto à sessão do Drive aberta pelo Worker, com o cabeçalho `Origin`. Se aparecer "A conexão caiu durante o envio", é CORS: ver o console do navegador e o `start` em `cloudflare/drive-backup.mjs`. Conferir o ZIP em "La Bolaria · Backups".
  3. **Testar a Agenda:** criar uma encomenda de teste, aprovar (o evento aparece na agenda da conta), cancelar (o evento some) e rejeitar outra.
  4. **Importar os dados antigos**, se ainda não foi feito: `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup" → "Importar e substituir dados". Depois, um "Fazer backup agora" para já ter os dados no Drive.
  5. **Conferir o resto do passo 9 do IMPLANTACAO:** página inicial, Linktree de cada loja (`/<slug>`), cardápio, um pedido de teste até o WhatsApp, aprovação com PDF e rejeição.
  6. **Dias seguintes:** ver se o Cron das 3h criou a pasta "fotos" (até 15 fotos por noite) e, numa segunda ou quinta, um `la-bolaria-dados-….json`. Depois disso, apagar este item e atualizar o AGENTS ("Google Drive e Agenda") com a conta usada.
- [ ] Primeiro "Fechar caixa" de verdade: conferir a planilha (.xlsx) no Excel e se o banco ficou só com os pendentes e as encomendas futuras.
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

**Aprovado pelo usuário em 16/12/2026; em implementação.** Além do download (que continua), o "Fechar caixa" salva a mesma planilha no Google Drive:

```
Fechamento caixa/          (na raiz do Drive, criada pelo site)
  2026/
    12 - dezembro/
      fechamento_caixa_16_1432.xlsx   (dia, hora e minuto do closed_at, em Brasília)
```

- **Uma pasta só:** o fechamento já junta todas as lojas numa planilha.
- **Por quê:** o fechamento apaga os pedidos do banco; a planilha é o único registro e não pode depender do computador da loja.
- **Pastas:** o escopo `drive.file` só enxerga o que o site cria, então uma pasta feita à mão com o mesmo nome não é usada. A cada envio, o Worker procura (entre os arquivos do site) `Fechamento caixa` na raiz, o ano dentro dela e o mês dentro do ano, e cria o que faltar.
- **Nome repetido** (dois fechamentos no mesmo minuto): o segundo ganha `_2`, o terceiro `_3`.
- **Envio:** a planilha é pequena, então o próprio Worker a recebe (`POST /api/admin/orders/close/drive?closedAt=<ms>`, corpo .xlsx, até 5 MB) e a envia ao Drive. O backup é montado no navegador por causa do limite de CPU; aqui não precisa.
- **Ordem no painel:** baixar a planilha, enviar ao Drive e só então apagar os pedidos (`purge`). **Uma falha no Drive não impede a limpeza**: o aviso diz "Planilha baixada, mas não foi para o Drive: <motivo>. Guarde o arquivo baixado."
- **Sem o Google conectado** (ou sem a permissão do Drive): tudo segue como antes, sem erro e sem aviso a mais.
- **Sucesso:** o aviso termina com "Salva no Drive em Fechamento caixa › 2026 › 12 - dezembro".
- **Abordagens consideradas:** (a) Worker recebe e envia — escolhida, simples e sem CORS; (b) sessão "resumable" aberta pelo Worker e envio pelo navegador, como no backup — desnecessária para um arquivo pequeno; (c) salvar dentro de "La Bolaria · Backups" — descartada, o usuário quer a pasta própria.

**Plano de implementação** (sem migration; TDD; `npm test` verde a cada passo)

1. **Worker: novo `cloudflare/drive-closing.mjs`** (um arquivo só para isso; o `drive-backup.mjs` passa a exportar `uploadBytes`, `googleErrorResponse`, `requireDrive`, `FOLDER_MIME` e `DRIVE_FILES_URL`).
   - `closingDrivePath(closedAt) → { year: '2026', month: '12 - dezembro', baseName: 'fechamento_caixa_16_1432' }`, pelo `brasiliaToday` (nunca `getDate()`). Meses: `janeiro` … `dezembro`, com dois dígitos antes.
   - `uniqueClosingName(existingNames, baseName) → 'fechamento_caixa_16_1432.xlsx'`, ou `_2`, `_3`… se já existir.
   - `ensureChildFolder(accessToken, parentId, name) → id`: lista `'<parentId>' in parents and name = '<name>' and mimeType = '<pasta>' and trashed = false` e cria se não houver; a primeira usa `parentId = 'root'` (e cria com `parents: ['root']`).
   - `saveClosingToDrive(env, { closedAt, bytes }) → { saved: true, name, path: 'Fechamento caixa › 2026 › 12 - dezembro' }` ou `{ saved: false }` sem conexão, sem secrets ou sem o escopo do Drive. Erros do Google sobem como `GoogleApiError`.
   - `handleClosingDriveAdmin(request, env, url, origin)`: só `POST /api/admin/orders/close/drive?closedAt=<ms>`. `closedAt` inteiro positivo (senão 400); corpo pelo `readLimitedBody` até 5 MB (senão 413) e começando por `PK\x03\x04` (senão 400, "A planilha do fechamento é inválida."); `GoogleApiError` → `googleErrorResponse` (401/403 do Google viram 502). Não grava nada no D1.
   - `worker.mjs`: incluir `handleClosingDriveAdmin` na lista dos handlers administrativos **antes** do `handleOrdersAdmin`.
   - Testes (`tests/cloudflare-worker.test.mjs`, com o `fakeDrive`):
     - `closingDrivePath`: `Date.UTC(2026, 11, 16, 17, 32)` → `2026`, `12 - dezembro`, `fechamento_caixa_16_1432`; `Date.UTC(2027, 0, 1, 2, 30)` (31/12 às 23h30 em Brasília) → `2026`, `12 - dezembro`, `fechamento_caixa_31_2330`;
     - envio conectado → 200 `{ saved: true, name: 'fechamento_caixa_16_1432.xlsx', path: 'Fechamento caixa › 2026 › 12 - dezembro' }`; pastas encadeadas (`root` → `Fechamento caixa` → `2026` → `12 - dezembro`), arquivo com o MIME do .xlsx e os mesmos bytes;
     - segundo envio no mesmo minuto → `fechamento_caixa_16_1432_2.xlsx`, sem pastas duplicadas;
     - sem conexão → 200 `{ saved: false }` e nenhuma chamada ao Google;
     - `closedAt` inválido → 400; corpo que não é ZIP → 400; acima de 5 MB → 413; sem sessão → 401; Google responde 403 → 502.
2. **Painel: `closeRegister` em `public/script/admin/orders.js`.**
   - Gera os bytes uma vez, baixa (`downloadBinaryFile`, igual a hoje) e chama `sendClosingToDrive(bytes, closedAt)`: `adminRequest('/api/admin/orders/close/drive?closedAt=…', { method: 'POST', body: new Blob([bytes], { type: XLSX_MIME }) })`. Erro vira `{ error: message }`, sem interromper.
   - Depois, o `purge` como hoje. Avisos: `saved` → acrescenta " Salva no Drive em <path>."; `error` → acrescenta " Planilha baixada, mas não foi para o Drive: <motivo>. Guarde o arquivo baixado." e o aviso sai como erro; `saved: false` → nada a mais.
   - Testes (`tests/admin-ui.test.mjs`, no teste do fechamento): ordem `close` → `close/drive?closedAt=…` → `purge`; corpo do envio igual aos bytes baixados; os três casos de aviso; com o Drive falhando, o `purge` acontece mesmo assim.
   - Incrementar o `?v=` do `orders.js` no `admin.html`.
3. **Documentação:** AGENTS ("Fechar caixa", "Google Drive e Agenda" e "Arquivos principais"); ajuda (`public/pages/ajuda.html`, cartão do fechamento) e `docs/manual.txt`; política de privacidade (`public/pages/privacidade.html`) se ela listar o que vai ao Drive, atualizando a data. As capturas não mudam (o botão é o mesmo).
4. **Publicar:** `npm test`, `git diff --check`, commit, push, `npm run deploy:worker`; conferir em produção com um fechamento real (a pasta aparece no Drive). Depois, apagar este item.

**Pontos de atenção na revisão**
- Virada de mês e de ano em Brasília (a hora UTC já é do dia seguinte): coberto pelo teste do 31/12.
- A pasta apagada ou movida para a lixeira no Drive: a busca ignora `trashed`, então o site cria outra; não é erro.
- Sessão do painel que expira entre o `close` e o `purge`: os pedidos ficam marcados e entram no próximo fechamento (comportamento de hoje).
- Subrequisições: token, 3 buscas, até 3 criações, a lista de nomes e o envio (2) somam no máximo 10, bem abaixo do limite de 50.

### 8. Navegador de depuração para o agente (P)

**Ideia:** um jeito fixo e seguro de o agente (Claude Code) acompanhar e clicar no painel logado, como foi feito em 16/12/2026 para conectar o Google.

**Estado hoje (16/12/2026):** existe uma cópia do perfil do Chromium do usuário em `~/snap/chromium/common/la-bolaria-depuracao`, aberta com `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1`. A cópia **tem todas as sessões e senhas do perfil original** e fica no disco até ser apagada (`rm -rf ~/snap/chromium/common/la-bolaria-depuracao`). O Chromium recusa a porta de depuração no perfil principal, por isso a cópia.

**Defina antes de planejar**
- Usar um perfil só da La Bolaria (logado uma vez com `labolariahauer@gmail.com`, com autorização da dona), em vez da cópia do perfil pessoal?
- Um script (por exemplo, `npm run navegador:depuracao`) que abra esse perfil com a porta só local e o feche ao terminar?
- O que o agente pode fazer sozinho nesse navegador: as ações destrutivas no Google Cloud (desativar e excluir chaves) continuam pedindo aprovação.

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
