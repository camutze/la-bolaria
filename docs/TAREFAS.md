# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 14/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0018).

## Aguardando (sem desenvolvimento)

- [ ] **Publicar na Cloudflare da La Bolaria** (o site está fora do ar desde 14/12/2026). No computador da Cléia, siga o [howInstall.md](./howInstall.md); os detalhes estão no [IMPLANTACAO.md](./IMPLANTACAO.md). Na conta da La Bolaria:
  - preencha no `wrangler.toml` o `account_id`, o `database_id` e o domínio no `ALLOWED_ORIGINS` (e em `routes`);
  - aplique as migrations 0001 a 0017 no banco novo (`npm run db:migrate:remote`) antes do primeiro deploy;
  - crie o `SESSION_SECRET` e, no Google Cloud, acrescente o domínio novo nas "Origens JavaScript autorizadas" do ID do cliente (o `GOOGLE_CLIENT_ID` e o `ADMIN_GOOGLE_EMAIL` ainda são os da conta pessoal: decida se ficam);
  - importe `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup";
  - confira o passo 9 do IMPLANTACAO e atualize o domínio no AGENTS e no README.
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
  - Google Drive e Agenda: depende do item 4 (configurar na conta da La Bolaria).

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
5. **Backup v6:** inclua `product_sales` (hoje o backup está na v5).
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

### 4. Google Drive e Agenda na conta da La Bolaria (P)

**Objetivo:** ligar o backup no Drive e os eventos das encomendas **direto na conta Google da La Bolaria**, e não na conta pessoal de quem programa. O código já está no ar (commit `3d31d18`), desligado até existir o secret `GOOGLE_CLIENT_SECRET`.

**Atenção antes de começar:** hoje só a conta vinculada ao painel (`ADMIN_GOOGLE_EMAIL`, hoje `camutze@gmail.com`) pode conectar o Google (`handleGoogleCallback` em `cloudflare/google.mjs` recusa outro `sub`). É preciso decidir um destes caminhos:
- **A. A conta da La Bolaria vira a conta do painel.** Troque o `ADMIN_GOOGLE_EMAIL` no `wrangler.toml`, publique e refaça o vínculo (ver "Este painel já está vinculado a outra conta Google" em Problemas comuns do [IMPLANTACAO.md](./IMPLANTACAO.md)). Nenhum código muda, mas quem programa deixa de entrar com a conta pessoal.
- **B. O painel continua com a conta atual, e o Google conecta a da La Bolaria.** Pequena mudança: uma variável `GOOGLE_INTEGRATION_EMAIL` no `[vars]`; o callback aceita a conta com esse e-mail (conferir `email` e `email_verified` do `id_token`) no lugar do `sub` do painel. Ajuste o teste "google: connecting needs the client secret…" e o texto do cartão ("Conecte a mesma conta Google do login").

**Refazer o backup no Drive antes de ligar:** `runDriveBackup` (`cloudflare/drive-backup.mjs`) monta o ZIP no Worker, e isso estoura os 10 ms de CPU do plano grátis (medido em 14/12/2026: cerca de 100 ms para 100 fotos; foi por isso que o "Exportar banco" passou a montar o ZIP no navegador). Caminho sugerido:
- **"Fazer backup agora":** o navegador monta o ZIP (reaproveite `exportBackup` em `public/script/admin/backup.js`), pede ao Worker um access token curto (só `drive.file`) e envia direto ao Drive, sem passar pelo Worker;
- **Automático (Cron):** sem ZIP. Envia só o `backup.json` (versionado, os 2 mais recentes) e copia para a subpasta "fotos" só as fotos novas (as chaves do R2 nunca mudam de conteúdo). Repasse o corpo do R2 direto ao `fetch` do Drive, sem ler os bytes em JS. Atenção ao limite de 50 subrequisições por execução do plano grátis: envie no máximo ~40 fotos por dia e o resto nas próximas;
- para restaurar, o painel aceitaria, além do ZIP, o `backup.json` mais a pasta de fotos baixada do Drive.

**Passos** (passo 11 do [IMPLANTACAO.md](./IMPLANTACAO.md), feitos na conta da La Bolaria)
1. Decidir entre A e B (pergunte ao usuário).
2. Google Cloud: o ideal é o projeto ficar na conta da La Bolaria. Hoje o ID do cliente (`GOOGLE_CLIENT_ID`) é de um projeto da conta pessoal; criar um projeto novo muda o ID e afeta também o login do painel (passo 4 do IMPLANTACAO). Alternativa: adicionar a conta da La Bolaria como proprietária do projeto atual (IAM).
3. Ativar a Google Drive API e a Google Calendar API, adicionar os escopos `drive.file` e `calendar.events`, **publicar o app** (em "Teste", a conexão cai a cada 7 dias) e incluir `https://<domínio>/api/google/callback` nos URIs de redirecionamento.
4. Quem tiver o terminal grava a chave: `npx wrangler secret put GOOGLE_CLIENT_SECRET` (nunca no código, na documentação ou no chat).
5. No painel, "Conectar Google" com a conta da La Bolaria, marcando todas as caixas.
6. Conferir: "Fazer backup agora", a pasta "La Bolaria · Backups" no Drive e uma encomenda de teste aprovada aparecendo na Agenda (depois cancelada, o evento some).
7. Atualizar o AGENTS ("Google Drive e Agenda") com a conta usada e apagar este item.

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
