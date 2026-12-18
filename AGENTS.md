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
- **Migrations:** `0034` cria `sales_orders` (ticket médio); próxima livre é **`0035`**.
- **Cron (`0 6 * * *`, 3h Brasília):** chama `runScheduledBackup` e `completeStaleProgress`. **Cron `5,15,25,35,45,55 6 * * *`** (`AUTO_CLOSING_CRON`, igual no `wrangler.toml`; há teste): `runAutoClosing`, em execução separada para não somar subrequisições ao backup.
- **Limites do plano grátis:** **10 ms de CPU** por requisição e **50 subrequisições**. Por isso o Worker **nunca monta nem abre ZIP de backup** (fica no navegador com `fflate`) e `DRIVE_PHOTOS_PER_RUN = 15` (gasta <45 subrequisições; há teste).
- **Cache:** estáticos não passam pelo Worker (`run_worker_first` com exclusões); `/api/menu` tem 60 s no cache de borda e `no-cache` no navegador; mutações no painel invalidam o POP atual (nos outros POPs, até 60 s).
- **Segurança ([docs/SEGURANCA.md](./docs/SEGURANCA.md)):** CSP rígida sem `unsafe-inline` em script e sem CDN (`public/script/vendor/`); texto de cadastro só via `escapeHtml`/`escapeAdminHtml` (escapam `"` e `'`) ou `textContent`; `ALLOWED_ORIGINS` lista só a produção (`localhost` aceito só no `wrangler dev`, S9); rate limits usam `clientIp(request, url)` e recusam 400 sem `CF-Connecting-IP` fora do localhost (S10).

---

## Decisões de produto e contratos técnicos

### Login, sessão e painel (`cloudflare/auth.mjs`, `public/script/admin/`)
- O login começa com Google Identity Services (`GOOGLE_CLIENT_ID` e `ADMIN_GOOGLE_EMAIL` em `[vars]`; `sub` vinculado em `admin_google_account`). O token intermediário de 10 min não acessa rotas do painel. Super Admin entra com Authenticator ou código de reserva; Caixa usa a senha da própria loja. `GOOGLE_CLIENT_SECRET` (opcional) habilita Drive, Agenda e Planilhas na mesma conta.
- Sessões HMAC-SHA256 com `SESSION_SECRET` (≥32 chars), perfil, versão e `jti` aleatório; ficam em `localStorage` (`labolaria-admin-token`). **Super Admin** expira em 12 h; **Caixa** não expira e só opera na loja da sessão. Sair ou trocar de perfil revoga o `jti`; trocar a senha ou desativar o Caixa revoga todas as sessões daquela loja.
- `handleAdmin` usa uma lista fechada para Caixa: pedidos, Agenda do pedido, PDF, lançamento e fechamento da própria loja; estoque e fechar/reabrir hoje só com a permissão da loja. Novas rotas não ficam liberadas para Caixa por padrão.
- Sem saudação nem nome de pessoa: selo `[data-store-label]` (`labolaria-store-label`) mostra `<LOJAS> · CURITIBA` (ou `CURITIBA`). Tela de descanso `#standby` após 5 min (`STANDBY_IDLE_MS`, em `core.js`), bloqueando o 1º clique ao despertar. Mostra o quadro `#standby-board` (I22, `refreshStandbyBoard`/`renderStandbyBoard` em `orders.js`): pendentes e agendados aprovados de hoje não entregues, até 8 por coluna, **só primeiro nome, itens, horário e loja** (loja só para Super Admin com >1 loja; nunca telefone, endereço, observações nem sobrenome); atualiza junto com `pollPendingOrders` enquanto visível e destaca o pedido novo (`standbyBoard.fresh`).
- Painel (`/pages/admin`) tem 5 abas com hash próprio (`#pedidos`, `#cardapio`, `#cupons`, `#vendas`, `#lojas`), letra maior a partir de 1024 px (`html.admin-root { font-size: 112.5% }`), avisos flutuantes (`showFeedback`) e placeholders genéricos (há teste).

### Lojas, página inicial e Linktree (`cloudflare/units.mjs`, `stores.js`, `links.js`)
- Página inicial (`/`): sem login, "Escolha sua loja" no topo (status aberta/fechada hoje, cardápio e Linktree) e apresentação institucional + "Área do franqueado" embaixo. Rodapé das páginas públicas tem `.admin-access`.
- Linktree (`/<slug>`): template único; botões sem URL ficam ocultos; abre o cardápio com `?unidade=<id>` (o cardápio não tem seletor de loja). `units.link_order` guarda a ordem dos botões (edição linha a linha no cartão da loja); `units.review_url` ativa "⭐ Avalie a gente no Google" no Linktree e no `/p/` entregue.
- **Frete fixo:** `units.delivery_fee_cents` (0–50000 ou `NULL` = a combinar). No cardápio, frete e total aparecem na entrega quando o endereço tem ≥8 chars e 1 número (`deliveryAddressReady`). Referência de 7 km é só orientação manual.
- **Apagar loja:** exige digitar o nome e confirmar contagem de pedidos (`?pedidos=apagar`); limpa `product_units`, pedidos, estoque, vendas e cupons/promoções exclusivos da loja.

### Catálogo, cardápio por loja e estoque (`cloudflare/catalog.mjs`, `cloudflare/stock.mjs`)
- 100% dinâmico do banco; fotos (JPG/PNG/WebP até 5 MB) são convertidas para WebP no painel e validadas por assinatura de bytes (S7); R2 só guarda WebP.
- Até 10 tamanhos (`product_variants`, chave `produto|tamanho`; "Médio"/"Média" pré-selecionado se disponível; `products.price_cents` guarda o menor preço).
- **Cardápio por loja:** `products.all_units = 1` (todas, inclusive novas) ou só as de `product_units`; Worker recusa com 409 pedido/cupom de produto fora da loja.
- **Estoque e caixas (`stock.mjs`):** três caixas por produto sem tamanhos ou por tamanho (globais entre lojas): **Sem controle** (`track_stock = 0`), **Somente agendado** (`made_to_order = 1`, exige data e nunca tem estoque) e **Desativado** (`available = 0`, some do cardápio e bloqueia pedido, preservando estoque). Sem as duas primeiras, é **controlado** por loja em `product_stock` (controlado sem linha = `0` = Esgotado; 0031 marcou todos os itens como controlados).
  - **Invariante:** só itens controlados e não sob encomenda têm linha em `product_stock` (`trackedKeys`/`keepStockStatement`).
  - **Todo pedido** (imediato ou agendado) usa estoque: `prepareOrder` recusa com 409 (`stock: 'short'`) acima do disponível; pendente não reserva; aprovação e "Lançar pedido" baixam no `batch` (`takeStockStatements`); cancelamento devolve (`returnStockStatements`) salvo se `counted_at` mudou depois; rejeitar não mexe.
  - Painel salva estoque em `PUT /api/admin/stock` (botões `−`/`+` com debounce de 700 ms) e caixas em `PATCH /api/admin/products/<id>/stock-flags`.

### Cardápio público e aviso (`public/script/cardapio.js`, `public/script/aviso.js`, `cloudflare/notice.mjs`)
- `style.css` começa com `[hidden] { display: none !important; }` (para não perder para classes `flex` do Tailwind).
- **Banner do cardápio no celular (I25):** abaixo de 768 px, `.menu-hero` vira faixa baixa (logo de 3,5 rem ao lado do título; frase, pílula, linha e bolhas `.menu-hero__extra` somem), e a faixa "Ofertas de hoje", `#result-info` e o título de categoria (`.menu-section`, descrição em até 2 linhas) encolhem, para os bolos aparecerem na primeira tela (390×844). Regras com duas classes no `style.css` para vencer o Tailwind; o computador não muda.
- Busca flutuante compacta (`.filters-bar[data-compact]`): no celular fica fixa embaixo com `#dock-bag` à esquerda e `#to-top` à direita, sem trazer cabeçalho ao rolar para cima; no PC, ao chegar no rodapé (`data-at-end="true"`), esconde a barra da sacola e centraliza `↑`.
- Grade em 2 colunas desde o celular (botões de tamanho direto no card). Janela `<dialog id="product-detail">` usa `history.pushState` e tem "Ver mais delícias →" + carrinho próprio.
- Faixa de aviso no topo (`admin_settings.site_notice`, `GET|PUT /api/admin/notice`): texto até 120 chars, liga/desliga, loja e validade opcionais; intercala promoção de frete grátis por 6 s uma vez por visita (`sessionStorage`).

### Pedidos, lançar pedido, acompanhamento e PDF (`orders.mjs`, `order-tracking.mjs`, `order-receipt.mjs`)
- **Pedidos públicos (`POST /api/orders`, I23):** WhatsApp do cliente obrigatório (400 sem ele); a loja **não** precisa ter WhatsApp cadastrado; tudo recalculado no Worker; cliente salvo em `localStorage` (`labolaria-cliente`). O cardápio **nunca abre o WhatsApp** ao enviar: grava o pedido e vai para `/p/<código>` ("⏳ Esperando aprovação da loja"). Quem fala com o cliente é a loja, pelas mensagens prontas do painel (aprovação, recusa e etapas). Aprovar/rejeitar é sempre decisão humana explícita (abrir `/a/<código>` logado conta como decisão; o link só existe em mensagens antigas).
- **Botões do pedido pendente (`renderOrders`/`performOrderAction`):** com telefone, "✅ Aceitar e avisar cliente" (`data-notify`; também em "🚚 Aceitar com frete grátis e avisar") abre `about:blank` **no clique, logo após o `confirm`** (`opener = null`), aprova, gera o PDF e leva a aba para o WhatsApp com `buildOrderApprovalMessage` (`openApprovalWhatsApp`; falha na aprovação fecha a aba; aba bloqueada só avisa). "Só aprovar" não abre nada; sem telefone fica só "Aprovar". "📵 Cliente não encontrado" (`data-reject-reason`, `CUSTOMER_NOT_FOUND`) recusa com esse motivo após `confirm`, sem a janela de motivo.
- **Recusa com motivo:** `POST /api/admin/orders/<id>/reject` aceita `{ reason }` opcional (até 200 chars, `normalizeRejectionReason`; vazio grava `NULL`) em `orders.rejection_reason`. O painel pede na janela `#reject-dialog` (sugestões Esgotado / Fora da área de entrega / Loja fechada), depois abre o pedido no Histórico com a "Mensagem de recusa para WhatsApp". `orderView` e `publicOrderView` só devolvem `rejectionReason` quando `status = 'rejected'`; `orderView` devolve também `routeUrl` (Google Maps, botão "🗺️ Ver rota", aceito no painel só com o prefixo `https://www.google.com/maps/dir/`).
- **Aviso de pedido novo (`orderAlerts`, `orders.js`):** com sessão, `GET /api/admin/orders?view=pending` a cada 20 s (`startOrderAlerts` em `loadSessionPanel`, `stopOrderAlerts` em `clearAdminSession`); a 1ª consulta só registra os ids. Id novo: sinal WebAudio (liberado no 1º toque/tecla), título `🔔 (n) Pedido novo!` piscando até interagir, `showFeedback` e destaque no quadro da tela de descanso (não a fecha); redesenha Pendentes preservando os fretes digitados.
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

### Fechar caixa, Mais vendidos e Google Planilhas (`orders.mjs`, `xlsx.mjs`, `sales.mjs`, `google-sheets.mjs`)
- **Motor `.xlsx` (`public/script/xlsx.mjs`, I20):** módulo ESM puro compartilhado: o painel o carrega como `<script type="module">` (depois dos clássicos; expõe `buildXlsx`, `closingWorkbookSheets` e `salesWorkbookSheets` no `window`; `sheets.js` só baixa arquivos e tem `requireXlsxEngine`), e o Worker o importa direto (`buildXlsx(abas, { zip: zipSync, level: 0 })`). Estilos gerados em `XLSX_STYLE` (`tipo` solto ou `tipo:tom` em tabela: zebra, `approved`/`rejected`/`cancelled`/`pending`, `strong`, `total`); abas com `tabColor`, paisagem em 1 página de largura e cabeçalho repetido; `totals` cria a linha TOTAL com `SUBTOTAL(109,…)` fora do filtro e `footer` cria linhas fixas. **Fórmulas só via `xlsxFormula`** (soma de um intervalo); texto de cadastro sempre `inlineStr`. Os rótulos do pedido no módulo (`sheetOrderStatusLabel` etc.) repetem os de `orders.js` (há teste comparando).
- **Fechar caixa:** 2 etapas (`POST /api/admin/orders/close` → navegador gera `.xlsx` com as abas Resumo, Pedidos, Itens, Produtos, Pagamentos e Por loja (>1 loja) e envia cópia em `/close/drive` → `POST /api/admin/orders/purge`). Pendentes e encomendas futuras nunca são apagados. **Por loja (I21):** `close` aceita `{ unitId }` do Super Admin (vazio = todas; Caixa = sempre a dele) e grava `manualAt` em `admin_settings.register_closing` (`register-closing-state.mjs`); `/close/drive?unitId=` põe o slug no nome (`fechamento_caixa_<slug>_<dia>_<hhmm>.xlsx`). Painel: menu `#close-register-units` (Super Admin com >1 loja), aviso `#closing-status` (`GET /api/admin/orders/closing-status`, liberado ao Caixa só da loja dele) e, ao Caixa sair/trocar perfil com pedidos fecháveis, `#exit-dialog` (`exitPanel`/`cashierExitChoice`).
- **Fechamento automático (`register-closing.mjs`, I21):** só na loja **sem fechamento manual nas últimas 24 h**; uma loja e no máximo `MAX_AUTO_ORDERS = 40` pedidos por execução (~3 ms de CPU; o resto, 10 min depois). Às 3h já é o dia seguinte: deixa de fora aprovados com `scheduled_date >= hoje` e pendentes. Grava a tentativa (`autoErrorAt`) **antes** do trabalho pesado (execução cortada não se repete na mesma madrugada), monta o `.xlsx` no Worker (`buildXlsx(…, { zip: zipSync, level: 0 })`, `cashier` vazio = "Fechamento automático"), envia com `saveClosingToDrive` e **só apaga (`DELETE … id IN json_each`) se `saved: true`**; falha ou Drive desconectado não apaga nada e grava `autoError`; loja que falhou só é tentada na noite seguinte. Forma/situação do pagamento usam `paymentMethod`/`paymentStatus`/`paidAt`/`paymentRefundStatus`/`rejectionReason` quando existirem (I23); sem eles, a forma vem da modalidade.
- **Mais vendidos (`product_sales`):** somado na aprovação / descontado no cancelamento no mesmo `batch` (receita sem frete nem cupom; data = `scheduled_date` ou aprovação em Brasília); fechamento de caixa não apaga. `GET /api/admin/reports/sales` devolve `ranking`, `idle` (com `category` e `priceCents`), `timeline` (`DAILY_MAX_DAYS = 62`), `byCategory`, `byUnit` e `byWeekday` (0 = domingo, com `days` = dias com venda). **Ticket médio (`sales_orders`, 0034):** `countSaleStatements`/`uncountSaleStatements` também somam/descontam 1 pedido e a receita dele por dia e loja no mesmo `batch` (pedido sem itens válidos não conta); o relatório devolve `tickets` (`orders`, `revenueCents`, `unit`, `rows`, `byUnit`); zerar a contagem e apagar loja limpam `sales_orders` junto. Só conta aprovados desde 18/12/2026 (sem retroativo).
- **Gráficos da aba Vendas (`sales-charts.js`, `css/admin-charts.css`, I24):** HTML/CSS próprio, sem biblioteca; 6 números + até 8 gráficos do mesmo relatório (evolução, Top 10, categoria, lojas só com "Todas as lojas" e >1 loja, dia da semana seg→dom, tamanhos só se algum produto vendido tem tamanho, e ticket médio por dia/mês e por loja só com pedidos contados — sempre em R$, fora do "Medir por"). Uma série e **um eixo por gráfico** (Receita **ou** Unidades em "Medir os gráficos por", `adminState.salesMetric`; nunca dois eixos), cor oliva, valor na ponta das barras e só na maior coluna, tooltip (`data-tip`, mouse/toque/teclado) e "Ver em tabela" em todo gráfico; nomes sempre por `escapeAdminHtml`. Só o Super Admin vê (aba escondida em `canShowAdminTab` e `403` do Worker ao Caixa, há teste).
- **Google Planilhas (`google-sheets.mjs`):** única sincronização com Google (só sistema → Google), escreve "La Bolaria · Mais vendidos" em `La Bolaria · Planilhas` com 2 planilhas (atual e anterior, `admin_settings.google_sheets_sales`) num só `batchUpdate` (usa escopo `drive.file`, exige Google Sheets API ativada no Google Cloud).

### Backup e Google Drive/Agenda (`backup.mjs`, `google.mjs`, `drive-backup.mjs`, `drive-closing.mjs`)
- **Backup:** formato versão **15** (importa versões `1–15`; a 14 trouxe `orders.rejection_reason`, a 15 a tabela `sales_orders`; até 150 MB ZIP / 20 MB JSON). Fluxo: `/backup/data` + `/media` no navegador (export) e `/import/image` + `/import/apply` + `/import/discard` (import). Nunca recrie as antigas rotas de ZIP no Worker.
- **Credenciais de painel:** `admin_totp` e `unit_cashiers` não entram no backup. A restauração mantém o Authenticator e os acessos de Caixa das lojas com o mesmo ID.
- **Google OAuth:** `state` assinado (10 min, tempo constante); `refresh_token` em `google_connection` cifrado com AES-GCM (chave HKDF do `SESSION_SECRET`), **nunca** no navegador nem no backup; erros 401/403 do Google voltam como 502.
- **Drive:** "Fazer backup agora" usa upload resumable direto do navegador; Cron das 3h envia JSON nos dias configurados + até 15 fotos/noite (mantém os 2 mais recentes de cada tipo; fotos não giram). Fechamentos vão em `Fechamento caixa/<ano>/<mês>/fechamento_caixa_[<slug>_]<dia>_<hora><minuto>.xlsx` (não giram). Agenda sincroniza em `ctx.waitUntil` (falha grava `calendar_sync_error`).

---

## Mapa de arquivos e testes

- **Worker (`cloudflare/`):** `worker.mjs` (entrada e `handleAdmin`), `http.mjs` (CORS/JSON/body), `security-headers.mjs` (CSP e `_headers`), `auth.mjs`, `units.mjs`, `catalog.mjs`, `stock.mjs`, `orders.mjs`, `order-receipt.mjs`, `order-tracking.mjs`, `schedule.mjs`, `coupons.mjs`, `promotions.mjs`, `sales.mjs`, `notice.mjs`, `backup.mjs`, `google.mjs`, `drive-backup.mjs`, `drive-closing.mjs`, `google-sheets.mjs`, `migrations/`.
- **Compartilhado painel/Worker:** `public/script/xlsx.mjs` (motor `.xlsx`; ver "Fechar caixa").
- **Páginas públicas (`public/`):** `pages/stores.html` (`stores.js`), `linktree.html` (`links.js`), `pages/cardapio.html` (`cardapio.js`), `pages/pedido.html` (`pedido.js`), `pages/ajuda.html` (`ajuda.js`), `pages/privacidade.html`, `pages/desenvolvedor.html`, `pages/loja-nao-encontrada.html`, `script/aviso.js`, `script/config.js`, `script/icons.js`, `script/vendor/` (`fflate.js`, `lucide-0.468.0.min.js`).
- **Painel (`public/pages/admin.html`, `public/script/admin/`):** scripts globais carregados nesta ordem (manter igual em `loadAdminScripts` dos testes): `icons.js`, `vendor/fflate.js`, `vendor/qrcode-generator-2.0.4.js`, `core`, `profiles`, `icon-choices`, `icon-picker`, `sheets`, `catalog`, `units`, `orders`, `coupons`, `promotions`, `backup`, `google`, `sales-charts`, `sales`, `manual-order`, `main`; por último o módulo `../script/xlsx.mjs` (nos testes, `XLSX_GLOBALS`).
- **Capturas da Ajuda (`scripts/ajuda/`):** `npm run ajuda:capture` usa banco/R2 locais limpos em `.wrangler/ajuda-state`, `wrangler dev --local` (porta 8787), `seed.mjs` (dados fictícios + `docs/cardapio-com-fotos.zip`) e Chromium via CDP (`cdp.mjs`). **Nunca** capture produção nem dados reais.
- **Testes (`tests/`):**
  - `cloudflare-worker.test.mjs`: usa `MockDatabase` (reconhece SQL por texto — query nova precisa suporte no mock) e injeta `TEST_CLIENT_IP`.
  - `admin-ui.test.mjs`: roda scripts do painel/cardápio/Linktree em `vm` (arrays do `vm` precisam `[...arr]` antes de `deepEqual`); `helpers/read-xlsx.mjs` lê `.xlsx` gerado.
  - `schedule.test.mjs`: datas em Brasília, antecedência e vagas.
  - `assets.test.mjs`: `tailwind.css`, `icons.js` e `?v=N` em dia.
