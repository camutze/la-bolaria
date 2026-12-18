# Tarefas e plano · La Bolaria

Backlog único e plano de implementação, atualizado em 18/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). Segurança: [SEGURANCA.md](./SEGURANCA.md). Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias:** **Implementar** (planejado, sem custo externo — faça na ordem) · **Futuros** (viável, mas depende de decisão, custo ou terceiros — só com aval do usuário) · **Sonho** (grande ou indefinido — precisa de conversa antes de virar plano).

**Tamanho:** **P** = horas, **M** = um dia, **G** = vários dias. **Próxima migration:** `0032`. **Próximo item:** `I25`. **Próxima versão do backup:** `14`.

---

## Aguardando (conferência no uso real, sem desenvolvimento)

- [ ] **Publicação na conta La Bolaria (`la.bolaria.workers.dev`):** Google conectado e primeiro ZIP no Drive já feitos (16/12). Falta conferir: (1) Agenda — aprovar encomenda (cria evento), cancelar (apaga) e rejeitar outra; (2) importar dados antigos, se ainda não feito (`~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip`); (3) passo 9 do [IMPLANTACAO.md](./IMPLANTACAO.md); (4) Cron das 3h (pasta `fotos` até 15/noite e `la-bolaria-dados-*.json` nos dias escolhidos).
- [ ] **Fechar caixa (1º real):** conferir `.xlsx` no Excel, banco limpo só com pendentes/encomendas futuras e cópia em `Fechamento caixa › 2026 › 12 - dezembro`.
- [ ] **Domínio próprio:** adiado (17/12); site fica em `la.bolaria.workers.dev` ([SEGURANCA.md](./SEGURANCA.md)). Se vier depois, entra no `ALLOWED_ORIGINS`.
- [ ] **Avaliação no Google:** colar link `https://g.page/r/…/review` em cada loja e conferir botão no Linktree e cartão "Gostou?" no `/p/` entregue.
- [ ] **Google Planilhas (I12):** ativar **Google Sheets API** no projeto `la-bolaria-517803` (`labolariahauer@gmail.com`), sincronizar na aba Vendas e testar "↩️ Voltar à anterior". Se der 400 na API, conferir `npx wrangler tail la --format pretty` e ajustar `salesSheetRequests` (`cloudflare/google-sheets.mjs`).
- [ ] **Pós-auditoria de segurança ([SEGURANCA.md](./SEGURANCA.md)):** login e conexão Google já confirmados com CSP (17/12); falta testar "Sair" derrubando outra aba e upload de foto nova.
- [ ] **Estoque (I13/I14, migration 0031):** todos os itens estão controlados e "Esgotado" até lançar quantidade. Conferir lançamento (`Enter`, `−`/`+`), limite no cardápio, baixa na aprovação (inclusive encomenda — confirmar regra com a loja), devolução no cancelamento, "Sem controle", "Somente agendado", "Desativado", "Todos os tamanhos" e "Só os esgotados".
- [ ] **Fechar a loja hoje (I15), Painel (I16) e Fim do cardápio no PC (I17):** conferir fechar/reabrir hoje e reabertura automática no dia seguinte; edição linha a linha do Linktree, "➕ Nova loja", faixa de aviso desligada e letra maior no PC; rodapé do cardápio em tela 1366×768.
- [ ] **Uso real geral:** tela de descanso `#standby` em PC antigo e filtro "Mostrar" do Histórico; busca/grade 2 colunas/`↑` no celular; cupons, link `&cupom=` e descontos automáticos. *(Fotos e descrições são responsabilidade da loja.)*

---

## Ordem e regras do ciclo atual (18/12/2026)

O site está em **modo desenvolvedor** para este ciclo. O **I18** é independente e pode entrar a qualquer momento; **I19 a I24** seguem a ordem abaixo:

| Ordem | Item | Tam. | Depende de | Motivo da ordem |
|---|---|---|---|---|
| 1 | **I19** Perfis: Super Admin (Authenticator) + Caixas por loja | G | — | Base: papel e `unitId` da sessão usados por I20–I24. |
| 2 | **I20** Melhoria de todas as planilhas + motor `.xlsx` compartilhado | M | — | I21 precisa do motor `.xlsx` rodando no Worker. |
| 3 | **I21** Fechamento por loja + automático no Cron/Drive + saída do caixa | M | I19, I20 | Depende do isolamento por loja e do motor `.xlsx`. |
| 4 | **I22** Tela de descanso em 5 min com pedidos/agendados em letra grande | M | I19 | Introduz atualização periódica usada no I23. |
| 5 | **I23** Pedido sem WhatsApp obrigatório + "Esperando aprovação" (pronto p/ PIX) | M | I22 | Sem o aviso do painel (I22), a loja não vê pedidos novos. |
| 6 | **I24** Gráficos e KPIs na aba Vendas (Super Admin) | M | I19 | Baixo risco; pode rodar em paralelo ao visual do I20. |
| — | **1** Pagamento PIX online + reembolso no pedido negado | G | I23 | **Sonho** (contrato de banco/API já nasce pronto no I23). |

**Restrições transversais do ciclo (além de [AGENTS.md](../AGENTS.md) e [SEGURANCA.md](./SEGURANCA.md)):**
- **"O que eu não digitei não precisa de mudança":** não altere layout, textos, regras ou rotas fora do escopo do item.
- **10 ms de CPU (plano grátis), inclusive no Cron:** medir antes o PBKDF2 do I19 e a montagem do `.xlsx` no Worker do I21 (saídas: ZIP `level: 0`, uma loja por execução, iterações PBKDF2 calibradas para ~1–2 ms).
- **Segredos fora do backup/Drive:** o balcão acessa o Drive da `labolariahauer@gmail.com`; `admin_totp` e `unit_cashiers` **nunca** entram em `collectBackup`.
- **Sem CDN e sem formula injection:** bibliotecas locais em `public/script/vendor/` com licença no topo e `?v=N`; textos de usuário em planilhas sempre como `inlineStr` (fórmulas só as estáticas do código, como `SUM`/`SUBTOTAL`).

**Decisões em aberto antes do plano final de cada item** *(proposta entre parênteses)*:
1. **I19** — Sessão do caixa sem uso: quanto tempo aberta? *(7 dias, renovando a cada uso)*
2. **I21** — Horário do fechamento automático *(3h, no mesmo Cron do backup)*; falha no Drive *(não apagar nada e avisar no painel)*; Super Admin com várias lojas *(escolhe 1 loja ou todas)*.
3. **I22** — Dados no standby (monitor à vista de clientes): *(primeiro nome, itens, horário e loja — sem telefone nem endereço)*.
4. **I22/I23** — Aviso de pedido novo *(som + título da aba piscando + polling a cada 20 s)*.
5. **I23** — WhatsApp do cliente sem confirmação pelo envio *(aceitável com limite por IP?)*; pagamento na entrega/retirada pergunta dinheiro/cartão? *(não por enquanto)*; motivo da recusa *(opcional com sugestões: esgotado, fora da área, fechado)*.
6. **I24** — Gráficos: *(Chart.js em `vendor/` ~200 KB só no painel, ou SVG próprio sem dependência)*.

**Ciclo de execução por item:** (1) fechar perguntas acima → (2) implementar num branch com TDD (`npm test` verde) → (3) revisar diff contra AGENTS/SEGURANCA → (4) backup D1 antes de migration remota → (5) commit + push + deploy → (6) conferir em produção e **apagar o item daqui**, atualizando `AGENTS.md`, `SEGURANCA.md`, Ajuda e `manual.txt`.

---

## Implementar

### I18. Escolher o ícone vendo os exemplos (P a M)
- **Problema:** o ícone da categoria (`name="icone"`, padrão `cake`) é campo de texto livre e o do botão personalizado é `<select>` em inglês.
- **Solução:** substituir ambos por botão com ícone atual + nome em português que abre uma grade (~40 ícones selecionados) com busca sem acento (1 clique escolhe e fecha; Esc fecha). Continua salvando o nome do Lucide (sem mudança no Worker/banco); nome antigo fora da lista aparece como "outro".
- **Arquivos:** lista única (ex.: `public/script/icon-choices.js`) lida pelo seletor e por `scripts/build-icons.mjs` para incluir os ícones no `icons.js`; painel passa a carregar `icons.js` (`npm run icons:build`, conferir tamanho).
- **Testes:** `admin-ui.test.mjs` (abre, busca sem acento, escolhe, nome antigo) e `assets.test.mjs` (`icons.js` em dia). Atualizar Ajuda e `manual.txt`.

### I19. Perfis de acesso: Super Admin (Google Authenticator) + Caixas por loja (G)
- **Objetivo:** isolar pedidos, estoque e fechamento de cada loja mantendo **uma única Conta Google** (`labolariahauer@gmail.com`) para não quebrar Drive e Agenda.
- **1º login obrigatório (configuração do Super Admin):** após `POST /api/auth/google`, enquanto não existir `admin_totp` confirmado (`enabled_at IS NOT NULL`), **nenhuma rota `/api/admin/*` abre**. O Worker emite token interno curto `stage: 'totp_setup'` (10 min) e o painel abre obrigatoriamente a tela de configurar o Google Authenticator: QR Code **local** (`qrcode-generator` de `package.json` copiado para `public/script/vendor/`), chave manual e confirmação do 1º código de 6 dígitos (`POST /api/auth/totp/confirm`). Fechar a aba antes de confirmar não trava nada (próximo login gera novo QR). Confirmado: mostra **uma única vez 8 códigos de reserva** (botão Copiar + confirmação) e libera sessão `role: 'admin'` (12 h).
- **Cadastro e edição de lojas (Super Admin):** no formulário "Nova loja" e no cartão de cada loja (`units.js` / `units.mjs`), bloco **"Acesso do caixa"**:
  - **1 senha por loja** (definir, trocar ou desativar — trocar/desativar incrementa `session_version` e derruba sessões abertas na hora);
  - **Base obrigatória do caixa:** pedidos da própria loja (listar, aprovar, rejeitar, cancelar, etapas, `/a/<código>`, PDF `/r/`, reenviar Agenda do pedido), lançar pedido manual no cardápio da própria loja e fechar o caixa da própria loja;
  - **Caixinhas opcionais por loja:** `[ ] Alterar estoque da loja` (`GET/PUT /api/admin/stock` só do `unitId`; bloqueado editar produto/preço/foto/categoria e `/stock-flags` globais) e `[ ] Fechar / reabrir a loja hoje` (`POST /api/admin/units/<id>/closed-today` só do `unitId`).
- **Logins seguintes:** `POST /api/auth/google` retorna token interno curto `stage: 'profile_select'` (10 min, sem acesso a `/api/admin/*`) + lista de lojas. Tela **"Quem está acessando?"**: cartão da loja → senha da loja → sessão `role: 'cashier'` presa a `unitId` e `sessionVersion` (loja sem senha mostra "Caixa sem senha configurada"); botão **Super Admin** → apenas os **6 dígitos do Authenticator** (ou código de reserva) → sessão `role: 'admin'` (12 h). Botão **"Trocar perfil"** ao lado de "Sair".
- **Sessão e UX do Caixa:** não desloga em 12 h (validade longa / renovação transparente até sair ou troca de senha); ativa `navigator.wakeLock?.request('screen')` (renovado em `visibilitychange`) para manter o monitor aceso; `/a/<código>` preserva `?aprovar=<id>` durante o login e bloqueia (`403`) pedido de outra loja; no cardápio (`cardapio.js`), `GET /api/admin/session` retorna `{ role, unitId, permissions, email }` e `#bag-launch` só aparece para a loja da sessão (`POST /api/admin/orders` recusa outra loja com `403`).
- **Migration `0032` e segurança:**
  - Tabelas `admin_totp (id CHECK(id=1), secret_encrypted, recovery_hashes, last_used_step, session_version, enabled_at)` e `unit_cashiers (unit_id PK FK CASCADE, password_hash, password_salt, enabled, can_edit_stock, can_close_today, session_version, updated_at)`.
  - `secret_encrypted` em AES-GCM com chave HKDF do `SESSION_SECRET` (contexto separado do Google); TOTP RFC 6238 (janela `±1` de 30 s) com anti-replay atômico em `last_used_step`; senhas e códigos de reserva em PBKDF2-SHA256 com *salt* e comparação em tempo constante; rate limit de 5 erros / 15 min por IP + perfil; `handleAdmin` em **lista branca (*default-deny*)** para `cashier`; alterar/resetar TOTP exige 1 código atual.
  - Excluir `admin_totp` e `unit_cashiers` de `collectBackup`; em `applyBackup`, preservar `admin_totp` e manter `unit_cashiers` das lojas existentes. Documentar comando de emergência `wrangler d1 execute` no `SEGURANCA.md`.
  - Atualizar `login(env)` em `tests/cloudflare-worker.test.mjs` e `scripts/ajuda/seed.mjs` para o novo formato de sessão.
- **Testes:** bloqueio sem `admin_totp`, anti-replay TOTP, isolamento total entre lojas (`403`), permissões opcionais, revogação imediata via `session_version`, backup sem segredos e `applyBackup` preservando 2FA.

### I20. Melhoria de todas as planilhas + motor `.xlsx` compartilhado (M)
- **Motor `.xlsx` compartilhado:** extrair `buildXlsx` (`public/script/admin/sheets.js`) e os helpers de fechamento para módulo puro ESM utilizável no navegador e no Worker (base do I21).
- **Visual e acabamento (`XLSX_STYLES` / `xlsxSheetXml`):** paleta La Bolaria (`#3B4B26`, `#E6EDE2`, `#F5EAC8`, `#FAFBF8`), cor nas abas (`tabColor`), bordas finas, linhas zebradas, alinhamento consistente, novos tipos (`percent`, `sectionHeader`, cores suaves de status Aprovado/Rejeitado/Cancelado, linha de total e `formula` **somente** para fórmulas fixas `SUM`/`SUBTOTAL`), `pageSetup` paisagem ajustado em 1 página de largura + cabeçalho repetido na impressão.
- **Fechamento de caixa (`.xlsx`, `closingWorkbookSheets`):**
  - `Resumo`: loja, operador (ou "Fechamento automático"), data/hora, pedidos com `%` aprovação, valores, **quebra por forma de pagamento** (Entrega / Retirada / PIX), modalidade, origem e resumo por loja (quando >1 loja);
  - `Pedidos`: adicionar **Forma de pagamento**, **Status do pagamento**, **Motivo da recusa**, cor suave por situação e linha `TOTAL` (`SUBTOTAL`);
  - `Itens`: adicionar **Loja**; `Produtos`: adicionar **% unidades**, **% receita**, **Preço médio** e `TOTAL`;
  - Novas abas: `Pagamentos` (consolidado por forma/status) e `Por loja` (quando >1 loja).
- **Mais vendidos (`.xlsx`, `salesWorkbookSheets`):** reestruturar aproveitando tudo que `/api/admin/reports/sales` já devolve: `Resumo` (capa com métricas), `Mais vendidos` (+ categoria, `%` unid., `%` receita, preço médio, destaque produto vs. tamanho, `TOTAL`), `Por dia`/`Por mês` (`timeline`), `Por categoria`, `Por loja` (quando todas), `Por tamanho`, `Por dia da semana` e `Parados` (+ categoria e preço).
- **Google Planilhas (`cloudflare/google-sheets.mjs`):** alinhar métricas (dia da semana, parados com categoria/preço) e revisar espaçamento dos gráficos no `Painel`, mantendo `sync`, `open` e "Voltar à anterior".
- **Testes:** ler `.xlsx` com `tests/helpers/read-xlsx.mjs`, validar novas abas/colunas/`pageSetup`, testar prevenção contra formula injection (`=SUM(A1)` sai como `inlineStr`) e abrir no Excel/LibreOffice.

### I21. Fechamento de caixa por loja, automático no Cron/Drive e escolha ao sair (M)
- **Por loja (manual e automático):** adaptar `/api/admin/orders/close`, `/purge` (`orders.mjs`) e `/close/drive` (`drive-closing.mjs`) para filtrar por `unitId` (obrigatório em `cashier`; opcional em `admin`). No Drive, incluir o slug da loja no arquivo (`fechamento_caixa_<slug>_<dia>_<hora><minuto>.xlsx`).
- **Fechamento automático no Cron (`scheduled` em `worker.mjs`):** após `completeStaleProgress`, para cada loja com pedidos decididos abertos (`approved`/`rejected`/`cancelled` com `closed_at IS NULL`, **nunca** tocando `pending` nem encomendas com `scheduled_date > hoje`): gera `.xlsx` no Worker (motor I20, `cashier = 'Fechamento automático'`), envia ao Drive e **só executa `DELETE` se `saveClosingToDrive` retornar `saved: true`**. Se o Drive falhar ou estiver desconectado, não apaga nada e registra o erro.
- **Saída / Trocar perfil no Caixa (não obrigar fechamento):** se houver pedidos decididos abertos naquela loja, abrir caixa perguntando: **"Fechar o caixa agora e sair"** (fecha a loja, baixa `.xlsx`, envia ao Drive, limpa e sai) ou **"Deixar para o fechamento automático e sair"** (apenas encerra a sessão). Sem pedidos abertos, sai direto. Super Admin sai direto.
- **Testes:** isolamento entre lojas no `close`/`purge`, Cron com Drive ok (salva e limpa) vs. Drive falhando/desconectado (não apaga nada), medição de CPU no Worker, e modal de saída no `admin-ui.test.mjs`.

### I22. Tela de descanso (`#standby`) em 5 min com pedidos em letra grande (M)
- **Tempo:** mudar `STANDBY_IDLE_MS` (`core.js`) de 10 min para **5 min** (`5 * 60 * 1000`).
- **Ativo em Super Admin e Caixa:**
  - **Super Admin:** mostra agendados do dia nas lojas (com nome da loja) e pendentes;
  - **Caixa:** aparece normalmente após 5 min, aumentando em **letra grande** os pedidos daquela loja (pendentes e agendados do dia, sem misturar outra loja).
- **Atualização e usabilidade:** atualiza periodicamente enquanto visível (reaproveitado no polling do I23); mantém despertar com movimento/toque/tecla + `guardStandbyClick`; no Caixa, combinado com `Wake Lock` (I19), o monitor fica aceso exibindo os pedidos em letra grande.
- **Testes:** `STANDBY_IDLE_MS`, renderização por perfil com escape seguro (`escapeAdminHtml`/`textContent`), sem vazar dados sensíveis nem outra loja.

### I23. Pedido sem WhatsApp obrigatório + "Esperando aprovação" (pronto para PIX) (M)
- **Contrato de pagamento (preparado para PIX, operando na entrega/retirada):**
  - Migration `0033`: `orders.payment_method` (`'on_delivery' | 'on_pickup' | 'pix'`, padrão `'on_delivery'`), `payment_provider`, `payment_external_id`, `payment_refund_status` (`NULL | 'pending' | 'refunded' | 'failed'`), `paid_at`, `refunded_at`, `rejection_reason`. Subir `BACKUP_VERSION` para `14` mantendo importação de versões `1–13`.
  - Hoje (sem PIX online ativo): entrega → `'on_delivery'` (*Pagamento na entrega*); retirada → `'on_pickup'` (*Pagamento na retirada*). Quando PIX online for ativado no futuro (Sonho 1), intercepta `'pix'` antes da tela de espera e aciona `refundOrderPayment` na rejeição.
- **Cliente (`cardapio.html`, `cardapio.js`, `pedido.html`, `pedido.js`):**
  - WhatsApp do cliente continua obrigatório no formulário (para a loja contatar depois), mas finalizar o pedido **não abre mais `api.whatsapp.com/send`** nem exige WhatsApp da loja para enviar;
  - Após `POST /api/orders` + `rememberOrder`, redireciona direto para `/p/<publicCode>` em destaque **"⏳ Esperando aprovação da loja"**, com forma de pagamento, indicador de atualização automática, motivo da recusa/status de reembolso quando aplicável, botão opcional "Falar com a loja" e linha do tempo completa (mantendo `publicOrderView` sem endereço/telefone/observações).
- **Painel (`orders.js`, `orders.mjs`):**
  - **Aviso de pedido novo:** polling leve (20–30 s quando visível) na aba Pedidos e no `#standby` com alerta visual/sonoro discreto ao entrar pendente novo (mantendo "Atualizar pedidos" e `/a/<código>`);
  - **Aprovar:** mantém estoque, cupom, vendas, frete e Agenda; destaca botão de WhatsApp ao cliente com confirmação completa + **link `/p/<código>`** (e PDF `/r/` quando aplicável);
  - **Negar (rejeitar):** campo opcional de motivo (`rejectionReason`); se pedido tiver PIX pago (`payment_method === 'pix' && payment_status === 'paid'`), aciona gancho de reembolso; exibe sempre o **botão de enviar WhatsApp para explicar** (com motivo e aviso de reembolso, se houver).
- **Testes:** submit sem abrir WhatsApp, redirecionamento `/p/`, privacidade de `publicOrderView`, aprovação/rejeição com motivo e botão WhatsApp, gancho de reembolso PIX simulado e retrocompatibilidade de backup v1–v13.

### I24. Gráficos e indicadores na aba Vendas do Super Admin (M)
- **Acesso:** exclusivo do Super Admin (`403` para Caixa).
- **KPIs no topo:** Receita em produtos (R$), Unidades vendidas, Média por dia/mês e Produto campeão / Produtos parados.
- **6 gráficos (responsivos, tooltip, paleta La Bolaria, obedecendo filtros de período e loja):**
  1. **Evolução de vendas no período** (barras R$ + linha unidades, por dia ou mês — `report.timeline`);
  2. **Top 10 produtos** (barras horizontais com alternador `Unidades ↔ Receita` — `report.ranking`);
  3. **Receita por categoria** (rosca com `%` — `report.byCategory`);
  4. **Comparativo entre lojas** (colunas R$ e unidades, só quando "Todas as lojas" — `report.byUnit`);
  5. **Vendas por dia da semana (Seg–Dom)** (colunas — calculado de `product_sales.sale_date` em `sales.mjs`, sem migration);
  6. **Tamanhos mais vendidos** (barras horizontais ou rosca — calculado de `ranking[].sizes`, sem migration).
- **Nota:** sem CDN (biblioteca em `public/script/vendor/` com licença ou SVG próprio), empty-state amigável, mantendo ranking, `.xlsx` (I20) e Google Planilhas. *(Bônus opcional futuro: tabela `daily_order_stats` para histórico de Entrega vs. Retirada, forma de pagamento e ticket médio real após o fechamento apagar `orders`.)*
- **Testes:** `byWeekday` e `bySize` em `sales.mjs`, `403` para Caixa, renderização e empty-state em `admin-ui.test.mjs`.

---

## Futuros

### 2. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)
- **Escopo (16/12/2026):** só a confirmação (aprovação) ao cliente, enquanto gratuita (template de utilidade dentro da janela de 24 h aberta pela mensagem do cliente; fora dela, volta ao envio manual). *Atenção:* com o I23 (cliente sem enviar mensagem pelo WhatsApp), conferir se a janela de 24 h ainda se aplica ou se cada disparo passaria a ser cobrado pela Meta antes de avançar.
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

### 1. Pagamento por Pix online + reembolso no pedido negado (G, depende do I23)
- **Estado:** classificado como **Sonho** em 18/12/2026. O I23 já prepara o contrato de dados (`payment_method`, `payment_status`, `payment_refund_status`, `payment_provider`, `payment_external_id`) e os pontos de encaixe, enquanto a loja opera hoje com pagamento na entrega/retirada.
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
