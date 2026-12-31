# Guia para agentes

Referência técnica única do projeto. Leia antes de alterar qualquer coisa. Responda em português, salvo pedido em outro idioma.

**Outros documentos (cada um tem um papel único — não duplique conteúdo entre eles):**
- [docs/TAREFAS.md](./docs/TAREFAS.md): backlog único, plano dos próximos itens e conferências pendentes.
- [docs/ideias.md](./docs/ideias.md): caixa de entrada para ideias novas ainda não classificadas.
- [docs/SEGURANCA.md](./docs/SEGURANCA.md): auditoria de segurança, troca do `SESSION_SECRET` e regras de manutenção.
- [docs/IMPLANTACAO.md](./docs/IMPLANTACAO.md): publicar em outra conta Cloudflare ou domínio próprio + setup Google Cloud.
- [docs/howInstall.md](./docs/howInstall.md): preparar um computador novo (o da Cléia).
- [docs/manual.txt](./docs/manual.txt): manual da loja em texto (mesmo conteúdo da Ajuda).

---

## Regras de trabalho

- **Nunca publique código sem commit e push em `origin/main`.** `npm run deploy:worker` recusa árvore suja.
- **Fase atual (modo desenvolvedor desde 18/12/2026; ainda sem uso real):** o usuário dispensou confirmação para publicar e aplicar migrations remotas. Continua **obrigatório**:
  1. commit e push antes do deploy;
  2. backup do D1 antes de migration remota: `npx wrangler d1 export la-bolaria-cardapio --remote --output ~/backups-la-bolaria/<nome>.sql`;
  3. conferir produção depois (`https://la.bolaria.workers.dev`).
  *(Volte a pedir confirmação quando a loja começar a usar o site de verdade.)*
- **Ordem do deploy com migration:** adiciona coluna lida pelo código novo → **migration antes do deploy**; remove coluna → **deploy antes da migration**. Use `npm run db:migrate:remote`; nunca reaplique migrations já aplicadas.
- **Antes de concluir:** rode `npm test` (`node --test`), `git diff --check`, e revise `git diff` e `git status`.
- **Builds e cache:**
  - Alterou CSS ou JS? **Incremente o `?v=N`** no HTML que carrega o arquivo (cache de 30 dias em `/css/*`, `/script/*`, `/src/*`; há teste).
  - Classe nova do Tailwind? **`npm run css:build`** (gera `public/css/tailwind.css` a partir de `tailwind.config.cjs`; nunca monte nome de classe por partes como `bg-${cor}`).
  - Ícone novo no cardápio ou Linktree? **`npm run icons:build`** (gera `public/script/icons.js`; a lista de escolhas do painel também entra no build).
  - Alterou `cloudflare/security-headers.mjs`? Regenere `public/_headers` com `node -e "import('./cloudflare/security-headers.mjs').then(m=>require('fs').writeFileSync('public/_headers', m.headersFile()))"` (há teste). Mudou `<script>` inline? Atualize `INLINE_SCRIPT_HASHES`.
- **Arquivos públicos e privacidade:** apenas `public/` vai ao ar (`[assets] directory`). Nunca coloque dados privados em `public/` nem backups (`.zip`/`.sql`) no repositório, que é **público** (`.gitignore` bloqueia `*.zip`, com exceção única de `docs/cardapio-com-fotos.zip`, que tem só catálogo e fotos — sem lojas, pedidos, cupons nem descontos; `docs/cardapio.json` idem).
- **Secrets e cobrança:** nunca grave secrets em código/docs; não configure faturamento nem chaves pagas de Maps; nunca configure variáveis só pelo painel Cloudflare (`wrangler deploy` substitui pelos `[vars]` do `wrangler.toml`).
- **Produção e worktree:** não crie lojas de teste em produção; não reverta alterações que já estavam no worktree.
- **Ao concluir um item:** apague-o do [TAREFAS.md](./docs/TAREFAS.md) (o histórico fica no `git log`), atualize este arquivo se alguma regra/contrato mudou, e atualize `public/pages/ajuda.html` + `docs/manual.txt` + `npm run ajuda:capture` se um botão ou fluxo do painel mudou.

---

## Infraestrutura e limites

- **Produção:** conta Cloudflare da La Bolaria (`account_id` `1482d512…`, conta `labolariahauer@gmail.com`), Worker `la` em `https://la.bolaria.workers.dev` (sem domínio próprio por decisão de 17/12/2026), D1 e R2 `la-bolaria-cardapio` (`wrangler.toml`).
- **Google em produção:** `labolariahauer@gmail.com`, projeto `la-bolaria-517803`, cliente OAuth `654111692373-db36…` (máx. 2 chaves no Google contando desativadas).
- **Migrations:** `0041` adiciona `orders.auto_deliver_at` (timer 1h do motoboy); próxima livre é **`0042`**.
- **Cron (`0 6 * * *`, 3h Brasília):** chama `runScheduledBackup` e `completeStaleProgress`. **Cron `5,15,25,35,45,55 6 * * *`** (`AUTO_CLOSING_CRON`, igual no `wrangler.toml`; há teste): `deleteExpiredProducts` (até 5 por execução + fotos no R2 numa chamada) e depois `runAutoClosing`, em execução separada para não somar subrequisições ao backup.
- **Limites do plano grátis:** **10 ms de CPU** por requisição e **50 subrequisições**. Por isso o Worker **nunca monta nem abre ZIP de backup** (fica no navegador com `fflate`) e `DRIVE_PHOTOS_PER_RUN = 15` (gasta <45 subrequisições; há teste).
- **Cache:** estáticos não passam pelo Worker (`run_worker_first` com exclusões); `/api/menu` tem 60 s no cache de borda e `no-cache` no navegador; mutações no painel invalidam o POP atual (nos outros POPs, até 60 s).
- **Segurança ([docs/SEGURANCA.md](./docs/SEGURANCA.md)):** CSP rígida sem `unsafe-inline` em script e sem CDN (`public/script/vendor/`); texto de cadastro só via `escapeHtml`/`escapeAdminHtml` (escapam `"` e `'`) ou `textContent`; `ALLOWED_ORIGINS` lista só a produção (`localhost` aceito só no `wrangler dev`, S9); rate limits usam `clientIp(request, url)` e recusam 400 sem `CF-Connecting-IP` fora do localhost (S10).

---

## Decisões de produto e contratos técnicos

### Login, sessão e painel (`cloudflare/auth.mjs`, `public/script/admin/`)
- O login começa com Google Identity Services (`GOOGLE_CLIENT_ID` e `ADMIN_GOOGLE_EMAIL` em `[vars]`; `sub` vinculado em `admin_google_account`). O token intermediário de 10 min não acessa rotas do painel. Super Admin entra com Authenticator ou código de reserva; Caixa usa a senha da própria loja. `GOOGLE_CLIENT_SECRET` (opcional) habilita Drive e Agenda na mesma conta.
- Sessões HMAC-SHA256 com `SESSION_SECRET` (≥32 chars), perfil, versão e `jti` aleatório; ficam em `localStorage` (`labolaria-admin-token`). **Super Admin** expira em 12 h; **Caixa** não expira e só opera na loja da sessão. Sair ou trocar de perfil revoga o `jti`; trocar a senha ou desativar o Caixa revoga todas as sessões daquela loja.
- `handleAdmin` usa lista fechada para Caixa (`handleCashier`): pedidos, Agenda do pedido, PDF, lançamento e fechamento da própria loja; o resto só com a caixinha da loja (`CASHIER_PERMISSIONS` em `profiles.mjs`, 0032/0036, lidas a cada requisição): `canEditStock`, `canCloseToday`, `canEditProducts` (criar/editar produto, foto, `stock-flags`), `canDeleteProducts`, `canEditCategories`, `canViewSales` (relatório com `unit` forçado na loja; sem zerar). `handleCatalogAdmin(…, { cashierUnitId })`: produto novo nasce só na loja dele, PUT ignora `lojas` e `validoAte`, produto fora da loja = 403, apagar produto de outra loja = 409. Painel: `canDo(permissão)` e `data-super-admin="permissão …"`. Novas rotas nascem bloqueadas para Caixa.
- Sem saudação nem nome de pessoa: `[data-store-label]` (`labolaria-store-label`) mostra `<LOJAS> · CURITIBA` (ou `CURITIBA`). Tela de descanso `#standby` após 5 min (`STANDBY_IDLE_MS`, `core.js`), bloqueando o 1º clique ao despertar. Quadro `#standby-board` (I22, `orders.js`): pendentes e agendados de hoje/próximos dias (`standbyScheduledUpcoming`), até 8/coluna, **só primeiro nome, itens, horário e loja** (loja só para Super Admin com >1 loja; nunca telefone/endereço/obs/sobrenome); atualiza com `pollPendingOrders`.
- **Cor do perfil (`applyRoleTheme`, `core.js`):** `html[data-role=admin|cashier]` + `#role-badge` (Super Admin verde-escuro/dourado "👑 Super Admin"; Caixa claro "🧾 Caixa").
- Painel (`/pages/admin`): 5 abas (`#pedidos`, `#cardapio`, `#cupons`, `#vendas`, `#lojas`), letra maior ≥1024 px (`html.admin-root { font-size: 112.5% }`), avisos flutuantes (`showFeedback`) e placeholders genéricos (há teste).

### Lojas, página inicial e Linktree (`cloudflare/units.mjs`, `stores.js`, `links.js`)
- Página inicial (`/`): sem login, "Escolha sua loja" no topo (status aberta/fechada hoje, cardápio e Linktree) e apresentação institucional + "Área do franqueado" embaixo. Rodapé das páginas públicas tem `.admin-access`.
- Linktree (`/<slug>`): template único; botões sem URL ficam ocultos; abre o cardápio com `?unidade=<id>` (o cardápio não tem seletor de loja). `units.link_order` guarda a ordem dos botões (edição linha a linha no cartão da loja); `units.review_url` ativa "⭐ Avalie a gente no Google" no Linktree e no `/p/` entregue.
- **Frete fixo:** `units.delivery_fee_cents` (0–50000 ou `NULL` = a combinar). No cardápio, frete e total aparecem na entrega quando o endereço tem ≥8 chars e 1 número (`deliveryAddressReady`). Referência de 7 km é só orientação manual.
- **Apagar loja:** exige digitar o nome e confirmar contagem de pedidos (`?pedidos=apagar`); limpa `product_units`, pedidos, estoque, vendas e cupons/promoções exclusivos da loja.

### Catálogo, cardápio por loja e estoque (`cloudflare/catalog.mjs`, `cloudflare/stock.mjs`)
- 100% dinâmico do banco; fotos (JPG/PNG/WebP até 5 MB) são convertidas para WebP no painel e validadas por assinatura de bytes (S7); R2 só guarda WebP.
- Até 10 tamanhos (`product_variants`, chave `produto|tamanho`; "Médio"/"Média" pré-selecionado se disponível; `products.price_cents` guarda o menor preço).
- **Complementos (0035, `categories.requires_cake`, `precisaBolo` no `/api/menu`):** produto de categoria marcada ("Só com bolo", `PATCH /api/admin/categories/<id>` `{ precisaBolo }`) só vai com um "bolo" = produto de categoria sem a marca e com **"Conta como bolo"** (0037, `categories.counts_as_cake`, padrão 1, `contaComoBolo` no `/api/menu`, `PATCH … { contaComoBolo }`; desmarcar em pudim/broa). Cardápio bloqueia ao adicionar (`needsCake`/`countsAsCake`/`bagHasCake`, aviso na sacola e no envio) e `getOrderProducts` recusa com 409 pedido com complemento e sem bolo.
- **Cardápio por loja:** `products.all_units = 1` (todas, inclusive novas) ou só as de `product_units`; Worker recusa com 409 pedido/cupom de produto fora da loja.
- **Validade do produto (I28, 0038, `products.expires_on`, `cloudflare/product-expiry.mjs`):** `validoAte` (`AAAA-MM-DD`, último dia em Brasília; `NULL` = "Sem validade"). Só o Super Admin edita (`data-super-admin` no `#product-form`; `handleCatalogAdmin` apaga `validoAte` do body do Caixa). Vencido some do `/api/menu` e é recusado com 409 em `getOrderProducts` na hora; o cron `AUTO_CLOSING_CRON` apaga até `MAX_EXPIRED_PER_RUN = 5` vencidos por execução e as fotos no R2. Na lista de produtos, aparece "Some em dd/mm".
- **Estoque e caixas (`stock.mjs`):** três caixas por produto sem tamanhos ou por tamanho (globais entre lojas): **Sem controle** (`track_stock = 0`), **Somente agendado** (`made_to_order = 1`, exige data e nunca tem estoque) e **Desativado** (`available = 0`, some do cardápio e bloqueia pedido, preservando estoque). Sem as duas primeiras, é **controlado** por loja em `product_stock` (controlado sem linha = `0` = Esgotado; 0031 marcou todos os itens como controlados).
  - **Invariante:** só itens controlados e não sob encomenda têm linha em `product_stock` (`trackedKeys`/`keepStockStatement`).
  - **Todo pedido** (imediato ou agendado) usa estoque: `prepareOrder` recusa com 409 (`stock: 'short'`) acima do disponível; pendente não reserva; aprovação e "Lançar pedido" baixam no `batch` (`takeStockStatements`); cancelamento devolve (`returnStockStatements`) salvo se `counted_at` mudou depois; rejeitar não mexe.
  - Painel salva estoque em `PUT /api/admin/stock` (pílula `.stock-stepper` − número + na direita da linha, I27, sinais desenhados em CSS para ficarem no centro do círculo; debounce de 400 ms, cliques durante a gravação nunca se perdem: `stepListStock` encadeia em `input.stockSaving` e `saveListStock(…, { stepping: true })` não trava o campo nem sobrescreve o número clicado) e caixas em `PATCH /api/admin/products/<id>/stock-flags`.

### Cardápio público e aviso (`public/script/cardapio.js`, `public/script/aviso.js`, `cloudflare/notice.mjs`)
- `style.css` começa com `[hidden] { display: none !important; }` (para não perder para classes `flex` do Tailwind).
- **Banner do cardápio no celular (I25):** abaixo de 768 px, `.menu-hero` vira faixa baixa (logo de 3,5 rem ao lado do título; frase, pílula, linha e bolhas `.menu-hero__extra` somem), e a faixa "Ofertas de hoje", `#result-info` e o título de categoria (`.menu-section`, descrição em até 2 linhas) encolhem, para os bolos aparecerem na primeira tela (390×844). Regras com duas classes no `style.css` para vencer o Tailwind; o computador não muda.
- Busca flutuante compacta (`.filters-bar[data-compact]`): no celular fica fixa embaixo com `#dock-bag` à esquerda e `#to-top` à direita, sem trazer cabeçalho ao rolar para cima. O `↑` aparece depois de 1 tela ou quando o rodapé entra (`toTopVisible`, I26). Ao chegar no rodapé (`body[data-at-end="true"]`): no PC esconde a barra da sacola e centraliza `↑`; no celular esconde a busca de baixo e põe o `↑` no lugar dela (subindo, a busca volta).
- Grade em 2 colunas desde o celular (botões de tamanho direto no card). Janela `<dialog id="product-detail">` usa `history.pushState` e tem "Ver mais delícias →" + carrinho próprio.
- Faixa de aviso no topo (`admin_settings.site_notice`, `GET|PUT /api/admin/notice`): texto até 120 chars, liga/desliga, loja e validade opcionais; intercala promoção de frete grátis por 6 s uma vez por visita (`sessionStorage`).

### Pedidos, lançar pedido, acompanhamento e PDF (`orders.mjs`, `order-tracking.mjs`, `order-receipt.mjs`)
- **WhatsApp do cliente (`phoneWhatsappIssue`/`renderPhoneCheck` em `cardapio.js`):** sem API paga não dá para saber se o número tem WhatsApp; o cardápio só avisa DDD inexistente, fixo e falta do 9 (o aviso também entra no `confirm` do "Lançar pedido"). O botão "Conferir no WhatsApp" foi tirado em 18/12 a pedido da loja; não recrie.
- **Pedidos públicos (`POST /api/orders`, I23):** WhatsApp do cliente obrigatório (400 sem ele); a loja **não** precisa ter WhatsApp cadastrado; tudo recalculado no Worker; cliente salvo em `localStorage` (`labolaria-cliente`). O cardápio **nunca abre o WhatsApp** ao enviar: grava o pedido e vai para `/p/<código>` ("⏳ Esperando aprovação da loja"). Quem fala com o cliente é a loja, pelas mensagens prontas do painel (aprovação, recusa e etapas). Aprovar/rejeitar é sempre decisão humana explícita (abrir `/a/<código>` logado conta como decisão; o link só existe em mensagens antigas).
- **Botões e IHC da aba Pedidos (`renderOrders`/`performOrderAction`, I35/I36/I40):** Pendentes exibem 1 botão principal (`✅ Aceitar e avisar`, `data-notify`) + `❌ Recusar` (janela `#reject-dialog` com `📵 Cliente não encontrado` como 1º chip) + menu discreto `⋯ Mais opções` (`Só aprovar`, `🚚 Aceitar com frete grátis`, `📵 Cliente não encontrado`). Aprovar confirma em `#action-confirm`, abre `about:blank` no clique (`opener = null`), gera PDF, permanece em Pendentes (sem rolar a página) e mostra a faixa `#approved-order-banner` com `📲 Mandar mensagem para o cliente`. Em andamento destaca 1 próximo passo por vez + `📲 Avisar cliente` + `📄 PDF`, deixando pular etapa e `❌ Cancelar` no menu `⋯ Mais`. Todo aviso ao cliente é manual (rascunho + "Enviar"). Polling adaptativo (10 s visível / 30 s oculto) + recarga imediata em `visibilitychange`/`focus` + contadores vivos nas sub-abas (`counts` em `GET /api/admin/orders`). Encomendas aprovadas para **hoje** aparecem em destaque no bloco `#scheduled-today-banner` ("📅 Encomendas para fazer hoje") no topo de Pendentes e com selo dourado `📅 Fazer hoje` em Em andamento.
- **Proteção contra fechamento acidental (I37):** `beforeunload` inteligente (`shouldGuardUnload` em `core.js`) protege enquanto houver Caixa aberto, pendentes, estoque salvando ou edição ativa (liberado por `allowNextUnload` ao sair/trocar perfil); botão **Sair** pede confirmação em `#action-confirm` quando não passa pelo `#exit-dialog`; `public/manifest-admin.webmanifest` permite instalar o painel como app (PWA) no PC da loja.
- **Exportar cardápio PDF para impressão (I38, `public/script/admin/menu-print.js`):** botão `#open-menu-print` com `data-super-admin` (somente Super Admin) abre `#menu-print-dialog` e gera prévia A4 nas cores/fontes da marca no navegador (`@media print`, sem CPU do Worker e sem `<script>` inline), com filtro por loja/ativos/vencidos/esgotados, promoções e QR Code do cardápio online.
- **Upsell de cobertura na sacola (I39, `cardapio.js`):** `#bag-upsell` ("Que tal uma cobertura? 🍫") sugere até 4 coberturas em estoque (`precisaBolo === true`) quando `bagHasCake()` e `!bagHasTopping()`, sumindo ao adicionar cobertura ou fechar na visita.
- **Esgotou na sacola:** `pruneSoldOutFromBag` ajusta itens ao abrir o cardápio, a cada minuto (`refreshStock`) e no 409 `stock: 'short'`. `touch-action: manipulation` em botões/links/campos no `style.css` evita zoom de toque duplo.
- **Recusa com motivo:** `POST /api/admin/orders/<id>/reject` aceita `{ reason }` opcional (≤200 chars, `orders.rejection_reason`) via `#reject-dialog`; `orderView`/`publicOrderView` só devolvem `rejectionReason` se `status = 'rejected'`; `orderView` devolve `routeUrl` (`https://www.google.com/maps/dir/`).
- **Aviso de pedido novo (`orderAlerts`, `orders.js`):** `GET /api/admin/orders?view=pending` a cada 20 s (`startOrderAlerts`/`stopOrderAlerts`); id novo dispara WebAudio, título piscando, `showFeedback` e destaque no `#standby-board`, preservando fretes digitados.
- **Lançar pedido (`orders.source = 'painel'`):** botão no painel abre o cardápio da loja; se `GET /api/admin/session` aceita `labolaria-admin-token`, a sacola exibe "✍️ Lançar pedido" (`POST /api/admin/orders`, já aprovado, sem rate limit, sem salvar/preencher `labolaria-cliente`, esconde campo de frete quando promoção de frete grátis vale).
- **Links curtos e acompanhamento:** `public_code` (10 chars, ~59 bits); rotas `/p/<código>` (página `pedido.html`, polling 60 s ou 20 s enquanto pendente, motivo da recusa em `#order-final` via `textContent`, `publicOrderView` **nunca** devolve endereço, telefone, observações nem nome completo; limite 30 erros/15 min), `/a/<código>` (redireciona para `/pages/admin?aprovar=<id>`) e `/r/<código>.<assinatura>` (PDF térmico 80 mm com QR de rota; assinatura HMAC de 16 chars em tempo constante, válida por 7 dias; nunca servir só pelo código).
- **Etapas (`orders.progress`):** `preparing → out_for_delivery|ready_for_pickup → delivered` (pode pular, nunca voltar); `completeStaleProgress` dá baixa automática após 4 h (`progress_auto = 1`).
- **WhatsApp:** links com mensagem usam sempre `https://api.whatsapp.com/send?phone=…&text=…` (nunca `wa.me`, que corrompe emojis).

### Dias de funcionamento e agendamento (`cloudflare/schedule.mjs`)
- `closedWeekdays` (padrão `[]`) + `blockedDates` valem para imediatos e agendados mesmo com agenda desligada. "Fechar a loja hoje" usa `POST /api/admin/units/<id>/closed-today` (concorrência otimista em `schedule_config`); reabre sozinha no dia seguinte.
- **Regras obrigatórias de data/vaga:** toda data no Worker usa `brasiliaToday`/`slotStartEpoch` (nunca `new Date().getDate()`); checar dia aberto sempre via `isOpenDay`; vagas garantidas no `INSERT … SELECT … WHERE` condicional (nunca ler e gravar separado). Encomendas aprovadas futuras não entram no fechamento de caixa (teste T12).

### Cupons e descontos automáticos (`cloudflare/coupons.mjs`, `cloudflare/promotions.mjs`)
- **Cupons:** reserva no `INSERT` (`COUPON_RESERVATION_SQL`), conta na aprovação (`batch`), libera na rejeição/cancelamento; incide só sobre produtos (após promoções), nunca sobre frete; link `?unidade=<id>&cupom=CODIGO` guarda por loja e aplica sozinho ao ter itens.
- **Promoções:** `%` ou R$/unidade (prevalece a maior, não somam) ou **frete grátis** (`discount_type = 'free_shipping'`, `min_subtotal_cents`, opcionalmente por `product_ids`, vencendo a de menor mínimo). **Mantenha idênticas** as funções compartilhadas entre Worker e `cardapio.js`: `promotionUnitPrice`, `couponDiscountCents` e `freeShippingPromotion`/`freeShippingFor` (há teste comparando).

### Fechar caixa e Mais vendidos (`orders.mjs`, `xlsx.mjs`, `sales.mjs`)
- **Motor `.xlsx` (`public/script/xlsx.mjs`, I20):** ESM puro compartilhado: painel carrega `<script type="module">` (expõe `buildXlsx`, `closingWorkbookSheets`, `salesWorkbookSheets` no `window`; `sheets.js` só baixa); Worker importa direto (`level: 0`). Estilos `XLSX_STYLE`, `tabColor`, paisagem em 1 página, `totals` (`SUBTOTAL(109,…)`) e `footer`. **Fórmulas só via `xlsxFormula`**; texto sempre `inlineStr`. Rótulos sincronizados com `orders.js` (há teste).
- **Fechar caixa:** 2 etapas (`POST /api/admin/orders/close` → navegador gera `.xlsx` com Resumo/Pedidos/Itens/Produtos/Pagamentos/Por loja e envia em `/close/drive` → `POST /api/admin/orders/purge`). Pendentes e encomendas futuras nunca fecham. **Por loja (I21):** `close` aceita `{ unitId }` (Caixa = sempre a dele) e grava `manualAt` em `admin_settings.register_closing` (`register-closing-state.mjs`); `/close/drive?unitId=` põe o slug no nome. Painel: `#close-register-units`, `#closing-status` (`GET …/closing-status`) e `#exit-dialog` ao Caixa sair com pedidos fecháveis.
- **Fechamento automático (`register-closing.mjs`, I21):** só em loja sem fechamento manual nas últimas 24 h; 1 loja e `MAX_AUTO_ORDERS = 40` pedidos/execução. Grava `autoErrorAt` antes do trabalho pesado, monta `.xlsx` no Worker (`level: 0`), envia ao Drive e **só apaga se `saved: true`**; falha não apaga nada e tenta só na noite seguinte.
- **Mais vendidos (`product_sales`) e Ticket médio (`sales_orders`, 0034):** somados na aprovação / descontados no cancelamento no mesmo `batch` (receita sem frete/cupom; fechamento não apaga; zerar/apagar loja limpa ambos). `GET /api/admin/reports/sales` devolve `ranking`, `idle`, `timeline` (`DAILY_MAX_DAYS = 62`), `byCategory`, `byUnit`, `byWeekday` e `tickets` (`orders`, `revenueCents`, `unit`, `rows`, `days`, `byUnit`).
- **Gráficos da aba Vendas (`sales-charts.js`, `css/admin-charts.css`, I24):** HTML/CSS próprio (sem biblioteca); 6 KPIs + até 8 gráficos (1 série/eixo por gráfico, `adminState.salesMetric`, ticket médio sempre em R$ com `salesTicketPeriod` Dia/Semana/Mês, tooltip `data-tip`, "Ver em tabela", nomes via `escapeAdminHtml`). Carrega só ao abrir a aba.

### Backup e Google Drive/Agenda (`backup.mjs`, `google.mjs`, `drive-backup.mjs`, `drive-closing.mjs`)
- **Backup:** formato versão **19** (importa versões `1–19`; a 14 trouxe `orders.rejection_reason`, a 15 a tabela `sales_orders`, a 16 `categories.requires_cake`, a 17 `categories.counts_as_cake` (sem o campo = 1), a 18 `products.expires_on`, a 19 `couriers` e vínculo em `orders`; até 150 MB ZIP / 20 MB JSON). Fluxo: `/backup/data` + `/media` no navegador (export) e `/import/image` + `/import/apply` + `/import/discard` (import). Nunca recrie as antigas rotas de ZIP no Worker.
- **Credenciais de painel:** `admin_totp` e `unit_cashiers` não entram no backup. A restauração mantém o Authenticator e os acessos de Caixa das lojas com o mesmo ID.
- **Google OAuth:** `state` assinado (10 min, tempo constante); `refresh_token` em `google_connection` cifrado com AES-GCM (chave HKDF do `SESSION_SECRET`), **nunca** no navegador nem no backup; erros 401/403 do Google voltam como 502.
- **Drive:** "Fazer backup agora" usa upload resumable direto do navegador; Cron das 3h envia JSON nos dias configurados + até 15 fotos/noite (mantém os 2 mais recentes de cada tipo; fotos não giram). Fechamentos vão em `Fechamento caixa/<ano>/<mês>/fechamento_caixa_[<slug>_]<dia>_<hora><minuto>.xlsx` (não giram). Agenda sincroniza em `ctx.waitUntil` (falha grava `calendar_sync_error`).

---

## Mapa de arquivos e testes

- **Worker (`cloudflare/`):** `worker.mjs` (entrada e `handleAdmin`), `http.mjs` (CORS/JSON/body), `security-headers.mjs` (CSP e `_headers`), `auth.mjs`, `profiles.mjs` (TOTP/Caixa), `units.mjs`, `catalog.mjs`, `product-expiry.mjs`, `stock.mjs`, `orders.mjs`, `order-receipt.mjs`, `order-tracking.mjs`, `register-closing.mjs`, `register-closing-state.mjs`, `schedule.mjs`, `couriers.mjs`, `coupons.mjs`, `promotions.mjs`, `sales.mjs`, `notice.mjs`, `llms.mjs`, `backup.mjs`, `google.mjs`, `drive-backup.mjs`, `drive-closing.mjs`, `migrations/`.
- **Compartilhado painel/Worker:** `public/script/xlsx.mjs` (motor `.xlsx`; ver "Fechar caixa").
- **Páginas públicas (`public/`):** `pages/stores.html` (`stores.js`), `linktree.html` (`links.js`), `pages/cardapio.html` (`cardapio.js`), `pages/pedido.html` (`pedido.js`), `pages/ajuda.html` (`ajuda.js`), `pages/privacidade.html`, `pages/desenvolvedor.html`, `pages/loja-nao-encontrada.html`, `script/aviso.js`, `script/config.js`, `script/icons.js`, `script/vendor/` (`fflate.js`, `lucide-0.468.0.min.js`).
- **Painel (`public/pages/admin.html`, `public/script/admin/`):** scripts globais carregados nesta ordem (manter igual em `loadAdminScripts` dos testes): `icons.js`, `vendor/fflate.js`, `vendor/qrcode-generator-2.0.4.js`, `core`, `profiles`, `icon-choices`, `icon-picker`, `sheets`, `catalog`, `units`, `orders`, `coupons`, `promotions`, `backup`, `google`, `sales-charts`, `sales`, `manual-order`, `main`; por último o módulo `../script/xlsx.mjs` (nos testes, `XLSX_GLOBALS`).
- **Capturas da Ajuda (`scripts/ajuda/`):** `npm run ajuda:capture` usa banco/R2 locais limpos em `.wrangler/ajuda-state`, `wrangler dev --local` (porta 8787), `seed.mjs` (dados fictícios + `docs/cardapio-com-fotos.zip`) e Chromium via CDP (`cdp.mjs`). **Nunca** capture produção nem dados reais.
- **Testes (`tests/`):**
  - `cloudflare-worker.test.mjs`: usa `MockDatabase` (reconhece SQL por texto — query nova precisa suporte no mock) e injeta `TEST_CLIENT_IP`.
  - `admin-ui.test.mjs`: roda scripts do painel/cardápio/Linktree em `vm` (arrays do `vm` precisam `[...arr]` antes de `deepEqual`); `helpers/read-xlsx.mjs` lê `.xlsx` gerado.
  - `schedule.test.mjs`: datas em Brasília, antecedência e vagas.
  - `assets.test.mjs`: `tailwind.css`, `icons.js` e `?v=N` em dia.
