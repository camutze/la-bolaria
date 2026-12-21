# Tarefas e plano · La Bolaria

Backlog único e plano de implementação, atualizado em 19/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). Segurança: [SEGURANCA.md](./SEGURANCA.md). Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias:** **Implementar** (planejado, sem custo externo — faça na ordem) · **Futuros** (viável, mas depende de decisão, custo ou terceiros — só com aval do usuário) · **Sonho** (grande ou indefinido — precisa de conversa antes de virar plano).

**Tamanho:** **P** = horas, **M** = um dia, **G** = vários dias. **Próxima migration:** `0039`. **Próximo item:** `I33`. **Próxima versão do backup:** `19`.

---

## Aguardando (conferência no uso real, sem desenvolvimento)

- [ ] **Publicação na conta La Bolaria (`la.bolaria.workers.dev`):** Google conectado e primeiro ZIP no Drive já feitos (16/12). Falta conferir: (1) Agenda — aprovar encomenda (cria evento), cancelar (apaga) e rejeitar outra; (2) importar dados antigos, se ainda não feito (`~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip`); (3) passo 9 do [IMPLANTACAO.md](./IMPLANTACAO.md); (4) Cron das 3h (pasta `fotos` até 15/noite e `la-bolaria-dados-*.json` nos dias escolhidos).
- [ ] **Fechamento automático (I21):** numa noite sem fechar o caixa, conferir de manhã a planilha `fechamento_caixa_<loja>_<dia>_03xx.xlsx` no Drive e o aviso "🌙" na aba Pedidos; numa noite fechando à mão, conferir que o automático não fez nada. No Caixa, "Sair" com pedidos no caixa mostra a pergunta. Super Admin: "Fechar caixa" com a lista das lojas.
- [ ] **Fechar caixa (1º real):** conferir `.xlsx` no Excel, banco limpo só com pendentes/encomendas futuras e cópia em `Fechamento caixa › 2026 › 12 - dezembro`.
- [ ] **Domínio próprio:** adiado (17/12); site fica em `la.bolaria.workers.dev` ([SEGURANCA.md](./SEGURANCA.md)). Se vier depois, entra no `ALLOWED_ORIGINS`.
- [ ] **Avaliação no Google:** colar link `https://g.page/r/…/review` em cada loja e conferir botão no Linktree e cartão "Gostou?" no `/p/` entregue.
- [ ] **Google Planilhas (I12) — não funcionou (18/12):** falta a mensagem de erro que aparece no painel. Ativar **Google Sheets API** no projeto `la-bolaria-517803` (`labolariahauer@gmail.com`), sincronizar na aba Vendas e testar "↩️ Voltar à anterior". Se der 400 na API, conferir `npx wrangler tail la --format pretty` e ajustar `salesSheetRequests` (`cloudflare/google-sheets.mjs`).
- [ ] **Pós-auditoria de segurança ([SEGURANCA.md](./SEGURANCA.md)):** login e conexão Google já confirmados com CSP (17/12) e "Sair" confirmado (18/12); falta testar upload de foto nova.
- [ ] **Estoque (I13/I14, migration 0031):** todos os itens estão controlados e "Esgotado" até lançar quantidade. Conferir lançamento (`Enter`, `−`/`+`), limite no cardápio, baixa na aprovação (inclusive encomenda — confirmar regra com a loja), devolução no cancelamento, "Sem controle", "Somente agendado", "Desativado", "Todos os tamanhos" e "Só os esgotados".
- [ ] **Fechar a loja hoje (I15), Painel (I16) e Fim do cardápio no PC (I17):** conferir fechar/reabrir hoje e reabertura automática no dia seguinte; edição linha a linha do Linktree, "➕ Nova loja", faixa de aviso desligada e letra maior no PC; rodapé do cardápio em tela 1366×768.
- [ ] **Pedido sem WhatsApp (I23):** no PC da loja, conferir o sinal sonoro e o título piscando com o painel em segundo plano por mais de 5 min (o navegador pode espaçar a consulta para 1 por minuto); cliente no celular indo para `/p/` com "⏳ Esperando aprovação da loja"; recusa com motivo aparecendo no `/p/`.
- [ ] **Ticket médio e botões do pedido (18/12, migration 0034):** aprovar um pedido real e conferir o número "Ticket médio" e o gráfico na aba Vendas (só conta aprovados a partir de 18/12); no PC da loja, "✅ Aceitar e avisar cliente" abre o WhatsApp com a mensagem (se o navegador bloquear a aba, liberar pop-ups para `la.bolaria.workers.dev`) e "📵 Cliente não encontrado" mostra o motivo no `/p/`.
- [ ] **Estoque e cancelamento (18/12):** no PC/celular da loja, clicar "+" várias vezes seguidas (inclusive enquanto salva) e conferir que o número final é o salvo; "Cancelar e avisar cliente" abre o WhatsApp com a mensagem. Se no celular o "+" do cardápio ainda demorar, anotar modelo do aparelho e navegador.
- [ ] **Coberturas e esgotados (18/12, migration 0035):** no painel, marcar "Só com bolo" em "Coberturas no Bolo" (e "Adicionais"/"Coberturas no Pote", se a loja quiser) e conferir no cardápio que a cobertura sozinha não entra; com o cardápio aberto, zerar o estoque de um item que está na sacola e ver ele sair em até 1–2 min; no gráfico do ticket, trocar Dia/Semana/Mês.
- [ ] **Caixinhas do Caixa, cor do perfil e WhatsApp (18/12, migration 0036):** em Lojas → Acesso do caixa, marcar "Criar e editar produtos" numa loja e, entrando como Caixa, criar um produto (deve aparecer só naquela loja), editar outro e conferir que "Excluir" só aparece nos exclusivos da loja; "Ver Mais vendidos desta loja" abre Vendas sem o seletor de loja. Conferir o topo verde-escuro com "👑 Super Admin" e claro com "🧾 Caixa". "Aceitar e avisar cliente" agora confirma numa janela do painel: a aba do WhatsApp não deve mais ser bloqueada. No "Lançar pedido", digitar um fixo e ver o aviso. Tela de descanso mostra agendados dos próximos dias. Em Cardápio → Categorias, desmarcar "Conta como bolo" em Pudins (e outras que não são bolo) e conferir que a cobertura não vai só com pudim (migration 0037). No celular, rolar o cardápio até o fim: a busca sai e o ↑ aparece no meio (I26).
- [ ] **Banner do cardápio (I25):** no celular da pessoa que testou, abrir o cardápio e conferir que os bolos aparecem sem rolar (faixa verde baixa com logo pequeno e "Nosso Cardápio").
- [ ] **Validade do produto (I28, migration 0038):** no Super Admin, editar/criar um produto sazonais desmarcando "Sem validade" e escolhendo "Mostrar até"; conferir o rótulo "Some em dd/mm" na lista, que o Caixa não vê o campo e que no dia seguinte o produto some do cardápio e é apagado pelo cron da madrugada.
- [ ] **Uso real geral:** (cardápio no celular confirmado em 18/12) tela de descanso `#standby` com os pedidos em letra grande (I22) em PC antigo e filtro "Mostrar" do Histórico; cupons, link `&cupom=` e descontos automáticos. *(Fotos e descrições são responsabilidade da loja.)*

---

## Implementar

Plano gerado pela auditoria completa de código (19/12/2026). **Execute um item por vez**, na ordem **I30 → I31 → I32**, seguindo o ciclo do [AGENTS.md](../AGENTS.md): TDD (`npm test` verde), `git diff --check`, `?v=N` nos arquivos alterados, commit (sem `Co-Authored-By`) + push, backup do D1 antes de migration remota (`I32`), deploy e conferência em produção. Apague cada item daqui ao concluir.

### I30. Endurecimento de segurança no frontend e no Worker (P a M)
- **Passo a passo:**
  1. **Linktree (`public/script/links.js:56,131-150,165,196`):** escapar `name` em `renderIcon` (`escapeHtml(name)` ou validar `/^[a-z0-9-]+$/i`); criar helper `safeLinkUrl(url)` permitindo apenas `^https?:\/\/` ou `./pages/cardapio.html?` antes de atribuir `el.href`; proteger `new URL(unit.instagramUrl)` em `try/catch`; remover a chave duplicada `whatsapp` em `BRAND_ICONS` (linhas 131–146).
  2. **Cor de categoria no cardápio (`public/script/cardapio.js:315,335,435,465-468,516`):** adicionar `safeHexColor(c)` (`/^#[0-9a-f]{6}$/i`, fallback `COR_PADRAO`) ao carregar `menu.categories` e/ou nos pontos de interpolação em `style="..."`.
  3. **Proteger exclusão de imagem no R2 (`cloudflare/catalog.mjs:561,570` e `cloudflare/product-expiry.mjs:40-42`):** antes de `env.IMAGES.delete(key)`, consultar se algum outro produto em `products` ainda referencia aquela `image_key` (impede Caixa com `canEditProducts` de apagar foto usada por produto de outra loja).
  4. **Bypass de cache no `/api/menu` (`cloudflare/catalog.mjs:40-42`):** validar a assinatura HMAC da sessão via `readSession(request, sessionSecret(env, new URL(request.url)))` (0 queries no D1) antes de pular o cache de borda de 60 s.
  5. **Rate limit atômico (`cloudflare/orders.mjs:129-144` e `cloudflare/auth.mjs:165-189`):** adotar o mesmo padrão atômico de `reserveAttempt` (`cloudflare/profiles.mjs:58-65`) com `INSERT … SELECT … WHERE (SELECT COUNT(*) …) < limit` no `env.DB.batch` quando `record === true`.
  6. **Defesa em profundidade no painel e `sales.mjs`:** validar prefixos `https://accounts.google.com/` em `public/script/admin/google.js:117` e `https://docs.google.com/spreadsheets/` em `public/script/admin/sales.js:183,204`; em `cloudflare/sales.mjs:298`, filtrar `unitResets` para o `unitId` quando escopado (Caixa não vê resets de outras lojas). Incrementar `?v=` dos JS alterados.
- **Testes:** `links.js` com `icon` malicioso e `javascript:` URL; `cardapio.js` com `cor` inválida; `catalog.mjs` não deletando foto compartilhada no R2; `/api/menu` com `Authorization: Bearer invalido` servindo cache; `sales.mjs` filtrando `unitResets`.

### I31. Confiabilidade, corridas de UI e vazamentos no frontend (P a M)
- **Passo a passo:**
  1. **Cache do cardápio ao lançar encomenda (`cloudflare/orders.mjs:814`):** trocar `if (!created.order.scheduledDate)` por `if (touchesStock(created.order))` para invalidar o cache do `/api/menu` sempre que o lançamento baixar estoque.
  2. **Cabeçalhos do `/p/<código>` (`cloudflare/worker.mjs:258-259`):** ao reescrever `content="/` no HTML, criar `new Headers(page.headers)` e remover `Content-Length` e `ETag` antes de montar a `Response`.
  3. **Trava contra cliques duplos e respostas fora de ordem no painel:**
     - `public/script/admin/orders.js:626-684,886-889`: manter um `Set` de `orderId` em andamento (`inFlightOrders`), recusar reentrada em `performOrderAction` e renderizar botões desabilitados durante o poll de 20 s; adicionar contador monotônico em `refreshOrders` (`orders.js:543`) e `loadSalesReport` (`sales.js:127`) para ignorar respostas antigas.
     - `public/script/admin/catalog.js:706-759`: desabilitar o botão de submit em `try/finally` durante `saveProduct` (evita produto duplicado e foto órfã no R2).
     - `public/script/admin/backup.js:122-155`: desabilitar o botão de submit em `try/finally` durante `importBackup` e checar `file.size > MAX_BACKUP_ZIP_BYTES` **antes** de `await file.arrayBuffer()`.
  4. **Vazamentos e edge cases de UI:**
     - `public/script/admin/main.js:423-429` e `catalog.js:578-615`: guardar e revogar `URL.revokeObjectURL(...)` ao trocar a prévia de foto, em `resetProductForm()` e em `editProduct()`.
     - `public/script/cardapio.js:1008-1026`: se `#product-detail` estiver aberto durante `refreshStock()`, atualizar o estoque exibido nele.
     - `public/script/admin/core.js:20`: envolver `localStorage.getItem('labolaria-admin-token')` em `try/catch`.
  5. Incrementar `?v=` de todos os JS alterados nos HTMLs correspondentes.
- **Testes:** `orders.mjs` invalidando cache em lançamento agendado; `/p/` sem `Content-Length` obsoleto; testes em `admin-ui.test.mjs` para `inFlightOrders`, `saveProduct`/`importBackup` busy guard, tamanho antes de `arrayBuffer()` e `revokeObjectURL`.

### I32. Otimização de D1, polling em segundo plano e higiene de R2/sessões (P, migration `0039`)
- **Passo a passo:**
  1. **Migration `0039_rate_limit_indexes.sql`:** criar índices `CREATE INDEX IF NOT EXISTS idx_order_rate_limits_attempted ON order_rate_limits (attempted_at);` e `CREATE INDEX IF NOT EXISTS idx_login_attempts_attempted ON login_attempts (attempted_at);`.
  2. **Poupar escritas no D1 durante `/api/orders/by-code/:code` (`cloudflare/orders.mjs:129,711`):** em `checkOrderRateLimit`, só rodar `DELETE FROM order_rate_limits WHERE attempted_at < ?` quando `record === true` (ou mover limpeza periódica para o cron), evitando full-table scan/write a cada poll de 20 s de clientes válidos.
  3. **Paralelizar verificação de sessão no `handleAdmin` (`cloudflare/worker.mjs:93-104`):** rodar `isSessionRevoked`, `getLinkedGoogleAdmin` e `readCashierAccess`/`readAdminAccess` em paralelo com `Promise.all` (reduz 3 round-trips sequenciais para 1).
  4. **Polling em aba oculta e timer de aviso:**
     - `public/script/cardapio.js:2570-2576`: no `setInterval(everyMinute, 60_000)`, pular quando `document.hidden === true` (o `visibilitychange` já atualiza ao voltar).
     - `public/script/admin/orders.js:893`: só chamar `refreshStandbyBoard({ pending: false })` quando `isStandbyVisible() && document.visibilityState !== 'hidden'`.
     - `public/script/aviso.js:136`: só rodar o `setInterval` de 1 s quando `promo.endsAt - Date.now() < 86400000`, pular quando `document.hidden`, e dar `clearInterval` ao vencer.
  5. **Fotos órfãs no R2 após restauração (`cloudflare/backup.mjs:656`):** antes de `replaceBackup`, listar as `image_key` antigas de `products` e, após o commit, apagar em lote (`env.IMAGES.delete(orphans)`) as que não forem mais usadas. *(Opcional: limitar retenção de `revoked_sessions` de Caixa em `cloudflare/auth.mjs:232`.)*
  6. Incrementar `?v=` dos JS alterados; **publicar com backup do D1 + `npm run db:migrate:remote` (migration `0039`) antes de `npm run deploy:worker`**.
- **Testes:** query de `checkOrderRateLimit` com `record: false` sem executar `DELETE`; `handleAdmin` em paralelo; `cardapio.js`/`orders.js`/`aviso.js` respeitando `document.hidden`; `import/apply` removendo fotos antigas órfãs do R2.

---

## Futuros

### 10. Histórico de pedidos depois do fechamento (P a M, opcional)
- O ticket médio já tem a tabela `sales_orders` (0034). Falta guardar Entrega vs. Retirada e forma de pagamento por dia e loja (colunas novas em `sales_orders`) depois que o fechamento apaga `orders`, alimentando novos gráficos na aba Vendas.

### 2. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)
- **Escopo (16/12/2026):** só a confirmação (aprovação) ao cliente, enquanto gratuita (template de utilidade dentro da janela de 24 h aberta pela mensagem do cliente; fora dela, volta ao envio manual). *Atenção:* desde o I23 (18/12/2026) o cliente não manda mais mensagem pelo WhatsApp ao enviar o pedido; conferir se a janela de 24 h ainda se aplica ou se cada disparo passaria a ser cobrado pela Meta antes de avançar.
- **Pré-requisitos (usuário):** portfólio/app Meta com WhatsApp, coexistência no número da loja, template `pedido_aprovado_cliente` (`pt_BR`, utilidade), token permanente e webhook para registrar janela de 24 h. *(Meta pode exigir cartão mesmo no uso gratuito — só com aval do usuário.)*
- **Plano resumido:** secrets `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` e var `WHATSAPP_PHONE_NUMBER_ID` (sem elas, tudo segue igual); colunas `orders.whatsapp_opt_in`, `whatsapp_status`, `whatsapp_error`; `cloudflare/whatsapp.mjs` via `ctx.waitUntil`; opt-in no cardápio; etiqueta/reenvio no painel; webhook validando `X-Hub-Signature-256`.
- **Defina com o usuário:** número por loja ou central; quais mensagens valem o custo após o I23.

### 3. Mensagem automática do andamento do pedido (P, depende do item 2)
- Disparar template automático (ex.: `pedido_saiu_entrega` com `/p/<código>`) ao avançar etapas no painel; hoje o botão "📲 Avisar cliente" abre o envio manual.

### 4. Cupons e descontos: próximos passos (P a M)
- Ideias opcionais: um uso por cliente (`customer_phone` + `coupon_code`); cupom por categoria (`category_ids`); relatório de retorno por cupom; frete grátis como cupom (`free_delivery`); combos "leve 3, pague 2" (`min_quantity`); descontos automáticos por categoria.

### 5. Motoboys: cadastro, despacho em lote, itinerário e aplicativo (G, em fases — em espera desde 17/12)
- **Já decidido pelo usuário:** vinculado a uma loja (`couriers.unit_id`); taxa fixa por entrega gravada no pedido (`orders.courier_fee_cents`), entrando no fechamento; app como **APK direto (sem loja)** em repositório separado (`la-bolaria-motoboy`) abrindo `/pages/motoboy` numa WebView.
- **Fases:** (1) Cadastro de motoboys + aba "🛵 Entregas" com despacho em lote (passa para "Saiu para entrega" e gera mensagem WhatsApp com rota `/maps/dir/` gratuita de até ~9 paradas); (2) Ordenação por vizinho mais próximo (Haversine) usando localização opcional do cliente (`navigator.geolocation`), Nominatim/OSM (testar antes) e ajuste manual; (3) Tela `/pages/motoboy` com login por WhatsApp + código 6 dígitos (escopo `courier`, `401` em `/api/admin/*`) e baixa "Entregue"; (4) Sonho: rastreamento ao vivo via serviço nativo Android no APK + Leaflet/OSM (`courier_positions`, apagada ao terminar o despacho; atualizar política de privacidade).
- **Defina com o usuário:** escopo da 1ª entrega; se cliente vê rota ao vivo no `/p/`; se pede localização no cardápio; se ponto (entrada/saída) ainda interessa.

### 6. Fluxo de trabalho com agentes (P, processo)
- Avaliar 3 subagentes em `.claude/agents/` (`executor` Sonnet, `pesquisador` Haiku, `revisor` Opus) medindo custo/correções em 2 itens e protótipo estático para telas novas.
- **Defina com o usuário:** o que é "trail para criar grafo"; se subagentes ficam no repo (público) ou em `~/.claude/agents/`.

### 7. Navegador de depuração para o agente (P)
- Trocar a cópia do perfil pessoal (`~/snap/chromium/common/la-bolaria-depuracao`, apagar depois) por perfil dedicado só com `labolariahauer@gmail.com` e script `npm run navegador:depuracao` com porta apenas local (`127.0.0.1:9222`).

### 9. Integração com o iFood e a 99 (M a G, depende das plataformas)
- Caminhos: (a) receber pedidos no painel via API de parceiros (exige homologação e conferir CPU/webhook no plano grátis); (b) sincronizar cardápio/preços; (c) só lançar pedidos das plataformas no fechamento (`orders.source` = `ifood`/`99`, gratuito, P).
- **Defina com o usuário:** qual dor resolver primeiro; se começa pela (c); se pedidos de plataforma baixam o estoque.

---

## Sonho

### 1. Pagamento por Pix online + reembolso no pedido negado (G)
- **Estado:** classificado como **Sonho** em 18/12/2026. O I23 entregou só o fluxo novo (pedido sem WhatsApp, página "Esperando aprovação" e `orders.rejection_reason`); as colunas de pagamento (`payment_method`, `payment_status`, `payment_refund_status`, `payment_provider`, `payment_external_id`, `paid_at`) ficam para a migration deste item. `closingWorkbookSheets` já lê esses campos se existirem.
- **Fluxo desejado:** se o cliente escolher PIX no cardápio, paga o QR Code / Copia e Cola **antes** de cair na tela *"Esperando aprovação da loja"* (`/p/`). Se não pagar no prazo (ex.: 15 min), o pedido expira liberando estoque/cupom. Se a loja **aprovar**, segue pago. Se a loja **negar**, dispara **reembolso (devolução) do PIX** (atualizando `payment_refund_status` e `payment_status = 'refunded'`), mantendo o botão de WhatsApp para explicar e exibindo o status do reembolso no `/p/`.
- **Caminhos estudados (conta PJ no Itaú confirmada em 16/12):**
  - **(a) Pix "copia e cola" BR Code sem API (P, grátis):** sem confirmação nem devolução automática (loja confere no extrato).
  - **(b) API Pix do Itaú PJ ou gateway REST (G, pode ter tarifa):** confirmação automática consultando `GET /cob/<txid>` (no `workers.dev` plano grátis não há webhook mTLS na entrada; testar mTLS de saída via `mtls_certificates` com o certificado do Itaú, ou usar gateway REST com estorno nativo).
- **Segurança obrigatória:** credenciais/certificados só em secrets do Worker; menor escopo possível (criar/consultar cobranças `cob` e, se houver estorno automático, **somente devolução do próprio Pix recebido**, nunca "Pix envio" livre); não guardar CPF do pagador; atualizar política de privacidade.
- **Defina com o usuário antes de codificar:** provedor (API Itaú PJ mTLS vs. gateway REST com estorno), tarifa aceitável e uma conta/chave por loja ou central.

### 8. Cadastro de clientes com aprovação (ideia do fre)
- Cliente se cadastra e loja aprova. Definir: finalidade (entrega, fiado ou pedido sem confirmação), se pedido sem cadastro continua, meio de login e impactos em privacidade/backup.

### 11. Portal de vendas (ideia de 17/12/2026)
- Definir público (cliente final com conta/histórico, atacado/revenda ou novos franqueados) e o que falta no cardápio atual.

---

## Descartados (não reabrir sem pedido do usuário)
- Extras do cardápio impresso.
- QR Codes dinâmicos com aba no painel (16/12/2026).
- Limpeza de fotos órfãs no R2.
- Chaves pagas do Google Maps. *(Pagamento online / Pix foi reaberto como Sonho 1 acima.)*
