// Painel · Mais vendidos (aba #vendas): ranking dos produtos por dia, mês, ano ou período, por loja.
// A contagem vem do Worker (cloudflare/sales.mjs): soma na aprovação, desconta no cancelamento.

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** Último dia do mês (1–12). */
function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatSalesDate(date) {
  const [year, month, day] = String(date).split('-');
  return `${day}/${month}/${year}`;
}

/**
 * Período escolhido nos filtros: { from, to, label }. Modos: dia, mes, ano e periodo.
 * Campos vazios usam hoje (Brasília). Lança erro quando o período não faz sentido.
 */
function salesPeriod(values, now = Date.now()) {
  const today = brasiliaParts(now);
  const todayDate = `${today.year}-${today.month}-${today.day}`;
  const mode = values.mode || 'mes';
  if (mode === 'dia') {
    const day = values.day || todayDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Escolha o dia.');
    return { from: day, to: day, label: formatSalesDate(day) };
  }
  if (mode === 'ano') {
    const year = Number(values.year || today.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Informe o ano com quatro dígitos.');
    return { from: `${year}-01-01`, to: `${year}-12-31`, label: String(year) };
  }
  if (mode === 'periodo') {
    const from = values.from || todayDate;
    const to = values.to || todayDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('Escolha as duas datas do período.');
    if (to < from) throw new Error('A data final vem antes da inicial.');
    return { from, to, label: `${formatSalesDate(from)} a ${formatSalesDate(to)}` };
  }
  const month = values.month || `${today.year}-${today.month}`;
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error('Escolha o mês.');
  const [year, monthNumber] = [Number(match[1]), Number(match[2])];
  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
  return {
    from: `${match[1]}-${match[2]}-01`,
    to: `${match[1]}-${match[2]}-${pad2(lastDayOfMonth(year, monthNumber))}`,
    label: `${monthName} de ${year}`,
  };
}

function salesFilterValues(form = admin$('#sales-filters')) {
  const value = (name) => form?.elements.namedItem(name)?.value || '';
  return {
    mode: value('mode'), day: value('day'), month: value('month'), year: value('year'),
    from: value('from'), to: value('to'), unit: value('unit'),
  };
}

/** Mostra só os campos do modo escolhido. */
function updateSalesFilterFields(form = admin$('#sales-filters')) {
  if (!form) return;
  const mode = form.elements.namedItem('mode').value;
  for (const field of form.querySelectorAll('[data-sales-field]')) {
    field.classList.toggle('hidden', !field.dataset.salesField.split(' ').includes(mode));
  }
}

function renderSalesUnitOptions(form = admin$('#sales-filters')) {
  const select = form?.elements.namedItem('unit');
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">Todas as lojas</option>${adminState.units
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`).join('')}`;
  select.value = adminState.units.some((unit) => unit.id === current) ? current : '';
}

function salesUnitName(unitId) {
  return unitId ? adminState.units.find((unit) => unit.id === unitId)?.nome || 'Loja' : 'Todas as lojas';
}

function salesRankingHtml(report) {
  if (!report.ranking.length) {
    return '<p class="py-6 text-center text-sm text-bolaria-forest/60">Nenhuma venda aprovada neste período.</p>';
  }
  const top = report.ranking[0].quantity || 1;
  return `<ol class="divide-y divide-bolaria-sage/15">${report.ranking.map((entry, index) => `
    <li class="py-3">
      <div class="flex items-center gap-3">
        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${index < 3 ? 'bg-bolaria-gold text-bolaria-oliveDark' : 'bg-bolaria-sageLight text-bolaria-forest'} text-sm font-bold">${index + 1}º</span>
        <div class="min-w-0 flex-1">
          <p class="truncate font-semibold">${escapeAdminHtml(entry.name)}${entry.deleted ? ' <span class="text-xs font-normal text-bolaria-forest/60">(apagado do cardápio)</span>' : ''}</p>
          <div class="mt-1 h-1.5 rounded-full bg-bolaria-sageLight"><div class="h-1.5 rounded-full bg-bolaria-olive" style="width: ${Math.max(4, Math.round((entry.quantity / top) * 100))}%"></div></div>
        </div>
        <div class="shrink-0 text-right">
          <p class="font-bold">${entry.quantity} un.</p>
          <p class="text-xs text-bolaria-forest/70">${formatAdminCurrency(entry.revenueCents)}</p>
        </div>
      </div>
      ${entry.sizes.length ? `<details class="mt-1 pl-11 text-xs text-bolaria-forest/75"><summary class="cursor-pointer select-none">Tamanhos</summary>
        <ul class="mt-1 space-y-0.5">${entry.sizes.map((size) => `<li class="flex justify-between gap-3"><span>${escapeAdminHtml(size.size)}</span><span>${size.quantity} un. · ${formatAdminCurrency(size.revenueCents)}</span></li>`).join('')}</ul>
      </details>` : ''}
    </li>`).join('')}</ol>`;
}

function renderSalesReport(report = adminState.salesReport) {
  if (!report) return;
  admin$('#sales-summary').textContent = `${report.label} · ${salesUnitName(report.unitId)}: ${report.totalQuantity} ${report.totalQuantity === 1 ? 'unidade vendida' : 'unidades vendidas'}, ${formatAdminCurrency(report.totalRevenueCents)} em produtos (sem frete e sem cupons).`;
  admin$('#sales-ranking').innerHTML = salesRankingHtml(report);
  const idle = admin$('#sales-idle');
  idle.classList.toggle('hidden', !report.idle.length);
  admin$('#sales-idle-count').textContent = String(report.idle.length);
  admin$('#sales-idle-list').innerHTML = report.idle.map((entry) => `<li>${escapeAdminHtml(entry.name)}</li>`).join('');
  const since = admin$('#sales-since');
  if (since) {
    const parts = report.resetAt ? brasiliaParts(report.resetAt) : null;
    since.textContent = parts ? `Contando desde ${parts.day}/${parts.month}/${parts.year}, ${parts.hour}:${parts.minute}.` : '';
  }
}

async function loadSalesReport() {
  const form = admin$('#sales-filters');
  if (!form) return;
  renderSalesUnitOptions(form);
  updateSalesFilterFields(form);
  const values = salesFilterValues(form);
  const period = salesPeriod(values);
  const params = new URLSearchParams({ from: period.from, to: period.to });
  if (values.unit) params.set('unit', values.unit);
  const report = await adminRequest(`/api/admin/reports/sales?${params}`);
  adminState.salesReport = { ...report, label: period.label };
  renderSalesReport();
}

/** Abas da planilha: "Mais vendidos" (um produto ou tamanho por linha) e "Parados". */
function salesWorkbookSheets(report) {
  const rows = [];
  report.ranking.forEach((entry, index) => {
    rows.push([index + 1, entry.name, entry.sizes.length ? 'Todos' : '', entry.quantity, entry.revenueCents]);
    for (const size of entry.sizes) rows.push([index + 1, entry.name, size.size, size.quantity, size.revenueCents]);
  });
  return [
    {
      name: 'Mais vendidos',
      columns: [
        { header: 'Posição', width: 9, type: 'int' }, { header: 'Produto', width: 40 }, { header: 'Tamanho', width: 16 },
        { header: 'Quantidade', width: 12, type: 'int' }, { header: 'Receita (sem frete e cupons)', width: 26, type: 'money' },
      ],
      rows,
    },
    {
      name: 'Parados',
      columns: [{ header: 'Produto disponível sem venda no período', width: 48 }],
      rows: report.idle.map((entry) => [entry.name]),
    },
    {
      name: 'Filtro',
      table: false,
      columns: [{ width: 70 }],
      rows: [
        [{ value: 'Mais vendidos · La Bolaria', type: 'title' }],
        [`Período: ${report.label}`],
        [`Loja: ${salesUnitName(report.unitId)}`],
        [`Total: ${report.totalQuantity} unidades`],
      ],
    },
  ];
}

function downloadSalesSheet() {
  const report = adminState.salesReport;
  if (!report) throw new Error('Carregue o relatório antes de baixar.');
  const name = `mais-vendidos-${report.from}${report.to !== report.from ? `-a-${report.to}` : ''}.xlsx`;
  downloadBinaryFile(name, buildXlsx(salesWorkbookSheets(report)));
  showFeedback('Planilha dos mais vendidos baixada.');
}

/** Zera a contagem da loja escolhida (ou de todas), depois de digitar ZERAR. */
async function resetSalesCount() {
  const unitId = salesFilterValues().unit;
  const scope = unitId ? `da loja ${salesUnitName(unitId)}` : 'de TODAS as lojas';
  const typed = window.prompt(`Zerar a contagem dos mais vendidos ${scope}? Todo o histórico de vendas ${scope} some e a contagem recomeça agora.\n\nDica: antes, faça um backup em "Lojas e backup".\n\nPara confirmar, digite ZERAR:`);
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== 'ZERAR') {
    showFeedback('A contagem não foi zerada (a palavra digitada não confere).', true);
    return;
  }
  await adminRequest('/api/admin/reports/sales/reset', { method: 'POST', body: JSON.stringify({ unit: unitId || null }) });
  await loadSalesReport();
  showFeedback(`Contagem ${scope} zerada.`);
}

function setupSalesTab() {
  const form = admin$('#sales-filters');
  if (!form) return;
  const today = brasiliaParts(Date.now());
  form.elements.namedItem('day').value = `${today.year}-${today.month}-${today.day}`;
  form.elements.namedItem('month').value = `${today.year}-${today.month}`;
  form.elements.namedItem('year').value = today.year;
  updateSalesFilterFields(form);
  form.addEventListener('change', () => loadSalesReport().catch((error) => showFeedback(error.message, true)));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    loadSalesReport().catch((error) => showFeedback(error.message, true));
  });
  admin$('#sales-download').addEventListener('click', () => {
    try { downloadSalesSheet(); } catch (error) { showFeedback(error.message, true); }
  });
  admin$('#sales-reset').addEventListener('click', () => resetSalesCount().catch((error) => showFeedback(error.message, true)));
}
