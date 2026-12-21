# Tarefas e plano · La Bolaria

Backlog único e plano de implementação, atualizado em 21/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). Segurança: [SEGURANCA.md](./SEGURANCA.md). Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias:** **Implementar** (planejado, sem custo externo — faça na ordem) · **Futuros** (viável, mas depende de decisão, custo ou terceiros — só com aval do usuário) · **Sonho** (grande ou indefinido — precisa de conversa antes de virar plano).

**Tamanho:** **P** = horas, **M** = um dia, **G** = vários dias. **Próxima migration:** `0041`. **Próximo item:** `I37`. **Próxima versão do backup:** `20`.

---

## Aguardando (conferência no uso real, sem desenvolvimento)

- [ ] **Publicação na conta La Bolaria (`la.bolaria.workers.dev`):** Google conectado e primeiro ZIP no Drive já feitos (16/12). Falta conferir: (1) Agenda — aprovar encomenda (cria evento), cancelar (apaga) e rejeitar outra; (2) importar dados antigos, se ainda não feito (`~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip`); (3) passo 9 do [IMPLANTACAO.md](./IMPLANTACAO.md); (4) Cron das 3h (pasta `fotos` até 15/noite e `la-bolaria-dados-*.json` nos dias escolhidos).
- [ ] **Fechamento automático (I21):** numa noite sem fechar o caixa, conferir de manhã a planilha `fechamento_caixa_<loja>_<dia>_03xx.xlsx` no Drive e o aviso "🌙" na aba Pedidos; numa noite fechando à mão, conferir que o automático não fez nada. No Caixa, "Sair" com pedidos no caixa mostra a pergunta. Super Admin: "Fechar caixa" com a lista das lojas.
- [ ] **Fechar caixa (1º real):** conferir `.xlsx` no Excel, banco limpo só com pendentes/encomendas futuras e cópia em `Fechamento caixa › 2026 › 12 - dezembro`.
- [ ] **Domínio próprio:** adiado (17/12); site fica em `la.bolaria.workers.dev` ([SEGURANCA.md](./SEGURANCA.md)). Se vier depois, entra no `ALLOWED_ORIGINS`.
- [ ] **Avaliação no Google:** colar link `https://g.page/r/…/review` em cada loja e conferir botão no Linktree e cartão "Gostou?" no `/p/` entregue.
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

Plano organizado em ordem de implementação (21/12/2026). Siga o ciclo do [AGENTS.md](../AGENTS.md): TDD (`npm test` verde), `git diff --check`, `?v=N` nos arquivos alterados, commit sem coautoria + push, deploy e conferência em produção. Apague cada item ao concluir.

### 1º · I34. Rota do motoboy saindo de "Seu local" + ordenação automática gratuita do itinerário (P)
- **Partida "Seu local":** em `cloudflare/couriers.mjs` (`buildCourierRouteUrl`), omitir o parâmetro `origin` no link `/maps/dir/?api=1` e enviar apenas `waypoints=End1|End2|…` e `destination=EndN` — assim o Google Maps no celular do motoboy parte automaticamente de **📍 Seu local** seguindo `Seu local → Endereço 1 → … → Endereço N`. Manter o link da loja (`locationUrl`) no topo da mensagem do WhatsApp para a retirada.
- **Ordenação automática gratuita:** na sub-aba `🛵 Entregas` (`public/script/admin/couriers.js`), adicionar botão **"✨ Ordenar melhor rota"** usando geocodificação gratuita do **OpenStreetMap/Nominatim** (respeitando 1 req/s + cache em memória) e algoritmo **Vizinho Mais Próximo + 2-opt** partindo do endereço da loja (`units.delivery_origin_address`). Salvar a nova ordem via `POST /api/admin/couriers/<id>/reorder`, preservar os botões manuais `↑`/`↓` e avisar discretamente caso algum endereço não seja encontrado no mapa (colocando-o no fim).

### 2º · I35. Atualização automática rápida dos pedidos e contadores nas sub-abas (P)
- **Recarga imediata ao voltar para a aba:** ouvir `visibilitychange` e `window.focus` em `public/script/admin/orders.js` para atualizar na hora (< 1 s) a sub-aba aberta (`Pendentes`, `Em andamento`, `🛵 Entregas`, `Agendados`), inclusive quando o operador volta do cardápio após lançar um pedido ou do WhatsApp.
- **Polling mais ágil:** reduzir `ORDER_ALERT_MS` para **8–10 s** com a aba visível (mantendo `30 s` em segundo plano) e atualizar também `Em andamento` / `🛵 Entregas` sem perder checkboxes marcados nem fretes digitados.
- **Contadores vivos nas sub-abas:** exibir badges com quantidade em `Pendentes (N)`, `Em andamento (N)`, `🛵 Entregas (N)` e `Agendados (N)`, destacando `Pendentes` quando chegar pedido novo estando em outra sub-aba.

### 3º · I36. Reorganização de IHC da aba Pedidos — botões e leitura rápida no balcão (M)
- **Pendentes (1 ação principal + 1 secundária + menu `⋯`):** botão principal grande **`✅ Aceitar e avisar`**, botão secundário **`❌ Recusar`** (com **`📵 Cliente não encontrado`** como 1º chip de 1 clique na janela de motivo, ao lado de *Esgotado* e *Fora da área*), e menu discreto **`⋯ Mais`** com *"Só aprovar (sem abrir WhatsApp)"* e *"Aceitar com frete grátis"*.
- **Em andamento (1 próximo passo por vez):** destacar apenas o próximo botão lógico (`👩‍🍳 Iniciar preparo` → `🛵 Saiu para entrega`/`🛍️ Pronto para retirar` → `✅ Entregue`/`✅ Retirado`); alinhar **`📄 PDF`** e **`📲 Avisar cliente`**; mover **`❌ Cancelar`** e pular etapa para o menu **`⋯`** para evitar cliques acidentais.
- **Topo enxuto:** remover parágrafos explicativos longos da aba Pedidos; manter **`➕ Lançar pedido`**, **`💰 Fechar caixa`** e indicador discreto **`↻ Atualizado agora`** (clicável).
- **Escaneabilidade do cartão:** cabeçalho com horário, nome, selo **`🛵 Entrega`** / **`🏪 Retirada`** e total em destaque; itens com fonte maior para leitura na cozinha; observações em faixa amarela destacada.

---

## Futuros

### 10. Histórico de pedidos depois do fechamento (P a M, opcional)
- O ticket médio já tem a tabela `sales_orders` (0034). Falta guardar Entrega vs. Retirada e forma de pagamento por dia e loja (colunas novas em `sales_orders`) depois que o fechamento apaga `orders`, alimentando novos gráficos na aba Vendas.

### 2. Integração com a API oficial do WhatsApp Business (M, adiado em 21/12/2026)
- **Já decidido (21/12/2026):** **cada loja terá seu próprio WhatsApp** (`units.whatsapp_phone_number_id`, mantendo o app no celular via Coexistência). A mensagem de aprovação leva o link `/p/<código>` para o cliente acompanhar o pedido (hoje já vai no envio manual).
- **Custo × fluxo atual (I23):** na WhatsApp Cloud API (Meta), o gratuito (franquia mensal de respostas de serviço) só vale dentro da **janela de 24 h aberta quando o cliente manda mensagem primeiro**. Como o I23 tirou a obrigação de o cliente enviar o pedido pelo WhatsApp, a loja inicia o contato → exige **Template de Utilidade** pago (**~US$ 0,0068 / ~R$ 0,035–0,04 por mensagem entregue** no Brasil, com cartão no Meta Business; ex.: 500 pedidos/mês × 1 msg ≈ R$ 18–20/mês por loja, × 2 msgs ≈ R$ 35–40/mês).
- **3 caminhos para decidir quando retomar:**
  - **(A) API automática total (~R$ 0,04/msg):** aprovar/recusar/avançar etapa dispara sozinho pelo número da loja com link `/p/<código>`; bônus: a Meta devolve erro oficial se o número não tiver WhatsApp.
  - **(B) Híbrido grátis na janela de 24 h:** botão opcional na tela `/p/<código>` (*"📲 Receber aviso no WhatsApp"*) faz o cliente mandar 1 mensagem abrindo a janela de 24 h → API responde grátis; sem esse clique, cai no botão manual de hoje.
  - **(C) Continuar sem API (R$ 0):** manter o fluxo atual (painel abre o WhatsApp da loja com a mensagem pronta + `/p/<código>`).
- **Pré-requisitos na Meta:** Meta Business Portfolio, app com produto WhatsApp, coexistência em cada número, templates de **Utilidade** (`pt_BR`), token permanente (*System User*) e webhook `https://la.bolaria.workers.dev/api/webhooks/whatsapp`.
- **Arquitetura prevista:** secrets `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (sem elas, tudo segue manual); colunas `units.whatsapp_phone_number_id` e `orders.whatsapp_status`, `whatsapp_message_id`, `whatsapp_error`, `whatsapp_sent_at` (+ tabela `whatsapp_windows` se optar pelo caminho B); módulo `cloudflare/whatsapp.mjs` disparado em `ctx.waitUntil(...)`; webhook validando `X-Hub-Signature-256` em tempo constante; selo de entrega (`Enviado`/`Entregue`/`Lido`/`Falha`) + fallback manual e "Reenviar" no painel; atualizar `public/pages/privacidade.html`.

### 3. Mensagem automática do andamento do pedido (P, depende do item 2)
- Disparar template automático (ex.: `pedido_saiu_entrega` com `/p/<código>`) ao avançar etapas no painel; hoje o botão "📲 Avisar cliente" abre o envio manual.

### 4. Cupons e descontos: próximos passos (P a M)
- Ideias opcionais: um uso por cliente (`customer_phone` + `coupon_code`); cupom por categoria (`category_ids`); relatório de retorno por cupom; frete grátis como cupom (`free_delivery`); combos "leve 3, pague 2" (`min_quantity`); descontos automáticos por categoria.

### 5. Motoboys: fases futuras (G — Fase 1 entregue em I33, 21/12/2026)
- **Já entregue (I33, migration `0040`, backup v19):** cadastro de motoboys por loja (somente Super Admin em **Lojas e backup**), sub-aba **🛵 Entregas** em Pedidos (vínculo, ordem `↑`/`↓`, despacho passando para "Saiu para entrega" + rota gratuita `/maps/dir/` saindo de `units.delivery_origin_address` + WhatsApp do motoboy, contador de entregas feitas e soma do frete cobrado no painel e na aba `Por motoboy` do fechamento `.xlsx`).
- **Fases futuras (só com aval do usuário):** *(a ordenação automática gratuita da rota foi promovida para `I34` acima)*; (3) Tela `/pages/motoboy` + APK WebView (`la-bolaria-motoboy`) com login por WhatsApp + código 6 dígitos para o próprio motoboy dar baixa "Entregue"; (4) Sonho: rastreamento ao vivo (`courier_positions`, apagada ao terminar; atualizar política de privacidade).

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
- Integração com Google Planilhas (removida em 21/12/2026 a pedido do usuário; substituída pelos gráficos nativos da aba Vendas e pelo `.xlsx`).
