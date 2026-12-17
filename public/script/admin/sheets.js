// Painel · planilhas: grava .xlsx (fechamento de caixa e Mais vendidos).
// O ZIP do .xlsx usa o fflate (script/vendor/fflate.js, global `fflate`). Sem dependência de DOM: os testes
// rodam estas funções em `vm`.

const XLSX_STYLE = {
  text: 0, header: 1, money: 2, date: 3, int: 4, wrap: 5, title: 6, bold: 7, moneyBold: 8, code: 9, note: 10,
};

const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="15"/><color rgb="FF3B4B26"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="10"/><color rgb="FF6B7562"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF3B4B26"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function xmlEscape(value) {
  return String(value ?? '')
    // Caracteres de controle não são aceitos no XML da planilha.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 0 → "A", 27 → "AB". */
function xlsxColumnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Data (dia, mês, ano) → número de série do Excel, sem fuso (o dia já vem em Brasília). */
function xlsxDateSerial(year, month, day) {
  return Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86400000 + 25569;
}

/**
 * Célula: valor simples (o tipo vem da coluna) ou { value, type } para mudar o tipo.
 * Tipos: text, code (texto que não vira número, ex.: WhatsApp), wrap, money (centavos → R$), int,
 * date ({ year, month, day }), title, bold, moneyBold, note, header.
 */
function xlsxCell(ref, cell, columnType) {
  const { value, type = columnType || 'text' } = cell !== null && typeof cell === 'object' && !(cell instanceof Date) && 'value' in cell
    ? cell
    : { value: cell };
  if (value === null || value === undefined || value === '') return '';
  const style = XLSX_STYLE[type] ?? 0;
  if (type === 'money' || type === 'moneyBold') {
    return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value / 100}</v></c>` : '';
  }
  if (type === 'int') return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : '';
  if (type === 'date') return `<c r="${ref}" s="${style}"><v>${xlsxDateSerial(value.year, value.month, value.day)}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

/**
 * Uma aba: { name, columns: [{ header, width, type }], rows: [[célula, …]], table = true }.
 * Com `table`, a primeira linha é o cabeçalho (fixo ao rolar e com filtro). Sem `table`, as linhas
 * vão como estão (aba de resumo ou de instruções), sem cabeçalho.
 */
function xlsxSheetXml(sheet, { selected = false } = {}) {
  const table = sheet.table !== false;
  const columns = sheet.columns || [];
  const rows = table ? [columns.map((column) => ({ value: column.header, type: 'header' })), ...sheet.rows] : sheet.rows;
  const lastColumn = xlsxColumnName(Math.max(columns.length, ...rows.map((row) => row.length), 1) - 1);
  const sheetData = rows.map((row, rowIndex) => {
    const cells = row.map((cell, columnIndex) => xlsxCell(`${xlsxColumnName(columnIndex)}${rowIndex + 1}`, cell, columns[columnIndex]?.type)).join('');
    return `<row r="${rowIndex + 1}"${table && rowIndex === 0 ? ' ht="20" customHeight="1"' : ''}>${cells}</row>`;
  }).join('');
  const pane = table ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
  const cols = columns.length
    ? `<cols>${columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width || 14}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const filter = table && sheet.rows.length ? `<autoFilter ref="A1:${lastColumn}${rows.length}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetData}</sheetData>${filter}</worksheet>`;
}

function xlsxSheetName(name) {
  return String(name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Planilha';
}

/** Monta o arquivo .xlsx (Uint8Array) com as abas na ordem dada. */
function buildXlsx(sheets, zip = globalThis.fflate?.zipSync) {
  if (typeof zip !== 'function') throw new Error('O gerador de planilhas não carregou. Recarregue a página.');
  const encoder = new TextEncoder();
  const names = sheets.map((sheet) => xlsxSheetName(sheet.name));
  const filters = sheets
    .map((sheet, index) => (sheet.table !== false && sheet.rows.length
      ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${names[index].replace(/'/g, "''")}'!$A$1:$${xlsxColumnName(Math.max((sheet.columns || []).length, 1) - 1)}$${sheet.rows.length + 1}</definedName>`
      : ''))
    .join('');
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((name, index) => `<sheet name="${xmlEscape(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': XLSX_STYLES,
  };
  sheets.forEach((sheet, index) => { files[`xl/worksheets/sheet${index + 1}.xml`] = xlsxSheetXml(sheet, { selected: index === 0 }); });
  return zip(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)])), { level: 6 });
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function downloadBinaryFile(filename, bytes, type = XLSX_MIME) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
