// Mais vendidos no Google Planilhas (I12): o painel pede a sincronização com o período e a loja da tela;
// o Worker refaz o relatório (o mesmo da aba Vendas, cloudflare/sales.mjs) e reescreve a planilha
// "La Bolaria · Mais vendidos", com abas de dados e 4 gráficos. Só do sistema para o Google: nada volta.
//
// São dois arquivos, na pasta "La Bolaria · Planilhas" (criada pelo site; o escopo drive.file só enxerga
// o que o site criou): a atual e a "(anterior)". Sincronizar escreve na anterior, que passa a ser a atual
// (os nomes trocam); "Voltar à anterior" só troca os nomes. Na primeira vez, as duas ficam iguais.
// Ids e o que cada uma mostra ficam em admin_settings (SALES_SHEETS_KEY). Arquivo apagado no Drive é recriado.
//
// Cada sincronização: renovar o acesso, conferir os dois arquivos, ler as abas da planilha de destino,
// um batchUpdate (abas novas, dados, formatos e gráficos; as abas antigas saem no mesmo pedido) e
// renomear a outra: 6 subrequisições (9 na primeira vez).
import { DRIVE_FILES_URL, googleErrorResponse, requireDrive } from './drive-backup.mjs';
import { ensureChildFolder } from './drive-closing.mjs';
import { googleAccessToken, googleApi, GoogleApiError, readGoogleConnection } from './google.mjs';
import { NO_STORE, readJson, responseJson } from './http.mjs';
import { loadSalesReport, salesQuery } from './sales.mjs';
import { brasiliaToday } from './schedule.mjs';

export const SALES_SHEETS_KEY = 'google_sheets_sales';
export const SHEETS_FOLDER_NAME = 'La Bolaria · Planilhas';
export const SALES_SHEET_TITLE = 'La Bolaria · Mais vendidos';
export const SALES_PREVIOUS_TITLE = 'La Bolaria · Mais vendidos (anterior)';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const MAX_LABEL = 80;

/* ---------- Cores e células ---------- */

const hex = (value) => {
  const n = Number.parseInt(value.slice(1), 16);
  return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
};
// As cores da marca (tailwind.config.cjs).
export const COLORS = Object.freeze({
  olive: hex('#688048'), oliveDark: hex('#3B4B26'), gold: hex('#E3B45A'), goldDark: hex('#916E2A'),
  sage: hex('#96B08A'), sageLight: hex('#E6EDE2'), forest: hex('#3D5237'), cream: hex('#FAFBF8'),
  creamWarm: hex('#F5EAC8'), white: hex('#FFFFFF'),
});
const color = (rgb) => ({ rgbColor: rgb });
const FORMATS = Object.freeze({
  money: { numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' } },
  int: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } },
  percent: { numberFormat: { type: 'PERCENT', pattern: '0.0%' } },
  text: {},
});

/** Célula: texto sempre como texto (o Google não executa nada vindo do cadastro), número como número. */
export function cell(value, format = {}) {
  const userEnteredValue = typeof value === 'number' && Number.isFinite(value)
    ? { numberValue: value }
    : { stringValue: String(value ?? '') };
  return { userEnteredValue, userEnteredFormat: format };
}

const reais = (cents) => Math.round(Number(cents) || 0) / 100;
const share = (part, total) => (total > 0 ? part / total : 0);
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "05/12" (dia) ou "dez/26" (mês). */
export function timelineLabel(key) {
  const [year, month, day] = key.split('-');
  return day ? `${day}/${month}` : `${MONTHS[Number(month) - 1]}/${year.slice(2)}`;
}

function daysInclusive(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/* ---------- Conteúdo: abas de dados ---------- */

/**
 * Abas da planilha a partir do relatório: [{ key, name, columns: [{ header, width, type }], rows }].
 * "Por loja" só com todas as lojas; com uma loja, o 4º gráfico usa os tamanhos.
 */
export function salesSheetTables(report) {
  const total = report.totalRevenueCents;
  const sizes = report.ranking
    .flatMap((entry) => entry.sizes.map((size) => ({ ...size, name: entry.name })))
    .sort((left, right) => right.quantity - left.quantity || right.revenueCents - left.revenueCents);
  const tables = [
    {
      key: 'ranking',
      name: 'Ranking',
      columns: [
        { header: 'Posição', width: 80, type: 'int' }, { header: 'Produto', width: 300 }, { header: 'Categoria', width: 170 },
        { header: 'Unidades', width: 100, type: 'int' }, { header: 'Receita', width: 120, type: 'money' },
        { header: '% da receita', width: 110, type: 'percent' },
      ],
      rows: report.ranking.map((entry, index) => [index + 1, entry.name, entry.category || 'Sem categoria',
        entry.quantity, reais(entry.revenueCents), share(entry.revenueCents, total)]),
    },
    {
      key: 'sizes',
      name: 'Tamanhos',
      columns: [
        { header: 'Produto · Tamanho', width: 320 }, { header: 'Produto', width: 260 }, { header: 'Tamanho', width: 120 },
        { header: 'Unidades', width: 100, type: 'int' }, { header: 'Receita', width: 120, type: 'money' },
      ],
      rows: sizes.map((size) => [`${size.name} · ${size.size}`, size.name, size.size, size.quantity, reais(size.revenueCents)]),
    },
    {
      key: 'timeline',
      name: report.timeline.unit === 'month' ? 'Por mês' : 'Por dia',
      columns: [
        { header: report.timeline.unit === 'month' ? 'Mês' : 'Dia', width: 90 },
        { header: 'Unidades', width: 100, type: 'int' }, { header: 'Receita', width: 120, type: 'money' },
      ],
      rows: report.timeline.rows.map((row) => [timelineLabel(row.key), row.quantity, reais(row.revenueCents)]),
    },
    {
      key: 'categories',
      name: 'Por categoria',
      columns: [
        { header: 'Categoria', width: 220 }, { header: 'Unidades', width: 100, type: 'int' },
        { header: 'Receita', width: 120, type: 'money' }, { header: '% da receita', width: 110, type: 'percent' },
      ],
      rows: report.byCategory.map((row) => [row.name, row.quantity, reais(row.revenueCents), share(row.revenueCents, total)]),
    },
  ];
  if (!report.unitId) {
    tables.push({
      key: 'units',
      name: 'Por loja',
      columns: [
        { header: 'Loja', width: 220 }, { header: 'Unidades', width: 100, type: 'int' },
        { header: 'Receita', width: 120, type: 'money' }, { header: '% da receita', width: 110, type: 'percent' },
      ],
      rows: report.byUnit.map((row) => [row.name, row.quantity, reais(row.revenueCents), share(row.revenueCents, total)]),
    });
  }
  if (report.byWeekday) {
    const byDay = new Map(report.byWeekday.map((row) => [row.weekday, row]));
    tables.push({
      key: 'weekdays',
      name: 'Por dia da semana',
      columns: [
        { header: 'Dia da semana', width: 140 }, { header: 'Unidades', width: 100, type: 'int' },
        { header: 'Receita', width: 120, type: 'money' }, { header: '% da receita', width: 110, type: 'percent' },
        { header: 'Dias com venda', width: 120, type: 'int' },
      ],
      // Segunda a domingo, como na semana da loja.
      rows: [1, 2, 3, 4, 5, 6, 0].map((weekday) => {
        const row = byDay.get(weekday) || { quantity: 0, revenueCents: 0, days: 0 };
        return [WEEKDAYS[weekday], row.quantity, reais(row.revenueCents), share(row.revenueCents, total), row.days];
      }),
    });
  }
  tables.push({
    key: 'idle',
    name: 'Parados no período',
    columns: [
      { header: 'Produto do cardápio sem venda no período', width: 380 }, { header: 'Categoria', width: 170 },
      { header: 'Preço (a partir de)', width: 140, type: 'money' },
    ],
    rows: report.idle.map((entry) => [entry.name, entry.category || 'Sem categoria',
      Number.isFinite(entry.priceCents) ? reais(entry.priceCents) : '']),
  });
  return tables;
}

/** Números do topo do Painel. */
export function salesHighlights(report, now = Date.now()) {
  const today = brasiliaToday(now).date;
  const lastDay = report.to < today ? report.to : today;
  const days = lastDay < report.from ? 1 : daysInclusive(report.from, lastDay);
  return [
    { label: 'Receita', value: reais(report.totalRevenueCents), type: 'money' },
    { label: 'Unidades vendidas', value: report.totalQuantity, type: 'int' },
    { label: 'Produtos diferentes', value: report.ranking.length, type: 'int' },
    { label: days === 1 ? 'Receita do dia' : `Média por dia (${days} dias)`, value: reais(report.totalRevenueCents / days), type: 'money' },
    { label: 'Mais vendido', value: report.ranking[0]?.name || '—', type: 'text' },
  ];
}

/* ---------- Pedidos do batchUpdate ---------- */

const gridRange = (sheetId, startRow, endRow, startColumn, endColumn) => ({
  sheetId, startRowIndex: startRow, endRowIndex: endRow, startColumnIndex: startColumn, endColumnIndex: endColumn,
});
const source = (...args) => ({ sourceRange: { sources: [gridRange(...args)] } });
const textFormat = (extra = {}) => ({ fontFamily: 'Lato', ...extra });
const titleFormat = { bold: true, fontSize: 14, foregroundColorStyle: color(COLORS.oliveDark) };
// Painel com 10 colunas de 120 px: dois gráficos por linha com 20 px de folga entre eles e 2 linhas
// vazias entre a 1ª e a 2ª fileira (cada linha tem ~21 px).
const CHART_WIDTH = 580;
const CHART_HEIGHT = 360;
const CHART_ROWS = [8, 28];
const CHART_GAP = 20;

function chartPosition(sheetId, row, column) {
  return {
    overlayPosition: {
      anchorCell: { sheetId, rowIndex: row, columnIndex: column },
      offsetXPixels: column ? CHART_GAP : 0,
      widthPixels: CHART_WIDTH,
      heightPixels: CHART_HEIGHT,
    },
  };
}

function basicChart(sheetId, { row, column, title, chartType, legend = 'NO_LEGEND', axis, domain, series, headerCount = 0 }) {
  return {
    addChart: {
      chart: {
        spec: {
          title,
          titleTextFormat: titleFormat,
          fontName: 'Lato',
          backgroundColorStyle: color(COLORS.white),
          basicChart: { chartType, legendPosition: legend, axis, domains: [{ domain }], series, headerCount },
        },
        position: chartPosition(sheetId, row, column),
      },
    },
  };
}

/**
 * Os 4 gráficos do Painel, apontando para as abas de dados (`ids`: chave da aba → sheetId).
 * Gráfico sem dados não é criado (o Google recusa um intervalo vazio).
 */
export function salesCharts(report, tables, ids, panelId) {
  const size = (key) => tables.find((table) => table.key === key)?.rows.length || 0;
  const charts = [];
  const top = Math.min(10, size('ranking'));
  if (top) {
    charts.push(basicChart(panelId, {
      row: CHART_ROWS[0], column: 0, title: 'Top 10 produtos (unidades)', chartType: 'BAR',
      axis: [{ position: 'BOTTOM_AXIS', title: 'Unidades' }],
      domain: source(ids.ranking, 1, top + 1, 1, 2),
      series: [{
        series: source(ids.ranking, 1, top + 1, 3, 4), targetAxis: 'BOTTOM_AXIS', colorStyle: color(COLORS.olive),
        dataLabel: { type: 'DATA', placement: 'OUTSIDE_END', textFormat: textFormat({ bold: true }) },
      }],
    }));
  }
  const points = size('timeline');
  if (report.totalQuantity > 0 && points) {
    const unit = report.timeline.unit === 'month' ? 'mês' : 'dia';
    charts.push(basicChart(panelId, {
      row: CHART_ROWS[0], column: 5, title: `Vendas por ${unit}`, chartType: 'COMBO', legend: 'BOTTOM_LEGEND', headerCount: 1,
      axis: [
        { position: 'BOTTOM_AXIS', title: unit === 'mês' ? 'Mês' : 'Dia' },
        { position: 'LEFT_AXIS', title: 'Receita (R$)' },
        { position: 'RIGHT_AXIS', title: 'Unidades' },
      ],
      domain: source(ids.timeline, 0, points + 1, 0, 1),
      series: [
        { series: source(ids.timeline, 0, points + 1, 1, 2), targetAxis: 'RIGHT_AXIS', type: 'COLUMN', colorStyle: color(COLORS.sage) },
        {
          series: source(ids.timeline, 0, points + 1, 2, 3), targetAxis: 'LEFT_AXIS', type: 'LINE', colorStyle: color(COLORS.goldDark),
          lineStyle: { width: 3 }, pointStyle: { shape: 'CIRCLE', size: 6 },
        },
      ],
    }));
  }
  const slices = size('categories');
  if (slices) {
    charts.push({
      addChart: {
        chart: {
          spec: {
            title: 'Receita por categoria',
            titleTextFormat: titleFormat,
            fontName: 'Lato',
            backgroundColorStyle: color(COLORS.white),
            pieChart: {
              legendPosition: 'LABELED_LEGEND',
              domain: source(ids.categories, 1, slices + 1, 0, 1),
              series: source(ids.categories, 1, slices + 1, 2, 3),
              pieHole: 0.5,
            },
          },
          position: chartPosition(panelId, CHART_ROWS[1], 0),
        },
      },
    });
  }
  if (!report.unitId && size('units')) {
    const units = size('units');
    charts.push(basicChart(panelId, {
      row: CHART_ROWS[1], column: 5, title: 'Receita por loja', chartType: 'COLUMN',
      axis: [{ position: 'BOTTOM_AXIS', title: 'Loja' }, { position: 'LEFT_AXIS', title: 'Receita (R$)' }],
      domain: source(ids.units, 1, units + 1, 0, 1),
      series: [{
        series: source(ids.units, 1, units + 1, 2, 3), targetAxis: 'LEFT_AXIS', colorStyle: color(COLORS.olive),
        dataLabel: { type: 'DATA', placement: 'OUTSIDE_END', textFormat: textFormat({ bold: true }) },
      }],
    }));
  } else if (report.unitId && size('sizes')) {
    const top10 = Math.min(10, size('sizes'));
    charts.push(basicChart(panelId, {
      row: CHART_ROWS[1], column: 5, title: 'Tamanhos mais vendidos (unidades)', chartType: 'BAR',
      axis: [{ position: 'BOTTOM_AXIS', title: 'Unidades' }],
      domain: source(ids.sizes, 1, top10 + 1, 0, 1),
      series: [{
        series: source(ids.sizes, 1, top10 + 1, 3, 4), targetAxis: 'BOTTOM_AXIS', colorStyle: color(COLORS.gold),
        dataLabel: { type: 'DATA', placement: 'OUTSIDE_END', textFormat: textFormat({ bold: true }) },
      }],
    }));
  }
  return charts;
}

function columnWidths(sheetId, widths) {
  return widths.map((pixelSize, index) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 },
      properties: { pixelSize },
      fields: 'pixelSize',
    },
  }));
}

function panelRequests(report, panelId, { title, now }) {
  const highlights = salesHighlights(report, now);
  const { date, hour, minute } = brasiliaToday(now);
  const [year, month, day] = date.split('-');
  const stamp = `${day}/${month}/${year}, ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const plain = (extra = {}) => ({ textFormat: textFormat({ foregroundColorStyle: color(COLORS.forest), ...extra }) });
  const rows = [
    [cell(title, { textFormat: textFormat({ fontFamily: 'Playfair Display', bold: true, fontSize: 22, foregroundColorStyle: color(COLORS.oliveDark) }) })],
    [cell(`${report.label} · ${report.unitName}`, plain({ bold: true, fontSize: 13 }))],
    [cell(`Atualizada em ${stamp} (Brasília). Receita dos pedidos aprovados, sem frete e sem cupons. Encomenda conta no dia agendado.`, plain({ fontSize: 10, italic: true }))],
    [],
    // Cartões: cada um ocupa duas colunas (mesclagem abaixo).
    highlights.flatMap((item) => [cell(item.label, {
      backgroundColorStyle: color(COLORS.creamWarm), padding: { top: 6, left: 10 },
      textFormat: textFormat({ fontSize: 10, foregroundColorStyle: color(COLORS.goldDark), bold: true }),
    }), cell('', { backgroundColorStyle: color(COLORS.creamWarm) })]),
    highlights.flatMap((item) => [cell(item.value, {
      ...FORMATS[item.type], backgroundColorStyle: color(COLORS.creamWarm), padding: { bottom: 8, left: 10 },
      textFormat: textFormat({ fontSize: item.type === 'text' ? 13 : 18, bold: true, foregroundColorStyle: color(COLORS.oliveDark) }),
      wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE',
    }), cell('', { backgroundColorStyle: color(COLORS.creamWarm) })]),
  ];
  const requests = [{
    updateCells: {
      start: { sheetId: panelId, rowIndex: 0, columnIndex: 0 },
      rows: rows.map((values) => ({ values })),
      fields: 'userEnteredValue,userEnteredFormat',
    },
  }];
  requests.push({ mergeCells: { range: gridRange(panelId, 0, 1, 0, 10), mergeType: 'MERGE_ALL' } });
  requests.push({ mergeCells: { range: gridRange(panelId, 2, 3, 0, 10), mergeType: 'MERGE_ALL' } });
  for (let index = 0; index < highlights.length; index += 1) {
    for (const row of [4, 5]) {
      requests.push({ mergeCells: { range: gridRange(panelId, row, row + 1, index * 2, index * 2 + 2), mergeType: 'MERGE_ALL' } });
    }
  }
  requests.push(...columnWidths(panelId, Array(10).fill(120)));
  requests.push({
    updateDimensionProperties: { range: { sheetId: panelId, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 44 }, fields: 'pixelSize' },
  });
  requests.push({
    updateDimensionProperties: { range: { sheetId: panelId, dimension: 'ROWS', startIndex: 5, endIndex: 6 }, properties: { pixelSize: 48 }, fields: 'pixelSize' },
  });
  if (!report.totalQuantity) {
    requests.push({
      updateCells: {
        start: { sheetId: panelId, rowIndex: 7, columnIndex: 0 },
        rows: [{ values: [cell('Nenhuma venda aprovada neste período: os gráficos aparecem quando houver vendas.', plain({ italic: true }))] }],
        fields: 'userEnteredValue,userEnteredFormat',
      },
    });
  }
  return requests;
}

function tableRequests(table, sheetId) {
  const header = table.columns.map((column) => cell(column.header, {
    backgroundColorStyle: color(COLORS.olive), wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE',
    textFormat: textFormat({ bold: true, foregroundColorStyle: color(COLORS.white) }),
  }));
  const body = table.rows.map((row) => row.map((value, index) => cell(value, {
    ...FORMATS[table.columns[index].type || 'text'],
    textFormat: textFormat({ foregroundColorStyle: color(COLORS.forest) }),
  })));
  const height = table.rows.length + 1;
  const width = table.columns.length;
  return [
    {
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: [header, ...body].map((values) => ({ values })),
        fields: 'userEnteredValue,userEnteredFormat',
      },
    },
    ...columnWidths(sheetId, table.columns.map((column) => column.width)),
    {
      addBanding: {
        bandedRange: {
          range: gridRange(sheetId, 0, height, 0, width),
          rowProperties: {
            headerColorStyle: color(COLORS.olive), firstBandColorStyle: color(COLORS.white), secondBandColorStyle: color(COLORS.sageLight),
          },
        },
      },
    },
    { setBasicFilter: { filter: { range: gridRange(sheetId, 0, height, 0, width) } } },
  ];
}

/**
 * Todos os pedidos de um batchUpdate que troca o conteúdo da planilha: renomeia as abas antigas
 * (para os nomes ficarem livres), cria as novas com ids que não existem, preenche, formata,
 * desenha os gráficos e, no fim, apaga as antigas. Um batchUpdate é tudo ou nada.
 */
export function salesSheetRequests(report, { title, existingSheetIds = [], now = Date.now() }) {
  const tables = salesSheetTables(report);
  const base = Math.max(0, ...existingSheetIds) + 1;
  const panelId = base;
  const ids = Object.fromEntries(tables.map((table, index) => [table.key, base + index + 1]));
  const requests = [
    { updateSpreadsheetProperties: { properties: { title, locale: 'pt_BR', timeZone: 'America/Sao_Paulo' }, fields: 'title,locale,timeZone' } },
    ...existingSheetIds.map((sheetId) => ({ updateSheetProperties: { properties: { sheetId, title: `antiga-${sheetId}` }, fields: 'title' } })),
    {
      addSheet: {
        properties: {
          sheetId: panelId, title: 'Painel', index: 0, tabColorStyle: color(COLORS.gold),
          gridProperties: { rowCount: 52, columnCount: 10, hideGridlines: true },
        },
      },
    },
    ...tables.map((table, index) => ({
      addSheet: {
        properties: {
          sheetId: ids[table.key], title: table.name, index: index + 1, tabColorStyle: color(COLORS.sage),
          // Ao menos 2 linhas: o Google recusa congelar todas as linhas de uma aba sem dados.
          gridProperties: { rowCount: Math.max(2, table.rows.length + 1), columnCount: table.columns.length, frozenRowCount: 1 },
        },
      },
    })),
    ...existingSheetIds.map((sheetId) => ({ deleteSheet: { sheetId } })),
    ...panelRequests(report, panelId, { title, now }),
    ...tables.flatMap((table) => tableRequests(table, ids[table.key])),
    ...salesCharts(report, tables, ids, panelId),
  ];
  return requests;
}

/* ---------- Arquivos no Drive ---------- */

export const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

export async function loadSalesSheets(env) {
  const row = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?').bind(SALES_SHEETS_KEY).first();
  try {
    const value = JSON.parse(row?.value || '{}');
    const valid = (item) => (item && typeof item.id === 'string' && item.id ? item : null);
    return { current: valid(value.current), previous: valid(value.previous) };
  } catch {
    return { current: null, previous: null };
  }
}

async function saveSalesSheets(env, state) {
  await env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(SALES_SHEETS_KEY, JSON.stringify(state)).run();
}

/** O que o painel mostra: o que cada planilha tem e o link (sem os ids crus). */
export function salesSheetsStatus(state) {
  const view = (item) => (item ? { url: sheetUrl(item.id), label: item.label, unitName: item.unitName, syncedAt: item.syncedAt } : null);
  return { current: view(state.current), previous: view(state.previous) };
}

/** O arquivo ainda existe (e não está na lixeira)? */
async function fileExists(accessToken, id) {
  try {
    const file = await googleApi(accessToken, `${DRIVE_FILES_URL}/${encodeURIComponent(id)}?fields=id,trashed`);
    return Boolean(file && !file.trashed);
  } catch (error) {
    if (error.status === 404) return false;
    throw error;
  }
}

async function createSpreadsheet(accessToken, folderId, name) {
  const file = await googleApi(accessToken, `${DRIVE_FILES_URL}?fields=id`, {
    method: 'POST',
    json: { name, mimeType: SPREADSHEET_MIME, parents: [folderId], description: 'Mais vendidos do site La Bolaria (sincronizado pelo painel).' },
  });
  return file.id;
}

async function writeSpreadsheet(accessToken, id, report, title, now) {
  const meta = await googleApi(accessToken, `${SHEETS_URL}/${encodeURIComponent(id)}?fields=sheets.properties.sheetId`);
  const existingSheetIds = (meta?.sheets || []).map((sheet) => sheet.properties?.sheetId).filter(Number.isInteger);
  await googleApi(accessToken, `${SHEETS_URL}/${encodeURIComponent(id)}:batchUpdate`, {
    method: 'POST',
    json: { requests: salesSheetRequests(report, { title, existingSheetIds, now }) },
  });
}

async function renameSpreadsheet(accessToken, id, title) {
  await googleApi(accessToken, `${SHEETS_URL}/${encodeURIComponent(id)}:batchUpdate`, {
    method: 'POST',
    json: { requests: [{ updateSpreadsheetProperties: { properties: { title }, fields: 'title' } }] },
  });
}

/**
 * Escreve o relatório na planilha "anterior", que vira a atual; a atual vira a anterior.
 * Sem planilha (1ª vez ou apagada no Drive), cria; sem a outra, cria uma cópia igual.
 */
export async function syncSalesSheet(env, report, { now = Date.now() } = {}) {
  const connection = await readGoogleConnection(env);
  requireDrive(env, connection);
  const accessToken = await googleAccessToken(env, connection);
  const state = await loadSalesSheets(env);
  const [currentOk, previousOk] = await Promise.all([
    state.current ? fileExists(accessToken, state.current.id) : false,
    state.previous ? fileExists(accessToken, state.previous.id) : false,
  ]);
  let folderId = null;
  const create = async (name) => {
    folderId ??= await ensureChildFolder(accessToken, 'root', SHEETS_FOLDER_NAME);
    return createSpreadsheet(accessToken, folderId, name);
  };
  const meta = { label: report.label, unitName: report.unitName, syncedAt: now };
  const targetId = previousOk ? state.previous.id : await create(SALES_SHEET_TITLE);
  await writeSpreadsheet(accessToken, targetId, report, SALES_SHEET_TITLE, now);
  let previous;
  if (currentOk) {
    await renameSpreadsheet(accessToken, state.current.id, SALES_PREVIOUS_TITLE);
    previous = state.current;
  } else {
    // Primeira vez (ou a atual sumiu): a anterior nasce igual à atual.
    const copyId = await create(SALES_PREVIOUS_TITLE);
    await writeSpreadsheet(accessToken, copyId, report, SALES_PREVIOUS_TITLE, now);
    previous = { id: copyId, ...meta };
  }
  const next = { current: { id: targetId, ...meta }, previous };
  await saveSalesSheets(env, next);
  return next;
}

/** "Voltar à anterior": só troca os nomes das duas planilhas (nada do sistema muda). */
export async function swapSalesSheets(env) {
  const connection = await readGoogleConnection(env);
  requireDrive(env, connection);
  const state = await loadSalesSheets(env);
  if (!state.current || !state.previous) throw new GoogleApiError('Sincronize antes: ainda não há planilha anterior.', 409);
  const accessToken = await googleAccessToken(env, connection);
  try {
    await renameSpreadsheet(accessToken, state.previous.id, SALES_SHEET_TITLE);
    await renameSpreadsheet(accessToken, state.current.id, SALES_PREVIOUS_TITLE);
  } catch (error) {
    if (error.status === 404) throw new GoogleApiError('Uma das planilhas foi apagada no Drive. Sincronize de novo para recriá-la.', 409);
    throw error;
  }
  const next = { current: state.previous, previous: state.current };
  await saveSalesSheets(env, next);
  return next;
}

/** A Sheets API ainda não foi ativada no Google Cloud: mensagem que diz o que fazer. */
export function sheetsErrorMessage(error) {
  if (error.status === 403 && /has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(error.message)) {
    return 'A Google Sheets API não está ativada no Google Cloud. Ative-a (veja docs/IMPLANTACAO.md, passo 11) e tente de novo.';
  }
  return error.message;
}

function validLabel(label, query) {
  if (typeof label === 'string' && label.trim() && label.length <= MAX_LABEL) return label.trim();
  const format = (date) => date.split('-').reverse().join('/');
  return query.from === query.to ? format(query.from) : `${format(query.from)} a ${format(query.to)}`;
}

/** Rotas do painel: GET|POST /api/admin/google/sheets/sales e POST /api/admin/google/sheets/sales/swap. */
export async function handleSheetsAdmin(request, env, url, origin) {
  if (!url.pathname.startsWith('/api/admin/google/sheets/sales')) return null;
  if (url.pathname === '/api/admin/google/sheets/sales' && request.method === 'GET') {
    return responseJson(salesSheetsStatus(await loadSalesSheets(env)), 200, origin, NO_STORE);
  }
  const sync = url.pathname === '/api/admin/google/sheets/sales' && request.method === 'POST';
  const swap = url.pathname === '/api/admin/google/sheets/sales/swap' && request.method === 'POST';
  if (!sync && !swap) return null;
  try {
    if (swap) return responseJson(salesSheetsStatus(await swapSalesSheets(env)), 200, origin, NO_STORE);
    const body = await readJson(request);
    const query = salesQuery({ from: body?.from, to: body?.to, unit: body?.unit ?? '' });
    if (query.error) return responseJson({ error: query.error }, 400, origin);
    const report = await loadSalesReport(env, query);
    if (report.unitMissing) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);
    report.label = validLabel(body?.label, query);
    return responseJson(salesSheetsStatus(await syncSalesSheet(env, report)), 200, origin, NO_STORE);
  } catch (error) {
    if (!(error instanceof GoogleApiError)) throw error;
    error.message = sheetsErrorMessage(error);
    return googleErrorResponse(error, origin);
  }
}
