# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 15/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0018).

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

### 4. Acompanhamento do pedido pelo cliente (M a G)

**Ideia (15/12/2026):** o telefone passa a ser obrigatório. O cliente recebe um link para acompanhar o pedido, e a loja marca na aba Pedidos "Em preparo", "Saiu para entrega" etc. O telefone (e o endereço) é digitado só na primeira vez e fica guardado no aparelho. Os links devem ser curtos. No futuro, "Saiu para entrega" dispara a mensagem sozinho pelo WhatsApp da loja (item 2).

**Decisões de desenho**
- **O link é secreto por pedido, não pelo telefone.** Uma página pública que buscasse pedidos só pelo telefone deixaria qualquer pessoa ver nome, itens e endereço de outra digitando o número dela. O link usa um código curto e aleatório do pedido (ver "Links curtos"). O telefone fica guardado no aparelho do cliente (`localStorage`), junto com a lista dos pedidos feitos ali.
- **O andamento é uma coluna nova, `orders.progress`**, e o `status` continua igual. O `status` tem uma `CHECK` usada por cupons, vagas da agenda e fechamento; mudar a `CHECK` no SQLite exige recriar a tabela. O andamento só existe com `status = 'approved'`.
- **Etapas:** entrega: Recebido (pendente) → Aprovado → Em preparo → Saiu para entrega → Entregue. Retirada: Recebido → Aprovado → Em preparo → Pronto para retirar → Retirado. Rejeitado e cancelado aparecem como estado final. A loja pode pular etapas, mas não voltar.
- **Baixa da entrega e da retirada, com prazo (decisões do usuário em 15/12/2026):** depois de "Saiu para entrega", o painel mostra o botão **"Entregue"**; depois de "Pronto para retirar", o botão **"Retirado"**. Junto, o tempo ("Saiu há 1h20 · baixa automática em 2h40" ou "Pronto há 1h20 · baixa automática em 2h40"). Enquanto ninguém aperta, o pedido fica em aberto. Passadas **4 horas** de `progress_updated_at`, o sistema dá baixa sozinho (`progress = 'delivered'`, `progress_auto = 1`), e o painel, a página do cliente e a planilha mostram "Entregue (baixa automática)" ou "Retirado (baixa automática)". O valor gravado é o mesmo (`delivered`) nos dois casos; o rótulo sai do `fulfillment`.
  - Sem Cron novo: a baixa é um `UPDATE orders SET progress = 'delivered', progress_auto = 1, progress_updated_at = progress_updated_at + 4h WHERE progress IN ('out_for_delivery', 'ready_for_pickup') AND progress_updated_at <= agora − 4h`, rodado antes de listar os pedidos do painel, antes do `GET /api/orders/by-code/…`, no "Fechar caixa" e no Cron das 3h que já existe. A hora gravada é a do prazo (saída + 4h), não a hora em que a query rodou.
  - O prazo fica numa constante, `DELIVERY_AUTO_COMPLETE_MS = 4 * 60 * 60 * 1000`, em `cloudflare/orders.mjs`; o painel recebe o valor pela API para calcular o tempo restante.
- **Grátis:** a mudança de etapa abre o `api.whatsapp.com/send` com a mensagem pronta para o cliente (envio manual, como a aprovação hoje). O disparo automático fica para o item 2.
- **Links curtos (pedido do usuário em 15/12/2026).** Cada pedido ganha `orders.public_code`: 10 caracteres aleatórios de `[0-9A-Za-z]` (cerca de 59 bits, gerados com `crypto.getRandomValues` e rejeição para não enviesar), com índice `UNIQUE`; em conflito, gere outro. Com o limite de requisições, adivinhar um código é inviável. Os endereços ficam:
  - acompanhamento: `/p/<código>` (hoje seria `/pages/pedido?id=<uuid>`, com 85 caracteres; passa a ter uns 43);
  - "Para a loja aprovar": `/a/<código>`, que redireciona para `/pages/admin?aprovar=<id>` (exige login, como hoje);
  - PDF: `/r/<código>.<assinatura>`, com a assinatura HMAC do `SESSION_SECRET` sobre `order-receipt:<id>` cortada em 16 caracteres base64url, válido até 7 dias depois da criação do pedido e invalidado no cancelamento, como hoje. **Nunca** use só o código para o PDF: ele tem o endereço do cliente, e o código do acompanhamento é entregue ao cliente;
  - reserve `p`, `a` e `r` em `RESERVED_UNIT_SLUGS` (`cloudflare/units.mjs`) e roteie os três no `worker.mjs` antes do `/<slug>`;
  - pedidos antigos, sem código, continuam com os links longos atuais.
- **Fechar caixa:** "Saiu para entrega" e "Pronto para retirar" fecham como **concluídos**, iguais a "Entregue" e "Retirado", mesmo antes das 4 horas (decisão do usuário em 15/12/2026; é o comportamento de hoje para todo pedido aprovado). A planilha ganha a coluna "Etapa", com "Entregue (baixa automática)" ou "Retirado (baixa automática)" quando for o caso.
- **Pedido apagado pelo "Fechar caixa":** a página mostra "Este pedido já foi concluído" e o botão "Falar com a loja" (a loja fica guardada no `localStorage` junto com o link).

**Fase 1 · Telefone obrigatório e lembrado (P)**
1. Cardápio (`public/script/cardapio.js`, perto da linha 675 e de `submitOrder`, linha ~1698): `#customer-phone` sempre `required`; o aviso "(opcional)" vira obrigatório. Guarde nome, telefone e endereço de entrega em `labolaria-cliente` (`{name, phone, address}`, valendo para todas as lojas) ao enviar, e preencha os campos ao abrir a sacola. Um "Não é você? Limpar" apaga os dados.
2. Worker (`handleCreateOrder`, `cloudflare/orders.mjs`, linha ~313): sem telefone válido, 400 "Informe o WhatsApp.". Hoje só o pedido agendado exige (linha ~362).
3. [privacidade.html](../public/pages/privacidade.html): o site guarda nome, telefone e endereço no aparelho; atualize o texto e a data.
4. Testes: pedido sem telefone dá 400 no Worker; o cardápio preenche os dados guardados e o "Limpar" os apaga.

**Fase 2 · Andamento e página de acompanhamento (M)**
1. **Migration 0018:** `orders.progress TEXT` (`NULL`, `preparing`, `out_for_delivery`, `ready_for_pickup`, `delivered`), `orders.progress_updated_at INTEGER`, `orders.progress_auto INTEGER NOT NULL DEFAULT 0` e `orders.public_code TEXT` com `CREATE UNIQUE INDEX` (vários `NULL` são permitidos). Sem `CHECK`: o Worker valida. O código nasce no `INSERT` do pedido. Backup v6 com as quatro colunas (importa v1 a v5); a importação confere que os códigos não se repetem.
2. **Painel:** `POST /api/admin/orders/<id>/progress {progress}`. Só aceita pedido aprovado, a próxima etapa ou uma adiante (nunca voltar) e etapas do tipo certo (entrega ou retirada). Grava com `UPDATE … WHERE status = 'approved' AND status_updated_at = ?` para não brigar com um cancelamento. No cartão do pedido aprovado (`public/script/admin/orders.js`), o selo da etapa atual e um botão para a próxima ("Iniciar preparo", "Saiu para entrega", "Pronto para retirar", "Entregue"). Em "Saiu para entrega" e em "Pronto para retirar", o botão "Entregue" ou "Retirado" fica em destaque, com o tempo até a baixa automática, atualizado a cada minuto. Depois de clicar, aparece "Avisar cliente no WhatsApp" com a mensagem pronta e o link. Na lista Agendados e no Histórico, o selo também.
3. **API pública:** `GET /api/orders/by-code/<código>`, `no-store`, com limite de requisições. Devolve só número, status, etapa e horários, tipo (entrega ou retirada), data agendada, itens, subtotal, frete, desconto, total e nome e WhatsApp da loja. **Nunca** endereço, telefone nem nome completo do cliente (no máximo o primeiro nome). Pedido inexistente: 404.
4. **Página `/p/<código>`** (o Worker serve `public/pages/pedido.html`; `public/pages/pedido.html` e `public/script/pedido.js`, CSS leve como o da "Loja não encontrada"): linha do tempo das etapas, itens e total, "Falar com a loja". Atualiza a cada 30 s com a aba visível e ao voltar para a aba.
5. **Link para o cliente:** depois de enviar, a sacola mostra "Acompanhe seu pedido" e guarda `{code, unitId, number, createdAt}` em `labolaria-pedidos` (os últimos 10). A mensagem do WhatsApp (`buildWhatsAppUrl`) traz o link curto de aprovação (`/a/`, no lugar do `orderApprovalUrl` atual) e o de acompanhamento; a mensagem de aprovação do painel traz o de acompanhamento; o botão do PDF passa a gerar o `/r/`. O cardápio mostra "Seus pedidos" (os do aparelho que ainda estão em andamento) no topo.
6. **Testes:** o código tem 10 caracteres do alfabeto e é único; `/p/`, `/a/` e `/r/` com código inválido dão 404; `/r/` com assinatura errada, vencida ou de pedido cancelado é recusado; os slugs `p`, `a` e `r` são recusados; a etapa só avança em pedido aprovado e do tipo certo; não volta; cancelar depois de "Em preparo" funciona; a API pública não vaza endereço nem telefone; a baixa automática acontece depois de 4 h (e não antes), grava a hora do prazo e `progress_auto = 1`, vale para entrega e retirada, não mexe em pedido cancelado nem em "Em preparo", e os botões "Entregue" e "Retirado" antes das 4 h gravam `progress_auto = 0`; 404 depois do purge; backup v6; o mock reconhece as queries novas.

**Fase 3 · Mensagem automática (Futuros)**
Depende do item 2 (WhatsApp Cloud API, que tem custo). Com ele pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Telefone obrigatório e etapas da fase 2 já deixam tudo pronto para isso.

**Decidido em 15/12/2026:** o endereço também fica no aparelho; "Saiu para entrega" fecha no caixa como concluído; links curtos; botões "Entregue" e "Retirado" no painel, com baixa automática depois de 4 horas.

### 8. Página do desenvolvedor com a identidade da La Bolaria (P)

**Pedido do usuário (15/12/2026):** a página `/pages/desenvolvedor` ([desenvolvedor.html](../public/pages/desenvolvedor.html)) foge da identidade do site: fundo quase preto (`#0f1712`), grade "tecnológica", fonte Orbitron e brilhos neon. Ficou feia ao lado do Linktree e do cardápio. Refazer com a cara da loja, mantendo o conteúdo.

**Modelo:** a [loja-nao-encontrada.html](../public/pages/loja-nao-encontrada.html), que já tem a identidade num CSS pequeno, sem Tailwind. Copie dela as variáveis e os componentes, sem inventar cores novas.
- Cores: as variáveis do `:root` dela (`--sage #96b08a`, `--sage-light`, `--forest #3d5237`, `--olive #688048`, `--olive-dark #3b4b26`, `--cream #fafbf8`, `--cream-warm #f5eac8`, `--gold #e3b45a`, `--gold-text`). `theme-color` `#96B08A`.
- Fundo: creme com as duas manchas suaves (sálvia no alto à esquerda, dourado embaixo à direita), igual ao `body` dela.
- Fontes: Playfair Display (títulos, itálico na frase final) e Plus Jakarta Sans (texto). **Tire o Orbitron** do `<link>` das fontes.
- Cartão branco (`.card`: `border-radius: 2rem`, sombra verde suave, contorno sálvia) com o logo redondo da La Bolaria no topo (`/src/logo.png`, link para `/`).

**Conteúdo (o mesmo de hoje, reorganizado)**
1. Logo da La Bolaria; selo `.eyebrow` (creme quente, dourado) "Desenvolvido com carinho para a La Bolaria".
2. Título em Playfair: "Camutze Solutions"; abaixo, o texto atual ("Sites e sistemas feitos sob medida… com o apoio dos meus veteranos"), na cor do `.lead`.
3. Três botões em lista, no formato de pílula dos botões do Linktree (LinkedIn, Instagram e E-mail), todos com o mesmo estilo: fundo `--sage-light`, ícone num círculo `--olive-dark` com o desenho em branco, texto `--olive-dark`, seta à direita; no hover, `--olive-dark` com texto branco. Sem as cores das marcas (azul do LinkedIn, gradiente do Instagram), para não quebrar a paleta. Mantenha `target="_blank" rel="noopener noreferrer"`, o `mailto` com assunto e o "Copiar e-mail" (com o script atual).
4. Rodapé como o da "Loja não encontrada": "← Voltar para a La Bolaria" e a frase em itálico "O sabor do carinho em cada fatia.". Sem o botão "Área do franqueado" (a página é do desenvolvedor).
5. Animação: só a subida suave de entrada do cartão; tire o pulso do selo. Respeite `prefers-reduced-motion`.

**Fora do escopo:** a assinatura "desenvolvido por CAMUTZE SOLUTIONS" no rodapé do Linktree e do cardápio (`.dev-signature`, em Orbitron, no `style.css`) continua como está, a não ser que o usuário peça.

**Passos**
1. Reescreva o `<style>` e o `<main>` de `desenvolvedor.html`. O CSS é inline: não há `?v=` para trocar.
2. Mantenha o que o teste "the developer signature opens the developer page…" (`tests/admin-ui.test.mjs`, linha ~2749) confere: os três `href` e `<a href="/">← Voltar para a La Bolaria</a>`. Acrescente ao teste: sem `Orbitron` na página e com `/src/logo.png`.
3. Confira no celular (375 px) e no computador, em modo claro, e o contraste dos textos sobre `--sage-light` e `--cream` (mínimo 4.5:1).
4. `npm test`, commit, push, `npm run deploy:worker` e conferir `https://la.bolaria.workers.dev/pages/desenvolvedor`.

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
