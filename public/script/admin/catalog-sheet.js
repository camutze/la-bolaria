// Painel · planilha do cardápio (aba Cardápio): baixar preço, venda e estoque de hoje em .xlsx, editar no
// Excel ou no Google Planilhas e importar de volta (.xlsx ou .csv). Nada muda antes da revisão "de → para"
// e da confirmação. Linhas que não batem com o cardápio são ignoradas. Aplicação: POST
// /api/admin/catalog/prices { changes, stock }, tudo ou nada.
// Venda (I10, 17/12/2026): Pronta entrega, Só agendado ou Fora do cardápio, por produto e por tamanho.
// Estoque: uma coluna por loja ("Estoque <loja>"); vazio = sem controle; "—" = não se aplica.

const MENU_SHEET_ALL_SIZES = 'Todos os tamanhos';
// Mudança de preço a partir de 30% (ou para R$ 0,00) pede uma confirmação a mais.
const MENU_SHEET_BIG_CHANGE = 0.3;
const MENU_SHEET_NOT_APPLICABLE = '—';
const MENU_SHEET_STOCK_PREFIX = 'Estoque ';

function centsOf(price) {
  return Number.isFinite(price) ? Math.round(price * 100) : null;
}

/** Produtos na ordem das categorias (a mesma do cardápio). */
function menuSheetProducts(products = adminState.products, categories = adminState.categories) {
  const order = new Map(categories.map((category, index) => [category.id, index]));
  return [...products].sort((left, right) => (order.get(left.categoria) ?? 999) - (order.get(right.categoria) ?? 999));
}

function productSoldInUnit(product, unitId) {
  return !Array.isArray(product.lojas) || product.lojas.includes(unitId);
}

/** Estoque de hoje de cada loja, lido na hora (sem o cache do cardápio): Map(loja → Map(chave → quantidade)). */
async function loadMenuSheetStock(units = adminState.units) {
  const entries = await Promise.all(units.map(async (unit) => {
    const data = await adminRequest(`/api/admin/stock?unit=${encodeURIComponent(unit.id)}`);
    return [unit.id, new Map((data.items || []).map((item) => [menuSheetStockKey(item.productId, item.variantId), item.quantity]))];
  }));
  return new Map(entries);
}

function menuSheetStockKey(productId, variantId) {
  return variantId ? `${productId}|${variantId}` : productId;
}

/**
 * Abas da planilha: "Cardápio" (uma linha por produto ou tamanho) e "Como usar". As colunas para
 * editar (Preço, Venda e Estoque de cada loja) vêm em amarelo; a Venda tem a lista das 3 opções.
 */
function menuSheetWorkbook(products = adminState.products, categories = adminState.categories, units = adminState.units, stockByUnit = new Map()) {
  const categoryName = new Map(categories.map((category) => [category.id, category.nome]));
  // "Lojas" é só para leitura: a importação não a usa (as lojas mudam no formulário do produto).
  const unitsOf = (product) => (Array.isArray(product.lojas)
    ? units.filter((unit) => product.lojas.includes(unit.id)).map((unit) => unit.nome).join(', ') || 'Nenhuma'
    : 'Todas');
  const na = { value: MENU_SHEET_NOT_APPLICABLE, type: 'muted' };
  const stockCells = (product, key) => units.map((unit) => {
    if (key === null || !productSoldInUnit(product, unit.id)) return na;
    return stockByUnit.get(unit.id)?.get(key) ?? null;
  });
  const rows = [];
  for (const product of menuSheetProducts(products, categories)) {
    const category = categoryName.get(product.categoria) || '';
    const lojas = unitsOf(product);
    const sizes = product.tamanhos || [];
    if (!sizes.length) {
      rows.push([category, product.nome, '', centsOf(product.preco), saleLabel(saleOf(product)), ...stockCells(product, product.id), product.id, lojas]);
      continue;
    }
    // Produto com tamanhos: a linha "Todos os tamanhos" vale para o produto inteiro (sem preço nem
    // estoque); cada tamanho tem preço, venda e estoque próprios.
    rows.push([category, product.nome, MENU_SHEET_ALL_SIZES, { value: MENU_SHEET_NOT_APPLICABLE, type: 'muted' }, saleLabel(saleOf(product)), ...stockCells(product, null), product.id, lojas]);
    for (const size of sizes) {
      const key = menuSheetStockKey(product.id, size.id);
      rows.push([category, product.nome, size.nome, centsOf(size.preco), saleLabel(saleOf(size)), ...stockCells(product, key), key, lojas]);
    }
  }
  return [
    {
      name: 'Cardápio',
      columns: [
        { header: 'Categoria', width: 20 }, { header: 'Produto', width: 36 }, { header: 'Tamanho', width: 18 },
        { header: 'Preço', width: 12, type: 'money', editable: true },
        { header: 'Venda', width: 18, editable: true, options: SALE_OPTIONS.map(([, label]) => label) },
        ...units.map((unit) => ({ header: `${MENU_SHEET_STOCK_PREFIX}${unit.nome}`, width: Math.max(14, unit.nome.length + 10), type: 'int', editable: true })),
        { header: 'Código (não altere)', width: 40, type: 'code' },
        { header: 'Lojas (só leitura)', width: 26 },
      ],
      rows,
    },
    {
      name: 'Como usar',
      table: false,
      columns: [{ width: 110 }],
      rows: [
        [{ value: 'Planilha do cardápio · La Bolaria', type: 'title' }],
        [],
        ['1. Na aba "Cardápio", mude só as colunas em amarelo: Preço, Venda e o Estoque de cada loja.'],
        ['2. Venda (escolha na lista da célula):'],
        ['   • Pronta entrega: o cliente pede para hoje.'],
        ['   • Só agendado: o cliente escolhe data e horário (sob encomenda).'],
        ['   • Fora do cardápio: não aparece para o cliente.'],
        [`3. Produtos com tamanhos têm uma linha "${MENU_SHEET_ALL_SIZES}": a Venda dela vale para o produto inteiro. Preço, venda e estoque de cada tamanho ficam na linha dele.`],
        ['4. Estoque: quantos há hoje para pronta entrega naquela loja. Vazio = sem controle. 0 = acabou hoje (vira encomenda, ou "Esgotado" se a loja não agenda).'],
        [`   "${MENU_SHEET_NOT_APPLICABLE}" (cinza) quer dizer que não se aplica: o produto não aparece naquela loja, ou é a linha "${MENU_SHEET_ALL_SIZES}".`],
        ['5. Não mude a coluna Código: é ela que liga a linha ao produto. Sem o código, o painel tenta pelo nome do produto e do tamanho.'],
        ['   A coluna Lojas só mostra onde o produto aparece; para mudar, edite o produto no painel.'],
        ['6. Salve como .xlsx (ou .csv) e, no painel, use "Importar planilha" na aba Cardápio.'],
        ['7. O painel mostra o que vai mudar (de → para) antes de aplicar. Linhas que não existem no cardápio são ignoradas.'],
        [],
        [{ value: 'Produtos novos, nomes, fotos, categorias e antecedência continuam sendo cadastrados no painel.', type: 'note' }],
      ],
    },
  ];
}

async function downloadMenuSheet() {
  if (!adminState.products.length) throw new Error('O cardápio ainda não tem produtos.');
  const stock = await loadMenuSheetStock();
  const now = brasiliaParts(Date.now());
  downloadBinaryFile(`cardapio-${now.year}-${now.month}-${now.day}.xlsx`, buildXlsx(menuSheetWorkbook(adminState.products, adminState.categories, adminState.units, stock)));
  showFeedback('Planilha baixada. Mude as colunas em amarelo e use "Importar planilha" para aplicar.');
}

/** "R$ 1.234,56", "22,5", "22.50" ou número → centavos; null se vazio; NaN se inválido. */
function parseSheetPrice(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : NaN;
  let text = String(value).replace(/R\$|\s/gi, '');
  if (!text) return null;
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, ''); // "1.234" = mil e pouco, não 1,23
  if (!/^\d+(\.\d+)?$/.test(text)) return NaN;
  const cents = Math.round(Number(text) * 100);
  return cents <= 10_000_000 ? cents : NaN;
}

/** Sim/Não (e variações) → boolean; null se vazio; undefined se não der para entender. Coluna antiga "Disponível". */
function parseSheetAvailable(value) {
  const text = normalizeText(value);
  if (!text) return null;
  if (['sim', 's', 'yes', 'y', 'x', '1', 'true', 'verdadeiro', 'disponivel'].includes(text)) return true;
  if (['nao', 'n', 'no', '0', 'false', 'falso', 'indisponivel'].includes(text)) return false;
  return undefined;
}

/** Venda → 'ready' | 'scheduled' | 'off'; null se vazio; undefined se não der para entender. */
function parseSheetSale(value) {
  const text = normalizeText(value);
  if (!text) return null;
  if (['pronta entrega', 'pronta', 'pronto', 'hoje'].includes(text)) return 'ready';
  if (['so agendado', 'agendado', 'so agendar', 'sob encomenda', 'encomenda', 'so encomenda'].includes(text)) return 'scheduled';
  if (['fora do cardapio', 'fora', 'oculto', 'escondido'].includes(text)) return 'off';
  return undefined;
}

/** Estoque → número de 0 a 99999; null se vazio (sem controle); 'skip' se "—"; NaN se inválido. */
function parseSheetStock(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 && value <= 99999 ? value : NaN;
  const text = String(value).trim();
  if (!text) return null;
  if (/^[—–-]+$/.test(text)) return 'skip';
  if (!/^\d{1,5}$/.test(text)) return NaN;
  return Number(text);
}

/** Acha a linha de cabeçalho e as colunas (pela palavra, em qualquer ordem). */
function menuSheetColumns(rows) {
  for (let index = 0; index < Math.min(rows.length, 15); index += 1) {
    const headers = rows[index].map(normalizeText);
    const find = (prefix) => headers.findIndex((header) => header.startsWith(prefix));
    const stock = headers.map((header, column) => (header.startsWith(normalizeText(MENU_SHEET_STOCK_PREFIX))
      ? { column, unitName: String(rows[index][column]).trim().slice(MENU_SHEET_STOCK_PREFIX.length).trim() }
      : null)).filter(Boolean);
    const columns = {
      code: find('codigo'), product: find('produto'), size: find('tamanho'), price: find('preco'),
      sale: find('venda'), available: find('disponivel'), stock,
    };
    if ((columns.code >= 0 || columns.product >= 0)
      && (columns.price >= 0 || columns.sale >= 0 || columns.available >= 0 || stock.length)) return { headerIndex: index, columns };
  }
  return null;
}

/** Produto e tamanho de uma linha: pelo código; sem código, pelo nome do produto e do tamanho. */
function menuSheetTarget(row, columns, products) {
  const code = columns.code >= 0 ? String(row[columns.code] ?? '').trim() : '';
  if (code) {
    const [productId, sizeId] = code.split('|');
    const product = products.find((item) => item.id === productId);
    if (!product) return { reason: 'código que não existe no cardápio' };
    if (!sizeId) return { product, size: null };
    const size = (product.tamanhos || []).find((item) => item.id === sizeId);
    return size ? { product, size } : { reason: 'tamanho que não existe mais' };
  }
  const name = columns.product >= 0 ? normalizeText(row[columns.product]) : '';
  if (!name) return { reason: 'sem código e sem nome do produto' };
  const matches = products.filter((item) => normalizeText(item.nome) === name);
  if (matches.length !== 1) return { reason: matches.length ? 'nome de produto repetido no cardápio (use o código)' : 'produto que não existe no cardápio' };
  const [product] = matches;
  const sizeName = columns.size >= 0 ? normalizeText(row[columns.size]) : '';
  if (!sizeName || sizeName === normalizeText(MENU_SHEET_ALL_SIZES)) return { product, size: null };
  const size = (product.tamanhos || []).find((item) => normalizeText(item.nome) === sizeName);
  return size ? { product, size } : { reason: 'tamanho que não existe neste produto' };
}

/**
 * Compara a planilha com o cardápio e o estoque atuais. Devolve { changes, stock, ignored, unchanged }:
 * changes = [{ productId, variantId?, name, size, priceCents?, sale?, available?, oldPriceCents, oldSale, big }]
 *   (`available` só vem da coluna antiga "Disponível");
 * stock = [{ unitId, unitName, productId, variantId?, name, size, oldQuantity, quantity }] (null = sem controle).
 */
function planMenuSheetImport(sheets, products = adminState.products, units = adminState.units, stockByUnit = new Map()) {
  const sheet = sheets.find((item) => menuSheetColumns(item.rows)) || null;
  if (!sheet) throw new Error('Não achei as colunas "Produto" (ou "Código") e "Preço", "Venda" ou "Estoque". Use a planilha baixada pelo painel.');
  const { headerIndex, columns } = menuSheetColumns(sheet.rows);
  const changes = [];
  const stock = [];
  const ignored = [];
  const seen = new Set();
  let unchanged = 0;
  // Colunas de estoque: cada uma de uma loja que existe (pelo nome, sem acento nem caixa).
  const stockColumns = [];
  for (const column of columns.stock) {
    const unit = units.find((item) => normalizeText(item.nome) === normalizeText(column.unitName));
    if (unit) stockColumns.push({ ...column, unit });
    else ignored.push({ line: headerIndex + 1, label: `${MENU_SHEET_STOCK_PREFIX}${column.unitName}`, reason: 'coluna de uma loja que não existe (ignorada)' });
  }
  sheet.rows.slice(headerIndex + 1).forEach((row, offset) => {
    const line = headerIndex + offset + 2;
    if (!row.some((cell) => String(cell ?? '').trim())) return;
    const label = [row[columns.product], row[columns.size]].filter((cell) => String(cell ?? '').trim()).join(' · ') || `linha ${line}`;
    const target = menuSheetTarget(row, columns, products);
    if (!target.product) {
      ignored.push({ line, label, reason: target.reason });
      return;
    }
    const key = `${target.product.id}|${target.size?.id || ''}`;
    if (seen.has(key)) {
      ignored.push({ line, label, reason: 'linha repetida (vale a primeira)' });
      return;
    }
    seen.add(key);
    const hasSizes = (target.product.tamanhos || []).length > 0;
    const allSizesRow = hasSizes && !target.size;
    // Na linha "Todos os tamanhos", o preço não vale (cada tamanho tem o seu).
    const priceCents = columns.price >= 0 && !allSizesRow ? parseSheetPrice(row[columns.price]) : null;
    const sale = columns.sale >= 0 ? parseSheetSale(row[columns.sale]) : null;
    const available = columns.sale < 0 && columns.available >= 0 ? parseSheetAvailable(row[columns.available]) : null;
    if (Number.isNaN(priceCents)) {
      ignored.push({ line, label, reason: `preço "${row[columns.price]}" inválido` });
      return;
    }
    if (sale === undefined) {
      ignored.push({ line, label, reason: `venda "${row[columns.sale]}" (use Pronta entrega, Só agendado ou Fora do cardápio)` });
      return;
    }
    if (available === undefined) {
      ignored.push({ line, label, reason: `disponível "${row[columns.available]}" (use Sim ou Não)` });
      return;
    }
    const rowStock = [];
    for (const column of stockColumns) {
      const quantity = parseSheetStock(row[column.column]);
      if (quantity === 'skip') continue;
      if (Number.isNaN(quantity)) {
        ignored.push({ line, label, reason: `estoque "${row[column.column]}" da ${column.unit.nome} (use um número inteiro ou deixe vazio)` });
        return;
      }
      // Linha "Todos os tamanhos" e produto fora da loja: não se aplica (o estoque é por tamanho e por loja).
      if (allSizesRow || !productSoldInUnit(target.product, column.unit.id)) {
        if (quantity !== null) ignored.push({ line, label, reason: `estoque da ${column.unit.nome} não se aplica aqui (ignorado)` });
        continue;
      }
      const oldQuantity = stockByUnit.get(column.unit.id)?.get(menuSheetStockKey(target.product.id, target.size?.id)) ?? null;
      if (quantity === oldQuantity) continue;
      rowStock.push({
        unitId: column.unit.id, unitName: column.unit.nome, productId: target.product.id,
        ...(target.size ? { variantId: target.size.id } : {}),
        name: target.product.nome, size: target.size?.nome || '', oldQuantity, quantity,
      });
    }

    const current = target.size || target.product;
    const oldPriceCents = allSizesRow ? null : centsOf(current.preco);
    const oldSale = saleOf(current);
    const change = { productId: target.product.id, name: target.product.nome, size: target.size?.nome || (hasSizes ? MENU_SHEET_ALL_SIZES : '') };
    if (target.size) change.variantId = target.size.id;
    if (priceCents !== null && oldPriceCents !== null && priceCents !== oldPriceCents) change.priceCents = priceCents;
    if (sale !== null && sale !== oldSale) change.sale = sale;
    if (available !== null && available !== (current.disponivel !== false)) change.available = available;
    const catalogChanged = change.priceCents !== undefined || change.sale !== undefined || change.available !== undefined;
    stock.push(...rowStock);
    if (!catalogChanged) {
      if (!rowStock.length) unchanged += 1;
      return;
    }
    change.oldPriceCents = oldPriceCents;
    change.oldSale = oldSale;
    change.big = change.priceCents !== undefined
      && (change.priceCents === 0 || !oldPriceCents || Math.abs(change.priceCents - oldPriceCents) / oldPriceCents >= MENU_SHEET_BIG_CHANGE);
    changes.push(change);
  });
  return { changes, stock, ignored, unchanged };
}

function menuSheetPriceChangeHtml(change) {
  if (change.priceCents === undefined) return '<span class="text-bolaria-forest/40">—</span>';
  const delta = change.oldPriceCents ? Math.round(((change.priceCents - change.oldPriceCents) / change.oldPriceCents) * 100) : null;
  const arrow = change.priceCents > change.oldPriceCents ? '↑' : '↓';
  return `<s class="text-bolaria-forest/50">${escapeAdminHtml(formatAdminCurrency(change.oldPriceCents ?? 0))}</s>
    → <strong>${escapeAdminHtml(formatAdminCurrency(change.priceCents))}</strong>
    ${delta !== null ? `<span class="menu-sheet-delta ${change.big ? 'menu-sheet-delta--big' : ''}">${arrow} ${Math.abs(delta)}%</span>` : ''}`;
}

function menuSheetSaleChangeHtml(change) {
  if (change.sale !== undefined) return `${escapeAdminHtml(saleLabel(change.oldSale))} → <strong>${escapeAdminHtml(saleLabel(change.sale))}</strong>`;
  if (change.available !== undefined) return change.available ? '→ <strong>Disponível</strong>' : `→ <strong>${escapeAdminHtml(saleLabel('off'))}</strong>`;
  return '<span class="text-bolaria-forest/40">—</span>';
}

const stockText = (quantity) => (quantity === null ? 'sem controle' : String(quantity));

function renderMenuSheetReview() {
  const box = admin$('#menu-sheet-review');
  if (!box) return;
  const plan = adminState.menuSheetPlan;
  box.classList.toggle('hidden', !plan);
  if (!plan) {
    box.innerHTML = '';
    return;
  }
  const prices = plan.changes.filter((change) => change.priceCents !== undefined).length;
  const sales = plan.changes.filter((change) => change.sale !== undefined || change.available !== undefined).length;
  const stockCount = plan.stock.length;
  const total = plan.changes.length + stockCount;
  const big = plan.changes.filter((change) => change.big).length;
  const rows = plan.changes.map((change) => `
    <tr class="${change.big ? 'menu-sheet-row--big' : ''}">
      <td class="py-1.5 pr-3 font-semibold">${escapeAdminHtml(change.name)}${change.size ? `<span class="block text-xs font-normal text-bolaria-forest/60">${escapeAdminHtml(change.size)}</span>` : ''}</td>
      <td class="py-1.5 pr-3 whitespace-nowrap">${menuSheetPriceChangeHtml(change)}</td>
      <td class="py-1.5 whitespace-nowrap">${menuSheetSaleChangeHtml(change)}</td>
    </tr>`).join('');
  const stockRows = plan.stock.map((item) => `
    <tr>
      <td class="py-1.5 pr-3 font-semibold">${escapeAdminHtml(item.name)}${item.size ? `<span class="block text-xs font-normal text-bolaria-forest/60">${escapeAdminHtml(item.size)}</span>` : ''}</td>
      <td class="py-1.5 pr-3">${escapeAdminHtml(item.unitName)}</td>
      <td class="py-1.5 whitespace-nowrap"><span class="text-bolaria-forest/60">${escapeAdminHtml(stockText(item.oldQuantity))}</span> → <strong>${escapeAdminHtml(stockText(item.quantity))}</strong></td>
    </tr>`).join('');
  box.innerHTML = `
    <div class="menu-sheet-review">
      <p class="font-serif text-xl font-semibold">Confira antes de aplicar</p>
      <p class="mt-1 text-sm text-bolaria-forest/70">Arquivo: ${escapeAdminHtml(plan.fileName)}</p>
      <div class="mt-3 flex flex-wrap gap-2 text-xs font-bold">
        <span class="menu-sheet-pill">💲 ${prices} ${prices === 1 ? 'preço' : 'preços'}</span>
        <span class="menu-sheet-pill">🛒 ${sales} ${sales === 1 ? 'venda' : 'vendas'}</span>
        <span class="menu-sheet-pill">📦 ${stockCount} ${stockCount === 1 ? 'estoque' : 'estoques'}</span>
        <span class="menu-sheet-pill menu-sheet-pill--muted">${plan.unchanged} sem mudança</span>
        ${plan.ignored.length ? `<span class="menu-sheet-pill menu-sheet-pill--warn">${plan.ignored.length} ${plan.ignored.length === 1 ? 'aviso' : 'avisos'}</span>` : ''}
        ${big ? `<span class="menu-sheet-pill menu-sheet-pill--danger">⚠️ ${big} ${big === 1 ? 'mudança grande' : 'mudanças grandes'} (30% ou mais)</span>` : ''}
      </div>
      ${plan.changes.length ? `
      <div class="mt-3 max-h-80 overflow-auto rounded-2xl bg-white p-3 ring-1 ring-black/5">
        <table class="w-full text-left text-sm">
          <thead class="text-xs uppercase tracking-wider text-bolaria-forest/60"><tr><th class="pb-2 pr-3">Produto</th><th class="pb-2 pr-3">Preço</th><th class="pb-2">Venda</th></tr></thead>
          <tbody class="divide-y divide-bolaria-sage/15">${rows}</tbody>
        </table>
      </div>` : ''}
      ${stockCount ? `
      <div class="mt-3 max-h-80 overflow-auto rounded-2xl bg-white p-3 ring-1 ring-black/5">
        <table class="w-full text-left text-sm">
          <thead class="text-xs uppercase tracking-wider text-bolaria-forest/60"><tr><th class="pb-2 pr-3">Produto</th><th class="pb-2 pr-3">Loja</th><th class="pb-2">Estoque de hoje</th></tr></thead>
          <tbody class="divide-y divide-bolaria-sage/15">${stockRows}</tbody>
        </table>
      </div>` : ''}
      ${total ? '' : '<p class="mt-3 rounded-2xl bg-white p-4 text-sm">Nada para mudar: a planilha está igual ao cardápio.</p>'}
      ${plan.ignored.length ? `
      <details class="mt-3 text-sm">
        <summary class="cursor-pointer font-semibold">Ver avisos (linhas ou células ignoradas)</summary>
        <ul class="mt-2 list-disc space-y-1 pl-5 text-bolaria-forest/75">${plan.ignored.slice(0, 50)
          .map((item) => `<li>Linha ${item.line} (${escapeAdminHtml(item.label)}): ${escapeAdminHtml(item.reason)}</li>`).join('')}
          ${plan.ignored.length > 50 ? `<li>… e mais ${plan.ignored.length - 50}</li>` : ''}</ul>
      </details>` : ''}
      <div class="mt-4 flex flex-wrap gap-2">
        ${total ? `<button type="button" data-menu-sheet-apply class="rounded-full bg-bolaria-olive px-5 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">Aplicar ${total} ${total === 1 ? 'alteração' : 'alterações'}</button>` : ''}
        <button type="button" data-menu-sheet-discard class="rounded-full border border-bolaria-sage px-5 py-2.5 text-sm font-semibold hover:bg-bolaria-sageLight">${total ? 'Descartar' : 'Fechar'}</button>
      </div>
    </div>`;
  box.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

async function importMenuSheet(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) throw new Error('A planilha passa de 5 MB. Use a planilha baixada pelo painel.');
  const [sheets, stock] = await Promise.all([readSpreadsheetFile(file), loadMenuSheetStock()]);
  const plan = planMenuSheetImport(sheets, adminState.products, adminState.units, stock);
  adminState.menuSheetPlan = { ...plan, fileName: file.name };
  renderMenuSheetReview();
}

/** Corpo do POST: a venda vira available + madeToOrder (Fora do cardápio tira também o "só agendado"). */
function menuSheetRequestBody(plan) {
  const changes = plan.changes.map(({ productId, variantId, priceCents, sale, available }) => ({
    productId,
    ...(variantId ? { variantId } : {}),
    ...(priceCents !== undefined ? { priceCents } : {}),
    ...(sale !== undefined ? { available: sale !== 'off', madeToOrder: sale === 'scheduled' } : {}),
    ...(sale === undefined && available !== undefined ? { available } : {}),
  }));
  const stock = plan.stock.map(({ unitId, productId, variantId, quantity }) => ({
    unitId, productId, ...(variantId ? { variantId } : {}), quantity,
  }));
  return { changes, stock };
}

/** Confirmação: sempre um "OK"; com mudança grande de preço, também digitar APLICAR (como ao apagar loja). */
async function applyMenuSheet() {
  const plan = adminState.menuSheetPlan;
  const total = (plan?.changes.length || 0) + (plan?.stock?.length || 0);
  if (!total) return;
  const big = plan.changes.filter((change) => change.big);
  if (!window.confirm(`Aplicar ${total} alteração(ões) no cardápio?\n\nPreço e venda valem para TODAS as lojas; o estoque, para a loja da coluna. Aparece no cardápio em até 1 minuto.`)) return;
  if (big.length) {
    const sample = big.slice(0, 5).map((change) => `• ${change.name}${change.size ? ` (${change.size})` : ''}: ${formatAdminCurrency(change.oldPriceCents ?? 0)} → ${formatAdminCurrency(change.priceCents)}`).join('\n');
    const typed = window.prompt(`Atenção: ${big.length} preço(s) mudam 30% ou mais (ou vão para R$ 0,00):\n${sample}${big.length > 5 ? '\n…' : ''}\n\nPara confirmar, digite APLICAR:`);
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== 'APLICAR') throw new Error('Confirmação incorreta: nada foi alterado.');
  }
  await adminRequest('/api/admin/catalog/prices', { method: 'POST', body: JSON.stringify(menuSheetRequestBody(plan)) });
  adminState.menuSheetPlan = null;
  renderMenuSheetReview();
  await refreshMenu();
  showFeedback(`${total} alteração(ões) aplicada(s) no cardápio.`);
}

/** Liga os eventos (chamado no DOMContentLoaded do main.js). */
function setupMenuSheet() {
  const input = admin$('#menu-sheet-file');
  if (!input) return;
  admin$('#menu-sheet-download').addEventListener('click', (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    downloadMenuSheet().catch((error) => showFeedback(error.message, true)).finally(() => { button.disabled = false; });
  });
  input.addEventListener('change', () => {
    const [file] = input.files;
    importMenuSheet(file).catch((error) => showFeedback(error.message, true)).finally(() => { input.value = ''; });
  });
  admin$('#menu-sheet-review').addEventListener('click', (event) => {
    if (event.target.closest('[data-menu-sheet-discard]')) {
      adminState.menuSheetPlan = null;
      renderMenuSheetReview();
    } else if (event.target.closest('[data-menu-sheet-apply]')) {
      const button = event.target.closest('[data-menu-sheet-apply]');
      button.disabled = true;
      applyMenuSheet().catch((error) => showFeedback(error.message, true)).finally(() => { button.disabled = false; });
    }
  });
}
