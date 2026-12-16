// Painel · planilha do cardápio (aba Cardápio): baixar preços e disponibilidade em .xlsx, editar no Excel
// ou no Google Planilhas e importar de volta (.xlsx ou .csv). Nada muda antes da revisão "de → para" e da
// confirmação. Linhas que não batem com o cardápio são ignoradas. Aplicação: POST /api/admin/catalog/prices.

const MENU_SHEET_ALL_SIZES = 'Todos os tamanhos';
// Mudança de preço a partir de 30% (ou para R$ 0,00) pede uma confirmação a mais.
const MENU_SHEET_BIG_CHANGE = 0.3;

function centsOf(price) {
  return Number.isFinite(price) ? Math.round(price * 100) : null;
}

/** Produtos na ordem das categorias (a mesma do cardápio). */
function menuSheetProducts(products = adminState.products, categories = adminState.categories) {
  const order = new Map(categories.map((category, index) => [category.id, index]));
  return [...products].sort((left, right) => (order.get(left.categoria) ?? 999) - (order.get(right.categoria) ?? 999));
}

/** Abas da planilha: "Cardápio" (uma linha por produto ou tamanho) e "Como usar". */
function menuSheetWorkbook(products = adminState.products, categories = adminState.categories, units = adminState.units) {
  const categoryName = new Map(categories.map((category) => [category.id, category.nome]));
  // "Lojas" é só para leitura: a importação não a usa (as lojas mudam no formulário do produto).
  const unitsOf = (product) => (Array.isArray(product.lojas)
    ? units.filter((unit) => product.lojas.includes(unit.id)).map((unit) => unit.nome).join(', ') || 'Nenhuma'
    : 'Todas');
  const rows = [];
  for (const product of menuSheetProducts(products, categories)) {
    const category = categoryName.get(product.categoria) || '';
    const lojas = unitsOf(product);
    const sizes = product.tamanhos || [];
    if (!sizes.length) {
      rows.push([category, product.nome, '', centsOf(product.preco), product.disponivel === false ? 'Não' : 'Sim', product.id, lojas]);
      continue;
    }
    // Produto com tamanhos: uma linha liga ou desliga o produto inteiro; cada tamanho tem preço próprio.
    rows.push([category, product.nome, MENU_SHEET_ALL_SIZES, null, product.disponivel === false ? 'Não' : 'Sim', product.id, lojas]);
    for (const size of sizes) {
      rows.push([category, product.nome, size.nome, centsOf(size.preco), size.disponivel === false ? 'Não' : 'Sim', `${product.id}|${size.id}`, lojas]);
    }
  }
  return [
    {
      name: 'Cardápio',
      columns: [
        { header: 'Categoria', width: 22 }, { header: 'Produto', width: 40 }, { header: 'Tamanho', width: 18 },
        { header: 'Preço', width: 12, type: 'money' }, { header: 'Disponível', width: 11 },
        { header: 'Código (não altere)', width: 40, type: 'code' },
        { header: 'Lojas (só leitura)', width: 28 },
      ],
      rows,
    },
    {
      name: 'Como usar',
      table: false,
      columns: [{ width: 100 }],
      rows: [
        [{ value: 'Planilha de preços do cardápio · La Bolaria', type: 'title' }],
        [],
        ['1. Na aba "Cardápio", altere só as colunas Preço e Disponível (Sim ou Não).'],
        ['2. Não mude a coluna Código: é ela que liga a linha ao produto. Sem o código, o painel tenta pelo nome do produto e do tamanho.'],
        ['   A coluna Lojas só mostra onde o produto aparece; para mudar, edite o produto no painel.'],
        [`3. Produtos com tamanhos têm uma linha "${MENU_SHEET_ALL_SIZES}": nela, Disponível liga ou desliga o produto inteiro (o preço fica em cada tamanho).`],
        ['4. Salve como .xlsx (ou .csv) e, no painel, use "Importar planilha" na aba Cardápio.'],
        ['5. O painel mostra o que vai mudar (de → para) antes de aplicar. Linhas que não existem no cardápio são ignoradas.'],
        [],
        [{ value: 'Produtos novos, nomes, fotos e categorias continuam sendo cadastrados no painel.', type: 'note' }],
      ],
    },
  ];
}

function downloadMenuSheet() {
  if (!adminState.products.length) throw new Error('O cardápio ainda não tem produtos.');
  const now = brasiliaParts(Date.now());
  downloadBinaryFile(`cardapio-precos-${now.year}-${now.month}-${now.day}.xlsx`, buildXlsx(menuSheetWorkbook()));
  showFeedback('Planilha baixada. Altere preços e disponibilidade e use "Importar planilha" para aplicar.');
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

/** Sim/Não (e variações) → boolean; null se vazio; undefined se não der para entender. */
function parseSheetAvailable(value) {
  const text = normalizeText(value);
  if (!text) return null;
  if (['sim', 's', 'yes', 'y', 'x', '1', 'true', 'verdadeiro', 'disponivel'].includes(text)) return true;
  if (['nao', 'n', 'no', '0', 'false', 'falso', 'indisponivel'].includes(text)) return false;
  return undefined;
}

/** Acha a linha de cabeçalho e as colunas (pela palavra, em qualquer ordem). */
function menuSheetColumns(rows) {
  for (let index = 0; index < Math.min(rows.length, 15); index += 1) {
    const headers = rows[index].map(normalizeText);
    const find = (prefix) => headers.findIndex((header) => header.startsWith(prefix));
    const columns = {
      code: find('codigo'), product: find('produto'), size: find('tamanho'), price: find('preco'), available: find('disponivel'),
    };
    if ((columns.code >= 0 || columns.product >= 0) && (columns.price >= 0 || columns.available >= 0)) return { headerIndex: index, columns };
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
 * Compara a planilha com o cardápio atual. Devolve { changes, ignored, unchanged }:
 * changes = [{ productId, variantId?, priceCents?, available?, name, size, oldPriceCents, oldAvailable, big }].
 */
function planMenuSheetImport(sheets, products = adminState.products) {
  const sheet = sheets.find((item) => menuSheetColumns(item.rows)) || null;
  if (!sheet) throw new Error('Não achei as colunas "Produto" (ou "Código") e "Preço" ou "Disponível". Use a planilha baixada pelo painel.');
  const { headerIndex, columns } = menuSheetColumns(sheet.rows);
  const changes = [];
  const ignored = [];
  const seen = new Set();
  let unchanged = 0;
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
    const priceCents = columns.price >= 0 ? parseSheetPrice(row[columns.price]) : null;
    const available = columns.available >= 0 ? parseSheetAvailable(row[columns.available]) : null;
    if (Number.isNaN(priceCents)) {
      ignored.push({ line, label, reason: `preço "${row[columns.price]}" inválido` });
      return;
    }
    if (available === undefined) {
      ignored.push({ line, label, reason: `disponível "${row[columns.available]}" (use Sim ou Não)` });
      return;
    }
    const current = target.size || target.product;
    const hasSizes = (target.product.tamanhos || []).length > 0;
    // Na linha "Todos os tamanhos", o preço não vale (cada tamanho tem o seu).
    const oldPriceCents = !target.size && hasSizes ? null : centsOf(current.preco);
    const oldAvailable = current.disponivel !== false;
    const change = { productId: target.product.id, name: target.product.nome, size: target.size?.nome || (hasSizes ? MENU_SHEET_ALL_SIZES : '') };
    if (target.size) change.variantId = target.size.id;
    if (priceCents !== null && oldPriceCents !== null && priceCents !== oldPriceCents) change.priceCents = priceCents;
    if (available !== null && available !== oldAvailable) change.available = available;
    if (change.priceCents === undefined && change.available === undefined) {
      unchanged += 1;
      return;
    }
    change.oldPriceCents = oldPriceCents;
    change.oldAvailable = oldAvailable;
    change.big = change.priceCents !== undefined
      && (change.priceCents === 0 || !oldPriceCents || Math.abs(change.priceCents - oldPriceCents) / oldPriceCents >= MENU_SHEET_BIG_CHANGE);
    changes.push(change);
  });
  return { changes, ignored, unchanged };
}

function menuSheetPriceChangeHtml(change) {
  if (change.priceCents === undefined) return '<span class="text-bolaria-forest/40">—</span>';
  const delta = change.oldPriceCents ? Math.round(((change.priceCents - change.oldPriceCents) / change.oldPriceCents) * 100) : null;
  const arrow = change.priceCents > change.oldPriceCents ? '↑' : '↓';
  return `<s class="text-bolaria-forest/50">${escapeAdminHtml(formatAdminCurrency(change.oldPriceCents ?? 0))}</s>
    → <strong>${escapeAdminHtml(formatAdminCurrency(change.priceCents))}</strong>
    ${delta !== null ? `<span class="menu-sheet-delta ${change.big ? 'menu-sheet-delta--big' : ''}">${arrow} ${Math.abs(delta)}%</span>` : ''}`;
}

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
  const availability = plan.changes.filter((change) => change.available !== undefined).length;
  const big = plan.changes.filter((change) => change.big).length;
  const rows = plan.changes.map((change) => `
    <tr class="${change.big ? 'menu-sheet-row--big' : ''}">
      <td class="py-1.5 pr-3 font-semibold">${escapeAdminHtml(change.name)}${change.size ? `<span class="block text-xs font-normal text-bolaria-forest/60">${escapeAdminHtml(change.size)}</span>` : ''}</td>
      <td class="py-1.5 pr-3 whitespace-nowrap">${menuSheetPriceChangeHtml(change)}</td>
      <td class="py-1.5 whitespace-nowrap">${change.available === undefined ? '<span class="text-bolaria-forest/40">—</span>'
        : `${change.oldAvailable ? 'Sim' : 'Não'} → <strong>${change.available ? '✅ Sim' : '⛔ Não'}</strong>`}</td>
    </tr>`).join('');
  box.innerHTML = `
    <div class="menu-sheet-review">
      <p class="font-serif text-xl font-semibold">Confira antes de aplicar</p>
      <p class="mt-1 text-sm text-bolaria-forest/70">Arquivo: ${escapeAdminHtml(plan.fileName)}</p>
      <div class="mt-3 flex flex-wrap gap-2 text-xs font-bold">
        <span class="menu-sheet-pill">💲 ${prices} ${prices === 1 ? 'preço' : 'preços'}</span>
        <span class="menu-sheet-pill">👁️ ${availability} ${availability === 1 ? 'disponibilidade' : 'disponibilidades'}</span>
        <span class="menu-sheet-pill menu-sheet-pill--muted">${plan.unchanged} sem mudança</span>
        ${plan.ignored.length ? `<span class="menu-sheet-pill menu-sheet-pill--warn">${plan.ignored.length} ${plan.ignored.length === 1 ? 'linha ignorada' : 'linhas ignoradas'}</span>` : ''}
        ${big ? `<span class="menu-sheet-pill menu-sheet-pill--danger">⚠️ ${big} ${big === 1 ? 'mudança grande' : 'mudanças grandes'} (30% ou mais)</span>` : ''}
      </div>
      ${plan.changes.length ? `
      <div class="mt-3 max-h-80 overflow-auto rounded-2xl bg-white p-3 ring-1 ring-black/5">
        <table class="w-full text-left text-sm">
          <thead class="text-xs uppercase tracking-wider text-bolaria-forest/60"><tr><th class="pb-2 pr-3">Produto</th><th class="pb-2 pr-3">Preço</th><th class="pb-2">Disponível</th></tr></thead>
          <tbody class="divide-y divide-bolaria-sage/15">${rows}</tbody>
        </table>
      </div>` : '<p class="mt-3 rounded-2xl bg-white p-4 text-sm">Nada para mudar: a planilha está igual ao cardápio.</p>'}
      ${plan.ignored.length ? `
      <details class="mt-3 text-sm">
        <summary class="cursor-pointer font-semibold">Ver linhas ignoradas</summary>
        <ul class="mt-2 list-disc space-y-1 pl-5 text-bolaria-forest/75">${plan.ignored.slice(0, 50)
          .map((item) => `<li>Linha ${item.line} (${escapeAdminHtml(item.label)}): ${escapeAdminHtml(item.reason)}</li>`).join('')}
          ${plan.ignored.length > 50 ? `<li>… e mais ${plan.ignored.length - 50}</li>` : ''}</ul>
      </details>` : ''}
      <div class="mt-4 flex flex-wrap gap-2">
        ${plan.changes.length ? `<button type="button" data-menu-sheet-apply class="rounded-full bg-bolaria-olive px-5 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">Aplicar ${plan.changes.length} ${plan.changes.length === 1 ? 'alteração' : 'alterações'}</button>` : ''}
        <button type="button" data-menu-sheet-discard class="rounded-full border border-bolaria-sage px-5 py-2.5 text-sm font-semibold hover:bg-bolaria-sageLight">${plan.changes.length ? 'Descartar' : 'Fechar'}</button>
      </div>
    </div>`;
  box.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

async function importMenuSheet(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) throw new Error('A planilha passa de 5 MB. Use a planilha baixada pelo painel.');
  const sheets = await readSpreadsheetFile(file);
  const plan = planMenuSheetImport(sheets);
  adminState.menuSheetPlan = { ...plan, fileName: file.name };
  renderMenuSheetReview();
}

/** Confirmação: sempre um "OK"; com mudança grande, também digitar APLICAR (como ao apagar loja). */
async function applyMenuSheet() {
  const plan = adminState.menuSheetPlan;
  if (!plan?.changes.length) return;
  const big = plan.changes.filter((change) => change.big);
  if (!window.confirm(`Aplicar ${plan.changes.length} alteração(ões) no cardápio?\n\nOs preços e a disponibilidade valem para TODAS as lojas e aparecem no cardápio em até 1 minuto.`)) return;
  if (big.length) {
    const sample = big.slice(0, 5).map((change) => `• ${change.name}${change.size ? ` (${change.size})` : ''}: ${formatAdminCurrency(change.oldPriceCents ?? 0)} → ${formatAdminCurrency(change.priceCents)}`).join('\n');
    const typed = window.prompt(`Atenção: ${big.length} preço(s) mudam 30% ou mais (ou vão para R$ 0,00):\n${sample}${big.length > 5 ? '\n…' : ''}\n\nPara confirmar, digite APLICAR:`);
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== 'APLICAR') throw new Error('Confirmação incorreta: nada foi alterado.');
  }
  const changes = plan.changes.map(({ productId, variantId, priceCents, available }) => ({
    productId,
    ...(variantId ? { variantId } : {}),
    ...(priceCents !== undefined ? { priceCents } : {}),
    ...(available !== undefined ? { available } : {}),
  }));
  await adminRequest('/api/admin/catalog/prices', { method: 'POST', body: JSON.stringify({ changes }) });
  adminState.menuSheetPlan = null;
  renderMenuSheetReview();
  await refreshMenu();
  showFeedback(`${changes.length} alteração(ões) aplicada(s) no cardápio.`);
}

/** Liga os eventos (chamado no DOMContentLoaded do main.js). */
function setupMenuSheet() {
  const input = admin$('#menu-sheet-file');
  if (!input) return;
  admin$('#menu-sheet-download').addEventListener('click', () => {
    try {
      downloadMenuSheet();
    } catch (error) {
      showFeedback(error.message, true);
    }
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
