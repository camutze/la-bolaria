# Implantação em outro domínio ou outra conta da Cloudflare

Passo a passo para publicar este projeto do zero numa conta da Cloudflare e num domínio. Para preparar um computador novo do zero, com cada ferramenta explicada, comece pelo [howInstall.md](./howInstall.md).

**Situação em 15/12/2026:** o site já foi publicado com este guia na conta Cloudflare da La Bolaria (`la.bolaria.workers.dev`); o `wrangler.toml` tem o `account_id` e o `database_id` dela. O que ainda falta está no [TAREFAS.md](./TAREFAS.md). Use este guia só para montar tudo de novo noutra conta ou levar o site para um domínio próprio (passo 5).

Os dados da conta antiga (pessoal, apagada em 14/12/2026) estão fora do repositório, em `~/backups-la-bolaria/migracao-saida-camutze-20261214/`, no computador de quem programa:
- `la-bolaria-backup-painel-2026-12-14.zip`: o ZIP do painel, com 1 loja, 11 categorias, 116 produtos, 165 tamanhos, 3 pedidos, 1 cupom, 2 descontos e 100 fotos. Importe no passo 8;
- `d1-completo.sql`: o banco inteiro em SQL, para o caso de algo faltar no ZIP;
- `r2/`: as 204 fotos que estavam no R2, inclusive as que nenhum produto usava.

O ZIP e o SQL têm dados pessoais de clientes: não os coloque no Git.

O projeto não tem nada preso ao domínio no código: o domínio aparece só no `wrangler.toml` e na documentação. O que muda é a configuração.

## O que você vai precisar

- Uma conta da Cloudflare com o domínio **ativo** nela, isto é, com os nameservers do domínio apontando para a Cloudflare. Pode ser um subdomínio, como `pedidos.minhaloja.com.br`.
- Uma conta Google para o painel. Só essa conta vai conseguir entrar.
- Acesso ao Google Cloud Console com a mesma conta ou outra, para criar o ID de login.
- No computador: Node.js 22 ou mais novo, `git` e `openssl`.

Tudo aqui usa os planos gratuitos. Não é preciso API paga do Google Maps.

**Cobrança:** a Cloudflare pode pedir para "ativar o R2" no painel e, nesse passo, um meio de pagamento, mesmo no plano gratuito. Essa decisão é do dono da conta. Um agente não deve configurar faturamento.

## 1. Copiar o projeto

Clone o repositório. Se for criar uma segunda implantação, para outro negócio, use uma cópia própria (um fork ou um clone com outro `origin`), para que os dois `wrangler.toml` não briguem.

```bash
git clone <repositório> nova-loja
cd nova-loja
npm install
npm test        # deve passar tudo antes de começar
```

## 2. Entrar na conta nova da Cloudflare

```bash
npx wrangler logout     # se estava logado na conta antiga
npx wrangler login      # abre o navegador; entre na conta NOVA
npx wrangler whoami     # confira o e-mail e o Account ID
```

Troque o `account_id` do `wrangler.toml` pelo da conta nova. O Account ID não é segredo, e deixá-lo fixo impede publicar na conta errada.

```toml
account_id = "<Account ID mostrado no whoami>"
```

## 3. Criar o banco (D1) e o armazenamento de fotos (R2)

Os nomes valem só dentro de cada conta, então dá para manter os mesmos:

```bash
npx wrangler d1 create la-bolaria-cardapio
npx wrangler r2 bucket create la-bolaria-cardapio
```

O primeiro comando mostra um `database_id`. Troque o valor antigo no `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "la-bolaria-cardapio"
database_id = "<id novo>"
migrations_dir = "cloudflare/migrations"

[[r2_buckets]]
binding = "IMAGES"
bucket_name = "la-bolaria-cardapio"
```

Se mudar os nomes, mude também:
- o script `db:migrate:remote` do [package.json](../package.json);
- o comando de backup no [AGENTS.md](../AGENTS.md).

**Não mude** os campos `binding` (`DB` e `IMAGES`), porque o código usa esses nomes.

Crie as tabelas no banco novo, com todas as migrations de `cloudflare/migrations/`:

```bash
npm run db:migrate:remote
```

O banco começa vazio, sem lojas, produtos nem pedidos.

## 4. Criar o login Google do painel

O painel entra só pelo Google Identity Services, que precisa apenas de um **ID do cliente**: não há chave secreta nem URL de retorno.

1. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto ou use um existente.
2. Abra **APIs e serviços → Tela de consentimento OAuth** e preencha o básico: nome do app e e-mail de suporte.
3. Abra **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth** e escolha **Aplicativo da Web**.
4. Em **Origens JavaScript autorizadas**, coloque:
   - `https://<novo domínio>`;
   - `http://localhost:8787`, para testar no computador.
5. Copie o **ID do cliente**, que termina em `.apps.googleusercontent.com`.

Também dá para reaproveitar o ID do cliente atual: basta acrescentar a nova origem nele.

## 5. Ajustar o `wrangler.toml`

No bloco `[vars]`:

```toml
[vars]
ALLOWED_ORIGINS = "https://<novo domínio>"
GOOGLE_CLIENT_ID = "<ID do cliente do passo 4>"
ADMIN_GOOGLE_EMAIL = "<e-mail Google de quem administra>"
```

- `ALLOWED_ORIGINS`: sem o novo domínio aqui, o cardápio recebe "Origem não autorizada" ao enviar pedidos. Não liste `localhost`: o `npx wrangler dev` já é aceito sozinho ([SEGURANCA.md](./SEGURANCA.md), S9).
- `ADMIN_GOOGLE_EMAIL`: só essa conta consegue o primeiro acesso ao painel.

Para o domínio ficar registrado no próprio código, acrescente ao `wrangler.toml`, antes do `[assets]`:

```toml
routes = [
  { pattern = "<novo domínio>", custom_domain = true }
]
```

Configure as variáveis **sempre no `wrangler.toml`**, nunca só no painel da Cloudflare: cada `wrangler deploy` substitui as variáveis pelos valores do arquivo.

## 6. Publicar e criar o segredo da sessão

O deploy recusa publicar com alterações sem commit, então faça o commit e o push antes:

```bash
git add wrangler.toml package.json
git commit -m "Configuração da nova implantação"
git push
npm run deploy:worker
```

Depois do primeiro deploy, crie o segredo que assina as sessões e os links do PDF:

```bash
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
```

Ele precisa ter pelo menos 32 caracteres. Não grave esse valor em arquivo nenhum. Se ele for trocado depois, todos saem do painel, o Google pede "Conectar de novo" e os links de PDF já enviados param de abrir (quando e como trocar: [SEGURANCA.md](./SEGURANCA.md), "Trocar o `SESSION_SECRET`").

Se você não usou `routes` no passo 5, ligue o domínio pelo painel: **Workers e Pages → la → Configurações → Domínios e rotas → Adicionar → Domínio personalizado**.

## 7. Primeiro acesso

1. Abra `https://<novo domínio>/pages/admin` e entre com a conta do `ADMIN_GOOGLE_EMAIL`. Esse primeiro login vincula a conta ao painel, e depois disso só ela entra. Para trocar de administrador mais tarde, veja "Problemas comuns".
2. Comece de um destes jeitos:
   - **do zero:** na aba Lojas, crie a loja e depois cadastre categorias e produtos na aba Cardápio;
   - **trazendo os dados da implantação antiga:** veja o passo 8.

## 8. Levar os dados da implantação antiga (opcional)

1. No painel **antigo**, abra **Lojas e backup → Exportar banco**. Sai um ZIP com lojas, cardápio, pedidos, agendas e fotos. (Na saída da conta CAMUTZE, esse ZIP já foi gerado: veja "Situação" no começo.)
2. No painel **novo**, abra **Lojas e backup**, escolha o ZIP e clique em **Importar e substituir dados**.

Tome cuidado com o arquivo e com a importação:
- O ZIP tem dados pessoais de clientes (nomes, telefones e endereços). Guarde em lugar seguro e apague as cópias que não precisar.
- A importação **substitui tudo** no banco novo. A conta Google vinculada não é afetada.
- O limite é de 150 MB por ZIP.

Pedidos feitos no site antigo depois do backup não vêm junto. Faça a troca num horário sem movimento, ou desligue o site antigo antes de exportar (passo 10).

## 9. Conferir

```bash
D=https://<novo domínio>
curl -s -o /dev/null -w "%{http_code} /\n" $D/
curl -s -o /dev/null -w "%{http_code} cardápio\n" $D/pages/cardapio
curl -s -o /dev/null -w "%{http_code} menu\n" $D/api/menu
curl -s -o /dev/null -w "%{http_code} painel sem login (esperado 401)\n" $D/api/admin/session
curl -s -o /dev/null -w "%{http_code} AGENTS.md (esperado 404)\n" $D/AGENTS.md
```

No navegador, confira também:
- o Linktree de cada loja, em `/<slug>`;
- um pedido de teste até a mensagem do WhatsApp, rejeitando-o depois no painel;
- a aprovação, com o PDF do pedido;
- se a loja usa agendamento, o "📅 Funcionamento e agenda de encomendas" da loja e um pedido agendado.

## 10. Depois da troca

- **Site antigo:** ele continua no ar até ser desligado. Para não receber pedidos nos dois, remova o domínio personalizado do Worker antigo ou apague o Worker. Essa decisão é do dono da conta antiga.
- **Documentação:** troque o domínio e os nomes:
  - no [README.md](../README.md), no [AGENTS.md](../AGENTS.md) (seção "Infraestrutura") e no [TAREFAS.md](./TAREFAS.md);
  - no comando de backup do D1, se o nome do banco mudou.
- **Cache do navegador (opcional):** no painel da Cloudflare, em **Caching → Configuration → Browser Cache TTL**, a opção "Respect Existing Headers" deixa as mudanças do site chegarem mais rápido. O código já funciona com o padrão de 4 h.
- **Outra marca:** se o projeto for usado por outro negócio, estes textos e imagens estão fixos e precisam ser trocados:
  - os textos "La Bolaria" (procure com `grep -rn "La Bolaria" --include=*.html --include=*.js --include=*.mjs public cloudflare`);
  - o logo em [public/src/](../public/src/) e os favicons;
  - o logo ASCII do PDF, em [cloudflare/order-receipt.mjs](../cloudflare/order-receipt.mjs).

## 11. Google Drive e Agenda (opcional)

Liga o backup automático no Google Drive, os eventos das encomendas no Google Agenda e os Mais vendidos no Google Planilhas, com gráficos. Tudo é gratuito, e sem esta parte o site funciona igual.

> Use o **mesmo projeto e o mesmo ID do cliente** do passo 4.

1. Em **APIs e serviços → Biblioteca**, ative a **Google Drive API**, a **Google Calendar API** e a **Google Sheets API** (esta para os Mais vendidos no Google Planilhas; usa a mesma permissão `drive.file`, sem escopo novo).
2. Em **Tela de consentimento OAuth → Acesso a dados** (ou "Escopos"), adicione:
   - `.../auth/drive.file`: o site só enxerga os arquivos que ele mesmo cria;
   - `.../auth/calendar.events`: cria e apaga os eventos das encomendas.
3. Em **Público-alvo**, clique em **Publicar app** (status "Em produção"). No modo "Teste", o Google derruba a conexão a cada 7 dias. Não precisa enviar para verificação: com uma conta só, basta passar pelo aviso "O Google não verificou este app" (**Avançado → Acessar**) ao conectar.
4. Em **Credenciais**, abra o ID do cliente e acrescente em **URIs de redirecionamento autorizados**:
   - `https://<domínio>/api/google/callback`;
   - `http://localhost:8787/api/google/callback`, para testar no computador.
5. Ainda no ID do cliente, copie a **chave secreta do cliente** e grave-a no Worker (ela não vai para o `wrangler.toml` nem para o Git):
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
6. No painel, em **Lojas e backup → Google Drive e Agenda**, clique em **Conectar Google**, entre com a conta do painel e **marque todas as caixas** de permissão.
7. Escolha os dias do backup, clique em **Fazer backup agora** e confira a pasta "La Bolaria · Backups" no Drive.

O Cron do `wrangler.toml` (`0 6 * * *`, 3h em Brasília) roda todo dia e só envia nos dias escolhidos. Ficam os 2 backups mais recentes; os antigos vão para a lixeira do Drive.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| "Origem não autorizada" ao enviar pedido | O novo domínio não está no `ALLOWED_ORIGINS`. |
| O botão do Google não aparece ou dá erro de origem | O domínio não está nas "Origens JavaScript autorizadas" do ID do cliente, ou o `GOOGLE_CLIENT_ID` está errado. |
| "Configure GOOGLE_CLIENT_ID, ADMIN_GOOGLE_EMAIL e um SESSION_SECRET forte" | Falta o `SESSION_SECRET` (passo 6) ou uma das variáveis. |
| "A conta Google não está autorizada para este painel" | O e-mail usado não é o `ADMIN_GOOGLE_EMAIL`. |
| "Este painel já está vinculado a outra conta Google" | Outra conta foi vinculada antes, ou o `ADMIN_GOOGLE_EMAIL` mudou depois do vínculo. Para trocar de administrador: mude o e-mail no `wrangler.toml` e publique. Depois faça o backup do D1 (`npx wrangler d1 export la-bolaria-cardapio --remote --output <arquivo>.sql`) e apague o vínculo (`npx wrangler d1 execute la-bolaria-cardapio --remote --command "DELETE FROM admin_google_account"`). O próximo login da conta nova cria o vínculo de novo. |
| Erro "no such table" na API | As migrations não foram aplicadas no banco remoto (`npm run db:migrate:remote`). |
| Fotos não sobem | O bucket R2 não existe ou o nome no `wrangler.toml` está diferente. |
| O cardápio demora a mostrar uma mudança | O cache de borda do `/api/menu` dura até 60 s. |
| "redirect_uri_mismatch" ao conectar o Google | Falta `https://<domínio>/api/google/callback` nos URIs de redirecionamento do ID do cliente (passo 11). |
| "Conecte de novo" no cartão do Google | A senha da conta mudou, o acesso foi removido em myaccount.google.com, o app voltou para o modo "Teste" ou o `SESSION_SECRET` foi trocado. |
| "A Google Sheets API não está ativada" ao sincronizar os Mais vendidos | Falta ativar a Google Sheets API no projeto do Google Cloud (passo 11, item 1). A mudança pode levar alguns minutos para valer. |
| A pasta "fotos" do Drive ainda não tem todas as fotos | Normal nos primeiros dias: o backup automático copia no máximo 15 fotos por noite. O "Fazer backup agora" já leva todas dentro do ZIP. |
