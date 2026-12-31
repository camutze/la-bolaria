# Tarefas e plano · La Bolaria

Backlog único e plano de implementação, atualizado em 31/12/2026. Regras de trabalho, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). Segurança: [SEGURANCA.md](./SEGURANCA.md). Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias:** **Implementar** (planejado, sem custo externo — faça na ordem) · **Futuros** (viável, mas depende de decisão, custo ou terceiros — só com aval do usuário) · **Sonho** (grande ou indefinido — precisa de conversa antes de virar plano).

**Tamanho:** **P** = horas, **M** = um dia, **G** = vários dias. **Próxima migration:** `0042`. **Próximo item:** `I41`. **Próxima versão do backup:** `20`.

---

## Aguardando (conferência no uso real e decisões da loja, sem desenvolvimento)

- [ ] **Publicação na conta La Bolaria (`la.bolaria.workers.dev`):** conferir: (1) Google Agenda — aprovar encomenda (cria evento), cancelar (apaga) e rejeitar outra; (2) importar backup antigo se ainda não feito (`~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip`); (3) passo 9 do [IMPLANTACAO.md](./IMPLANTACAO.md); (4) Cron das 3h (pasta `fotos` até 15/noite e `la-bolaria-dados-*.json`); (5) upload de foto nova (pós-auditoria CSP).
- [ ] **Fechar caixa manual e automático (I21):** conferir 1º `.xlsx` real no Excel, limpeza só de decididos do dia (mantendo pendentes/encomendas futuras) e cópia no Drive (`Fechamento caixa › ano › mês`). Numa noite sem fechar à mão, conferir o automático das 3h (`🌙`); numa noite fechando à mão, conferir que o automático não faz nada. No Caixa, "Sair" com pedidos fecháveis abre a pergunta.
- [ ] **Decisões pendentes com a loja Hauer (sem programar):**
  - **Cobertura vendida à parte:** decidir com o dono se desmarca **"Só com bolo"** em *Coberturas no Bolo* / *Coberturas no Pote* (Cardápio → Categorias) ou mantém a regra (0035/0037; também desmarcar *"Conta como bolo"* em Pudins/Broas).
  - **Agendar entrega:** decidir horários e regras para ligar *"📅 Funcionamento e agenda de encomendas"* em Lojas (hoje desligada nas duas lojas).
  - **Avaliação no Google:** colar link `https://g.page/r/…/review` em cada loja e conferir no Linktree e no `/p/` entregue.
  - **Domínio próprio:** adiado (17/12); se vier depois, entra em `ALLOWED_ORIGINS`.
- [ ] **Pedidos, IHC, alertas e tela de descanso (I22/I23/I35/I36):** no PC da loja, conferir alerta sonoro + título piscando em segundo plano, atualização automática (10 s visível / 30 s oculto) + contadores nas sub-abas, novos botões (1 ação principal + `⋯ Mais opções`), faixa pós-aprovação sem rolar a página, recusa com motivo (`📵 Cliente não encontrado` aparecendo no `/p/`), tela de descanso `#standby` em PC antigo e `Lançar pedido` com botão flutuante "Acompanhar pedido".
- [ ] **Motoboys e rotas (I33/I34 + `/m/`):** cadastrar motoboy no Super Admin, vincular pedidos em **🛵 Entregas**, testar ordenação automática gratuita, despacho saindo de **Seu local** + link de retirada da loja no WhatsApp e link `/m/<token>` ("Iniciar entrega" com baixa automática em 1 h).
- [ ] **Estoque, validade e operação diária (I13–I17, I25, I26, I28):** conferir ajuste rápido (`−`/`+` clicando rápido sem perder contagem), baixa na aprovação e devolução no cancelamento, "Desativado" / "Sem controle" / "Somente agendado" / "Só os esgotados", validade de produto sazonal ("Some em dd/mm"), "Fechar a loja hoje", edição linha a linha do Linktree, caixinhas do Caixa + cor do perfil (`👑 Super Admin` vs `🧾 Caixa`), banner compacto (I25) e `↑` no fim do cardápio no celular (I26) e PC 1366×768 (I17).
- [ ] **Uso real das novidades (I37–I40):** (I37) testar aviso do navegador ao tentar fechar a aba com Caixa aberto/pendentes, confirmação no botão **Sair** e instalar o painel como app no PC da loja; (I38) no Super Admin → Cardápio → **🖨️ Exportar cardápio PDF**, conferir visual A4 e salvar em PDF; (I39) no cardápio, pôr um bolo na sacola e conferir a sugestão *"Que tal uma cobertura? 🍫"*; (I40) aprovar um agendado para hoje e conferir o bloco *"📅 Encomendas para fazer hoje"* em Pendentes e o selo dourado em Em andamento.
- [ ] **Vendas, cupons e promoções:** aprovar pedidos reais e conferir Ticket médio (Dia/Semana/Mês) e gráficos na aba Vendas; conferir cupons, link `&cupom=` e descontos automáticos.

---

## Implementar

*(Sem itens pendentes no momento — I37, I38, I39 e I40 concluídos em 31/12/2026.)*

---

## Futuros

### F1. Histórico de pedidos depois do fechamento (P a M, opcional)
- O ticket médio já tem a tabela `sales_orders` (0034). Falta guardar Entrega vs. Retirada e forma de pagamento por dia e loja (colunas novas em `sales_orders`) depois que o fechamento apaga `orders`, alimentando novos gráficos na aba Vendas.

### F2. Integração com a API oficial do WhatsApp Business (M, adiado em 21/12/2026)
- **Já decidido (21/12/2026):** **cada loja terá seu próprio WhatsApp** (`units.whatsapp_phone_number_id`, mantendo o app no celular via Coexistência). A mensagem de aprovação leva o link `/p/<código>` para o cliente acompanhar o pedido (hoje já vai no envio manual).
- **Custo × fluxo atual (I23):** na WhatsApp Cloud API (Meta), o gratuito (franquia mensal de respostas de serviço) só vale dentro da **janela de 24 h aberta quando o cliente manda mensagem primeiro**. Como o I23 tirou a obrigação de o cliente enviar o pedido pelo WhatsApp, a loja inicia o contato → exige **Template de Utilidade** pago (**~US$ 0,0068 / ~R$ 0,035–0,04 por mensagem entregue** no Brasil, com cartão no Meta Business; ex.: 500 pedidos/mês × 1 msg ≈ R$ 18–20/mês por loja, × 2 msgs ≈ R$ 35–40/mês).
- **3 caminhos para decidir quando retomar:**
  - **(A) API automática total (~R$ 0,04/msg):** aprovar/recusar/avançar etapa dispara sozinho pelo número da loja com link `/p/<código>`; bônus: a Meta devolve erro oficial se o número não tiver WhatsApp.
  - **(B) Híbrido grátis na janela de 24 h:** botão opcional na tela `/p/<código>` (*"📲 Receber aviso no WhatsApp"*) faz o cliente mandar 1 mensagem abrindo a janela de 24 h → API responde grátis; sem esse clique, cai no botão manual de hoje.
  - **(C) Continuar sem API (R$ 0):** manter o fluxo atual (painel abre o WhatsApp da loja com a mensagem pronta + `/p/<código>`).
- **Pré-requisitos na Meta:** Meta Business Portfolio, app com produto WhatsApp, coexistência em cada número, templates de **Utilidade** (`pt_BR`), token permanente (*System User*) e webhook `https://la.bolaria.workers.dev/api/webhooks/whatsapp`.
- **Arquitetura prevista:** secrets `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (sem elas, tudo segue manual); colunas `units.whatsapp_phone_number_id` e `orders.whatsapp_status`, `whatsapp_message_id`, `whatsapp_error`, `whatsapp_sent_at` (+ tabela `whatsapp_windows` se optar pelo caminho B); módulo `cloudflare/whatsapp.mjs` disparado em `ctx.waitUntil(...)`; webhook validando `X-Hub-Signature-256` em tempo constante; selo de entrega (`Enviado`/`Entregue`/`Lido`/`Falha`) + fallback manual e "Reenviar" no painel; atualizar `public/pages/privacidade.html`.

### F3. Mensagem automática do andamento do pedido (P, depende de F2)
- Disparar template automático (ex.: `pedido_saiu_entrega` com `/p/<código>`) ao avançar etapas no painel; hoje o botão "📲 Avisar cliente" abre o envio manual.

### F4. Combos, cupons e descontos: próximos passos (P a G)
- **Combos (conversa Hauer 18/12):** montar combos (ex.: bolo + cobertura, ou 2 bolos) com preço próprio, baixando o estoque de cada item componente ao aprovar e devolvendo ao cancelar. *(Definir antes: se o cliente escolhe sabores dentro do combo ou se cada combo já tem itens fixos.)*
- **Outros opcionais:** um uso por cliente (`customer_phone` + `coupon_code`); cupom por categoria (`category_ids`); relatório de retorno por cupom; frete grátis como cupom (`free_delivery`); "leve 3, pague 2" (`min_quantity`); descontos automáticos por categoria.

### F5. Motoboys: fases futuras (G — Fases 1 e 2 entregues em 21/12/2026)
- **Já entregue (I33/I34 + `/m/`, migrations `0040`/`0041`, backup v19):** cadastro de motoboys por loja (somente Super Admin), sub-aba **🛵 Entregas** (vínculo, ordem `↑`/`↓`, ordenação automática gratuita via OpenStreetMap/Nominatim + 2-opt, despacho passando para "Saiu para entrega", rota `/maps/dir/` saindo de **Seu local** + link de retirada da loja no WhatsApp, link `/m/<token>` "Iniciar entrega" com baixa automática em 1 h, contador de entregas e soma de frete no painel e na aba `Por motoboy` do `.xlsx`).
- **Fases futuras (só com aval do usuário):** (3) Tela `/pages/motoboy` + APK WebView (`la-bolaria-motoboy`) com login por WhatsApp + código 6 dígitos para o próprio motoboy dar baixa "Entregue"; (4) Sonho: rastreamento ao vivo (`courier_positions`, apagada ao terminar; atualizar política de privacidade).

### F6. Fluxo de trabalho com agentes (P, processo)
- Avaliar 3 subagentes em `.claude/agents/` (`executor` Sonnet, `pesquisador` Haiku, `revisor` Opus) medindo custo/correções em 2 itens e protótipo estático para telas novas.
- **Defina com o usuário:** o que é "trail para criar grafo"; se subagentes ficam no repo (público) ou em `~/.claude/agents/`.

### F7. Navegador de depuração para o agente (P)
- Trocar a cópia do perfil pessoal (`~/snap/chromium/common/la-bolaria-depuracao`, apagar depois) por perfil dedicado só com `labolariahauer@gmail.com` e script `npm run navegador:depuracao` com porta apenas local (`127.0.0.1:9222`).

### F8. Integração com o iFood e a 99 (M a G, depende das plataformas)
- Caminhos: (a) receber pedidos no painel via API de parceiros (exige homologação e conferir CPU/webhook no plano grátis); (b) sincronizar cardápio/preços; (c) só lançar pedidos das plataformas no fechamento (`orders.source` = `ifood`/`99`, gratuito, P).
- **Defina com o usuário:** qual dor resolver primeiro; se começa pela (c); se pedidos de plataforma baixam o estoque.

---

## Sonho

### S1. Pagamento por Pix online + reembolso no pedido negado (G)
- **Estado:** classificado como **Sonho** em 18/12/2026. O I23 entregou só o fluxo novo (pedido sem WhatsApp, página "Esperando aprovação" e `orders.rejection_reason`); as colunas de pagamento (`payment_method`, `payment_status`, `payment_refund_status`, `payment_provider`, `payment_external_id`, `paid_at`) ficam para a migration deste item. `closingWorkbookSheets` já lê esses campos se existirem.
- **Fluxo desejado:** se o cliente escolher PIX no cardápio, paga o QR Code / Copia e Cola **antes** de cair na tela *"Esperando aprovação da loja"* (`/p/`). Se não pagar no prazo (ex.: 15 min), o pedido expira liberando estoque/cupom. Se a loja **aprovar**, segue pago. Se a loja **negar**, dispara **reembolso (devolução) do PIX** (atualizando `payment_refund_status` e `payment_status = 'refunded'`), mantendo o botão de WhatsApp para explicar e exibindo o status do reembolso no `/p/`.
- **Caminhos estudados (conta PJ no Itaú confirmada em 16/12):**
  - **(a) Pix "copia e cola" BR Code sem API (P, grátis):** sem confirmação nem devolução automática (loja confere no extrato).
  - **(b) API Pix do Itaú PJ ou gateway REST (G, pode ter tarifa):** confirmação automática consultando `GET /cob/<txid>` (no `workers.dev` plano grátis não há webhook mTLS na entrada; testar mTLS de saída via `mtls_certificates` com o certificado do Itaú, ou usar gateway REST com estorno nativo).
- **Segurança obrigatória:** credenciais/certificados só em secrets do Worker; menor escopo possível (criar/consultar cobranças `cob` e, se houver estorno automático, **somente devolução do próprio Pix recebido**, nunca "Pix envio" livre); não guardar CPF do pagador; atualizar política de privacidade.
- **Defina com o usuário antes de codificar:** provedor (API Itaú PJ mTLS vs. gateway REST com estorno), tarifa aceitável e uma conta/chave por loja ou central.

### S2. Cadastro de clientes com aprovação (ideia do fre)
- Cliente se cadastra e loja aprova. Definir: finalidade (entrega, fiado ou pedido sem confirmação), se pedido sem cadastro continua, meio de login e impactos em privacidade/backup.

### S3. Portal de vendas (ideia de 17/12/2026)
- Definir público (cliente final com conta/histórico, atacado/revenda ou novos franqueados) e o que falta no cardápio atual.

---

## Descartados (não reabrir sem pedido do usuário)
- Extras do cardápio impresso antigo.
- QR Codes dinâmicos com aba no painel (16/12/2026).
- Varredura periódica de fotos órfãs no R2 *(a restauração de backup já remove órfãs desde o I32)*.
- Chaves pagas do Google Maps. *(Pagamento online / Pix foi reaberto como S1 acima.)*
- Integração com Google Planilhas (removida em 21/12/2026 a pedido do usuário; substituída pelos gráficos nativos da aba Vendas e pelo `.xlsx`).
