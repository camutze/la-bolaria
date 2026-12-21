// Motor .xlsx da La Bolaria (I20): módulo ESM puro, sem DOM, usado pelo painel (carregado como
// <script type="module"> em pages/admin.html, que expõe as funções no `window`) e pelo Worker
// (`import … from '../public/script/xlsx.mjs'`, base do fechamento automático do I21).
//
// Gera as planilhas do fechamento de caixa e dos Mais vendidos. O ZIP vem de fora (`zip`): no painel,
// o fflate global (script/vendor/fflate.js); no Worker, `zipSync` do pacote fflate com `level: 0`
// (10 ms de CPU no plano grátis).
//
// Segurança: todo texto vai como `inlineStr` (nunca vira fórmula, mesmo começando com "="). Fórmulas
// só as fixas que este arquivo escreve (`SUBTOTAL`/`SUM` em linhas TOTAL), conferidas por `xlsxFormula`.

/* ---------- Estilos ---------- */

// Paleta La Bolaria (tailwind.config.cjs).
export const XLSX_COLORS = Object.freeze({
  oliveDark: '3B4B26', olive: '688048', sage: '96B08A', sageLight: 'E6EDE2', cream: 'FAFBF8', creamWarm: 'F5EAC8',
  gold: 'E3B45A', goldDark: '916E2A', forest: '3D5237', border: 'D3DBCC',
  approved: 'E3F0DA', rejected: 'F8DFDA', cancelled: 'ECECEA', pending: 'FFF3D1',
});

const NUM_FMT = { money: 164, date: 165, percent: 166, int: 3, code: 49, general: 0 };
const FONTS = [
  '<font><sz val="11"/><color rgb="FF3D5237"/><name val="Calibri"/><family val="2"/></font>', // 0 normal
  '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>', // 1 cabeçalho
  '<font><b/><sz val="16"/><color rgb="FF3B4B26"/><name val="Calibri"/><family val="2"/></font>', // 2 título
  '<font><b/><sz val="11"/><color rgb="FF3B4B26"/><name val="Calibri"/><family val="2"/></font>', // 3 negrito
  '<font><i/><sz val="10"/><color rgb="FF6B7562"/><name val="Calibri"/><family val="2"/></font>', // 4 nota
];
const FILL_NAMES = ['none', 'gray125', 'oliveDark', 'sageLight', 'creamWarm', 'cream', 'approved', 'rejected', 'cancelled', 'pending'];
const FILLS = FILL_NAMES.map((name) => (name === 'none' || name === 'gray125'
  ? `<fill><patternFill patternType="${name}"/></fill>`
  : `<fill><patternFill patternType="solid"><fgColor rgb="FF${XLSX_COLORS[name]}"/><bgColor indexed="64"/></patternFill></fill>`));
const BORDER_THIN = `<left style="thin"><color rgb="FF${XLSX_COLORS.border}"/></left><right style="thin"><color rgb="FF${XLSX_COLORS.border}"/></right><top style="thin"><color rgb="FF${XLSX_COLORS.border}"/></top><bottom style="thin"><color rgb="FF${XLSX_COLORS.border}"/></bottom><diagonal/>`;
const BORDERS = [
  '<border><left/><right/><top/><bottom/><diagonal/></border>', // 0 sem borda
  `<border>${BORDER_THIN}</border>`, // 1 fina
  `<border><left style="thin"><color rgb="FF${XLSX_COLORS.border}"/></left><right style="thin"><color rgb="FF${XLSX_COLORS.border}"/></right><top style="medium"><color rgb="FF${XLSX_COLORS.oliveDark}"/></top><bottom style="medium"><color rgb="FF${XLSX_COLORS.oliveDark}"/></bottom><diagonal/></border>`, // 2 linha TOTAL
  `<border><left/><right/><top/><bottom style="thin"><color rgb="FF${XLSX_COLORS.olive}"/></bottom><diagonal/></border>`, // 3 título de seção
];

/** Tipos de dado (formato do número e alinhamento). */
const BASE_TYPES = {
  text: { numFmt: NUM_FMT.general },
  code: { numFmt: NUM_FMT.code },
  wrap: { numFmt: NUM_FMT.general, wrap: true },
  money: { numFmt: NUM_FMT.money },
  int: { numFmt: NUM_FMT.int },
  percent: { numFmt: NUM_FMT.percent },
  date: { numFmt: NUM_FMT.date, horizontal: 'center' },
};
/** Tons de linha nas tabelas: zebra automática, cor suave da situação e a linha TOTAL. */
const TONES = {
  plain: { fill: 'none' },
  zebra: { fill: 'cream' },
  approved: { fill: 'approved' },
  rejected: { fill: 'rejected' },
  cancelled: { fill: 'cancelled' },
  pending: { fill: 'pending' },
  strong: { fill: 'sageLight', font: 3 },
  total: { fill: 'creamWarm', font: 3, border: 2 },
};
export const XLSX_TONES = Object.freeze(Object.keys(TONES));

function xfXml({ numFmt = 0, font = 0, fill = 'none', border = 0, horizontal = '', wrap = false, vertical = 'center' }) {
  const alignment = `<alignment${horizontal ? ` horizontal="${horizontal}"` : ''} vertical="${vertical}"${wrap ? ' wrapText="1"' : ''}/>`;
  return `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${FILL_NAMES.indexOf(fill)}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`;
}

/** Estilos soltos (abas de resumo) e de tabela (`tipo:tom`), com o índice de cada um em `cellXfs`. */
function buildStyles() {
  const entries = [['default', {}]];
  for (const [type, base] of Object.entries(BASE_TYPES)) entries.push([type, { ...base, vertical: base.wrap ? 'top' : 'center' }]);
  entries.push(
    ['header', { font: 1, fill: 'oliveDark', border: 1, horizontal: 'center', wrap: true }],
    ['title', { font: 2 }],
    ['bold', { font: 3 }],
    ['moneyBold', { numFmt: NUM_FMT.money, font: 3 }],
    ['note', { font: 4, wrap: true, vertical: 'top' }],
    ['sectionHeader', { font: 3, fill: 'sageLight', border: 3 }],
  );
  for (const [type, base] of Object.entries(BASE_TYPES)) {
    for (const [tone, look] of Object.entries(TONES)) {
      entries.push([`${type}:${tone}`, { ...base, font: look.font || 0, fill: look.fill, border: look.border || 1, vertical: base.wrap ? 'top' : 'center' }]);
    }
  }
  const index = Object.fromEntries(entries.map(([key], position) => [key, position]));
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts>
<fonts count="${FONTS.length}">${FONTS.join('')}</fonts>
<fills count="${FILLS.length}">${FILLS.join('')}</fills>
<borders count="${BORDERS.length}">${BORDERS.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${entries.length}">${entries.map(([, definition]) => xfXml(definition)).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  return { index, xml };
}

const STYLES = buildStyles();
export const XLSX_STYLE = Object.freeze(STYLES.index);
export const XLSX_STYLES = STYLES.xml;
const FREE_TYPES = new Set(['header', 'title', 'bold', 'moneyBold', 'note', 'sectionHeader']);

/* ---------- Células, abas e arquivo ---------- */

export function xmlEscape(value) {
  return String(value ?? '')
    // Caracteres de controle não são aceitos no XML da planilha.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 0 → "A", 27 → "AB". */
export function xlsxColumnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Data (dia, mês, ano) → número de série do Excel, sem fuso (o dia já vem em Brasília). */
export function xlsxDateSerial(year, month, day) {
  return Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86400000 + 25569;
}

// As únicas fórmulas aceitas: soma de um intervalo de uma coluna (as linhas TOTAL deste arquivo).
const SAFE_FORMULA = /^(?:SUM\(|SUBTOTAL\(109,)[A-Z]{1,3}\d{1,7}:[A-Z]{1,3}\d{1,7}\)$/;

/** Confere a fórmula fixa; qualquer outra coisa é erro de programação (texto de cadastro nunca chega aqui). */
export function xlsxFormula(formula) {
  if (!SAFE_FORMULA.test(String(formula))) throw new Error(`Fórmula não permitida na planilha: ${formula}`);
  return formula;
}

function cellParts(cell) {
  return cell !== null && typeof cell === 'object' && !(cell instanceof Date) && ('value' in cell || 'formula' in cell)
    ? cell
    : { value: cell };
}

function styleIndex(type, tone) {
  if (FREE_TYPES.has(type) || !tone) return XLSX_STYLE[type] ?? 0;
  return XLSX_STYLE[`${BASE_TYPES[type] ? type : 'text'}:${tone}`] ?? 0;
}

/**
 * Célula: valor simples (o tipo vem da coluna) ou { value, type, formula } para mudar o tipo.
 * Tipos: text, code (texto que não vira número, ex.: WhatsApp), wrap, money (centavos → R$), int,
 * percent (fração: 0.25 → 25,0%), date ({ year, month, day }), e os soltos title, bold, moneyBold,
 * note, header e sectionHeader. `tone` (linha de tabela) dá borda, zebra, cor da situação ou TOTAL.
 */
export function xlsxCell(ref, cell, columnType, tone = '') {
  const { value, formula, type = columnType || 'text' } = cellParts(cell);
  const style = styleIndex(type, tone);
  const styled = tone || type === 'sectionHeader' || type === 'header';
  const empty = value === null || value === undefined || value === '';
  if (formula !== undefined) {
    const cached = Number.isFinite(value) ? `<v>${type === 'money' ? value / 100 : value}</v>` : '';
    return `<c r="${ref}" s="${style}"><f>${xlsxFormula(formula)}</f>${cached}</c>`;
  }
  if (empty) return styled ? `<c r="${ref}" s="${style}"/>` : '';
  if (type === 'money' || type === 'moneyBold') {
    return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value / 100}</v></c>` : '';
  }
  if (type === 'int' || type === 'percent') return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : '';
  if (type === 'date') return `<c r="${ref}" s="${style}"><v>${xlsxDateSerial(value.year, value.month, value.day)}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

/** Linha: array de células ou { cells, tone }. */
function rowParts(row) {
  return Array.isArray(row) ? { cells: row, tone: '' } : { cells: row?.cells || [], tone: row?.tone || '' };
}

function numericValue(cell) {
  const { value } = cellParts(cell);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Linha TOTAL de uma tabela: `SUBTOTAL(109, …)` (respeita o filtro do cabeçalho) nas colunas pedidas,
 * com o resultado já calculado para quem lê sem recalcular.
 */
function totalRow(sheet) {
  const { label = 'TOTAL', columns: sumColumns = [], labelColumn = 0 } = sheet.totals;
  const first = 2;
  const last = sheet.rows.length + 1;
  const cells = (sheet.columns || []).map((column, index) => {
    if (index === labelColumn) return { value: label, type: 'text' };
    if (!sumColumns.includes(index)) return '';
    const letter = xlsxColumnName(index);
    const sum = sheet.rows.reduce((total, row) => total + numericValue(rowParts(row).cells[index]), 0);
    return { formula: `SUBTOTAL(109,${letter}${first}:${letter}${last})`, value: sum, type: column.type || 'int' };
  });
  return { cells, tone: 'total' };
}

/** Quantas linhas a aba terá antes do TOTAL (cabeçalho + dados). */
function tableHeight(sheet) {
  return sheet.rows.length + 1;
}

/**
 * Uma aba: { name, columns: [{ header, width, type }], rows, table = true, tabColor, totals, footer, landscape }.
 * Com `table`, a primeira linha é o cabeçalho (fixo ao rolar, com filtro e repetido na impressão),
 * as linhas ganham borda e zebra, e `totals: { columns: [índices] }` acrescenta a linha TOTAL
 * (`footer`: linhas fixas no fim, fora do filtro).
 * Sem `table`, as linhas vão como estão (capa/resumo), sem cabeçalho.
 */
export function xlsxSheetXml(sheet, { selected = false } = {}) {
  const table = sheet.table !== false;
  const columns = sheet.columns || [];
  const header = { cells: columns.map((column) => ({ value: column.header, type: 'header' })), tone: '' };
  const body = sheet.rows.map((row, index) => {
    const parts = rowParts(row);
    return table ? { cells: parts.cells, tone: parts.tone || (index % 2 ? 'zebra' : 'plain') } : parts;
  });
  if (table && sheet.totals && sheet.rows.length) body.push(totalRow(sheet));
  // Rodapé com valores fixos (fora do filtro), quando a soma da coluna não serve.
  if (table) body.push(...(sheet.footer || []).map((row) => ({ ...rowParts(row), tone: rowParts(row).tone || 'total' })));
  const rows = table ? [header, ...body] : body;
  const width = Math.max(columns.length, ...rows.map((row) => row.cells.length), 1);
  const lastColumn = xlsxColumnName(width - 1);
  const sheetData = rows.map((row, rowIndex) => {
    const isHeader = table && rowIndex === 0;
    // Nas tabelas, toda célula até a última coluna ganha borda (inclusive as vazias).
    const cells = Array.from({ length: table ? width : row.cells.length }, (_unused, columnIndex) => xlsxCell(
      `${xlsxColumnName(columnIndex)}${rowIndex + 1}`,
      row.cells[columnIndex] ?? '',
      isHeader ? 'header' : columns[columnIndex]?.type,
      isHeader ? '' : row.tone,
    )).join('');
    return `<row r="${rowIndex + 1}"${isHeader ? ' ht="30" customHeight="1"' : ''}>${cells}</row>`;
  }).join('');
  const tabColor = sheet.tabColor ? `<tabColor rgb="FF${sheet.tabColor}"/>` : '';
  const pane = table ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '';
  const cols = columns.length
    ? `<cols>${columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width || 14}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const filter = table && sheet.rows.length ? `<autoFilter ref="A1:${lastColumn}${tableHeight(sheet)}"/>` : '';
  const landscape = sheet.landscape ?? table;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr>${tabColor}<pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ''}${table ? '' : ' showGridLines="0"'}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/>${cols}<sheetData>${sheetData}</sheetData>${filter}<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;8La Bolaria · &amp;A&amp;R&amp;8Página &amp;P de &amp;N</oddFooter></headerFooter></worksheet>`;
}

export function xlsxSheetName(name) {
  return String(name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Planilha';
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Monta o arquivo .xlsx (Uint8Array) com as abas na ordem dada.
 * `zip`: função zipSync do fflate (no painel, o global; no Worker, passe a importada). `level`: 0 no Worker.
 */
export function buildXlsx(sheets, { zip = globalThis.fflate?.zipSync, level = 6 } = {}) {
  if (typeof zip !== 'function') throw new Error('O gerador de planilhas não carregou. Recarregue a página.');
  const encoder = new TextEncoder();
  const names = sheets.map((sheet) => xlsxSheetName(sheet.name));
  const quoted = (index) => `'${names[index].replace(/'/g, "''")}'`;
  const definedNames = sheets.flatMap((sheet, index) => {
    if (sheet.table === false) return [];
    const lastColumn = xlsxColumnName(Math.max((sheet.columns || []).length, 1) - 1);
    return [
      ...(sheet.rows.length ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${quoted(index)}!$A$1:$${lastColumn}$${tableHeight(sheet)}</definedName>`] : []),
      // Cabeçalho repetido em todas as páginas impressas.
      `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${quoted(index)}!$1:$1</definedName>`,
    ];
  }).join('');
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((name, index) => `<sheet name="${xmlEscape(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': XLSX_STYLES,
  };
  sheets.forEach((sheet, index) => { files[`xl/worksheets/sheet${index + 1}.xml`] = xlsxSheetXml(sheet, { selected: index === 0 }); });
  return zip(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)])), { level });
}

/* ---------- Ajudantes de conteúdo ---------- */

const BRASILIA_DATE_TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** { day, month, year, hour, minute } em Brasília (mesmo resultado de `brasiliaParts` do painel). */
export function sheetDateParts(timestamp) {
  return Object.fromEntries(BRASILIA_DATE_TIME.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
}

const share = (part, total) => (total > 0 ? part / total : 0);
const percent = (value) => ({ value, type: 'percent' });
const int = (value) => ({ value, type: 'int' });
const money = (value) => ({ value, type: 'money' });
const label = (text) => ({ value: text, type: 'bold' });
/** Linha de título de seção da capa, com os títulos das colunas ao lado. */
const section = (text, ...headers) => [{ value: text, type: 'sectionHeader' }, ...[0, 1].map((index) => ({ value: headers[index] ?? '', type: 'sectionHeader' }))];

/* ---------- Fechamento de caixa ---------- */
// Os rótulos abaixo repetem os do painel (orders.js); um teste confere que continuam iguais.

export function sheetOrderStatusLabel(status) {
  return { pending: 'Pendente', approved: 'Aprovado', rejected: 'Rejeitado', cancelled: 'Cancelado' }[status] || 'Status desconhecido';
}

export function sheetOrderProgressLabel(order) {
  if (order.status !== 'approved') return sheetOrderStatusLabel(order.status);
  if (order.progress === 'delivered') {
    const done = order.fulfillment === 'delivery' ? 'Entregue' : 'Retirado';
    return order.progressAuto ? `${done} (baixa automática)` : done;
  }
  return { preparing: 'Em preparo', out_for_delivery: 'Saiu para entrega', ready_for_pickup: 'Pronto para retirar' }[order.progress] || 'Aprovado';
}

export function sheetOrderNumber(order) {
  return order?.number || String(order?.id || '').slice(0, 8);
}

/** Total do pedido: subtotal − cupom + frete (quando já combinado). Igual a `orderTotalCents` do painel. */
export function sheetOrderTotalCents(order) {
  const fee = order.fulfillment === 'delivery' && order.deliveryFeeCents != null ? order.deliveryFeeCents : 0;
  return order.subtotalCents - (order.discountCents || 0) + fee;
}

/**
 * Etapa na planilha do fechamento. "Saiu para entrega" e "Pronto para retirar" fecham como
 * concluídos (decisão do usuário em 15/12/2026), mesmo antes da baixa automática.
 */
export function closingProgressLabel(order) {
  if (order.status !== 'approved') return '';
  if (order.progress === 'out_for_delivery') return 'Concluído (saiu para entrega)';
  if (order.progress === 'ready_for_pickup') return 'Concluído (pronto para retirar)';
  return sheetOrderProgressLabel(order);
}

/** Data agendada do pedido (ex.: "20/12/2026 9h–12h"); vazio quando é "o quanto antes". */
function scheduledLabel(order) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(order.scheduledDate || '');
  if (!match) return '';
  const slot = /^(\d{2})-(\d{2})$/.exec(order.scheduledSlot || '');
  return `${match[3]}/${match[2]}/${match[1]}${slot ? ` ${Number(slot[1])}h–${Number(slot[2])}h` : ''}`;
}

/** "Bolo · Médio" com variantName "Médio" → { product: "Bolo", size: "Médio" }. */
function splitItemName(item) {
  const size = item.variantName || '';
  const suffix = size ? ` · ${size}` : '';
  const product = suffix && item.name.endsWith(suffix) ? item.name.slice(0, -suffix.length) : item.name;
  return { product, size };
}

function promotionSavingsCents(order) {
  return order.items.reduce((sum, item) => sum + (item.listPriceCents ? (item.listPriceCents - item.unitPriceCents) * item.quantity : 0), 0);
}

function formatPhoneForSheet(phone) {
  const digits = String(phone || '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return phone || '';
}

/** Formas de pagamento, na ordem do resumo. Sem `paymentMethod` (antes do I23), vale a modalidade. */
export const PAYMENT_METHODS = Object.freeze([
  { key: 'on_delivery', label: 'Pagamento na entrega' },
  { key: 'on_pickup', label: 'Pagamento na retirada' },
  { key: 'pix', label: 'PIX' },
]);

export function paymentMethodKey(order) {
  if (PAYMENT_METHODS.some((method) => method.key === order.paymentMethod)) return order.paymentMethod;
  return order.fulfillment === 'delivery' ? 'on_delivery' : 'on_pickup';
}

export function paymentMethodLabel(order) {
  const key = paymentMethodKey(order);
  return PAYMENT_METHODS.find((method) => method.key === key).label;
}

/** Situação do pagamento: reembolso e PIX pago têm prioridade; sem isso, vem da situação do pedido. */
export function paymentStatusLabel(order) {
  const refund = { pending: 'Reembolso pendente', refunded: 'Reembolsado', failed: 'Reembolso falhou' }[order.paymentRefundStatus];
  if (refund) return refund;
  if (order.paymentStatus === 'paid' || order.paidAt) return 'Pago';
  if (order.status !== 'approved') return 'Não cobrado';
  const key = paymentMethodKey(order);
  if (key === 'pix') return 'Aguardando PIX';
  return key === 'on_delivery' ? 'Cobrar na entrega' : 'Cobrar na retirada';
}

const STATUS_TONE = { approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', pending: 'pending' };

/** Agrupa pedidos por uma chave: [{ key, orders }] na ordem em que aparecem. */
function groupBy(list, keyOf) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

/**
 * Planilha do fechamento (.xlsx):
 * - Resumo: loja, caixa, contagens com %, valores e quebras por forma de pagamento, modalidade, origem e loja;
 * - Pedidos: um pedido por linha (cor da situação, pagamento, motivo da recusa e TOTAL);
 * - Itens: um produto por linha, com a loja;
 * - Produtos: quanto saiu de cada produto e tamanho nos aprovados (% e preço médio);
 * - Pagamentos: consolidado por forma e situação do pagamento;
 * - Por loja: só quando o fechamento tem mais de uma loja.
 * `cashier` vazio = fechamento automático (I21).
 */
export function closingWorkbookSheets(orders, { cashier = '', closedAt = Date.now() } = {}) {
  const closed = sheetDateParts(closedAt);
  const approved = orders.filter((order) => order.status === 'approved');
  const countStatus = (status) => orders.filter((order) => order.status === status).length;
  const sum = (list, pick) => list.reduce((total, order) => total + (pick(order) || 0), 0);
  const storeNames = [...new Set(orders.map((order) => order.unitName).filter(Boolean))];
  const stores = storeNames.join(', ');
  const fee = (order) => (order.fulfillment === 'delivery' ? order.deliveryFeeCents ?? null : null);
  const approvedTotal = sum(approved, sheetOrderTotalCents);
  const dateOf = (timestamp) => {
    const parts = sheetDateParts(timestamp);
    return { date: { year: parts.year, month: parts.month, day: parts.day }, time: `${parts.hour}:${parts.minute}` };
  };
  const countRow = (text, count) => [text, int(count), percent(share(count, orders.length))];
  const breakdown = (list) => [int(list.length), money(sum(list, sheetOrderTotalCents))];
  const byPayment = groupBy(approved, paymentMethodKey);
  const byUnit = groupBy(orders, (order) => order.unitName || 'Loja');
  const multipleStores = byUnit.size > 1;

  const summary = {
    name: 'Resumo',
    table: false,
    tabColor: XLSX_COLORS.oliveDark,
    columns: [{ width: 46 }, { width: 16 }, { width: 18 }],
    rows: [
      [{ value: ['La Bolaria', stores, 'Fechamento de caixa'].filter(Boolean).join(' — '), type: 'title' }],
      [],
      ['Loja', stores || '—'],
      ['Caixa', cashier || 'Fechamento automático'],
      ['Fechado em', `${closed.day}/${closed.month}/${closed.year} ${closed.hour}:${closed.minute}`],
      [],
      section('Pedidos', 'Quantidade', '% do total'),
      countRow('Total de pedidos', orders.length),
      countRow('Aprovados (entram no caixa)', approved.length),
      countRow('Rejeitados', countStatus('rejected')),
      countRow('Cancelados', countStatus('cancelled')),
      countRow('Agendados (encomendas)', orders.filter((order) => order.scheduledDate).length),
      [],
      section('Valores dos aprovados', 'Valor'),
      ['Produtos (subtotal, já com as promoções)', money(sum(approved, (order) => order.subtotalCents))],
      ['Economia dos clientes com promoções', money(sum(approved, promotionSavingsCents))],
      ['Descontos de cupom', money(sum(approved, (order) => order.discountCents))],
      ['Frete', money(sum(approved, fee))],
      [label('Total aprovado'), { value: approvedTotal, type: 'moneyBold' }],
      ['Ticket médio', money(approved.length ? Math.round(approvedTotal / approved.length) : 0)],
      [],
      section('Forma de pagamento (aprovados)', 'Pedidos', 'Valor'),
      ...PAYMENT_METHODS.map((method) => [method.label, ...breakdown(byPayment.get(method.key) || [])]),
      [],
      section('Modalidade (aprovados)', 'Pedidos', 'Valor'),
      ['Entrega', ...breakdown(approved.filter((order) => order.fulfillment === 'delivery'))],
      ['Retirada', ...breakdown(approved.filter((order) => order.fulfillment !== 'delivery'))],
      [],
      section('Origem (aprovados)', 'Pedidos', 'Valor'),
      ['Site', ...breakdown(approved.filter((order) => order.source !== 'painel'))],
      ['Lançado no painel', ...breakdown(approved.filter((order) => order.source === 'painel'))],
      ...(multipleStores
        ? [[], section('Por loja (aprovados)', 'Pedidos', 'Valor'),
          ...[...byUnit].map(([name, list]) => [name, ...breakdown(list.filter((order) => order.status === 'approved'))])]
        : []),
      [],
      [{ value: `Abas: "Pedidos" (um por linha), "Itens" (um produto por linha), "Produtos" (o que saiu nos aprovados), "Pagamentos"${multipleStores ? ' e "Por loja"' : ''}. Use os filtros do cabeçalho para separar por situação: a linha TOTAL soma só o que estiver visível. Os pedidos desta planilha foram apagados do banco: guarde este arquivo.`, type: 'note' }],
    ],
  };

  const ordersSheet = {
    name: 'Pedidos',
    tabColor: XLSX_COLORS.olive,
    columns: [
      { header: 'Pedido', width: 13, type: 'code' }, { header: 'Data', width: 11, type: 'date' }, { header: 'Hora', width: 7 },
      { header: 'Agendado para', width: 18 }, { header: 'Loja', width: 14 }, { header: 'Cliente', width: 24 },
      { header: 'WhatsApp', width: 16, type: 'code' }, { header: 'Situação', width: 11 }, { header: 'Etapa', width: 26 },
      { header: 'Entra no caixa', width: 10 },
      { header: 'Modalidade', width: 11 }, { header: 'Endereço', width: 30, type: 'wrap' }, { header: 'Itens', width: 42, type: 'wrap' },
      { header: 'Subtotal', width: 12, type: 'money' }, { header: 'Cupom', width: 12 }, { header: 'Desconto do cupom', width: 12, type: 'money' },
      { header: 'Frete', width: 10, type: 'money' }, { header: 'Total', width: 12, type: 'money' },
      { header: 'Forma de pagamento', width: 20 }, { header: 'Status do pagamento', width: 19 }, { header: 'Motivo da recusa', width: 26, type: 'wrap' },
      { header: 'Observações', width: 30, type: 'wrap' }, { header: 'Origem', width: 16 }, { header: 'Motoboy', width: 20 },
    ],
    rows: orders.map((order) => {
      const when = dateOf(order.createdAt);
      return {
        tone: STATUS_TONE[order.status] || '',
        cells: [
          sheetOrderNumber(order),
          { value: when.date, type: 'date' },
          when.time,
          scheduledLabel(order),
          order.unitName,
          order.customerName,
          formatPhoneForSheet(order.customerPhone),
          sheetOrderStatusLabel(order.status),
          closingProgressLabel(order),
          order.status === 'approved' ? 'Sim' : 'Não',
          order.fulfillment === 'delivery' ? 'Entrega' : 'Retirada',
          order.fulfillment === 'delivery' ? order.deliveryAddress : '',
          order.items.map((item) => `${item.quantity}x ${item.name}`).join('\n'),
          order.subtotalCents,
          order.couponCode || '',
          order.discountCents || 0,
          fee(order),
          sheetOrderTotalCents(order),
          paymentMethodLabel(order),
          paymentStatusLabel(order),
          order.rejectionReason || '',
          order.notes || '',
          order.source === 'painel' ? 'Lançado no painel' : 'Site',
          order.courierName || '',
        ],
      };
    }),
    totals: { columns: [13, 15, 16, 17] },
  };

  const itemsSheet = {
    name: 'Itens',
    tabColor: XLSX_COLORS.sage,
    columns: [
      { header: 'Pedido', width: 13, type: 'code' }, { header: 'Data', width: 11, type: 'date' }, { header: 'Loja', width: 14 },
      { header: 'Situação', width: 11 }, { header: 'Cliente', width: 22 }, { header: 'Produto', width: 36 }, { header: 'Tamanho', width: 10 },
      { header: 'Quantidade', width: 11, type: 'int' }, { header: 'Preço unitário', width: 13, type: 'money' },
      { header: 'Preço de tabela', width: 13, type: 'money' }, { header: 'Promoção', width: 20 }, { header: 'Total do item', width: 13, type: 'money' },
    ],
    rows: orders.flatMap((order) => order.items.map((item) => {
      const { product, size } = splitItemName(item);
      return {
        tone: STATUS_TONE[order.status] || '',
        cells: [
          sheetOrderNumber(order), { value: dateOf(order.createdAt).date, type: 'date' }, order.unitName, sheetOrderStatusLabel(order.status),
          order.customerName, product, size, item.quantity, item.unitPriceCents,
          item.listPriceCents ?? null, item.promotion || '', item.lineTotalCents,
        ],
      };
    })),
    totals: { columns: [7, 11] },
  };

  const byProduct = new Map();
  for (const order of approved) {
    for (const item of order.items) {
      const { product, size } = splitItemName(item);
      const key = `${product}|${size}`;
      const entry = byProduct.get(key) || { product, size, quantity: 0, total: 0, orders: new Set() };
      entry.quantity += item.quantity;
      entry.total += item.lineTotalCents || 0;
      entry.orders.add(order.id);
      byProduct.set(key, entry);
    }
  }
  const products = [...byProduct.values()]
    .sort((left, right) => right.quantity - left.quantity || right.total - left.total || left.product.localeCompare(right.product));
  const productUnits = products.reduce((total, entry) => total + entry.quantity, 0);
  const productRevenue = products.reduce((total, entry) => total + entry.total, 0);
  const productsSheet = {
    name: 'Produtos',
    tabColor: XLSX_COLORS.gold,
    columns: [
      { header: 'Produto', width: 36 }, { header: 'Tamanho', width: 10 }, { header: 'Quantidade', width: 11, type: 'int' },
      { header: '% unidades', width: 11, type: 'percent' }, { header: 'Total vendido', width: 14, type: 'money' },
      { header: '% receita', width: 10, type: 'percent' }, { header: 'Preço médio', width: 12, type: 'money' },
      { header: 'Pedidos', width: 9, type: 'int' },
    ],
    rows: products.map((entry) => [
      entry.product, entry.size, entry.quantity, share(entry.quantity, productUnits), entry.total,
      share(entry.total, productRevenue), entry.quantity ? Math.round(entry.total / entry.quantity) : 0, entry.orders.size,
    ]),
    totals: { columns: [2, 4] },
  };

  // Pagamentos: forma × situação do pagamento, de todos os pedidos (o filtro "Entra no caixa" separa).
  const paymentGroups = groupBy(orders, (order) => `${paymentMethodLabel(order)}|${paymentStatusLabel(order)}|${order.status === 'approved' ? 'Sim' : 'Não'}`);
  const paymentsSheet = {
    name: 'Pagamentos',
    tabColor: XLSX_COLORS.goldDark,
    columns: [
      { header: 'Forma de pagamento', width: 22 }, { header: 'Status do pagamento', width: 20 }, { header: 'Entra no caixa', width: 10 },
      { header: 'Pedidos', width: 9, type: 'int' }, { header: 'Valor', width: 14, type: 'money' }, { header: '% do caixa', width: 11, type: 'percent' },
    ],
    rows: [...paymentGroups]
      .sort(([left], [right]) => left.localeCompare(right, 'pt-BR'))
      .map(([key, list]) => {
        const [method, status, counts] = key.split('|');
        const value = sum(list, sheetOrderTotalCents);
        return {
          tone: counts === 'Sim' ? '' : 'cancelled',
          cells: [method, status, counts, list.length, value, counts === 'Sim' ? share(value, approvedTotal) : null],
        };
      }),
    totals: { columns: [3, 4] },
  };

  const sheets = [summary, ordersSheet, itemsSheet, productsSheet, paymentsSheet];
  if (multipleStores) {
    sheets.push({
      name: 'Por loja',
      tabColor: XLSX_COLORS.forest,
      columns: [
        { header: 'Loja', width: 20 }, { header: 'Pedidos', width: 9, type: 'int' }, { header: 'Aprovados', width: 10, type: 'int' },
        { header: '% aprovação', width: 11, type: 'percent' }, { header: 'Rejeitados', width: 10, type: 'int' },
        { header: 'Cancelados', width: 10, type: 'int' }, { header: 'Produtos', width: 13, type: 'money' },
        { header: 'Descontos', width: 12, type: 'money' }, { header: 'Frete', width: 11, type: 'money' },
        { header: 'Total aprovado', width: 14, type: 'money' }, { header: 'Ticket médio', width: 12, type: 'money' },
        { header: '% do caixa', width: 10, type: 'percent' },
      ],
      rows: [...byUnit].map(([name, list]) => {
        const ok = list.filter((order) => order.status === 'approved');
        const total = sum(ok, sheetOrderTotalCents);
        return [
          name, list.length, ok.length, share(ok.length, list.length),
          list.filter((order) => order.status === 'rejected').length, list.filter((order) => order.status === 'cancelled').length,
          sum(ok, (order) => order.subtotalCents), sum(ok, (order) => order.discountCents), sum(ok, fee), total,
          ok.length ? Math.round(total / ok.length) : 0, share(total, approvedTotal),
        ];
      }),
      totals: { columns: [1, 2, 4, 5, 6, 7, 8, 9] },
    });
  }
  const byCourier = groupBy(
    approved.filter((order) => order.fulfillment === 'delivery' && order.courierName),
    (order) => order.courierName,
  );
  if (byCourier.size) {
    sheets.push({
      name: 'Por motoboy',
      tabColor: XLSX_COLORS.oliveDark,
      columns: [
        { header: 'Motoboy', width: 24 },
        { header: 'Entregas feitas', width: 14, type: 'int' },
        { header: 'Frete acumulado', width: 16, type: 'money' },
        { header: 'Total dos pedidos', width: 16, type: 'money' },
      ],
      rows: [...byCourier]
        .sort(([, a], [, b]) => b.length - a.length)
        .map(([name, list]) => [
          name,
          list.length,
          sum(list, fee),
          sum(list, sheetOrderTotalCents),
        ]),
      totals: { columns: [1, 2, 3] },
    });
  }
  return sheets;
}

/* ---------- Mais vendidos ---------- */

export const WEEKDAYS = Object.freeze(['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']);
const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function daysInclusive(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/** Dias do período até hoje (para a média por dia). */
function elapsedDays(report, now) {
  const parts = sheetDateParts(now);
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const lastDay = report.to < today ? report.to : today;
  return lastDay < report.from ? 1 : daysInclusive(report.from, lastDay);
}

/** Vendas por tamanho, de todos os produtos ("Sem tamanho" para quem não tem). */
export function salesBySize(report) {
  const groups = new Map();
  for (const entry of report.ranking) {
    const rows = entry.sizes.length ? entry.sizes : [{ size: 'Sem tamanho', quantity: entry.quantity, revenueCents: entry.revenueCents }];
    for (const row of rows) {
      const group = groups.get(row.size) || { size: row.size, products: 0, quantity: 0, revenueCents: 0 };
      group.products += 1;
      group.quantity += row.quantity;
      group.revenueCents += row.revenueCents;
      groups.set(row.size, group);
    }
  }
  return [...groups.values()].sort((left, right) => right.quantity - left.quantity || right.revenueCents - left.revenueCents);
}

/** Segunda a domingo, na ordem da semana da loja. */
function weekdayRows(report) {
  const byDay = new Map((report.byWeekday || []).map((row) => [row.weekday, row]));
  return [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, quantity: 0, revenueCents: 0, days: 0, ...byDay.get(weekday) }));
}

/**
 * Abas da planilha dos Mais vendidos, a partir do relatório de /api/admin/reports/sales (+ `label`):
 * Resumo (capa), Mais vendidos (produto em destaque e seus tamanhos), Por dia/Por mês, Por categoria,
 * Por loja (só com todas as lojas), Por tamanho, Por dia da semana e Parados.
 */
export function salesWorkbookSheets(report, { now = Date.now() } = {}) {
  const totalQuantity = report.totalQuantity || 0;
  const totalRevenue = report.totalRevenueCents || 0;
  const unitName = report.unitName || (report.unitId ? 'Loja' : 'Todas as lojas');
  const days = elapsedDays(report, now);
  const generated = sheetDateParts(now);
  const weekdays = weekdayRows(report);
  const bestWeekday = report.byWeekday?.length
    ? [...weekdays].sort((left, right) => right.revenueCents - left.revenueCents)[0]
    : null;
  const shareCells = (quantity, revenue) => [quantity, share(quantity, totalQuantity), revenue, share(revenue, totalRevenue)];
  const shareColumns = (first) => [
    first, { header: 'Unidades', width: 11, type: 'int' }, { header: '% unid.', width: 9, type: 'percent' },
    { header: 'Receita', width: 14, type: 'money' }, { header: '% receita', width: 10, type: 'percent' },
  ];
  const average = (revenue, quantity) => (quantity ? Math.round(revenue / quantity) : 0);
  const resetParts = report.resetAt ? sheetDateParts(report.resetAt) : null;

  const cover = {
    name: 'Resumo',
    table: false,
    tabColor: XLSX_COLORS.oliveDark,
    columns: [{ width: 40 }, { width: 34 }],
    rows: [
      [{ value: 'La Bolaria · Mais vendidos', type: 'title' }],
      [],
      ['Período', report.label || `${report.from} a ${report.to}`],
      ['Loja', unitName],
      ['Gerada em', `${generated.day}/${generated.month}/${generated.year} ${generated.hour}:${generated.minute}`],
      ...(resetParts ? [['Contando desde', `${resetParts.day}/${resetParts.month}/${resetParts.year} ${resetParts.hour}:${resetParts.minute}`]] : []),
      [],
      section('Números do período', 'Valor'),
      ['Receita em produtos (sem frete e sem cupons)', money(totalRevenue)],
      ['Unidades vendidas', int(totalQuantity)],
      ['Produtos diferentes vendidos', int(report.ranking.length)],
      [days === 1 ? 'Receita do dia' : `Média de receita por dia (${days} dias)`, money(Math.round(totalRevenue / days))],
      ['Preço médio por unidade', money(average(totalRevenue, totalQuantity))],
      ['Produto campeão', report.ranking[0]?.name || '—'],
      ['Categoria com mais receita', report.byCategory?.[0]?.name || '—'],
      ['Melhor dia da semana (receita)', bestWeekday && bestWeekday.revenueCents ? WEEKDAYS[bestWeekday.weekday] : '—'],
      ['Produtos parados (sem venda)', int(report.idle.length)],
      [],
      [{ value: 'Receita dos pedidos aprovados, sem frete e sem cupons. Encomenda conta no dia agendado. Use os filtros do cabeçalho de cada aba; a linha TOTAL soma só o que estiver visível.', type: 'note' }],
    ],
  };

  const rankingRows = [];
  report.ranking.forEach((entry, index) => {
    const cells = (size, quantity, revenue) => [
      index + 1, entry.name, entry.category || 'Sem categoria', size, ...shareCells(quantity, revenue), average(revenue, quantity),
    ];
    rankingRows.push({ tone: 'strong', cells: cells(entry.sizes.length ? 'Todos' : '', entry.quantity, entry.revenueCents) });
    for (const size of entry.sizes) rankingRows.push({ tone: 'plain', cells: cells(size.size, size.quantity, size.revenueCents) });
  });
  // TOTAL com valores fixos: as linhas de tamanho repetem o produto, então uma soma da coluna contaria duas vezes.
  const rankingFooter = rankingRows.length
    ? [[{ value: 'TOTAL', type: 'text' }, '', '', '', ...shareCells(totalQuantity, totalRevenue), average(totalRevenue, totalQuantity)]]
    : [];
  const ranking = {
    name: 'Mais vendidos',
    tabColor: XLSX_COLORS.olive,
    columns: [
      { header: 'Posição', width: 8, type: 'int' }, { header: 'Produto', width: 36 }, { header: 'Categoria', width: 18 },
      { header: 'Tamanho', width: 14 }, ...shareColumns().slice(1), { header: 'Preço médio', width: 12, type: 'money' },
    ],
    rows: rankingRows,
    footer: rankingFooter,
  };

  const monthly = report.timeline?.unit === 'month';
  const timeline = {
    name: monthly ? 'Por mês' : 'Por dia',
    tabColor: XLSX_COLORS.sage,
    columns: shareColumns(monthly ? { header: 'Mês', width: 12 } : { header: 'Dia', width: 12, type: 'date' }),
    rows: (report.timeline?.rows || []).map((row) => {
      const [year, month, day] = row.key.split('-');
      const key = monthly ? `${MONTH_NAMES[Number(month) - 1]}/${year}` : { year, month, day };
      return [key, ...shareCells(row.quantity, row.revenueCents)];
    }),
    totals: { columns: [1, 3] },
  };

  const groupSheet = (name, header, rows, tabColor) => ({
    name,
    tabColor,
    columns: [...shareColumns({ header, width: 24 }), { header: 'Preço médio', width: 12, type: 'money' }],
    rows: rows.map((row) => [row.name, ...shareCells(row.quantity, row.revenueCents), average(row.revenueCents, row.quantity)]),
    totals: { columns: [1, 3] },
  });

  const sheets = [cover, ranking, timeline, groupSheet('Por categoria', 'Categoria', report.byCategory || [], XLSX_COLORS.gold)];
  if (!report.unitId) sheets.push(groupSheet('Por loja', 'Loja', report.byUnit || [], XLSX_COLORS.forest));
  sheets.push({
    name: 'Por tamanho',
    tabColor: XLSX_COLORS.goldDark,
    columns: [...shareColumns({ header: 'Tamanho', width: 18 }), { header: 'Produtos', width: 10, type: 'int' }, { header: 'Preço médio', width: 12, type: 'money' }],
    rows: salesBySize(report).map((row) => [row.size, ...shareCells(row.quantity, row.revenueCents), row.products, average(row.revenueCents, row.quantity)]),
    totals: { columns: [1, 3] },
  });
  if (report.byWeekday) {
    sheets.push({
      name: 'Por dia da semana',
      tabColor: XLSX_COLORS.sage,
      columns: [...shareColumns({ header: 'Dia da semana', width: 16 }), { header: 'Dias com venda', width: 12, type: 'int' }, { header: 'Média por dia com venda', width: 16, type: 'money' }],
      rows: weekdays.map((row) => [WEEKDAYS[row.weekday], ...shareCells(row.quantity, row.revenueCents), row.days, row.days ? Math.round(row.revenueCents / row.days) : 0]),
      totals: { columns: [1, 3, 5] },
    });
  }
  sheets.push({
    name: 'Parados',
    tabColor: XLSX_COLORS.cancelled,
    columns: [{ header: 'Produto disponível sem venda no período', width: 44 }, { header: 'Categoria', width: 20 }, { header: 'Preço (a partir de)', width: 16, type: 'money' }],
    rows: report.idle.map((entry) => [entry.name, entry.category || 'Sem categoria', Number.isFinite(entry.priceCents) ? entry.priceCents : null]),
  });
  return sheets;
}

// No painel (carregado como módulo), as funções ficam no `window` para os scripts clássicos.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  Object.assign(window, { buildXlsx, closingWorkbookSheets, salesWorkbookSheets });
}
