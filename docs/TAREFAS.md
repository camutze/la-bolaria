# Tarefas e plano · La Bolaria

Backlog e plano de implementação, atualizado em 17/12/2026. Regras, arquitetura e mapa de arquivos: [AGENTS.md](../AGENTS.md). O que já foi feito está no `git log`. Ideias novas entram primeiro no [ideias.md](./ideias.md) e depois são classificadas aqui.

**Categorias**
- **Implementar:** já planejado, sem custo e sem depender de terceiros. Faça na ordem.
- **Futuros:** viável, mas depende de uma decisão do usuário, de custo ou de configuração externa. Só comece com o aval dele.
- **Sonho:** grande ou ainda indefinido. Precisa de conversa antes de virar plano.

**Como usar:** implemente um item por vez. Cada plano indica arquivos, funções e commits de referência: leia só o que ele aponta. Ao concluir, confira em produção e **apague** o item daqui.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias. Migrations: use o próximo número livre em `cloudflare/migrations/` (hoje, 0031; a próxima é a 0032).

## Aguardando (sem desenvolvimento)

- [ ] **Terminar a publicação na La Bolaria (plano para 16/12/2026).** O site está no ar em `https://la.bolaria.workers.dev` desde 15/12/2026, na conta Cloudflare da La Bolaria: D1, R2, migrations 0001 a 0018 (conferido em 15/12/2026), `SESSION_SECRET` e `GOOGLE_CLIENT_SECRET` gravados, login pelo ID do cliente `654111692373-…` (projeto "La Bolaria" no Google Cloud da conta `labolariahauer@gmail.com`; o projeto antigo, `467302088209-…`, da conta pessoal do desenvolvedor, não é mais usado). O login no painel funciona. No Google Cloud já estão: APIs do Drive e do Agenda, escopos `drive.file` (não confidencial) e `calendar.events` (confidencial), a política em `/privacidade` e o app publicado, sem enviar para verificação (desnecessário para uma conta só). Na ordem:
  1. ~~Conectar o Google~~ e 2. ~~"Fazer backup agora"~~: **feitos em 16/12/2026.** O Google está conectado com a `labolariahauer@gmail.com` (Drive e Agenda), e o primeiro ZIP (`la-bolaria-backup-2026-12-16-0934.zip`) foi para "La Bolaria · Backups". A causa da falha era a chave secreta (`invalid_client`); ela foi trocada (ver AGENTS, "Conexão Google em produção"). Se um dia der erro de novo, o `?google=<status>` do painel vem de `handleGoogleCallback` (`cloudflare/google.mjs`), e `npx wrangler tail la --format pretty` mostra o motivo (`Google token exchange failed <status> <erro>`).
  3. **Testar a Agenda:** criar uma encomenda de teste, aprovar (o evento aparece na agenda da conta), cancelar (o evento some) e rejeitar outra.
  4. **Importar os dados antigos**, se ainda não foi feito: `~/backups-la-bolaria/migracao-saida-camutze-20261214/la-bolaria-backup-painel-2026-12-14.zip` em "Lojas e backup" → "Importar e substituir dados". Depois, um "Fazer backup agora" para já ter os dados no Drive.
  5. **Conferir o resto do passo 9 do IMPLANTACAO:** página inicial, Linktree de cada loja (`/<slug>`), cardápio, um pedido de teste até o WhatsApp, aprovação com PDF e rejeição.
  6. **Dias seguintes:** ver se o Cron das 3h criou a pasta "fotos" (até 15 fotos por noite) e, numa segunda ou quinta, um `la-bolaria-dados-….json`. Depois disso, apagar este item e atualizar o AGENTS ("Google Drive e Agenda") com a conta usada.
- [ ] Primeiro "Fechar caixa" de verdade: conferir a planilha (.xlsx) no Excel, se o banco ficou só com os pendentes e as encomendas futuras e se a cópia apareceu no Drive em `Fechamento caixa › 2026 › 12 - dezembro` (no ar desde 16/12/2026).
- [ ] Domínio próprio: adiado (decisão do usuário, 17/12/2026); o site fica em `la.bolaria.workers.dev`, que é seguro (ver [SEGURANCA.md](./SEGURANCA.md), "Avaliados e mantidos"). Se um dia vier, entra no `ALLOWED_ORIGINS` (passo 5 do IMPLANTACAO).
- [ ] Link de avaliação do Google de cada loja (pronto desde 17/12/2026): no painel, cartão da loja → "Avaliação no Google", colar o link de "Pedir avaliações" do Perfil da Empresa (`https://g.page/r/…/review`). Conferir o botão "⭐ Avalie a gente no Google" no Linktree e o cartão "Gostou?" no `/p/` de um pedido entregue.
- [ ] **Mais vendidos no Google Planilhas (pronto desde 17/12/2026, I12):** no Google Cloud do projeto `la-bolaria-517803` (conta `labolariahauer@gmail.com`), em **APIs e serviços → Biblioteca**, ativar a **Google Sheets API** (sem escopo novo). Depois, no painel, aba Vendas, "🔄 Sincronizar com o Google Planilhas" e conferir a planilha (Painel com os 4 gráficos, as abas, R$ e %); sincronizar outro período e testar "↩️ Voltar à anterior". Os pedidos à Sheets API foram testados só com um Google simulado: se o Google recusar algum (erro 400 com o campo), o `npx wrangler tail la --format pretty` mostra a mensagem, e o ajuste é em `salesSheetRequests` (`cloudflare/google-sheets.mjs`).
- [ ] **Depois da auditoria de segurança (17/12/2026, [SEGURANCA.md](./SEGURANCA.md)):** o login com o Google e a conexão do Google funcionam com a CSP nova (confirmado pelo usuário em 17/12/2026). Falta conferir o "Sair" (outra aba logada deve cair na próxima ação) e uma foto nova de produto. Se algo for bloqueado, o console do navegador (F12) mostra "Content Security Policy" e a origem a liberar em `cloudflare/security-headers.mjs`.
- [ ] **Estoque (I13 e I14, no ar desde 17/12/2026):** desde a migration 0031, **todos os produtos estão controlados e "Esgotado"** até a loja lançar a quantidade (decisão do usuário). Testar: lançar o estoque de um produto (digitar e Enter, ou − e +), pedir mais do que há no cardápio (não deixa), aprovar um pedido (desconta, inclusive encomenda), cancelar (devolve), "Sem controle" (sem limite), "Somente agendado" (pede data), "Desativado" (some do cardápio; ao reativar, a quantidade volta), "Todos os tamanhos" (muda todos; caixa com traço quando só alguns) e "Só os esgotados". Decisão por padrão, a confirmar com a loja: **encomendas também descontam do estoque** (`cloudflare/stock.mjs`).
- [ ] Conferir no uso real o que os testes e os prints não cobrem:
  - painel com login Google: tela de descanso de 10 min (`#standby`, com o gradiente girando; ver se não pesa num computador antigo) e o filtro "Mostrar" do Histórico;
  - celular de verdade: tocar na busca que fica embaixo e ver o teclado abrir sem cobrir o campo; rolando para cima, nada volta no topo e o ↑ "voltar ao topo" aparece à direita, na altura do carrinho, que fica à esquerda (desde 17/12/2026); a grade de 2 colunas com produtos reais (nomes longos, etiqueta de promoção, tamanhos no próprio card);
  - pedido real no WhatsApp: a última linha "Clique em enviar ——>" ao lado do botão de enviar;
  - cupons: criar um cupom de verdade, aplicar na sacola, aprovar (o contador sobe), rejeitar outro (a reserva volta) e ver o desconto no PDF e na planilha do fechamento;
  - link do cupom: copiar pelo "🔗 Link", abrir no celular e ver o cupom entrar sozinho ao adicionar um produto;
  - descontos: criar um para um produto e outro para a loja toda; conferir a etiqueta, o preço riscado, a faixa "Ofertas de hoje" e o pedido no WhatsApp.
  - Google Agenda: ver os passos 3 e 6 do primeiro item desta lista.

Fotos e descrições são responsabilidade da loja e entram pelo painel. Em 14/12/2026 faltavam 16 fotos, e só 2 dos 116 produtos tinham descrição (o botão "Expandir" mostra a descrição inteira).

## Ordem sugerida e como executar (planejamento de 16/12/2026)

Os itens de **Implementar** vêm do `ideias.md`. Em 17/12/2026 ficaram prontos I6 a I13 (o I11 foi descartado pelo usuário: o cardápio não sincroniza com o Google) e a caixa única dos botões do Linktree. As ideias do fim do dia viraram I14 a I16.

**Ponto de retomada (17/12/2026).** I1 (Linktree legível), I2 (lupa só volta ao tocar) e I3 (link de avaliação do Google, migration 0025) foram feitos em 17/12/2026. Também feitos no mesmo dia:
- **I6:** tela de descanso do painel (10 min, gradiente que gira, "La Bolaria · <LOJA> · CURITIBA", sem saudação nem logo), também no cartão de login.
- Feitos em 17/12/2026, das ideias do dia: frete grátis por produto (I8), tamanhos no card do celular (I7), "Ver mais delícias" na janela do produto, com o carrinho à esquerda também na página (I9) e, no celular, rolar para cima não traz mais nada no topo, e o botão "voltar ao topo".
- Feitos também em 17/12/2026: cardápio em 2 colunas no celular (o I4, decidido pelo usuário sem o experimento), ordem dos botões do Linktree (migration 0026) e a correção do "Lançar pedido" que aparecia para o cliente.
- Ideias de 17/12/2026 (iFood e 99, portal de vendas): classificadas abaixo (itens 9 e 11), cada uma com as perguntas a responder. Feitos em 17/12/2026: o estoque (antigo item 10, migration 0028) e a página inicial com as lojas no topo (antigo I5).

| # | Item | Tamanho | Depende de | Observação |
|---|---|---|---|---|
| 1 | Pix (Itaú) | P a G | — | Depende de decisões do usuário e da API liberada no Itaú (conta PJ). |
| 2–3 | WhatsApp automático | M | — | Depende da Meta (coexistência, template) e de conferir o preço. |
| 5 | Motoboys: cadastro, despacho, itinerário e APK | G, em fases | — | Em espera: o usuário vai pensar (17/12/2026). Taxa fixa por entrega e APK direto já decididos. |
| 9 | iFood e 99 | M a G | — | Depende das plataformas (cadastro de desenvolvedor, homologação). |
| 4, 6–7 | Demais futuros | — | — | Sem pressa; cada um tem perguntas abertas. |
| 8, 11 | Sonho | G | — | Precisam de conversa antes de virar plano. |

**Como executar cada item** (o mesmo ciclo para todos)
1. **Fechar as perguntas** do item com o usuário (cada plano termina com "Defina com o usuário").
2. **Plano final aqui**, com arquivos, funções, testes e a migration (se houver).
3. **Implementar num branch**, com TDD (`npm test` verde a cada passo) e um commit por parte.
4. **Revisar** o diff contra o plano e as "Regras de trabalho" do AGENTS.
5. **Publicar** na ordem do AGENTS (migration que adiciona coluna antes do deploy; backup do D1 antes), conferir em produção e **apagar o item daqui**, atualizando AGENTS, Ajuda e manual.


## Implementar

Das ideias de 17/12/2026 (perguntas respondidas pelo usuário no mesmo dia). Descartadas: o frete fixo "direto na loja" (o frete já está como o usuário quer) e o "voltar ao topo" no cardápio (já existia; o que o usuário quer está no I17). Ordem: I15, I16, I17, I18 (o I14 ficou pronto em 17/12/2026).

### I15. "Fechar a loja hoje" (P)

- **O que faz** (decisões do usuário): fecha a loja **na hora, até o fim do dia**; amanhã ela reabre sozinha. As **encomendas para outros dias continuam** (com a agenda ligada) e os pedidos **já aceitos continuam valendo** e são entregues. "Reabrir hoje" desfaz.
- **Como:** acrescenta o dia de hoje (`brasiliaToday`) às datas bloqueadas da loja (`schedule_config.blockedDates`), que já fazem tudo: o banner "Hoje não abrimos" no cardápio, o selo "Fechado hoje", o "O quanto antes" escondido, o Worker recusando o pedido imediato (409) e a página inicial mostrando "Fechada hoje". Bloquear não cancela nada (regra que já existe). Aproveita para tirar das datas bloqueadas as que já passaram (o limite é `MAX_BLOCKED_DATES`).
- **Rota:** `POST /api/admin/units/<id>/closed-today {closed: true|false}` em `units.mjs` (loja que nunca salvou a agenda recebe a configuração padrão, desligada, com o dia bloqueado). Invalida o cache do `/api/menu` (nos outros POPs, até 60 s).
- **Painel:** botão "🔒 Fechar a loja hoje" no topo do cartão da loja e, na aba Pedidos, um por loja ao lado de "Lançar pedido" (onde a loja está durante o dia). Confirmação antes de fechar. Fechada, vira "🔓 Reabrir hoje" com o selo "Fechada hoje"; em dia de folga (dia da semana desmarcado), mostra "Hoje é dia de folga" sem botão.
- **Testes:** Worker (fecha e reabre, pedido imediato recusado e agendado para amanhã aceito, datas passadas limpas, loja sem agenda salva) e admin-ui (os estados do botão). Ajuda e manual (seção das lojas), com captura nova.

### I16. Painel mais fácil: editar botões, criar loja, textos de exemplo e letras maiores (M)

- **Editar os botões do Linktree** (liberdade criativa dada pelo usuário): acaba o "Editar botão"/"Adicionar botão". O campo do link fica sempre com cara de campo e, ao clicar nele, a linha entra em edição: borda dourada, e aparecem **"Salvar"** e **"Cancelar"** na própria linha. **Só uma linha por vez:** clicar em outra linha com uma aberta não edita, a aberta balança e mostra "Salve ou cancele este botão primeiro". **Enter** salva, **Esc** cancela. **Dois cliques fora** desfazem: o primeiro mostra "Clique fora de novo para desfazer", o segundo volta o valor antigo. "Salvar" grava o cartão inteiro, como o "Salvar alterações". Botões personalizados funcionam igual (nome, link e ícone juntos). Feito com um estado só por cartão em `units.js` (`editingRow`, valores originais) e os eventos em `main.js`.
- **Criar loja:** só o botão "➕ Nova loja"; o clique abre o nome e o endereço, com "Criar loja" e "Cancelar". Depois de criar, fecha.
- **Tirar o botão "Adicionar produto"** (decisão do usuário): ele só limpava o formulário e levava a tela até ele. Para sair de uma edição fica o "Cancelar edição" do formulário (`#cancel-product-edit`, `resetProductForm`). No celular (o formulário fica abaixo da lista), no lugar dele, o link "↓ Ir para o formulário" (só abaixo de `lg`). Atualizar Ajuda (passo "A lista de produtos" do `#tutorial-produto`, que manda clicar nele) e manual.
- **Faixa de aviso desligada fecha os campos** (decisão do usuário): desligada, a caixa mostra só o título e o botão deslizante; o `#notice-form` (texto, loja, até, prévia) fica escondido. Ligar abre os campos: com texto, salva ligada na hora (como hoje); sem texto, abre com o foco no texto e o aviso "Escreva o aviso e clique em Salvar" (o botão fica ligado, sem salvar, e o "Salvar" grava ligada; desligar de novo fecha sem salvar nada). Desligar salva na hora e fecha. Em `units.js` (`updateNoticeForm`, `saveNotice`).
- **Textos de exemplo genéricos** nos campos (nada de dado real): WhatsApp "(41) 98452-5572" → "(DDD) 90000-0000", Yooga "https://saibamais.yooga.com.br/" → "Link da loja no Yooga", o aviso da faixa "Inauguração da La Bolaria Hauer em 16 de janeiro" → "Ex.: 🎉 Novidade da semana na loja!". Conferir todos os `placeholder` do painel (`admin.html` e os `.js` do admin) na hora.
- **Letras maiores no computador:** a partir de 1024 px, `html { font-size: 112.5%; }` só no painel (o Tailwind é todo em `rem`, então letras, espaços e botões crescem juntos e o estilo fica igual). Conferir as medidas em `px` do `style.css` usadas no painel e ajustar as que ficarem pequenas. Celular não muda.
- **Ajuda:** com a letra maior, **todas** as capturas do painel mudam: rodar o `npm run ajuda:capture` inteiro, conferir os marcadores e o texto dos passos que falam de "Editar botão" e do formulário de criar loja.
- **Testes:** admin-ui (uma linha por vez, Esc, dois cliques fora, o formulário da loja escondido até o clique, nenhum placeholder com o número ou o endereço reais, o "Adicionar produto" fora da página, a faixa desligada com os campos escondidos e o ligar sem texto).

### I17. Cardápio no computador: no fim da página, o "itens no pedido" some e o ↑ vai para o meio (P)

- **O que o usuário quer:** no computador (a partir de 768 px), ao chegar ao fim do cardápio (rodapé), a pílula "X itens no pedido" (`#bag-bar`) some e o botão ↑ (`#to-top`) desliza do canto direito para o **meio**, no lugar dela. Subindo de novo, a pílula volta e o ↑ volta para o canto. No celular nada muda.
- **Como:** um `IntersectionObserver` no rodapé (ou a conta em `updateFiltersBar`, que já roda na rolagem) liga `data-at-end` no `body`; o CSS esconde o `#bag-bar` (opacidade e `visibility`, como o modo compacto) e move o `.to-top` com `transform` (sem animação com `prefers-reduced-motion`). O ↑ continua aparecendo só depois de duas telas.
- **Testes:** admin-ui (a função que decide o "fim da página") e conferir no navegador local com uma sacola cheia. Atualizar o AGENTS ("Voltar ao topo").

### I18. Escolher o ícone vendo os exemplos (P a M)

- **Problema** (ideia do usuário): o ícone da categoria é um campo de texto com o nome do Lucide (`name="icone"`, padrão `cake`) e o do botão personalizado é uma lista só com nomes em inglês. A loja não sabe esses nomes.
- **Seletor de ícones:** no lugar do campo, um botão com o ícone atual e o nome em português; o clique abre uma grade com cerca de 40 ícones escolhidos (bolos, doces, café, pão, presente, coração, estrela, festa, folha, fogo, relógio, sacola, telefone, mapa, Instagram…), cada um com o desenho e um nome em português, e uma busca. Um clique escolhe e fecha; Esc fecha. Serve à categoria (formulário de categoria) e aos botões personalizados das lojas (no lugar do `<select>`). O valor gravado continua o nome do Lucide (sem mudança no Worker nem no banco); um nome antigo fora da lista continua valendo e aparece como "outro".
- **Desenhos:** a lista fica num arquivo só (por exemplo, `public/script/icon-choices.js`, com `{ nome do Lucide, nome em português, palavras de busca }`), usada pelo seletor e pelo `scripts/build-icons.mjs`, que passa a pôr esses ícones no `icons.js`. Assim o cardápio e o Linktree desenham qualquer ícone escolhido sem baixar o Lucide inteiro, e o painel carrega o mesmo `icons.js` (hoje o painel não usa o Lucide). Rodar `npm run icons:build`; conferir o tamanho do `icons.js` (hoje 11 KB).
- **Testes:** admin-ui (abre, busca sem acento, escolhe e grava o nome; nome antigo aparece como "outro") e o teste "icons.js está em dia" (os ícones da lista entram). Ajuda (cadastro de categoria e botões personalizados) e manual.

## Futuros

### 1. Pagamento por Pix (Itaú) (P a G, a definir)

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
- O Pix é cobrado na hora do pedido (antes da aprovação) ou depois da aprovação, já com o frete? Com o frete fixo por loja (pronto desde 16/12/2026), o total já é conhecido quando o cliente faz o pedido, então dá para cobrar na hora; mas a loja ainda pode recusar o pedido, e aí o Pix teria de ser devolvido. O mais simples continua sendo **depois da aprovação**.
- Uma chave Pix por loja ou uma só?
- Dados novos: a chave Pix é pública (vai na tela do cliente); nenhum dado bancário do cliente é guardado.

### 2. Integração com o WhatsApp Business: só a confirmação do pedido (M, gratuita dentro da janela de 24 h)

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

### 3. Mensagem automática do andamento do pedido (P, depende do item 2)

> Fora do escopo gratuito pedido em 16/12/2026: "Saiu para entrega" costuma sair dentro da janela de 24 h, mas só entra se o usuário quiser e se continuar grátis.

O acompanhamento do pedido (página `/p/<código>`, etapas no painel, baixa automática em 4 h) está pronto desde 15/12/2026; ver AGENTS, "Acompanhamento do pedido". Falta o disparo automático: com o item 2 (WhatsApp Cloud API) pronto, "Saiu para entrega" (e, se valer o custo, as outras etapas) dispara um template, por exemplo `pedido_saiu_entrega`, com o link de acompanhamento. Hoje o painel abre o `api.whatsapp.com/send` com a mensagem pronta ("📲 Avisar cliente"), e o envio é manual.

### 4. Cupons e descontos: próximos passos (P a M)

Cupons, o link que já aplica o cupom e os descontos automáticos já estão no projeto. Ideias para depois, com o aval do usuário:
- **Um uso por cliente:** limitar pelo WhatsApp do pedido (`orders.customer_phone` + `coupon_code`, só pendentes e aprovados), para cupons como "primeira compra". Exige WhatsApp quando o cupom tiver essa regra.
- **Cupom só para produtos ou categorias:** `coupons.category_ids` (JSON); o desconto incide só sobre esses itens.
- **Relatório:** quanto cada cupom gerou em pedidos e em desconto. Como o fechamento apaga os pedidos, pode somar no próprio `coupons` ou usar a contagem dos Mais vendidos (`product_sales`, pronta desde 16/12/2026).
- **Frete grátis como cupom:** novo `discount_type = 'free_delivery'`; com o frete fixo por loja (pronto), já dá para mostrar na sacola.
- **Leve 3, pague 2 / combos:** um tipo de desconto por quantidade (`min_quantity`), calculado no `getOrderProducts`.
- **Descontos por categoria:** além de produtos e loja toda, escolher categorias inteiras (`category_ids`).

### 5. Motoboys: cadastro, despacho em lote, itinerário e aplicativo (G, em fases)

**Em espera (17/12/2026): o usuário pediu para não implementar agora ("preciso pensar mais").** Não comece sem o aval dele.

**Ideias de 17/12/2026** (do `ideias.md`): uma aba para **cadastrar motoboys (nome e telefone)**, que é a fase 1 abaixo; e **outro repositório com um APK** que abre o site, para o motoboy acessar a aba dele, com o sonho de **ver a rota do motoboy** (rastreamento ao vivo).

**Respostas de 17/12/2026**
- **Taxa:** **valor fixo por entrega**, por motoboy (`couriers.fee_cents`). O fechamento de caixa mostra, por motoboy, quantas entregas e quanto pagar (aba nova na planilha e linha no Resumo). Gravar no pedido o valor da época (`orders.courier_fee_cents`) para uma troca de valor não mudar o passado.
- **APK:** **instalado direto, sem loja** (arquivo mandado pelo WhatsApp; o celular pede para permitir "fontes desconhecidas"). Gratuito. Fica num repositório separado (por exemplo, `la-bolaria-motoboy`), que só abre `https://<domínio>/pages/motoboy` numa WebView. A tela continua no site (atualiza sem APK novo); um APK novo só é preciso quando a parte nativa mudar.
- **Rota ao vivo e localização do cliente:** ainda em aberto (perguntas abaixo).

**Rastreamento ao vivo (sonho):** um site ou uma página instalável não manda a localização com a tela apagada; o APK precisa de um **serviço nativo de localização em primeiro plano** (com a notificação fixa "Em entrega", exigida pelo Android), ligado só entre "Saiu para entrega" e a última entrega. Ele envia a posição a cada 30 a 60 s para o Worker (`courier_positions`, só a última de cada motoboy, apagada ao terminar o despacho). Custo: zero (cabe no limite grátis de gravações do D1). O mapa pode usar o OpenStreetMap (Leaflet), gratuito. A política de privacidade passa a citar a localização do motoboy.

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
- ~~Há taxa por entrega?~~ **Valor fixo por entrega**, no fechamento (17/12/2026).
- ~~Como o aplicativo chega ao celular?~~ **APK direto, sem loja**, em outro repositório (17/12/2026).
- Até onde vai a primeira entrega (só o cadastro; cadastro e despacho; ou também o itinerário)? O usuário vai pensar.
- Quem vê a rota ao vivo: só a loja, no painel, ou também o cliente no `/p/`? (em aberto)
- Pode pedir a localização ao cliente no cardápio (opção a)? (em aberto)
- O ponto (entrada e saída) ainda interessa? Como controle interno ou como registro oficial (com regras trabalhistas)?

### 6. Fluxo de trabalho com agentes (P, processo; ideia técnica do usuário)

**Ideia (16/12/2026, sugestões de um veterano):** usar o modelo caro só onde ele faz diferença e o barato no resto: grafo das ideias ("trail"), `AGENTS.md` que leve o agente a usar o modelo barato, tickets (issues), separar planejamento e execução, subir um protótipo na fase de planejamento, mandar a execução para o Sonnet, um agente de pesquisa e subagentes específicos. O usuário pediu uma análise de como decidir isso.

**Análise e recomendação**
- **O que já existe:** o projeto já separa planejamento e execução: o plano de cada item fica neste arquivo, com arquivos, funções e testes, e o AGENTS é a referência técnica. Isso faz o papel dos tickets; issues no GitHub duplicariam o TAREFAS (e o repositório é público, então nada de dados da loja nelas).
- **Subagentes do Claude Code:** ficam em `.claude/agents/<nome>.md`, cada um com o próprio modelo (`model: sonnet`, `haiku` ou `opus`) e as ferramentas permitidas. Proposta de três:
  - `executor` (Sonnet): implementa **um** item do TAREFAS que já tenha plano, com TDD, seguindo as "Regras de trabalho" do AGENTS; não publica nem aplica migration.
  - `pesquisador` (Haiku): só leitura; acha código, testes e trechos da documentação e devolve o resumo.
  - `revisor` (Opus): revisa o diff do item contra o plano e as regras do AGENTS antes do deploy.
  - A sessão principal (Opus) conversa com o usuário, escreve o plano aqui e publica.
- **Como decidir sem achismo:** fazer os próximos dois itens (por exemplo, o 1 e o 3) com o `executor` em Sonnet e comparar com um item feito só no Opus: custo, tempo, quantas correções o `revisor` pediu e se os testes pegaram tudo. Se o Sonnet precisar de muita correção, o plano é que está curto, não o modelo.
- **Protótipo no planejamento:** vale para telas (por exemplo, um formulário novo do painel): uma página estática, fora do `public/` ou numa rota de teste, antes do plano final.

**Defina com o usuário**
- O que é o "trail para criar grafo"? (Uma ferramenta específica? Um mapa das ideias e das dependências entre os itens daqui?)
- Os subagentes entram no repositório (`.claude/agents/`, públicos) ou ficam só no computador do desenvolvedor (`~/.claude/agents/`)?

### 7. Navegador de depuração para o agente (P)

**Ideia:** um jeito fixo e seguro de o agente (Claude Code) acompanhar e clicar no painel logado, como foi feito em 16/12/2026 para conectar o Google.

**Estado hoje (16/12/2026):** existe uma cópia do perfil do Chromium do usuário em `~/snap/chromium/common/la-bolaria-depuracao`, aberta com `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1`. A cópia **tem todas as sessões e senhas do perfil original** e fica no disco até ser apagada (`rm -rf ~/snap/chromium/common/la-bolaria-depuracao`). O Chromium recusa a porta de depuração no perfil principal, por isso a cópia.

**Defina antes de planejar**
- Usar um perfil só da La Bolaria (logado uma vez com `labolariahauer@gmail.com`, com autorização da dona), em vez da cópia do perfil pessoal?
- Um script (por exemplo, `npm run navegador:depuracao`) que abra esse perfil com a porta só local e o feche ao terminar?
- O que o agente pode fazer sozinho nesse navegador: as ações destrutivas no Google Cloud (desativar e excluir chaves) continuam pedindo aprovação.

### 9. Integração com o iFood e a 99 (M a G, depende das plataformas)

**Ideia do usuário (17/12/2026):** "ter opção de integrar com o iFood e o 99".

Hoje cada loja já tem os botões iFood e 99 no Linktree (só links). Integrar de verdade pode ser:
- **(a) Receber no painel os pedidos do iFood/99**, junto com os do site (aprovar, etapas, fechamento de caixa, mais vendidos). Exige a API de parceiros de cada plataforma (no iFood, o portal de desenvolvedores, com cadastro e homologação do aplicativo; na 99, conferir se existe API aberta para lojas). Conferir custo, prazos e se o Worker do plano grátis aguenta o modo de receber (webhook ou consulta periódica).
- **(b) Mandar o cardápio e os preços do painel para o iFood/99**, para não cadastrar duas vezes. Também pela API de parceiros.
- **(c) Só contar no fechamento** os pedidos das plataformas, lançados à mão (já dá com "Lançar pedido", talvez com uma origem "iFood"/"99" em `orders.source`). Sem API, gratuito, P.

**Defina com o usuário antes de planejar**
- O que mais incomoda hoje: digitar o pedido do iFood em outro lugar, manter dois cardápios ou não ver tudo no mesmo caixa?
- A loja aceita esperar a homologação do iFood (semanas) ou começamos pela (c)?
- O estoque de pronta entrega (pronto desde 17/12/2026) só conta pedidos do site e do painel: pedidos das plataformas precisariam baixar o estoque também.

## Sonho

### 8. Cadastro de clientes com aprovação (ideia do fre, a definir)

**Ideia:** o cliente se cadastra (nome, WhatsApp, endereço) e a loja aprova o cadastro.

**Defina com o usuário antes de planejar**
- Para que serve a aprovação? Por exemplo: liberar a entrega, a compra fiada ou o pedido sem confirmação.
- O pedido continua possível sem cadastro?
- Como o cliente entra depois? Login exige um meio de identificação: código pelo WhatsApp (tem custo, ver o item 2) ou conta Google.
- Há dados pessoais novos guardados? Se sim, o backup e a política de privacidade mudam.

### 11. Portal de vendas (ideia do usuário, 17/12/2026, a definir)

**Ideia:** "futuramente ter um portal de vendas".

**Defina com o usuário antes de planejar**
- Para quem vende: o cliente final (uma loja virtual com conta, histórico e pagamento, ou seja, o cardápio atual mais o Pix do item 1 e o cadastro do item 8), revendas e empresas (atacado, encomendas grandes, preço diferente) ou novos franqueados?
- O que falta no cardápio atual que o portal resolveria?
- Pagamento online é parte dele? (Ver o item 1 e os Descartados.)

## Descartados (não reabrir sem pedido do usuário)

- Extras do cardápio impresso.
- QR Codes dinâmicos com aba no painel (planejado e descartado pelo usuário em 16/12/2026).
- Limpeza de fotos órfãs no R2.
- Pagamento online e chaves pagas do Google Maps. (O Pix foi reaberto pelo usuário em 16/12/2026: ver o item 1.)
