# Guia para agentes

Referência técnica única do projeto. Leia antes de alterar qualquer coisa. Leia também o [TAREFAS.md](./docs/TAREFAS.md), com o que falta fazer e o plano de cada item. Para publicar o projeto em outro domínio ou outra conta da Cloudflare, siga o [IMPLANTACAO.md](./docs/IMPLANTACAO.md); para preparar um computador novo (o da Cléia), o [howInstall.md](./docs/howInstall.md). Responda em português, salvo pedido em outro idioma.

## Regras de trabalho

- **Nunca publique código que não esteja commitado e enviado ao `origin/main`.** `npm run deploy:worker` recusa publicar com a árvore suja. Em 12/12/2026 um código publicado sem commit teve de ser recuperado do bundle da Cloudflare.
- **Fase atual (desde 12/12/2026): o projeto ainda não está em uso real.** O usuário dispensou a confirmação para publicar e para aplicar migrations remotas. Continua obrigatório:
  - commit e push antes do deploy;
  - backup do D1 antes de migration: `npx wrangler d1 export la-bolaria-cardapio --remote --output ~/backups-la-bolaria/<nome>.sql`;
  - conferir a produção depois (`https://la.bolaria.workers.dev`).

  Quando a loja passar a usar o site de verdade, volte a pedir confirmação.
- **Ordem do deploy:**
  - migration que **adiciona** coluna lida pelo código novo: primeiro a migration, depois o deploy;
  - migration que **remove** coluna: primeiro o deploy, depois a migration.

  Aplique migrations com `npm run db:migrate:remote` e nunca reaplique as que já estão aplicadas.
- **Antes de concluir:** `npm test` (`node --test`), `git diff --check`, e revise `git diff` e `git status`.
- **Cache dos arquivos:** alterou CSS ou JS? Incremente o `?v=N` no HTML que carrega o arquivo.
- **Arquivos públicos:** o site publica só a pasta [public/](./public/) (`[assets] directory` no `wrangler.toml`), com os mesmos endereços (`public/css/style.css` → `/css/style.css`). Nada fora dela vai para o ar; não coloque em `public/` nada que não possa ser público.
- **Organização das pastas:**
  - `public/`: o site (HTML, `css/`, `script/`, `src/` com o logo, `pages/`, ícones);
  - `cloudflare/`: o Worker e as migrations;
  - `tests/`: os testes;
  - `scripts/ajuda/`: as capturas de tela da Ajuda (`npm run ajuda:capture`; ver "Arquivos principais");
  - `docs/`: [TAREFAS](./docs/TAREFAS.md) (o que falta), [IMPLANTACAO](./docs/IMPLANTACAO.md) (publicar numa conta nova), [howInstall](./docs/howInstall.md) (preparar um computador novo), [manual.txt](./docs/manual.txt) (manual da loja em texto, o mesmo conteúdo da Ajuda), [ideias](./docs/ideias.md) (caixa de entrada de ideias), `imagens/` (arte da marca, não usada pelo site) e [cardapio.json](./docs/cardapio.json);
  - `docs/cardapio.json` (desde 15/12/2026): só o cardápio (categorias, produtos com as descrições no estilo da marca, e tamanhos), no formato do backup versão 5 (a importação aceita), sem lojas, pedidos, cupons nem descontos. Importá-lo **substitui tudo**, inclusive as lojas;
  - `docs/cardapio-com-fotos.zip` (desde 15/12/2026): o mesmo cardápio, mais as 100 fotos, num ZIP que o painel importa ("Importar banco"). É a única exceção ao `*.zip` do `.gitignore`. Também substitui tudo: as lojas são cadastradas depois, no painel. Se mudar o cardápio, gere os dois de novo a partir de um backup e confira que não entram lojas, pedidos, cupons nem descontos;
  - backups (`.zip` e `.sql`) nunca ficam no repositório, que é **público**: o `.gitignore` recusa `*.zip`. Em 14/12/2026 um ZIP do painel foi commitado por engano em `docs/backup cardapio/` (commit `7927a27`) e depois retirado;
  - na raiz ficam só o `README.md`, este `AGENTS.md` (os agentes o leem automaticamente da raiz) e a configuração.
- **Secrets e cobrança:**
  - nunca grave secrets no código nem na documentação;
  - não configure faturamento nem chaves pagas de Maps;
  - não configure variáveis só pelo painel da Cloudflare, porque `wrangler deploy` as substitui pelos valores do `[vars]`.
- **Produção:**
  - não crie lojas de teste em produção;
  - não reverta alterações que já estavam no worktree.
- **Ao terminar um item:** apague-o do [TAREFAS.md](./docs/TAREFAS.md) (o histórico fica no `git log`) e atualize este arquivo, se o estado ou alguma decisão mudar.

## Decisões de produto

- **Lojas e catálogo:**
  - Lojas e slugs são cadastrados no painel; `/` lista só as lojas existentes.
  - Todas as lojas compartilham categorias, preços e disponibilidade. **Cardápio por loja** (desde 16/12/2026, migration 0020): cada produto aparece em todas as lojas (`products.all_units = 1`, o padrão, que vale também para lojas novas) ou só nas lojas de `product_units`. O `/api/menu` leva `lojas` (lista de ids) só nos produtos restritos, e o cardápio filtra pela loja aberta (`productInUnit`), escondendo categorias vazias; o Worker recusa com 409 o pedido (e o cupom) de produto fora da loja. No painel: "Aparece em" no formulário do produto (`lojas: null` = todas; lista, mesmo vazia, = só nestas; sem o campo, não muda), botões de loja acima da lista (`labolaria-product-unit-filter`), selo "Só em …" ou "Não aparece em nenhuma loja", coluna "Lojas (só leitura)" na planilha de preços e, no formulário do desconto automático, a busca mostra só os produtos da loja escolhida. Apagar uma loja limpa o `product_units` dela e avisa dos produtos que ficariam sem loja.
  - Links e configurações são próprios de cada loja.
- **Linktree e cardápio:**
  - O Linktree é um template único e abre o cardápio com `?unidade=<id da loja>`.
  - O cardápio **não tem seletor de loja**. Sem loja válida, ele usa a única loja cadastrada ou manda para `/`.
  - Botões públicos sem URL ficam ocultos.
- **Pedidos:**
  - O WhatsApp do cliente é obrigatório em todo pedido (desde 15/12/2026; antes só no agendado). O Worker recusa com 400 "Informe o seu WhatsApp com DDD para registrar o pedido.".
  - Depois de um pedido registrado, o cardápio guarda nome, WhatsApp e endereço de entrega no aparelho (`localStorage`, chave `labolaria-cliente`, valendo para todas as lojas) e preenche os campos vazios ao abrir a sacola (`fillSavedCustomer`). Pedido de retirada mantém o endereço guardado antes. "Não é você? Limpar" (`#customer-forget`) apaga tudo. A [política de privacidade](./public/pages/privacidade.html) descreve isso.
  - Aprovar ou rejeitar é sempre decisão humana explícita.
  - **Lançar pedido** (desde 16/12/2026, migration 0022, `orders.source` = `site` ou `painel`), para pedidos de telefone, Instagram ou balcão. **Acontece no cardápio** (pedido da loja, 16/12/2026): o botão "➕ Lançar pedido" da aba Pedidos ([public/script/admin/manual-order.js](./public/script/admin/manual-order.js)) só abre o cardápio da loja numa aba nova (com várias lojas, escolhe-se a loja). No cardápio, se o `localStorage` tem a sessão do painel (`labolaria-admin-token`) e `GET /api/admin/session` a aceita, a sacola mostra "✍️ Lançar pedido" (`#bag-launch`) ao lado de "Enviar", o aviso `#admin-launch-note` e, na entrega, "🔐 Frete deste pedido" (`#admin-delivery-fee`; vazio = frete grátis da promoção ou frete fixo da loja; sem nenhum dos dois, é obrigatório). `launchOrder` (em `cardapio.js`) confirma, envia com `Authorization` e mostra `#launch-result` com "📲 Avisar cliente" (mensagem com total e link `/p/`) e "Ver no painel". Nesse modo o cardápio **não guarda nem preenche** os dados do cliente (`loadSavedCustomer` devolve null) e limpa os campos depois. `POST /api/admin/orders` usa as mesmas funções do cardápio (`prepareOrder` e `insertOrder` em `orders.mjs`: preço do catálogo, promoções, cupom, produtos da loja, dias de funcionamento, antecedência e vaga no `INSERT` condicional; sem limite de requisições) e grava o pedido **já aprovado** (lançar é a decisão humana): o mesmo `batch` conta o uso do cupom e os mais vendidos, e a encomenda vai ao Google Agenda. Na entrega, o corpo leva o frete (`deliveryFeeCents`, 0 = grátis), exceto com a promoção de frete grátis no ar, que vale sempre. O cartão mostra "✍️ Lançado no painel" e a planilha do fechamento tem a coluna "Origem".
  - Abrir o link "Para a loja aprovar" (`/a/<código>`, que redireciona para `/pages/admin?aprovar=<id>`) com a conta Google vinculada conta como decisão humana. Retirada é aprovada na hora. Entrega com frete fixo também; sem frete fixo, abre o pedido pedindo o frete, que pode ser um valor ou "frete grátis".
  - **Frete fixo por loja** (desde 16/12/2026, migration 0019, `units.delivery_fee_cents`, de 0 a 50000; `NULL` = a combinar): editado no cartão da loja ("Frete fixo (R$)"). O Worker grava o valor no pedido de entrega ao criá-lo e a aprovação usa esse valor, ignorando o do corpo. No cardápio, a linha "🚚 Frete" e o "Total" aparecem só com Entrega escolhida e um endereço com ao menos 8 caracteres e um número (`deliveryAddressReady`); a mensagem do WhatsApp traz o frete e o "Total com frete". Não há conferência de bairro nem de distância.
  - A referência de 7 km é só orientação para a loja conferir; não há cálculo de distância nem recusa automática.
- **Dias de funcionamento:**
  - Cada loja marca os dias da semana em que funciona (sem horário de abertura ou fechamento). A configuração é o `closedWeekdays` da agenda, mais as datas bloqueadas, e vale para pedidos imediatos e agendados, mesmo com a agenda desligada.
  - Hoje fechado: o cardápio mostra, antes de qualquer produto, o banner "Hoje não abrimos" (`#unit-closed-banner`) e o selo "Fechado hoje" no cabeçalho; a sacola repete o aviso e esconde "O quanto antes". Com a agenda ligada, o banner explica que só dá para agendar e o botão "Montar pedido agendado" desliza até o começo do cardápio (sem abrir a sacola); com a agenda desligada, não promete agendamento e oferece "Falar com a loja". Os três leem o mesmo estado (`unitAvailabilityState` em `public/script/cardapio.js`), reavaliado ao voltar à aba e a cada minuto. O Worker recusa com 409 o pedido imediato feito em dia fechado.
  - Loja que nunca salvou a agenda funciona todos os dias (padrão `closedWeekdays: []` desde 13/12/2026; antes era o domingo fechado).
- **Pedidos agendados (encomendas):**
  - Cada loja liga ou desliga a própria agenda no painel; o padrão é desligada.
  - O cliente escolhe "O quanto antes" ou "Agendar" (dia e faixa com vaga).
  - Produto "sob encomenda" obriga o agendamento. A antecedência exigida é a maior entre a da loja e a dos itens.
  - Google Agenda: com a conta Google conectada no painel, o evento é criado ao aprovar (ver "Google Drive e Agenda" abaixo); sem ela, fica o link gratuito "Adicionar ao Google Agenda".
- **Cupons de desconto** (desde 14/12/2026):
  - Cadastrados na aba "Cupons" do painel: código (letras maiúsculas, números, `-` e `_`, de 3 a 24 caracteres; o código não muda depois de criado), desconto em % (1 a 100) ou valor fixo, pedido mínimo opcional, loja (ou todas) e expiração por data e hora, por número de usos, pelas duas ou por nenhuma. Também dá para pausar, reativar e excluir.
  - O cliente aplica o cupom na sacola ("Tem um cupom?"). O Worker confere tudo de novo ao criar o pedido, com o subtotal recalculado do catálogo; o desconto incide só sobre os produtos, nunca sobre o frete, e nunca passa do subtotal.
  - **Contagem:** pedido pendente **reserva** o uso (conta para o limite, mas não para `used_count`); aprovar soma 1 em `used_count`; rejeitar libera a reserva sem contar; cancelar um pedido aprovado devolve o uso. A reserva entra no mesmo `INSERT … SELECT … WHERE` da vaga da agenda, então dois pedidos no último uso dão um 201 e um 409.
  - Pedido com cupom recusado pelo Worker volta com 409 e `coupon: 'invalid'`; o cardápio tira o cupom e pede para conferir o total.
  - O desconto aparece na mensagem do WhatsApp, no cartão do pedido, na mensagem de aprovação, no PDF, no Google Agenda e na planilha do fechamento (colunas "Cupom" e "Desconto do cupom", mais o total no Resumo).
  - **Link que já aplica o cupom:** `/pages/cardapio?unidade=<id>&cupom=CODIGO` (botão "🔗 Link" no cupom; com várias lojas, escolhe-se a loja). O Linktree repassa `/<slug>?cupom=CODIGO` ao botão do cardápio. O cardápio tira o código do endereço, guarda por loja (`labolaria-<loja>:sacola:cupom-link`), mostra o aviso "Cupom … guardado!" e aplica sozinho quando a sacola tiver produtos (o Worker precisa dos itens para conferir o mínimo).
- **Descontos automáticos (promoções)** (desde 14/12/2026):
  - Ficam na aba "Cupons", no seletor "🏷️ Descontos". Sem código: valem sozinhos para **produtos escolhidos ou a loja toda**, numa loja ou em todas, com começo e fim opcionais e dias da semana (todos marcados = todos os dias).
  - Desconto em % ou em R$ por unidade, em cada tamanho. Se dois valem para o mesmo item, fica **o maior** (não somam). O cupom incide depois, sobre o subtotal já com a promoção. Cupom e desconto nunca mexem no frete.
  - **Frete grátis** (desde 16/12/2026, migration 0023): `discount_type = 'free_shipping'`, `discount_value = 0`, sem produtos, com `min_subtotal_cents` (padrão 0 = qualquer pedido). Vale na entrega, na loja e nos dias dela, quando o subtotal dos produtos (com as promoções, antes do cupom) chega ao mínimo; entre várias, a de menor mínimo (`freeShippingPromotion` no Worker, `freeShippingFor` no cardápio: mantenha iguais). O Worker grava `delivery_fee_cents = 0` ao criar o pedido (também pelo painel, ignorando o frete do corpo) e devolve `freeShippingPromotion` (o nome), que vai na mensagem do WhatsApp; nada novo é guardado no pedido. No cardápio: cartão `.promo-card--shipping` na faixa "Ofertas de hoje" (abre a sacola), "Frete grátis" na linha do frete e "Faltam R$ X em produtos para o frete grátis" na nota da entrega. Não entra no filtro "Promoções" nem no preço dos produtos (`livePromotions` só traz as de preço; `liveAllPromotions` traz todas).
  - No cardápio: faixa "Ofertas de hoje" (`#promo-strip`), filtro "Promoções" (categoria virtual `promocoes`, só quando há desconto no ar), etiqueta pendurada na foto (`.promo-tag`), preço riscado no cartão, nos tamanhos e na sacola, e a linha "Você já economiza …". A mensagem do WhatsApp risca o preço de tabela (`~R$ 25,00~`).
  - O Worker refaz a conta ao registrar o pedido; o item guarda `unitPriceCents` com desconto, `listPriceCents` e o nome da promoção (`promotion`). O subtotal do pedido já vem com o desconto.
- **Google Drive e Agenda** (desde 14/12/2026, opcional; configuração no passo 11 do [IMPLANTACAO.md](./docs/IMPLANTACAO.md)):
  - Conecta-se uma vez em "Lojas e backup", **só com a conta Google vinculada ao painel**. Escopos `drive.file` (só os arquivos que o site cria) e `calendar.events`.
  - **Agenda:** aprovar uma encomenda (pedido com data) cria o evento na agenda principal; cancelar o apaga. Pode ser desligado no painel. Uma falha não desfaz a decisão: fica em `orders.calendar_sync_error`, e o cartão do pedido mostra "Agenda falhou · tentar de novo". O link manual "Adicionar ao Google Agenda" continua quando não há evento.
  - **Backup no Drive** (refeito em 15/12/2026 para caber no plano grátis), na pasta "La Bolaria · Backups":
    - "Fazer backup agora": o navegador monta o mesmo ZIP do "Exportar banco" e o envia direto ao Drive;
    - automático, às 3h: nos dias escolhidos (padrão: segunda e quinta), os dados em `la-bolaria-dados-<data>-<hora>.json`; todo dia, as fotos que faltam na subpasta "fotos", no máximo 15 por vez;
    - ficam os **2 mais recentes** de cada tipo (ZIP e dados); os antigos vão para a lixeira do Drive. As fotos não giram;
    - para restaurar um automático, baixa-se a pasta inteira no Drive (ele gera um ZIP) e importa-se esse ZIP no painel: a importação pega o `la-bolaria-dados-….json` mais recente e acha as fotos pelo nome do arquivo.
  - **Fechamento de caixa no Drive** (desde 16/12/2026): cada "Fechar caixa" salva também a planilha em `Fechamento caixa/<ano>/<mês>/fechamento_caixa_<dia>_<hora><minuto>.xlsx` (ex.: `Fechamento caixa › 2026 › 12 - dezembro › fechamento_caixa_16_1432.xlsx`, data de Brasília), na raiz do Drive. Essas planilhas não giram. Um fechamento no mesmo minuto ganha `_2`, `_3`…
- **Conexão Google em produção** (16/12/2026): conta `labolariahauer@gmail.com`, cliente OAuth "Painel" (`654111692373-db36…`, projeto `la-bolaria-517803`). A chave secreta foi trocada em 16/12/2026 (a anterior dava `invalid_client`); o Google aceita no máximo duas chaves por cliente, contando as desativadas.
- **Planilha do cardápio** (desde 14/12/2026), na aba Cardápio, "📊 Preços pela planilha":
  - "Baixar planilha" gera um .xlsx com Categoria, Produto, Tamanho, Preço, Disponível e "Código (não altere)" (`produto` ou `produto|tamanho`), mais a aba "Como usar". Produto com tamanhos tem a linha "Todos os tamanhos", que só liga ou desliga o produto inteiro.
  - "Importar planilha" aceita .xlsx ou .csv (`;`, `,` ou tabulação). Casa pelo código; sem ele, pelo nome do produto e do tamanho (sem acento nem caixa). Linhas que não batem com o cardápio, repetidas ou com valor inválido são **ignoradas** e listadas. Só muda preço e disponibilidade; produtos novos continuam sendo cadastrados no painel.
  - Nada muda antes da revisão "de → para" e do "OK". Preço que muda 30% ou mais (ou vai a R$ 0,00) pede ainda que se digite APLICAR.
  - `POST /api/admin/catalog/prices {changes:[{productId, variantId?, priceCents?, available?}]}` (até 2000) aplica tudo num `batch`; produto ou tamanho que sumiu dá 409 e nada é aplicado. O preço "a partir de" do produto segue o menor tamanho.
- **Fechar caixa:** o painel baixa uma planilha do Excel (.xlsx), salva uma cópia no Google Drive (se conectado) e **depois apaga do banco** os pedidos fechados; a planilha passa a ser o registro deles. Pendentes nunca são tocados, nem encomendas aprovadas para depois de hoje (elas fecham no caixa do dia delas ou depois).
- **Apagar loja:** apaga também todos os pedidos dela e os cupons e descontos só daquela loja. Só acontece depois de digitar o nome e de uma segunda confirmação com a contagem de pedidos (`?pedidos=apagar`). Sugira um backup antes.
- **Fora do escopo:** pagamento online.

## Arquitetura e estado

**Infraestrutura**
- **Conta Cloudflare da La Bolaria desde 15/12/2026** (`account_id` `1482d512…`, conta "Labolariahauer@gmail.com's Account"), no endereço gratuito `https://la.bolaria.workers.dev`, sem domínio próprio por enquanto. O que ainda falta nessa publicação (Google, importar os dados da conta antiga) está no [TAREFAS.md](./docs/TAREFAS.md).
- Worker `la` (o nome vira a primeira parte do endereço `la.bolaria.workers.dev`; até 15/12/2026 era `link-tree-cleia`); D1 e R2 `la-bolaria-cardapio` (bindings em [wrangler.toml](./wrangler.toml)).
- Migrations **0001 a 0027**, todas aplicadas na produção (a 0025, a 0026 e a 0027 em 17/12/2026); a próxima é a 0028. Um banco novo recebe todas com `npm run db:migrate:remote`. Destaques: a 0014 cria o agendamento; a 0015 cria `coupons` e as colunas `orders.coupon_code` e `discount_cents`; a 0016 cria `promotions`; a 0017 cria `google_connection`; a 0018, aplicada em 15/12/2026, cria `orders.progress`, `progress_updated_at`, `progress_auto` e `public_code`; a 0019 cria `units.delivery_fee_cents`; a 0020, `products.all_units` e `product_units`; a 0021, `product_sales`; a 0022, `orders.source`; a 0023 refaz `promotions` para aceitar `free_shipping` e cria `min_subtotal_cents`; a 0024 grava o aviso da inauguração da Hauer em `admin_settings.site_notice`; as seis aplicadas em 16/12/2026); a 0025 cria `units.review_url`; a 0026, `units.link_order`; a 0027, `revoked_sessions` (sessões encerradas pelo "Sair").
- Cron `0 6 * * *` (3h em Brasília) no `wrangler.toml`: `scheduled()` do Worker chama `runScheduledBackup` e `completeStaleProgress`.
- Os arquivos estáticos não passam pelo Worker (`run_worker_first` com exclusões no `wrangler.toml`).
- `/api/menu` fica 60 s no cache de borda e chega ao navegador com `no-cache`, porque um Browser Cache TTL da zona (a conta antiga tinha um de 4 h) sobrescreveria um `max-age=0`.
- Toda alteração administrativa no catálogo, nas lojas ou no backup invalida o cache do POP atual. Nos outros POPs a mudança pode levar até 60 s para aparecer.

**Login e sessão**
- Login só pelo Google Identity Services. `ADMIN_GOOGLE_EMAIL` autoriza o primeiro vínculo, e o `sub` da conta fica salvo em `admin_google_account`.
- O único lugar de login é o painel (`/pages/admin`): sem sessão, ele mostra o cartão "Seja bem-vinda, Cléia Kochem" (`#login-panel`) com o botão do Google. O cartão começa escondido e só aparece depois de confirmar que não há sessão (assim não pisca).
- Com sessão, o painel tem uma tela de espera (`#standby`, em `core.js`) com a mesma saudação: aparece ao abrir o painel (menos pelo link `?aprovar=`) e depois de 20 minutos sem uso (`STANDBY_IDLE_MS`), e some com mouse, toque, roda ou tecla. O clique que a dispensa não aciona nada embaixo. A saudação fica guardada no `localStorage` (`labolaria-welcome`). O link de aprovação (`?aprovar=<id>`) funciona depois do login, ali mesmo.
- A saudação e o nome do cartão são editáveis na aba "Lojas e backup" ("Boas-vindas do painel"). Ficam nas chaves `manager_greeting` e `manager_name` da tabela `admin_settings`, que o backup já inclui; sem elas, o padrão é "Seja bem-vinda, Cléia Kochem". São públicos: `GET /api/auth/google/config` os devolve junto com o `clientId`, e `PUT /api/admin/settings` os grava (até 60 caracteres cada).
- A página inicial (`/`) é institucional, sem login: título "La Bolaria Curitiba", apresenta as lojas franqueadas, com os botões "Site oficial La Bolaria" e "Área do franqueado" (`/pages/admin`) e a lista de lojas. O rodapé de todas as páginas públicas (Linktree, cardápio, página inicial e "Loja não encontrada") tem o botão "Área do franqueado" (classe `.admin-access`, com cadeado) para `/pages/admin`.
- Sessão de 12 horas, assinada com `SESSION_SECRET` (secret, mínimo de 32 caracteres), com um `jti` aleatório (desde 17/12/2026; token sem `jti` ou com `exp` inválido é recusado). O token fica no `localStorage` e vale em todas as abas. "Sair" chama `POST /api/admin/logout`, que grava o `jti` em `revoked_sessions` até o token vencer (o `handleAdmin` confere a lista), e apaga o token.
- `GOOGLE_CLIENT_ID` e `ADMIN_GOOGLE_EMAIL` ficam no `[vars]` do `wrangler.toml`. Não há senha local.
- `GOOGLE_CLIENT_SECRET` (secret, opcional) só serve à conexão do Drive e da Agenda; sem ele, essa parte fica desligada e o login continua igual.

**Segurança** (auditoria de 17/12/2026: [docs/SEGURANCA.md](./docs/SEGURANCA.md), com o que foi achado, corrigido e mantido)
- Cabeçalhos de segurança e CSP em [cloudflare/security-headers.mjs](./cloudflare/security-headers.mjs): o Worker aplica em toda resposta dele (`withSecurityHeaders`; a CSP só no HTML) e [public/_headers](./public/_headers) aplica nos arquivos estáticos. O `_headers` é **gerado**: depois de mudar o `security-headers.mjs`, rode `node -e "import('./cloudflare/security-headers.mjs').then(m=>require('fs').writeFileSync('public/_headers', m.headersFile()))"` (há teste que compara).
- A CSP não aceita script inline sem hash: **mudou um `<script>` inline de um HTML? Atualize o hash em `INLINE_SCRIPT_HASHES`** (o teste "S2/S3" acusa e mostra qual). Nada de `onclick=` nem `javascript:`; scripts externos só os da pasta `public/script/vendor/` e o do login do Google.
- Tailwind (`vendor/tailwind-3.4.17.js`) e Lucide (`vendor/lucide-0.468.0.min.js`) ficam no próprio site, não em CDN.
- Texto do cadastro entra no HTML só por `escapeHtml`/`escapeAdminHtml` (escapam também `"` e `'`) ou `textContent`.

**Catálogo** ([cloudflare/catalog.mjs](./cloudflare/catalog.mjs))
- Vem 100% do cadastro, sem nada fixo no código. Produto sem foto mostra o ícone e a cor da categoria.
- Fotos JPG, PNG ou WebP de até 5 MB são convertidas para WebP no painel; o R2 guarda só WebP.
- Cada produto aceita até 10 tamanhos (`product_variants`), cada um com preço e disponibilidade. No cardápio, o tamanho "Médio" (ou "Média") já vem marcado quando está disponível; sem ele, o primeiro disponível (`selectedSize`). Com tamanhos, `products.price_cents` guarda o menor preço. A sacola usa a chave `produto|tamanho`.

**Barra de busca flutuante (cardápio)**
- A `section[aria-label="Buscar e filtrar"]` (`.filters-bar`) tem `data-compact`. Rolando para baixo com a barra presa, depois de 24 px, as categorias somem e a busca vira uma pílula de vidro (`backdrop-filter`). Rolando 24 px para cima, ou com a barra ainda no lugar dela, as categorias voltam (`nextCompactState`).
- A altura da barra **não muda** (só opacidade e `visibility`): recolher de verdade faria a página pular. No modo compacto, a faixa ignora cliques fora da pílula e o `#chips` fica `inert`.
- `holdFiltersOpen()` segura as categorias visíveis durante a rolagem feita pelo site (`selectCategoria`, `startScheduledOrder`).
- No celular (até 767 px), no modo compacto a busca vira `position: fixed` embaixo, perto do polegar. O cabeçalho inteiro (`.site-header`, com logo e selo) sobe e some só com `transform`, sem mudar a altura; o carrinho do cabeçalho (`.header-bag`) some junto, aparece o `#dock-bag` redondo acima da busca e a barra "itens no pedido" (`#bag-bar`) se recolhe. Ao rolar 24 px para cima (desde 17/12/2026, pedido do usuário), a busca **continua embaixo**: `nextCompactState` com `mobile: true` mantém o `compact` e liga o `peek` (`data-peek` na barra), que traz de volta só o cabeçalho e o carrinho dele, e esconde o `#dock-bag`; a barra "itens no pedido" continua recolhida (ficaria por cima da busca). A busca só volta para cima ao tocar nela (`focus` → `holdFiltersOpen`), quando a barra volta ao lugar dela no começo do cardápio (`!stuck`) ou numa rolagem feita pelo site (`held`); então `data-returning` anima a volta. O `.filters-search-slot` guarda a altura para a página não pular. No computador, rolar para cima continua trazendo as categorias.
- Para desfazer só o vidro, apague as regras `#search` do bloco "barra de busca flutuante" no `style.css`.

**Grade do cardápio no celular** (desde 17/12/2026, pedido do usuário)
- `#grid` tem 2 colunas desde o celular (`grid-cols-2`; 3 a partir de `lg`). Abaixo de 640 px, o card fica compacto só pelo CSS (bloco "Cardápio em 2 colunas no celular" do `style.css`): foto quadrada, nome em até 2 linhas, sem categoria, descrição, linha da promoção nem botões de tamanho. Produto com tamanhos (`menu-card--sizes`) troca preço e "Adicionar" por "a partir de" (`fromPriceHtml`, menor preço disponível com desconto) e "Escolher" (`data-expand`, abre a janela do produto). Sem tamanhos, "Adicionar" e a quantidade ocupam a largura do card. De 640 px em diante, o card completo de antes.
- `style.css` começa com `[hidden] { display: none !important; }`: sem isso, a classe `flex` do Tailwind vencia o atributo `hidden` e o "Lançar pedido" aparecia para o cliente (corrigido em 17/12/2026).

**Detalhes do produto (cardápio)**
- O card mostra a descrição em até 3 linhas. O botão "Expandir" na foto (ou a própria foto) abre o `<dialog id="product-detail">`: tela cheia no celular, foto e texto lado a lado no computador, com descrição inteira, tamanhos, preço e botão de adicionar.
- A janela usa os mesmos `data-sizes`, `data-price` e `data-action` do card; `updateCardAction` atualiza todas as cópias. Abrir faz `history.pushState`, então o "voltar" do celular só fecha a janela.
- A janela (`showModal`) cobre a barra "itens no pedido" e o carrinho da página, por isso tem o próprio carrinho flutuante (`#product-detail-bag`, desde 16/12/2026, pedido da loja): botão redondo fixo no canto direito de baixo, no celular e no computador, sempre visível, com a contagem `[data-bag-count]` atualizada no `renderBag`. O clique fecha a janela e abre a sacola.

**Lojas** ([cloudflare/units.mjs](./cloudflare/units.mjs))
- Cada loja tem WhatsApp, links, até 20 botões personalizados e um endereço de origem opcional para a rota.
- `units.ifood_url` é o botão iFood da loja.
- `units.link_order` (migration 0026, desde 17/12/2026, pedido do usuário): ordem dos botões do Linktree, JSON com as chaves `menu`, `location`, `99`, `ifood`, `yooga`, `instagram`, `facebook`, `review` e `custom-<posição>` (`validLinkOrder` em `units.mjs`: até 28, sem repetir). `/api/menu` leva `linkOrder`; `orderLinks` (`links.js`) e `initialLinkOrder` (`core.js`) usam a mesma regra: primeiro a ordem salva, depois o que faltar na ordem padrão. No painel, a seção "Ordem dos botões no Linktree" do cartão da loja (setas ↑↓; os botões personalizados entram e saem da lista junto com as linhas deles, por `data-custom-uid`) substituiu as setas que só os personalizados tinham.
- `units.review_url` (migration 0025, desde 17/12/2026; `''` = oculto): link de "Pedir avaliações" do Perfil da Empresa no Google (`https://g.page/r/…/review`), campo "Avaliação no Google" no cartão da loja. Vira o botão "⭐ Avalie a gente no Google" no Linktree (`reviewUrl` no `/api/menu`) e o cartão "Gostou?" na página `/p/` depois de entregue ou retirado (`reviewUrl` em `pedido.js`, só `https://`; vem em `unit.reviewUrl` da API pública).

**Pedidos** ([cloudflare/orders.mjs](./cloudflare/orders.mjs))
- **Criação (`POST /api/orders`):**
  - tem limite de requisições;
  - o subtotal é recalculado no Worker a partir do catálogo;
  - o endereço é texto livre;
  - o pedido nasce `pending`;
  - o link de rota do Google Maps é gratuito e não precisa de chave.
- **Número exibido:** DDMMHHMMSS do `created_at` no horário de Brasília (`formatOrderNumber`). O UUID continua sendo a chave.
- **Painel (`GET /api/admin/orders?view=pending|active|scheduled|history`):**
  - `active` ("Em andamento") lista aprovados sem `closed_at`, ainda não entregues nem retirados, de hoje ou sem data; aprovar leva o pedido para ela;
  - `scheduled` lista pendentes e aprovados com data de hoje em diante, na ordem da agenda (data, faixa, chegada);
  - `POST …/<id>/approve|reject|cancel`;
  - a aprovação de entrega exige `deliveryFeeCents`, que pode ser 0.
- **PDF térmico de 80 mm** ([cloudflare/order-receipt.mjs](./cloudflare/order-receipt.mjs)):
  - PDF 1.4 feito à mão, com logo ASCII, número com `#`, faixas pretas e valores à direita;
  - na entrega, um QR code com a rota só com destino (`deliveryRouteUrl`, via `qrcode-generator`);
  - link curto `/r/<código>.<assinatura>` (HMAC-SHA256 do `SESSION_SECRET` sobre `order-receipt:<id>`, 16 caracteres base64url, conferida em tempo constante), válido até 7 dias depois da aprovação ou, se agendado, da data marcada (`shortReceiptExpiresAt`). Nunca sirva o PDF só pelo código: ele tem o endereço, e o código vai para o cliente;
  - pedidos sem `public_code` (anteriores à 0018) usam o link longo antigo (`?token=`, 7 dias). Cancelar o pedido invalida os dois.
- **Acompanhamento do pedido** ([cloudflare/order-tracking.mjs](./cloudflare/order-tracking.mjs), migration 0018, desde 15/12/2026):
  - cada pedido nasce com `public_code`: 10 caracteres de `[0-9A-Za-z]`, aleatórios (rejeição para não enviesar), com índice `UNIQUE`;
  - links curtos, roteados no `worker.mjs` antes do `/<slug>` (`p`, `a` e `r` estão em `RESERVED_UNIT_SLUGS`): `/p/<código>` serve `public/pages/pedido.html`; `/a/<código>` redireciona para o link de aprovação; `/r/…` é o PDF;
  - etapas em `orders.progress` (o `status` e a `CHECK` dele não mudam; só existe com `status = 'approved'`): entrega `preparing → out_for_delivery → delivered`; retirada `preparing → ready_for_pickup → delivered`. Pode pular, nunca voltar. `POST /api/admin/orders/<id>/progress {progress}` grava com `WHERE status = 'approved' AND status_updated_at = ?` para não brigar com um cancelamento;
  - **baixa automática:** 4 horas (`DELIVERY_AUTO_COMPLETE_MS`) depois de "Saiu para entrega" ou "Pronto para retirar", `completeStaleProgress` grava `delivered` com `progress_auto = 1` e a hora do prazo (não a da query). Roda antes das listas do painel, da API pública, do `progress`, do "Fechar caixa" e no Cron. Sem Cron novo;
  - `GET /api/orders/by-code/<código>` (público, `no-store`) devolve só o necessário (`publicOrderView`): primeiro nome, itens, valores, etapas, horários e nome e WhatsApp da loja. **Nunca** endereço, telefone, observações nem nome completo. O limite (`order_rate_limits`, escopo `track:`, 30 em 15 min) conta só os códigos que não existem. Pedido apagado pelo fechamento dá 404;
  - página do cliente ([public/pages/pedido.html](./public/pages/pedido.html) e [public/script/pedido.js](./public/script/pedido.js)): linha do tempo, itens, total, "Falar com a loja" e, depois de entregue ou retirado, o cartão de avaliação no Google (se a loja tiver o link); atualiza a cada 60 s com a aba visível e para quando o pedido termina;
  - no cardápio, depois de registrar o pedido, a mensagem do WhatsApp leva o `/a/` e o `/p/`, e o aparelho guarda os últimos 10 pedidos em `labolaria-pedidos` (código, número, loja). A faixa "📦 Acompanhe seu pedido" (`#order-tracking-banner`) mostra o último pedido daquela loja nas últimas 12 h, sem consultar a API, e pode ser fechada;
  - no painel, a lista "Em andamento" tem os botões da próxima etapa, "Entregue" ou "Retirado" com o tempo até a baixa automática (atualizado a cada minuto) e "📲 Avisar cliente" com a mensagem pronta e o link `/p/` (envio manual). A mensagem de aprovação também leva o link. Agendados e Histórico mostram só o selo da etapa;
  - "Fechar caixa": "Saiu para entrega" e "Pronto para retirar" fecham como concluídos, mesmo antes das 4 h (decisão do usuário). A planilha tem a coluna "Etapa".
- **Fechar caixa**, em duas etapas:
  1. `POST /api/admin/orders/close` marca todos os pedidos decididos com o mesmo `closed_at` e os devolve.
  2. O painel gera a planilha, baixa, envia a mesma planilha ao Drive (`POST /api/admin/orders/close/drive?closedAt=<ms>`, corpo .xlsx até 5 MB; ver "Google Drive e Agenda") e chama `POST /api/admin/orders/purge {closedAt}`, que apaga esses pedidos.

  Se a limpeza falhar, os pedidos entram de novo no próximo fechamento. Uma falha no Drive **não** impede a limpeza (a planilha já foi baixada): o aviso sai como erro e manda guardar o arquivo. Sem o Google conectado, a rota responde `{ saved: false }` e o aviso não fala do Drive.

  A planilha (`closingWorkbookSheets` em `orders.js`, gravada por `buildXlsx` em `sheets.js`) tem 4 abas:
  - **Resumo:** "La Bolaria — <loja> — Fechamento de caixa", a pessoa do caixa (perguntada e lembrada no `localStorage`; não vai para o D1), as contagens e os valores dos aprovados (subtotal, economia com promoções, cupons, frete, total e ticket médio);
  - **Pedidos:** um por linha, com cabeçalho fixo e filtro, data de verdade, valores em R$ como números, WhatsApp formatado como texto, "Agendado para" e "Entra no caixa";
  - **Itens:** um produto por linha (preço, preço de tabela e promoção);
  - **Produtos:** quanto saiu de cada produto e tamanho nos aprovados.

  Textos vão como strings inline: o Excel não executa fórmulas vindas do cliente.
- **Agendamento** ([cloudflare/schedule.mjs](./cloudflare/schedule.mjs), migration 0014):
  - colunas `orders.scheduled_date` (`AAAA-MM-DD`, Brasília) e `scheduled_slot` (`HH-HH`); `products.made_to_order` e `lead_time_hours`; `units.schedule_config` (JSON; `{}` = padrão desligado). `calendar_event_id` e `calendar_sync_error` guardam o evento do Google Agenda e a última falha;
  - `GET /api/units/<id>/agenda?itens=a,b` devolve os dias e faixas com vagas (sem cache). `GET|PUT /api/admin/units/<id>/agenda` lê e salva a configuração completa, com os limites;
  - a vaga é garantida no próprio `INSERT … SELECT … WHERE (contagem) < limite`: dois pedidos na última vaga dão um 201 e um 409. Pedidos rejeitados e cancelados liberam a vaga;
  - a data agendada aparece na mensagem do cliente, na mensagem de aprovação, no PDF (faixa "AGENDADO"), na planilha do fechamento e no link do Google Agenda (`ctz=America/Sao_Paulo`).
  - cuidados:
    - toda data do Worker passa por `brasiliaToday` e `slotStartEpoch`; nunca use `new Date().getDate()`;
    - "a loja funciona nesta data?" é sempre `isOpenDay` (agendamento e pedido imediato); no cardápio, `isUnitOpenToday` calcula o dia em `America/Sao_Paulo`;
    - não conte as vagas numa query e grave em outra: use o `INSERT` condicional;
    - remover uma faixa ou bloquear uma data não cancela pedidos já marcados; o rótulo cai para o id da faixa;
    - a regra do fechamento tem teste próprio (T12 em `tests/cloudflare-worker.test.mjs`); um erro ali apaga encomendas futuras.
- **Cupons** ([cloudflare/coupons.mjs](./cloudflare/coupons.mjs), migration 0015):
  - `POST /api/coupons/validate {code, unitId, items}` (público, limite de tentativas próprio, separado do de pedidos) devolve o cupom, o desconto e quanto falta para o mínimo;
  - `GET|POST /api/admin/coupons`, `PUT|DELETE /api/admin/coupons/<id>`; a lista traz `pendingCount` e `status` (`active`, `paused`, `expired`, `exhausted`);
  - a reserva é a condição `COUPON_RESERVATION_SQL` (usos aprovados + pendentes < limite) dentro do `INSERT` do pedido; aprovar e cancelar usam `env.DB.batch` com o `UPDATE coupons` condicionado ao `status_updated_at` do pedido, para nunca contar duas vezes;
  - excluir um cupom não mexe nos pedidos: eles guardam `coupon_code` e `discount_cents`.
- **Descontos automáticos** ([cloudflare/promotions.mjs](./cloudflare/promotions.mjs), migration 0016):
  - `/api/menu` traz `promotions` (ativas e não encerradas, sem o campo `active`); o cardápio decide quais estão no ar (`promotionLive`, dia da semana em `America/Sao_Paulo`) e reavalia a cada minuto (`refreshPromotions`). Por causa do cache de 60 s, o preço do cardápio pode atrasar até 1 minuto; vale o do Worker (`getOrderProducts` chama `bestPromotion`), e o cardápio avisa se o valor mudou;
  - a conta existe em dois lugares, `promotionUnitPrice` no Worker e no `cardapio.js` (como `couponDiscountCents`, do cupom): mantenha iguais. O teste "promotion and coupon math in the menu are the same as in the Worker" compara as duas versões;
  - `GET|POST /api/admin/promotions`, `PUT|DELETE /api/admin/promotions/<id>`; toda alteração invalida o cache do cardápio. A lista traz `status`: `live`, `scheduled`, `off-day`, `paused` ou `ended`;
  - produtos apagados podem ficar na lista do desconto (só deixam de valer); o painel os tira ao pausar ou reativar.
- **WhatsApp:** links com mensagem usam `https://api.whatsapp.com/send?phone=…&text=…`. Não use `wa.me`: o redirecionamento dele troca emojis por "�".

**Mais vendidos** ([cloudflare/sales.mjs](./cloudflare/sales.mjs), migration 0021, desde 16/12/2026; painel em [public/script/admin/sales.js](./public/script/admin/sales.js), aba `#vendas`)
- `product_sales` (dia, loja, produto, tamanho → quantidade e receita). Aprovar soma os itens no mesmo `env.DB.batch` da aprovação (`countSaleStatements`, `INSERT … WHERE EXISTS (pedido aprovado com este status_updated_at) ON CONFLICT DO UPDATE`); cancelar um aprovado desconta (`uncountSaleStatements`), na mesma data. Rejeitar não conta. O "Fechar caixa" não mexe.
- O dia da venda é o `scheduled_date` ou, sem ele, o dia da aprovação em Brasília. A receita é o preço pago (já com promoção) × quantidade, **sem frete e sem o desconto do cupom** (decisão de 16/12/2026). O nome do produto fica guardado (o produto pode ser apagado).
- `GET /api/admin/reports/sales?from=&to=&unit=` devolve `ranking` (com `sizes`), `idle` (disponíveis na loja que não venderam) e `resetAt`. `POST /api/admin/reports/sales/reset {unit|null}` apaga a contagem da loja (ou de todas) e grava a hora em `admin_settings.sales_reset` (`{all, units}`); cancelar depois um pedido aprovado antes do zeramento não desconta nada. Apagar uma loja apaga a contagem dela.
- Painel: Dia, Mês, Ano ou Período e a loja; ranking, "Parados no período", "Baixar planilha" e "Zerar contagem" (digitando ZERAR).

**Backup** ([cloudflare/backup.mjs](./cloudflare/backup.mjs))
- ZIP com `backup.json` (primeiro) e as fotos em `images/<chave no R2>`, até 150 MB (JSON até 20 MB).
- **O ZIP é montado e aberto no navegador** ([public/script/admin/backup.js](./public/script/admin/backup.js), com o fflate). O plano grátis da Cloudflare dá 10 ms de CPU por requisição, e em 14/12/2026 montar o ZIP de 100 fotos (11,6 MB) gastava cerca de 100 ms e abrir, 40 ms: o download parava no meio.
  - Exportar: `GET /api/admin/backup/data` devolve `{backup, imageKeys}`, e o navegador baixa cada foto pelo `/media` (com cache), 6 por vez.
  - Importar: o navegador abre o ZIP e confere se cada foto dos produtos está nele. Depois envia cada foto (`PUT /api/admin/backup/import/image?ext=webp`, até 5 MB, com conferência da assinatura do arquivo e chave nova no R2) e, por fim, `POST /api/admin/backup/import/apply {backup, images: {chave antiga: chave nova}}`. Se algo falhar, `POST /api/admin/backup/import/discard {keys}` apaga as fotos enviadas que nenhum produto usa. JSON antigo (sem fotos) vai direto ao `apply`.
  - `GET /api/admin/backup/export` e `POST /api/admin/backup/import` (ZIP inteiro no Worker) continuam para os testes e scripts, mas **não funcionam em produção** no plano grátis. Não volte o painel para elas.
- Formato atual: versão 10 (com cupons, o desconto dos pedidos, os descontos automáticos, desde a 0018 a etapa e o código público dos pedidos, desde a 0019 o frete fixo das lojas, desde a 0020 as lojas de cada produto (`product_units`) e, desde a 0021 a contagem dos mais vendidos (`product_sales`; o zeramento vai em `admin_settings`) e, desde a 0022, a origem dos pedidos (`orders.source`) e, desde a 0023, a promoção de frete grátis e o pedido mínimo dela (`promotions.min_subtotal_cents`) e, desde a 0025, o link de avaliação das lojas (`units.review_url`) e, desde a 0026, a ordem dos botões do Linktree (`units.link_order`), conferidos na importação); também importa as versões 1 a 9.
- Contém dados pessoais de pedidos e deve ser protegido.

**Google Drive e Agenda** ([cloudflare/google.mjs](./cloudflare/google.mjs), [cloudflare/drive-backup.mjs](./cloudflare/drive-backup.mjs) e [cloudflare/drive-closing.mjs](./cloudflare/drive-closing.mjs), migration 0017)
- `POST /api/admin/google/connect` devolve o endereço do OAuth (`access_type=offline`, `prompt=consent`) com um `state` assinado (HMAC do `SESSION_SECRET`, 10 minutos, com o `sub` da conta vinculada). `GET /api/google/callback` (público) troca o código, recusa outra conta (`sub` do `id_token`) e volta para `/pages/admin?google=<status>#lojas`;
- o refresh token fica em `google_connection` (uma linha, `id = 1`) **criptografado** com AES-GCM e chave HKDF do `SESSION_SECRET`; nunca vai ao navegador nem ao backup. Trocar o `SESSION_SECRET` exige conectar de novo. `invalid_grant` grava `token_error`, e o painel pede "Conectar de novo";
- `GET|DELETE /api/admin/google` (status; desconectar revoga o token), `PUT /api/admin/google/settings {calendarEnabled, driveWeekdays}`, `POST /api/admin/google/backup/start {size}` e `…/backup/finish {fileId}` (ou `{error}`) e `POST /api/admin/orders/<id>/calendar` (tentar de novo);
- a Agenda sincroniza em `ctx.waitUntil` depois de aprovar ou cancelar (`syncOrderCalendar`): o `ctx` do `fetch` passa por `handleAdmin` para os handlers;
- o Worker **nunca monta ZIP** (10 ms de CPU no plano grátis). "Fazer backup agora": `start` abre o upload "resumable" do Drive com o cabeçalho `Origin` do painel (o Google libera o CORS da sessão) e devolve só o endereço da sessão, nunca o token; o navegador monta o ZIP (`buildBackupZip`, em `backup.js`) e envia com `PUT`; `finish` confere que o arquivo é um ZIP da pasta, apaga os ZIPs antigos e registra o backup;
- o Cron (`runScheduledBackup`) usa `collectBackup(env, { checkImages: false })`. Cada foto gasta 2 subrequisições: com `DRIVE_PHOTOS_PER_RUN = 15`, uma execução fica abaixo de 45 (o limite do plano grátis é 50; há teste). Não suba esse número sem refazer a conta;
- fechamento de caixa ([cloudflare/drive-closing.mjs](./cloudflare/drive-closing.mjs)): o próprio Worker recebe a planilha (pequena) e a envia; a cada vez procura, entre os arquivos do site, `Fechamento caixa` na raiz (`'root' in parents`), o ano e o mês, e cria o que faltar (uma pasta feita à mão com o mesmo nome não é vista, por causa do `drive.file`). O nome livre é escolhido listando a pasta do mês inteira (o `name contains` do Drive separa palavras de um jeito imprevisível com `_`). No máximo cerca de 10 subrequisições;
- os erros 401 e 403 do Google voltam como 502 para o painel não achar que a sessão caiu.

**Painel**
- Uma página com cinco abas, cada uma com endereço próprio:
  - `#pedidos`, a principal, com as listas Pendentes, Em andamento, Agendados e Histórico. No Histórico, o seletor "Mostrar" (`#order-status-filter`) filtra no navegador por Aprovados, Cancelados ou Rejeitados, com a contagem de cada um;
  - `#cardapio`: "📊 Preços pela planilha", produtos, busca, novo produto e categorias;
  - `#cupons`: seletor "🎟️ Cupons | 🏷️ Descontos" (lembrado em `labolaria-discount-view`). Cupons: formulário com prévia do tíquete e a lista (status, barra de usos aprovados e reservados, copiar, link, editar, pausar e excluir). Descontos: formulário com busca de produtos, dias da semana e prévia "Assim aparece no cardápio", e a lista com status;
  - `#vendas` ("Vendas", título "Mais vendidos"): ver "Mais vendidos" acima;
  - `#lojas`: boas-vindas, faixa de aviso no topo, lojas (cada uma com "📅 Funcionamento e agenda de encomendas", onde ficam os dias de funcionamento), "Google Drive e Agenda" e backup.
- Os avisos aparecem numa faixa flutuante no topo (`showFeedback`).

## Arquivos principais

- [cloudflare/worker.mjs](./cloudflare/worker.mjs): entrada; roteia páginas, API pública e rotas administrativas (que exigem sessão).
- [cloudflare/http.mjs](./cloudflare/http.mjs): JSON, CORS e leitura de corpo. [cloudflare/auth.mjs](./cloudflare/auth.mjs): login Google e sessão. [cloudflare/settings.mjs](./cloudflare/settings.mjs): saudação e nome do cartão de login do painel.
- [cloudflare/catalog.mjs](./cloudflare/catalog.mjs): cardápio, categorias, produtos, tamanhos e fotos. [cloudflare/units.mjs](./cloudflare/units.mjs): lojas.
- [cloudflare/orders.mjs](./cloudflare/orders.mjs): pedidos, decisões, fechamento e link do PDF. [cloudflare/order-receipt.mjs](./cloudflare/order-receipt.mjs): PDF, número do pedido e QR code. [cloudflare/order-tracking.mjs](./cloudflare/order-tracking.mjs): regras do acompanhamento (código público, etapas, baixa automática, assinatura do PDF curto, o que a API pública mostra).
- [cloudflare/backup.mjs](./cloudflare/backup.mjs) e [cloudflare/backup-archive.mjs](./cloudflare/backup-archive.mjs): backup e formato ZIP.
- [cloudflare/coupons.mjs](./cloudflare/coupons.mjs): cupons (código, cálculo do desconto, validação, reserva e rotas do painel). [cloudflare/promotions.mjs](./cloudflare/promotions.mjs): descontos automáticos (regras, melhor preço e rotas do painel). [cloudflare/sales.mjs](./cloudflare/sales.mjs): mais vendidos (contagem na aprovação e no cancelamento, relatório e zeramento).
- [cloudflare/google.mjs](./cloudflare/google.mjs): conexão com o Google (OAuth, token criptografado, Agenda e rotas do painel). [cloudflare/drive-backup.mjs](./cloudflare/drive-backup.mjs): backup no Drive (sessão de envio para o navegador, dados e fotos no Cron, rotação dos 2 mais recentes). [cloudflare/drive-closing.mjs](./cloudflare/drive-closing.mjs): planilha do fechamento de caixa no Drive (pastas por ano e mês).
- [cloudflare/schedule.mjs](./cloudflare/schedule.mjs): regras puras dos pedidos agendados (datas em Brasília, antecedência, vagas, validação da agenda). Usado por catálogo, lojas, pedidos, PDF e backup.
- [cloudflare/migrations/](./cloudflare/migrations/): schema do D1.
- [public/pages/stores.html](./public/pages/stores.html) e [public/script/stores.js](./public/script/stores.js): página inicial institucional (lojas franqueadas de Curitiba e lista de lojas), sem login.
- [linktree.html](./public/linktree.html) e [public/script/links.js](./public/script/links.js): Linktree.
- [public/script/aviso.js](./public/script/aviso.js) e [cloudflare/notice.mjs](./cloudflare/notice.mjs) (desde 16/12/2026): **faixa de aviso no topo** da página inicial, do Linktree e do cardápio, editada no painel ("Lojas e backup" > "📣 Faixa de aviso no topo": texto de até 120 caracteres, chave liga/desliga que salva na hora, loja opcional e último dia opcional, com prévia). Guardada em `admin_settings.site_notice` (JSON `{text, enabled, until, unitId}`; vai no backup); `GET|PUT /api/admin/notice`; o `/api/menu` leva `notice` (null se desligada, vencida em Brasília ou de loja apagada), então desligar leva até 60 s nos outros POPs. A página inicial mostra sempre; Linktree e cardápio, só sem loja ou na loja escolhida. Com promoção de frete grátis no ar (na página inicial, só as sem loja), a faixa mostra primeiro o nome dela por 6 s (`SHIPPING_MS`), com contagem regressiva se tiver fim, **uma vez por visita** (`sessionStorage`), e depois o texto; sem texto, fica só a do frete. Não é fixa: sobe junto com a página ao rolar (pedido do usuário). Texto só por `textContent`; ✕ esconde na visita. A migration 0024 levou para ela o aviso da inauguração da Hauer, antes fixo no código.
- [public/script/config.js](./public/script/config.js): endereço da API (a própria origem).
- [public/pages/privacidade.html](./public/pages/privacidade.html): política de privacidade, servida pelo Worker em `/privacidade` (slug reservado) e ligada no rodapé da página inicial. É o link da tela de consentimento do Google Cloud. Ao mudar o que o site guarda (dados do pedido, `localStorage`, escopos do Google), atualize o texto e a data. CSS próprio, sem Tailwind.
- [public/pages/desenvolvedor.html](./public/pages/desenvolvedor.html): página do desenvolvedor (Camutze Solutions: LinkedIn, Instagram e e-mail), aberta pela assinatura "desenvolvido por" do rodapé do Linktree e do cardápio. CSS próprio, sem Tailwind, com a identidade da loja (desde 15/12/2026: as mesmas variáveis, o logo e as fontes da "Loja não encontrada"; nada do visual escuro com Orbitron de antes).
- [public/pages/ajuda.html](./public/pages/ajuda.html) e [public/script/ajuda.js](./public/script/ajuda.js): central de ajuda **pública, sem login** (decisão do usuário em 15/12/2026), com perguntas frequentes e passo a passo do painel. Servida pelo Worker em `/ajuda` (slug reservado). Links: botão "❓ Ajuda" no topo do painel (sempre visível, abre em outra aba), botão "Ajuda: como usar o sistema" e link "Ajuda" no rodapé da página inicial. Conteúdo fixo no HTML; a busca (sem acento nem caixa, todas as palavras, mais os sinônimos de `data-keywords`) e os botões de assunto (`data-topic`) só filtram, e o endereço guarda `?q=` e `?assunto=`. Não ponha ali nada que não possa ser público. **Ao mudar um botão ou fluxo do painel, atualize o texto da ajuda** (e o [docs/manual.txt](./docs/manual.txt)) **e refaça as capturas** com `npm run ajuda:capture`. CSS próprio, sem Tailwind.
  - **Passo a passo ilustrado** (desde 15/12/2026, nos 12 cartões; escrito para a equipe das lojas, em linguagem simples): cada passo (`ol.guide`) tem o texto, a legenda (`ol.legend`) e a captura em `public/ajuda/<cena>.webp`, numa moldura (`shot--phone` tela de celular, `shot--crop` pedaço pequeno, `shot--wide` formulário largo do computador, com `--shot-max` opcional, `shot--narrow` coluna alta e `shot--browser` tela do computador), com marcadores `<span class="pin" data-shot data-pin style="left/top em %">` em HTML, não desenhados na imagem. `li.wide` põe a captura embaixo do texto. Mensagens do WhatsApp são balões (`.bubble-text[data-message]`) com o texto real que o sistema gera. Três perguntas frequentes reaproveitam capturas, sem marcadores. O teste confere: imagem existe, tem `width`/`height`/`alt`, até 400 KB, toda imagem de `public/ajuda/` é usada, marcadores entre 0% e 100% e, em cada passo, um item da legenda por marcador.
  - **Capturas** ([scripts/ajuda/](./scripts/ajuda/)): `npm run ajuda:capture` (`run.mjs`) cria um banco D1 e um R2 locais e limpos em `.wrangler/ajuda-state` (ignorado pelo Git), sobe o `wrangler dev --local` na porta 8787 (precisa estar livre), entra com uma sessão local (o segredo de desenvolvimento do `auth.mjs` e uma conta fictícia em `admin_google_account`), importa o `docs/cardapio-com-fotos.zip`, cria a loja "Exemplo", um cupom, uma promoção e pedidos com clientes inventados (`seed.mjs`), e roda as cenas (`capture.mjs`, Chromium pelo DevTools Protocol em `cdp.mjs`, sem dependências; `CHROMIUM=` escolhe o navegador). No fim, copia as imagens para `public/ajuda/` e atualiza no `ajuda.html` o `width`/`height` das imagens, a posição dos marcadores e o texto dos balões (com o endereço de produção no lugar do local). **Nunca** capture a produção nem dados reais: o repositório é público. Para mostrar o endereço público, as cenas trocam na tela o endereço local por `https://la.bolaria.workers.dev` (`showPublicOrigin`); o cartão do Google é desenhado com um estado de exemplo (o local não conecta ao Google); a cena "cliente-fechado" fecha a loja hoje no banco local e a reabre no `teardown`. O Chromium roda em português (`LANG` e `Emulation.setLocaleOverride`). Opções: `--only=<cena,…>` (as cenas dependem umas das outras: todas rodam, só as escolhidas são gravadas), `--seed-only` e `--serve`.
  - Cuidados nas cenas: as capturas vão primeiro para `.wrangler/ajuda-state/shots/` (o `wrangler dev` reinicia a cada arquivo novo em `public/`); as janelas `confirm`/`prompt` são aceitas sozinhas; o painel ignora o primeiro clique depois da tela de espera (troque de lista com `refreshOrders`); ir de `/pages/admin` para `/pages/admin#…` não recarrega a página. Se uma cena falha, a tela fica em `.wrangler/ajuda-state/shots/erro-<cena>.webp`.
- [public/pages/pedido.html](./public/pages/pedido.html) e [public/script/pedido.js](./public/script/pedido.js): página de acompanhamento do pedido, servida em `/p/<código>`. Tem as tags `og:` da prévia do WhatsApp; o Worker troca os `content="/…"` pelo endereço completo ao servir o `/p/`. CSS próprio, sem Tailwind, com a identidade da "Loja não encontrada"; o texto entra só por `textContent`.
- [public/pages/loja-nao-encontrada.html](./public/pages/loja-nao-encontrada.html): página de `/<slug>` sem loja cadastrada, servida pelo Worker com status 404 e `no-store`. CSS próprio, sem Tailwind, para ser leve.
- [public/pages/cardapio.html](./public/pages/cardapio.html) e [public/script/cardapio.js](./public/script/cardapio.js): cardápio, sacola e envio do pedido.
- [public/pages/admin.html](./public/pages/admin.html) e [public/script/admin/](./public/script/admin/): painel.
  - Scripts comuns que compartilham o escopo global, carregados nesta ordem: `vendor/fflate.js` (ZIP do .xlsx, MIT), `core` (estado, API, abas, avisos, tela de espera, `normalizeText` para buscas e `escapeAdminHtml`), `sheets` (grava .xlsx e lê .xlsx ou .csv), `catalog`, `catalog-sheet` (planilha do cardápio), `units`, `orders`, `coupons`, `promotions`, `backup`, `google` (Drive e Agenda), `sales` (mais vendidos), `manual-order` (o botão que abre o cardápio para lançar pedido), `main` (login e eventos).
  - Os testes carregam os scripts na mesma ordem com `loadAdminScripts`.
- [tests/cloudflare-worker.test.mjs](./tests/cloudflare-worker.test.mjs) testa o Worker com um `MockDatabase` que reconhece as queries pelo texto. Uma query nova precisa de suporte no mock.
- [tests/schedule.test.mjs](./tests/schedule.test.mjs) testa as regras de agendamento (datas em Brasília, antecedência, vagas, config).
- [tests/admin-ui.test.mjs](./tests/admin-ui.test.mjs) testa painel, cardápio e Linktree em `vm`. Arrays criados dentro do `vm` precisam de spread (`[...arr]`) antes de um `deepEqual`.
