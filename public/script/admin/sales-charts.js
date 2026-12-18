// Painel · gráficos da aba Vendas (I24): números do período e 6 gráficos, feitos em HTML/CSS
// (css/admin-charts.css), sem biblioteca nem CDN. Tudo vem do mesmo relatório da tela
// (/api/admin/reports/sales) e obedece aos filtros de período e loja.
//
// Ticket médio (0034) vem em `report.tickets` e tem número e gráficos próprios, sempre em R$.
// Regras (skill de visualização): uma série por gráfico, na cor oliva da marca; um eixo só (receita
// OU unidades, escolhido em "Medir por", nunca os dois juntos); valor na ponta das barras; nas colunas,
// só o maior ganha rótulo e o resto fica no tooltip; todo gráfico tem a tabela ("Ver em tabela").
// Nomes de produto, categoria e loja passam sempre por escapeAdminHtml.

const SALES_WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const SALES_WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // a semana da loja começa na segunda
const SALES_MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const SALES_TOP_PRODUCTS = 10;

/** "Medir por": 'revenue' (R$) ou 'quantity' (unidades). */
function salesMetric() {
  return adminState.salesMetric === 'quantity' ? 'quantity' : 'revenue';
}

function salesMetricValue(row, metric) {
  return metric === 'quantity' ? Number(row.quantity) || 0 : Number(row.revenueCents) || 0;
}

function formatSalesQuantity(quantity) {
  return `${quantity} ${quantity === 1 ? 'unidade' : 'unidades'}`;
}

function formatSalesMetric(value, metric) {
  return metric === 'quantity' ? formatSalesQuantity(value) : formatAdminCurrency(value);
}

/** Valor curto para eixo e ponta da coluna: "R$ 1,2 mil", "R$ 350", "1,5 mil un.", "12 un.". */
function formatSalesCompact(value, metric) {
  const number = metric === 'quantity' ? value : value / 100;
  const text = number >= 1000
    ? `${(number / 1000).toLocaleString('pt-BR', { maximumFractionDigits: number >= 10000 ? 0 : 1 })} mil`
    : number.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  return metric === 'quantity' ? `${text} un.` : `R$ ${text}`;
}

function formatSalesShare(part, total) {
  return `${(total > 0 ? (part / total) * 100 : 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

/** Marcas redondas do eixo: [0, passo, …, topo ≥ max], de 3 a 6 intervalos. */
function salesNiceTicks(max) {
  if (!(max > 0)) return [0, 1];
  const rough = max / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough);
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_unused, index) => index * step);
}

/** Dias do período até hoje (Brasília), para as médias. */
function salesElapsedDays(report, now = Date.now()) {
  const today = brasiliaParts(now);
  const todayDate = `${today.year}-${today.month}-${today.day}`;
  const lastDay = report.to < todayDate ? report.to : todayDate;
  if (lastDay < report.from) return 1;
  return Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${report.from}T00:00:00Z`)) / 86400000) + 1;
}

/** "05/12" (dia) ou "dez/26" (mês). */
function salesTimelineLabel(key) {
  const [year, month, day] = String(key).split('-');
  return day ? `${day}/${month}` : `${SALES_MONTHS[Number(month) - 1]}/${year.slice(2)}`;
}

/** Vendas por tamanho de todos os produtos ("Sem tamanho" para quem não tem). */
function salesSizeRows(report) {
  const groups = new Map();
  for (const entry of report.ranking) {
    const rows = entry.sizes.length ? entry.sizes : [{ size: 'Sem tamanho', quantity: entry.quantity, revenueCents: entry.revenueCents }];
    for (const row of rows) {
      const group = groups.get(row.size) || { name: row.size, quantity: 0, revenueCents: 0 };
      group.quantity += row.quantity;
      group.revenueCents += row.revenueCents;
      groups.set(row.size, group);
    }
  }
  return [...groups.values()];
}

function salesWeekdayRows(report) {
  const byDay = new Map((report.byWeekday || []).map((row) => [row.weekday, row]));
  return SALES_WEEKDAY_ORDER.map((weekday) => ({
    name: SALES_WEEKDAYS[weekday], short: SALES_WEEKDAYS[weekday].slice(0, 3), quantity: 0, revenueCents: 0, days: 0, ...byDay.get(weekday),
  }));
}

/** Ticket médio em centavos (receita em produtos ÷ pedidos); 0 sem pedidos. */
function salesTicketCents(row) {
  const orders = Number(row?.orders) || 0;
  return orders > 0 ? Math.round((Number(row.revenueCents) || 0) / orders) : 0;
}

function formatSalesOrders(orders) {
  return `${orders} ${orders === 1 ? 'pedido' : 'pedidos'}`;
}

/* ---------- Ticket médio por dia, semana ou mês (escolha no próprio gráfico) ---------- */
const SALES_TICKET_PERIODS = [['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês']];
const SALES_TICKET_MAX_DAYS = 62; // mais que isso, "Dia" vira barra demais

function salesAddDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

function salesDaysInRange(report) {
  return Math.round((Date.parse(`${report.to}T00:00:00Z`) - Date.parse(`${report.from}T00:00:00Z`)) / 86400000) + 1;
}

/** Segunda-feira da semana da data (a semana da loja começa na segunda). */
function salesWeekStart(date) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return salesAddDays(date, -((weekday + 6) % 7));
}

/** Período do gráfico: o escolhido ou, sem escolha, dia até 62 dias e mês depois. "Dia" só até 62 dias. */
function salesTicketPeriod(report) {
  const chosen = adminState.salesTicketPeriod;
  const dayAllowed = salesDaysInRange(report) <= SALES_TICKET_MAX_DAYS;
  if (chosen === 'week' || chosen === 'month' || (chosen === 'day' && dayAllowed)) return chosen;
  return dayAllowed ? 'day' : 'month';
}

/**
 * Agrupa os dias com pedido (report.tickets.days) em dias, semanas ou meses do período, com os vazios
 * zerados: [{ key, name, orders, revenueCents }].
 */
function salesTicketRows(report, period) {
  const keyOf = (date) => (period === 'month' ? date.slice(0, 7) : period === 'week' ? salesWeekStart(date) : date);
  const buckets = new Map();
  for (let day = report.from; day <= report.to; day = salesAddDays(day, 1)) {
    const key = keyOf(day);
    if (!buckets.has(key)) {
      const name = period === 'week' ? `sem. ${salesTimelineLabel(key)}` : salesTimelineLabel(key);
      buckets.set(key, { key, name, orders: 0, revenueCents: 0 });
    }
  }
  for (const row of report.tickets?.days || []) {
    const bucket = buckets.get(keyOf(row.date));
    if (!bucket) continue;
    bucket.orders += Number(row.orders) || 0;
    bucket.revenueCents += Number(row.revenueCents) || 0;
  }
  return [...buckets.values()];
}

function salesTicketPeriodButtons(report, period) {
  const dayAllowed = salesDaysInRange(report) <= SALES_TICKET_MAX_DAYS;
  return `<div class="sales-ticket-periods" role="group" aria-label="Ticket médio por">${SALES_TICKET_PERIODS.map(([value, label]) => {
    const disabled = value === 'day' && !dayAllowed;
    return `<button type="button" data-ticket-period="${value}" aria-pressed="${value === period}"${disabled ? ' disabled title="Escolha até 62 dias para ver por dia"' : ''}>${label}</button>`;
  }).join('')}</div>`;
}

/* ---------- Peças ---------- */

function salesTableHtml(headers, rows) {
  return `<details class="sales-chart__table"><summary>Ver em tabela</summary>
    <div class="sales-chart__scroll"><table>
      <thead><tr>${headers.map((header, index) => `<th scope="col"${index ? ' class="num"' : ''}>${escapeAdminHtml(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${row.map((cell, index) => (index
    ? `<td class="num">${escapeAdminHtml(cell)}</td>`
    : `<th scope="row">${escapeAdminHtml(cell)}</th>`)).join('')}</tr>`).join('')}</tbody>
    </table></div>
  </details>`;
}

function salesChartCard({ id, title, subtitle = '', body, table, wide = false }) {
  return `<figure class="sales-chart${wide ? ' sales-chart--wide' : ''}" data-sales-chart="${id}">
    <figcaption><span class="sales-chart__title">${escapeAdminHtml(title)}</span>${subtitle ? `<span class="sales-chart__subtitle">${escapeAdminHtml(subtitle)}</span>` : ''}</figcaption>
    ${body}
    ${table}
  </figure>`;
}

/**
 * Barras deitadas, já ordenadas: rótulo, barra e o valor na ponta. A linha inteira é o alvo do tooltip.
 * rows: [{ name, value, tip }].
 */
function salesBarListHtml(rows, metric) {
  const max = Math.max(...rows.map((row) => row.value), 0) || 1;
  return `<ol class="sales-bars">${rows.map((row) => {
    const width = row.value > 0 ? Math.max(1.5, (row.value / max) * 100) : 0;
    return `<li class="sales-bars__row" tabindex="0" data-tip="${escapeAdminHtml(row.tip)}" aria-label="${escapeAdminHtml(row.tip)}">
      <span class="sales-bars__label">${escapeAdminHtml(row.name)}</span>
      <span class="sales-bars__track"><span class="sales-bars__bar" style="width: ${width.toFixed(2)}%"></span><span class="sales-bars__value">${escapeAdminHtml(formatSalesCompact(row.value, metric))}</span></span>
    </li>`;
  }).join('')}</ol>`;
}

/**
 * Colunas com eixo de marcas redondas; só a maior coluna leva o valor (o resto, no tooltip e na tabela).
 * rows: [{ label, value, tip }]. Com muitas colunas, só alguns rótulos de baixo aparecem.
 */
function salesColumnsHtml(rows, metric) {
  const ticks = salesNiceTicks(Math.max(...rows.map((row) => row.value), 0));
  const top = ticks.at(-1);
  const maxIndex = rows.reduce((best, row, index) => (row.value > rows[best].value ? index : best), 0);
  // Até 8 rótulos embaixo (no celular, metade: os `data-minor` somem).
  const every = Math.max(1, Math.ceil(rows.length / 8));
  return `<div class="sales-columns" style="--sales-columns: ${rows.length}">
    <div class="sales-columns__axis" aria-hidden="true">${ticks.slice().reverse().map((tick) => `<span style="bottom: ${((tick / top) * 100).toFixed(2)}%">${escapeAdminHtml(formatSalesCompact(tick, metric))}</span>`).join('')}</div>
    <div class="sales-columns__plot">
      <div class="sales-columns__gridlayer" aria-hidden="true">${ticks.map((tick) => `<span class="sales-columns__grid" style="bottom: ${((tick / top) * 100).toFixed(2)}%"></span>`).join('')}</div>
      <ol class="sales-columns__list">${rows.map((row, index) => `<li class="sales-columns__slot" tabindex="0" data-tip="${escapeAdminHtml(row.tip)}" aria-label="${escapeAdminHtml(row.tip)}">
        <span class="sales-columns__area"><span class="sales-columns__bar" style="height: ${row.value > 0 ? Math.max(1, (row.value / top) * 100).toFixed(2) : 0}%">${index === maxIndex && row.value > 0 ? `<span class="sales-columns__peak">${escapeAdminHtml(formatSalesCompact(row.value, metric))}</span>` : ''}</span></span>
        <span class="sales-columns__label"${index % every ? ' data-skip' : (index % (every * 2) ? ' data-minor' : '')}>${escapeAdminHtml(row.label)}</span>
      </li>`).join('')}</ol>
    </div>
  </div>`;
}

/* ---------- Números do topo ---------- */

function salesKpisHtml(report, now = Date.now()) {
  const days = salesElapsedDays(report, now);
  const monthly = report.timeline?.unit === 'month';
  const months = monthly ? report.timeline.rows.length || 1 : 0;
  const average = monthly
    ? { label: `Média por mês (${months} ${months === 1 ? 'mês' : 'meses'})`, value: formatAdminCurrency(Math.round(report.totalRevenueCents / months)) }
    : { label: days === 1 ? 'Receita do dia' : `Média por dia (${days} dias)`, value: formatAdminCurrency(Math.round(report.totalRevenueCents / days)) };
  const champion = report.ranking[0];
  const tickets = report.tickets || { orders: 0 };
  const tiles = [
    { label: 'Receita em produtos', value: formatAdminCurrency(report.totalRevenueCents), note: 'sem frete e sem cupons' },
    { label: 'Unidades vendidas', value: report.totalQuantity.toLocaleString('pt-BR'), note: `${report.ranking.length} ${report.ranking.length === 1 ? 'produto' : 'produtos'}` },
    { ...average, note: 'receita em produtos' },
    {
      label: 'Ticket médio',
      value: tickets.orders ? formatAdminCurrency(salesTicketCents(tickets)) : '—',
      note: tickets.orders ? `por pedido · ${formatSalesOrders(tickets.orders)}` : 'sem pedidos contados',
    },
    { label: 'Produto campeão', value: champion ? champion.name : '—', note: champion ? formatSalesQuantity(champion.quantity) : 'sem vendas', text: true },
    { label: 'Produtos parados', value: String(report.idle.length), note: 'disponíveis e sem venda' },
  ];
  return tiles.map((tile) => `<div class="sales-kpi">
    <span class="sales-kpi__label">${escapeAdminHtml(tile.label)}</span>
    <span class="sales-kpi__value${tile.text ? ' sales-kpi__value--text' : ''}">${escapeAdminHtml(tile.value)}</span>
    <span class="sales-kpi__note">${escapeAdminHtml(tile.note)}</span>
  </div>`).join('');
}

/* ---------- Os gráficos ---------- */

/** HTML dos gráficos do relatório (vazio-amigável sem vendas). */
function salesChartsHtml(report, metric = salesMetric()) {
  if (!report.totalQuantity) {
    return '<p class="sales-charts__empty">Nenhuma venda aprovada neste período. Os gráficos aparecem quando houver vendas.</p>';
  }
  const metricName = metric === 'quantity' ? 'Unidades' : 'Receita';
  const total = metric === 'quantity' ? report.totalQuantity : report.totalRevenueCents;
  const byMetric = (left, right) => salesMetricValue(right, metric) - salesMetricValue(left, metric) || left.name.localeCompare(right.name, 'pt-BR');
  const tableRow = (row) => [row.name, formatSalesQuantity(row.quantity), formatAdminCurrency(row.revenueCents), formatSalesShare(salesMetricValue(row, metric), total)];
  const tableHeaders = (first) => [first, 'Unidades', 'Receita', `% (${metricName.toLowerCase()})`];
  const barRows = (rows) => rows.map((row) => {
    const value = salesMetricValue(row, metric);
    return { name: row.name, value, tip: `${row.name}: ${formatSalesMetric(value, metric)} (${formatSalesShare(value, total)})` };
  });
  const cards = [];

  // 1. Evolução no período.
  const monthly = report.timeline?.unit === 'month';
  const timeline = (report.timeline?.rows || []).map((row) => ({ ...row, name: salesTimelineLabel(row.key) }));
  if (timeline.length) {
    cards.push(salesChartCard({
      id: 'timeline',
      title: `${metricName} por ${monthly ? 'mês' : 'dia'}`,
      subtitle: report.label || '',
      wide: true,
      body: salesColumnsHtml(timeline.map((row) => ({
        label: row.name, value: salesMetricValue(row, metric),
        tip: `${row.name}: ${formatAdminCurrency(row.revenueCents)} · ${formatSalesQuantity(row.quantity)}`,
      })), metric),
      table: salesTableHtml(tableHeaders(monthly ? 'Mês' : 'Dia'), timeline.map(tableRow)),
    }));
  }

  // 2. Top 10 produtos.
  const top = [...report.ranking].sort(byMetric).slice(0, SALES_TOP_PRODUCTS);
  cards.push(salesChartCard({
    id: 'top',
    title: `Top ${Math.min(SALES_TOP_PRODUCTS, top.length)} produtos`,
    subtitle: `por ${metricName.toLowerCase()}`,
    body: salesBarListHtml(barRows(top), metric),
    table: salesTableHtml(tableHeaders('Produto'), top.map(tableRow)),
  }));

  // 3. Por categoria.
  const categories = [...(report.byCategory || [])].sort(byMetric);
  if (categories.length) {
    cards.push(salesChartCard({
      id: 'categories',
      title: 'Por categoria',
      subtitle: `por ${metricName.toLowerCase()}`,
      body: salesBarListHtml(barRows(categories), metric),
      table: salesTableHtml(tableHeaders('Categoria'), categories.map(tableRow)),
    }));
  }

  // 4. Comparativo entre lojas: só com "Todas as lojas" e mais de uma loja vendendo.
  const units = [...(report.byUnit || [])].sort(byMetric);
  if (!report.unitId && units.length > 1) {
    cards.push(salesChartCard({
      id: 'units',
      title: 'Comparativo entre lojas',
      subtitle: `por ${metricName.toLowerCase()}`,
      body: salesBarListHtml(barRows(units), metric),
      table: salesTableHtml(tableHeaders('Loja'), units.map(tableRow)),
    }));
  }

  // 5. Por dia da semana (segunda a domingo).
  if (report.byWeekday?.length) {
    const weekdays = salesWeekdayRows(report);
    cards.push(salesChartCard({
      id: 'weekdays',
      title: 'Por dia da semana',
      subtitle: `${metricName.toLowerCase()}, de segunda a domingo`,
      body: salesColumnsHtml(weekdays.map((row) => ({
        label: row.short, value: salesMetricValue(row, metric),
        tip: `${row.name}: ${formatAdminCurrency(row.revenueCents)} · ${formatSalesQuantity(row.quantity)} · ${row.days} ${row.days === 1 ? 'dia' : 'dias'} com venda`,
      })), metric),
      table: salesTableHtml([...tableHeaders('Dia da semana'), 'Dias com venda'], weekdays.map((row) => [...tableRow(row), String(row.days)])),
    }));
  }

  // 6. Tamanhos mais vendidos (só se algum produto vendido tem tamanhos; uma barra só não diz nada).
  const sizes = salesSizeRows(report).sort(byMetric).slice(0, SALES_TOP_PRODUCTS);
  if (report.ranking.some((entry) => entry.sizes.length)) {
    cards.push(salesChartCard({
      id: 'sizes',
      title: 'Tamanhos mais vendidos',
      subtitle: `todos os produtos, por ${metricName.toLowerCase()}`,
      body: salesBarListHtml(barRows(sizes), metric),
      table: salesTableHtml(tableHeaders('Tamanho'), sizes.map(tableRow)),
    }));
  }
  // 7 e 8. Ticket médio: medida própria (sempre em R$), por isso gráfico próprio, sem misturar com "Medir por".
  const tickets = report.tickets;
  if (tickets?.orders) {
    const period = salesTicketPeriod(report);
    const periodName = { day: 'dia', week: 'semana', month: 'mês' }[period];
    const ticketRows = salesTicketRows(report, period).map((row) => ({ ...row, ticket: salesTicketCents(row) }));
    const ticketTip = (row) => (row.orders
      ? `${row.name}: ticket ${formatAdminCurrency(salesTicketCents(row))} · ${formatSalesOrders(row.orders)} · ${formatAdminCurrency(row.revenueCents)}`
      : `${row.name}: sem pedidos`);
    const ticketTable = (first, rows) => salesTableHtml([first, 'Ticket médio', 'Pedidos', 'Receita'], rows.map((row) => [
      row.name, row.orders ? formatAdminCurrency(salesTicketCents(row)) : '—', String(row.orders), formatAdminCurrency(row.revenueCents),
    ]));
    cards.push(salesChartCard({
      id: 'ticket',
      title: `Ticket médio por ${periodName}`,
      subtitle: `receita em produtos ÷ pedidos aprovados · no período: ${formatAdminCurrency(salesTicketCents(tickets))}`,
      wide: true,
      body: salesTicketPeriodButtons(report, period)
        + salesColumnsHtml(ticketRows.map((row) => ({ label: row.name, value: row.ticket, tip: ticketTip(row) })), 'revenue'),
      table: ticketTable(periodName[0].toUpperCase() + periodName.slice(1), ticketRows),
    }));
    const ticketUnits = [...(tickets.byUnit || [])].sort((left, right) => salesTicketCents(right) - salesTicketCents(left) || left.name.localeCompare(right.name, 'pt-BR'));
    if (!report.unitId && ticketUnits.length > 1) {
      cards.push(salesChartCard({
        id: 'ticket-units',
        title: 'Ticket médio por loja',
        subtitle: 'receita em produtos ÷ pedidos aprovados',
        body: salesBarListHtml(ticketUnits.map((row) => ({ name: row.name, value: salesTicketCents(row), tip: ticketTip(row) })), 'revenue'),
        table: ticketTable('Loja', ticketUnits),
      }));
    }
  }
  return cards.join('');
}

/** Desenha os números e os gráficos do relatório na tela. */
function renderSalesCharts(report = adminState.salesReport) {
  const kpis = admin$('#sales-kpis');
  const charts = admin$('#sales-charts');
  if (!report || !kpis || !charts) return;
  kpis.innerHTML = salesKpisHtml(report);
  charts.innerHTML = salesChartsHtml(report);
  for (const button of document.querySelectorAll?.('[data-sales-metric]') || []) {
    button.setAttribute('aria-pressed', String(button.dataset.salesMetric === salesMetric()));
  }
}

/* ---------- Tooltip (mouse, toque e teclado) ---------- */

function showSalesTip(target) {
  const tip = admin$('#sales-chart-tip');
  if (!tip || !target?.dataset?.tip) return;
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), window.innerWidth - width - 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 8)}px`;
}

function hideSalesTip() {
  const tip = admin$('#sales-chart-tip');
  if (tip) tip.hidden = true;
}

function setupSalesCharts() {
  const charts = admin$('#sales-charts');
  if (!charts) return;
  const target = (event) => event.target?.closest?.('[data-tip]');
  charts.addEventListener('pointerover', (event) => { if (target(event)) showSalesTip(target(event)); });
  charts.addEventListener('pointerout', (event) => { if (target(event)) hideSalesTip(); });
  charts.addEventListener('focusin', (event) => { if (target(event)) showSalesTip(target(event)); });
  charts.addEventListener('focusout', hideSalesTip);
  window.addEventListener('scroll', hideSalesTip, { passive: true });
  // Ticket médio por dia, semana ou mês: só redesenha (os dados já estão na tela).
  charts.addEventListener('click', (event) => {
    const button = event.target?.closest?.('[data-ticket-period]');
    if (!button || button.disabled) return;
    adminState.salesTicketPeriod = button.dataset.ticketPeriod;
    renderSalesCharts();
    admin$(`[data-ticket-period="${button.dataset.ticketPeriod}"]`)?.focus?.();
  });
  for (const button of document.querySelectorAll('[data-sales-metric]')) {
    button.addEventListener('click', () => {
      adminState.salesMetric = button.dataset.salesMetric;
      renderSalesCharts();
    });
  }
}
