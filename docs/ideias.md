# Ideias

Caixa de entrada: anote aqui as ideias novas, do jeito que vierem. Na próxima organização, cada uma vai para uma categoria do [TAREFAS.md](./TAREFAS.md) (**Implementar**, **Futuros** ou **Sonho**) e sai daqui.

*(Todas as ideias de 17 e 18/12/2026 — perfis/Authenticator/caixas, planilhas, fechamento automático no Drive, standby em 5 min, pedido sem WhatsApp obrigatório, gráficos em Vendas e Pix online — já foram organizadas no [TAREFAS.md](./TAREFAS.md) como **I19 a I24** e **Sonho 1**.)*

- **Bloquear para não fechar o sistema sem querer (18/12/2026):** evitar que o painel seja fechado por engano (aba, janela ou "Sair"). Caminhos possíveis: aviso do navegador "Sair do site?" (`beforeunload`) enquanto houver pedido pendente, estoque salvando ou sessão de Caixa aberta; confirmação extra no "Sair"; abrir o painel como app instalado (PWA) em tela cheia no PC da loja.

**Conversa com a loja Hauer (18/12/2026, 19h44–20h25):**
- **Cobertura vendida à parte (19h44):** a loja disse "vende cobertura à parte sim". Isso contradiz a regra "Só com bolo" (0035), hoje ligada em "Coberturas no Bolo" e "Coberturas no Pote". Decidir com o dono: desmarcar "Só com bolo" nessas categorias (é só o painel, sem programar) ou manter a regra.
- **"Leve uma cobertura junto" (19h46):** ao pôr um bolo na sacola, sugerir uma cobertura (upsell). Ex.: faixa na sacola "Que tal uma cobertura? 🍫" com as coberturas da loja e botão "+".
- **Tempo de entrega (19h49):** mostrar ao cliente uma mensagem de tempo de entrega, ex.: "Entrega em cerca de 1h". Texto configurável por loja (no cartão da loja), exibido na sacola ao escolher Entrega e no `/p/` depois de aprovado.
- **Agendar entrega (20h10):** "precisa de mais discussão". *(Nota: "não estou conseguindo agendar" (20h11) é porque a agenda está desligada nas duas lojas: Lojas → "📅 Funcionamento e agenda de encomendas" → "Aceitar pedidos agendados pelo cardápio". Ligar quando decidirem.)*
- **Botão "Conferir no WhatsApp" (20h11):** "não faz sentido, ele buga". Tirado do "Lançar pedido" em 18/12; ficam só os avisos de DDD, fixo e falta do 9.
- **Validade do produto (20h15):** data em que o produto sai sozinho do cardápio (e, opcionalmente, data em que entra). Ex.: bolo natalino cadastrado em dezembro que some em janeiro. Campo "Mostrar até" (e "a partir de") no produto, conferido com `brasiliaToday`.
- **Combos (20h15):** montar combos (ex.: bolo + cobertura, ou 2 bolos) com preço próprio. Hoje dá para imitar com um produto comum; combo de verdade baixa o estoque de cada item.
- **Agendados no dia de fazer (20h23):** quando chega o dia de fabricar um agendado, ele deve aparecer em Pedidos → Pendentes (ou num destaque "Fazer hoje"), não só na aba Agendados.
