// Leitura de .xlsx só para os testes conferirem as planilhas que o painel grava (fechamento de caixa,
// Mais vendidos). O painel não lê planilhas desde o I13 (17/12/2026): saiu a importação do cardápio.
import { unzipSync } from 'fflate';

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
export function readXlsx(bytes, unzip = unzipSync) {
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

