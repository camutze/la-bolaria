# Como instalar no computador da Cléia

Guia para quem vai preparar o computador da Cléia (Windows, Mac ou Linux) para publicar e manter o site da La Bolaria. Você não precisa conhecer o projeto, mas precisa saber abrir um terminal e colar comandos.

Quando terminar, o computador vai:
- ter as ferramentas instaladas e o projeto baixado, com os testes passando;
- abrir o site localmente, para testar;
- publicar o site na conta Cloudflare da La Bolaria, com os dados de volta.

Os detalhes da publicação estão no [IMPLANTACAO.md](./IMPLANTACAO.md). Este guia segue a mesma ordem e explica cada peça. Regras e arquitetura: [AGENTS.md](../AGENTS.md).

> **Nunca** coloque no Git, no WhatsApp ou num e-mail os backups (`.zip` e `.sql`): eles têm nome, telefone e endereço de clientes. Também não coloque nenhuma senha ou chave secreta. O `.gitignore` já recusa arquivos `.zip`.

## O que é cada coisa

| Peça | Para que serve | Custa? |
|---|---|---|
| **Node.js** (inclui o **npm**) | Roda os testes e a ferramenta `wrangler`. O `npm` baixa as bibliotecas do projeto (`npm install`). | Grátis |
| **Git** | Baixa o projeto do GitHub e guarda cada mudança (commit). No Windows, traz o **Git Bash**, o terminal usado neste guia. | Grátis |
| **GitHub** | Onde fica o código: `github.com/camutze/la-bolaria` (público). Para enviar mudanças (`git push`), a conta precisa ser colaboradora do repositório. | Grátis |
| **Wrangler** | Ferramenta da Cloudflare, já incluída no projeto (`npx wrangler …`). Cria o banco, publica o site e grava os segredos. | Grátis |
| **Cloudflare Worker** | O "servidor" do site: o código de `cloudflare/` mais os arquivos de `public/`. | Plano grátis |
| **Cloudflare D1** | O banco de dados: lojas, cardápio, pedidos e cupons. | Plano grátis |
| **Cloudflare R2** | Onde ficam as fotos dos produtos. | Plano grátis (a Cloudflare pode pedir um cartão para ativar; quem decide é a dona da conta) |
| **Google Cloud (ID do cliente)** | Permite o login do painel com a conta Google. | Grátis |
| **VS Code** (opcional) | Editor para abrir e ler os arquivos. | Grátis |

## 1. Instalar as ferramentas

### Windows

1. **Git:** baixe em <https://git-scm.com/download/win> e instale com as opções padrão. Depois, use o **Git Bash** (menu Iniciar) para todos os comandos deste guia, e não o Prompt de Comando.
2. **Node.js:** baixe a versão **LTS** (22 ou mais nova) em <https://nodejs.org> e instale com as opções padrão.
3. Feche e abra o Git Bash. Depois, faça o `npm` rodar os scripts do projeto no bash. Sem isso, o `npm run deploy:worker` falha no Windows, porque usa comandos do bash:
   ```bash
   npm config set script-shell "C:\\Program Files\\Git\\bin\\bash.exe"
   ```

### Mac

1. Abra o **Terminal** e rode `git --version`. Se o Mac oferecer as "ferramentas de linha de comando", aceite: elas trazem o Git.
2. Instale o Node.js **LTS** (22 ou mais novo) pelo instalador de <https://nodejs.org>.

### Linux (Ubuntu e parecidos)

```bash
sudo apt install git
```

Para o Node.js, as versões do `apt` costumam ser antigas. Use o instalador de <https://nodejs.org> (ou o `nvm`) e instale a versão LTS (22 ou mais nova).

### Conferir

```bash
node --version   # v22 ou mais
npm --version
git --version
openssl version  # vem com o Git Bash no Windows; já existe no Mac e no Linux
```

Configure o seu nome no Git, para os commits saírem identificados:

```bash
git config --global user.name "Nome da pessoa"
git config --global user.email "email-da-conta-do-github@exemplo.com"
```

## 2. Baixar o projeto

```bash
cd ~                       # pasta do usuário
git clone https://github.com/camutze/la-bolaria.git
cd la-bolaria
npm install                # baixa as bibliotecas (wrangler, fflate e qrcode-generator)
npm test                   # todos os testes devem passar
```

O que é cada pasta:
- `public/`: o site que o cliente vê (páginas, estilos, scripts e logo). Tudo aqui fica público;
- `cloudflare/`: o código do servidor (Worker) e as `migrations/`, que criam as tabelas do banco;
- `tests/`: os testes automáticos;
- `docs/`: este guia, a [implantação](./IMPLANTACAO.md), as [tarefas](./TAREFAS.md) e as [ideias](./ideias.md);
- `wrangler.toml`: a configuração da Cloudflare (conta, banco, fotos e variáveis);
- `package.json`: a lista de bibliotecas e os atalhos `npm test`, `npm run deploy:worker` e `npm run db:migrate:remote`.

**Para enviar mudanças** (`git push`), a conta GitHub da Cléia precisa ser colaboradora: o dono do repositório a convida em **Settings → Collaborators** no GitHub. Na primeira vez em que você usar `git push`, o Git abre o navegador para entrar no GitHub.

## 3. Testar no computador (opcional, mas recomendado)

Este passo roda o site no próprio computador, com um banco vazio só de teste. Nada vai para a internet.

```bash
npx wrangler d1 migrations apply la-bolaria-cardapio --local   # cria as tabelas no banco de teste
npx wrangler dev                                               # liga o site em http://localhost:8787
```

Abra <http://localhost:8787/pages/cardapio>. O cardápio vai aparecer vazio, porque o banco de teste não tem lojas. Para parar o site, use `Ctrl + C` no terminal.

Para entrar no painel local (`/pages/admin`), crie na pasta do projeto um arquivo `.dev.vars` com um segredo só de teste. Esse arquivo não vai para o Git.

```bash
echo "SESSION_SECRET=$(openssl rand -base64 48)" > .dev.vars
```

O login local só funciona se `http://localhost:8787` estiver nas "Origens JavaScript autorizadas" do ID do cliente no Google Cloud (passo 4.4).

## 4. Publicar na Cloudflare da La Bolaria

Siga os passos do [IMPLANTACAO.md](./IMPLANTACAO.md). Abaixo, o que cada um faz, na mesma ordem.

### 4.1 Entrar na conta (passo 2 do IMPLANTACAO)

```bash
npx wrangler login     # abre o navegador: entre na conta Cloudflare da LA BOLARIA
npx wrangler whoami    # confira o e-mail e copie o Account ID
```

No `wrangler.toml`, troque `PREENCHER-ACCOUNT-ID-DA-LA-BOLARIA` pelo Account ID. Ele não é segredo, e deixá-lo fixo no arquivo impede publicar na conta errada.

### 4.2 Criar o banco e o espaço das fotos (passo 3)

```bash
npx wrangler d1 create la-bolaria-cardapio
npx wrangler r2 bucket create la-bolaria-cardapio
```

O primeiro comando mostra um `database_id`: coloque-o no `wrangler.toml`, no lugar de `PREENCHER-COM-O-ID-DO-wrangler-d1-create`. Depois, crie as tabelas no banco da internet (migrations 0001 a 0017):

```bash
npm run db:migrate:remote
```

### 4.3 Domínio (passo 5)

O domínio precisa estar **ativo** na conta Cloudflare da La Bolaria. Enquanto a Cléia não compra um domínio próprio, dá para usar o endereço grátis `<nome do Worker>.<subdomínio da conta>.workers.dev` (hoje `la.bolaria.workers.dev`), que o deploy mostra no fim.

No `[vars]` do `wrangler.toml`, acrescente o endereço do site no começo do `ALLOWED_ORIGINS`, separado por vírgula. Sem isso, o cardápio responde "Origem não autorizada" ao enviar pedidos:

```toml
ALLOWED_ORIGINS = "https://<domínio>,http://localhost:8787,http://127.0.0.1:8787"
```

Com domínio próprio, acrescente também o bloco `routes` do passo 5 do IMPLANTACAO.

### 4.4 Login do painel no Google (passo 4)

O painel só aceita o login da conta do `ADMIN_GOOGLE_EMAIL` (`wrangler.toml`). Hoje são estes:
- `GOOGLE_CLIENT_ID`: um ID de um projeto Google Cloud da conta pessoal de quem programa;
- `ADMIN_GOOGLE_EMAIL`: `labolariahauer@gmail.com` (a conta da La Bolaria, desde 14/12/2026).

Se a tela de consentimento do projeto no Google Cloud estiver em "Teste", acrescente `labolariahauer@gmail.com` como usuário de teste, ou o login dela é recusado. Para o projeto também ficar na conta da La Bolaria, crie um ID do cliente novo nela (passo 4 do IMPLANTACAO) e troque o `GOOGLE_CLIENT_ID` no `wrangler.toml`.

De qualquer jeito, o endereço do site precisa entrar em **Origens JavaScript autorizadas** do ID do cliente. Só o dono do projeto no Google Cloud consegue fazer isso.

### 4.5 Publicar e criar o segredo da sessão (passo 6)

O deploy recusa publicar com mudanças sem commit. Por isso, primeiro faça o commit e o push:

```bash
npm test
git add wrangler.toml
git commit -m "Configuração da implantação na conta da La Bolaria"
git push
npm run deploy:worker
```

Depois do primeiro deploy, crie o segredo que assina o login e os links do PDF. O valor é gerado e enviado direto, sem aparecer na tela:

```bash
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
```

Não guarde esse valor em lugar nenhum. Se ele for trocado, todos saem do painel e os links de PDF já enviados param de abrir.

### 4.6 Primeiro acesso e dados (passos 7 e 8)

1. Abra `https://<domínio>/pages/admin` e entre com a conta do `ADMIN_GOOGLE_EMAIL`. Esse primeiro login vincula a conta ao painel, e depois só ela entra.
2. Traga os dados antigos:
   - copie o arquivo `la-bolaria-backup-painel-2026-12-14.zip` do computador de quem programa (pasta `~/backups-la-bolaria/migracao-saida-camutze-20261214/`) **por pendrive** ou outro meio que não passe por serviço na internet;
   - no painel, abra **Lojas e backup**, escolha o ZIP e clique em **Importar e substituir dados**;
   - o ZIP volta com 1 loja, 11 categorias, 116 produtos, 3 pedidos, 1 cupom, 2 descontos e 100 fotos;
   - não coloque o ZIP dentro da pasta do projeto. Depois da importação, guarde-o num lugar seguro.
3. Faça a conferência do passo 9 do IMPLANTACAO: o Linktree de cada loja, um pedido de teste até o WhatsApp (rejeite-o depois no painel) e o PDF de um pedido aprovado.

### 4.7 Google Drive e Agenda (passo 11, pode ficar para depois)

É opcional: sem isso, o site funciona igual. Antes de ligar, leia o item 4 do [TAREFAS.md](./TAREFAS.md). O backup automático no Drive precisa ser refeito para caber no limite do plano grátis.

## 5. No dia a dia

Para trazer as mudanças feitas por quem programa e publicar:

```bash
cd ~/la-bolaria
git pull
npm install
npm test
npm run deploy:worker
```

Se a mudança trouxer uma migration nova (um arquivo novo em `cloudflare/migrations/`), siga a ordem do [AGENTS.md](../AGENTS.md):
1. faça antes um backup do banco:
   ```bash
   npx wrangler d1 export la-bolaria-cardapio --remote --output ~/backups-la-bolaria/antes-da-migration.sql
   ```
2. depois rode `npm run db:migrate:remote` e o deploy.

Para a loja, o backup do dia a dia é o **Exportar banco** do painel (aba Lojas e backup).

## Problemas comuns na instalação

| Sintoma | O que fazer |
|---|---|
| `node: command not found` ou `npm: command not found` | Feche e abra o terminal depois de instalar o Node.js. No Windows, use o Git Bash. |
| `npm run deploy:worker` falha no Windows com "'test' não é reconhecido" | Falta o `npm config set script-shell` do passo 1. |
| "Deploy recusado: há alterações sem commit" | Rode `git status`, faça commit e push do que mudou (ou `git restore <arquivo>` se a mudança não era para ficar) e publique de novo. |
| Erro com `PREENCHER` ao publicar | O `account_id` ou o `database_id` do `wrangler.toml` ainda não foi trocado (passos 4.1 e 4.2). |
| `git push` recusado (403) | A conta GitHub não é colaboradora do repositório (passo 2). |
| "Origem não autorizada" ao enviar pedido | O endereço do site não está no `ALLOWED_ORIGINS` (passo 4.3). |
| O botão do Google não aparece no painel | O endereço não está nas "Origens JavaScript autorizadas" do ID do cliente (passo 4.4). |
| "Configure GOOGLE_CLIENT_ID, ADMIN_GOOGLE_EMAIL e um SESSION_SECRET forte" | Falta o `SESSION_SECRET` (passo 4.5) ou o `.dev.vars`, no teste local. |
| "no such table" | Faltou `npm run db:migrate:remote` (ou o `--local`, no teste local). |

Outros casos estão nos Problemas comuns do [IMPLANTACAO.md](./IMPLANTACAO.md#problemas-comuns).
