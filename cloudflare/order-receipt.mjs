// PDF térmico compacto (80 mm) para pedidos aprovados.
// Gera um PDF 1.4 mínimo com as fontes padrão Helvetica e Courier (logo ASCII); o QR code da
// entrega vem da biblioteca qrcode-generator (MIT, sem dependências).
import qrcode from 'qrcode-generator';

const HELVETICA_WIDTH_UNITS = new Map(Object.entries({
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  0: 556, 1: 556, 2: 556, 3: 556, 4: 556, 5: 556, 6: 556, 7: 556, 8: 556, 9: 556,
  ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500,
  K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611,
  U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222,
  k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278,
  u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  '{': 334, '|': 260, '}': 334, '~': 584,
  '–': 556, '—': 1000, '‘': 222, '’': 222, '“': 333,
  '”': 333, '…': 1000, '€': 556,
}));

// Caracteres fora de Latin-1 que existem na WinAnsiEncoding.
const WIN_ANSI_SPECIAL_BYTES = new Map([
  ['€', 128], ['‚', 130], ['ƒ', 131], ['„', 132], ['…', 133],
  ['†', 134], ['‡', 135], ['ˆ', 136], ['‰', 137], ['Š', 138],
  ['‹', 139], ['Œ', 140], ['Ž', 142], ['‘', 145], ['’', 146],
  ['“', 147], ['”', 148], ['•', 149], ['–', 150], ['—', 151],
  ['˜', 152], ['™', 153], ['š', 154], ['›', 155], ['œ', 156],
  ['ž', 158], ['Ÿ', 159],
]);

// Logo em arte ASCII (Courier, largura fixa). Até 42 colunas cabem na bobina de 80 mm.
export const RECEIPT_LOGO = [
  '                 )   )   )',
  '                (_) (_) (_)',
  '                 |   |   |',
  '              .--+---+---+--.',
  '             (~~~~~~~~~~~~~~~)',
  '             |  * * * * * *  |',
  '             (~~~~~~~~~~~~~~~)',
  '             \'---------------\'',
  '',
  '               _       _',
  '              | |     /_\\',
  '              | |__  / _ \\',
  '              |____|/_/ \\_\\',
  ' ___   ___   _       _    ___  ___    _',
  '| _ ) / _ \\ | |     /_\\  | _ \\|_ _|  /_\\',
  '| _ \\| (_) || |__  / _ \\ |   / | |  / _ \\',
  '|___/ \\___/ |____|/_/ \\_\\|_|_\\|___|/_/ \\_\\',
];
const RECEIPT_FOOTER = 'camutze solutions';

function receiptTextWidth(text, fontSize) {
  let units = 0;
  for (const character of text) {
    const base = character.normalize('NFD').replace(/\p{M}/gu, '')[0] || character;
    units += HELVETICA_WIDTH_UNITS.get(character) || HELVETICA_WIDTH_UNITS.get(base) || 556;
  }
  return (units * fontSize) / 1000;
}

/** Quebra o texto em linhas que cabem na largura, partindo palavras longas se necessário. */
export function wrapReceiptText(text, maxWidth, fontSize) {
  const words = String(text).normalize('NFC').trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = '';
  for (const word of words) {
    const pieces = [];
    let piece = '';
    for (const character of word) {
      if (piece && receiptTextWidth(piece + character, fontSize) > maxWidth) {
        pieces.push(piece);
        piece = '';
      }
      piece += character;
    }
    if (piece) pieces.push(piece);
    for (const [index, part] of pieces.entries()) {
      const candidate = line ? `${line} ${part}` : part;
      if (line && receiptTextWidth(candidate, fontSize) > maxWidth) {
        lines.push(line);
        line = part;
      } else {
        line = candidate;
      }
      if (index < pieces.length - 1) {
        lines.push(line);
        line = '';
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function receiptTextHex(text) {
  const bytes = [];
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    const byte = WIN_ANSI_SPECIAL_BYTES.get(character)
      ?? ((codePoint >= 32 && codePoint <= 126) || (codePoint >= 160 && codePoint <= 255) ? codePoint : 63);
    bytes.push(byte.toString(16).padStart(2, '0'));
  }
  return bytes.join('').toUpperCase();
}

function formatReceiptPhone(phone) {
  const digits = String(phone).replace(/\D/g, '');
  const match = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return match ? `+55 (${match[1]}) ${match[2]}-${match[3]}` : phone;
}

const ORDER_NUMBER_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Número legível do pedido: DDMMHHMMSS da criação, no horário de Brasília (ex.: 1212153045).
 * Só para exibição; o `id` (UUID) continua sendo a chave. Dois pedidos no mesmo segundo
 * teriam o mesmo número, o que é aceitável no volume da loja.
 */
export function formatOrderNumber(createdAt) {
  const parts = Object.fromEntries(
    ORDER_NUMBER_PARTS.formatToParts(new Date(createdAt)).map((part) => [part.type, part.value]),
  );
  return `${parts.day}${parts.month}${parts.hour}${parts.minute}${parts.second}`;
}

function formatReceiptDate(timestamp) {
  return new Date(timestamp).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/**
 * Recebe a linha de `orders` (snake_case), `unit_name` e `items` já decodificados
 * e devolve os bytes do PDF.
 */
/**
 * Link de rota do Google Maps só com o destino: o app parte de onde o celular está no
 * momento da leitura, então o motoboy pode ler o QR no meio do trajeto.
 */
export function deliveryRouteUrl(address) {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('destination', address);
  return url.toString();
}

/** Matriz do QR code (true = módulo escuro). Nível M aguenta papel térmico gasto. */
export function qrMatrix(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => qr.isDark(row, col)));
}

export function createOrderReceiptPdf(order) {
  const pageWidth = 226.77; // 80 mm
  const margin = 15;
  const maxTextWidth = pageWidth - margin * 2;
  const lines = [];
  // As larguras medidas são da Helvetica normal; no negrito os dígitos têm a mesma
  // largura e as letras são um pouco mais largas, então 3% basta para alinhar.
  const textWidth = (text, size, bold) => receiptTextWidth(text, size) * (bold ? 1.03 : 1);
  const addText = (text, { size = 9, bold = false, centered = false } = {}) => {
    const width = bold ? maxTextWidth * 0.92 : maxTextWidth;
    for (const line of wrapReceiptText(text, width, size)) {
      lines.push({ text: line, size, bold, centered, height: size + 3 });
    }
  };
  /** Linha separadora: fina, grossa (weight > 1) ou tracejada. */
  const addRule = (weight = 0.5, dashed = false) => lines.push({ rule: true, weight, dashed, height: weight > 1 ? 13 : 11 });
  /** Faixa preta com texto branco centralizado (títulos de seção). */
  const addBar = (text, size = 9) => lines.push({ bar: true, text, size, height: size + 9 });
  /** Texto à esquerda e valor alinhado à direita; o texto quebra antes de encostar no valor. */
  const addRow = (left, right, { size = 9, bold = false } = {}) => {
    const rightWidth = textWidth(right, size, bold);
    const wrapped = wrapReceiptText(left, (maxTextWidth - rightWidth - 8) * (bold ? 0.92 : 1), size);
    wrapped.forEach((text, index) => {
      lines.push({ text, size, bold, height: size + 3, right: index === wrapped.length - 1 ? right : '' });
    });
  };
  const addSpacer = (height) => lines.push({ spacer: true, height });
  const addLogo = (size = 7) => {
    const columns = Math.max(...RECEIPT_LOGO.map((line) => line.length));
    const x = (pageWidth - columns * 0.6 * size) / 2; // Courier: 600/1000 por caractere.
    for (const line of RECEIPT_LOGO) lines.push({ text: line, size, mono: true, x, height: size + 0.5 });
    addSpacer(8);
  };
  const currency = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
  const isDelivery = order.fulfillment === 'delivery';
  const hasFee = isDelivery && order.delivery_fee_cents != null;

  // Cabeçalho: logo, número grande com # e a faixa "PEDIDO APROVADO".
  addLogo();
  addText(`#${formatOrderNumber(order.created_at)}`, { size: 20, bold: true, centered: true });
  addSpacer(3);
  addBar('PEDIDO APROVADO');
  addText(`Feito em ${formatReceiptDate(order.created_at)}`, { size: 8, centered: true });
  addText(`Aprovado em ${formatReceiptDate(order.status_updated_at)}`, { size: 8, centered: true });
  addSpacer(4);

  // Encomenda: para quando é, em destaque (o rótulo vem pronto de orders.mjs, ex.: "sáb 19/12 · 9h–12h").
  if (order.scheduled_label) {
    addBar('AGENDADO', 11);
    addSpacer(3);
    addText(order.scheduled_label.replace(/^\S+/, (weekday) => weekday.toUpperCase()), { size: 13, bold: true, centered: true });
    addSpacer(4);
  }

  // Destino: quem recebe (e onde, na entrega) em letra grande, para o motoboy ou o balcão.
  addBar(isDelivery ? 'ENTREGA' : 'RETIRADA NA LOJA', 11);
  addSpacer(3);
  addText(order.customer_name.toUpperCase(), { size: 15, bold: true });
  if (isDelivery) addText(order.delivery_address, { size: 13, bold: true });
  if (order.customer_phone) addText(`Tel.: ${formatReceiptPhone(order.customer_phone)}`, { size: 11, bold: true });
  if (isDelivery && order.delivery_address) {
    // QR code da rota, ocupando toda a largura útil; a margem da página é a zona de silêncio.
    addSpacer(6);
    addText('APONTE A CÂMERA PARA A ROTA', { size: 9, bold: true, centered: true });
    addSpacer(12); // zona de silêncio acima do QR
    lines.push({ qr: qrMatrix(deliveryRouteUrl(order.delivery_address)), height: maxTextWidth });
    addSpacer(14); // zona de silêncio abaixo do QR
  }
  addRule(2);
  addRow('Loja', order.unit_name, { bold: true });
  addSpacer(4);

  // Itens com o valor alinhado à direita.
  addBar('ITENS');
  addSpacer(3);
  for (const item of order.items) addRow(`${item.quantity}x ${item.name}`, currency(item.lineTotalCents));
  if (order.notes) {
    addRule(0.5, true);
    addText('Observações:', { bold: true });
    addText(order.notes);
  }
  addRule(0.5, true);
  addRow('Subtotal', currency(order.subtotal_cents));
  const discountCents = order.discount_cents || 0;
  // Hífen comum, não "−": a fonte do PDF usa WinAnsi.
  if (discountCents > 0) addRow(`Cupom ${order.coupon_code || ''}`.trim(), `-${currency(discountCents)}`, { bold: true });
  if (isDelivery) addRow('Frete', !hasFee ? 'a combinar' : order.delivery_fee_cents === 0 ? 'GRÁTIS' : currency(order.delivery_fee_cents), { bold: hasFee && order.delivery_fee_cents === 0 });
  addRule(2);
  const totalCents = order.subtotal_cents - discountCents + (hasFee ? order.delivery_fee_cents : 0);
  addRow(isDelivery && !hasFee ? 'TOTAL (sem frete)' : 'TOTAL', currency(totalCents), { size: 13, bold: true });

  // Rodapé.
  addSpacer(12);
  addText('Obrigado pela preferência!', { size: 9, bold: true, centered: true });
  addSpacer(8);
  addText(RECEIPT_FOOTER, { size: 6, centered: true });

  const pageHeight = Math.max(160, 28 + lines.reduce((total, line) => total + line.height, 0));
  const content = [];
  const textOp = (font, size, x, y, text) =>
    `BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm <${receiptTextHex(text)}> Tj ET`;
  let y = pageHeight - 16;
  for (const line of lines) {
    y -= line.height;
    if (line.rule) {
      const ruleY = y + 3;
      const dash = line.dashed ? '[2 2] 0 d ' : '';
      content.push(`q ${line.weight} w ${dash}${margin} ${ruleY.toFixed(2)} m ${pageWidth - margin} ${ruleY.toFixed(2)} l S Q`);
      continue;
    }
    if (line.bar) {
      const barHeight = line.size + 6;
      content.push(`q 0 g ${margin} ${(y + 1).toFixed(2)} ${maxTextWidth.toFixed(2)} ${barHeight.toFixed(2)} re f Q`);
      const x = (pageWidth - textWidth(line.text, line.size, true)) / 2;
      content.push(`q 1 g ${textOp('F2', line.size, x, y + 1 + (barHeight - line.size * 0.72) / 2, line.text)} Q`);
      continue;
    }
    if (line.qr) {
      // Um retângulo por sequência de módulos escuros na linha, para o PDF ficar pequeno.
      const module = maxTextWidth / line.qr.length;
      const rects = [];
      line.qr.forEach((row, rowIndex) => {
        let start = -1;
        row.forEach((dark, col) => {
          if (dark && start < 0) start = col;
          if ((!dark || col === row.length - 1) && start >= 0) {
            const end = dark ? col + 1 : col;
            const top = y + line.height - rowIndex * module;
            rects.push(`${(margin + start * module).toFixed(3)} ${(top - module).toFixed(3)} ${((end - start) * module).toFixed(3)} ${module.toFixed(3)} re`);
            start = -1;
          }
        });
      });
      content.push(`q 0 g ${rects.join(' ')} f Q`);
      continue;
    }
    if (line.spacer || !line.text) continue;
    const font = line.mono ? 'F3' : line.bold ? 'F2' : 'F1';
    const x = line.mono ? line.x
      : line.centered ? (pageWidth - textWidth(line.text, line.size, line.bold)) / 2
        : margin;
    content.push(textOp(font, line.size, x, y, line.text));
    if (line.right) {
      const rightX = pageWidth - margin - textWidth(line.right, line.size, line.bold);
      content.push(textOp(font, line.size, rightX, y, line.right));
    }
  }

  const contentStream = content.join('\n');
  const streamLength = new TextEncoder().encode(contentStream).length;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 7 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${streamLength} >>\nstream\n${contentStream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
  ];
  // O conteúdo é ASCII (texto em hex), então o tamanho da string coincide com os bytes.
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
