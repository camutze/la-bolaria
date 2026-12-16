# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 16/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0019).

## Aguardando (sem desenvolvimento)

- [ ] **Terminar a publicação na La Bolaria (plano para 16/12/2026).** O site está no ar em `https://la.bolaria.workers.dev` desde 15/12/2026, na conta Cloudflare da La Bolaria: D1, R2, migrations 0001 a 0018 (conferido em 15/12/2026), `SESSION_SECRET` e `GOOGLE_CLIENT_SECRET` gravados, login pelo ID do cliente `654111692373-…` (projeto "La Bolaria" no Google Cloud da conta `labolariahauer@gmail.com`; o projeto antigo, `467302088209-…`, da conta pessoal do desenvolvedor, não é mais usado). O login no painel funciona. No Google Cloud já estão: APIs do Drive e do Agenda, escopos `drive.file` (não confidencial) e `calendar.events` (confidencial), a política em `/privacidade` e o app publicado, sem enviar para verificação (desnecessário para uma conta só). Na ordem:
  1. ~~Conectar o Google~~ e 2. ~~"Fazer backup agora"~~: **feitos em 16/12/2026.** O Google está conectado com a `labolariahauer@gmail.com` (Drive e Agenda), e o primeiro ZIP (`la-bolaria-backup-2026-12-16-0934.zip`) foi para "La Bolaria · Backups". A causa da falha era a chave secreta (`invalid_client`); ela foi trocada (ver AGENTS, "Conexão Google em produção"). Se um dia der erro de novo, o `?google=<status>` do painel vem de `handleGoogleCallback` (`cloudflare/google.mjs`), e `npx wrangler tail la --format pretty` mostra o motivo (`Google token exchange failed <status> <erro>`).
  3. **Testar a Agenda:** criar uma encomenda de teste, aprovar (o evento aparece na agenda da conta), cancelar (o evento some) e rejeitar outra.
  4. **Importar os dados antigos**, se ainda não foi feito: `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup" → "Importar e substituir dados". Depois, um "Fazer backup agora" para já ter os dados no Drive.
  5. **Conferir o resto do passo 9 do IMPLANTACAO:** página inicial, Linktree de cada loja (`/<slug>`), cardápio, um pedido de teste até o WhatsApp, aprovação com PDF e rejeição.
  6. **Dias seguintes:** ver se o Cron das 3h criou a pasta "fotos" (até 15 fotos por noite) e, numa segunda ou quinta, um `la-bolaria-dados-….json`. Depois disso, apagar este item e atualizar o AGENTS ("Google Drive e Agenda") com a conta usada.
- [ ] Primeiro "Fechar caixa" de verdade: conferir a planilha (.xlsx) no Excel, se o banco ficou só com os pendentes e as encomendas futuras e se a cópia apareceu no Drive em `Fechamento caixa › 2026 › 12 - dezembro` (no ar desde 16/12/2026).
- [ ] Domínio próprio: aguardando a Cléia comprar. Ele entra na publicação acima.
- [ ] Conferir no uso real o que os testes e os prints não cobrem:
  - painel com login Google: tela de espera de 20 min (`#standby`) e o filtro "Mostrar" do Histórico;
  - celular de verdade: tocar na busca que fica embaixo e ver o teclado abrir sem cobrir o campo;
  - pedido real no WhatsApp: a última linha "Clique em enviar ——>" ao lado do botão de enviar;
  - cupons: criar um cupom de verdade, aplicar na sacola, aprovar (o contador sobe), rejeitar outro (a reserva volta) e ver o desconto no PDF e na planilha do fechamento;
  - link do cupom: copiar pelo "🔗 Link", abrir no celular e ver o cupom entrar sozinho ao adicionar um produto;
  - descontos: criar um para um produto e outro para a loja toda; conferir a etiqueta, o preço riscado, a faixa "Ofertas de hoje" e o pedido no WhatsApp.
  - planilha do cardápio: baixar, abrir no Excel e no Google Planilhas, mudar um preço, salvar e importar de volta (no Google Planilhas, baixar como .xlsx ou .csv).
  - Google Agenda: ver os passos 3 e 6 do primeiro item desta lista.

Fotos e descrições são responsabilidade da loja e entram pelo painel. Em 14/12/2026 faltavam 16 fotos, e só 2 dos 116 produtos tinham descrição (o botão "Expandir" mostra a descrição inteira).

## Ordem sugerida (planejamento de 16/12/2026)

| # | Item | Tamanho | Por que nesta posição |
|---|---|---|---|
| 1 | Aviso de inauguração (16/01) | P | Tem data: precisa estar no ar bem antes de 16/01/2027 e sair depois. |
| 2 | QR Codes dinâmicos | M | A funcionalidade vem antes dos adesivos de avaliação da Hauer, que serão impressos depois dela. |
| 3 | Rotatividade dos itens | M | Precisa existir antes do primeiro fechamento real; cada fechamento sem ela perde histórico. |
| 4 | Lançar pedido pelo painel | M | Útil desde o primeiro dia de loja aberta, mas a loja sobrevive sem ele no começo. |
| 5 | Pix (Itaú) | P a G | Depende de decisões do usuário e da liberação da API no Itaú (conta PJ). |
| 6–7 | WhatsApp automático | M | Depende da Meta (coexistência, template aprovado) e de conferir o preço. |
| 8–11 | Demais futuros | — | Sem pressa; cada um tem perguntas abertas. |
| 12–13 | Sonho | G | Precisam de conversa antes de virar plano. |

Os itens 1 a 4 são de **Implementar** (sem custo, sem terceiros). Do 5 em diante, só com o aval do usuário.

## Implementar

### 1. Aviso de inauguração em 16/01/2027 (P)

**Ideia do usuário (16/12/2026):** um aviso da inauguração no dia 16 de janeiro, num lugar fácil de apagar depois, direto no código.

**Proposta**
- **Um arquivo só:** `public/script/aviso.js`, com uma constante no topo (`texto`, `lojas` — os slugs em que aparece, ou todas — e `ate`, a data em que some). O script insere uma faixa fina no topo da página, com o próprio CSS (sem tocar no `style.css`), e não faz nada depois de `ate` (fim do dia em Brasília, como o `isUnitOpenToday`).
- **Onde:** página inicial (`/`), Linktree e cardápio, com uma linha `<script src="/script/aviso.js?v=1" defer></script>` em cada HTML.
- **Para apagar:** remover o arquivo e as linhas que o carregam (`grep -rn "aviso.js" public/`). Mesmo esquecido, ele some sozinho depois da data.
- **Testes** (`tests/admin-ui.test.mjs`, em `vm`): aparece antes da data e na loja certa; não aparece depois da data nem em outra loja; o texto entra por `textContent`.

**Defina com o usuário:** o texto exato (sugestão: "🎉 Inauguração da La Bolaria Hauer em 16 de janeiro! Venha nos visitar."), quais lojas e páginas, e se a faixa tem um link (por exemplo, o endereço no Maps).

### 2. QR Codes dinâmicos, com aba própria no painel (M)

**Ideia do usuário (16/12/2026):** uma aba "QR Codes" no painel para criar QR Codes permanentes cujo destino muda pelo painel, sem reimprimir. Origem: adesivos de avaliação no Google da Hauer. Também para cardápio, embalagens, campanhas e cupons. Pediu análise, melhorias e plano, **sem implementar ainda**.

**Como funciona:** o QR impresso guarda um endereço do próprio site (por exemplo, `https://la.bolaria.workers.dev/q/hauer`), e o Worker redireciona para o destino gravado no D1. Trocar o destino no painel muda para onde todos os adesivos já impressos levam.

**O que o projeto já tem e será reaproveitado**
- Links curtos no Worker (`/p/`, `/a/`, `/r/` em `cloudflare/worker.mjs`, com os prefixos em `RESERVED_UNIT_SLUGS`): o `/q/` entra do mesmo jeito.
- Regra de slug das lojas (`validUnitSlug`) e de URL (`isHttpsUrl`).
- A biblioteca `qrcode-generator` (MIT), já usada no PDF do pedido: a mesma vai para o painel (`public/script/admin/vendor/`, como o `fflate`), que gera o PNG e o SVG no navegador, sem custo de CPU no Worker.
- O link do cupom (`/pages/cardapio?unidade=<id>&cupom=CODIGO`) e o Linktree (`/<slug>`) como destinos prontos.
- O padrão das abas do painel (endereço próprio `#qrcodes`, avisos por `showFeedback`, carga pelos scripts comuns) e do backup.

**Melhorias sugeridas sobre a ideia original**
- **Endereço curto:** `/q/hauer` em vez de `/qrcode/hauer` (decidido em 16/12/2026). Endereço curto gera um QR menos denso, que lê melhor em adesivo pequeno ou embalagem.
- **⚠️ Domínio próprio:** o QR impresso leva o domínio dentro. Se os adesivos forem impressos com `la.bolaria.workers.dev` e depois a loja passar para o domínio próprio, o `workers.dev` **tem de continuar no ar para sempre** (`workers_dev = true` no `wrangler.toml`; nunca desligar). O ideal é comprar o domínio antes de imprimir. Registrar no AGENTS como regra.
- **Destinos internos como caminho** (`/hauer`, `/pages/cardapio?unidade=…`), não como endereço completo: continuam valendo quando o domínio mudar.
- **O slug não muda depois de criado** (como o código do cupom): ele está impresso.
- **Pausar em vez de quebrar:** um QR pausado leva ao Linktree da loja (ou à página inicial), nunca a um erro. Excluir pede para digitar o slug e avisa que os impressos param de funcionar.
- **Atalhos de destino:** "Avaliação no Google" (cola-se o link "Pedir avaliações" do Perfil da Empresa no Google, com a dica na tela), "Linktree da loja", "Cardápio da loja", "Cardápio com cupom" (escolhe o cupom) e "Link livre" (só `https://`).
- **Estatísticas sem dados pessoais:** só contagem por dia (nada de IP ou aparelho), então a política de privacidade não muda. Robôs de prévia (WhatsApp, Facebook, Google, Telegram e afins, pelo `User-Agent`) e requisições `HEAD` não contam.
- **QR robusto para impressão:** correção de erro nível Q (aguenta arranhão e sujeira), margem de 4 módulos, PNG de 1024 px e SVG para gráfica, com o slug no nome do arquivo (`qrcode-hauer.png`). Botão "Testar" abre o link.
- **O visual do adesivo não é do sistema** (decidido em 16/12/2026): quem desenha o QR (cores, logo, moldura) é um designer. O painel só entrega o QR em preto e branco, em PNG e SVG, para ele trabalhar em cima.

**Passos**
1. **Migration** (próximo número livre):
   ```sql
   CREATE TABLE qr_codes (
     id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
     unit_id TEXT REFERENCES units(id) ON DELETE SET NULL,
     destination TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'custom',
     status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_scan_at INTEGER
   );
   CREATE TABLE qr_scans (
     qr_id TEXT NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
     scan_date TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (qr_id, scan_date)
   );
   ```
   `kind` (`google_review`, `linktree`, `menu`, `menu_coupon`, `custom`) só serve para o painel mostrar o atalho certo; quem manda é `destination`. Apagar uma loja deixa o QR sem loja (não apaga o adesivo); o painel mostra "sem loja".
2. **Worker: novo `cloudflare/qrcodes.mjs`.**
   - `validQrSlug` (mesma regra do `validUnitSlug`), `validQrDestination` (caminho interno começando com `/`, sem `//`, ou `https://`).
   - `GET /q/<slug>` (em `worker.mjs`, antes do `/<slug>`; `q` entra no `RESERVED_UNIT_SLUGS`): 302 para o destino com `Cache-Control: no-store` (a troca vale na hora); pausado → Linktree da loja ou `/`; inexistente → página "Loja não encontrada" com 404. A contagem (`INSERT … ON CONFLICT DO UPDATE SET count = count + 1` em `qr_scans` e `last_scan_at`) vai em `ctx.waitUntil`, sem atrasar o redirecionamento; robôs e `HEAD` não contam.
   - `GET|POST /api/admin/qrcodes` e `PUT|DELETE /api/admin/qrcodes/<id>` (slug não muda no `PUT`); a lista traz total, últimos 7 e 30 dias, último acesso e os 30 dias para o gráfico.
   - O backup (próxima versão do formato) leva `qr_codes` e `qr_scans`, e a importação aceita as versões antigas sem eles.
3. **Painel: aba "QR Codes" (`#qrcodes`)** com `public/script/admin/qrcodes.js` (antes do `main.js`) e o `qrcode-generator` em `vendor/`: formulário (nome, loja, slug, tipo de destino com os atalhos, destino), prévia do QR ao vivo, lista com status, acessos (total, 7 e 30 dias, barrinhas dos 30 dias), "Baixar PNG", "Baixar SVG", "Testar", "Copiar link", editar destino, pausar ou reativar e excluir.
4. **Testes:** redirecionamento (ativo, pausado, inexistente, destino interno e externo), `no-store`, contagem por dia em Brasília, robôs e `HEAD` sem contar, validação de slug e destino, slug que não muda, sem sessão → 401, backup; no painel, o SVG e o PNG gerados e o formulário.
5. **Documentação:** AGENTS (incluindo a regra do `workers.dev`), Ajuda (passo a passo com captura: criar o QR de avaliação da Hauer) e `docs/manual.txt`.

**Decidido com o usuário (16/12/2026)**
- Endereço `/q/<slug>`.
- Primeiro a funcionalidade; os adesivos são impressos depois, com o QR exportado pelo painel e a arte feita por um designer. Logo e cor no QR ficam fora do sistema.
- Antes de imprimir, decidir o domínio (ver o aviso acima): impressos com `workers.dev`, eles dependem de o `workers_dev = true` nunca ser desligado.

### 3. Rotatividade dos itens (M)

**Objetivo:** ver quanto sai de cada produto e tamanho, por período e por loja, com ranking e itens parados.

**Por que agora:** a loja começa a fechar caixa de verdade com a inauguração (16/01/2027). Cada fechamento antes desta tabela é histórico perdido.

**Problema:** o "Fechar caixa" **apaga** os pedidos (`POST /api/admin/orders/purge`, em `cloudflare/orders.mjs`). Sem uma tabela própria, não sobra dado para calcular. Quanto antes ela existir, mais histórico fica. O que já foi fechado só existe nas planilhas do fechamento.

**Passos**
1. **Migration** (próximo número livre):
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
5. **Backup:** inclua `product_sales` na próxima versão do formato (hoje é a 6; os itens 2 e 4 também sobem a versão: quem vier primeiro usa a 7).
6. **Testes:**
   - o fechamento soma corretamente, só os aprovados, com tamanhos separados, sem contar em dobro com `sales_counted`;
   - encomenda futura não entra;
   - o relatório filtra por período e por loja;
   - o mock reconhece as queries.

**Pergunta aberta:** contar no dia do pedido ou no dia da entrega? Padrão: na data agendada e, sem ela, no dia do pedido.

### 4. Lançar pedido pelo painel (M)

**Ideia do usuário (16/12/2026):** com o painel aberto, um botão para lançar no sistema um pedido que chegou por outro caminho (telefone, Instagram, balcão), principalmente encomendas agendadas. Hoje só o cliente cria pedido, pelo cardápio.

**Propostas a confirmar com o usuário antes de codar**
- **Nasce aprovado:** quem lança é a própria loja, então lançar já é a decisão humana. Entrega pede o frete no formulário (valor ou "frete grátis"), como na aprovação. Alternativa: nascer pendente e seguir o fluxo de sempre.
- **Mesmas regras do cardápio:** preço do catálogo, promoções, cupom opcional, dias de funcionamento, antecedência, vagas da agenda (no mesmo `INSERT` condicional) e WhatsApp obrigatório. A loja **não** passa por cima de vaga lotada nem de dia fechado (se precisar, é outro item).
- **Origem do pedido:** migration (próximo número livre) com `orders.source TEXT NOT NULL DEFAULT 'site'` (`site` ou `painel`), mostrada como selo "Lançado no painel" no cartão e numa coluna da planilha do fechamento. O backup passa a levar a coluna (próxima versão do formato, aceitando as antigas sem ela).

**Passos**
1. **Worker** (`cloudflare/orders.mjs`): separar de `handleCreateOrder` a validação e o `INSERT` numa função comum, usada pelo cardápio e por uma rota nova `POST /api/admin/orders` (sem limite de requisições, com sessão). Com "nasce aprovado", a mesma transação faz o que a aprovação faz hoje: `status_updated_at`, uso do cupom (`used_count + 1`) e, para encomendas, o Google Agenda em `ctx.waitUntil`.
2. **Painel** (aba Pedidos): botão "➕ Lançar pedido" abre um formulário com loja, cliente, WhatsApp, retirada ou entrega (endereço e frete), itens (busca de produto, tamanho e quantidade, com o preço já com promoção), "O quanto antes" ou "Agendar" (dias e faixas do `GET /api/units/<id>/agenda`), cupom e observações, mais o resumo com o total. Depois de lançar, oferece "📲 Enviar confirmação" com a mensagem de aprovação e o link `/p/`.
3. **Testes:** a rota recusa sem sessão, recalcula os preços, respeita vaga, antecedência e dia fechado, conta o cupom, grava `source = 'painel'`; o mock reconhece as queries novas; o formulário monta o corpo certo.
4. **Documentação:** AGENTS, Ajuda (passo a passo novo, com captura) e `docs/manual.txt`.

## Futuros

### 5. Pagamento por Pix (Itaú) (P a G, a definir)

**Ideia do usuário (16/12/2026):** receber por Pix, na conta do Itaú que a irmã dele usa. **Reabre** o "Pagamento online" dos Descartados e do AGENTS ("Fora do escopo"); atualize os dois quando o usuário decidir.

**Dois caminhos**
- **(a) Pix "copia e cola" e QR code, sem API (P, gratuito):** com a chave Pix da loja, o próprio site gera o código do Pix (padrão BR Code do Banco Central, com valor e identificador do pedido) e o QR, na sacola e na página `/p/`. Não depende do Itaú nem de contrato. **Não confirma sozinho:** a loja confere o extrato e marca "Pago" no painel.
- **(b) Pix de cobrança pela API do Itaú (G, pode ter custo):** cobrança com valor e vencimento, e o Itaú avisa o Worker (webhook) quando o Pix cai. Exige conta PJ com o serviço de Pix por API, credenciais e certificado digital do Itaú, e pode ter tarifa por Pix recebido. A conexão com certificado (mTLS) precisa ser conferida no Worker do plano grátis.

**Segurança do caminho (b)** (análise de 16/12/2026)
- As credenciais (client id, secret e certificado do Itaú) ficam só nos secrets do Worker; nunca no repositório, que é público.
- Pedir ao Itaú o **menor escopo**: criar e consultar cobranças (`cob`). Sem "Pix envio" (pagamentos), quem roubasse as credenciais não conseguiria tirar dinheiro da conta; no máximo criar cobranças, ver os Pix recebidos (nome e CPF de quem pagou) e, se o escopo de devolução estiver liberado, devolver um Pix **para quem pagou**. Não liberar a devolução pela API.
- **Confirmar consultando o banco, não confiando no aviso:** o webhook do padrão Pix exige mTLS na chegada, o que o `workers.dev` no plano grátis não oferece. Em vez dele, o Worker consulta a cobrança (`GET /cob/<txid>`) quando o cliente abre o `/p/`, quando o painel lista os pedidos e no Cron. O "Pago" só vem dessa consulta.
- A ida até o Itaú usa o certificado do cliente (mTLS de saída): no Worker, pelo binding `mtls_certificates`. **Confirmar** que funciona no plano grátis e com o certificado do Itaú antes de prometer o caminho (b).
- Guardar do pagamento só o necessário (txid, valor, hora e situação); não guardar CPF de quem pagou. A política de privacidade muda.
- Tarifa por Pix recebido em conta PJ depende do pacote da empresa: perguntar ao gerente do Itaú.

**Defina com o usuário antes de planejar**
- ~~A conta do Itaú é PJ ou PF?~~ **PJ, no Itaú** (respondido em 16/12/2026): o caminho (b) é possível, depois de liberar a API de Pix com o banco.
- Basta a loja conferir o Pix e marcar "Pago" (caminho a), ou a confirmação precisa ser automática (caminho b)?
- O Pix é cobrado na hora do pedido (antes da aprovação) ou depois da aprovação, já com o frete? Hoje o frete só é definido ao aprovar a entrega, então o natural é **depois da aprovação**.
- Uma chave Pix por loja ou uma só?
- Dados novos: a chave Pix é pública (vai na tela do cliente); nenhum dado bancário do cliente é guardado.

### 6. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)

**Hoje** (gratuito, sem API):
- o pedido do cliente sai pelo `api.whatsapp.com/send` com o link "Vendedor, clique para aprovar";
- a mensagem de aprovação ao cliente é enviada à mão.

**Escopo pedido pelo usuário (16/12/2026):** só a **mensagem automática de confirmação (aprovação) do pedido** ao cliente, e só enquanto ela for **gratuita**. Avisar a loja de pedido novo e mandar a rejeição ficam de fora.

**Por que pode sair de graça:** o cliente manda o pedido pelo WhatsApp para o número da loja, e isso abre a "janela de atendimento" de 24 h. Pela documentação da Meta (conferida em 16/12/2026), **template de utilidade entregue dentro da janela aberta é gratuito**; fora dela, é cobrado. Logo, a confirmação só é enviada pela API **se a aprovação acontecer até 24 h depois da mensagem do cliente** (na prática, quase sempre); fora disso, o painel volta ao envio manual de hoje, sem custo. **Estimativa para 100 pedidos por dia** (uma mensagem cada, 3.000 por mês), com o preço de utilidade no Brasil de R$ 0,035 (tabela de terceiros para 1/10/2026, não conferida na Meta): **R$ 0** com todas dentro da janela; **até R$ 105 por mês** (R$ 3,50 por dia) se todas saíssem fora dela, o que este plano evita voltando ao envio manual. A Meta anunciou mudanças de preço em 1/8/2026 e 1/10/2026 (fontes de terceiros falam em cobrar respostas de atendimento depois de 1.000 por mês, não confirmado na Meta): **confira a página de preços da Meta antes de codar**.

> ⚠️ A Meta pode exigir uma forma de pagamento na conta mesmo para o uso gratuito. Agentes não configuram faturamento: **só comece com o aval do usuário**, e quem cadastra o pagamento, se preciso, é ele.

**Pré-requisitos** (feitos pelo usuário)
- Portfólio empresarial e um app na Meta com o produto WhatsApp.
- O número da loja na API **e** no app WhatsApp Business ao mesmo tempo ("coexistência"), para a janela aberta pela mensagem do cliente valer para a API. Confirmar que o número da loja aceita a coexistência.
- Um template aprovado (`pt_BR`, utilidade): `pedido_aprovado_cliente`, com o número, o total e o link `/p/`.
- Token permanente de um usuário do sistema.
- Para saber se a janela está aberta, o Worker precisa ver as mensagens recebidas: o webhook (passo 7) deixa de ser "fase 2" e vira obrigatório, gravando a hora da última mensagem de cada telefone.

**Ajustes nos passos abaixo para este escopo:** no passo 4, só "aprovar → cliente", e só com a janela aberta; os templates `pedido_novo_loja` e `pedido_rejeitado_cliente` não são criados.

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

### 7. Mensagem automática do andamento do pedido (P, depende do item 6)

> Fora do escopo gratuito pedido em 16/12/2026: "Saiu para entrega" costuma sair dentro da janela de 24 h, mas só entra se o usuário quiser e se continuar grátis.

O acompanhamento do pedido (página `/p/<código>`, etapas no painel, baixa automática em 4 h) está pronto desde 15/12/2026; ver AGENTS, "Acompanhamento do pedido". Falta o disparo automático: com o item 6 (WhatsApp Cloud API) pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Hoje o painel abre o `api.whatsapp.com/send` com a mensagem pronta ("📲 Avisar cliente"), e o envio é manual.

### 8. Cupons e descontos: próximos passos (P a M)

Cupons, o link que já aplica o cupom e os descontos automáticos já estão no projeto. Ideias para depois, com o aval do usuário:
- **Um uso por cliente:** limitar pelo WhatsApp do pedido (`orders.customer_phone` + `coupon_code`, só pendentes e aprovados), para cupons como "primeira compra". Exige WhatsApp quando o cupom tiver essa regra.
- **Cupom só para produtos ou categorias:** `coupons.category_ids` (JSON); o desconto incide só sobre esses itens.
- **Relatório:** quanto cada cupom gerou em pedidos e em desconto. Como o fechamento apaga os pedidos, depende da tabela do item 3 (Rotatividade) ou de somar no próprio `coupons`.
- **Frete grátis como cupom:** novo `discount_type = 'free_delivery'`, aplicado na aprovação da entrega.
- **Leve 3, pague 2 / combos:** um tipo de desconto por quantidade (`min_quantity`), calculado no `getOrderProducts`.
- **Descontos por categoria:** além de produtos e loja toda, escolher categorias inteiras (`category_ids`).

### 9. Motoboys: cadastro e entregas (G)

**Objetivo:** a loja cadastra os motoboys, escolhe um ao aprovar cada entrega e manda os dados para ele pelo WhatsApp, de graça. O aplicativo do próprio motoboy está em Sonho (item 12).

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

### 10. Fluxo de trabalho com agentes (P, processo; ideia técnica do usuário)

**Ideia (16/12/2026, sugestões de um veterano):** usar o modelo caro só onde ele faz diferença e o barato no resto: grafo das ideias ("trail"), `AGENTS.md` que leve o agente a usar o modelo barato, tickets (issues), separar planejamento e execução, subir um protótipo na fase de planejamento, mandar a execução para o Sonnet, um agente de pesquisa e subagentes específicos. O usuário pediu uma análise de como decidir isso.

**Análise e recomendação**
- **O que já existe:** o projeto já separa planejamento e execução: o plano de cada item fica neste arquivo, com arquivos, funções e testes, e o AGENTS é a referência técnica. Isso faz o papel dos tickets; issues no GitHub duplicariam o TAREFAS (e o repositório é público, então nada de dados da loja nelas).
- **Subagentes do Claude Code:** ficam em `.claude/agents/<nome>.md`, cada um com o próprio modelo (`model: sonnet`, `haiku` ou `opus`) e as ferramentas permitidas. Proposta de três:
  - `executor` (Sonnet): implementa **um** item do TAREFAS que já tenha plano, com TDD, seguindo as "Regras de trabalho" do AGENTS; não publica nem aplica migration.
  - `pesquisador` (Haiku): só leitura; acha código, testes e trechos da documentação e devolve o resumo.
  - `revisor` (Opus): revisa o diff do item contra o plano e as regras do AGENTS antes do deploy.
  - A sessão principal (Opus) conversa com o usuário, escreve o plano aqui e publica.
- **Como decidir sem achismo:** fazer os próximos dois itens (por exemplo, o 3 e o 4) com o `executor` em Sonnet e comparar com um item feito só no Opus: custo, tempo, quantas correções o `revisor` pediu e se os testes pegaram tudo. Se o Sonnet precisar de muita correção, o plano é que está curto, não o modelo.
- **Protótipo no planejamento:** vale para telas (por exemplo, o formulário do item 4 ou a aba do item 2): uma página estática, fora do `public/` ou numa rota de teste, antes do plano final.

**Defina com o usuário**
- O que é o "trail para criar grafo"? (Uma ferramenta específica? Um mapa das ideias e das dependências entre os itens daqui?)
- Os subagentes entram no repositório (`.claude/agents/`, públicos) ou ficam só no computador do desenvolvedor (`~/.claude/agents/`)?

### 11. Navegador de depuração para o agente (P)

**Ideia:** um jeito fixo e seguro de o agente (Claude Code) acompanhar e clicar no painel logado, como foi feito em 16/12/2026 para conectar o Google.

**Estado hoje (16/12/2026):** existe uma cópia do perfil do Chromium do usuário em `~/snap/chromium/common/la-bolaria-depuracao`, aberta com `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1`. A cópia **tem todas as sessões e senhas do perfil original** e fica no disco até ser apagada (`rm -rf ~/snap/chromium/common/la-bolaria-depuracao`). O Chromium recusa a porta de depuração no perfil principal, por isso a cópia.

**Defina antes de planejar**
- Usar um perfil só da La Bolaria (logado uma vez com `labolariahauer@gmail.com`, com autorização da dona), em vez da cópia do perfil pessoal?
- Um script (por exemplo, `npm run navegador:depuracao`) que abra esse perfil com a porta só local e o feche ao terminar?
- O que o agente pode fazer sozinho nesse navegador: as ações destrutivas no Google Cloud (desativar e excluir chaves) continuam pedindo aprovação.

## Sonho

### 12. Aplicativo do motoboy, com ponto e rota (G)

**Ideia:** o motoboy instala uma página no celular (PWA, em `/pages/motoboy`), entra, vê as entregas dele na ordem da rota, marca "entregue" e **registra o ponto** (entrada e saída). Depende do item 9.

**Defina antes de planejar**
- Como ele entra? Sugestão: o painel gera um código de 6 dígitos por motoboy, e ele entra com WhatsApp e código, sem Google.
- O ponto precisa de relatório de horas? Vale como registro oficial (com regras trabalhistas) ou só como controle interno?
- "Rota organizada": a ordem definida pela loja basta? A otimização automática exige um serviço de rotas, e as APIs do Google são pagas (fora das regras).

**Esboço técnico**
- Migration: `couriers.access_code_hash`, `orders.delivered_at` e `courier_shifts` (`id`, `courier_id`, `started_at`, `ended_at`).
- `POST /api/courier/login` com limite de tentativas (como `order_rate_limits`) e um token com escopo `courier` que recebe 401 em `/api/admin/*`. Use `cloudflare/auth.mjs` como modelo.
- A página tem "Bater ponto", "Minhas entregas de hoje" (cliente, endereço, valor, "Rota" e "Entregue") e "Rota completa". Mais `public/script/courier.js`, `manifest.webmanifest` e o ícone.

### 13. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 6) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps. (O Pix foi reaberto pelo usuário em 16/12/2026: ver o item 5.)
