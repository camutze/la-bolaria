# Tarefas · La Bolaria

O que falta fazer, atualizado em 12/12/2026. As regras de trabalho e publicação estão no [AGENTS.md](./AGENTS.md).

Ao terminar um item:
1. Confira em produção (`https://cleia.camutze.com`).
2. Marque `[x]`.
3. Mova o item para o histórico, numa linha.

Tamanho: **P** = horas, **M** = um dia, **G** = vários dias.

## 1. Pendências rápidas (P, com a loja)

- [ ] Primeiro "Fechar caixa" com a limpeza:
  - o CSV vai incluir também os 8 pedidos fechados antes da mudança;
  - conferir se o CSV abre certo no Excel;
  - conferir se o banco ficou só com os pendentes.
- [ ] Fotos que faltam (16 de 116 produtos). Em 12/12/2026 subiram 99 fotos do banco de imagens do Sults (Marketing → material 58), escolhidas uma por produto, reduzidas a 1200 px e sem os dados de GPS dos originais. Ficaram sem foto:
  - as 12 "Coberturas no Bolo": o Sults só tem as coberturas no potinho, usadas nas "Coberturas no Pote";
  - Bolo de Café (sem cobertura), Granulé e Nutella: sem pasta no Sults;
  - Piscininha Coração Red Velvet: a pasta tem só vídeos no começo.

- [ ] Publicar os **dias de funcionamento por loja** (feito e testado localmente em 13/12/2026, sem migration):
  - commit, push e `npm run deploy:worker`;
  - no painel, conferir os dias de funcionamento da HAUER e da aguaverde. Quem tinha só `{}` passa a funcionar todos os dias; quem salvou a agenda mantém os dias salvos (a HAUER deve estar com o domingo fechado);
  - no cardápio, conferir o aviso de loja fechada num dia desmarcado;
  - no celular, conferir que tocar numa categoria não faz a página pular para baixo (`centerChip` rola só a faixa de categorias).

## 2. Sincronização automática com o Google Agenda (opcional, M)

Os pedidos agendados estão prontos (ver o histórico). Hoje o painel tem o link gratuito "Adicionar ao Google Agenda", um clique por pedido. A sincronização automática só deve ser feita **se o usuário pedir**, porque exige configuração no Google Cloud.

**Configuração**
- No mesmo projeto do login atual:
  - tela de consentimento publicada em "Produção" (em "Teste", o refresh token expira em 7 dias);
  - escopo `https://www.googleapis.com/auth/calendar.events`;
  - redirect `https://<domínio>/api/admin/google-calendar/callback`.
- `GOOGLE_CLIENT_SECRET` com `wrangler secret put`, nunca no código.

**Fluxo**
1. [ ] "Conectar Google Agenda" no painel dispara o OAuth com código de autorização (`access_type=offline`, `prompt=consent`). O callback confere se o `sub` é o da conta vinculada.
2. [ ] O refresh token vai para uma nova tabela `google_calendar` (migration 0015), **criptografado** com AES-GCM e chave derivada (HKDF) do `SESSION_SECRET`.
3. [ ] O Worker cria a agenda "Encomendas La Bolaria" e guarda o id dela.
4. [ ] O evento acompanha o pedido: aprovar um pedido agendado cria o evento (`orders.calendar_event_id`); cancelar remove. Uma falha do Google não desfaz a decisão: o erro vai para `orders.calendar_sync_error` e o painel mostra "Tentar de novo".
5. [ ] Token revogado: o painel mostra "Reconectar Google Agenda".

## 3. Motoboys e rotas (futuro, G)

Ideia da loja: uma aba **Motoboys** para cadastrar nome e WhatsApp de cada motoboy. Ao aprovar um pedido de entrega, o painel pergunta para qual motoboy vai; depois, organizar as rotas do dia.

**Perguntas antes de codar**
- Motoboy é de uma loja ou atende todas?
- Dá para trocar o motoboy depois de aprovar? E aprovar sem motoboy e definir depois?
- Há taxa por entrega que deve aparecer no fechamento ou no CSV?
- O motoboy recebe pelo WhatsApp (botão no painel) ou só pelo PDF impresso?

**Esboço**
1. [ ] Migration:
   - tabela `couriers` (`id`, `name`, `whatsapp`, `active`, `unit_id` opcional, `position`);
   - coluna `orders.courier_id`, `REFERENCES couriers ON DELETE SET NULL`;
   - o backup inclui as duas.
2. [ ] Aba **Motoboys** no painel: cadastrar, editar, ativar ou desativar e apagar.
3. [ ] Na aprovação de entrega, um seletor "Motoboy" (só os ativos, mais a opção "Definir depois"), também no link de aprovação. O Worker confere se o motoboy existe e está ativo.
4. [ ] No pedido aprovado:
   - o nome do motoboy aparece no cartão e no PDF;
   - um botão "Enviar para o motoboy" abre `api.whatsapp.com/send` com cliente, telefone, endereço, rota e valor a cobrar.
5. [ ] Rotas:
   - "Entregas do dia por motoboy", com um link **gratuito** do Maps com várias paradas (`/maps/dir/?api=1&origin=…&destination=…&waypoints=a|b|c`, até cerca de 9 paradas);
   - a ordem é definida arrastando a lista;
   - otimizar a ordem automaticamente exigiria a API paga do Google, que está fora das regras.

## Histórico (concluído e publicado)

Detalhes no `git log`.

- **12/12/2026**
  - **Fotos do cardápio:** 99 produtos com foto do Sults (backup antes em `~/backups-la-bolaria/d1-antes-fotos-sults-2026-12-12.sql`).
  - **Pedidos agendados (encomendas), migration 0014:**
    - "Para quando?" no cardápio, com dias e faixas com vaga e "esgotado";
    - produto sob encomenda e agenda de cada loja no painel;
    - lista "Agendados", etiqueta 📅, data na mensagem, no PDF e no CSV;
    - botão "Adicionar ao Google Agenda";
    - fechar caixa preserva encomendas futuras; backup v3;
    - testado em produção na HAUER (pedido de teste aprovado, conferido e cancelado); a agenda da HAUER ficou ligada.
  - **Pedidos:**
    - número DDMMHHMMSS;
    - PDF automático ao aprovar;
    - PDF restilizado, com QR code da rota;
    - frete grátis;
    - link de aprovação sem novo login.
  - **Fechar caixa:**
    - CSV com cabeçalho e nome da pessoa do caixa;
    - apaga os pedidos do banco depois do CSV.
  - **Painel:**
    - três abas;
    - avisos flutuantes;
    - busca de produtos;
    - apagar loja com os pedidos (segunda confirmação);
    - "Ver cardápio público" por loja.
  - **Cardápio e Linktree:**
    - cardápio verde;
    - ícones oficiais do Maps, do iFood e da 99;
    - WhatsApp flutuante;
    - mensagens com emojis via `api.whatsapp.com`;
    - "La Bolaria <loja> agradece".
  - **Manutenção:**
    - painel dividido em `script/admin/`;
    - migrations 0012 (limpeza do legado) e 0013 (fechamento);
    - backup v2;
    - cache da Cloudflare (estáticos fora do Worker, `/api/menu` 60 s na borda).
  - **Validados pela loja:**
    - pedido com dois tamanhos;
    - link de aprovação;
    - PDF e QR na térmica;
    - emojis;
    - painel logado.
  - **Descartados:**
    - extras do cardápio impresso;
    - fotos órfãs no R2;
    - logo dinâmica;
    - domínio próprio.
- **Antes:**
  - tamanhos de produto (0011);
  - decisões administrativas e frete combinado (0010);
  - fluxo de pedidos sem API paga (0009);
  - login Google;
  - seletor de lojas;
  - backup ZIP;
  - disponibilidade rápida.
