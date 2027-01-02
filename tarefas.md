# Plano de Evolução UX/UI, Design System e Performance Percebida · La Bolaria

> **Status do Plano:** Concluído (Tasks 001 a 012 implementadas, validadas e QA final aprovado em 02/01/2027).
> **Idioma:** Português (conforme diretriz do projeto).
> **Escopo:** Transformação estética, de usabilidade, acessibilidade, responsividade e performance percebida, preservando 100% das funcionalidades, regras de negócio, contratos de API e suíte de 300 testes existentes.

---

## 1. Visão Geral do Projeto

- **Produto:** Plataforma web completa das franquias **La Bolaria Curitiba** (bolos caseiros artesanais):
  - **Páginas públicas (cliente):** Página inicial de escolha de loja (`/` → `public/pages/stores.html`), Linktree dinâmico por unidade (`/<slug>` → `public/linktree.html`), Cardápio e checkout (`/pages/cardapio` → `public/pages/cardapio.html`), Acompanhamento de pedido (`/p/<código>` → `public/pages/pedido.html`), Ajuda (`/ajuda`), Privacidade (`/privacidade`), Página 404 de loja (`/pages/loja-nao-encontrada.html`) e Desenvolvedor (`/pages/desenvolvedor.html`).
  - **Painel administrativo (`/pages/admin`):** PWA com login Google + Authenticator (Super Admin) ou senha da loja (Caixa), 5 abas (`Pedidos`, `Cardápio`, `Cupons e descontos`, `Vendas`, `Lojas`), sub-aba `Entregas` (motoboys), tela de descanso (`#standby`), exportação de cardápio PDF A4 e fechamento de caixa `.xlsx`.
- **Stack e Arquitetura:**
  - Frontend: HTML estático + JavaScript vanilla (sem framework, sem bundler de JS), Tailwind CSS 3.4 compilado em build (`public/css/tailwind.css`) + CSS customizado (`public/css/style.css` com 1.815 linhas e `public/css/admin-charts.css` com 224 linhas), ícones Lucide pré-compilados (`public/script/icons.js`).
  - Backend: Cloudflare Workers (`cloudflare/*.mjs`), D1 (SQLite) e R2 (fotos WebP).
  - Restrições técnicas importantes:
    - CSP rígida sem `unsafe-inline` em scripts e sem CDN externa para JS (apenas Google Fonts para tipografia).
    - Cache agressivo de 30 dias para `/css/*` e `/script/*` → toda edição exige incremento do `?v=N` nos HTMLs.
    - Build obrigatório `npm run css:build` sempre que novas classes Tailwind forem usadas.
    - Suíte automatizada de 300 testes (`npm test`) validando contratos de DOM, CSP, headers e fluxos.

---

## 2. Avaliação Atual de Design

### Pontos Fortes (preservar e potencializar)
- Identidade de marca acolhedora e bem reconhecível: paleta artesanal (creme `#FAFBF8`, sálvia `#96B08A`, oliva `#688048`, floresta `#3D5237`, dourado `#E3B45A`) com tipografia editorial (`Playfair Display` + `Plus Jakarta Sans`).
- Boas soluções práticas já implementadas: busca flutuante no polegar no celular, banner compacto no mobile (`I25`), diferenciação visual clara entre Super Admin e Caixa (`html[data-role]`), botão `Salvar produto` flutuante (`sticky`), tela de descanso com pedidos em letra grande e suporte parcial a `prefers-reduced-motion`.

### Fragilidades Encontradas na Auditoria
1. **Inconsistência de tokens e cores fora do sistema:**
   - 16 cores hexadecimais arbitrárias espalhadas no HTML/JS (`bg-[#EBC377]`, `bg-[#2f3c1e]`, `text-[#B05A6A]`, `text-[#9e3420]`, `bg-[#25A244]`, etc.) além de cores Tailwind cruas (`red-*`, `amber-*`) misturadas com tokens `bolaria-*`.
   - 9 variações de border-radius (`rounded-md`, `rounded-lg`, `rounded-xl`, `rounded-2xl`, `rounded-3xl`, `rounded-[1.75rem]`, `rounded-[2rem]`, `rounded-full`).
   - 3 variações diferentes de carregamento do Google Fonts entre páginas (incluindo `Orbitron` carregada desnecessariamente no `linktree.html` e `cardapio.html`, adicionando peso extra de rede).
2. **Acessibilidade e foco por teclado:**
   - No `admin.html`, existem 66 botões, mas o foco visível (`focus-visible:ring-*`) está presente em menos de um terço dos controles interativos (muitos botões e links usam apenas `:hover` sem anel de foco claro).
   - 71 ocorrências de `text-bolaria-forest/60`, 5 de `text-bolaria-forest/40` e 4 de `text-bolaria-forest/55` em fundos claros/creme — vários pares ficam abaixo do contraste mínimo WCAG AA (4.5:1) para texto pequeno (`text-xs` / `text-[11px]`).
   - `stores.html`, `cardapio.html` e `admin.html` não possuem link *"Pular para o conteúdo principal"* (`skip-to-content`) para navegação por teclado.
   - 18 usos de `window.confirm()` e 3 de `window.prompt()` no painel/páginas públicas quebram a estética premium, travam a thread principal e não têm consistência visual nem acessibilidade adequada no mobile (apesar de o painel já possuir um `<dialog id="action-confirm">` pronto!).
3. **Performance percebida e estados de carregamento:**
   - **Zero skeleton screens** em todo o projeto: `stores.html` exibe texto cru `"Carregando lojas..."`, o cardápio mostra área vazia antes do `/api/menu`, `pedido.html` mostra `"Buscando o seu pedido…"`, e as abas do painel (Pedidos, Cardápio, Vendas, Histórico de acessos) trocam para texto simples causando *layout shift* (CLS) perceptível.
   - **Falta de micro-feedback imediato (regra dos 0,1 s):** vários botões de ação (adicionar à sacola, aplicar cupom, salvar filtros, trocar aba) não têm estado visual de `active:scale-[0.98]` nem spinner/estado de carregamento consistente.
   - **Estados vazios genéricos:** vários estados vazios no painel e na busca exibem apenas um `<p>` simples sem ícone, orientação ou ação de recuperação (ex.: botão *"Limpar filtros"*).
   - **Recuperação em erros de rede (Bounded Waiting):** algumas telas exibem mensagem de erro sem botão direto *"Tentar novamente"*.
4. **Densidade e hierarquia visual:**
   - Na tela inicial (`stores.html`), o botão `Área do franqueado` aparece **3 vezes** (cabeçalho, bloco institucional e rodapé), competindo com o foco principal do cliente ("Escolha sua loja").
   - No `cardapio.html`, a barra de busca compacta e os cards em 2 colunas no mobile funcionam bem, mas os cartões de produto, o modal de detalhes e a gaveta da sacola podem ganhar hierarquia tipográfica, espaçamento 8px e feedback tátil mais refinados.
   - No `admin.html`, o cabeçalho das abas e os cartões de pedido acumulam muitos badges e emojis misturados com ícones Lucide; padronizar o ritmo vertical, os controles de formulário e os diálogos elevará muito o nível de acabamento.

---

## 3. Direção Visual Proposta

- **Estética:** *"Artesanal Contemporâneo / Boutique Editorial"* — combinando o calor acolhedor da confeitaria mineira (creme quente, verde-oliva profundo, dourado suave, serifada editorial nos títulos) com o rigor de interfaces modernas (Linear, Stripe, Airbnb, Apple):
  - Superfícies limpas com hierarquia clara de elevação (fundo creme `#FAFBF8`, superfícies elevadas `#FFFFFF` com borda sutil `1px` translúcida em vez de sombras pesadas).
  - Tipografia refinada com `tabular-nums` em todos os preços, contadores e horários; escala consistente sem tamanhos arbitrários (`10px`/`11px` com baixo contraste).
  - Ritmo de espaçamento baseado em múltiplos de **4px / 8px**.
  - Microinterações sutis e rápidas (`150ms–200ms`, sempre respeitando `prefers-reduced-motion`).
  - Redução de ruído visual: eliminar repetições desnecessárias, substituir `window.confirm` pelo `<dialog>` estilizado da marca e padronizar badges semânticos.

---

## 4. Recomendações de Design System

1. **Tokens Semânticos (`style.css` + `tailwind.config.cjs`):**
   - Consolidar cores de status (`--color-success`, `--color-warning`, `--color-danger`, `--color-info` + superfícies suaves) e hover do dourado (`goldHover: '#EBC377'`), eliminando hexadecimais soltos.
   - Definir escala de elevação (`--shadow-xs`, `--shadow-sm`, `--shadow-md`, `--shadow-lg`) e raios padronizados (`sm: 10px`, `md: 16px`, `lg: 24px`, `pill: 9999px`).
   - Definir tokens de contraste seguro para texto secundário (`--text-muted` com contraste ≥ 4.5:1 sobre `#FFFFFF` e `#FAFBF8`).
2. **Foco Acessível Global:**
   - Regra global consistente de `:focus-visible` (anel dourado/oliva com `outline-offset: 2px`) em todos os `button`, `a`, `input`, `select`, `textarea`, `summary` — garantindo teclado 100% navegável em todas as páginas.
3. **Componentes Reutilizáveis em CSS:**
   - `.skeleton` / `.skeleton-card` (shimmer leve em tons creme/sálvia, desativado em `prefers-reduced-motion`).
   - Estados de botão (`active` tátil, `disabled`, `.is-loading` com indicador limpo).
   - Cartão de estado vazio padronizado (`.empty-state`) com ícone, título, explicação curta e botão de ação.
4. **Suporte a Modos e Dispositivos:**
   - Mobile-first (360–430 px), Tablet (768–1023 px) e Desktop (1024–1440+ px).
   - `prefers-reduced-motion: reduce` em todas as novas animações/skeletons.
   - *Nota sobre Dark Mode:* a identidade editorial da La Bolaria é intencionalmente clara e luminosa (creme/oliva/dourado) e os clientes/atendentes usam em ambientes claros de loja; forçar dark mode automático nas páginas públicas pode conflitar com fotos de bolos recortadas em fundo claro e com o tema de papéis do painel (`👑 Super Admin` vs `🧾 Caixa`). Deixaremos dark mode como **P3 opcional** para avaliação futura.

---

## 5. Plano de Melhorias Tela a Tela

| Tela | Principais Melhorias Planejadas |
| :--- | :--- |
| **Global (CSS / Fonts / Tokens)** | Consolidar tokens semânticos, corrigir contrastes AA de texto secundário, foco `:focus-visible` global, remover fonte `Orbitron` não usada em `cardapio.html`/`linktree.html`, criar utilitários `.skeleton` e `.empty-state`. |
| **Página Inicial (`/`, `stores.html`)** | Skeleton dos cartões de loja durante `/api/menu`, botão *"Tentar novamente"* em falha de rede, hierarquia mais limpa reduzindo redundância do botão *"Área do franqueado"*, refinamento dos cartões de loja e badges de status. |
| **Linktree (`/<slug>`, `linktree.html`)** | Skeleton dos botões de link, micro-feedback de toque/hover consistente, foco acessível e limpeza da fonte não utilizada. |
| **Cardápio (`/pages/cardapio`)** | Skeleton grid de 2 colunas no carregamento inicial (elimina salto visual), refinamento dos cards de produto (`tabular-nums`, feedback de 0,1 s ao adicionar à sacola), estado vazio com botão *"Limpar busca/filtros"*, polimento da gaveta da sacola e validação instantânea amigável no checkout (Postel's Law). |
| **Acompanhamento (`/p/<código>`)** | Skeleton da linha do tempo no carregamento inicial, substituição de `window.confirm()` por confirmação inline/modal elegante nos botões *"Já recebi"* e *"Cancelar encomenda"*, feedback de rede com botão *"Tentar novamente"*. |
| **Painel Admin (`/pages/admin`)** | Substituir `window.confirm()` pelos diálogos nativos `#action-confirm` já existentes (padronizando experiência), skeleton na lista de pedidos e produtos, estados vazios acionáveis (botão *"Limpar filtros"*), refinamento de tipografia/inputs/foco e polimento visual da tela de login e seleção de perfis. |

---

## 6. Avaliação das 9 Diretrizes de Performance Percebida

| # | Diretriz UX | Relevância no Projeto | Onde Aplicar |
| :---: | :--- | :---: | :--- |
| 1 | **Lei de Postel** | Alta | Normalização tolerante de telefone, cupom (espaços/minúsculas), busca sem acentos e valores decimais com vírgula/ponto nos formulários, mantendo validação autoritativa no Worker. |
| 2 | **Transparência Operacional** | Alta | Upload/conversão WebP de fotos, exportação/importação de backup ZIP e otimização de rota de motoboys: mostrar etapas reais claras. |
| 3 | **Validação Instantânea** | Alta | Checkout do cardápio (endereço com número, WhatsApp, agendamento) e formulários do painel: validar no momento certo (`blur`/edição) sem erros prematuros. |
| 4 | **Divulgação Progressiva** | Média | Já bem aplicada em `<details>` no painel; melhorar seções secundárias do checkout e resumo no `/p/`. |
| 5 | **Skeleton Screens** | **Muito Alta** | Carregamento de lojas (`stores.html`), links (`linktree.html`), grade do cardápio (`cardapio.html`), linha do tempo (`/p/`) e listas do painel (`admin.html`). |
| 6 | **Optimistic UI** | Média | Já aplicada nos botões `−`/`+` de estoque; estender feedback otimista seguro para remoção/ajuste na sacola e toggles de baixa criticidade (nunca para aprovar/cancelar pedido). |
| 7 | **Diretriz dos 0,1 s** | **Muito Alta** | Micro-feedback imediato (`active`, estado de loading no clique) em botões de adicionar item, ações de pedido, filtros e abas. |
| 8 | **Padrões Familiares e Defaults** | Média | Manter padrões nativos familiares; substituir `window.confirm` nativo feio por modal consistente com `Esc` e foco automático no botão seguro. |
| 9 | **Espera Limitada (Bounded Waiting)** | Alta | Garantir timeouts claros e botão *"Tentar novamente"* em falhas de carregamento (`stores.js`, `cardapio.js`, `pedido.js`, listas do painel). |

---

## 7. Melhorias de Acessibilidade (WCAG AA)

- **Contraste de cores:** elevar textos secundários de `/40`, `/55`, `/60` para níveis que garantam ≥ 4.5:1 sobre `#FAFBF8` e `#FFFFFF`.
- **Navegação por teclado:** `:focus-visible` global consistente + links *"Pular para o conteúdo"* nas páginas principais (`stores.html`, `cardapio.html`, `admin.html`).
- **Diálogos acessíveis:** migrar confirmações de `window.confirm()` para `<dialog>` com gerenciamento de foco, fechamento via `Esc` e rótulos claros de ação (ex.: *"Fechar loja"* em vez de *"OK"*).
- **Redução de movimento:** garantir `prefers-reduced-motion: reduce` em todas as novas animações, transições e skeletons.
- **Dimensões explícitas de imagens:** adicionar `width`/`height` nas 2 imagens restantes sem dimensões para zerar CLS.

---

## 8. Dependências, Riscos e Restrições

- **Build e cache:** toda alteração em `style.css`, `tailwind.css` ou JS exige incrementar `?v=N` nos HTMLs correspondentes e rodar `npm run css:build` quando houver classe Tailwind nova.
- **CSP e testes:** não introduzir `<script>` inline novo (quebraria `INLINE_SCRIPT_HASHES` e teste S2/S3). Não alterar IDs ou `data-*` usados pelos 300 testes existentes.
- **Zero novas dependências:** tudo será feito com CSS/HTML/JS nativos e Tailwind já instalado.
- **Sem mudanças de backend/API:** todas as tarefas abaixo são de frontend/UX/UI, preservando 100% dos contratos do Worker e do D1.

---

## 9. Backlog de Tarefas Pequenas (Priorizado)

### Task 001 — Design Tokens Semânticos, Contraste AA e Foco Acessível Global

- Status: Completed
- Priority: P0
- Objective: Consolidar tokens de cor/contraste no `style.css` e `tailwind.config.cjs` e garantir indicador de foco acessível (`:focus-visible`) em todos os controles interativos.
- Problem identified: 16 cores hexadecimais arbitrárias fora do design system, 71+ usos de texto com baixa opacidade abaixo do contraste WCAG AA e mais de 40 botões sem foco visível por teclado.
- Proposed solution: Adicionar tokens semânticos em `:root` (`--text-muted`, `--surface-border`, `--color-danger`, `--color-warning`, `--color-success`, `--focus-ring`), incluir `goldHover` no `tailwind.config.cjs`, criar regra global de `:focus-visible` limpa e elevar contraste de textos secundários críticos.
- Files affected: `tailwind.config.cjs`, `public/css/style.css`, `public/css/tailwind.css`, `public/pages/admin.html`, `public/pages/cardapio.html`, `public/pages/stores.html`, `public/linktree.html` (apenas `?v=N`).
- UX principle: Acessibilidade (WCAG AA) e Consistência de Design System.
- Expected benefit: Navegação por teclado impecável, leitura confortável em telas brilhantes de loja e base sólida para as próximas tarefas.
- Risks: Baixo — regra `:focus-visible` não afeta cliques de mouse (só teclado/foco programático) e mantém classes existentes.
- Verification steps: `npm run css:build`, `npm test`, `git diff --check`, inspeção de foco via `Tab` e verificação de contraste.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 002 — Otimização de Fontes e Componentes Base de Skeleton + Empty State

- Status: Completed
- Priority: P0
- Objective: Remover carregamento redundante da fonte `Orbitron` onde não é usada e criar os componentes reutilizáveis `.skeleton` e `.empty-state` em `style.css`.
- Problem identified: `linktree.html` e `cardapio.html` baixam a família `Orbitron` sem necessidade (peso extra na primeira pintura); o projeto não tem estilos reutilizáveis para skeleton screens nem para estados vazios estruturados.
- Proposed solution: Limpar o link do Google Fonts onde `Orbitron` não é utilizada (mantendo-a apenas em `desenvolvedor.html` se usada lá), e adicionar em `style.css` classes leves `.skeleton`, `.skeleton-line`, `.skeleton-circle`, `.empty-state` (com suporte a `prefers-reduced-motion: reduce`) e micro-feedback tátil `.btn-press`. *(Nota de implementação: `Orbitron` é usada em `.dev-signature` no rodapé de `linktree.html`/`cardapio.html`, então foi preservada e otimizamos removendo pesos 400/500 não usados da `Playfair Display`.)*
- Files affected: `public/css/style.css`, `public/linktree.html`, `public/pages/cardapio.html`, `public/pages/stores.html`, `public/pages/admin.html` (`?v=N`).
- UX principle: Skeleton Screens, Diretriz dos 0,1 s e Performance Real.
- Expected benefit: Carregamento inicial mais leve no 4G e blocos visuais prontos para eliminar textos crus de "Carregando..." nas telas seguintes.
- Risks: Baixo — verificar com `grep` se `Orbitron` é usada em alguma assinatura `.dev-signature` no rodapé antes de remover.
- Verification steps: `grep -rn "Orbitron" public/`, `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 003 — Links "Pular para o Conteúdo" e Dimensões Explícitas de Imagens (CLS Zero)

- Status: Completed
- Priority: P1
- Objective: Melhorar acessibilidade de teclado com link *skip-to-content* nas páginas principais e eliminar saltos de layout em imagens sem `width`/`height`.
- Problem identified: Usuários de teclado precisam passar por toda a barra de topo para chegar ao conteúdo; 2 tags `<img>` estáticas estão sem atributos `width`/`height`.
- Proposed solution: Adicionar link acessível `sr-only focus:not-sr-only` *"Pular para o conteúdo principal"* em `stores.html`, `cardapio.html` e `admin.html` apontando para `#main-content`, e definir `width`/`height` nas imagens estáticas sem dimensão.
- Files affected: `public/pages/stores.html`, `public/pages/cardapio.html`, `public/pages/admin.html`, `public/css/tailwind.css` (se necessário).
- UX principle: Acessibilidade e Estabilidade Visual (CLS).
- Expected benefit: Conformidade WCAG AA para navegação por teclado e carregamento sem saltos.
- Risks: Baixo — elemento invisível até receber foco via teclado.
- Verification steps: `npm test`, `git diff --check`, teste de `Tab` no início de cada página.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 004 — Refinamento da Página Inicial (`/` — Escolha de Loja)

- Status: Completed
- Priority: P1
- Objective: Elevar o acabamento visual e a performance percebida da página inicial (`stores.html` e `stores.js`).
- Problem identified: Texto cru `"Carregando lojas..."` causa salto ao carregar; erro de rede não oferece botão *"Tentar novamente"*; botão *"Área do franqueado"* aparece repetido 3 vezes na mesma tela competindo com a ação do cliente.
- Proposed solution: Inserir skeleton de 2 cartões de loja no HTML inicial; adicionar botão *"Tentar novamente"* em caso de falha na busca `/api/menu`; remover a redundância do link no cabeçalho (mantendo no bloco institucional e no rodapé exigido por teste); refinar espaçamento, sombra sutil e microinteração dos cartões de loja.
- Files affected: `public/pages/stores.html`, `public/script/stores.js`, `public/css/style.css`, `public/css/tailwind.css`.
- UX principle: Skeleton Screens, Bounded Waiting e Hierarquia Visual.
- Expected benefit: Primeira impressão premium instantânea, foco total na escolha da loja e recuperação fácil em rede instável.
- Risks: Baixo — preservar botão `.admin-access` no rodapé e textos/seletores validados em `tests/admin-ui.test.mjs`.
- Verification steps: `npm run css:build`, `npm test`, validação mobile/desktop.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 005 — Refinamento do Linktree (`/<slug>`)

- Status: Completed
- Priority: P2
- Objective: Adicionar skeleton de carregamento, recuperação de erro e polimento visual nos botões do Linktree.
- Problem identified: Enquanto `/api/menu` carrega, a área `#links` fica vazia (causando salto do rodapé para cima); botões têm feedback tátil simples.
- Proposed solution: Renderizar 4 barras skeleton iniciais em `#links` que são substituídas pelos botões reais; adicionar botão *"Tentar novamente"* se a API falhar; refinar espaçamento, sombra sutil e estado `active` nos botões.
- Files affected: `public/linktree.html`, `public/script/links.js`, `public/css/style.css`.
- UX principle: Skeleton Screens, Diretriz dos 0,1 s e Bounded Waiting.
- Expected benefit: Transição fluida ao abrir o link da bio do Instagram sem salto de tela.
- Risks: Baixo — manter estrutura do `#links` e testes do Linktree intactos.
- Verification steps: `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 006 — Cardápio: Skeleton Grid, Estado Vazio Acionável e Micro-feedback de 0,1 s

- Status: Completed
- Priority: P1
- Objective: Transformar a percepção de velocidade e responsividade no cardápio público (`cardapio.html` e `cardapio.js`).
- Problem identified: Área do catálogo fica vazia até `/api/menu` responder; busca sem resultados não oferece botão rápido para limpar busca/categoria; preços não usam `tabular-nums` de forma consistente; clique em *"Adicionar"* não dá resposta tátil imediata.
- Proposed solution: Exibir skeleton grid de 6 cards (2 colunas no mobile, 3–4 no desktop) durante o carregamento inicial; melhorar o estado vazio de busca/filtro com `.empty-state` e botão *"Limpar filtros"*; adicionar botão *"Tentar novamente"* no estado de erro de rede; aplicar `tabular-nums` nos preços e micro-feedback visual imediato ao adicionar/alterar quantidade.
- Files affected: `public/pages/cardapio.html`, `public/script/cardapio.js`, `public/css/style.css`, `public/css/tailwind.css`.
- UX principle: Skeleton Screens, Diretriz dos 0,1 s, Bounded Waiting e Estados Vazios Acionáveis.
- Expected benefit: Cardápio aparenta abrir instantaneamente, reduz frustração em buscas sem resultado e melhora a conversão de itens na sacola.
- Risks: Médio-baixo — `cardapio.js` tem 2.782 linhas e muitos testes; manter IDs, seletores e lógica de sacola 100% preservados.
- Verification steps: `npm run css:build`, `npm test`, verificação mobile (390×844) e desktop.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 007 — Cardápio: Polimento da Sacola, Modal de Produto e Validação Instantânea (Postel)

- Status: Completed
- Priority: P1
- Objective: Refinar a experiência de checkout na gaveta da sacola e no modal "Expandir" do produto.
- Problem identified: Campos de checkout (nome, WhatsApp, endereço, cupom) podem ser mais tolerantes a espaços extras e dar feedback visual mais claro e calmo sem sobrecarregar o usuário; resumo financeiro pode ter melhor alinhamento visual (`tabular-nums`).
- Proposed solution: Normalizar espaços extras em cupom/endereço/nome antes da validação (Lei de Postel), refinar mensagens de validação inline (aparecendo no momento certo sem alarde prematuro), melhorar espaçamento e hierarquia visual do resumo da sacola e do modal `#product-detail`.
- Files affected: `public/pages/cardapio.html`, `public/script/cardapio.js`, `public/css/style.css`.
- UX principle: Lei de Postel, Validação Instantânea e Hierarquia Visual.
- Expected benefit: Menos abandono no checkout e preenchimento mais fluido no celular.
- Risks: Médio-baixo — manter todas as validações de frete, cobertura com bolo e WhatsApp testadas.
- Verification steps: `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 008 — Página de Acompanhamento (`/p/<código>`): Skeleton, Confirmação Elegante e Recuperação

- Status: Completed
- Priority: P1
- Objective: Elevar o acabamento da página `/p/<código>` (`pedido.html` e `pedido.js`), removendo `window.confirm()` nativos e o texto cru de carregamento.
- Problem identified: Tela inicia com texto simples `"Buscando o seu pedido…"`; clicar em *"Já recebi"* ou *"Cancelar encomenda"* dispara `window.confirm()` feio do navegador; erro de rede sem cache não oferece botão *"Tentar novamente"*.
- Proposed solution: Substituir `#state-loading` por skeleton da linha do tempo + cabeçalho; criar um `<dialog id="order-confirm-dialog">` estilizado na identidade da marca (com fallback gracioso para testes sem `showModal`) para confirmar recebimento e cancelamento; adicionar botão *"Tentar novamente"* em falha de rede e `tabular-nums` nos totais.
- Files affected: `public/pages/pedido.html`, `public/script/pedido.js`.
- UX principle: Skeleton Screens, Padrões Familiares, Bounded Waiting e Consistência Estética.
- Expected benefit: Experiência pós-compra com nível de app nativo (estilo iFood/Airbnb) na tela que o cliente mais acompanha.
- Risks: Baixo — manter `window.LaBolariaPedido` e todos os IDs existentes para os testes.
- Verification steps: `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 009 — Painel Admin: Substituir `window.confirm()` pelo Modal `#action-confirm`

- Status: Completed
- Priority: P1
- Objective: Unificar todas as confirmações destrutivas/importantes do painel administrativo usando o `<dialog id="action-confirm">` já existente.
- Problem identified: 16 chamadas a `window.confirm()` em `units.js`, `catalog.js`, `coupons.js`, `promotions.js`, `couriers.js`, `google.js`, `backup.js` e `main.js` quebram a estética do painel, exibem botões genéricos "OK / Cancelar" e não respeitam a identidade visual.
- Proposed solution: Migrar as confirmações do painel para `confirmAction(message, { title, okLabel, danger })` (mantendo fallback automático para `window.confirm` quando `showModal` não existir em ambientes de teste), com títulos claros e rótulos de ação específicos (ex.: *"Fechar loja"*, *"Excluir produto"*, *"Excluir categoria"*).
- Files affected: `public/script/admin/units.js`, `public/script/admin/catalog.js`, `public/script/admin/main.js`, `public/script/admin/coupons.js`, `public/script/admin/promotions.js`, `public/script/admin/couriers.js`, `public/pages/admin.html` (`?v=N`).
- UX principle: Padrões Familiares, Consistência Visual e Prevenção de Erros.
- Expected benefit: Painel com acabamento profissional uniforme e confirmações muito mais claras para quem opera o caixa.
- Risks: Médio — alguns testes em `admin-ui.test.mjs` mockam `window.confirm`; o fallback `typeof showModal === 'function'` garante 100% de compatibilidade sem quebrar testes.
- Verification steps: `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 010 — Painel Admin: Skeletons, Estados Vazios Acionáveis e Polimento de Pedidos & Cardápio

- Status: Completed
- Priority: P1
- Objective: Melhorar a percepção de velocidade, legibilidade e ritmo visual nas duas abas mais usadas do painel (`Pedidos` e `Cardápio`).
- Problem identified: Listas de pedidos e produtos ficam vazias ou mostram texto simples ao carregar; estados vazios de busca/filtro não têm botão *"Limpar filtros"*; cabeçalho de filtros e cartões de pedido podem ter espaçamento e hierarquia tipográfica mais limpos.
- Proposed solution: Adicionar skeletons sutis ao carregar pedidos e histórico de acessos; enriquecer estados vazios de busca de produtos e pedidos com `.empty-state` e botão *"Limpar filtros"*; aplicar `tabular-nums` em valores/horários/contadores; melhorar feedback visual dos botões de ação nos cartões de pedido.
- Files affected: `public/script/admin/orders.js`, `public/script/admin/catalog.js`, `public/script/admin/profiles.js`, `public/pages/admin.html`, `public/css/style.css`, `public/css/tailwind.css`.
- UX principle: Skeleton Screens, Estados Vazios Acionáveis, Hierarquia Visual e Diretriz dos 0,1 s.
- Expected benefit: Operação diária mais calma, rápida e menos cansativa para a equipe da loja.
- Risks: Médio-baixo — preservar todos os `data-*` e mensagens verificadas pelos testes.
- Verification steps: `npm run css:build`, `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 011 — Painel Admin: Refinamento da Tela de Login, Seleção de Perfil e Transparência no Backup/Upload

- Status: Completed
- Priority: P2
- Objective: Polir visualmente o cartão de login Google, a seleção de perfil ("Quem está acessando?") e os indicadores de progresso em operações longas (upload de foto WebP e backup ZIP).
- Problem identified: A seleção de perfis pode destacar visualmente o perfil atual durante a troca e ter cartões mais elegantes; operações demoradas (conversão/upload de foto e backup ZIP) mostram feedback simples sem etapas claras.
- Proposed solution: Refinar os cartões de perfil (ícones consistentes, destaque para o perfil ativo em modo troca, melhor alinhamento); melhorar os textos de etapa real durante o upload de foto (*"Convertendo para WebP…" → "Enviando foto…"*) e backup (*"Baixando dados…" → "Compactando fotos…"*).
- Files affected: `public/script/admin/profiles.js`, `public/script/admin/catalog.js`, `public/script/admin/backup.js`, `public/pages/admin.html` (`?v=N`).
- UX principle: Transparência Operacional (Illusion of Work) e Polimento Visual.
- Expected benefit: Maior confiança do franqueado ao fazer login, trocar de loja e rodar backups.
- Risks: Baixo — sem alteração de fluxo de autenticação nem de segurança.
- Verification steps: `npm test`, `git diff --check`.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

### Task 012 — QA Final Abrangente, Verificação Responsiva e Revisão de Regressões

- Status: Completed
- Priority: P0
- Objective: Executar revisão completa de qualidade antes do fechamento da iniciativa.
- Problem identified: Alterações incrementais em múltiplas telas exigem validação integrada de build, testes, acessibilidade, responsividade e ausência de regressões.
- Proposed solution: Rodar `npm run css:build`, `npm test`, `git diff --check`, auditar versões `?v=N` em todos os HTMLs, verificar `public/_headers` e CSP, revisar estados de carregamento/vazio/erro/sucesso em mobile, tablet e desktop, e atualizar `tarefas.md` com o relatório final.
- Files affected: `tarefas.md` (atualização final de status).
- UX principle: Garantia de Qualidade e Confiabilidade.
- Expected benefit: Entrega pronta para produção com zero regressões.
- Risks: Baixo.
- Verification steps: Build Tailwind limpo, 100% dos testes passando, diff verificado, checklist completo documentado.

- [x] Approved by user
- [x] Implemented
- [x] Tested
- [x] Completed

---

## 10. Checklist de Testes (Validação Contínua e QA Final)

- [x] `npm run css:build` gera `public/css/tailwind.css` sem avisos de erro
- [x] `npm test` — 100% da suíte passando (300/300 testes, incluindo CSP, headers, cache `?v=N`, UI e Worker)
- [x] `git diff --check` sem espaços sobrando ou conflitos
- [x] Verificação de contraste WCAG AA em textos secundários e botões
- [x] Navegação por teclado (`Tab`, `Shift+Tab`, `Enter`, `Esc`) nas páginas públicas e no painel
- [x] `prefers-reduced-motion: reduce` desativa animações e shimmers
- [x] Responsividade verificada em Mobile (390×844), Tablet (768×1024) e Desktop (1366×768 e 1440×900) *(revisão de código/CSS; inspeção visual em navegador real pode ser feita em produção)*
- [x] Estados de carregamento (skeleton), vazio, erro (com "Tentar novamente") e sucesso conferidos
- [x] Regressão zero em pedidos, estoque, troca de perfil, fechamento de caixa e PDF A4
