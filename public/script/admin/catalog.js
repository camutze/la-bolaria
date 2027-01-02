// Painel · catálogo: produtos, tamanhos, categorias, estoque (I13) e fotos.
function categoryName(id) {
  return adminState.categories.find((category) => category.id === id)?.nome || 'Categoria removida';
}

/** Cardápio por loja: sem `lojas`, o produto aparece em todas; com a lista, só nas lojas dela. */
function productInUnit(product, unitId) {
  return !Array.isArray(product.lojas) || product.lojas.includes(unitId);
}

/** "Só em Hauer, Centro" ou o aviso de produto sem loja; vazio quando aparece em todas. */
function productUnitsLabel(product) {
  if (isCashier() || !Array.isArray(product.lojas)) return '';
  const names = adminState.units.filter((unit) => product.lojas.includes(unit.id)).map((unit) => unit.nome);
  return names.length ? `Só em ${names.join(', ')}` : '⚠️ Não aparece em nenhuma loja';
}

/** "Some em 31/12" (ou vazio quando o produto não tem data de validade, I28). */
function productExpiryLabel(product) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(product?.validoAte || '');
  return match ? `Some em ${match[3]}/${match[2]}` : '';
}

/** Produtos que contêm todas as palavras pesquisadas (nome, descrição, etiquetas, categoria, tamanhos). */
function filterProducts(products, query, categoryId, unitId = '') {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  return products.filter((product) => {
    if (categoryId && product.categoria !== categoryId) return false;
    if (unitId && !productInUnit(product, unitId)) return false;
    if (!words.length) return true;
    const haystack = normalizeText([
      product.nome,
      product.descricao,
      ...(product.tags || []),
      categoryName(product.categoria),
      ...(product.tamanhos || []).map((size) => size.nome),
    ].join(' '));
    return words.every((word) => haystack.includes(word));
  });
}

function renderProductCategoryFilter() {
  const select = admin$('#product-category-filter');
  if (!select) return;
  if (!adminState.categories.some((category) => category.id === adminState.productCategoryFilter)) {
    adminState.productCategoryFilter = '';
  }
  select.innerHTML = `<option value="">Todas as categorias</option>${adminState.categories.map((category) =>
    `<option value="${escapeAdminHtml(category.id)}">${escapeAdminHtml(category.nome)}</option>`).join('')}`;
  select.value = adminState.productCategoryFilter;
}

const PRODUCT_UNIT_FILTER_KEY = 'labolaria-product-unit-filter';

/** Botões "Todas | Hauer | …" acima da lista de produtos (só com duas lojas ou mais), lembrados no aparelho. */
function renderProductUnitFilter() {
  const container = admin$('#product-unit-filter');
  if (!container) return;
  if (!adminState.productUnitFilter) {
    try { adminState.productUnitFilter = localStorage.getItem(PRODUCT_UNIT_FILTER_KEY) || ''; } catch { /* sem armazenamento */ }
  }
  if (!adminState.units.some((unit) => unit.id === adminState.productUnitFilter)) adminState.productUnitFilter = '';
  container.classList.toggle('hidden', adminState.units.length < 2);
  const button = (id, label) => {
    const selected = adminState.productUnitFilter === id;
    return `<button type="button" data-product-unit-filter="${escapeAdminHtml(id)}" aria-pressed="${selected}" class="${selected
      ? 'rounded-full bg-bolaria-olive px-3 py-1.5 text-xs font-semibold text-white'
      : 'rounded-full border border-bolaria-sage px-3 py-1.5 text-xs font-semibold hover:bg-bolaria-sageLight'}">${escapeAdminHtml(label)}</button>`;
  };
  container.innerHTML = [button('', 'Todas as lojas'), ...adminState.units.map((unit) => button(unit.id, unit.nome))].join('');
}

function selectProductUnitFilter(unitId) {
  adminState.productUnitFilter = unitId;
  try { localStorage.setItem(PRODUCT_UNIT_FILTER_KEY, unitId); } catch { /* sem armazenamento */ }
  renderProductUnitFilter();
  renderProductList();
}

/** Caixas das lojas no formulário do produto; desligadas com "Todas as lojas". */
function renderProductUnitOptions(selectedIds = []) {
  const container = admin$('[data-product-unit-options]');
  if (!container) return;
  container.innerHTML = adminState.units.map((unit) => `
    <label class="flex items-center gap-2 text-sm"><input type="checkbox" name="lojas" value="${escapeAdminHtml(unit.id)}" ${selectedIds.includes(unit.id) ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> ${escapeAdminHtml(unit.nome)}</label>
  `).join('') || '<p class="text-xs text-bolaria-forest/60">Cadastre uma loja em "Lojas e backup".</p>';
  updateProductUnitsField();
}

function updateProductUnitsField() {
  const form = admin$('#product-form');
  const some = form?.querySelector('input[name="lojasModo"][value="algumas"]')?.checked === true;
  for (const box of form?.querySelectorAll('input[name="lojas"]') || []) box.disabled = !some;
}

function setProductUnitsMode(lojas) {
  const form = admin$('#product-form');
  const restricted = Array.isArray(lojas);
  const radio = form?.querySelector(`input[name="lojasModo"][value="${restricted ? 'algumas' : 'todas'}"]`);
  if (radio) radio.checked = true;
  renderProductUnitOptions(restricted ? lojas : []);
}

/** null = todas as lojas; lista = só nas lojas marcadas (pode ficar vazia, com confirmação). */
function readProductUnits(form) {
  if (form.querySelector('input[name="lojasModo"][value="algumas"]')?.checked !== true) return null;
  return [...form.querySelectorAll('input[name="lojas"]:checked')].map((box) => box.value);
}

/* ---------- Estoque na lista de produtos (I13) ---------- */
// Cada item (produto sem tamanhos, ou cada tamanho) tem o estoque da loja escolhida e as caixas
// "Sem controle", "Somente agendado" e "Desativado" (para todas as lojas). Controlado e sem estoque =
// "Esgotado"; desativado = some do cardápio (o estoque fica guardado). Com tamanhos, a linha "Todos os
// tamanhos" muda todos de uma vez. Tudo salva na hora: PUT /api/admin/stock e
// PATCH /api/admin/products/<id>/stock-flags.
const STOCK_MAX = 99999;
// Botões − e +: grava depois desta pausa sem cliques (vários cliques = um pedido só). Clique durante
// a gravação nunca se perde: o número muda na hora e a próxima gravação espera a anterior (18/12).
const STOCK_STEP_DELAY_MS = 400;

/** Loja do estoque na lista: a escolhida nos botões de loja; com uma loja só, ela. */
function stockUnitId() {
  if (isCashier()) return adminState.session.unitId;
  if (adminState.units.length === 1) return adminState.units[0].id;
  return adminState.productUnitFilter || '';
}

/** O item tem estoque? (Controlado e não "Somente agendado".) `size` = null no produto sem tamanhos. */
function itemTracksStock(product, size = null) {
  if (product.sobEncomenda === true) return false;
  return size ? size.controlaEstoque === true && size.sobEncomenda !== true : product.controlaEstoque === true;
}

/** "Desativado": some do cardápio. Com tamanhos, cada tamanho; sem, o produto. */
function itemOff(product, size = null) {
  return size ? size.disponivel === false : product.disponivel === false;
}

/** Produto inteiro fora do cardápio (desativado, ou todos os tamanhos desativados). */
function productOff(product) {
  const sizes = product.tamanhos || [];
  return product.disponivel === false || (sizes.length > 0 && sizes.every((size) => size.disponivel === false));
}

/** Produto desativado por inteiro ou com algum tamanho desativado. */
function productHasDisabled(product) {
  const sizes = product.tamanhos || [];
  return product.disponivel === false || sizes.some((size) => size.disponivel === false);
}

/** Quantidade do item na loja; null = sem controle. Controlado sem lançamento vale 0. */
function itemStock(product, size, unitId) {
  if (!itemTracksStock(product, size)) return null;
  const value = adminState.units.find((unit) => unit.id === unitId)?.estoque?.[size ? `${product.id}|${size.id}` : product.id];
  return Number.isSafeInteger(value) ? value : 0;
}

/** Itens do produto: o próprio produto (sem tamanhos) ou cada tamanho. */
function productStockItems(product) {
  const sizes = product.tamanhos || [];
  return sizes.length ? sizes.map((size) => ({ size, label: size.nome })) : [{ size: null, label: '' }];
}

/** Esgotado (alguma loja, ou a escolhida): algum item ativo e controlado com 0. */
function productSoldOut(product, unitId = stockUnitId()) {
  if (product.disponivel === false) return false;
  const units = unitId ? [unitId] : adminState.units.filter((unit) => productInUnit(product, unit.id)).map((unit) => unit.id);
  return productStockItems(product).some(({ size }) => !itemOff(product, size) && units.some((id) => itemStock(product, size, id) === 0));
}

function stockFlagBox(flag, scope, label, { checked = false, disabled = false, mixed = false } = {}) {
  return `<label class="stock-flag"><input type="checkbox" data-stock-flag="${flag}" ${scope} ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} ${mixed ? 'data-mixed' : ''} class="h-4 w-4 accent-bolaria-olive" /> ${label}</label>`;
}

function stockLineHtml(product, { size, label }, unitId) {
  const key = size ? `${product.id}|${size.id}` : product.id;
  const scope = `data-stock-product="${escapeAdminHtml(product.id)}"${size ? ` data-stock-size="${escapeAdminHtml(size.id)}"` : ''}`;
  const whole = product.sobEncomenda === true;
  const untracked = size ? size.controlaEstoque !== true : product.controlaEstoque !== true;
  const madeToOrder = whole || size?.sobEncomenda === true;
  const off = itemOff(product, size);
  const quantity = unitId ? itemStock(product, size, unitId) : null;
  const name = `${product.nome}${label ? ` · ${label}` : ''}`;
  let field;
  if (madeToOrder) field = '<span class="stock-line__hint">sob encomenda</span>';
  else if (untracked) field = '<span class="stock-line__hint">sem limite</span>';
  else if (!unitId) field = '<span class="stock-line__hint">escolha a loja</span>';
  else if (!canDo('canEditStock')) field = quantity === 0 && !off ? '<span class="stock-out">Esgotado</span>' : '';
  else {
    // Pílula − número + (I27): sempre na direita da linha, alinhada entre as linhas; "Esgotado" à esquerda dela.
    field = `${quantity === 0 && !off ? '<span class="stock-out">Esgotado</span>' : ''}<span class="stock-stepper"><button type="button" data-stock-step="-1" aria-label="Tirar 1 de ${escapeAdminHtml(name)}" class="stock-step">−</button><input data-stock-input="${escapeAdminHtml(key)}" ${scope} type="number" inputmode="numeric" min="0" max="${STOCK_MAX}" step="1" value="${quantity}" aria-label="Estoque de ${escapeAdminHtml(name)}" class="stock-input" /><button type="button" data-stock-step="1" aria-label="Somar 1 em ${escapeAdminHtml(name)}" class="stock-step stock-step--plus">+</button></span>`;
  }
  return `
    <div class="stock-line${off ? ' stock-line--off' : ''}" data-stock-line="${escapeAdminHtml(key)}">
      ${label ? `<span class="stock-line__name">${escapeAdminHtml(label)}</span>` : ''}
      ${!canDo('canEditProducts') ? (off ? '<span class="stock-off">Fora do cardápio</span>' : '') : `<span class="stock-line__flags">
        ${stockFlagBox('untracked', scope, 'Sem controle', { checked: untracked, disabled: madeToOrder })}
        ${stockFlagBox('scheduled', scope, 'Somente agendado', { checked: madeToOrder, disabled: whole && Boolean(size) })}
        ${stockFlagBox('off', scope, 'Desativado', { checked: off })}
        ${off ? '<span class="stock-off">Fora do cardápio</span>' : ''}
      </span>`}
      <span class="stock-line__field">${field}</span>
    </div>`;
}

/** Estado de uma caixa para todos os tamanhos: marcada (todos), desmarcada (nenhum) ou misto. */
function allSizesFlag(sizes, test) {
  const count = sizes.filter(test).length;
  return { checked: count === sizes.length, mixed: count > 0 && count < sizes.length };
}

function productStockHtml(product, unitId) {
  const sizes = product.tamanhos || [];
  // Com tamanhos, a linha "Todos os tamanhos" muda as caixas de todos de uma vez.
  const scope = `data-stock-product="${escapeAdminHtml(product.id)}" data-stock-all`;
  const whole = sizes.length && canDo('canEditProducts') ? `
    <div class="stock-line stock-line--whole">
      <span class="stock-line__name">Todos os tamanhos</span>
      <span class="stock-line__flags">
        ${stockFlagBox('untracked', scope, 'Sem controle', { ...allSizesFlag(sizes, (size) => size.controlaEstoque !== true), disabled: product.sobEncomenda === true })}
        ${stockFlagBox('scheduled', `data-stock-product="${escapeAdminHtml(product.id)}"`, 'Somente agendado', { checked: product.sobEncomenda === true })}
        ${stockFlagBox('off', scope, 'Desativado', allSizesFlag(sizes, (size) => size.disponivel === false))}
      </span>
    </div>` : '';
  return `<div class="stock-lines">${whole}${productStockItems(product).map((item) => stockLineHtml(product, item, unitId)).join('')}</div>`;
}

/** Caixas no estado misto (alguns tamanhos marcados): o HTML não tem atributo para isso. */
function markMixedStockFlags(root) {
  root?.querySelectorAll?.('[data-stock-flag][data-mixed]').forEach((box) => { box.indeterminate = true; });
}

/** O Caixa só apaga produto que aparece apenas na loja dele (o Worker confere de novo). */
function canDeleteProduct(product) {
  if (!canDo('canDeleteProducts')) return false;
  return !isCashier() || (Array.isArray(product.lojas) && product.lojas.length === 1 && product.lojas[0] === adminState.session.unitId);
}

function productActionsHtml(product) {
  const edit = canDo('canEditProducts');
  const remove = canDeleteProduct(product);
  if (!edit && !remove) return '';
  return `<div class="flex w-full items-center justify-end gap-1 sm:w-auto">
          ${edit ? `<button type="button" data-edit-product="${escapeAdminHtml(product.id)}" class="rounded-full px-3 py-2 text-sm font-semibold text-bolaria-olive hover:bg-bolaria-sageLight">Editar</button>` : ''}
          ${remove ? `<button type="button" data-delete-product="${escapeAdminHtml(product.id)}" class="rounded-full px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Excluir</button>` : ''}
        </div>`;
}

function renderProductList() {
  const list = admin$('#product-list');
  const count = admin$('#product-search-count');
  if (!adminState.products.length) {
    list.innerHTML = '<p class="py-6 text-center text-sm text-bolaria-forest/60">Nenhum produto cadastrado.</p>';
    if (count) count.textContent = '';
    return;
  }
  const unitId = stockUnitId();
  let products = filterProducts(adminState.products, adminState.productQuery, adminState.productCategoryFilter, adminState.productUnitFilter);
  if (adminState.productSoldOutOnly) products = products.filter((product) => productSoldOut(product, unitId));
  if (adminState.productDisabledOnly) products = products.filter((product) => productHasDisabled(product));
  const filtering = Boolean(adminState.productQuery.trim() || adminState.productCategoryFilter || adminState.productUnitFilter || adminState.productSoldOutOnly || adminState.productDisabledOnly);
  if (count) {
    count.textContent = filtering
      ? `${products.length} de ${adminState.products.length} produtos${products.length === 1 && canDo('canEditProducts') ? ' · Enter abre a edição' : ''}`
      : `${adminState.products.length} produtos`;
  }
  const hint = admin$('#product-stock-hint');
  if (hint) hint.classList.toggle('hidden', Boolean(unitId));
  if (!products.length) {
    const emptyMsg = adminState.productDisabledOnly
      ? 'Nenhum produto desativado.'
      : adminState.productSoldOutOnly
        ? 'Nenhum produto esgotado. 🎉'
        : 'Nenhum produto encontrado. Tente outra palavra ou limpe o filtro.';
    list.innerHTML = `<div class="empty-state my-4"><span class="empty-state__icon" aria-hidden="true">${adminState.productSoldOutOnly ? '🎉' : '🔎'}</span><p class="empty-state__text">${emptyMsg}</p>${filtering ? '<button type="button" data-clear-product-filters class="empty-state__action">Limpar filtros</button>' : ''}</div>`;
    return;
  }
  list.innerHTML = products.map((product) => `
    <article data-product-row="${escapeAdminHtml(product.id)}" class="py-3">
      <div class="flex flex-wrap items-center gap-3 sm:flex-nowrap">
        <div class="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-bolaria-sageLight">
          ${product.imagem ? `<img src="${escapeAdminHtml(product.imagem)}" alt="" class="h-full w-full object-cover" loading="lazy" />` : ''}
        </div>
        <div class="min-w-0 flex-1">
          <p class="truncate font-semibold">${product.comboItens?.length ? '<span class="mr-1 inline-block rounded-full bg-bolaria-creamWarm px-2 py-0.5 text-[11px] font-bold text-bolaria-oliveDark">🎁 Combo</span>' : ''}${escapeAdminHtml(product.nome)}${productOff(product) ? ' <span class="stock-off">Desativado</span>' : ''}</p>
          <p class="text-xs text-bolaria-forest/60">${escapeAdminHtml(categoryName(product.categoria))} · ${productPriceSummary(product)}${product.comboItens?.length ? ` · ${escapeAdminHtml(comboItemsSummary(product.comboItens))}` : ''}${productUnitsLabel(product) ? ` · <span class="${product.lojas.length ? '' : 'font-semibold text-red-700'}">${escapeAdminHtml(productUnitsLabel(product))}</span>` : ''}${productExpiryLabel(product) ? ` · <span class="font-semibold text-bolaria-oliveDark">${escapeAdminHtml(productExpiryLabel(product))}</span>` : ''}</p>
        </div>
        ${productActionsHtml(product)}
      </div>
      ${productStockHtml(product, unitId)}
    </article>
  `).join('');
  markMixedStockFlags(list);
}

/** Texto do campo do estoque → quantidade (vazio = 0). Lança erro com o nome do item. */
function parseStockQuantity(text, name) {
  const value = String(text ?? '').trim();
  if (!value) return 0;
  if (!/^\d+$/.test(value) || Number(value) > STOCK_MAX) throw new Error(`"${name}": use um número inteiro de 0 a ${STOCK_MAX}.`);
  return Number(value);
}

/**
 * Campo do estoque da lista: grava na hora para a loja escolhida. Com `stepping` (botões − e +), o campo
 * não trava durante a gravação e um número clicado nesse meio-tempo não é sobrescrito.
 */
async function saveListStock(input, { stepping = false, unitId = stockUnitId() } = {}) {
  if (!canDo('canEditStock')) return;
  const product = adminState.products.find((item) => item.id === input.dataset.stockProduct);
  if (!unitId || !product) return;
  const size = input.dataset.stockSize ? (product.tamanhos || []).find((item) => item.id === input.dataset.stockSize) : null;
  const name = `${product.nome}${size ? ` · ${size.nome}` : ''}`;
  const unit = adminState.units.find((item) => item.id === unitId);
  if (!unit) return;
  const key = input.dataset.stockInput;
  const previous = itemStock(product, size, unitId);
  let quantity;
  try {
    quantity = parseStockQuantity(input.value, name);
  } catch (error) {
    input.value = previous;
    throw error;
  }
  if (quantity === previous) return;
  const sent = String(input.value);
  const untouched = () => !stepping || String(input.value) === sent;
  if (!stepping) input.disabled = true;
  try {
    await adminRequest('/api/admin/stock', {
      method: 'PUT',
      body: JSON.stringify({ unitId, items: [{ productId: product.id, ...(size ? { variantId: size.id } : {}), quantity }] }),
    });
    unit.estoque = { ...(unit.estoque || {}), [key]: quantity };
  } catch (error) {
    if (untouched()) input.value = previous;
    throw error;
  } finally {
    if (!stepping) input.disabled = false;
  }
  // Sem redesenhar a lista (o Enter já levou o foco ao próximo campo): só o selo "Esgotado" se ainda na mesma loja.
  if (stockUnitId() === unitId) {
    if (untouched()) input.value = quantity;
    // O selo fica fora da pílula, à esquerda dela (no campo da linha).
    const field = input.parentElement.parentElement || input.parentElement;
    field.querySelector('.stock-out')?.remove();
    if (quantity === 0 && untouched() && !itemOff(product, size)) field.insertAdjacentHTML('afterbegin', '<span class="stock-out">Esgotado</span>');
    if (adminState.productSoldOutOnly) renderProductList();
  }
  return `${name}: ${quantity === 0 ? 'esgotado' : quantity} na ${unit.nome}.`;
}

/**
 * Botões − e + do estoque: mudam o campo na hora e gravam depois da pausa (STOCK_STEP_DELAY_MS).
 * Nunca ignoram um clique: se uma gravação está em andamento, a próxima espera por ela.
 * A loja (`unitId`) é capturada no clique para não gravar na loja errada se o filtro mudar antes dos 400 ms.
 */
function stepListStock(button, onSaved) {
  const input = button.parentElement?.querySelector('[data-stock-input]');
  const unitId = stockUnitId();
  if (!input || input.disabled || !unitId) return;
  const current = Number.parseInt(input.value, 10);
  const next = Math.min(STOCK_MAX, Math.max(0, (Number.isSafeInteger(current) ? current : 0) + Number(button.dataset.stockStep)));
  input.value = next;
  clearTimeout(input.stockStepTimer);
  input.stockStepTimer = setTimeout(() => {
    input.stockStepTimer = null;
    const previous = input.stockSaving || Promise.resolve();
    const saving = previous.catch(() => {}).then(() => saveListStock(input, { stepping: true, unitId }));
    input.stockSaving = saving;
    saving.then(onSaved, (error) => onSaved(null, error)).finally(() => {
      if (input.stockSaving === saving) input.stockSaving = null;
    });
  }, STOCK_STEP_DELAY_MS);
}

/** Caixas da lista ("Sem controle", "Somente agendado", "Desativado"): gravam na hora (valem em todas as lojas). */
async function saveStockFlag(box) {
  if (!canDo('canEditProducts')) return;
  const product = adminState.products.find((item) => item.id === box.dataset.stockProduct);
  if (!product) return;
  const allSizes = box.dataset.stockAll !== undefined;
  const size = !allSizes && box.dataset.stockSize ? (product.tamanhos || []).find((item) => item.id === box.dataset.stockSize) : null;
  const flag = box.dataset.stockFlag;
  const body = flag === 'untracked' ? { controlaEstoque: !box.checked }
    : flag === 'off' ? { desativado: box.checked }
      : { sobEncomenda: box.checked };
  box.disabled = true;
  try {
    const result = await adminRequest(`/api/admin/products/${encodeURIComponent(product.id)}/stock-flags`, {
      method: 'PATCH',
      body: JSON.stringify({ ...(allSizes ? { todosTamanhos: true } : {}), ...(size ? { variantId: size.id } : {}), ...body }),
    });
    const apply = (target, flags) => {
      target.controlaEstoque = flags.controlaEstoque;
      target.sobEncomenda = flags.sobEncomenda;
      target.disponivel = !flags.desativado;
    };
    if (allSizes || size) {
      for (const flags of result.tamanhos || []) {
        const item = (product.tamanhos || []).find((candidate) => candidate.id === flags.id);
        if (item) apply(item, flags);
      }
    } else {
      apply(product, result);
      for (const flags of result.tamanhos || []) {
        const item = (product.tamanhos || []).find((candidate) => candidate.id === flags.id);
        if (item) apply(item, flags);
      }
    }
    // O Worker apaga o estoque de quem deixou de ser controlado: a lista acompanha.
    const dropped = productStockItems(product).filter(({ size: item }) => !itemTracksStock(product, item))
      .map(({ size: item }) => (item ? `${product.id}|${item.id}` : product.id));
    for (const unit of adminState.units) {
      if (!unit.estoque) continue;
      unit.estoque = Object.fromEntries(Object.entries(unit.estoque).filter(([key]) => !dropped.includes(key)));
    }
  } finally {
    box.disabled = false;
  }
  renderProductList();
  if (adminState.editingProductId === product.id) editProduct(product, { scroll: false });
  const name = `${product.nome}${size ? ` · ${size.nome}` : allSizes ? ' · todos os tamanhos' : ''}`;
  if (body.sobEncomenda !== undefined) return `${name}: ${body.sobEncomenda ? 'somente agendado' : 'volta para pronta entrega'}.`;
  if (body.desativado !== undefined) return `${name}: ${body.desativado ? 'desativado (some do cardápio)' : 'ativado (volta ao cardápio)'}.`;
  return `${name}: ${body.controlaEstoque ? 'com controle de estoque (sem lançamento = esgotado)' : 'sem controle de estoque'}.`;
}

function productPriceSummary(product) {
  const sizes = product.tamanhos || [];
  if (sizes.length) {
    const lowest = Math.min(...sizes.map((size) => size.preco));
    return `${sizes.length} ${sizes.length === 1 ? 'tamanho' : 'tamanhos'} · a partir de ${formatAdminPrice(lowest)}`;
  }
  return product.preco == null ? 'Sem preço' : formatAdminPrice(product.preco);
}

/* ---------- Tamanhos do produto ---------- */

/** Valida as linhas de tamanho do formulário e devolve o formato da API. */
function collectProductSizes(rows) {
  const filled = rows.filter((row) => row.nome.trim() || String(row.preco).trim());
  if (filled.length > MAX_PRODUCT_SIZES) throw new Error(`Cadastre no máximo ${MAX_PRODUCT_SIZES} tamanhos.`);
  const names = new Set();
  return filled.map((row) => {
    const nome = row.nome.trim();
    if (!nome || nome.length > 40) throw new Error('Dê um nome com até 40 caracteres para cada tamanho.');
    if (names.has(nome.toLowerCase())) throw new Error(`O tamanho "${nome}" está repetido.`);
    names.add(nome.toLowerCase());
    const raw = String(row.preco).trim();
    const preco = Number(raw);
    if (raw === '' || !Number.isFinite(preco) || preco < 0 || preco > 100000
      || Math.abs(preco * 100 - Math.round(preco * 100)) > 1e-6) {
      throw new Error(`Informe o preço do tamanho "${nome}" entre R$ 0,00 e R$ 100.000,00.`);
    }
    return { ...(row.id ? { id: row.id } : {}), nome, preco, controlaEstoque: row.controlaEstoque !== false, sobEncomenda: row.sobEncomenda === true, disponivel: row.disponivel !== false };
  });
}

function sizeRowHtml(size = {}) {
  return `
    <div data-size-row data-size-id="${escapeAdminHtml(size.id || '')}" class="flex flex-wrap items-center gap-2 rounded-xl bg-bolaria-sageLight/50 p-2">
      <input data-size-name aria-label="Nome do tamanho" maxlength="40" placeholder="Ex.: Médio" value="${escapeAdminHtml(size.nome || '')}" class="min-w-[8rem] flex-1 rounded-lg border border-bolaria-sage/40 px-2.5 py-2 text-sm" />
      <input data-size-price aria-label="Preço do tamanho em reais" type="number" min="0" max="100000" step="0.01" placeholder="R$" value="${size.preco ?? ''}" class="w-24 rounded-lg border border-bolaria-sage/40 px-2.5 py-2 text-sm" />
      <label class="stock-flag"><input type="checkbox" data-size-untracked ${size.id && size.controlaEstoque !== true ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> Sem controle</label>
      <label class="stock-flag"><input type="checkbox" data-size-scheduled ${size.sobEncomenda === true ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> Somente agendado</label>
      <label class="stock-flag"><input type="checkbox" data-size-off ${size.disponivel === false ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> Desativado</label>
      <button type="button" data-remove-size class="rounded-full px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50" aria-label="Remover tamanho">Remover</button>
    </div>`;
}

function readSizeRows() {
  return [...admin$('#size-rows').querySelectorAll('[data-size-row]')].map((row) => ({
    id: row.dataset.sizeId || '',
    nome: row.querySelector('[data-size-name]').value,
    preco: row.querySelector('[data-size-price]').value,
    controlaEstoque: !row.querySelector('[data-size-untracked]').checked,
    sobEncomenda: row.querySelector('[data-size-scheduled]').checked,
    disponivel: !row.querySelector('[data-size-off]')?.checked,
  }));
}

function updatePriceFieldForSizes() {
  const hasSizes = admin$('#size-rows').querySelector('[data-size-row]') !== null;
  const price = admin$('#product-form').elements.namedItem('preco');
  price.required = !hasSizes;
  price.disabled = hasSizes;
  admin$('#add-default-sizes').classList.toggle('hidden', hasSizes);
  // Com tamanhos, "Sem controle" vale em cada tamanho.
  admin$('#product-untracked-field')?.classList.toggle('hidden', hasSizes);
  admin$('#product-off-field')?.classList.toggle('hidden', hasSizes);
}

function renderSizeRows(sizes = []) {
  admin$('#size-rows').innerHTML = sizes.map(sizeRowHtml).join('');
  updatePriceFieldForSizes();
}

function addSizeRows(sizes) {
  const container = admin$('#size-rows');
  if (container.querySelectorAll('[data-size-row]').length + sizes.length > MAX_PRODUCT_SIZES) {
    throw new Error(`Cadastre no máximo ${MAX_PRODUCT_SIZES} tamanhos.`);
  }
  container.insertAdjacentHTML('beforeend', sizes.map(sizeRowHtml).join(''));
  updatePriceFieldForSizes();
  container.querySelector('[data-size-row]:last-child [data-size-name]')?.focus();
}

/* ---------- Combos (F4) ---------- */
function comboEligibleProducts() {
  return adminState.products.filter((p) => !(p.comboItens?.length) && p.id !== adminState.editingProductId);
}

function comboItemsSummary(items = []) {
  return items.map((item) => {
    const prod = adminState.products.find((p) => p.id === item.productId);
    const variant = item.variantId ? (prod?.tamanhos || []).find((s) => s.id === item.variantId) : null;
    const label = prod ? `${prod.nome}${variant ? ` (${variant.nome})` : ''}` : 'Item';
    return `${item.quantity}× ${label}`;
  }).join(' + ');
}

function comboVariantOptionsHtml(productId, selectedVariantId = '') {
  const prod = adminState.products.find((p) => p.id === productId);
  const sizes = prod?.tamanhos || [];
  if (!sizes.length) return '';
  return sizes.map((s) => `<option value="${escapeAdminHtml(s.id)}" ${s.id === selectedVariantId ? 'selected' : ''}>${escapeAdminHtml(s.nome)} (${formatAdminPrice(s.preco)})</option>`).join('');
}

function comboItemRowHtml(item = {}) {
  const eligible = comboEligibleProducts();
  const selectedId = item.productId || eligible[0]?.id || '';
  const variantOptions = comboVariantOptionsHtml(selectedId, item.variantId || '');
  return `
    <div data-combo-row class="flex flex-wrap items-center gap-2 rounded-xl bg-bolaria-sageLight/50 p-2">
      <select data-combo-product aria-label="Produto do combo" class="min-w-[10rem] flex-1 rounded-lg border border-bolaria-sage/40 bg-white px-2.5 py-2 text-sm">
        ${eligible.map((p) => `<option value="${escapeAdminHtml(p.id)}" ${p.id === selectedId ? 'selected' : ''}>${escapeAdminHtml(p.nome)}</option>`).join('')}
      </select>
      <select data-combo-variant aria-label="Tamanho do item" class="${variantOptions ? '' : 'hidden '}w-36 rounded-lg border border-bolaria-sage/40 bg-white px-2 py-2 text-sm">${variantOptions}</select>
      <input data-combo-qty aria-label="Quantidade" type="number" min="1" max="20" step="1" value="${item.quantity || 1}" class="w-16 rounded-lg border border-bolaria-sage/40 bg-white px-2 py-2 text-sm tnum" />
      <button type="button" data-remove-combo-item class="rounded-full px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Remover</button>
    </div>`;
}

function updateComboSumPreview() {
  const el = admin$('#combo-sum-preview');
  const container = admin$('#combo-item-rows');
  if (!el || !container) return;
  let total = 0;
  for (const row of container.querySelectorAll('[data-combo-row]')) {
    const productId = row.querySelector('[data-combo-product]')?.value;
    const variantId = row.querySelector('[data-combo-variant]')?.value || '';
    const qty = Math.max(1, Number(row.querySelector('[data-combo-qty]')?.value) || 1);
    const prod = adminState.products.find((p) => p.id === productId);
    const variant = variantId ? (prod?.tamanhos || []).find((s) => s.id === variantId) : null;
    const unitPrice = variant ? variant.preco : (prod?.preco || 0);
    total += unitPrice * qty;
  }
  el.textContent = total > 0 ? `Soma avulsa: ${formatAdminPrice(total)}` : '';
}

function updateComboBuilder() {
  const form = admin$('#product-form');
  const isCombo = Boolean(form?.elements?.namedItem?.('ehCombo')?.checked);
  const builder = admin$('#combo-builder');
  if (builder) builder.classList.toggle('hidden', !isCombo);
  admin$('#product-sizes-fieldset')?.classList.toggle('hidden', isCombo);
  if (isCombo) {
    renderSizeRows([]);
    const untracked = form.elements.namedItem('semControle');
    if (untracked) untracked.checked = true;
    const rows = admin$('#combo-item-rows');
    if (rows && !rows.querySelector('[data-combo-row]') && comboEligibleProducts().length) {
      rows.insertAdjacentHTML('beforeend', comboItemRowHtml());
    }
    updateComboSumPreview();
  }
}

function renderComboItemRows(items = []) {
  const container = admin$('#combo-item-rows');
  if (!container) return;
  container.innerHTML = items.map(comboItemRowHtml).join('');
  updateComboSumPreview();
}

function collectComboItems(form) {
  if (!form?.elements?.namedItem?.('ehCombo')?.checked) return [];
  const rows = [...(admin$('#combo-item-rows')?.querySelectorAll?.('[data-combo-row]') || [])];
  if (!rows.length) throw new Error('Adicione pelo menos um item ao combo.');
  const seen = new Set();
  return rows.map((row) => {
    const productId = row.querySelector('[data-combo-product]')?.value || '';
    const variantSelect = row.querySelector('[data-combo-variant]');
    const variantId = variantSelect && !variantSelect.classList.contains('hidden') ? variantSelect.value : '';
    const quantity = Number(row.querySelector('[data-combo-qty]')?.value);
    if (!productId) throw new Error('Escolha o produto de cada item do combo.');
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new Error('A quantidade de cada item do combo deve ser entre 1 e 20.');
    }
    const key = `${productId}|${variantId}`;
    if (seen.has(key)) throw new Error('Não repita o mesmo produto e tamanho no combo; aumente a quantidade.');
    seen.add(key);
    return { productId, variantId, quantity };
  });
}

function renderCategoryOptions(selectedId = '') {
  const select = admin$('#product-form').elements.namedItem('categoria');
  select.innerHTML = '<option value="" disabled selected>Selecione ou cadastre uma categoria</option>' + adminState.categories
    .map((category) => `<option value="${escapeAdminHtml(category.id)}">${escapeAdminHtml(category.nome)}</option>`)
    .join('');
  if (selectedId) select.value = selectedId;
}

function renderCategoryList() {
  const list = admin$('#category-list');
  list.innerHTML = adminState.categories.map((category) => `
    <div class="flex items-center justify-between gap-2 rounded-xl bg-bolaria-cream px-3 py-2">
      <span class="flex min-w-0 items-center gap-2 text-sm font-medium">
        <span class="h-3 w-3 shrink-0 rounded-full" style="background:${escapeAdminHtml(category.cor)}"></span>
        <span class="truncate">${escapeAdminHtml(category.nome)}</span>
      </span>
      <label class="ml-auto flex shrink-0 items-center gap-1.5 text-xs font-semibold" title="Os produtos desta categoria só podem ser pedidos junto com um bolo">
        <input type="checkbox" data-category-needs-cake="${escapeAdminHtml(category.id)}" ${category.precisaBolo ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> Só com bolo
      </label>
      <label class="flex shrink-0 items-center gap-1.5 text-xs font-semibold" title="Desmarque em pudim, broa etc.: uma cobertura não pode ir só com eles" ${category.precisaBolo ? 'hidden' : ''}>
        <input type="checkbox" data-category-counts-cake="${escapeAdminHtml(category.id)}" ${category.contaComoBolo !== false ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" /> Conta como bolo
      </label>
      <button type="button" data-delete-category="${escapeAdminHtml(category.id)}" class="shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Excluir</button>
    </div>
  `).join('');
  admin$('#category-form').querySelector('button[type="submit"]').disabled = adminState.categories.length >= 30;
  admin$('#category-form').querySelector('button[type="submit"]').classList.toggle('opacity-50', adminState.categories.length >= 30);
}

function applyMenu(menu) {
  adminState.categories = menu.categories;
  adminState.products = menu.products;
  adminState.units = menu.units || [];
  renderCategoryOptions();
  renderCategoryList();
  renderProductCategoryFilter();
  renderProductUnitFilter();
  // Lojas novas ou renomeadas entram no formulário sem perder o que já foi marcado.
  const productForm = admin$('#product-form');
  renderProductUnitOptions(productForm ? readProductUnits(productForm) || [] : []);
  renderProductList();
  renderUnitList();
  admin$('#empty-catalog').classList.toggle('hidden', adminState.products.length > 0);
}

async function refreshCashierMenu() {
  const { unitId, permissions } = adminState.session;
  const menu = await adminRequest('/api/menu');
  adminState.units = (menu.units || []).filter((unit) => unit.id === unitId);
  renderPublicMenuLinks();
  renderStoreToday();
  applyStoreLabel(adminState.units);
  if (!canShowAdminTab('cardapio') || !adminState.units.length) return;
  if (permissions?.canEditStock) {
    const { items } = await adminRequest(`/api/admin/stock?unit=${encodeURIComponent(unitId)}`);
    adminState.units[0].estoque = Object.fromEntries(items.map(({ productId, variantId, quantity }) => [
      variantId ? `${productId}|${variantId}` : productId, quantity,
    ]));
  }
  adminState.categories = menu.categories;
  adminState.products = menu.products.filter((product) => productInUnit(product, unitId));
  adminState.productUnitFilter = unitId;
  renderProductCategoryFilter();
  // Caixa com "Criar e editar produtos" ou "categorias" (0036) usa os mesmos formulários do Super Admin.
  if (permissions?.canEditProducts) renderCategoryOptions();
  if (permissions?.canEditCategories) renderCategoryList();
  renderProductList();
  admin$('#empty-catalog').classList.toggle('hidden', adminState.products.length > 0);
}

async function refreshMenu() {
  if (isCashier()) return refreshCashierMenu();
  const [menu, settings] = await Promise.all([
    adminRequest('/api/menu'),
    adminRequest('/api/admin/units'),
  ]);
  const settingsById = new Map((settings.units || []).map((unit) => [unit.id, unit]));
  menu.units = (menu.units || []).map((unit) => {
    const delivery = settingsById.get(unit.id) || {};
    return {
      ...unit,
      deliveryOriginAddress: delivery.delivery_origin_address || '',
      deliveryFeeCents: Number.isSafeInteger(delivery.delivery_fee_cents) ? delivery.delivery_fee_cents : null,
    };
  });
  applyMenu(menu);
  applyStoreLabel(menu.units); // "<LOJA> · CURITIBA" na tela de descanso
}

function revokeProductPreviewUrl() {
  if (adminState.previewObjectUrl) {
    URL.revokeObjectURL(adminState.previewObjectUrl);
    adminState.previewObjectUrl = '';
  }
}

function setProductDietaryFlags(form, selos = []) {
  const selected = new Set(Array.isArray(selos) ? selos : []);
  for (const box of form.querySelectorAll?.('input[name="selo"]') || []) {
    box.checked = selected.has(box.value);
  }
}

function readProductDietaryFlags(form) {
  return [...(form.querySelectorAll?.('input[name="selo"]:checked') || [])].map((box) => box.value);
}

const IMAGE_CROP_STAGE_SIZE = 200;
const imageCropState = { active: false, zoom: 1, x: 0, y: 0, naturalW: 0, naturalH: 0 };

function resetImageCrop() {
  imageCropState.active = false;
  imageCropState.zoom = 1;
  imageCropState.x = 0;
  imageCropState.y = 0;
  imageCropState.naturalW = 0;
  imageCropState.naturalH = 0;
  const zoomInput = admin$('#image-crop-zoom');
  if (zoomInput) zoomInput.value = '1';
  admin$('#image-crop-wrap')?.classList.add('hidden');
  admin$('#image-preview-static')?.classList.remove('hidden');
}

function clampImageCrop(state = imageCropState, stageSize = IMAGE_CROP_STAGE_SIZE) {
  const zoom = Math.min(3, Math.max(1, Number(state.zoom) || 1));
  state.zoom = zoom;
  if (!state.naturalW || !state.naturalH) {
    state.x = 0;
    state.y = 0;
    return state;
  }
  const baseScale = Math.max(stageSize / state.naturalW, stageSize / state.naturalH);
  const dispW = state.naturalW * baseScale * zoom;
  const dispH = state.naturalH * baseScale * zoom;
  const maxX = Math.max(0, (dispW - stageSize) / 2);
  const maxY = Math.max(0, (dispH - stageSize) / 2);
  state.x = Math.min(maxX, Math.max(-maxX, Number(state.x) || 0));
  state.y = Math.min(maxY, Math.max(-maxY, Number(state.y) || 0));
  return state;
}

function renderImageCropTransform() {
  const img = admin$('#image-crop-img');
  if (!img || !imageCropState.naturalW || !imageCropState.naturalH) return;
  clampImageCrop(imageCropState);
  const baseScale = Math.max(IMAGE_CROP_STAGE_SIZE / imageCropState.naturalW, IMAGE_CROP_STAGE_SIZE / imageCropState.naturalH);
  const dispW = imageCropState.naturalW * baseScale * imageCropState.zoom;
  const dispH = imageCropState.naturalH * baseScale * imageCropState.zoom;
  img.style.width = `${dispW}px`;
  img.style.height = `${dispH}px`;
  img.style.transform = `translate(calc(-50% + ${imageCropState.x}px), calc(-50% + ${imageCropState.y}px))`;
}

/** Converte o estado de arrastar+zoom no retângulo exato (sx, sy, sw, sh) da imagem original. */
function computeCropRect(naturalW, naturalH, { zoom = 1, x = 0, y = 0, stageSize = IMAGE_CROP_STAGE_SIZE } = {}) {
  const safeZoom = Math.min(3, Math.max(1, Number(zoom) || 1));
  const baseScale = Math.max(stageSize / naturalW, stageSize / naturalH);
  const totalScale = baseScale * safeZoom;
  const dispW = naturalW * totalScale;
  const dispH = naturalH * totalScale;
  const maxX = Math.max(0, (dispW - stageSize) / 2);
  const maxY = Math.max(0, (dispH - stageSize) / 2);
  const clampedX = Math.min(maxX, Math.max(-maxX, Number(x) || 0));
  const clampedY = Math.min(maxY, Math.max(-maxY, Number(y) || 0));
  const sw = Math.min(naturalW, stageSize / totalScale);
  const sh = Math.min(naturalH, stageSize / totalScale);
  const sx = Math.min(naturalW - sw, Math.max(0, (naturalW - sw) / 2 - clampedX / totalScale));
  const sy = Math.min(naturalH - sh, Math.max(0, (naturalH - sh) / 2 - clampedY / totalScale));
  return { sx, sy, sw, sh };
}

function setupImageCropper() {
  const stage = admin$('#image-crop-stage');
  const zoomInput = admin$('#image-crop-zoom');
  const resetBtn = admin$('#image-crop-reset');
  if (!stage || !zoomInput) return;

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;

  stage.addEventListener('pointerdown', (event) => {
    if (!imageCropState.active) return;
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    originX = imageCropState.x;
    originY = imageCropState.y;
    stage.setPointerCapture?.(event.pointerId);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    imageCropState.x = originX + (event.clientX - startX);
    imageCropState.y = originY + (event.clientY - startY);
    renderImageCropTransform();
  });
  const stopDrag = () => { dragging = false; };
  stage.addEventListener('pointerup', stopDrag);
  stage.addEventListener('pointercancel', stopDrag);

  zoomInput.addEventListener('input', () => {
    imageCropState.zoom = Number(zoomInput.value) || 1;
    renderImageCropTransform();
  });
  resetBtn?.addEventListener('click', () => {
    imageCropState.zoom = 1;
    imageCropState.x = 0;
    imageCropState.y = 0;
    zoomInput.value = '1';
    renderImageCropTransform();
  });
}

function startImageCropPreview(previewUrl) {
  const cropWrap = admin$('#image-crop-wrap');
  const cropImg = admin$('#image-crop-img');
  const staticImg = admin$('#image-preview-static');
  const zoomInput = admin$('#image-crop-zoom');
  if (!cropWrap || !cropImg) {
    const fallback = admin$('#image-preview img');
    if (fallback) fallback.src = previewUrl;
    admin$('#image-preview')?.classList.remove('hidden');
    return;
  }
  imageCropState.active = true;
  imageCropState.zoom = 1;
  imageCropState.x = 0;
  imageCropState.y = 0;
  if (zoomInput) zoomInput.value = '1';
  staticImg?.classList.add('hidden');
  cropWrap.classList.remove('hidden');
  admin$('#image-preview')?.classList.remove('hidden');
  cropImg.onload = () => {
    imageCropState.naturalW = cropImg.naturalWidth || 0;
    imageCropState.naturalH = cropImg.naturalHeight || 0;
    renderImageCropTransform();
  };
  cropImg.src = previewUrl;
}

function resetProductForm() {
  const form = admin$('#product-form');
  form.reset();
  revokeProductPreviewUrl();
  adminState.editingProductId = '';
  adminState.imageKey = '';
  adminState.imageUrl = '';
  admin$('#product-form-title').textContent = 'Novo produto';
  admin$('#cancel-product-edit').classList.add('hidden');
  admin$('#image-preview').classList.add('hidden');
  resetImageCrop();
  (admin$('#image-preview-static') || admin$('#image-preview img'))?.removeAttribute('src');
  admin$('#image-crop-img')?.removeAttribute('src');
  renderSizeRows();
  const ehCombo = form.elements.namedItem('ehCombo');
  if (ehCombo) ehCombo.checked = false;
  renderComboItemRows([]);
  updateComboBuilder();
  setProductUnitsMode(null);
  setProductDietaryFlags(form, []);
  const semValidade = form.elements.namedItem('semValidade');
  if (semValidade) semValidade.checked = true;
  updateExpiryField(form);
  updateLeadTimeField();
  admin$('#product-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function editProduct(product, { scroll = true } = {}) {
  const form = admin$('#product-form');
  revokeProductPreviewUrl();
  adminState.editingProductId = product.id;
  adminState.imageKey = product.imageKey || '';
  adminState.imageUrl = product.imagem || '';
  renderCategoryOptions(product.categoria);
  form.elements.namedItem('nome').value = product.nome;
  form.elements.namedItem('descricao').value = product.descricao || '';
  form.elements.namedItem('preco').value = product.preco ?? '';
  form.elements.namedItem('tags').value = (product.tags || []).join(', ');
  setProductDietaryFlags(form, product.selos || []);
  form.elements.namedItem('semControle').checked = product.controlaEstoque !== true;
  form.elements.namedItem('sobEncomenda').checked = product.sobEncomenda === true;
  form.elements.namedItem('desativado').checked = product.disponivel === false;
  form.elements.namedItem('antecedenciaHoras').value = product.antecedenciaHoras ?? '';
  form.elements.namedItem('image').value = '';
  const semValidade = form.elements.namedItem('semValidade');
  const validoAte = form.elements.namedItem('validoAte');
  if (semValidade) semValidade.checked = !product.validoAte;
  if (validoAte) validoAte.value = product.validoAte || '';
  updateExpiryField(form);
  renderSizeRows(product.tamanhos || []);
  const ehCombo = form.elements.namedItem('ehCombo');
  const hasCombo = Array.isArray(product.comboItens) && product.comboItens.length > 0;
  if (ehCombo) ehCombo.checked = hasCombo;
  renderComboItemRows(hasCombo ? product.comboItens : []);
  updateComboBuilder();
  updateLeadTimeField();
  setProductUnitsMode(product.lojas);
  admin$('#product-form-title').textContent = 'Editar produto';
  admin$('#cancel-product-edit').classList.remove('hidden');
  resetImageCrop();
  admin$('#image-preview').classList.toggle('hidden', !adminState.imageUrl);
  const staticPreview = admin$('#image-preview-static') || admin$('#image-preview img');
  if (adminState.imageUrl && staticPreview) staticPreview.src = adminState.imageUrl;
  if (scroll) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function convertImageToWebP(file, crop = null) {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('A foto original deve ter até 5 MB.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Envie uma imagem JPG, PNG ou WebP.');
  }
  const shouldCrop = Boolean(crop?.active);
  if (file.type === 'image/webp' && !shouldCrop) return file;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Não foi possível abrir esta imagem para conversão.');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Este navegador não permite converter imagens.');
    if (shouldCrop) {
      const { sx, sy, sw, sh } = computeCropRect(bitmap.width, bitmap.height, crop);
      const outSize = Math.min(900, Math.max(300, Math.round(Math.min(sw, sh))));
      canvas.width = outSize;
      canvas.height = outSize;
      context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outSize, outSize);
    } else {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      context.drawImage(bitmap, 0, 0);
    }
    const webp = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    if (!webp || webp.type !== 'image/webp') throw new Error('Este navegador não conseguiu converter a imagem para WebP.');
    if (webp.size > MAX_IMAGE_BYTES) throw new Error('A imagem convertida excede o limite de 5 MB.');
    const name = file.name.replace(/\.[^.]+$/, '') || 'produto';
    return new File([webp], `${name}.webp`, { type: 'image/webp', lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}

/** Algum agendamento: o produto ou um dos tamanhos "Somente agendado". */
function productNeedsLeadTime(form = admin$('#product-form')) {
  return form.elements.namedItem('sobEncomenda').checked
    || [...(admin$('#size-rows')?.querySelectorAll?.('[data-size-scheduled]') || [])].some((box) => box.checked);
}

/** A antecedência só aparece quando o produto ou um tamanho é "Somente agendado". */
function updateLeadTimeField() {
  admin$('#lead-time-field').classList.toggle('hidden', !productNeedsLeadTime());
}

/** Campo "Mostrar até" só aparece quando "Sem validade" está desmarcada (I28). */
function updateExpiryField(form = admin$('#product-form')) {
  const box = form?.elements?.namedItem?.('semValidade');
  const field = admin$('#product-expiry-field');
  if (!box || !field) return;
  const noExpiry = box.checked !== false;
  field.classList.toggle('hidden', noExpiry);
  const input = form.elements.namedItem('validoAte');
  if (input) {
    input.disabled = noExpiry;
    input.required = !noExpiry;
  }
}

/** null = sem validade; "AAAA-MM-DD" = último dia. O Caixa não envia o campo. */
function readProductExpiry(form) {
  if (isCashier()) return undefined;
  const box = form?.elements?.namedItem?.('semValidade');
  if (!box || box.checked) return null;
  const value = String(form.elements.namedItem('validoAte')?.value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Escolha a data em "Mostrar até" ou marque "Sem validade".');
  }
  return value;
}

/** Antecedência em horas inteiras (0 a 720); em branco ou fora de encomenda, null (usa a da loja). */
function readLeadTimeHours(form) {
  if (!productNeedsLeadTime(form)) return null;
  const raw = adminFormValue(form, 'antecedenciaHoras').trim();
  if (raw === '') return null;
  const hours = Number(raw);
  if (!Number.isSafeInteger(hours) || hours < 0 || hours > 720) {
    throw new Error('Informe a antecedência em horas inteiras, de 0 a 720, ou deixe em branco para usar a da loja.');
  }
  return hours;
}

async function saveProduct(event) {
  event.preventDefault();
  if (adminState.savingProduct) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector?.('button[type="submit"], button:not([type])');
  adminState.savingProduct = true;
  if (submitButton) submitButton.disabled = true;
  try {
    const comboItens = collectComboItems(form);
    const tamanhos = comboItens.length ? [] : collectProductSizes(readSizeRows());
    const antecedenciaHoras = readLeadTimeHours(form);
    // O Caixa não escolhe lojas nem validade: o Worker garante dos dois lados.
    const lojas = isCashier() ? undefined : readProductUnits(form);
    const validoAte = readProductExpiry(form);
    if (Array.isArray(lojas) && !lojas.length
      && !(await askConfirm('Nenhuma loja marcada: o produto não vai aparecer em nenhum cardápio. Salvar assim?', { title: 'Salvar sem lojas', okLabel: 'Salvar assim' }))) return;
    const rawPrice = adminFormValue(form, 'preco').trim();
    const parsedPrice = tamanhos.length ? Math.min(...tamanhos.map((size) => size.preco)) : Number(rawPrice);
    if (!tamanhos.length && (rawPrice === '' || !Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 100000)) {
      throw new Error('Informe o preço do produto entre R$ 0,00 e R$ 100.000,00.');
    }

    const setSubmitText = (text) => { if (submitButton) submitButton.textContent = text; };
    const selectedImage = form.elements.namedItem('image').files[0];
    if (selectedImage) {
      setSubmitText('Convertendo foto…');
      const imageFile = await convertImageToWebP(selectedImage, imageCropState.active ? imageCropState : null);
      setSubmitText('Enviando foto…');
      const upload = new FormData();
      upload.set('image', imageFile, imageFile.name);
      const result = await adminRequest('/api/admin/upload', { method: 'POST', body: upload });
      adminState.imageKey = result.imageKey;
      adminState.imageUrl = result.imageUrl;
    }
    setSubmitText('Salvando produto…');

    const product = {
      nome: adminFormValue(form, 'nome').trim(),
      categoria: adminFormValue(form, 'categoria'),
      descricao: adminFormValue(form, 'descricao').trim(),
      preco: parsedPrice,
      tamanhos,
      tags: adminFormValue(form, 'tags').split(',').map((tag) => tag.trim()).filter(Boolean),
      selos: readProductDietaryFlags(form),
      imageKey: adminState.imageKey,
      controlaEstoque: !form.elements.namedItem('semControle').checked,
      sobEncomenda: form.elements.namedItem('sobEncomenda').checked,
      // Com tamanhos, quem desativa são os tamanhos ("Desativado" em cada linha).
      disponivel: tamanhos.length ? true : !form.elements.namedItem('desativado').checked,
      antecedenciaHoras,
      lojas,
      comboItens,
      ...(validoAte !== undefined ? { validoAte } : {}),
    };
    if (adminState.editingProductId) {
      await adminRequest(`/api/admin/products/${encodeURIComponent(adminState.editingProductId)}`, {
        method: 'PUT',
        body: JSON.stringify(product),
      });
    } else {
      await adminRequest('/api/admin/products', { method: 'POST', body: JSON.stringify(product) });
    }
    resetProductForm();
    await refreshMenu();
    showFeedback('Produto salvo. O cardápio público já pode exibir a alteração.');
  } finally {
    adminState.savingProduct = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = 'Salvar produto';
    }
  }
}

/** "Só com bolo" na lista de categorias: grava na hora (PATCH) e desfaz a caixa se falhar. */
async function saveCategoryNeedsCake(box) {
  const id = box.dataset.categoryNeedsCake;
  const category = adminState.categories.find((item) => item.id === id);
  box.disabled = true;
  try {
    await adminRequest(`/api/admin/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ precisaBolo: box.checked }),
    });
    if (category) category.precisaBolo = box.checked;
  } catch (error) {
    box.checked = !box.checked;
    throw error;
  } finally {
    box.disabled = false;
  }
  const name = category?.nome || 'Categoria';
  renderCategoryList(); // "Conta como bolo" só aparece nas categorias sem "Só com bolo"
  return box.checked
    ? `${name}: só pode ser pedida junto com um bolo.`
    : `${name}: pode ser pedida sozinha.`;
}

/** "Conta como bolo" (0037): desmarcado (pudim, broa…), uma cobertura não pode ir só com esta categoria. */
async function saveCategoryCountsCake(box) {
  const id = box.dataset.categoryCountsCake;
  const category = adminState.categories.find((item) => item.id === id);
  box.disabled = true;
  try {
    await adminRequest(`/api/admin/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ contaComoBolo: box.checked }),
    });
    if (category) category.contaComoBolo = box.checked;
  } catch (error) {
    box.checked = !box.checked;
    throw error;
  } finally {
    box.disabled = false;
  }
  const name = category?.nome || 'Categoria';
  return box.checked
    ? `${name}: conta como bolo para as coberturas.`
    : `${name}: não conta como bolo (cobertura não vai só com ela).`;
}

async function addCategory(event) {
  event.preventDefault();
  const form = event.currentTarget;
  await adminRequest('/api/admin/categories', {
    method: 'POST',
    body: JSON.stringify({
      nome: adminFormValue(form, 'nome').trim(),
      icone: adminFormValue(form, 'icone').trim() || 'cake',
      cor: adminFormValue(form, 'cor'),
      descricao: adminFormValue(form, 'descricao').trim(),
      precisaBolo: form.elements.namedItem('precisaBolo')?.checked === true,
    }),
  });
  form.reset();
  form.elements.namedItem('icone').value = 'cake';
  syncIconChoice(admin$('#category-icon'));
  form.elements.namedItem('cor').value = '#688048';
  await refreshMenu();
  showFeedback('Categoria adicionada.');
}
