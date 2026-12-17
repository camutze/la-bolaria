// Painel · Estoque de pronta entrega (aba Cardápio, "📦 Estoque de hoje"). Uma quantidade por loja,
// produto e tamanho; vazio = sem controle. Só pedidos "o quanto antes" usam o estoque: a aprovação
// baixa e o cancelamento devolve (cloudflare/stock.mjs). Com 0, o item vira encomenda no cardápio
// (ou fica "Esgotado", se a agenda da loja estiver desligada).

const STOCK_UNIT_KEY = 'labolaria-stock-unit';
const STOCK_MAX = 99999;
// Rascunho do que foi digitado e ainda não salvo: "loja|chave" → texto do campo.
const stockDraft = new Map();
const stockView = { query: '', onlyTracked: false };

function stockUnits() {
  return adminState.units || [];
}

/** Loja escolhida: a lembrada, se ainda existe; senão a primeira. */
function stockUnitId() {
  const units = stockUnits();
  const select = admin$('#stock-unit');
  const chosen = select?.value || localStorage.getItem(STOCK_UNIT_KEY) || '';
  return units.some((unit) => unit.id === chosen) ? chosen : units[0]?.id || '';
}

function stockSaved(unitId, key) {
  const value = stockUnits().find((unit) => unit.id === unitId)?.estoque?.[key];
  return Number.isSafeInteger(value) ? value : null;
}

/** Linhas da lista: uma por produto sem tamanhos, uma por tamanho. Na ordem das categorias. */
function stockRowsFor(unitId, products = adminState.products, categories = adminState.categories) {
  const order = new Map(categories.map((category, index) => [category.id, index]));
  const categoryName = new Map(categories.map((category) => [category.id, category.nome]));
  const rows = [];
  const sorted = [...products]
    .filter((product) => productInUnit(product, unitId))
    .sort((left, right) => (order.get(left.categoria) ?? 999) - (order.get(right.categoria) ?? 999));
  for (const product of sorted) {
    const base = { productId: product.id, product: product.nome, category: categoryName.get(product.categoria) || '', off: product.disponivel === false };
    const sizes = product.tamanhos || [];
    if (!sizes.length) {
      rows.push({ ...base, variantId: null, size: '', key: product.id });
      continue;
    }
    for (const size of sizes) {
      rows.push({ ...base, variantId: size.id, size: size.nome, key: `${product.id}|${size.id}`, off: base.off || size.disponivel === false });
    }
  }
  return rows;
}

/** Texto do campo → quantidade (null = sem controle). Lança erro com a linha. */
function parseStockInput(text, label) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  if (!/^\d+$/.test(value) || Number(value) > STOCK_MAX) {
    throw new Error(`"${label}": use um número inteiro de 0 a ${STOCK_MAX}, ou deixe vazio para não controlar.`);
  }
  return Number(value);
}

/** O que mudou em relação ao salvo: [{ productId, variantId, quantity }]. */
function stockChanges(unitId, rows = stockRowsFor(unitId)) {
  const changes = [];
  for (const row of rows) {
    const draftKey = `${unitId}|${row.key}`;
    if (!stockDraft.has(draftKey)) continue;
    const quantity = parseStockInput(stockDraft.get(draftKey), row.size ? `${row.product} · ${row.size}` : row.product);
    if (quantity === stockSaved(unitId, row.key)) continue;
    changes.push({ productId: row.productId, ...(row.variantId ? { variantId: row.variantId } : {}), quantity });
  }
  return changes;
}

function stockStateLabel(quantity, unit) {
  if (quantity === null) return '<span class="stock-state stock-state--off">sem controle</span>';
  if (quantity === 0) {
    // Sem a agenda de encomendas, o cardápio mostra "Esgotado" (não dá para encomendar).
    return `<span class="stock-state stock-state--out">${unit?.agenda?.enabled ? 'acabou · só encomenda' : 'esgotado'}</span>`;
  }
  if (quantity <= 3) return '<span class="stock-state stock-state--low">últimas</span>';
  return '';
}

function renderStockUnitSelect() {
  const select = admin$('#stock-unit');
  if (!select) return;
  const unitId = stockUnitId();
  select.innerHTML = stockUnits()
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}" ${unit.id === unitId ? 'selected' : ''}>${escapeAdminHtml(unit.nome)}</option>`)
    .join('');
  select.closest('label')?.classList.toggle('hidden', stockUnits().length < 2);
}

function renderStockList() {
  const list = admin$('#stock-list');
  if (!list) return;
  renderStockUnitSelect();
  const unitId = stockUnitId();
  const unit = stockUnits().find((item) => item.id === unitId);
  if (!unitId) {
    list.innerHTML = '<p class="py-6 text-center text-sm text-bolaria-forest/60">Cadastre uma loja para controlar o estoque.</p>';
    updateStockSaveButton();
    return;
  }
  const terms = normalizeText(stockView.query).split(/\s+/).filter(Boolean);
  const rows = stockRowsFor(unitId).filter((row) => {
    const draft = stockDraft.get(`${unitId}|${row.key}`);
    const tracked = draft !== undefined ? String(draft).trim() !== '' : stockSaved(unitId, row.key) !== null;
    if (stockView.onlyTracked && !tracked) return false;
    const text = normalizeText(`${row.product} ${row.size} ${row.category}`);
    return terms.every((term) => text.includes(term));
  });
  let lastCategory = null;
  let lastProduct = null;
  const html = rows.map((row) => {
    const saved = stockSaved(unitId, row.key);
    const draftKey = `${unitId}|${row.key}`;
    const value = stockDraft.has(draftKey) ? stockDraft.get(draftKey) : saved ?? '';
    const changed = stockDraft.has(draftKey) && String(stockDraft.get(draftKey)).trim() !== String(saved ?? '');
    const label = row.size ? `${row.product} · ${row.size}` : row.product;
    let heading = '';
    if (row.category !== lastCategory) {
      heading += `<li class="stock-category">${escapeAdminHtml(row.category || 'Sem categoria')}</li>`;
      lastCategory = row.category;
      lastProduct = null;
    }
    if (row.size && row.productId !== lastProduct) {
      heading += `<li class="stock-product">${escapeAdminHtml(row.product)}</li>`;
    }
    lastProduct = row.productId;
    return `${heading}
      <li class="stock-row ${row.size ? 'stock-row--size' : ''} ${changed ? 'stock-row--changed' : ''}">
        <label class="flex min-w-0 flex-1 items-center gap-2" for="stock-${escapeAdminHtml(row.key.replace('|', '-'))}">
          <span class="truncate">${escapeAdminHtml(row.size || row.product)}</span>
          ${row.off ? '<span class="stock-state stock-state--off">indisponível</span>' : ''}
          ${stockStateLabel(saved, unit)}
        </label>
        <input id="stock-${escapeAdminHtml(row.key.replace('|', '-'))}" type="text" inputmode="numeric" autocomplete="off"
          data-stock-key="${escapeAdminHtml(row.key)}" value="${escapeAdminHtml(value)}" placeholder="—"
          aria-label="Estoque de ${escapeAdminHtml(label)}" class="stock-input" />
      </li>`;
  }).join('');
  list.innerHTML = html || '<li class="py-6 text-center text-sm text-bolaria-forest/60">Nenhum produto encontrado.</li>';
  updateStockSaveButton();
}

function updateStockSaveButton() {
  const button = admin$('#stock-save');
  const discard = admin$('#stock-discard');
  if (!button) return;
  const unitId = stockUnitId();
  let count = 0;
  let invalid = false;
  try {
    count = unitId ? stockChanges(unitId).length : 0;
  } catch {
    invalid = true;
  }
  button.disabled = !count && !invalid;
  button.textContent = invalid ? 'Salvar estoque' : count ? `Salvar estoque (${count} ${count === 1 ? 'alteração' : 'alterações'})` : 'Nada para salvar';
  discard?.classList.toggle('hidden', !count && !invalid);
}

/** Preenche todos os campos visíveis com o mesmo valor (ex.: 0 = tudo acabou; vazio = sem controle). */
function fillVisibleStock(value) {
  const unitId = stockUnitId();
  for (const input of document.querySelectorAll('#stock-list [data-stock-key]')) {
    stockDraft.set(`${unitId}|${input.dataset.stockKey}`, value);
  }
  renderStockList();
}

async function saveStock() {
  const unitId = stockUnitId();
  const changes = stockChanges(unitId);
  if (!changes.length) return;
  const unit = stockUnits().find((item) => item.id === unitId);
  const result = await adminRequest('/api/admin/stock', {
    method: 'PUT',
    body: JSON.stringify({ unitId, items: changes }),
  });
  // Aplica no estado local o que foi salvo (sem recarregar o cardápio inteiro).
  const estoque = { ...(unit.estoque || {}) };
  for (const change of changes) {
    const key = change.variantId ? `${change.productId}|${change.variantId}` : change.productId;
    if (change.quantity === null) delete estoque[key];
    else estoque[key] = change.quantity;
  }
  unit.estoque = estoque;
  for (const key of [...stockDraft.keys()]) if (key.startsWith(`${unitId}|`)) stockDraft.delete(key);
  renderStockList();
  showFeedback(`Estoque de ${unit.nome} salvo (${result.saved} ${result.saved === 1 ? 'item' : 'itens'}). O cardápio mostra em até 1 minuto.`);
}

function setupStock() {
  const section = admin$('#stock-section');
  if (!section) return;
  admin$('#stock-unit').addEventListener('change', (event) => {
    localStorage.setItem(STOCK_UNIT_KEY, event.target.value);
    renderStockList();
  });
  admin$('#stock-search').addEventListener('input', (event) => {
    stockView.query = event.target.value;
    renderStockList();
  });
  admin$('#stock-only-tracked').addEventListener('change', (event) => {
    stockView.onlyTracked = event.target.checked;
    renderStockList();
  });
  admin$('#stock-list').addEventListener('input', (event) => {
    const input = event.target.closest('[data-stock-key]');
    if (!input) return;
    stockDraft.set(`${stockUnitId()}|${input.dataset.stockKey}`, input.value);
    input.closest('.stock-row')?.classList.toggle('stock-row--changed',
      input.value.trim() !== String(stockSaved(stockUnitId(), input.dataset.stockKey) ?? ''));
    updateStockSaveButton();
  });
  section.addEventListener('click', async (event) => {
    const fill = event.target.closest('[data-stock-fill]');
    if (fill) {
      const value = fill.dataset.stockFill;
      const what = value === '' ? 'tirar o controle de todos os itens da lista' : `pôr ${value} em todos os itens da lista`;
      if (window.confirm(`Quer ${what}? Nada muda antes de "Salvar estoque".`)) fillVisibleStock(value);
      return;
    }
    if (event.target.closest('#stock-discard')) {
      const unitId = stockUnitId();
      for (const key of [...stockDraft.keys()]) if (key.startsWith(`${unitId}|`)) stockDraft.delete(key);
      renderStockList();
      return;
    }
    if (event.target.closest('#stock-refresh')) {
      await refreshMenu().catch((error) => showFeedback(error.message, true));
      return;
    }
    const save = event.target.closest('#stock-save');
    if (save) {
      save.disabled = true;
      try {
        await saveStock();
      } catch (error) {
        showFeedback(error.message, true);
        updateStockSaveButton();
      }
    }
  });
}
