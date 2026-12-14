# Plano de implementação — Aviso de loja fechada no cardápio

- **Status:** concluído e publicado em 14/12/2026 (detalhes no AGENTS.md, em Dias de funcionamento)
- **Data:** 14/12/2026
- **Área:** cardápio público (`/pages/cardapio.html`)
- **Estimativa:** P — cerca de 4 a 6 horas de desenvolvimento, testes e conferência

## 1. Resumo

Hoje, a pessoa só descobre que a loja está fechada depois de adicionar produtos e abrir a gaveta de finalização. O aviso existe, mas está no fim do checkout e em uma caixa pequena, o que faz a regra parecer surgir tarde.

A implementação proposta torna o estado da loja visível assim que o cardápio é aberto:

1. um **aviso principal** no topo do cardápio, antes da busca e dos produtos;
2. um **selo discreto e persistente** no cabeçalho, para o estado continuar visível durante a rolagem;
3. um **aviso contextual** dentro da gaveta do pedido, moderno e coerente com o aviso principal;
4. mensagens que explicam explicitamente que, quando a agenda está ativa, **hoje o pedido só pode ser agendado** para um próximo dia de funcionamento.

Nenhuma regra comercial será afrouxada: o cardápio continuará sem “O quanto antes” em dia fechado e o Worker continuará recusando pedido imediato com HTTP 409.

## 2. Diagnóstico do problema atual

### Onde o aviso nasce

- `pages/cardapio.html`: `#bag-closed-notice` fica dentro de `#bag-footer`, na gaveta de finalização.
- `#bag-footer` só fica visível quando há itens na sacola. Por isso, o aviso não aparece durante a navegação normal do cardápio.
- A mensagem “Hoje a loja não funciona” usa `text-sm`, uma caixa creme/gold e pouca hierarquia visual. Ela informa a condição, mas não deixa evidente qual é a única forma de pedir.

### Como o estado é calculado

- `script/cardapio.js`, função `isUnitOpenToday(unit)`, considera `closedWeekdays` e `blockedDates` no dia de `America/Sao_Paulo`.
- `updateWhenOptions()` já força “Agendar”, oculta “O quanto antes” e altera a mensagem da sacola.
- `/api/menu`, em `cloudflare/catalog.mjs`, já entrega ao navegador `agenda.enabled`, `agenda.closedWeekdays` e `agenda.blockedDates`.
- O Worker já valida novamente a data de funcionamento e bloqueia pedido imediato em dia fechado.

### Conclusão técnica

Os dados necessários já chegam ao cardápio. O problema é de **hierarquia de informação e momento da comunicação**, não de falta de regra de negócio. A solução deve ser concentrada no front-end, sem migration e sem mudança no contrato da API.

## 3. Objetivos e limites

### Objetivos

- Mostrar o estado de “loja fechada hoje” antes de a pessoa adicionar qualquer item.
- Explicar com clareza que pedidos para hoje não estão disponíveis.
- Informar que, com a agenda ativa, a única forma de pedido é o agendamento.
- Dar uma ação evidente para continuar o fluxo de pedido agendado.
- Manter o estado legível em celular, tablet e desktop.
- Compartilhar a mesma decisão de estado entre o aviso principal, o selo do cabeçalho e a sacola, evitando mensagens divergentes.
- Manter a proteção do servidor como última linha de defesa.

### Fora do escopo

- cadastrar horário de abertura e fechamento — o projeto trabalha somente com dias de funcionamento;
- permitir pedido imediato em dia fechado;
- alterar a agenda, as vagas ou as regras de antecedência;
- criar migration, campo novo ou endpoint novo;
- adicionar biblioteca de interface ou notificação push;
- criar loja ou pedido de teste em produção.

## 4. Proposta de experiência

### 4.1 Hierarquia visual

#### Aviso principal

O aviso principal será inserido entre o hero e a área de busca/produtos, no começo de `<main>`. Ele ficará totalmente visível antes de qualquer interação com a sacola.

Composição sugerida:

- faixa/card largo, com cantos arredondados e fundo creme quente;
- borda gold discreta, gradiente suave e sombra leve;
- ícone `calendar-clock` em um círculo de 56 px;
- etiqueta curta, como **“LOJA FECHADA HOJE”**;
- título em tipografia serif, entre 28 e 34 px: **“Hoje não abrimos”**;
- texto de pelo menos 16 px, com largura confortável para leitura;
- botão principal com área de toque de pelo menos 44 px;
- sem box vermelho: fechamento é uma condição informativa, não um erro.

Exemplo estrutural para desktop:

```text
┌────────────────────────────────────────────────────────────┐
│ [calendário]  LOJA FECHADA HOJE                             │
│               Hoje não abrimos                             │
│               Hoje a HAUER não abre. Por isso, pedidos     │
│               para hoje não estão disponíveis. Escolha...  │
│                                             [Montar pedido]│
└────────────────────────────────────────────────────────────┘
```

No celular, ícone, texto e botão ficam em coluna, com o botão ocupando toda a largura. O card deve respeitar a largura da tela sem rolagem horizontal.

#### Selo no cabeçalho

O cabeçalho já é fixo durante a rolagem. Nele será incluído um selo compacto com ícone de calendário e o texto **“Fechado hoje”**.

- aparece somente quando a loja está fechada;
- usa a mesma linguagem visual do card principal;
- funciona como lembrete, e não como substituto do aviso completo;
- deve ser ocultado com `hidden` quando a loja estiver aberta;
- no celular, deve ser compacto o suficiente para conviver com o botão “Meu pedido”.

#### Aviso dentro da sacola

`#bag-closed-notice` será mantido no checkout, pois ali é útil reforçar a regra antes do envio. O componente será modernizado e ampliado, com a mesma hierarquia do aviso principal:

- título forte;
- texto explicativo;
- mensagem específica conforme a agenda;
- sem perder `role="status"` nem a identificação acessível.

A sacola continuará exibindo somente a opção “Agendar” em dia fechado.

### 4.2 Textos por estado

A mensagem será montada a partir do estado real, sem texto fixo que prometa agendamento quando ele não existe.

| Estado | Etiqueta | Texto | Ação |
|---|---|---|---|
| Loja aberta | — | aviso e selo ocultos | fluxo normal, com “O quanto antes” quando a agenda permite |
| Fechada + agenda ativa | **LOJA FECHADA HOJE** | “Hoje a {loja} não abre. Por isso, pedidos para hoje não estão disponíveis. Você pode montar seu pedido e agendá-lo para um próximo dia de funcionamento.” | **Montar pedido agendado** |
| Fechada + agenda inativa | **LOJA FECHADA HOJE** | “Hoje a {loja} não abre e o agendamento online não está disponível. Volte em um dia de funcionamento para fazer seu pedido.” | **Falar com a loja**, se houver WhatsApp cadastrado |

O texto da sacola deve ser mais direto e contextual:

- agenda ativa: “Hoje não fazemos pedidos imediatos. Escolha uma data e um horário de funcionamento para o seu pedido.”;
- agenda inativa: “Hoje não abrimos e o agendamento online não está disponível. Volte em um dia de funcionamento.”

### 4.3 Ação “Montar pedido agendado”

A ação principal deve levar ao próximo passo real do fluxo:

- se ainda não há itens, rolar suavemente até a grade de produtos e manter o foco em uma região útil da página;
- se já há itens na sacola, abrir a gaveta e deixar visíveis o aviso e o seletor de agendamento;
- nunca simular uma seleção de data antes de carregar as vagas reais.

A disponibilidade final das faixas continua sendo definida por `GET /api/units/<id>/agenda` e pode mudar enquanto a pessoa monta o pedido.

## 5. Mudanças técnicas por arquivo

### 5.1 `pages/cardapio.html`

1. Adicionar no cabeçalho o selo `#unit-closed-badge`, inicialmente `hidden`, com ícone e texto acessível.
2. Adicionar no início de `<main>` o componente `#unit-closed-banner`, inicialmente `hidden`, contendo:
   - ícone decorativo (`aria-hidden="true"`);
   - etiqueta visual;
   - título;
   - parágrafo explicativo com o nome da loja;
   - botão `#unit-closed-action`.
3. Manter e modernizar `#bag-closed-notice` dentro da gaveta.
4. Não repetir a regra em vários templates; a mensagem será preenchida por JavaScript.
5. Incrementar a versão do CSS e do JavaScript carregados pela página, conforme a regra de cache do projeto.

Estrutura semântica sugerida para o aviso principal:

```html
<section id="unit-closed-banner" class="hidden" aria-labelledby="unit-closed-title">
  <span aria-hidden="true">ícone</span>
  <div>
    <p>LOJA FECHADA HOJE</p>
    <h2 id="unit-closed-title">Hoje não abrimos</h2>
    <p id="unit-closed-message" role="status" aria-live="polite"></p>
  </div>
  <button id="unit-closed-action" type="button">Montar pedido agendado</button>
</section>
```

### 5.2 `script/cardapio.js`

1. Criar uma função única, por exemplo `unitAvailabilityState()`, que derive:
   - `openToday`;
   - `scheduleEnabled`;
   - mensagem principal;
   - mensagem da sacola;
   - texto e visibilidade da ação.
2. Reutilizar essa função em:
   - renderização do card principal;
   - selo do cabeçalho;
   - `updateWhenOptions()`;
   - validação anterior ao envio.
3. Manter `isUnitOpenToday()` como a única forma de determinar o dia atual no navegador, sempre em `America/Sao_Paulo`; não usar `new Date().getDate()`.
4. Registrar a ação do banner:
   - agenda ativa e sem itens: focar/rolar até `#grid`;
   - agenda ativa e com itens: chamar `openBag()` e, se necessário, focar o campo de agendamento após a abertura;
   - agenda inativa: usar a ação “Falar com a loja” com o WhatsApp cadastrado; se ele não existir, ocultar a ação.
5. Preservar integralmente:
   - `state.quando = 'scheduled'` em dia fechado com agenda ativa;
   - “O quanto antes” oculta e desabilitada;
   - WhatsApp obrigatório no agendamento;
   - carregamento de `/agenda`;
   - bloqueio de envio em dia fechado;
   - tratamento de HTTP 409 quando a vaga esgota.
6. Ao trocar a loja ou recarregar a agenda, atualizar o banner e o selo pelo mesmo estado, sem duplicar cálculos.
7. Reavaliar o estado quando a página voltar a receber foco e próximo da meia-noite de Brasília, para uma aba aberta não permanecer com a condição do dia anterior.

### 5.3 `css/style.css`

1. Criar classes específicas para o banner e o selo, em vez de repetir uma lista longa de utilitários Tailwind no HTML.
2. Reaproveitar as variáveis existentes (`--bolaria-cream-warm`, `--bolaria-gold`, `--bolaria-olive-dark`, etc.).
3. Garantir:
   - contraste suficiente entre texto, fundo e borda;
   - foco visível no botão;
   - alvo de toque de 44 px;
   - layout fluido sem largura fixa;
   - comportamento coerente com `prefers-reduced-motion`;
   - texto do aviso com tamanho base legível, sem depender apenas de cor ou ícone.
4. Evitar animação contínua que possa competir com a leitura do aviso.

### 5.4 `tests/admin-ui.test.mjs`

1. Ampliar o mock de `loadScheduleScript()` com os novos elementos do banner e do selo.
2. Acrescentar testes para:
   - loja aberta: banner e selo ocultos;
   - loja fechada + agenda ativa: banner e selo visíveis; texto explica “somente agendamento”; “O quanto antes” continua oculta; “Agendar” selecionada;
   - loja fechada + agenda inativa: texto não promete agendamento;
   - data bloqueada: gera o mesmo estado de fechamento;
   - ação do banner: abre a sacola quando há itens, navega para os produtos quando não há e usa o WhatsApp quando a agenda está inativa;
   - `submitOrder()` continua recusando pedido imediato em dia fechado.
3. Manter os testes existentes T15–T18 e o teste atual de dias fechados.

### 5.5 `cloudflare/`, migrations e API

**Sem alterações previstas.** O endpoint `/api/menu` já entrega a agenda pública necessária e o Worker já protege a regra. Se a implementação revelar algum dado ausente, o plano deve ser revisto antes de criar uma mudança de contrato; não adicionar migration por precaução.

## 6. Acessibilidade e UX responsiva

- Usar `role="status"`/`aria-live="polite"` apenas na mensagem, para que a mudança seja anunciada sem interromper a pessoa e sem colocar o botão dentro da região viva.
- Não usar cor como único sinal: ícone, etiqueta e texto também comunicam o estado.
- Associar o título ao componente com `aria-labelledby` e manter um nome acessível próprio no botão.
- O botão principal deve ter foco visível e foco programático.
- Textos não dependem de `text-sm`; o corpo do aviso deve usar pelo menos `text-base` (16 px).
- Em viewport de 320 px, não deve haver corte, sobreposição ou rolagem horizontal.
- O cabeçalho fixo deve continuar cobrindo apenas a altura esperada; se necessário, recalcular o `top` da faixa de busca para não esconder conteúdo.
- Ao trocar “Fechado hoje” por “Aberta”, não deve haver salto de layout ou animação excessiva.

## 7. Sequência de implementação

### Etapa 1 — Estrutura e estilo

1. Criar o banner principal e o selo do cabeçalho em `pages/cardapio.html`.
2. Criar os estilos em `css/style.css` usando a paleta existente.
3. Confirmar o layout em 320, 375, 768 e 1440 px.

### Etapa 2 — Estado único e renderização

1. Implementar `unitAvailabilityState()` em `script/cardapio.js`.
2. Renderizar o banner e o selo após carregar `/api/menu` e resolver a loja.
3. Ajustar `updateWhenOptions()` para consumir o mesmo estado e modernizar a mensagem da sacola.
4. Garantir que o estado permaneça correto ao mudar a sacola, inclusive com item sob encomenda.

### Etapa 3 — Ação e acessibilidade

1. Implementar a ação “Montar pedido agendado”.
2. Focar a grade quando a sacola estiver vazia e a gaveta quando houver itens.
3. Fazer o anúncio do estado por uma região viva própria, sem colocar controles de interação dentro dela.
4. Conferir teclado, foco visível, leitor de tela e `prefers-reduced-motion`.

### Etapa 4 — Testes automatizados

1. Atualizar o mock da página em `tests/admin-ui.test.mjs`.
2. Cobrir os estados aberto, fechado com agenda e fechado sem agenda.
3. Cobrir data bloqueada e a ação do banner.
4. Rodar `npm test` e corrigir regressões.

### Etapa 5 — Validação e publicação

1. Rodar `git diff --check` e revisar `git diff` e `git status`.
2. Fazer commit e push para `origin/main` **antes** do deploy.
3. Publicar com `npm run deploy:worker`; não há migration nesta tarefa.
4. Conferir o cardápio em produção, no celular e no desktop, em um dia aberto e em um dia fechado. Para simular o dia fechado sem alterar a agenda real da HAUER, usar uma resposta local de `/api/menu` com `closedWeekdays` ou `blockedDates`; a verificação em produção deve ocorrer em um dia realmente fechado.
5. Atualizar `TAREFAS.md` e `AGENTS.md` ao concluir.

## 8. Matriz de testes

| Cenário | Resultado esperado |
|---|---|
| Loja aberta, agenda desligada | nenhum aviso de fechamento; fluxo de pedido imediato preservado |
| Loja aberta, agenda ligada | nenhum aviso de fechamento; “O quanto antes” disponível |
| Loja fechada por `closedWeekdays`, agenda ligada | banner e selo visíveis; texto explica que só há agendamento; “O quanto antes” oculta; “Agendar” selecionada |
| Loja fechada por `closedWeekdays`, agenda desligada | banner e selo visíveis; texto informa que não há agendamento online; nenhum agendamento é prometido |
| Data de hoje em `blockedDates` | mesmo comportamento de fechamento por dia da semana |
| Loja fechada, sacola vazia | banner aparece antes de qualquer produto ser adicionado |
| Loja fechada, sacola com itens | aviso aparece no topo e também na gaveta; ação abre a sacola |
| Loja fechada, agenda sem vagas | o seletor continua explicando “Sem horários disponíveis”; o banner não inventa disponibilidade |
| Enviar pedido imediato em loja fechada | cliente recebe a mensagem de bloqueio e nenhum pedido é criado |
| Enviar pedido agendado válido | fluxo atual continua funcionando, com WhatsApp obrigatório |
| Enviar agendamento cuja vaga esgota | HTTP 409 limpa a escolha e recarrega os horários |
| Tela de 320 px | nenhum texto cortado e nenhuma rolagem horizontal |
| Navegação por teclado | aviso e ação acessíveis, com foco visível |

## 9. Critérios de aceite

A implementação será considerada concluída quando:

1. Ao abrir o cardápio em dia fechado, a pessoa vê o estado **antes** de adicionar qualquer produto.
2. O aviso principal é visualmente mais forte que o aviso atual e ocupa espaço suficiente para leitura em celular.
3. A mensagem deixa explícito que pedidos para hoje não estão disponíveis.
4. Quando a agenda está ativa, a mensagem deixa explícito que o pedido será para um próximo dia de funcionamento e oferece o caminho para agendá-lo.
5. Quando a agenda está inativa, a interface não promete agendamento.
6. “O quanto antes” continua ausente em dia fechado.
7. A sacola mantém um aviso coerente, legível e acessível.
8. O Worker continua sendo a autoridade final e continua devolvendo 409 para pedido imediato em dia fechado.
9. Os testes automatizados cobrem os novos estados e a suíte completa passa.
10. A página funciona bem em produção, com invalidação de cache feita nos arquivos CSS/JS.

## 10. Riscos e cuidados

- **Divergência de estado:** evitar que banner, selo e sacola calculem o dia de formas diferentes. Usar a função única e `America/Sao_Paulo`.
- **Promessa indevida:** não usar sempre “agende agora”; isso só é verdade quando `agenda.enabled` está ativo.
- **Cabeçalho sobrepondo a busca:** o selo pode aumentar a altura do header. Ajustar o `top` da faixa sticky e testar a rolagem.
- **Foco perdido ao abrir a gaveta:** se a ação abrir a gaveta com itens, mover o foco para o aviso ou para o seletor de agendamento depois da animação.
- **Card principal alto demais:** o aviso não pode empurrar tanto o catálogo que a experiência pareça quebrada em telas pequenas.
- **Cache antigo:** incrementar `?v=N` no HTML para CSS e JS alterados.
- **Publicação:** fazer commit e push antes do deploy, conforme `AGENTS.md`.

## 11. Arquivos afetados

| Arquivo | Alteração |
|---|---|
| `pages/cardapio.html` | banner principal, selo do cabeçalho, aviso da sacola modernizado e cache busting |
| `script/cardapio.js` | estado único, renderização do aviso, ação e integração com o fluxo atual |
| `css/style.css` | estilos visuais, responsividade, foco e acessibilidade |
| `tests/admin-ui.test.mjs` | novos cenários e atualização dos mocks |
| `AGENTS.md` | atualizar a descrição do comportamento depois da publicação |
| `TAREFAS.md` | marcar a pendência e registrar a conclusão no histórico |

**Não afetados:** migrations, schema do D1, `cloudflare/worker.mjs`, `cloudflare/orders.mjs`, `cloudflare/schedule.mjs` e o contrato de `/api/menu`.

## 12. Resultado esperado

Ao final, a pessoa que visita o cardápio em um dia de funcionamento entende imediatamente, sem abrir a sacola, que a loja está fechada, que não poderá receber um pedido para hoje e que deve montar o pedido agendado para outra data. A mudança resolve a descoberta tardia do estado e deixa a regra comercial mais clara, sem criar uma nova regra ou uma nova dependência técnica.