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

## Ordem sugerida e como executar (planejamento de 16/12/2026)

| # | Item | Tamanho | Depende de | Por que nesta posição |
|---|---|---|---|---|
| 1 | Frete fixo por loja | P | — | Pequeno, tudo decidido; muda a sacola antes da inauguração; os itens 4 e 6 usam o valor. |
| 2 | Cardápio por loja | M | — | Muda o que cada loja vende; os itens 3 e 4 filtram por ele. |
| 3 | Mais vendidos | M | 2 | Precisa estar no ar antes da inauguração: venda anterior à tabela não conta. |
| 4 | Lançar pedido pelo painel | M | 1, 2 | Útil desde o primeiro dia; reaproveita o frete e o cardápio da loja. |
| 5 | Aviso de inauguração (16/01) | P | — | Prioridade baixa (decisão do usuário em 16/12/2026), mas tem data: precisa entrar antes de 16/01/2027. |
| 6 | Pix (Itaú) | P a G | 1 | Depende de decisões do usuário e da API liberada no Itaú (conta PJ). |
| 7–8 | WhatsApp automático | M | — | Depende da Meta (coexistência, template) e de conferir o preço. |
| 10 | Motoboys: despacho, itinerário e app | G, em fases | 1 | Viável e gratuito; faltam as perguntas do item. |
| 9, 11–12 | Demais futuros | — | — | Sem pressa; cada um tem perguntas abertas. |
| 13 | Sonho | G | — | Precisa de conversa antes de virar plano. |

Os itens 1 a 5 são de **Implementar** (sem custo, sem terceiros): somam cerca de 4 a 5 dias de trabalho e cabem antes de 16/01/2027. Do 6 em diante, só com o aval do usuário.

**Como executar cada item** (o mesmo ciclo para todos)
1. **Fechar as perguntas** do item com o usuário (cada plano termina com "Defina com o usuário").
2. **Plano final aqui**, com arquivos, funções, testes e a migration (se houver).
3. **Implementar num branch**, com TDD (`npm test` verde a cada passo) e um commit por parte.
4. **Revisar** o diff contra o plano e as "Regras de trabalho" do AGENTS.
5. **Publicar** na ordem do AGENTS (migration que adiciona coluna antes do deploy; backup do D1 antes), conferir em produção e **apagar o item daqui**, atualizando AGENTS, Ajuda e manual.

O item 1 (pequeno e bem delimitado) é um bom teste para o fluxo com agentes do item 11: implementado pelo `executor` em Sonnet e revisado no Opus.

## Implementar

### 1. Frete fixo por loja (P)

**Pedido do usuário (16/12/2026):** frete com preço fixo por loja, que o cliente vê **depois de digitar o endereço**, e que a loja muda no painel. Hoje o cardápio diz "Frete: a combinar com a loja" e a loja digita o frete ao aprovar cada entrega.

**Como fica**
- **Painel, "Lojas e backup":** cada loja ganha o campo **"Frete fixo (R$)"**. Vazio = "a combinar", como hoje (nada muda para quem não preencher); R$ 0,00 = "Frete grátis".
- **Cardápio, sacola, entrega:** com o endereço vazio, nada aparece. Depois que o cliente digita o endereço (pelo menos 8 caracteres e um número), surge a linha **"🚚 Frete: R$ 8,00"** e o total passa a somá-lo. A mensagem do WhatsApp mostra o valor no lugar de "a combinar".
- **Worker:** o pedido é gravado com o frete **da loja** (nunca o valor que veio do navegador), e o total é recalculado. Se a loja mudou o frete no último minuto (cache de 60 s do cardápio), vale o do Worker, e o cardápio avisa que o total mudou, como já faz com os preços.
- **Aprovação:** com frete fixo, a aprovação de entrega não pergunta o frete: usa o da loja, e um clique aprova. Loja sem frete fixo continua perguntando, como hoje.
- **Sem mudança:** cupom e promoção nunca descontam o frete; a referência de 7 km continua só como orientação.

**Passos**
1. **Migration** (próximo número livre): `units.delivery_fee_cents INTEGER` (nulo = a combinar). Backup na próxima versão do formato (aceitando as antigas sem o campo).
2. **Worker:** `cloudflare/units.mjs` (validar de 0 a R$ 500,00, salvar), `cloudflare/catalog.mjs` (o `/api/menu` leva `deliveryFeeCents` de cada loja), `cloudflare/orders.mjs` (gravar o frete na criação e preencher a aprovação).
3. **Cardápio** (`public/script/cardapio.js`): mostrar a linha do frete só com endereço, somar no total e na mensagem.
4. **Painel:** campo na loja e o frete já preenchido na aprovação.
5. **Testes:** frete gravado pelo Worker mesmo com outro valor vindo do navegador; loja sem frete fixo continua "a combinar"; frete grátis; a linha só aparece com endereço; total e mensagem; backup.
6. **Documentação:** AGENTS ("Pedidos"), Ajuda, manual e o texto da sacola.

**Decidido com o usuário (16/12/2026)**
- **Frete fixo mesmo**, um valor por loja. Não há como saber com segurança se o endereço (texto livre) está dentro do bairro ou da área de entrega sem converter o endereço em coordenadas, e isso é impreciso (ver o item 10); por isso, nada de frete por bairro ou por distância.
- Na aprovação, o frete não é editável: vale o fixo da loja. (Se um dia precisar, um campo "ajustar frete" na aprovação é uma mudança pequena.)
- Frete grátis a partir de um valor de pedido: não pedido; fica para depois, se quiser.

### 2. Cardápio por loja: cada produto escolhe em quais lojas aparece (M)

**Pedido do usuário (16/12/2026):** o cardápio separado por loja. Ao cadastrar um produto, escolher em quais lojas ele aparece, e ter botões para filtrar por loja. **Muda uma decisão do AGENTS** ("todas as lojas compartilham categorias, produtos, preços e disponibilidade"): atualizar a seção "Decisões de produto".

**Formas de fazer**
- **(a) Visibilidade por loja — recomendada.** O produto marca as lojas em que aparece (ou "todas"); preço, tamanhos, foto e disponibilidade continuam únicos. Uma tabela nova e poucas mudanças.
- **(b) Um cardápio inteiro por loja (produtos duplicados).** Cada loja com o próprio cadastro. Descartada: duplica fotos e preços, que divergem com o tempo, e complica promoções, planilha de preços e backup.
- **(c) Visibilidade e também preço ou "esgotado" por loja.** Flexível, mas cada tela passa a ter "qual loja?". Fica como fase 2, só se o usuário precisar.

**Como fica (opção a)**
- **Formulário do produto:** "Aparece em: (•) Todas as lojas ( ) Só nestas: ☐ Hauer ☐ …". Loja nova recebe sozinha os produtos marcados "Todas".
- **Lista de produtos no painel:** botões de filtro **"Todas | Hauer | …"** (lembrados no aparelho), e um selo com as lojas em cada produto. Produto que não aparece em nenhuma loja ganha o aviso "não aparece em nenhuma loja".
- **Cardápio da loja:** mostra só os produtos dela; categoria sem produto naquela loja some; a faixa "Ofertas de hoje" também.

**Passos**
1. **Migration** (próximo número livre): `products.all_units INTEGER NOT NULL DEFAULT 1` e `product_units (product_id, unit_id, PRIMARY KEY (product_id, unit_id))`, com `ON DELETE CASCADE` nos dois lados. Ao publicar, todos os produtos atuais ficam em todas as lojas: nada muda até alguém marcar.
2. **Worker:** `/api/menu` leva `unitIds` só nos produtos restritos, e o cardápio filtra pela loja aberta. Assim o cache continua um só para todas as lojas (o produto escondido aparece no JSON, mas não é segredo). `getOrderProducts` recusa produto que não está na loja do pedido ("Este produto não está no cardápio desta loja."). Salvar e listar produtos com as lojas; apagar uma loja limpa o `product_units` (o painel avisa dos produtos que ficarem sem loja).
3. **Painel** (`public/script/admin/catalog.js`): escolha das lojas no formulário, filtro e selo na lista. A planilha de preços ganha a coluna "Lojas", só para leitura.
4. **Cardápio** (`public/script/cardapio.js`): filtrar produtos, categorias e promoções pela loja.
5. **Backup:** `all_units` e `product_units` na próxima versão do formato.
6. **Testes:** produto só numa loja não aparece na outra e é recusado no pedido dela; "Todas" vale para loja nova; categoria vazia some; filtro do painel; backup; o mock reconhece as queries.
7. **Documentação:** AGENTS (decisão de produto nova), Ajuda (com captura), manual.

- **Cupons e descontos automáticos continuam como hoje:** cada um vale para uma loja ou para todas. Um desconto para um produto que não está naquela loja simplesmente não aparece. No formulário do desconto, a busca de produtos mostra só os produtos da loja escolhida (com "Todas as lojas", mostra todos) e avisa se algum produto escolhido não está na loja.

**Decidido com o usuário (16/12/2026)**
- **Opção (a).** Exemplo dele: ao cadastrar o "Bolo de Pamonha", escolhe-se em quais lojas ele aparece no cardápio. O produto é um só, com o mesmo preço base em todas as lojas.
- Cupons e descontos continuam escolhendo a loja ou valendo para todas.
- Fica em aberto só o "esgotado" por loja (fase 2, opção c), se um dia for preciso.

### 3. Mais vendidos: página de rotatividade dos produtos (M)

**Pedido do usuário (16/12/2026):** uma página no painel que mostre os bolos e produtos que mais venderam, filtrados por dia, mês e ano, com a opção de **zerar a contagem**, tudo guardado no backup.

**Por que agora:** a loja começa a vender de verdade com a inauguração (16/01/2027). Venda que acontece antes desta tabela existir não entra na contagem.

**Decisão técnica (minha, a revisar se o usuário discordar): contar na aprovação, não no fechamento.** O plano antigo somava no "Fechar caixa", mas aí o ranking só mudaria depois de cada fechamento. Contando na aprovação, a página fica sempre atualizada; cancelar um pedido aprovado desconta. A conta entra no mesmo `env.DB.batch` que a aprovação e o cancelamento já usam para os cupons, condicionada ao `status_updated_at` do pedido: nunca conta duas vezes, e o "Fechar caixa" (que apaga os pedidos) não mexe na contagem.

**Como fica para a loja**
- Aba nova no painel: **"📈 Mais vendidos"** (`#vendas`).
- Filtros: **Dia** (escolhe a data), **Mês** (mês e ano), **Ano**, ou um período livre; e a loja (todas ou uma).
- Ranking: posição, produto, quantidade e quanto rendeu (R$), do mais vendido para o menos. Produto com tamanhos mostra o total e abre os tamanhos (Baby, Médio, Grande…).
- No fim, **"Parados no período"**: produtos disponíveis **naquela loja** (item 2) que não venderam nada.
- "Baixar planilha" (.xlsx), reaproveitando o `buildXlsx`.
- **"Zerar contagem"**: apaga a contagem (de todas as lojas ou só da loja escolhida), depois de digitar ZERAR e de uma sugestão de fazer backup antes. Grava a data do zeramento, e a página mostra "Contando desde 16/01/2027".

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
   `sale_date` = `scheduled_date` ou, sem ele, a data da aprovação em Brasília (`brasiliaToday`). O nome fica guardado porque o produto pode ser apagado ou renomeado depois. A data do zeramento vai em `admin_settings` (`sales_reset_at` e `sales_reset_unit`). Sem `unit_id` com `REFERENCES`: apagar uma loja apaga a contagem dela junto (no mesmo passo que já apaga os pedidos).
2. **Contagem** (`cloudflare/orders.mjs`): na aprovação, `INSERT … ON CONFLICT DO UPDATE SET quantity = quantity + excluded.quantity, revenue_cents = revenue_cents + excluded.revenue_cents` para cada item (`orders.items`, JSON; receita = preço pago × quantidade, já com promoção, sem frete; o desconto do cupom fica de fora porque incide no pedido inteiro). No cancelamento de um aprovado, a mesma conta com sinal trocado. Rejeitar não mexe (o pedido nunca foi aprovado). O item 4 (lançar pedido aprovado pelo painel) usa a mesma função.
3. **API:** `GET /api/admin/reports/sales?from=AAAA-MM-DD&to=AAAA-MM-DD&unit=<id>` devolve o ranking (por produto, com os tamanhos), os parados e a data do zeramento; `POST /api/admin/reports/sales/reset {unit?}` zera.
4. **Painel:** `public/script/admin/sales.js` (antes do `main.js`) e a aba no `admin.html`.
5. **Backup:** `product_sales` e as duas chaves do zeramento na próxima versão do formato (hoje é a 6; os itens 1, 2 e 4 também sobem a versão: cada um usa a próxima livre). A importação aceita as versões antigas sem elas.
6. **Testes:** aprovar soma (com tamanhos separados e promoção), cancelar um aprovado desconta, rejeitar não conta, aprovar duas vezes não conta em dobro, encomenda conta na data agendada; filtros de dia, mês, ano e loja; parados; zerar tudo e zerar uma loja; backup de ida e volta; o mock reconhece as queries.
7. **Documentação:** AGENTS, Ajuda (passo a passo com captura) e `docs/manual.txt`.

**Defina com o usuário:** "Zerar contagem" apaga tudo da loja (proposta) ou só o período filtrado? A receita deve descontar os cupons (exigiria repartir o desconto entre os itens)?

### 4. Lançar pedido pelo painel (M)

**Ideia do usuário (16/12/2026):** com o painel aberto, um botão para lançar no sistema um pedido que chegou por outro caminho (telefone, Instagram, balcão), principalmente encomendas agendadas. Hoje só o cliente cria pedido, pelo cardápio.

**Propostas a confirmar com o usuário antes de codar**
- **Nasce aprovado:** quem lança é a própria loja, então lançar já é a decisão humana. Entrega pede o frete no formulário (valor ou "frete grátis"), como na aprovação. Alternativa: nascer pendente e seguir o fluxo de sempre.
- **Frete e produtos da loja:** o frete vem preenchido com o frete fixo da loja (item 1) e a busca mostra só os produtos daquela loja (item 2).
- **Mesmas regras do cardápio:** preço do catálogo, promoções, cupom opcional, dias de funcionamento, antecedência, vagas da agenda (no mesmo `INSERT` condicional) e WhatsApp obrigatório. A loja **não** passa por cima de vaga lotada nem de dia fechado (se precisar, é outro item).
- **Origem do pedido:** migration (próximo número livre) com `orders.source TEXT NOT NULL DEFAULT 'site'` (`site` ou `painel`), mostrada como selo "Lançado no painel" no cartão e numa coluna da planilha do fechamento. O backup passa a levar a coluna (próxima versão do formato, aceitando as antigas sem ela).

**Passos**
1. **Worker** (`cloudflare/orders.mjs`): separar de `handleCreateOrder` a validação e o `INSERT` numa função comum, usada pelo cardápio e por uma rota nova `POST /api/admin/orders` (sem limite de requisições, com sessão). Com "nasce aprovado", a mesma transação faz o que a aprovação faz hoje: `status_updated_at`, uso do cupom (`used_count + 1`) e, para encomendas, o Google Agenda em `ctx.waitUntil`.
2. **Painel** (aba Pedidos): botão "➕ Lançar pedido" abre um formulário com loja, cliente, WhatsApp, retirada ou entrega (endereço e frete), itens (busca de produto, tamanho e quantidade, com o preço já com promoção), "O quanto antes" ou "Agendar" (dias e faixas do `GET /api/units/<id>/agenda`), cupom e observações, mais o resumo com o total. Depois de lançar, oferece "📲 Enviar confirmação" com a mensagem de aprovação e o link `/p/`.
3. **Testes:** a rota recusa sem sessão, recalcula os preços, respeita vaga, antecedência e dia fechado, conta o cupom, grava `source = 'painel'`; o mock reconhece as queries novas; o formulário monta o corpo certo.
4. **Documentação:** AGENTS, Ajuda (passo a passo novo, com captura) e `docs/manual.txt`.

### 5. Aviso de inauguração em 16/01/2027 (P)

**Ideia do usuário (16/12/2026):** um aviso da inauguração no dia 16 de janeiro, num lugar fácil de apagar depois, direto no código.

**Proposta**
- **Um arquivo só:** `public/script/aviso.js`, com uma constante no topo (`texto`, `lojas` — os slugs em que aparece, ou todas — e `ate`, a data em que some). O script insere uma faixa fina no topo da página, com o próprio CSS (sem tocar no `style.css`), e não faz nada depois de `ate` (fim do dia em Brasília, como o `isUnitOpenToday`).
- **Onde:** página inicial (`/`), Linktree e cardápio, com uma linha `<script src="/script/aviso.js?v=1" defer></script>` em cada HTML.
- **Para apagar:** remover o arquivo e as linhas que o carregam (`grep -rn "aviso.js" public/`). Mesmo esquecido, ele some sozinho depois da data.
- **Testes** (`tests/admin-ui.test.mjs`, em `vm`): aparece antes da data e na loja certa; não aparece depois da data nem em outra loja; o texto entra por `textContent`.

**Defina com o usuário:** o texto exato (sugestão: "🎉 Inauguração da La Bolaria Hauer em 16 de janeiro! Venha nos visitar."), quais lojas e páginas, e se a faixa tem um link (por exemplo, o endereço no Maps).

## Futuros

### 6. Pagamento por Pix (Itaú) (P a G, a definir)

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
- O Pix é cobrado na hora do pedido (antes da aprovação) ou depois da aprovação, já com o frete? Com o frete fixo (item 1), o total já é conhecido quando o cliente faz o pedido, então dá para cobrar na hora; mas a loja ainda pode recusar o pedido, e aí o Pix teria de ser devolvido. O mais simples continua sendo **depois da aprovação**.
- Uma chave Pix por loja ou uma só?
- Dados novos: a chave Pix é pública (vai na tela do cliente); nenhum dado bancário do cliente é guardado.

### 7. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)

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

### 8. Mensagem automática do andamento do pedido (P, depende do item 7)

> Fora do escopo gratuito pedido em 16/12/2026: "Saiu para entrega" costuma sair dentro da janela de 24 h, mas só entra se o usuário quiser e se continuar grátis.

O acompanhamento do pedido (página `/p/<código>`, etapas no painel, baixa automática em 4 h) está pronto desde 15/12/2026; ver AGENTS, "Acompanhamento do pedido". Falta o disparo automático: com o item 7 (WhatsApp Cloud API) pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Hoje o painel abre o `api.whatsapp.com/send` com a mensagem pronta ("📲 Avisar cliente"), e o envio é manual.

### 9. Cupons e descontos: próximos passos (P a M)

Cupons, o link que já aplica o cupom e os descontos automáticos já estão no projeto. Ideias para depois, com o aval do usuário:
- **Um uso por cliente:** limitar pelo WhatsApp do pedido (`orders.customer_phone` + `coupon_code`, só pendentes e aprovados), para cupons como "primeira compra". Exige WhatsApp quando o cupom tiver essa regra.
- **Cupom só para produtos ou categorias:** `coupons.category_ids` (JSON); o desconto incide só sobre esses itens.
- **Relatório:** quanto cada cupom gerou em pedidos e em desconto. Como o fechamento apaga os pedidos, depende da tabela do item 3 (Mais vendidos) ou de somar no próprio `coupons`.
- **Frete grátis como cupom:** novo `discount_type = 'free_delivery'`; com o frete fixo (item 1), já dá para mostrar na sacola.
- **Leve 3, pague 2 / combos:** um tipo de desconto por quantidade (`min_quantity`), calculado no `getOrderProducts`.
- **Descontos por categoria:** além de produtos e loja toda, escolher categorias inteiras (`category_ids`).

### 10. Motoboys: cadastro, despacho em lote, itinerário e aplicativo (G, em fases)

**Ideia do usuário (16/12/2026):** cadastrar os motoboys; **despachar vários pedidos para um mesmo motoboy**; ele recebe o **itinerário em ordem, do mais perto ao mais longe**; depois, um **aplicativo de celular com login só dele**. (Junta o antigo "Motoboys: cadastro e entregas" e o "Aplicativo do motoboy".)

**Viabilidade (estudo de 16/12/2026): viável e sem custo**, com uma ressalva: o endereço do cliente hoje é **texto livre**, e para ordenar por distância é preciso transformá-lo em coordenadas (latitude e longitude).

| Parte | Viável? | Como, de graça |
|---|---|---|
| Cadastro e despacho em lote | Sim | Tabelas novas no D1 e uma tela no painel. |
| Mandar o itinerário ao motoboy | Sim | Mensagem pronta pelo `api.whatsapp.com/send` (como o "Avisar cliente") com as paradas em ordem e um link do Google Maps com a rota inteira (`/maps/dir/?api=1&origin=…&destination=…&waypoints=a\|b\|c`, gratuito, sem chave; até cerca de 9 paradas por link). |
| Ordem do mais perto ao mais longe | Sim, com coordenadas | Veja abaixo. A ordem é por distância em linha reta (não por ruas): calcular por ruas exige um serviço de rotas, e os do Google são pagos (fora das regras). Em bairro de Curitiba a linha reta acerta quase sempre; a loja pode arrastar para corrigir. |
| Aplicativo com login só dele | Sim | Página instalável no celular (PWA), sem loja de aplicativos: a Play Store cobra US$ 25 uma vez, e a App Store, US$ 99 por ano; a PWA não cobra nada e funciona nos dois. |

**De onde vêm as coordenadas** (a decisão mais importante)
- **(a) O cliente compartilha a localização no cardápio** (botão "📍 Usar minha localização", na entrega, opcional): o mais preciso e gratuito (`navigator.geolocation`). Muda a política de privacidade (guarda latitude e longitude do pedido).
- **(b) O Worker converte o endereço** com o Nominatim (OpenStreetMap), gratuito, mas com regras de uso (no máximo 1 consulta por segundo, identificação do site, guardar o resultado). Endereço escrito errado dá ponto errado ou nenhum, e o servidor pode recusar consultas vindas da Cloudflare: **testar antes de prometer**.
- **(c) A loja corrige na mão:** arrastando a ordem na lista do despacho.
- **Recomendação:** (a) quando o cliente aceitar, (b) quando não, e (c) sempre disponível. Sem coordenadas, o pedido vai para o fim da lista com o aviso "sem localização".

**Ordem do itinerário:** começa na loja (`units.delivery_origin_address`, que já existe; a loja precisa das coordenadas dela uma vez) e vai sempre para a parada **mais próxima da anterior** (vizinho mais próximo, fórmula de Haversine). Isso dá uma rota melhor do que ordenar só pela distância até a loja e cabe com folga nos 10 ms de CPU do plano grátis.

**Fases**
1. **Cadastro e despacho (M).**
   - Migration: `couriers` (`id`, `name`, `whatsapp`, `active`, `unit_id` obrigatório, `position`), `dispatches` (`id`, `courier_id`, `unit_id`, `created_at`, `status`) e, em `orders`, `dispatch_id` e `route_position`.
   - Painel, aba **"🛵 Entregas"**: cadastro de motoboys; lista das entregas aprovadas ainda não despachadas; marcar várias, escolher o motoboy e "Despachar". O despacho passa esses pedidos para "Saiu para entrega" (a etapa que já existe, com o `/p/` do cliente atualizando sozinho) e abre a mensagem pronta para o motoboy.
   - Nome do motoboy no cartão do pedido, no PDF e na planilha do fechamento. Backup com tudo.
2. **Itinerário em ordem (M).** Coordenadas (a, b e c acima), a ordem automática e o link de rota completo, quebrado em mais de um link acima de 9 paradas.
3. **Aplicativo do motoboy (G).**
   - `/pages/motoboy`, instalável (manifest e ícone), com login **só do motoboy**: o painel gera um código de 6 dígitos para cada um; ele entra com o WhatsApp e o código. Token com escopo `courier` (modelo: `cloudflare/auth.mjs`), que recebe 401 em `/api/admin/*`; limite de tentativas como o `order_rate_limits`; o código pode ser trocado ou bloqueado pelo painel.
   - Ele vê **só os despachos dele, de hoje**: paradas em ordem, cliente, telefone, endereço, valor a cobrar, "Rota" de cada parada e a rota completa, e marca "Entregue" (grava a etapa `delivered`, que o `/p/` do cliente já mostra).
   - Depois, se quiser: o ponto (entrada e saída) do antigo "Aplicativo do motoboy".

**Privacidade:** o motoboy vê nome, telefone e endereço só dos pedidos despachados para ele, e só no dia. A política de privacidade passa a citar o motoboy e, com a opção (a), a localização do pedido.

**Defina com o usuário**
- ~~O motoboy é de uma loja ou atende todas?~~ **Vinculado a uma loja** (respondido em 16/12/2026): `couriers.unit_id` obrigatório, e o despacho só junta pedidos da loja dele.
- Há taxa por entrega para pagar o motoboy (e ela entra no fechamento)?
- Pode pedir a localização ao cliente no cardápio (opção a)?
- O ponto (entrada e saída) ainda interessa? Como controle interno ou como registro oficial (com regras trabalhistas)?

### 11. Fluxo de trabalho com agentes (P, processo; ideia técnica do usuário)

**Ideia (16/12/2026, sugestões de um veterano):** usar o modelo caro só onde ele faz diferença e o barato no resto: grafo das ideias ("trail"), `AGENTS.md` que leve o agente a usar o modelo barato, tickets (issues), separar planejamento e execução, subir um protótipo na fase de planejamento, mandar a execução para o Sonnet, um agente de pesquisa e subagentes específicos. O usuário pediu uma análise de como decidir isso.

**Análise e recomendação**
- **O que já existe:** o projeto já separa planejamento e execução: o plano de cada item fica neste arquivo, com arquivos, funções e testes, e o AGENTS é a referência técnica. Isso faz o papel dos tickets; issues no GitHub duplicariam o TAREFAS (e o repositório é público, então nada de dados da loja nelas).
- **Subagentes do Claude Code:** ficam em `.claude/agents/<nome>.md`, cada um com o próprio modelo (`model: sonnet`, `haiku` ou `opus`) e as ferramentas permitidas. Proposta de três:
  - `executor` (Sonnet): implementa **um** item do TAREFAS que já tenha plano, com TDD, seguindo as "Regras de trabalho" do AGENTS; não publica nem aplica migration.
  - `pesquisador` (Haiku): só leitura; acha código, testes e trechos da documentação e devolve o resumo.
  - `revisor` (Opus): revisa o diff do item contra o plano e as regras do AGENTS antes do deploy.
  - A sessão principal (Opus) conversa com o usuário, escreve o plano aqui e publica.
- **Como decidir sem achismo:** fazer os próximos dois itens (por exemplo, o 1 e o 3) com o `executor` em Sonnet e comparar com um item feito só no Opus: custo, tempo, quantas correções o `revisor` pediu e se os testes pegaram tudo. Se o Sonnet precisar de muita correção, o plano é que está curto, não o modelo.
- **Protótipo no planejamento:** vale para telas (por exemplo, o formulário do item 4): uma página estática, fora do `public/` ou numa rota de teste, antes do plano final.

**Defina com o usuário**
- O que é o "trail para criar grafo"? (Uma ferramenta específica? Um mapa das ideias e das dependências entre os itens daqui?)
- Os subagentes entram no repositório (`.claude/agents/`, públicos) ou ficam só no computador do desenvolvedor (`~/.claude/agents/`)?

### 12. Navegador de depuração para o agente (P)

**Ideia:** um jeito fixo e seguro de o agente (Claude Code) acompanhar e clicar no painel logado, como foi feito em 16/12/2026 para conectar o Google.

**Estado hoje (16/12/2026):** existe uma cópia do perfil do Chromium do usuário em `~/snap/chromium/common/la-bolaria-depuracao`, aberta com `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1`. A cópia **tem todas as sessões e senhas do perfil original** e fica no disco até ser apagada (`rm -rf ~/snap/chromium/common/la-bolaria-depuracao`). O Chromium recusa a porta de depuração no perfil principal, por isso a cópia.

**Defina antes de planejar**
- Usar um perfil só da La Bolaria (logado uma vez com `labolariahauer@gmail.com`, com autorização da dona), em vez da cópia do perfil pessoal?
- Um script (por exemplo, `npm run navegador:depuracao`) que abra esse perfil com a porta só local e o feche ao terminar?
- O que o agente pode fazer sozinho nesse navegador: as ações destrutivas no Google Cloud (desativar e excluir chaves) continuam pedindo aprovação.

## Sonho

### 13. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 7) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- QR Codes dinâmicos com aba no painel (planejado e descartado pelo usuário em 16/12/2026).
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps. (O Pix foi reaberto pelo usuário em 16/12/2026: ver o item 6.)
