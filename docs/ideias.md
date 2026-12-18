# Backlog Estruturado e Especificações (18/12/2026)

Documento de referência preparado para o **próximo agente** (planejador/executor) transformar em tasks detalhadas no [TAREFAS.md](./TAREFAS.md), implementar em fases independentes com TDD (`npm test`), revisar segurança e validar em produção.

**Leitura obrigatória antes de planejar ou codificar:**
- [AGENTS.md](../AGENTS.md) — regras de trabalho, migrations, cache (`?v=N`), `css:build`, `icons:build`, backup e deploy;
- [SEGURANCA.md](./SEGURANCA.md) — cabeçalhos, CSP rígida (S2), proibição de CDN (S3), revogação de sessão (S4), `ALLOWED_ORIGINS` (S9), `clientIp` (S10), `SESSION_SECRET` (S11);
- [TAREFAS.md](./TAREFAS.md) — backlog atual (próxima migration livre: `0032`; próxima sigla de item: `I19`).

> **Regra de ouro do usuário:** *"O que eu não digitei não precisa de mudança."*
> Não altere layout, textos, regras de negócio, rotas, fluxos ou proteções de segurança existentes que não estejam explicitamente descritos neste documento. Mantenha todas as funcionalidades atuais intactas.

> **Restrições técnicas permanentes da plataforma:**
> - **Cloudflare Workers plano grátis:** limite de **10 ms de CPU** por requisição. Operações pesadas (PBKDF2, geração de `.xlsx`, agregações) devem ser medidas e leves.
> - **Sem CDN:** qualquer nova biblioteca no navegador (ex.: `qrcode-generator`, biblioteca de gráficos) deve ser servida localmente em `public/script/vendor/` com a licença no topo e carregada com `?v=N`.
> - **CSP rígida:** zero `onclick=`, zero `<script>` inline sem hash em `cloudflare/security-headers.mjs`, zero API externa de QR Code.
> - **Segurança em planilhas:** **todo texto** vindo de cliente/cadastro (nomes, endereços, observações, produtos) deve continuar como `inlineStr` (nunca interpretado como fórmula). Apenas fórmulas estáticas geradas pelo próprio código (como `SUM`/`SUBTOTAL`) são permitidas.
> - **Backup / Drive:** o computador do balcão tem acesso ao Google Drive de `labolariahauer@gmail.com`. **Nunca** exporte segredos, chaves TOTP, códigos de reserva ou hashes de senha nos arquivos de backup.
> - **Ambiente atual:** o usuário colocou o site em **modo desenvolvedor** para iniciar este ciclo de melhorias (sempre mantendo backup do D1 antes de migration remota e `commit + push` antes do deploy, conforme `AGENTS.md`).

---

## Mapa Geral dos Épicos (Ordem Sugerida)

| Fase / Épico | Título | Classificação | Depende de | Tamanho |
|---|---|---|---|---|
| **E1** | Perfis de acesso: Super Admin (Google Authenticator obrigatório) + Caixas por loja (senha e permissões) | Implementar | — | G |
| **E2** | Tela de descanso (`#standby`) em 5 min com pedidos e agendados em letra grande (Super Admin e Caixa) | Implementar | E1 (para separar visão) | M |
| **E3** | Melhoria de todas as planilhas (Fechamento `.xlsx`, Mais vendidos `.xlsx` e Google Planilhas) | Implementar | — (prepara motor `.xlsx` para E4) | M |
| **E4** | Fechamento de caixa por loja + fechamento automático no Cron com backup no Drive + caixa de escolha ao sair | Implementar | E1, E3 | M |
| **E5** | Novo fluxo de pedido: sem WhatsApp obrigatório do cliente, tela *"Esperando aprovação da loja"*, pagamento na entrega/retirada preparado para PIX | Implementar | E1 (aviso/isolamento no caixa) | M |
| **E6** | Gráficos e indicadores na aba Vendas do Super Admin | Implementar | E1 (restrito ao Super Admin) | M |
| **E7** | Pagamento PIX online antes da tela de espera + reembolso no pedido negado | **Sonho** *(futuro)* | E5 (contrato já pronto) + decisão de provedor | G |

---

## E1 — Perfis de Acesso (Super Admin com Authenticator + Caixas por Loja)

### Objetivo
Evitar que o caixa de uma loja veja, aprove ou altere pedidos/estoque de outra loja ou mexa em configurações globais, mantendo **uma única Conta Google** (`labolariahauer@gmail.com`) para não quebrar o Google Drive nem o Google Agenda existentes.

### Regras de Negócio e Fluxo
1. **1º login no sistema (obrigatório configurar o Google Authenticator):**
   - Ao entrar com a Conta Google (`POST /api/auth/google`), se ainda não existir `admin_totp` confirmado (`enabled_at IS NOT NULL`), **nenhuma rota `/api/admin/*` é liberada**.
   - O Worker emite um token interno curto de etapa (`stage: 'totp_setup'`, 10 min, invisível ao usuário) válido apenas para configurar o TOTP.
   - O painel exibe obrigatoriamente a tela **"Configurar Google Authenticator"**:
     - QR Code gerado **100% localmente** (via `qrcode-generator`, já presente em `package.json`, copiado para `public/script/vendor/`);
     - Chave em texto para digitação manual;
     - Campo para digitar o **1º código de 6 dígitos** do app autenticador (`POST /api/auth/totp/confirm`). Se a aba fechar antes de confirmar, nada trava: o próximo login gera novo QR Code.
   - Após confirmar o 1º código: exibe **uma única vez 8 códigos de reserva** de uso único (com botão "Copiar" e confirmação de leitura) e entrega a sessão ativa de **Super Admin** (`role: 'admin'`, TTL de **12 h**).
2. **Dentro do Super Admin — cadastro e edição de lojas:**
   - Tanto no formulário **"Nova loja"** quanto no **cartão de cada loja** (`public/script/admin/units.js`, `cloudflare/units.mjs`), adicionar o bloco **"Acesso do caixa"**:
     - **1 senha por loja** (definir, trocar ou desativar; trocar ou desativar incrementa `session_version` e derruba na hora qualquer sessão aberta daquele caixa);
     - **Permissões base (sempre ativas quando o caixa tem senha):** pedidos da própria loja (listar `pending`/`active`/`scheduled`/`history`, aprovar, rejeitar, cancelar, mudar etapa, link `/a/<código>`, gerar PDF `/r/`, reenviar Google Agenda do pedido), lançar pedido manual no cardápio da própria loja e fechar o caixa da própria loja;
     - **Caixinhas opcionais por loja:**
       - `[ ]` **Alterar estoque da loja** (`GET/PUT /api/admin/stock` restrito ao `unitId` da sessão; **bloqueado** editar preço, nome, foto, categoria, criar/excluir produto ou mexer nas caixas globais *"Sem controle / Somente agendado / Desativado"* de `/stock-flags`);
       - `[ ]` **Fechar / reabrir a loja hoje** (`POST /api/admin/units/<id>/closed-today` restrito ao `unitId` da sessão).
3. **Logins seguintes (tela de escolha de perfil):**
   - Com `admin_totp` já confirmado, `POST /api/auth/google` devolve um token interno curto (`stage: 'profile_select'`, 10 min, sem acesso a `/api/admin/*`) + lista das lojas.
   - A tela **"Quem está acessando?"** mostra:
     - **Cartões das lojas:** clicou → pede a **senha do caixa daquela loja** → emite sessão `role: 'cashier'` presa a `unitId` e `sessionVersion` *(lojas sem senha definida aparecem como "Caixa sem senha configurada")*;
     - **Botão "🔐 Super Admin":** clicou → pede **somente os 6 dígitos do Google Authenticator** (ou 1 código de reserva) → emite sessão `role: 'admin'` (12 h).
   - No topo do painel, botão **"Trocar perfil"** ao lado de **"Sair"**.
4. **Sessão e tela no perfil Caixa:**
   - **Não desloga sozinho:** sessão `role: 'cashier'` com validade longa / renovação transparente (só encerra ao sair/trocar perfil ou quando o Super Admin trocar a senha / desativar o caixa).
   - **Monitor físico sempre aceso:** ativar `navigator.wakeLock?.request('screen')` (renovado em `visibilitychange`) para impedir que o aparelho apague a tela durante o expediente.
   - **Sair / Trocar perfil:** **não** obriga a fechar o caixa (ver E4 — caixa perguntando se fecha agora ou deixa para o fechamento automático).
   - **Link `/a/<código>`:** preservar `?aprovar=<id>` durante o login/escolha de perfil; se for da loja do caixa, funciona normal; se for de outra loja, o Worker retorna `403` e o painel avisa para trocar de perfil.
   - **"✍️ Lançar pedido" no cardápio (`public/script/cardapio.js`):** `GET /api/admin/session` retorna `{ role, unitId, permissions, email }`. Para `cashier`, o botão `#bag-launch` só aparece quando `unidadeAtiva().id === session.unitId`, e `POST /api/admin/orders` recusa outra loja no Worker (`403`).

### Segurança e Banco de Dados
- **Migration nova (ex.: `0032_admin_totp_and_cashiers.sql`):**
  - `admin_totp (id INTEGER PRIMARY KEY CHECK (id = 1), secret_encrypted TEXT NOT NULL, recovery_hashes TEXT, last_used_step INTEGER NOT NULL DEFAULT 0, session_version INTEGER NOT NULL DEFAULT 1, enabled_at INTEGER)`
  - `unit_cashiers (unit_id TEXT PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, can_edit_stock INTEGER NOT NULL DEFAULT 0, can_close_today INTEGER NOT NULL DEFAULT 0, session_version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)`
- **Criptografia:** `secret_encrypted` cifrado com **AES-GCM** usando chave derivada via **HKDF do `SESSION_SECRET`** (contexto separado de `cloudflare/google.mjs`). Anti-replay no TOTP (RFC 6238, janela `±1` de 30 s) atualizando `last_used_step` atomicamente. Senhas e códigos de reserva em **PBKDF2-SHA256** com *salt* aleatório (calibrado para ~1–2 ms de CPU) e comparação em tempo constante.
- **Autorização *default-deny*:** em `handleAdmin` (`cloudflare/worker.mjs`), `role === 'cashier'` só acessa a lista branca explícita e toda query/mutação de pedido/estoque/loja exige `unit_id = session.unitId`.
- **Backup (`cloudflare/backup.mjs`):** `admin_totp` e `unit_cashiers` **nunca** entram em `collectBackup`. Em `applyBackup`, preservar `admin_totp` intacto e manter `unit_cashiers` das lojas cujos IDs permanecerem.
- **Rate limit:** 5 tentativas erradas em 15 min por IP (`clientIp`) + perfil na etapa de senha/TOTP.
- **Reconfiguração/emergência:** alterar/resetar o TOTP dentro do painel exige 1 código atual do Authenticator. Documentar no `docs/SEGURANCA.md` o comando `npx wrangler d1 execute` para limpar `admin_totp` em caso de perda do celular + códigos de reserva.
- **Atenção aos scripts/testes existentes:** atualizar `scripts/ajuda/seed.mjs` (e `run.mjs`) e o helper `login(env)` em `tests/cloudflare-worker.test.mjs` para o novo formato de sessão (`stage: 'active'`, `role`).

### Critérios de Aceite e Testes
- Sem `admin_totp` confirmado, nenhuma rota `/api/admin/*` aceita o token do Google (`401/403`).
- Replay do mesmo código TOTP na mesma janela de 30 s é recusado.
- Caixa da Loja A recebe `403` ao listar/aprovar/rejeitar/cancelar/mudar etapa/gerar PDF/reenviar Agenda/lançar pedido/alterar estoque/fechar hoje/fechar caixa da Loja B.
- Caixa com `can_edit_stock = 0` não acessa `PUT /api/admin/stock`; com `1`, acessa só sua loja e continua bloqueado em `/stock-flags` e CRUD de produtos.
- Trocar senha da loja derruba a sessão aberta daquela loja na próxima requisição.
- `collectBackup` não contém `admin_totp` nem `unit_cashiers`; `applyBackup` não apaga `admin_totp`.

---

## E2 — Tela de Descanso (`#standby`) em 5 Minutos com Letra Grande

### Objetivo
Tornar o `#standby` (`public/pages/admin.html`, `public/script/admin/core.js`, `public/css/style.css`) útil como painel visual de distância após 5 minutos de inatividade, **tanto no Super Admin quanto no Caixa**.

### Regras
1. **Tempo:** mudar `STANDBY_IDLE_MS` de `10 * 60 * 1000` para **`5 * 60 * 1000`** (5 minutos).
2. **Ativo no Super Admin e no Caixa:**
   - **Super Admin:** exibe em destaque os **pedidos agendados do dia nas lojas** (todas as lojas cadastradas, identificando o nome de cada loja) e os **pedidos pendentes**.
   - **Caixa:** o standby **aparece normalmente** após 5 min, aumentando em **letra grande** os pedidos daquela loja (pendentes e agendados do dia, sem misturar pedidos de outra loja).
   - Quando não houver pendentes nem agendados, exibe um estado limpo e discreto (ex.: *"Nenhum pedido pendente no momento"* + agendados de hoje, se houver).
3. **Atualização e despertar:**
   - Atualiza os dados periodicamente enquanto estiver visível (integrado ao polling de E5) para que um pedido novo apareça sozinho na tela grande.
   - Mantém o despertar por movimento/toque/tecla e o `guardStandbyClick` para não acionar nenhum botão por baixo ao fechar.
   - No Caixa, combinado com `Wake Lock` (E1), o monitor fica aceso exibindo os pedidos em letra grande.

### Critérios de Aceite e Testes
- Teste em `tests/admin-ui.test.mjs` validando `STANDBY_IDLE_MS === 5 * 60 * 1000`, renderização de pendentes e agendados em modo Caixa (só a própria loja) e em modo Super Admin (todas as lojas identificadas), e uso exclusivo de escape (`escapeAdminHtml` / `textContent`).

---

## E3 — Melhoria de Todas as Planilhas

### Objetivo
Elevar o nível visual, a clareza gerencial e a utilidade prática das **3 planilhas do sistema** — sem perder performance no Worker e sem abrir brecha de formula injection.

### 1. Motor `.xlsx` compartilhado (`public/script/admin/sheets.js` → módulo puro reutilizável)
- **Extrair/compartilhar** o gerador `.xlsx` (`buildXlsx`) e os helpers de fechamento para um módulo puro ESM que rode tanto no navegador quanto no Cloudflare Worker (usando `fflate`, já instalado no projeto), necessário para o fechamento automático (E4).
- **Melhorias visuais e estruturais em `XLSX_STYLES` e `xlsxSheetXml`:**
  - Paleta oficial La Bolaria (`#3B4B26` verde-oliva escuro nos cabeçalhos, `#E6EDE2` verde-sálvia suave para linhas de subtotal/zebra, `#F5EAC8` / `#E3B45A` dourado suave para destaques/títulos, `#FAFBF8` creme, tons suaves de verde/vermelho/cinza para status *Aprovado / Rejeitado / Cancelado*);
  - Cor nas abas (`<sheetPr><tabColor .../></sheetPr>`), bordas finas sutis nas tabelas, **linhas zebradas**, alinhamento consistente (números/moeda/porcentagem à direita, datas/códigos/status centralizados, texto à esquerda);
  - Novos tipos de célula: `percent` (`0.0%`), `percentBold`, `sectionHeader`, `statusApproved`, `statusRejected`, `statusCancelled`, `totalText`, `totalInt`, `totalMoney`, `totalPercent`, e `formula` (**apenas para fórmulas estáticas geradas pelo código**, como `SUM` e `SUBTOTAL`; **nunca** para texto do usuário);
  - Configuração de impressão (`pageSetup` em paisagem, `fitToWidth="1"`, `fitToHeight="0"`, cabeçalho repetido na impressão e margens limpas) e alturas de linha adequadas (inclusive quando houver quebra de linha em `Itens`).

### 2. Planilha de Fechamento de Caixa (`.xlsx` — `closingWorkbookSheets` em `orders.js`)
- **Aba `Resumo`:** cabeçalho com Loja, Operador (ou `"Fechamento automático"`), Data/Hora; blocos visuais para:
  - Pedidos (total, aprovados, rejeitados, cancelados, taxa de aprovação `%`, agendados);
  - Valores dos aprovados (subtotal, economia em promoções, cupons, frete, **Total aprovado**, ticket médio);
  - **Quebra por forma de pagamento** (*Pagamento na entrega*, *Pagamento na retirada*, *PIX* — qtd, valor e `%`);
  - **Quebra por modalidade** (*Entrega* vs. *Retirada* — qtd, valor e `%`);
  - **Quebra por origem** (*Site* vs. *Lançado no painel* — qtd e valor);
  - **Resumo por loja** (quando o Super Admin fechar mais de 1 loja junta).
- **Aba `Pedidos`:** manter todas as colunas atuais + adicionar **Forma de pagamento**, **Status do pagamento** e **Motivo da recusa**; linha de **TOTAL** no rodapé com `SUBTOTAL` nos valores numéricos; cor suave por situação.
- **Aba `Itens`:** adicionar **Loja** (e **Categoria**, se disponível).
- **Aba `Produtos`:** adicionar **% das unidades**, **% da receita**, **Preço médio** e linha de **TOTAL** no rodapé.
- **Aba `Pagamentos`** (consolidado por forma e status de pagamento, incluindo pendentes/pagos/reembolsados, facilitando a conferência do caixa).
- **Aba `Por loja`** (incluída automaticamente quando houver mais de 1 loja no fechamento).

### 3. Planilha de Mais Vendidos / Vendas (`.xlsx` — `salesWorkbookSheets` em `sales.js`)
- Hoje é muito simples (`Mais vendidos`, `Parados`, `Filtro`) e ignora `timeline`, `byCategory` e `byUnit` que `GET /api/admin/reports/sales` já devolve.
- **Reestruturar com:**
  1. `Resumo` (capa executiva: período, loja, data/hora da geração, total de unidades, receita total, média diária/mensal, produtos vendidos vs. parados, produto líder);
  2. `Mais vendidos` (posição, produto, **categoria**, tamanho, quantidade, **% das unidades**, receita, **% da receita**, **preço médio**; destaque visual separando linha total do produto das linhas de tamanho; linha de **TOTAL** no rodapé);
  3. `Por dia` ou `Por mês` (`timeline`: data/mês, unidades, receita, `%` do período, receita acumulada);
  4. `Por categoria` (`byCategory`: categoria, unidades, receita, `%` da receita, total);
  5. `Por loja` (`byUnit`, quando filtro = *"Todas as lojas"*);
  6. `Por tamanho` (consolidado de tamanhos);
  7. `Por dia da semana` (Seg a Dom: unidades, receita, `%`);
  8. `Parados` (produto, **categoria** e **preço**, para ajudar a criar promoções).

### 4. Google Planilhas (`cloudflare/google-sheets.mjs`)
- Revisar e alinhar com as mesmas métricas da aba Vendas (incluindo tabela/gráfico de **dia da semana**, categoria/preço em **Parados**, revisão de espaçamento e alinhamento dos gráficos no `Painel`, mantendo `sync`, `open` e `"Voltar à anterior"` intactos).

### Critérios de Aceite e Testes
- Testes automatizados lendo o `.xlsx` gerado (`tests/helpers/read-xlsx.mjs` / `unzipSync`) para validar presença das abas, estilos, `tabColor`, `pageSetup`, colunas novas, `inlineStr` em nomes maliciosos (`=SUM(A1)` nunca vira fórmula) e compatibilidade com Worker + navegador.
- Confirmar no Excel/LibreOffice/Google Planilhas que abre sem aviso de arquivo corrompido.

---

## E4 — Fechamento de Caixa por Loja + Fechamento Automático no Drive + Saída do Caixa

### Objetivo
Fechar o caixa automaticamente todo dia (por loja) e salvar a planilha `.xlsx` no Google Drive, permitindo que o operador escolha, ao sair, se fecha agora ou deixa para o fechamento automático.

### Regras
1. **Fechamento por loja (manual e automático):**
   - Adaptar `POST /api/admin/orders/close`, `POST /api/admin/orders/purge` (`cloudflare/orders.mjs`) e `POST /api/admin/orders/close/drive` (`cloudflare/drive-closing.mjs`) para suportar `unitId`.
   - Para `role === 'cashier'`, o `unitId` é **sempre** o da sessão (nunca fecha nem apaga pedidos de outra loja). Para `role === 'admin'`, pode fechar **uma loja** ou **todas juntas**.
   - No Google Drive, incluir o slug da loja no nome do arquivo quando for de uma loja:
     `Fechamento caixa / <ano> / <mês> / fechamento_caixa_<slug>_<dia>_<hora><minuto>.xlsx` (ou `_geral_` / padrão atual quando for de todas).
2. **Fechamento automático no Cron (`scheduled` em `cloudflare/worker.mjs`):**
   - No Cron diário da madrugada (Brasília — conferir horário de `[triggers] crons` em `wrangler.toml`, hoje `"0 6 * * *"` = 03:00 Brasília), após `completeStaleProgress`:
     - Para cada loja que tenha pedidos decididos abertos (`status IN ('approved', 'rejected', 'cancelled') AND closed_at IS NULL`, **excluindo** pedidos `pending` e encomendas aprovadas futuras `scheduled_date > hoje`):
       1. Marca `closed_at` naquela loja;
       2. Gera o `.xlsx` melhorado (E3) com `cashier = 'Fechamento automático'`;
       3. Envia ao Google Drive via `saveClosingToDrive`;
       4. **Trava crítica contra perda de dados:** **só executa o `DELETE` (`purge`) se `saveClosingToDrive` retornar `saved: true`!** Se o Drive estiver desconectado ou falhar, **não apaga os pedidos** (mantém `closed_at = NULL` ou reverte e registra erro no log/estado) para que entrem no próximo fechamento manual ou automático.
3. **Caixa de pergunta ao clicar em "Sair" ou "Trocar perfil" no Caixa:**
   - **Não obrigar** a fechar o caixa.
   - Se a loja do caixa tiver pedidos decididos no histórico prontos para fechar, exibir uma caixa/modal com duas opções claras:
     - **"Fechar o caixa agora e sair"** → executa o fechamento manual daquela loja (baixa `.xlsx`, envia ao Drive, limpa os pedidos fechados daquela loja) e depois encerra a sessão;
     - **"Deixar para o fechamento automático e sair"** → encerra a sessão imediatamente sem fechar agora.
   - Se a loja não tiver pedidos no histórico para fechar, sai direto sem mostrar a caixa.
   - *(Super Admin sai direto normalmente.)*

### Critérios de Aceite e Testes
- Fechar caixa da Loja A não altera nem apaga pedidos da Loja B nem encomendas futuras.
- No Cron automático: com Drive simulado retornando sucesso, salva o `.xlsx` e apaga os pedidos fechados; com Drive desconectado ou retornando erro, **nenhum pedido é apagado**.
- No painel (perfil Caixa): clicar em "Sair" com pedidos no histórico abre a caixa de escolha; escolher "Deixar para o automático" faz logout sem chamar `/close`; escolher "Fechar agora" chama `/close` (daquela loja) e só depois faz logout.

---

## E5 — Novo Fluxo de Pedido (Sem WhatsApp Obrigatório + Tela *"Esperando Aprovação"* + Pagamento Preparado para PIX)

### Objetivo
Remover a obrigação de o cliente abrir o WhatsApp e enviar o pedido para a loja. Ao finalizar o pedido, o cliente vai direto para uma página *"Esperando aprovação da loja"* que atualiza sozinha; o contato pelo WhatsApp passa a ser acionado **pela loja** (por botão) ao aprovar ou negar.

### Arquitetura de Pagamento (Preparada para PIX, operando hoje na Entrega/Retirada)
- **PIX online é classificado como Sonho (E7)** — o código de E5 já nasce preparado para ele, **mas sem depender de banco nem API externa para funcionar hoje**.
- **Migration (ex.: junto ou sequencial em `cloudflare/migrations/`):**
  - `orders.payment_method TEXT NOT NULL DEFAULT 'on_delivery'` — valores suportados: `'on_delivery'` (*Pagamento na entrega*), `'on_pickup'` (*Pagamento na retirada*) e `'pix'` (*PIX online — futuro, desabilitado por padrão*);
  - `orders.payment_provider TEXT`, `orders.payment_external_id TEXT`, `orders.payment_refund_status TEXT` (`NULL | 'pending' | 'refunded' | 'failed'`), `orders.paid_at INTEGER`, `orders.refunded_at INTEGER`, `orders.rejection_reason TEXT`.
  - *(A coluna `orders.payment_status` já existe no schema com `'pending' | 'paid' | 'failed' | 'refunded'`; conferir em `cloudflare/backup.mjs` e evoluir `BACKUP_VERSION` com retrocompatibilidade para backups antigos.)*
- **Comportamento hoje (sem PIX online ativo na loja):**
  - Se o cliente escolher **Entrega** → `paymentMethod = 'on_delivery'` (*Pagamento na entrega*).
  - Se o cliente escolher **Retirada** → `paymentMethod = 'on_pickup'` (*Pagamento na retirada*).
  - Se no futuro o PIX online estiver ativo para a loja (E7), o cliente poderá escolher `'pix'` e passará pela etapa de pagamento PIX **antes** de ir para *"Esperando aprovação da loja"*.
  - *Pergunta opcional para o planejador confirmar se o usuário quiser:* se, em entrega/retirada, basta exibir *"Pagamento na entrega / na retirada"* ou se quer perguntar a sub-forma (dinheiro/cartão/Pix na entrega). **Não implementar sub-formas sem confirmar.**

### 1. Fluxo do Cliente (`public/pages/cardapio.html`, `public/script/cardapio.js`, `public/pages/pedido.html`, `public/script/pedido.js`)
- O campo **WhatsApp do cliente** continua obrigatório na sacola (para a loja enviar a confirmação/explicação depois).
- **Não obrigar mais o cliente a enviar o pedido pelo WhatsApp** (e não bloquear a finalização do pedido no `cardapio.js` se a loja não tiver WhatsApp configurado — ajustar a condição `!unidadeAtiva().whatsapp` em `submitOrder` e o texto do botão de enviar na sacola).
- **Ao finalizar o pedido:**
  1. `POST /api/orders` registra o pedido (mantendo todas as validações atuais: estoque, cupom, promoções, agenda, dias fechados, frete fixo).
  2. Limpa a sacola e chama `rememberOrder(order)` no `localStorage`.
  3. **Se `paymentMethod === 'pix'` (E7):** redireciona/exibe a etapa de pagamento PIX; após confirmação do pagamento, segue para o passo 4. **Caso contrário (`on_delivery` / `on_pickup`):** vai direto para o passo 4.
  4. **Redireciona automaticamente para `/p/<publicCode>`** (`public/pages/pedido.html` + `public/script/pedido.js`):
     - Reaproveitar e aprimorar `/p/<código>` para dar destaque claro ao estado inicial **"⏳ Esperando aprovação da loja"**, explicando que o pedido já foi recebido e que a página **atualiza sozinha** (mantendo a privacidade de `publicOrderView`: nunca expor endereço, telefone, observações nem nome completo).
     - Exibir a **forma de pagamento** (ex.: *Pagamento na entrega*, *Pagamento na retirada* ou *PIX pago / reembolsado*) e, se negado, o **motivo da recusa** (se a loja informou) e o status do reembolso do PIX (quando houver).
     - Manter o botão secundário opcional *"Falar com a loja"* e a linha do tempo completa (*Esperando aprovação → Aprovado → Em preparo → Saiu para entrega / Pronto para retirar → Entregue / Retirado*).

### 2. Fluxo da Loja no Painel (`public/script/admin/orders.js`, `cloudflare/orders.mjs`)
- **Atualização automática de pedidos novos:** como o cliente não dispara mais mensagem no WhatsApp da loja ao fazer o pedido, adicionar **polling leve** na aba Pedidos (e no `#standby`, ex.: a cada 20–30 s quando a aba estiver visível) com aviso visual/sonoro discreto quando surgir um novo pedido pendente. *(Manter o botão manual "Atualizar pedidos" e o link `/a/<código>` funcionando.)*
- **Quando APROVAR:**
  - Mantém estoque, cupom, mais vendidos, frete e Google Agenda.
  - Exibe em destaque o **botão de enviar confirmação pelo WhatsApp** (`api.whatsapp.com/send?phone=<customerPhone>&text=...`) com mensagem completa contendo: confirmação, número do pedido, itens, valores (subtotal, desconto, frete, total), entrega/retirada, agendamento (se houver), forma/status de pagamento e **o link `/p/<código>` para abrir a página de status do pedido** (além do PDF `/r/` quando aplicável).
- **Quando NEGAR (rejeitar):**
  - Permitir informar um **motivo opcional da recusa** (`rejectionReason`, salvo em `orders.rejection_reason`).
  - **Se o pedido tiver PIX pago (`payment_method === 'pix' && payment_status === 'paid'`):** chamar o gancho de reembolso `refundOrderPayment(env, order)` (implementado em E7; em E5 já deixa o contrato/interface pronto e o status `payment_refund_status` suportado).
  - **Mesmo negado (com ou sem PIX), exibir o botão de enviar WhatsApp para explicar**, abrindo `api.whatsapp.com/send?phone=<customerPhone>&text=...` com mensagem educada contendo o motivo (se informado) e o aviso de reembolso do PIX (quando houver).

### Critérios de Aceite e Testes
- Finalizar pedido no cardápio (`on_delivery` / `on_pickup`) **não** abre `api.whatsapp.com/send` e redireciona para `/p/<publicCode>` no estado *"Esperando aprovação da loja"*.
- `/p/<publicCode>` atualiza sozinha para aprovado/negado e nunca vaza endereço/telefone/observações.
- Aprovar no painel exibe botão de WhatsApp com todos os dados relevantes + link `/p/<publicCode>`.
- Negar no painel salva `rejection_reason` opcional e exibe botão de WhatsApp para explicar; se houver PIX pago (simulado), aciona o fluxo de reembolso e registra status.
- Backups antigos (versão ≤ 13) continuam sendo importados com sucesso (retrocompatibilidade).

---

## E6 — Gráficos e Indicadores na Aba Vendas do Super Admin

### Objetivo
Dar ao **Super Admin** (exclusivo — bloqueado para Caixa) uma visão visual clara das vendas direto na aba **📈 Vendas** (`public/pages/admin.html`, `public/script/admin/sales.js`, `cloudflare/sales.mjs`), sem precisar abrir o Google Planilhas toda vez.

### KPIs e Gráficos Escolhidos (Responsivos, com Tooltip e Paleta La Bolaria)
**Faixa de KPIs no topo (acima dos gráficos):**
1. **Receita em produtos** (R$)
2. **Unidades vendidas** (qtd)
3. **Média por dia** (ou por mês, quando o período > 62 dias) — *ou ticket médio real / nº de pedidos aprovados, se for criada tabela leve de resumo diário*
4. **Produto campeão** (nome + qtd/valor) e/ou **Produtos parados** (qtd)

**6 gráficos recomendados para a aba Vendas (todos respeitando os filtros de período e loja):**
1. **Evolução de vendas no período** *(Barras + Linha combinadas: Receita R$ e Unidades por dia ou mês)* — já vem em `report.timeline`.
2. **Top 10 produtos mais vendidos** *(Barras horizontais, com alternador `Unidades ↔ Receita R$`)* — facilita ler nomes longos de bolos/doces; já vem em `report.ranking`.
3. **Receita por categoria** *(Rosca / Donut com legenda e `%`)* — já vem em `report.byCategory`.
4. **Comparativo entre lojas** *(Colunas verticais: Receita R$ e Unidades por loja)* — exibido quando o filtro for *"Todas as lojas"*; já vem em `report.byUnit`.
5. **Vendas por dia da semana (Seg a Dom)** *(Colunas verticais)* — essencial para planejar produção, estoque e promoções nos dias fracos; **calculado direto de `product_sales.sale_date` em `cloudflare/sales.mjs` (sem migration)**.
6. **Tamanhos mais vendidos** *(Barras horizontais ou Rosca)* — ajuda a planejar formas e embalagens; **calculado direto de `report.ranking[].sizes` (sem migration)**.

### Implementação e Segurança
- **Sem CDN:** usar biblioteca leve em `public/script/vendor/` (ex.: `chart.umd.min.js` com licença no topo) **ou** SVG/Canvas próprio leve — respeitando a CSP rígida e incrementando `?v=N`.
- **Acessibilidade e empty-state:** quando não houver vendas no período, mostrar mensagem amigável em vez de gráfico quebrado; manter a tabela de ranking, o download `.xlsx` (E3) e a sincronização com o Google Planilhas funcionando.
- **Bônus opcional (a confirmar com o usuário):** se quiser também gráficos de **Entrega vs. Retirada** e **Forma de pagamento (Entrega / Retirada / PIX)** + **Ticket médio real** na aba Vendas (sobrevivendo ao fechamento de caixa, que apaga `orders`), criar uma tabela leve `daily_order_stats (stat_date, unit_id, orders_count, delivery_count, pickup_count, pay_on_delivery_cents, pay_on_pickup_cents, pay_pix_cents, total_cents)` atualizada no mesmo `batch` de aprovar/cancelar pedido.

### Critérios de Aceite e Testes
- `GET /api/admin/reports/sales` retorna `byWeekday` (e `bySize`), respeitando filtros de data e loja; retorna `403` para sessão de Caixa.
- `sales.js` renderiza os 6 gráficos (ocultando "Comparativo entre lojas" quando filtrada 1 loja), alterna `Unidades ↔ Receita` no Top 10 e lida com período vazio sem erro no console.

---

## E7 — [SONHO] Pagamento PIX Online + Reembolso Automático no Pedido Negado

### Status
Classificado como **Sonho** (não bloqueia E1–E6). O contrato de dados (`payment_method`, `payment_status`, `payment_refund_status`, `payment_provider`, `payment_external_id`) e os pontos de encaixe no checkout e na rejeição já ficam preparados em **E5**.

### Escopo Futuro (quando o usuário aprovar)
- **Antes da tela *"Esperando aprovação da loja"*:** quando `payment_method === 'pix'`, gerar a cobrança PIX (QR Code + Copia e Cola) no provedor escolhido e aguardar a confirmação de pagamento (`paid`) antes de encaminhar o pedido para aprovação da loja.
- **Reembolso ao negar o pedido:** ao rejeitar um pedido com PIX pago (`payment_status === 'paid'`), disparar a devolução automática do PIX via API do provedor (atualizando `payment_refund_status` para `'pending'` → `'refunded'` / `'failed'` e `payment_status` para `'refunded'`), mantendo o botão de WhatsApp para explicar ao cliente e exibindo o status do reembolso na página `/p/<código>`.
- **Expiração:** se o cliente não pagar o PIX dentro do prazo (ex.: 15 min), cancelar/expirar o pedido automaticamente sem travar estoque/cupom.
- **Decisões pendentes com o usuário antes de codificar E7** (ver também item 1 de [TAREFAS.md](./TAREFAS.md)):
  - Provedor/API (Itaú PJ com mTLS vs. gateway com API REST simples e estorno automático, compatível com Cloudflare Workers plano grátis);
  - Uma chave/conta PIX por loja ou uma conta central;
  - Se a taxa do PIX (se houver na conta PJ) justifica a ativação.

---

## Checklist Final para o Agente Planejador / Executor
- [ ] Dividir cada épico em tasks pequenas, executando **uma fase por vez** (E1 → E2 → E3 → E4 → E5 → E6; manter E7 em *Sonho*).
- [ ] Incrementar `?v=N` em todo HTML cujo CSS ou JS for alterado; rodar `npm run css:build` se usar classe nova do Tailwind; rodar `npm run icons:build` se usar ícone novo.
- [ ] Rodar `npm test` (verde em todas as fases) e `git diff --check`.
- [ ] Antes de cada migration remota: fazer backup do D1 (`npx wrangler d1 export la-bolaria-cardapio --remote --output ~/backups-la-bolaria/<nome>.sql`).
- [ ] Commit + `git push origin main` antes de `npm run deploy:worker`, seguindo a ordem de migration do `AGENTS.md`.
- [ ] Conferir em produção (`https://la.bolaria.workers.dev`) e atualizar `AGENTS.md`, `SEGURANCA.md`, `TAREFAS.md` e `Ajuda` ao concluir cada fase.
