# Segurança e bugs · levantamento de 17/12/2026

Revisão do código inteiro (Worker, páginas públicas e painel), feita a pedido do usuário. Cada achado tem gravidade, onde está, o que pode acontecer e a correção. A coluna "Situação" diz se já foi corrigido. Regras de trabalho e arquitetura: [AGENTS.md](../AGENTS.md). Uma segunda rodada, no mesmo dia, acrescentou S9 a S11 e a decisão sobre o endereço `workers.dev`.

**Gravidade**
- **Alta:** dá para alguém de fora prejudicar a loja ou os clientes, ou um erro comum vira falha de segurança.
- **Média:** exige uma condição extra (aparelho roubado, outra falha), mas o estrago seria grande.
- **Baixa:** endurecimento ou bug sem risco direto.

## O que foi revisado e está bem

- **Login e sessão:** o token do Google é conferido por completo (assinatura RS256 com as chaves do Google, `aud`, `iss`, validade, e-mail verificado); só a conta vinculada entra; limite de 10 tentativas erradas por IP em 15 min; sessão assinada com HMAC-SHA256 e conferida em tempo constante (`crypto.subtle.verify`).
- **Rotas do painel:** todas passam por `handleAdmin`, que confere a conta Google vinculada, o perfil e a sua versão. Um token intermediário de login nunca tem acesso ao painel. Rotas de Caixa seguem lista fechada e o identificador da loja vem da sessão, não da requisição.
- **SQL:** toda consulta usa parâmetros (`?`). As interpolações em SQL são só constantes do código e listas de `?`. Não há SQL injection.
- **Pedidos públicos:** o preço, o desconto, o cupom, a loja, o dia e a vaga são recalculados no Worker; o navegador não decide valores. Limites de requisições separados para pedidos, cupons e acompanhamento.
- **Links do cliente:** código público de 10 caracteres aleatórios (cerca de 59 bits); PDF com assinatura HMAC de 96 bits, conferida em tempo constante, com prazo; a API pública nunca devolve endereço, telefone, observações nem nome completo.
- **PDF:** o texto vai em hexadecimal, então o que o cliente digita não consegue alterar o arquivo.
- **Google:** OAuth com `state` assinado e preso à conta vinculada; refresh token criptografado (AES-GCM) e nunca enviado ao navegador nem ao backup.
- **Backup:** cada tabela é validada antes de importar; fotos conferidas pela assinatura do arquivo.
- **Painel:** o HTML montado com dados usa `escapeAdminHtml`, que escapa também as aspas. Os avisos usam `textContent`.
- **Planilhas (.xlsx):** textos vão como texto (`inlineStr`), nunca como fórmula. As únicas fórmulas são as fixas das linhas TOTAL (`SUBTOTAL`/`SUM` de um intervalo), conferidas por `xlsxFormula` em `public/script/xlsx.mjs` (há teste).

## Achados

| # | Gravidade | Achado | Situação |
|---|---|---|---|
| S1 | Alta | `escapeHtml` do cardápio e do Linktree não escapa aspas | Corrigido |
| S2 | Alta | Nenhum cabeçalho de segurança: painel pode ser embutido em outro site (clickjacking) e não há CSP | Corrigido |
| S3 | Alta | Scripts de terceiros sem versão fixa (Tailwind) ou de CDN (Lucide) rodam no painel, junto da sessão | Corrigido |
| S4 | Média | "Sair" não encerra a sessão no servidor: o token continua valendo até 12 h | Corrigido |
| S5 | Baixa | A sessão sem `exp` numérico seria aceita para sempre (só se o segredo vazasse) | Corrigido |
| S6 | Baixa | `state` do OAuth comparado sem tempo constante | Corrigido |
| S7 | Baixa | Upload de foto confia no tipo informado pelo navegador | Corrigido |
| S8 | Baixa | O cache das fotos repete o cabeçalho CORS do primeiro visitante | Corrigido |
| B1 | Bug | Endereço de foto malformado (`/media/%E0%A4%A`) devolve erro 500 | Corrigido |
| B2 | Bug | Frete do pedido lançado pelo painel e da aprovação sem teto (o frete fixo da loja para em R$ 500,00) | Corrigido |
| S9 | Baixa | `ALLOWED_ORIGINS` da produção listava endereços `localhost` | Corrigido |
| S10 | Baixa | Sem `CF-Connecting-IP`, todos os visitantes dividiriam um só contador de tentativas (`'unknown'`) | Corrigido |
| S11 | Baixa | Não havia procedimento para trocar o `SESSION_SECRET` (o "botão de pânico") | Documentado |

### S1. Aspas sem escape no cardápio e no Linktree (alta)
- **Onde:** `escapeHtml` em `public/script/cardapio.js` e `public/script/links.js`. Ele usa `textContent`/`innerHTML`, que escapa `&`, `<` e `>`, mas **não** `"` nem `'`. O resultado é usado dentro de atributos: `alt="…"`, `aria-label="…"`, `data-add="…"`.
- **O que acontece:** um produto chamado `Bolo "Especial"` já quebra o HTML do cartão. Um nome preparado (`x" onerror="…`) executaria script no cardápio público de todos os clientes. O nome vem do painel, da planilha ou de um **backup importado**, então basta importar um backup adulterado.
- **Correção:** `escapeHtml` passa a escapar `"` e `'`, igual ao `escapeAdminHtml` do painel. Teste com nome cheio de aspas.

### S2. Sem cabeçalhos de segurança (alta)
- **Onde:** nenhuma resposta (páginas estáticas nem Worker) tinha `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options` ou `Referrer-Policy`.
- **O que acontece:** outro site pode abrir o painel num `<iframe>` invisível e induzir a loja a clicar em "Aprovar", "Apagar loja" etc. (clickjacking). Sem CSP, qualquer XSS (como o S1) roda livre e pode levar a sessão do painel, que fica no `localStorage`.
- **Correção:**
  - `public/_headers` (páginas estáticas) e `withSecurityHeaders` no Worker (páginas e respostas que passam por ele) com:
    - `Content-Security-Policy` rígida: scripts só do próprio site, do login do Google e os embutidos autorizados por hash (`'sha256-…'`); sem `'unsafe-inline'` nem `'unsafe-eval'` em scripts; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` e `frame-ancestors 'none'`;
    - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e `Permissions-Policy` sem câmera, microfone, localização e pagamento.
  - A CSP vai só nas respostas HTML do Worker (PDF e JSON não precisam dela).
  - Um teste recalcula o hash de cada `<script>` embutido e confere que está na CSP: quem mudar um script embutido e esquecer da CSP vê o teste falhar.

### S3. Scripts de terceiros (alta)
- **Onde:** `https://cdn.tailwindcss.com` (sem versão: o conteúdo pode mudar a qualquer hora) no painel, cardápio, Linktree e página inicial; Lucide pelo `unpkg.com` no cardápio e no Linktree.
- **O que acontece:** se um desses serviços for invadido ou trocar o arquivo, o código novo roda dentro do painel, com acesso à sessão. O Tailwind fixado (3.4.17) não manda o cabeçalho CORS, então não dá para usar SRI (`integrity`).
- **Correção:** os dois passam a ser servidos pelo próprio site, em versão fixa, em `public/script/vendor/` (`tailwind-3.4.17.js`, licença MIT; `lucide-0.468.0.min.js`, licença ISC), como já era o `fflate.js`. Só o login do Google (`accounts.google.com/gsi/client`) continua de fora: o Google não oferece versão fixa dele. Em 17/12/2026 o Tailwind deixou de rodar no navegador: o CSS é compilado no build (`public/css/tailwind.css`), e os 4 scripts embutidos de configuração (e os hashes deles na CSP) saíram. O Lucide virou um pacote só com os ícones usados (`public/script/icons.js`).

### S4. "Sair" não encerra a sessão no servidor (média)
- **Onde:** `cloudflare/auth.mjs` (sessão sem identificador) e o botão "Sair" do painel (só apagava o `localStorage`).
- **O que acontece:** um token copiado (aparelho emprestado, XSS, extensão maliciosa) continua valendo até 12 h, mesmo depois de "Sair".
- **Correção:** migration 0027 (`revoked_sessions`). Cada sessão ganha um identificador aleatório (`jti`); "Sair" chama `POST /api/admin/logout`, que guarda o identificador até a sessão vencer, e `handleAdmin` recusa sessões revogadas. Sessões antigas, sem identificador, deixam de valer (é preciso entrar de novo uma vez).

### S5. Sessão sem validade numérica (baixa)
- **Onde:** `readSession`. `session.exp <= agora` é falso quando `exp` não existe.
- **O que acontece:** nada hoje (o servidor sempre grava `exp`), mas um token forjado com o segredo vazado não venceria nunca.
- **Correção:** exige `exp` inteiro e o `jti`.

### S6. `state` do OAuth sem comparação em tempo constante (baixa)
- **Onde:** `readConnectState` em `cloudflare/google.mjs` (`signed !== …`).
- **Correção:** confere com `crypto.subtle.verify`, como a sessão.

### S7. Upload de foto confia no tipo informado (baixa)
- **Onde:** `POST /api/admin/upload` em `cloudflare/catalog.mjs` aceitava qualquer arquivo com `type = image/webp`.
- **O que acontece:** só o painel envia; com `nosniff`, o navegador não executaria o arquivo, mas o R2 poderia guardar algo que não é foto.
- **Correção:** confere a assinatura WebP (`RIFF….WEBP`) nos primeiros bytes, como a importação do backup já fazia.

### S8. CORS do cache das fotos (baixa)
- **Onde:** `imageResponse` guardava no cache a resposta já com o `Access-Control-Allow-Origin` do primeiro visitante.
- **Correção:** o cache guarda a foto sem CORS e o cabeçalho é posto a cada resposta, para a origem de quem pediu.

### B1. `/media/` malformado dá erro 500
- **Onde:** `decodeURIComponent` no `worker.mjs` lança erro com `%` inválido.
- **Correção:** endereço que não decodifica vira 404.

### B2. Frete sem teto no pedido lançado e na aprovação
- **Onde:** `prepareOrder` (`panel: true`) e a aprovação de entrega (`deliveryFeeCents`) só exigiam inteiro ≥ 0. Um zero a mais digitado no painel virava um frete de milhares de reais no pedido e na mensagem ao cliente.
- **Correção:** os dois usam o mesmo limite do frete fixo da loja (`MAX_DELIVERY_FEE_CENTS`, R$ 500,00) e respondem 400 acima dele.

### S9. `localhost` no `ALLOWED_ORIGINS` da produção
- **Onde:** `[vars]` do `wrangler.toml` (`http://localhost:8000`, `:8787` e os mesmos com `127.0.0.1`), lido por `allowedOrigin` em `cloudflare/http.mjs`.
- **O que acontece:** quase nada, porque a sessão vai no cabeçalho `Authorization`, não em cookie, e uma página local não lê o `localStorage` do site. Mas qualquer programa rodando no computador de quem abre o site podia chamar a API pública (pedidos, cupons) pelo navegador como se fosse o próprio site. Superfície desnecessária.
- **Correção:** a produção lista só `https://la.bolaria.workers.dev`. `allowedOrigin(origin, env, url)` aceita `http://localhost:<porta>` e `http://127.0.0.1:<porta>` **só quando o próprio Worker roda em localhost** (`wrangler dev`), a mesma regra que já liberava o segredo de desenvolvimento em `sessionSecret`. Teste "S9" (inclusive que o `wrangler.toml` não volte a listar endereço local).

### S10. Contador de tentativas sem IP
- **Onde:** o login (`authenticateGoogle`, em `auth.mjs`) e `checkOrderRateLimit` (pedidos, cupons e acompanhamento, em `orders.mjs`) usavam `CF-Connecting-IP || 'unknown'`.
- **O que acontece:** na Cloudflare o cabeçalho sempre vem, então hoje nada. Se faltasse, todos cairiam no contador `'unknown'`: 10 logins errados de qualquer pessoa travariam o login de todos, e os pedidos idem.
- **Correção:** `clientIp(request, url)` em `auth.mjs`. Sem o cabeçalho, a rota responde 400 "Não foi possível identificar a sua conexão. Tente de novo." e não grava nada; no `wrangler dev` (localhost), usa `'local'`. Teste "S10". Os testes do Worker simulam um visitante fixo (`TEST_CLIENT_IP`, no topo de `tests/cloudflare-worker.test.mjs`).

### S11. Trocar o `SESSION_SECRET` (botão de pânico)
Ver "Trocar o `SESSION_SECRET`" abaixo.

## Avaliados e mantidos (sem mudança)

- **Endereço `la.bolaria.workers.dev`, sem domínio próprio** (decisão do usuário, 17/12/2026): é tão seguro quanto um domínio próprio. HTTPS obrigatório com certificado da Cloudflare, mesma proteção contra DDoS, e o HSTS já vai em toda resposta. Um domínio próprio traria só confiança da marca, `includeSubDomains`/`preload` no HSTS (que não se aplicam ao `workers.dev`) e um endereço que não muda se a conta ou o nome do Worker mudarem (em 15/12/2026 o endereço mudou e os links impressos precisariam ser trocados). É questão de continuidade, não de segurança.
- **`Cross-Origin-Opener-Policy`:** não foi posto. O login do Google abre uma janela que conversa com o site, e um COOP errado o quebraria; o ganho é pequeno sem cookie de sessão.
- **Abrir o link `/a/<código>` aprova o pedido:** decisão de produto (AGENTS, "Pedidos"). O código tem 59 bits e o painel exige login.
- **Pedido sem mensagem do cliente (I23, 18/12/2026):** o cardápio deixou de abrir o WhatsApp; qualquer pessoa pode gravar um pedido pendente só com o formulário. Continua o limite por IP do `POST /api/orders`, o WhatsApp do cliente obrigatório, e nada é aprovado sem decisão humana. O painel consulta pendentes a cada 20 s com a própria sessão (rota já liberada ao Caixa, só da loja dele). O motivo da recusa é texto da loja (até 200 chars, sem controles) e aparece ao cliente só como `textContent` em `/p/`.
- **"Aceitar e avisar cliente" (18/12/2026):** a aba aberta no clique recebe `opener = null` antes de ir para `https://api.whatsapp.com/send` (o WhatsApp não consegue mexer no painel); o número vem do pedido e passa por `encodeURIComponent`. Continua sendo decisão humana: o painel pede confirmação e a mensagem só é enviada quando a loja toca "Enviar" no WhatsApp.
- **Fechamento automático (I21, 18/12/2026):** roda só no Cron (sem rota pública que o dispare); apaga pedidos **somente depois** de o Drive confirmar a planilha, e só os ids que foram nela. O resultado (`GET /api/admin/orders/closing-status`) não tem dado de cliente, e o Caixa só vê a própria loja.
- **Sessão no `localStorage`:** continua. Com a CSP (S2) e os scripts no próprio site (S3), um XSS fica muito mais difícil, e "Sair" agora encerra de verdade (S4).
- **Login do Google por script externo:** necessário; liberado na CSP só para `accounts.google.com/gsi/`.

## Registro da publicação (17/12/2026)

- **Commit:** `16c8973` ("Segurança: auditoria e correções…"), no `origin/main`.
- **Backup do D1 antes da migration:** `~/backups-la-bolaria/antes-0027-20261217.sql` (fora do repositório).
- **Migration 0027** (`revoked_sessions`) aplicada na produção; Worker publicado (versão `2056b591-…`).
- **Conferido no navegador** (Chromium, com a CSP ligada), local e na produção: página inicial, Linktree, cardápio, painel (sem login e, no local, as cinco abas logado), Ajuda, privacidade, "Loja não encontrada" e desenvolvedor, sem nenhum bloqueio da CSP nem erro de script; Tailwind e ícones carregando do próprio site; "Lançar pedido" só aparece com a sessão do painel.
- **Conferido por `curl` na produção:** CSP, `X-Frame-Options`, HSTS e `nosniff` nas páginas (do Worker e estáticas); `/media/%E0%A4%A` dá 404; `POST /api/admin/logout` sem sessão dá 401.
- **Efeito colateral:** as sessões abertas antes da publicação deixaram de valer (não têm `jti`); é preciso entrar de novo no painel uma vez.
- **Comportamento antigo, mantido:** pedidos `HEAD` (`curl -I`) nas rotas do Worker (`/<slug>`, `/api/…`) dão 404; o `GET` funciona. Não é falha de segurança.

**Segunda rodada (S9 a S11), 17/12/2026:** commit `9bb7e17`, sem migration; Worker publicado (`45ebc246-…`). Conferido por `curl` na produção (`OPTIONS` de `localhost` dá 403, origem do site dá 204, `/api/menu` e `/` dão 200, `CF-Connecting-IP` chega normal). Login e conexão Google confirmados com a CSP.

**Terceira rodada (auditoria geral de 19/12/2026, corrigida em 21/12/2026 — I30/I31):** escape/validação de `icon` e `href` (`safeLinkUrl`) em `links.js`, `safeHexColor` em `cardapio.js`, verificação de referência antes de apagar fotos no R2 (`catalog.mjs`/`product-expiry.mjs`), validação HMAC antes de furar cache de `/api/menu`, rate limit atômico em `orders.mjs`/`auth.mjs`, prefixos `https://` em `google.js`/`sales.js` e `unitResets` escopado por loja em `sales.mjs`. Resta apenas a otimização **I32** em [TAREFAS.md](./TAREFAS.md).

## Trocar o `SESSION_SECRET`

O `SESSION_SECRET` assina as sessões do painel, os links do PDF (`/r/…`) e o `state` do OAuth. Ele também protege o refresh token do Google, o Authenticator, os hashes de credenciais e os IPs dos contadores de tentativas. Trocá-lo **derruba todas as sessões de uma vez**.

**Quando trocar**
- aparelho com o painel aberto foi perdido, roubado ou emprestado, e não dá para clicar em "Sair" nele. Para um aparelho do Caixa, basta trocar a senha ou desativar o acesso daquela loja;
- suspeita de que o valor vazou (apareceu num print, num arquivo, num commit);
- saída de alguém que tinha acesso à conta da Cloudflare.

**Como trocar** (na pasta do projeto, com o `npx wrangler login` da conta da La Bolaria):

```bash
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
```

Vale na hora, sem deploy. O valor não aparece na tela e não deve ser gravado em arquivo nenhum.

**O que acontece depois**
- todos saem do painel: entre de novo com a conta Google;
- redefina o Authenticator pelo procedimento de recuperação a seguir e defina novas senhas dos Caixas; os códigos e hashes antigos dependem do segredo anterior;
- o Google Drive e a Agenda pedem "Conectar de novo" em "Lojas e backup" (o token guardado não abre mais com a chave nova). Até reconectar, o backup das 3h e os eventos da Agenda não acontecem;
- os links de PDF (`/r/…`) já enviados aos clientes param de abrir. O link do acompanhamento (`/p/<código>`) continua, e o painel gera um link novo do PDF se o cliente pedir;
- os contadores de tentativas recomeçam do zero (inofensivo).

Se a desconfiança é sobre a **conta Google** (não só um aparelho), troque também a senha dela e confira em myaccount.google.com → Segurança os aparelhos conectados. Trocar o `SESSION_SECRET` não impede um novo login de quem tem a senha do Google.

## Authenticator e senhas de Caixa (I19)

- Primeiro acesso: a conta Google autorizada cadastra o Authenticator uma vez. O segredo é cifrado com AES-GCM/HKDF separado do Google Drive. A etapa TOTP usada fica registrada em atualização condicional para impedir reutilização; os oito códigos de reserva são individuais e de uso único.
- Senhas de Caixa e códigos de reserva usam PBKDF2-SHA256 com sal e um segredo adicional do Worker. A verificação de tentativas usa o IP e o perfil, com até cinco tentativas por janela de 15 min. Backup e restauração não levam credenciais para arquivos.
- **Trocar Authenticator normalmente:** use a opção do Super Admin e confirme o código atual. A configuração anterior continua válida se a nova não for confirmada.
- **Emergência, sem Authenticator nem códigos de reserva** (ou após trocar o `SESSION_SECRET`): na conta Cloudflare da La Bolaria, derrube a configuração antiga com o comando abaixo. As sessões do Super Admin deixam de valer e o próximo login da **conta Google autorizada** pede novo QR Code. Guarde os novos códigos de reserva. Não compartilhe o resultado de consultas que leiam a tabela de credenciais.

```bash
npx wrangler d1 execute la-bolaria-cardapio --remote --command 'DELETE FROM admin_totp WHERE id = 1'
```

## Como manter

- **Nunca** use `innerHTML` com dado sem `escapeHtml` (público) ou `escapeAdminHtml` (painel); para texto puro, prefira `textContent`.
- **Script embutido novo ou alterado:** o teste "security headers" mostra o hash que falta; atualize a CSP em `cloudflare/security-headers.mjs` (a fonte) e rode `npm test`, que confere que o `public/_headers` está igual.
- **Biblioteca nova:** baixe a versão fixa para `public/script/vendor/`, com a licença no topo; não carregue de CDN.
- **Origem externa nova** (fonte, API, imagem): libere só ela na CSP, no menor escopo possível.
- **`ALLOWED_ORIGINS`:** só endereços públicos (o `wrangler dev` já é aceito sozinho, S9). Domínio novo entra aqui.
- **Limite de tentativas novo:** pegue o IP com `clientIp(request, url)` e recuse quando vier `null` (S10); nunca use um valor fixo como `'unknown'`.
