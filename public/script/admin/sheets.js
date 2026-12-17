// Painel · planilhas: grava .xlsx (fechamento de caixa e cardápio) e lê .xlsx ou .csv (importar cardápio).
// O ZIP do .xlsx usa o fflate (script/vendor/fflate.js, global `fflate`). Sem dependência de DOM: os testes
// rodam estas funções em `vm`.

const XLSX_STYLE = {
  text: 0, header: 1, money: 2, date: 3, int: 4, wrap: 5, title: 6, bold: 7, moneyBold: 8, code: 9, note: 10,
  // Colunas para editar (fundo amarelo claro, cabeçalho dourado) e células que não se aplicam ("—" cinza).
  edit: 11, editMoney: 12, editInt: 13, muted: 14, headerEdit: 15,
};
const XLSX_EDIT_TYPES = { money: 'editMoney', int: 'editInt' };

const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="15"/><color rgb="FF3B4B26"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="10"/><color rgb="FF6B7562"/><name val="Calibri"/><family val="2"/></font><font><sz val="11"/><color rgb="FFA3A39C"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF3B4B26"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF6D5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2EE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3B45A"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFE8D9A8"/></left><right style="thin"><color rgb="FFE8D9A8"/></right><top style="thin"><color rgb="FFE8D9A8"/></top><bottom style="thin"><color rgb="FFE8D9A8"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="16">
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
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="1" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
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
 * date ({ year, month, day }), title, bold, moneyBold, note, header, muted ("—" cinza) e, nas colunas
 * `editable`, edit, editMoney e editInt (fundo amarelo, inclusive na célula vazia).
 */
function xlsxCell(ref, cell, columnType, editable = false) {
  const custom = cell !== null && typeof cell === 'object' && !(cell instanceof Date) && 'value' in cell;
  const baseType = columnType || 'text';
  const { value, type = editable ? (XLSX_EDIT_TYPES[baseType] || 'edit') : baseType } = custom ? cell : { value: cell };
  const style = XLSX_STYLE[type] ?? 0;
  if (value === null || value === undefined || value === '') return editable && !custom ? `<c r="${ref}" s="${style}"/>` : '';
  if (type === 'editMoney') return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value / 100}</v></c>` : '';
  if (type === 'editInt') return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : '';
  if (type === 'money' || type === 'moneyBold') {
    return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value / 100}</v></c>` : '';
  }
  if (type === 'int') return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : '';
  if (type === 'date') return `<c r="${ref}" s="${style}"><v>${xlsxDateSerial(value.year, value.month, value.day)}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

/**
 * Uma aba: { name, columns: [{ header, width, type, editable, options }], rows: [[célula, …]], table = true }.
 * Com `table`, a primeira linha é o cabeçalho (fixo ao rolar e com filtro). Sem `table`, as linhas
 * vão como estão (aba de resumo ou de instruções), sem cabeçalho. `editable` pinta a coluna (e o
 * cabeçalho) para mostrar o que dá para mudar; `options` vira uma lista de escolha em cada célula.
 */
function xlsxSheetXml(sheet, { selected = false } = {}) {
  const table = sheet.table !== false;
  const columns = sheet.columns || [];
  const rows = table ? [columns.map((column) => ({ value: column.header, type: column.editable ? 'headerEdit' : 'header' })), ...sheet.rows] : sheet.rows;
  const lastColumn = xlsxColumnName(Math.max(columns.length, ...rows.map((row) => row.length), 1) - 1);
  const sheetData = rows.map((row, rowIndex) => {
    const header = table && rowIndex === 0;
    const width = header ? row.length : Math.max(row.length, columns.length);
    const cells = Array.from({ length: width }, (_, columnIndex) => xlsxCell(
      `${xlsxColumnName(columnIndex)}${rowIndex + 1}`, row[columnIndex], columns[columnIndex]?.type, !header && columns[columnIndex]?.editable === true,
    )).join('');
    return `<row r="${rowIndex + 1}"${table && rowIndex === 0 ? ' ht="20" customHeight="1"' : ''}>${cells}</row>`;
  }).join('');
  const pane = table ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
  const cols = columns.length
    ? `<cols>${columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width || 14}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const filter = table && sheet.rows.length ? `<autoFilter ref="A1:${lastColumn}${rows.length}"/>` : '';
  const lists = table && sheet.rows.length ? columns
    .map((column, index) => (column.options?.length
      ? `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Opção inválida" error="Escolha uma das opções da lista." sqref="${xlsxColumnName(index)}2:${xlsxColumnName(index)}${rows.length}"><formula1>"${xmlEscape(column.options.join(','))}"</formula1></dataValidation>`
      : ''))
    .filter(Boolean) : [];
  const validations = lists.length ? `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetData}</sheetData>${filter}${validations}</worksheet>`;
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

/* ---------- Leitura ---------- */
function xmlUnescape(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function xmlAttribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return match ? xmlUnescape(match[1]) : null;
}

/** Todo o texto dos <t> de um trecho (texto com formatação vem em vários <r><t>). */
function xmlTexts(fragment) {
  return [...fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => xmlUnescape(match[1])).join('');
}

function xlsxColumnIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  return [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

/**
 * Lê um .xlsx (Excel, Google Planilhas, LibreOffice) e devolve as abas: [{ name, rows: [[valor]] }].
 * Números chegam como number; o resto, como texto. Fórmulas valem o último resultado salvo.
 */
function readXlsx(bytes, unzip = globalThis.fflate?.unzipSync) {
  if (typeof unzip !== 'function') throw new Error('O leitor de planilhas não carregou. Recarregue a página.');
  let files;
  try {
    files = unzip(bytes);
  } catch {
    throw new Error('Não foi possível abrir a planilha. Salve como .xlsx ou .csv e tente de novo.');
  }
  const decoder = new TextDecoder();
  const text = (path) => (files[path] ? decoder.decode(files[path]) : '');
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('Este arquivo não é uma planilha do Excel (.xlsx).');
  const rels = Object.fromEntries([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)\/?>/g)]
    .map(([, attributes]) => [xmlAttribute(attributes, 'Id'), xmlAttribute(attributes, 'Target')]));
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => xmlTexts(match[1]));
  return [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].map(([, attributes]) => {
    const target = rels[xmlAttribute(attributes, 'r:id')] || '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const rows = [];
    for (const [, rowAttributes, rowXml] of text(path).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowIndex = Number(xmlAttribute(rowAttributes, 'r')) - 1;
      const row = [];
      for (const [, cellAttributes, cellXml = ''] of (rowXml || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = xmlAttribute(cellAttributes, 'r') || '';
        const type = xmlAttribute(cellAttributes, 't') || 'n';
        const raw = /<v>([\s\S]*?)<\/v>/.exec(cellXml)?.[1];
        let value = '';
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'inlineStr') value = xmlTexts(cellXml);
        else if (type === 'str' || type === 'e') value = raw === undefined ? '' : xmlUnescape(raw);
        else if (type === 'b') value = raw === '1' ? 'Sim' : 'Não';
        else value = raw === undefined || raw === '' ? '' : Number(raw);
        row[ref ? xlsxColumnIndex(ref) : row.length] = value;
      }
      rows[Number.isInteger(rowIndex) && rowIndex >= 0 ? rowIndex : rows.length] = Array.from(row, (value) => value ?? '');
    }
    return { name: xmlAttribute(attributes, 'name') || '', rows: Array.from(rows, (row) => row || []) };
  });
}

/** Texto de um .csv: UTF-8 (com ou sem BOM) ou, se não for, Windows-1252 (Excel antigo). */
function decodeCsvBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Lê CSV com `;`, `,` ou tabulação (o separador mais frequente da primeira linha) e aspas. */
function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const counts = [';', ',', '\t'].map((separator) => [separator, firstLine.split(separator).length]);
  const separator = counts.sort((left, right) => right[1] - left[1])[0][0];
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) { row.push(field); field = ''; } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Arquivo escolhido (.xlsx ou .csv) → linhas da primeira aba que tiver conteúdo. */
async function readSpreadsheetFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": .xlsx é um ZIP
  if (isZip) return readXlsx(bytes);
  if (/\.(xls|ods|numbers)$/i.test(file.name)) {
    throw new Error('Formato não aceito. Salve a planilha como .xlsx (Excel) ou .csv e tente de novo.');
  }
  return [{ name: file.name, rows: parseCsv(decodeCsvBytes(bytes)) }];
}
