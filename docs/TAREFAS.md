# Tarefas e plano · La Bolaria

Backlog único e plano de implementação, atualizado em 18/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). Segurança: [SEGURANCA.md](./SEGURANCA.md). Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias:** **Implementar** (planejado, sem custo externo — faça na ordem) · **Futuros** (viável, mas depende de decisão, custo ou terceiros — só com aval do usuário) · **Sonho** (grande ou indefinido — precisa de conversa antes de virar plano).

**Tamanho:** **P** = horas, **M** = um dia, **G** = vários dias. **Próxima migration:** `0039` (0038 em andamento no I28). **Próximo item:** `I29`. **Próxima versão do backup:** `19` (18 em andamento no I28).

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
- [ ] **Uso real geral:** (cardápio no celular confirmado em 18/12) tela de descanso `#standby` com os pedidos em letra grande (I22) em PC antigo e filtro "Mostrar" do Histórico; cupons, link `&cupom=` e descontos automáticos. *(Fotos e descrições são responsabilidade da loja.)*

---

## Implementar

### I28. Validade do produto (P) — EM ANDAMENTO na branch `i28-validade-produto` (18/12, não publicado)
- **Para o próximo agente:** este trabalho está **só nesta branch**; a `main` não tem nada dele (pode publicar a `main` normalmente). Continue aqui (`git switch i28-validade-produto`), termine os itens de "Falta" abaixo, rode `npm test` e `git diff --check`, faça merge na `main` (`git switch main && git merge i28-validade-produto`), push, backup do D1, `npm run db:migrate:remote` (aplica a **0038**) e **só depois** `npm run deploy:worker` (o código lê `products.expires_on`). Os commits não levam Co-Authored-By. Apague esta seção ao concluir.
- Pedido do usuário: produto com data de validade some e **se apaga sozinho** (ex.: bolo natalino). Os já cadastrados ficam com a caixinha **"Sem validade"** (NULL). **Só o Super Admin** edita, no formulário do produto (Caixa nunca: Worker apaga `validoAte` do body do Caixa).
- **Feito (sem testar):** migration `0038_product_expires_on.sql` (`products.expires_on`, último dia no cardápio); `cloudflare/product-expiry.mjs` (`productExpired`, `validateExpiry`, `isExpiryDate`, `deleteExpiredProducts` até 5 por execução, foto no R2 numa chamada); `catalog.mjs` (`validoAte` no `/api/menu`, vencido some do menu, POST/PUT gravam via `expiryStatement`); `orders.mjs` (vencido = fora do cardápio); `worker.mjs` (apaga no cron `AUTO_CLOSING_CRON` antes do fechamento); `backup.mjs` versão **18** (valida e restaura `expires_on`).
- **Falta:** rodar `npm test` (corrigir mocks: `SELECT … expires_on FROM products`, `UPDATE products SET expires_on`, `SELECT id, image_key FROM products WHERE expires_on`, testes `version, 17` → 18); testes novos (Worker: menu esconde vencido, pedido 409/400, Caixa não grava, cron apaga; backup); painel `catalog.js`: caixinha "Sem validade" (marcada por padrão) + data "Mostrar até" no `#product-form` com `data-super-admin`, preencher ao Editar, enviar `validoAte` (null quando marcada) só se `!isCashier()`, e rótulo "Some em dd/mm" na lista; `?v=` de catalog.js/admin.html; AGENTS.md (0038, próxima 0039, backup 18), manual/ajuda + `npm run ajuda:capture`; commit, push, backup D1, `db:migrate:remote` **antes** do deploy, deploy e conferir.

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
