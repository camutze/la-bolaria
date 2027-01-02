/**
 * La Bolaria · Cardápio compartilhado entre as lojas.
 *
 * Categorias, produtos, preços, fotos e disponibilidade vêm de `/api/menu` e são
 * cadastrados no painel administrativo. A loja ativa chega pelo parâmetro `?unidade=`.
 */

const CATEGORIA_TODOS = { id: 'todos', nome: 'Todos', icone: 'layout-grid', cor: '#3B4B26' };
const COR_PADRAO = '#688048';
const safeHexColor = (color) => (/^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : COR_PADRAO);

let categorias = [CATEGORIA_TODOS];
let menuCategorias = []; // categorias cadastradas; `categorias` = Todos + Promoções (se houver) + estas
let bolos = [];

function requestedUnitId() {
  return new URLSearchParams(window.location.search).get('unidade') || '';
}

let unidades = [];

/** Remove acentos e caixa ("Fubá" → "fuba"). */
function normalize(text) {
  return (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Mistura uma cor com branco (p > 0) ou com preto (p < 0). */
function clarear(hex, p) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.max(0, Math.min(255, Math.round(p >= 0 ? c + (255 - c) * p : c * (1 + p))));
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** A sacola é separada por loja. */
function storageKey() {
  return `labolaria-${state.unidadeId || 'sem-loja'}:sacola`;
}

const state = {
  categoria: 'todos',
  busca: '',
  sacola: {}, // { [chave]: quantidade }; chave = id do produto ou "produto|tamanho"
  tamanhoEscolhido: {}, // { [id do produto]: id do tamanho selecionado no card }
  unidadeId: requestedUnitId(),
  quando: 'asap', // 'asap' (o quanto antes) ou 'scheduled' (agendado)
  diaAgenda: null, // dia aberto na escolha de horário
  agendamento: null, // { data, faixa, label } escolhidos
  cupom: null, // { code, discountType, discountValue, minSubtotalCents, … } conferido pelo Worker
  cupomLink: '', // código vindo de um link (?cupom=), à espera de produtos na sacola
};
// Agenda carregada para os itens da sacola (key = ids dos produtos); days null = carregando.
let agendaState = { key: null, days: null, error: '' };
let agendaRequest = 0;
let orderSubmitting = false;

const $ = (sel) => document.querySelector(sel);

/** Texto seguro para HTML, inclusive dentro de atributos (aspas também; ver docs/SEGURANCA.md, S1). */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

/* ---------- Produtos com tamanhos e sacola (persistida no navegador) ---------- */
function bagKey(productId, sizeId = '') {
  return sizeId ? `${productId}|${sizeId}` : productId;
}

/** Resolve uma chave da sacola para produto, tamanho, nome e preço; null se não puder ser pedida. */
function bagEntry(key) {
  const [productId, sizeId = ''] = key.split('|');
  const product = bolos.find((b) => b.id === productId);
  if (!product || product.disponivel === false) return null;
  const sizes = product.tamanhos || [];
  if (!sizes.length) {
    return sizeId || !isValidPrice(product.preco)
      ? null
      : withPromotion({ key, product, size: null, nome: product.nome });
  }
  const size = sizes.find((candidate) => candidate.id === sizeId);
  if (!size || size.disponivel === false || !isValidPrice(size.preco)) return null;
  return withPromotion({ key, product, size, nome: `${product.nome} · ${size.nome}` });
}

/** Completa a entrada da sacola com o preço (já com o desconto no ar) e o preço de tabela. */
function withPromotion(entry) {
  const info = priceInfo(entry.product, entry.size);
  return { ...entry, preco: info.cents / 100, precoTabela: info.listCents / 100, promo: info.promo };
}

function availableSizes(product) {
  return (product.tamanhos || []).filter((size) => size.disponivel !== false && isValidPrice(size.preco));
}

/* ---------- Estoque (I13) ---------- */
// Item controlado (controlaEstoque no produto sem tamanhos, ou no tamanho; nunca "Somente agendado"):
// a quantidade é a de unidade.estoque ("produto" ou "produto|tamanho") e, sem a chave, 0. Zerado
// fica "Esgotado": não dá para pedir nem agendar. O Worker confere de novo (cloudflare/stock.mjs).
function stockTracked(key) {
  const [productId, sizeId] = String(key).split('|');
  const product = bolos.find((bolo) => bolo.id === productId);
  if (!product || product.sobEncomenda === true) return false;
  if (sizeId) {
    const size = (product.tamanhos || []).find((item) => item.id === sizeId);
    return size?.controlaEstoque === true && size.sobEncomenda !== true;
  }
  return !(product.tamanhos || []).length && product.controlaEstoque === true;
}

/** Quantidade de um item controlado (0 sem lançamento); null = sem controle (sem limite).
 * Para combos (F4), calcula o mínimo disponível entre todos os componentes. */
function stockOf(key, unit = unidadeAtiva()) {
  const [productId] = String(key).split('|');
  const product = bolos.find((bolo) => bolo.id === productId);
  if (Array.isArray(product?.comboItens) && product.comboItens.length) {
    let minAvailable = null;
    for (const comp of product.comboItens) {
      const compProd = bolos.find((b) => b.id === comp.productId);
      if (!compProd || compProd.disponivel === false) return 0;
      const compKey = comp.variantId ? `${comp.productId}|${comp.variantId}` : comp.productId;
      const compStock = stockOf(compKey, unit);
      if (compStock !== null) {
        const kits = Math.floor(compStock / (comp.quantity || 1));
        minAvailable = minAvailable === null ? kits : Math.min(minAvailable, kits);
      }
    }
    return minAvailable;
  }
  if (!stockTracked(key)) return null;
  const value = unit?.estoque?.[key];
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** Resumo legível dos itens de um combo para o cardápio. */
function comboSummaryText(product) {
  if (!Array.isArray(product?.comboItens) || !product.comboItens.length) return '';
  return `Inclui: ${product.comboItens.map((comp) => {
    const prod = bolos.find((b) => b.id === comp.productId);
    const size = comp.variantId ? (prod?.tamanhos || []).find((s) => s.id === comp.variantId) : null;
    const name = prod ? `${prod.nome}${size ? ` (${size.nome})` : ''}` : 'Item';
    return `${comp.quantity}× ${name}`;
  }).join(' + ')}`;
}

/**
 * Esgotou (ou o estoque baixou) com o item na sacola: tira o esgotado e reduz o que passou do estoque,
 * sozinho (18/12). Devolve os avisos para o cliente ("… esgotou e saiu do seu pedido").
 */
function pruneSoldOutFromBag() {
  const notices = [];
  for (const [key, quantity] of Object.entries(state.sacola)) {
    const stock = stockOf(key);
    if (stock === null || quantity <= stock) continue;
    const nome = bagEntry(key)?.nome || 'Um item';
    if (stock === 0) {
      delete state.sacola[key];
      notices.push(`${nome} esgotou e saiu do seu pedido`);
    } else {
      state.sacola[key] = stock;
      notices.push(`Só ${stock === 1 ? 'resta 1' : `restam ${stock}`} de ${nome}: ajustamos a quantidade`);
    }
  }
  if (notices.length) saveBag();
  return notices;
}

/* ---------- Coberturas: só junto com um bolo (0035) ---------- */
// Categoria marcada no painel ("Só com um bolo na sacola"): os produtos dela só entram na sacola se
// já houver um produto de categoria sem a marca. O Worker confere de novo ao registrar o pedido.
function needsCake(productId) {
  const product = bolos.find((bolo) => bolo.id === productId);
  return Boolean(product && menuCategorias.find((category) => category.id === product.categoria)?.precisaBolo === true);
}

/** Conta como bolo (0037): categoria sem "Só com bolo" e sem "Conta como bolo" desmarcado (pudim, broa…). */
function countsAsCake(productId) {
  const product = bolos.find((bolo) => bolo.id === productId);
  if (!product || needsCake(productId)) return false;
  return menuCategorias.find((category) => category.id === product.categoria)?.contaComoBolo !== false;
}

function bagHasCake() {
  return Object.keys(state.sacola).some((key) => countsAsCake(key.split('|')[0]));
}

function bagHasTopping() {
  return Object.keys(state.sacola).some((key) => needsCake(key.split('|')[0]));
}

let upsellDismissed = false;

/** Sugestão de coberturas na sacola (I39): aparece só com bolo na sacola, sem cobertura ainda e com estoque. */
function toppingUpsellCandidates(limit = 4) {
  if (upsellDismissed || !bagHasCake() || bagHasTopping()) return [];
  const items = [];
  for (const product of bolos) {
    if (!needsCake(product.id)) continue;
    const sizes = availableSizes(product);
    const chosenSize = sizes.length
      ? (sizes.find((size) => isMediumSize(size) && !soldOutBlocked(bagKey(product.id, size.id)))
        || sizes.find((size) => !soldOutBlocked(bagKey(product.id, size.id)))
        || null)
      : null;
    if (sizes.length && !chosenSize) continue;
    const key = bagKey(product.id, chosenSize?.id);
    if (soldOutBlocked(key)) continue;
    const entry = bagEntry(key);
    if (!entry) continue;
    items.push({ key, product, size: chosenSize, entry });
    if (items.length >= limit) break;
  }
  return items;
}

function renderBagUpsell() {
  const box = $('#bag-upsell');
  if (!box) return;
  const items = toppingUpsellCandidates(4);
  if (!items.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <h3 id="bag-upsell-title" class="text-sm font-bold text-bolaria-oliveDark">Que tal uma cobertura? 🍫</h3>
      <button type="button" data-dismiss-upsell class="rounded-full px-2 py-0.5 text-xs font-semibold text-bolaria-forest/60 hover:bg-white hover:text-bolaria-forest" aria-label="Fechar sugestão de cobertura">✕</button>
    </div>
    <ul class="mt-2.5 space-y-2">
      ${items.map(({ key, product, size, entry }) => `
        <li class="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-black/5">
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold text-bolaria-oliveDark">${escapeHtml(product.nome)}${size ? ` <span class="text-xs font-normal text-bolaria-forest/65">(${escapeHtml(size.nome)})</span>` : ''}</p>
            <p class="text-xs text-bolaria-forest/70">${entry.promo
              ? `<s>${formatCurrency(entry.precoTabela)}</s> <strong class="promo-new">${formatCurrency(entry.preco)}</strong>`
              : formatCurrency(entry.preco)}</p>
          </div>
          <button type="button" data-add="${escapeHtml(key)}" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bolaria-olive text-base font-bold text-white hover:bg-bolaria-oliveDark" aria-label="Adicionar ${escapeHtml(entry.nome)}">+</button>
        </li>`).join('')}
    </ul>`;
}

/** Itens da sacola que precisam de bolo, quando não há nenhum bolo nela. */
function toppingsWithoutCake() {
  if (bagHasCake()) return [];
  return Object.keys(state.sacola).filter((key) => needsCake(key.split('|')[0]));
}

const CAKE_FIRST_TEXT = 'Coberturas vão junto com um bolo: escolha um bolo primeiro. 🍰';

/** Esgotado: o item não pode ser pedido. */
function soldOutBlocked(key) {
  return stockOf(key) === 0;
}

/** Itens da sacola acima do estoque (o pedido não sai até ajustar). */
function overStockEntries() {
  return Object.entries(state.sacola)
    .filter(([key, quantity]) => {
      const stock = stockOf(key);
      return stock !== null && quantity > stock;
    })
    .map(([key]) => ({ key, entry: bagEntry(key), stock: stockOf(key) }))
    .filter((item) => item.entry);
}

/** "Só restam 2 de …" ou "… esgotou", o mesmo texto do Worker. */
function stockShortageText(nome, stock) {
  return stock === 0
    ? `"${nome}" esgotou. Tire da sacola para continuar.`
    : `Só ${stock === 1 ? 'resta 1' : `restam ${stock}`} de "${nome}". Diminua a quantidade.`;
}

/** Selo de estoque de um tamanho ou produto: "Esgotado", "Últimas 2"… (vazio sem controle ou com folga). */
function stockLabel(key) {
  const stock = stockOf(key);
  if (stock === null || stock > 3) return '';
  if (stock === 0) return 'Esgotado';
  return stock === 1 ? 'Última!' : `Últimas ${stock}`;
}

/** Pode somar mais um? Sem controle ou dentro do estoque, sim; acima, não (com aviso). */
function canIncrease(key, next) {
  const stock = stockOf(key);
  if (stock === null || next <= stock) return true;
  const nome = bagEntry(key)?.nome || 'Este produto';
  showToast(stock === 0 ? `${nome} esgotou 😢` : `Só temos ${stock} de ${nome}.`);
  return false;
}

/** "Médio", "Média", "Medio (12 fatias)"… : o tamanho que já vem marcado quando o produto tem vários. */
function isMediumSize(size) {
  return /^medi[oa]\b/.test(normalize(size?.nome));
}

/** Tamanho selecionado no card: o escolhido pelo cliente, senão o médio (se disponível), senão o primeiro disponível. */
function selectedSize(product) {
  const sizes = availableSizes(product).filter((size) => !soldOutBlocked(bagKey(product.id, size.id)));
  return sizes.find((size) => size.id === state.tamanhoEscolhido[product.id])
    || sizes.find(isMediumSize)
    || sizes[0]
    || null;
}

function isOrderable(product) {
  if (product.disponivel === false) return false;
  return (product.tamanhos || []).length
    ? availableSizes(product).some((size) => !soldOutBlocked(bagKey(product.id, size.id)))
    : !soldOutBlocked(product.id);
}

/** Esgotado de vez (todos os tamanhos com 0): selo na foto do card e na janela do produto. */
function productStockBadge(product) {
  const sizes = availableSizes(product);
  const keys = sizes.length ? sizes.map((size) => bagKey(product.id, size.id)) : [product.id];
  const stocks = keys.map((key) => stockOf(key));
  if (stocks.every((stock) => stock === 0)) return 'Esgotado';
  if (!sizes.length) return stockLabel(product.id);
  return '';
}

function loadBag() {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    const valid = {};
    for (const [key, qtd] of Object.entries(raw)) {
      if (bagEntry(key) && Number.isInteger(qtd) && qtd > 0) valid[key] = Math.min(qtd, 99);
    }
    return valid;
  } catch {
    return {};
  }
}

function saveBag() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(state.sacola));
  } catch {
    /* modo privado: segue sem persistir */
  }
}

function bagCount() {
  return Object.values(state.sacola).reduce((sum, n) => sum + n, 0);
}

/** Produtos (sem o tamanho) que estão na sacola: o frete grátis por produto confere com eles. */
function bagProductIds() {
  return [...new Set(bagKeys().map((key) => key.split('|')[0]))].sort();
}

/** Chaves da sacola ("produto" ou "produto|tamanho"): a agenda confere o "Somente agendado" do tamanho. */
function bagKeys() {
  return Object.entries(state.sacola).filter(([, quantity]) => quantity > 0).map(([key]) => key).sort();
}

function bagSubtotalCents() {
  return Object.entries(state.sacola).reduce((sum, [key, quantity]) => {
    const entry = bagEntry(key);
    return sum + (entry ? Math.round(entry.preco * 100) * quantity : 0);
  }, 0);
}

/** Linha do item na sacola quando passa do estoque. */
function bagStockNote(key, quantity) {
  const stock = stockOf(key);
  if (stock === null || quantity <= stock) return '';
  const text = stock === 0 ? 'Esgotou: tire da sacola' : `Só ${stock === 1 ? 'resta 1' : `restam ${stock}`}: diminua a quantidade`;
  return `<p class="stock-mini">📦 ${escapeHtml(text)}</p>`;
}

function setQty(key, qtd) {
  const next = Math.max(0, Math.min(99, qtd));
  if (next === 0) delete state.sacola[key];
  else {
    state.sacola[key] = next;
    $('#launch-result')?.classList.add('hidden');
  }
  saveBag();
  updateCardAction(key.split('|')[0]);
  renderBag();
  applyPendingCoupon();
}

/* ---------- Visual do produto ---------- */
function categoriaDe(bolo) {
  return categorias.find((c) => c.id === bolo.categoria);
}

/** Foto do produto ou, sem foto, o ícone da categoria sobre a cor dela. */
function productVisual(bolo, { iconSize = 'h-10 w-10', frameSize = 'h-20 w-20' } = {}) {
  if (bolo.imagem) {
    return `<img src="${escapeHtml(bolo.imagem)}" alt="${escapeHtml(bolo.nome)}" loading="lazy" class="product-photo h-full w-full object-cover" />`;
  }
  const categoria = categoriaDe(bolo);
  return `
    <span class="flex h-full w-full items-center justify-center" aria-hidden="true">
      <span class="flex ${frameSize} items-center justify-center rounded-full bg-white/75 shadow-sm" style="color:${safeHexColor(categoria?.cor)}">
        <i data-lucide="${escapeHtml(categoria?.icone || 'cake')}" class="${iconSize}"></i>
      </span>
    </span>`;
}

function productBackground(bolo) {
  const cor = safeHexColor(categoriaDe(bolo)?.cor);
  return `linear-gradient(160deg, ${clarear(cor, 0.88)} 0%, ${clarear(cor, 0.72)} 100%)`;
}

/* ---------- Filtros ---------- */
function renderChips() {
  $('#chips').innerHTML = categorias
    .map((c) => {
      const total = c.id === 'todos'
        ? bolos.length
        : bolos.filter((b) => (c.id === CATEGORIA_PROMO.id ? productHasPromotion(b) : b.categoria === c.id)).length;
      return `
        <button type="button" class="chip flex shrink-0 items-center gap-2 rounded-full border bg-white px-4 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-bolaria-gold"
          style="--chip:${safeHexColor(c.cor)}" data-categoria="${escapeHtml(c.id)}" aria-pressed="${state.categoria === c.id}">
          <i data-lucide="${escapeHtml(c.icone)}" class="h-4 w-4" aria-hidden="true"></i>
          ${escapeHtml(c.nome)}
          <span class="chip-count rounded-full px-2 text-[11px] font-bold">${total}</span>
        </button>`;
    })
    .join('');
}

function filteredBolos() {
  const termo = normalize(state.busca);
  return bolos.filter((b) => {
    if (state.categoria === CATEGORIA_PROMO.id) {
      if (!productHasPromotion(b)) return false;
    } else if (state.categoria !== 'todos' && b.categoria !== state.categoria) return false;
    if (!termo) return true;
    const cat = categorias.find((c) => c.id === b.categoria);
    const alvo = normalize([b.nome, b.descricao, cat?.nome, ...(b.tags || [])].join(' '));
    return termo.split(/\s+/).every((t) => alvo.includes(t));
  });
}

/* ---------- Cards ---------- */
function actionHtml(bolo) {
  if (!isOrderable(bolo)) {
    const label = productStockBadge(bolo) === 'Esgotado' ? 'Esgotado' : 'Indisponível';
    return `<span class="rounded-full bg-bolaria-sageLight px-4 py-2 text-xs font-semibold uppercase tracking-wide text-bolaria-forest/60">${label}</span>`;
  }
  const size = selectedSize(bolo);
  const key = bagKey(bolo.id, size?.id);
  const label = size ? `${bolo.nome} (${size.nome})` : bolo.nome;
  const qtd = state.sacola[key] || 0;
  if (!qtd) {
    return `
      <button type="button" data-add="${escapeHtml(key)}"
        class="flex items-center gap-1.5 rounded-full bg-bolaria-gold px-4 py-2.5 text-sm font-bold text-bolaria-oliveDark shadow-sm shadow-bolaria-gold/40 transition hover:-translate-y-0.5 hover:bg-[#EBC377] hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-bolaria-oliveDark focus-visible:ring-offset-2"
        aria-label="Adicionar ${escapeHtml(label)} ao pedido">
        <i data-lucide="plus" class="h-4 w-4" aria-hidden="true"></i> Adicionar
      </button>`;
  }
  return `
    <div class="flex items-center gap-1 rounded-full bg-bolaria-creamWarm p-1 ring-1 ring-bolaria-creamBorder" role="group" aria-label="Quantidade de ${escapeHtml(label)}">
      <button type="button" data-dec="${escapeHtml(key)}" class="flex h-9 w-9 items-center justify-center rounded-full bg-white text-bolaria-oliveDark shadow-sm transition hover:bg-bolaria-oliveDark hover:text-white" aria-label="Diminuir">
        <i data-lucide="${qtd === 1 ? 'trash-2' : 'minus'}" class="h-4 w-4" aria-hidden="true"></i>
      </button>
      <span class="pop w-8 text-center text-sm font-bold text-bolaria-oliveDark" aria-live="polite">${qtd}</span>
      <button type="button" data-inc="${escapeHtml(key)}" class="flex h-9 w-9 items-center justify-center rounded-full bg-bolaria-olive text-white shadow-sm transition hover:bg-bolaria-oliveDark" aria-label="Aumentar">
        <i data-lucide="plus" class="h-4 w-4" aria-hidden="true"></i>
      </button>
    </div>`;
}

/** Botões de tamanho (rádio) do card; vazio para produto de preço único. */
function sizePickerHtml(bolo) {
  const sizes = bolo.tamanhos || [];
  if (!sizes.length) return '';
  const chosen = selectedSize(bolo);
  return `
    <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tamanho de ${escapeHtml(bolo.nome)}">
      ${sizes.map((size) => {
        const sizeKey = bagKey(bolo.id, size.id);
        const available = size.disponivel !== false && isValidPrice(size.preco) && !soldOutBlocked(sizeKey);
        const checked = chosen?.id === size.id;
        const inBag = state.sacola[sizeKey] || 0;
        const stockNote = stockLabel(sizeKey) || (!bolo.sobEncomenda && size.sobEncomenda ? 'Sob encomenda' : '');
        return `
          <button type="button" role="radio" aria-checked="${checked}" ${available ? '' : 'disabled'}
            data-size-product="${escapeHtml(bolo.id)}" data-size="${escapeHtml(size.id)}"
            class="size-option rounded-xl border px-3 py-1.5 text-left text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-bolaria-gold">
            <span class="block">${escapeHtml(size.nome)}${inBag ? ` · ${inBag}×` : ''}</span>
            ${stockNote ? `<span class="stock-note block text-[10px] font-bold uppercase tracking-wide">${escapeHtml(stockNote)}</span>` : ''}
            <span class="size-option__price block font-normal ${available ? '' : 'line-through'}">${isValidPrice(size.preco) ? sizePriceHtml(bolo, size) : ''}</span>
          </button>`;
      }).join('')}
    </div>`;
}

/** Preço do card: com desconto no ar, "de R$ X" riscado e "por R$ Y" em destaque. */
function priceHtml(bolo) {
  const info = priceInfo(bolo, selectedSize(bolo));
  if (!info.promo) return escapeHtml(formatCurrency(info.cents / 100));
  return `<s class="promo-old" aria-label="de ${escapeHtml(formatCurrency(info.listCents / 100))}">${escapeHtml(formatCurrency(info.listCents / 100))}</s>
    <span class="promo-new" aria-label="por ${escapeHtml(formatCurrency(info.cents / 100))}">${escapeHtml(formatCurrency(info.cents / 100))}</span>`;
}

function sizePriceHtml(bolo, size) {
  const info = priceInfo(bolo, size);
  return info.promo
    ? `<s class="opacity-60">${escapeHtml(formatCurrency(info.listCents / 100))}</s> <strong class="promo-new">${escapeHtml(formatCurrency(info.cents / 100))}</strong>`
    : escapeHtml(formatCurrency(info.cents / 100));
}

function cardHtml(bolo, index) {
  const categoria = categoriaDe(bolo);
  const isCombo = Array.isArray(bolo.comboItens) && bolo.comboItens.length > 0;
  const tags = [
    ...(isCombo ? ['<span class="rounded-full bg-bolaria-gold px-2.5 py-1 text-[11px] font-bold text-bolaria-oliveDark shadow-sm">🎁 Combo</span>'] : []),
    ...(bolo.tags || []).map((t) => `<span class="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold text-bolaria-oliveDark shadow-sm">${escapeHtml(t)}</span>`),
  ].join('');
  const promo = productPromotion(bolo);
  const comboNote = isCombo ? `<p class="mt-1 text-xs font-medium text-bolaria-oliveDark">${escapeHtml(comboSummaryText(bolo))}</p>` : '';

  return `
    <article class="menu-card ${promo ? 'menu-card--promo' : ''} ${productStockBadge(bolo) === 'Esgotado' ? 'menu-card--soldout' : ''} fade-in-up flex flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-black/5" style="--accent:${safeHexColor(categoria?.cor)};animation-delay:${Math.min(index, 8) * 0.04}s">
      <div class="menu-card__photo relative aspect-[4/3] overflow-hidden" style="background:${productBackground(bolo)}">
        <button type="button" data-expand="${escapeHtml(bolo.id)}" class="product-expand-photo block h-full w-full focus:outline-none" tabindex="-1" aria-hidden="true">${productVisual(bolo)}</button>
        <button type="button" data-expand="${escapeHtml(bolo.id)}" class="product-expand" aria-label="Expandir ${escapeHtml(bolo.nome)}: ver foto e descrição completas">
          <i data-lucide="maximize-2" class="h-3.5 w-3.5" aria-hidden="true"></i><span>Expandir</span>
        </button>
        <div class="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5">${productStockBadge(bolo) ? `<span class="stock-badge rounded-full px-2.5 py-1 text-[11px] font-bold shadow-sm">${escapeHtml(productStockBadge(bolo))}</span>` : ''}${bolo.sobEncomenda ? '<span class="rounded-full bg-bolaria-oliveDark/90 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">Sob encomenda</span>' : ''}${freeShippingBadge(bolo) ? `<span class="shipping-badge rounded-full px-2.5 py-1 text-[11px] font-bold shadow-sm">${escapeHtml(freeShippingBadge(bolo))}</span>` : ''}${tags}</div>
        ${promo ? promoTagHtml(promo) : ''}
      </div>
      <div class="card-accent h-1 w-full"></div>
      <div class="menu-card__body flex flex-1 flex-col gap-3 p-5">
        <div>
          <p class="menu-card__cat text-[11px] font-bold uppercase tracking-[0.18em]" style="color:var(--accent)">${escapeHtml(categoria?.nome || '')}</p>
          <h3 class="menu-card__title mt-1 font-serif text-xl font-semibold leading-snug text-bolaria-oliveDark">${escapeHtml(bolo.nome)}</h3>
          ${promo ? promoLineHtml(promo) : ''}
          ${bolo.descricao ? `<p class="menu-card__desc mt-1.5 line-clamp-3 text-sm leading-relaxed text-bolaria-forest/70">${escapeHtml(bolo.descricao)}</p>` : ''}
        </div>
        <div class="mt-auto space-y-3 pt-1">
          <div data-sizes="${escapeHtml(bolo.id)}">${sizePickerHtml(bolo)}</div>
          ${comboNote}
          <div class="menu-card__buy flex flex-wrap items-center justify-between gap-3">
            <span data-price="${escapeHtml(bolo.id)}" class="text-sm font-semibold text-bolaria-oliveDark">${priceHtml(bolo)}</span>
            <div data-action="${escapeHtml(bolo.id)}">${actionHtml(bolo)}</div>
          </div>
        </div>
      </div>
    </article>`;
}

function sectionHeaderHtml(cat, primeira) {
  return `
    <div class="menu-section col-span-full ${primeira ? '' : 'mt-8'} flex items-end gap-4 border-b-2 pb-3" style="border-color:${safeHexColor(cat.cor)}40">
      <span class="menu-section__icon flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-md" style="background:${safeHexColor(cat.cor)}"><i data-lucide="${escapeHtml(cat.icone)}" class="h-5 w-5" aria-hidden="true"></i></span>
      <div>
        <h2 class="font-serif text-2xl font-semibold leading-tight md:text-3xl" style="color:${safeHexColor(cat.cor)}">${escapeHtml(cat.nome)}</h2>
        ${cat.descricao ? `<p class="menu-section__desc mt-0.5 text-sm text-bolaria-forest/65">${escapeHtml(cat.descricao)}</p>` : ''}
      </div>
    </div>`;
}

function renderGrid() {
  const lista = filteredBolos();
  let html = '';
  if (state.categoria === 'todos') {
    // Agrupa por categoria, com um título colorido em cada grupo
    let i = 0;
    menuCategorias.forEach((cat) => {
      const doGrupo = lista.filter((b) => b.categoria === cat.id);
      if (!doGrupo.length) return;
      html += sectionHeaderHtml(cat, i === 0) + doGrupo.map((b) => cardHtml(b, i++)).join('');
    });
  } else {
    const cat = categorias.find((c) => c.id === state.categoria);
    html = (lista.length ? sectionHeaderHtml(cat, true) : '') + lista.map(cardHtml).join('');
  }
  $('#grid').innerHTML = html;
  $('#empty').classList.toggle('hidden', lista.length > 0);
  const cat = categorias.find((c) => c.id === state.categoria);
  $('#result-info').textContent =
    `${lista.length} ${lista.length === 1 ? 'opção' : 'opções'}` +
    (state.categoria !== 'todos' ? ` em ${cat.nome}` : '') +
    (state.busca.trim() ? ` para “${state.busca.trim()}”` : '');
  refreshIcons();
}

/* ---------- Detalhes do produto (botão "Expandir" do card) ---------- */
// Janela em tela cheia no celular e centralizada no computador, com foto grande, descrição inteira,
// tamanhos e o botão de adicionar (os mesmos data-* do card, atualizados juntos por updateCardAction).
const DIETARY_INFO = {
  oleaginosas: {
    label: 'COM Oleaginosas',
    color: '#79553D',
    bg: '#F4EBE3',
    svg: '<svg viewBox="0 0 32 32" class="h-5 w-5 shrink-0" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#79553D" stroke-width="2.4"/><path d="M12.3 10.6c-1.8 1.2-2.2 4.1-.4 6.7 1.8 2.6 4.7 4.4 7.1 3.7 2-.6 2.5-2.7 1.1-4.3-.9-1-1.9-1.2-2.3-2.2-.5-1.1-.1-2.5-1.4-3.6-1.2-1-2.8-1.1-4.1-.3Z" fill="#79553D"/><path d="M18.6 10.4c1.3-.3 2.8.6 3.2 2.1.4 1.3-.3 2.6-1.4 3.2-.5-.9-1.4-1.3-2-2.3-.5-.9-.6-2.2.2-3Z" fill="#79553D" opacity=".88"/><path d="M10.2 13.7c-.8 1.1-.7 2.9.3 4.3.7 1 1.7 1.7 2.6 2.1-1.4-1.5-2.3-3.6-2.2-5.6 0-.3-.3-.6-.7-.8Z" fill="#79553D" opacity=".82"/></svg>',
  },
  sem_leite: {
    label: 'Sem Leite',
    color: '#1EB1D5',
    bg: '#E7F6FA',
    svg: '<svg viewBox="0 0 32 32" class="h-5 w-5 shrink-0" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#1EB1D5" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#1EB1D5" stroke-width="2.4" stroke-linecap="round"/><rect x="13.5" y="7.8" width="5" height="2" rx=".6" fill="#1EB1D5"/><path d="M13.9 10.4h4.2l1.2 3.3v9.7c0 .8-.6 1.4-1.4 1.4h-3.8c-.8 0-1.4-.6-1.4-1.4v-9.7l1.2-3.3Z" fill="#1EB1D5"/><path d="M12.7 15.2c1.2-.8 2.4-.8 3.3-.2.9.6 2.1.6 3.3-.2v1.3c-1.2.8-2.4.8-3.3.2-.9-.6-2.1-.6-3.3.2v-1.3Z" fill="#E7F6FA"/></svg>',
  },
  sem_acucar: {
    label: 'Sem Açúcar',
    color: '#E07A22',
    bg: '#FCF1E6',
    svg: '<svg viewBox="0 0 32 32" class="h-5 w-5 shrink-0" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#E07A22" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#E07A22" stroke-width="2.4" stroke-linecap="round"/><polygon points="16,9.2 22.2,12.6 16,16 9.8,12.6" fill="#E07A22"/><polygon points="9.8,13.8 15.3,16.8 15.3,23.2 9.8,20.2" fill="#E07A22"/><polygon points="22.2,13.8 16.7,16.8 16.7,23.2 22.2,20.2" fill="#E07A22"/></svg>',
  },
  sem_gluten: {
    label: 'Sem Farinha de trigo',
    color: '#4A8738',
    bg: '#EAF4E8',
    svg: '<svg viewBox="0 0 32 32" class="h-5 w-5 shrink-0" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#4A8738" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#4A8738" stroke-width="2.4" stroke-linecap="round"/><path d="M16 7.4c1 1.4 1 3.1 0 4.4-1-1.3-1-3 0-4.4Z" fill="#4A8738"/><path d="M15.4 12.2c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 4c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 4c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 3.9c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Z" fill="#4A8738"/></svg>',
  },
};

/** Selos de alérgenos/restrições (0042): exibidos SOMENTE na janela "Expandir" do produto. */
function productDietaryHtml(bolo) {
  const codes = Array.isArray(bolo?.selos) ? bolo.selos.filter((code) => Object.hasOwn(DIETARY_INFO, code)) : [];
  if (!codes.length) return '';
  return `
    <div data-product-dietary class="mt-4 rounded-2xl border border-bolaria-sage/35 bg-bolaria-cream/85 p-3">
      <div class="flex flex-wrap gap-2">
        ${codes.map((code) => {
          const item = DIETARY_INFO[code];
          return `<span class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold" style="background:${item.bg};color:#241F1A">${item.svg}<span>${escapeHtml(item.label)}</span></span>`;
        }).join('')}
      </div>
      <p class="mt-2 text-[11px] leading-snug text-bolaria-forest/65">Os produtos são preparados em ambiente que manipula oleaginosas e outros alergênicos, podendo ocorrer contaminação cruzada.</p>
    </div>`;
}

function productDetailHtml(bolo) {
  const categoria = categoriaDe(bolo);
  const lead = Number(bolo.antecedenciaHoras) || 0;
  const badges = [
    productStockBadge(bolo) ? `<span class="stock-badge rounded-full px-3 py-1 text-xs font-bold">${escapeHtml(productStockBadge(bolo))}</span>` : '',
    bolo.sobEncomenda ? `<span class="rounded-full bg-bolaria-oliveDark px-3 py-1 text-xs font-bold text-white">Sob encomenda${lead ? ` · ${lead} h de antecedência` : ''}</span>` : '',
    freeShippingBadge(bolo) ? `<span class="shipping-badge rounded-full px-3 py-1 text-xs font-bold">${escapeHtml(freeShippingBadge(bolo))} na entrega</span>` : '',
    ...(bolo.tags || []).map((t) => `<span class="rounded-full bg-bolaria-sageLight px-3 py-1 text-xs font-bold text-bolaria-oliveDark">${escapeHtml(t)}</span>`),
  ].join('');
  return `
    <div class="product-detail__media" style="background:${productBackground(bolo)}">
      ${productVisual(bolo, { iconSize: 'h-16 w-16', frameSize: 'h-32 w-32' }).replace(' loading="lazy"', '')}
      ${productPromotion(bolo) ? promoTagHtml(productPromotion(bolo)) : ''}
    </div>
    <div class="product-detail__body" style="--accent:${safeHexColor(categoria?.cor)}">
      <p class="text-xs font-bold uppercase tracking-[0.18em]" style="color:var(--accent)">${escapeHtml(categoria?.nome || '')}</p>
      <h2 id="product-detail-title" class="mt-1 font-serif text-2xl font-semibold leading-snug text-bolaria-oliveDark md:text-3xl">${escapeHtml(bolo.nome)}</h2>
      ${productPromotion(bolo) ? promoLineHtml(productPromotion(bolo)) : ''}
      ${badges ? `<div class="mt-3 flex flex-wrap gap-1.5">${badges}</div>` : ''}
      ${bolo.descricao
        ? `<p class="mt-4 whitespace-pre-line text-base leading-relaxed text-bolaria-forest/80">${escapeHtml(bolo.descricao)}</p>`
        : '<p class="mt-4 text-sm italic text-bolaria-forest/55">Sem descrição cadastrada. Dúvidas? Fale com a loja.</p>'}
      ${productDietaryHtml(bolo)}
      <div class="mt-6 space-y-3 border-t border-bolaria-sage/20 pt-5">
        <div data-sizes="${escapeHtml(bolo.id)}">${sizePickerHtml(bolo)}</div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span data-price="${escapeHtml(bolo.id)}" class="text-lg font-semibold text-bolaria-oliveDark">${priceHtml(bolo)}</span>
          <div data-action="${escapeHtml(bolo.id)}">${actionHtml(bolo)}</div>
        </div>
      </div>
    </div>`;
}

const productDetailState = { productId: '', pushedHistory: false, opener: null };

function openProductDetail(productId) {
  const dialog = $('#product-detail');
  const bolo = bolos.find((b) => b.id === productId);
  if (!dialog?.showModal || !bolo) return false;
  productDetailState.productId = productId;
  productDetailState.opener = document.activeElement;
  $('#product-detail-content').innerHTML = productDetailHtml(bolo);
  refreshIcons();
  if (!dialog.open) {
    dialog.showModal();
    // No celular, o "voltar" fecha a janela em vez de sair do cardápio.
    try {
      history.pushState({ productDetail: productId }, '');
      productDetailState.pushedHistory = true;
    } catch {
      productDetailState.pushedHistory = false;
    }
  }
  $('#product-detail-close')?.focus();
  return true;
}

function closeProductDetail({ fromHistory = false } = {}) {
  const dialog = $('#product-detail');
  if (!dialog?.open) return;
  dialog.close();
  productDetailState.productId = '';
  if (productDetailState.pushedHistory && !fromHistory) history.back();
  productDetailState.pushedHistory = false;
  const opener = productDetailState.opener;
  productDetailState.opener = null;
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}

/** Depois de adicionar na janela, o "Ver mais delícias" pulsa uma vez para convidar a voltar ao cardápio. */
function pulseProductDetailBack() {
  const back = $('#product-detail-back');
  if (!back || !$('#product-detail')?.open) return;
  back.dataset.pulse = 'false';
  void back.offsetWidth; // reinicia a animação se já estava pulsando
  back.dataset.pulse = 'true';
}

function setupProductDetail() {
  const dialog = $('#product-detail');
  if (!dialog) return;
  $('#product-detail-close')?.addEventListener('click', () => closeProductDetail());
  // "Ver mais delícias": fecha a janela e volta ao card, no mesmo ponto do cardápio.
  $('#product-detail-back')?.addEventListener('click', () => closeProductDetail());
  $('#product-detail-back')?.addEventListener('animationend', (event) => {
    event.currentTarget.dataset.pulse = 'false';
  });
  // Esc do navegador: fecha pelo mesmo caminho, para acertar o histórico.
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeProductDetail();
  });
  // Clique fora do cartão (no fundo escurecido) fecha.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeProductDetail();
  });
  window.addEventListener('popstate', () => {
    if (dialog.open) closeProductDetail({ fromHistory: true });
  });
}

/* ---------- Loja: dados, contato e forma de entrega ---------- */
function formatCurrency(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function unidadeAtiva() {
  return unidades.find((unit) => unit.id === state.unidadeId)
    || { id: state.unidadeId, slug: '', nome: 'Loja não identificada', whatsapp: '' };
}

function formatPhone(number) {
  if (number.length === 13 && number.startsWith('55')) {
    return `+55 (${number.slice(2, 4)}) ${number.slice(4, 9)}-${number.slice(9)}`;
  }
  if (number.length === 12 && number.startsWith('55')) {
    return `+55 (${number.slice(2, 4)}) ${number.slice(4, 8)}-${number.slice(8)}`;
  }
  if (number.length === 11) return `(${number.slice(0, 2)}) ${number.slice(2, 7)}-${number.slice(7)}`;
  if (number.length === 10) return `(${number.slice(0, 2)}) ${number.slice(2, 6)}-${number.slice(6)}`;
  return number ? `+${number}` : '';
}

function renderUnitDetails() {
  const unit = unidadeAtiva();
  const number = unit.whatsapp || '';
  const homeLink = $('#unit-home-link');
  homeLink.href = unit.slug ? `../${encodeURIComponent(unit.slug)}` : '#';
  homeLink.setAttribute('aria-disabled', String(!unit.slug));
  homeLink.classList.toggle('pointer-events-none', !unit.slug);
  $('#unit-heading').textContent = `${unit.nome} · Curitiba`;
  document.querySelectorAll('[data-unit-name]').forEach((element) => {
    element.textContent = unit.nome;
  });

  const contactLink = $('#contact-whatsapp');
  contactLink.href = number
    ? `https://api.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(`Olá! Vim pelo cardápio online da La Bolaria ${unit.nome} e gostaria de tirar uma dúvida.`)}`
    : '#';
  contactLink.setAttribute('aria-disabled', String(!number));
  contactLink.classList.toggle('pointer-events-none', !number);
  contactLink.classList.toggle('opacity-60', !number);

  const footerLink = $('#footer-whatsapp');
  footerLink.href = number ? `https://wa.me/${number}` : '#';
  footerLink.setAttribute('aria-disabled', String(!number));
  footerLink.classList.toggle('pointer-events-none', !number);
  footerLink.classList.toggle('opacity-60', !number);
  footerLink.querySelector('[data-whatsapp-label]').textContent = number
    ? formatPhone(number)
    : 'WhatsApp não cadastrado';
}

function selectedFulfillment() {
  return $('#bag-fulfillment').querySelector('input[name="fulfillment"]:checked')?.value || 'pickup';
}

// Retirada e entrega aparecem sempre; escolher Entrega mostra os campos de endereço.
function setupDeliveryOption() {
  const fields = $('#delivery-fields');
  const fulfillment = $('#bag-fulfillment');
  const address = $('#delivery-address');
  const updateDeliveryFields = (event) => {
    const deliverySelected = selectedFulfillment() === 'delivery';
    fields.classList.toggle('hidden', !deliverySelected);
    address.required = deliverySelected;
    if (!deliverySelected) {
      address.value = '';
    } else {
      if (!address.value) address.value = loadSavedCustomer()?.address || '';
      if (event) address.focus();
    }
    renderCoupon(); // frete fixo: aparece ou some do total
  };
  fulfillment.addEventListener('change', updateDeliveryFields);
  address.addEventListener('input', () => renderCoupon());
  updateDeliveryFields();
}

/* ---------- Frete fixo da loja ---------- */
// Endereço que já parece completo: ao menos 8 caracteres e um número (rua e número).
function deliveryAddressReady(value) {
  const text = String(value || '').trim();
  return text.length >= 8 && /\d/.test(text);
}

/**
 * Frete da sacola, em centavos, quando já deve aparecer: 0 com a promoção de frete grátis, senão o
 * frete fixo da loja; null = a combinar ou ainda sem endereço. O Worker refaz a mesma conta.
 */
function bagDeliveryFeeCents() {
  if (selectedFulfillment() !== 'delivery') return null;
  if (!deliveryAddressReady($('#delivery-address')?.value)) return null;
  if (freeShippingFor(bagSubtotalCents())) return 0;
  const fee = unidadeAtiva()?.deliveryFeeCents;
  return Number.isSafeInteger(fee) && fee >= 0 ? fee : null;
}

function deliveryFeeLabel(feeCents) {
  return feeCents === 0 ? 'Frete grátis' : formatCurrency(feeCents / 100);
}

/* ---------- Agendamento (encomendas) ---------- */
function scheduleEnabled() {
  return Boolean(unidadeAtiva()?.agenda?.enabled);
}

function isUnitOpenToday(unit, now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = weekdays[parts.weekday];
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const agenda = unit?.agenda;
  if (agenda?.manualClosed === true) return false;
  const closedWeekdays = Array.isArray(agenda?.closedWeekdays) ? agenda.closedWeekdays : [];
  const blockedDates = Array.isArray(agenda?.blockedDates) ? agenda.blockedDates : [];
  return !(Number.isInteger(weekday) && closedWeekdays.includes(weekday))
    && !blockedDates.includes(date);
}

function isUnitWithinHours(unit, now = Date.now()) {
  const openTime = unit?.agenda?.openTime || '';
  const closeTime = unit?.agenda?.closeTime || '';
  if (!/^\d{2}:\d{2}$/.test(openTime) || !/^\d{2}:\d{2}$/.test(closeTime)) return true;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const current = Number(parts.hour) * 60 + Number(parts.minute);
  const [oh, om] = openTime.split(':').map(Number);
  const [ch, cm] = closeTime.split(':').map(Number);
  return current >= oh * 60 + om && current < ch * 60 + cm;
}

/**
 * Estado único de "loja fechada", usado pelo banner, pelo selo do cabeçalho, pela sacola
 * e pelo envio. O dia vem sempre de isUnitOpenToday (America/Sao_Paulo).
 */
function unitAvailabilityState(unit = unidadeAtiva(), now = Date.now()) {
  const openToday = isUnitOpenToday(unit, now);
  const withinHours = isUnitWithinHours(unit, now);
  const manualClosed = unit?.agenda?.manualClosed === true;
  const enabled = !manualClosed && Boolean(unit?.agenda?.enabled);
  const nome = unit?.nome || 'loja';
  if (openToday && withinHours) return { openToday: true, scheduleEnabled: enabled, bannerMessage: '', bagMessage: '', action: null };
  if (manualClosed) {
    return {
      openToday: false,
      scheduleEnabled: false,
      bannerMessage: `A ${nome} está fechada no momento e não está aceitando pedidos. Volte assim que a loja reabrir.`,
      bagMessage: 'Esta loja está fechada no momento e não está aceitando pedidos.',
      action: unit?.whatsapp ? 'whatsapp' : null,
    };
  }
  if (openToday && !withinHours) {
    const horario = `${unit.agenda.openTime} às ${unit.agenda.closeTime}`;
    return enabled
      ? {
        openToday: false,
        scheduleEnabled: true,
        bannerMessage: `A ${nome} está fechada no momento (atendimento das ${horario}). Você pode montar seu pedido e agendá-lo para o próximo horário disponível.`,
        bagMessage: `Estamos fora do horário de atendimento (${horario}). Escolha uma data e um horário para agendar seu pedido.`,
        action: 'schedule',
      }
      : {
        openToday: false,
        scheduleEnabled: false,
        bannerMessage: `A ${nome} está fechada no momento. Nosso horário de atendimento é das ${horario}.`,
        bagMessage: `Estamos fora do horário de atendimento (${horario}). Volte no horário de funcionamento para fazer seu pedido.`,
        action: unit?.whatsapp ? 'whatsapp' : null,
      };
  }
  return enabled
    ? {
      openToday,
      scheduleEnabled: enabled,
      bannerMessage: `Hoje a ${nome} não abre. Por isso, pedidos para hoje não estão disponíveis. Você pode montar seu pedido e agendá-lo para um próximo dia de funcionamento.`,
      bagMessage: 'Hoje não fazemos pedidos imediatos. Escolha uma data e um horário de funcionamento para o seu pedido.',
      action: 'schedule',
    }
    : {
      openToday,
      scheduleEnabled: enabled,
      bannerMessage: `Hoje a ${nome} não abre e o agendamento online não está disponível. Volte em um dia de funcionamento para fazer seu pedido.`,
      bagMessage: 'Hoje não abrimos e o agendamento online não está disponível. Volte em um dia de funcionamento.',
      action: unit?.whatsapp ? 'whatsapp' : null,
    };
}

/** Mostra ou esconde o banner do topo e o selo do cabeçalho conforme o estado da loja hoje. */
function renderClosedState(availability = unitAvailabilityState()) {
  const banner = $('#unit-closed-banner');
  if (!banner) return;
  const closed = !availability.openToday;
  banner.classList.toggle('hidden', !closed);
  $('#unit-closed-badge')?.classList.toggle('hidden', !closed);
  $('#unit-closed-message').textContent = availability.bannerMessage;
  $('#unit-closed-action').classList.toggle('hidden', availability.action !== 'schedule');
  const whatsapp = $('#unit-closed-whatsapp');
  whatsapp.classList.toggle('hidden', availability.action !== 'whatsapp');
  const unit = unidadeAtiva();
  whatsapp.href = availability.action === 'whatsapp'
    ? `https://api.whatsapp.com/send?phone=${unit.whatsapp}&text=${encodeURIComponent(`Olá! Vim pelo cardápio online da La Bolaria ${unit.nome} e gostaria de fazer um pedido.`)}`
    : '#';
}

/**
 * "Montar pedido agendado" (loja fechada): sobe o cardápio. A barra de busca e categorias fica presa
 * logo abaixo do cabeçalho, com a lista de produtos começando embaixo dela; o banner e o topo saem da tela.
 * A conta usa a altura da barra presa (cabeçalho + barra), não a posição atual dela, que ainda está mais abaixo.
 */
function startScheduledOrder() {
  holdFiltersOpen();
  const filters = document.querySelector('section[aria-label="Buscar e filtrar"]');
  const target = $('#result-info') || $('#grid');
  if (!filters?.getBoundingClientRect || !target?.getBoundingClientRect) return;
  const headerHeight = document.querySelector('header')?.getBoundingClientRect?.().height || 0;
  const stuckBottom = headerHeight + filters.getBoundingClientRect().height;
  const top = window.scrollY + target.getBoundingClientRect().top - stuckBottom - 8;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
  const grid = $('#grid');
  grid?.setAttribute('tabindex', '-1');
  grid?.focus({ preventScroll: true });
}

// Uma aba aberta atravessa a meia-noite ou volta do segundo plano: reavalia o dia em Brasília.
let lastClosedKey = '';
function refreshClosedState() {
  const availability = unitAvailabilityState();
  const key = `${availability.openToday}|${availability.scheduleEnabled}`;
  if (key === lastClosedKey) return;
  lastClosedKey = key;
  renderClosedState(availability);
  updateWhenOptions();
}

/** Produto ou tamanho "Somente agendado" (sob encomenda): exige data. */
function isMadeToOrder(product, size) {
  return product?.sobEncomenda === true || size?.sobEncomenda === true;
}

/** Itens sob encomenda na sacola obrigam o agendamento; devolve também a maior antecedência. */
function bagMadeToOrder() {
  const products = [...new Set(bagKeys().map((key) => {
    const [productId, sizeId] = key.split('|');
    const product = bolos.find((bolo) => bolo.id === productId);
    const size = sizeId ? (product?.tamanhos || []).find((item) => item.id === sizeId) : null;
    return isMadeToOrder(product, size) ? product : null;
  }).filter(Boolean))];
  return {
    required: products.length > 0,
    leadHours: Math.max(0, ...products.map((bolo) => Number(bolo.antecedenciaHoras) || 0)),
  };
}

/** Aviso da sacola sobre item sob encomenda. */
function madeToOrderMessage(madeToOrder, enabled) {
  if (!enabled) return 'Este item exige agendamento, mas a loja não está aceitando pedidos agendados no momento.';
  const lead = madeToOrder.leadHours ? ` Antecedência mínima: ${leadTimeLabel(madeToOrder.leadHours)}.` : '';
  return `Este pedido tem item sob encomenda: escolha uma data.${lead}`;
}

function leadTimeLabel(hours) {
  if (hours % 24 === 0) return hours === 24 ? '1 dia' : `${hours / 24} dias`;
  return hours === 1 ? '1 hora' : `${hours} horas`;
}

/** Mostra "Para quando?" se a loja agenda pelo site e mantém sacola, WhatsApp e horários coerentes. */
function updateWhenOptions() {
  const fieldset = $('#bag-when');
  if (!fieldset) return;
  const availability = unitAvailabilityState();
  const enabled = availability.scheduleEnabled;
  const openToday = availability.openToday;
  const madeToOrder = bagMadeToOrder();
  if (madeToOrder.required) state.quando = 'scheduled';
  else if (!openToday) state.quando = enabled ? 'scheduled' : 'asap';
  else if (!enabled) state.quando = 'asap';
  const scheduled = state.quando === 'scheduled';
  if (!scheduled) state.agendamento = null;

  fieldset.classList.toggle('hidden', !enabled);
  const asapOption = $('#when-asap-option');
  asapOption.classList.toggle('hidden', !openToday);
  const asap = fieldset.querySelector('input[value="asap"]');
  asap.checked = !scheduled;
  asap.disabled = !openToday || (enabled && madeToOrder.required);
  fieldset.querySelector('input[value="scheduled"]').checked = scheduled;

  const closedNotice = $('#bag-closed-notice');
  closedNotice.classList.toggle('hidden', openToday);
  $('#bag-closed-message').textContent = availability.bagMessage;

  const notice = $('#bag-made-to-order');
  const showNotice = madeToOrder.required;
  notice.classList.toggle('hidden', !showNotice);
  notice.textContent = showNotice ? madeToOrderMessage(madeToOrder, enabled) : '';

  $('#bag-schedule').classList.toggle('hidden', !scheduled);
  if (!scheduled) return;
  if (agendaState.key !== bagKeys().join(',')) loadAgenda();
  else renderSchedule();
}

function setupWhenOption() {
  const fieldset = $('#bag-when');
  if (!fieldset) return;
  fieldset.addEventListener('change', (event) => {
    state.quando = event.target.value === 'scheduled' ? 'scheduled' : 'asap';
    updateWhenOptions();
  });
  updateWhenOptions();
}

/** Busca os dias e faixas com vaga para a loja e os itens da sacola (antecedência das encomendas). */
async function loadAgenda() {
  const ids = bagKeys();
  const request = ++agendaRequest;
  agendaState = { key: ids.join(','), days: null, error: '' };
  renderSchedule();
  let days = null;
  let error = '';
  try {
    const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
    if (!apiUrl) throw new Error('O endereço do serviço de pedidos não está configurado.');
    const query = ids.length ? `?itens=${encodeURIComponent(ids.join(','))}` : '';
    const response = await fetch(`${apiUrl}/api/units/${encodeURIComponent(unidadeAtiva().id)}/agenda${query}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.days)) throw new Error(data.error || 'Não foi possível carregar os horários.');
    days = data.days;
  } catch (failure) {
    error = failure.message || 'Não foi possível carregar os horários.';
  }
  if (request !== agendaRequest) return; // a sacola mudou e outra busca já começou
  agendaState = { key: agendaState.key, days, error };
  // A escolha anterior só continua se a faixa ainda tiver vaga.
  const chosen = state.agendamento;
  if (chosen && !days?.some((day) => day.date === chosen.data
    && day.slots.some((slot) => slot.id === chosen.faixa && slot.disponivel))) {
    state.agendamento = null;
  }
  if (!days?.some((day) => day.date === state.diaAgenda)) {
    state.diaAgenda = state.agendamento?.data
      || days?.find((day) => day.slots.some((slot) => slot.disponivel))?.date
      || null;
  }
  renderSchedule();
}

function renderSchedule() {
  const box = $('#bag-schedule');
  if (!box) return;
  const message = (text, tone = 'text-bolaria-forest/75') => `<p class="text-sm ${tone}">${escapeHtml(text)}</p>`;
  if (agendaState.error) {
    box.innerHTML = message(agendaState.error, 'text-red-700');
    return;
  }
  if (!agendaState.days) {
    box.innerHTML = message('Carregando horários…');
    return;
  }
  if (!agendaState.days.some((item) => item.slots.some((slot) => slot.disponivel))) {
    box.innerHTML = message('Sem horários disponíveis nos próximos dias.');
    return;
  }
  const day = agendaState.days.find((item) => item.date === state.diaAgenda);
  const buttonClass = 'size-option rounded-xl border px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-bolaria-gold';
  box.innerHTML = `
    <p class="text-sm font-semibold text-bolaria-forest">Dia</p>
    <div class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Dia do pedido">
      ${agendaState.days.map((item) => `
        <button type="button" role="radio" aria-checked="${item.date === state.diaAgenda}"
          ${item.slots.some((slot) => slot.disponivel) ? '' : 'disabled'}
          data-schedule-day="${escapeHtml(item.date)}" class="${buttonClass} shrink-0 whitespace-nowrap">${escapeHtml(item.label)}</button>`).join('')}
    </div>
    ${day ? `
      <p class="text-sm font-semibold text-bolaria-forest">Horário</p>
      <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Horário do pedido">
        ${day.slots.map((slot) => `
          <button type="button" role="radio"
            aria-checked="${state.agendamento?.data === day.date && state.agendamento?.faixa === slot.id}"
            ${slot.disponivel ? '' : 'disabled'} data-schedule-slot="${escapeHtml(slot.id)}" class="${buttonClass} text-left">
            <span class="block">${escapeHtml(slot.label)}</span>
            ${slot.disponivel ? '' : '<span class="block font-normal">esgotado</span>'}
          </button>`).join('')}
      </div>` : ''}
    ${state.agendamento ? `<p class="text-sm font-semibold text-bolaria-oliveDark">📅 ${escapeHtml(state.agendamento.label)}</p>` : ''}`;
}

function chooseScheduleDay(date) {
  if (!agendaState.days?.some((day) => day.date === date)) return;
  state.diaAgenda = date;
  renderSchedule();
}

function chooseScheduleSlot(slotId) {
  const day = agendaState.days?.find((item) => item.date === state.diaAgenda);
  const slot = day?.slots.find((item) => item.id === slotId && item.disponivel);
  if (!slot) return;
  state.agendamento = { data: day.date, faixa: slot.id, label: `${day.label} · ${slot.label}` };
  renderSchedule();
}

/* ---------- Carregamento do cardápio e da loja ---------- */
function showMenuStatus(message, { retry = false } = {}) {
  const status = $('#menu-status');
  if (!status) return;
  status.classList.toggle('hidden', !message);
  if (!message) {
    status.textContent = '';
    return;
  }
  if (!retry || typeof document.createElement !== 'function' || typeof document.createTextNode !== 'function' || typeof status.replaceChildren !== 'function') {
    status.textContent = message;
    return;
  }
  status.replaceChildren(document.createTextNode(`${message} `));
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ml-2 inline-flex items-center rounded-full bg-bolaria-olive px-3.5 py-1 text-xs font-bold text-white hover:bg-bolaria-oliveDark';
  btn.textContent = 'Tentar novamente';
  btn.addEventListener('click', () => {
    showMenuStatus('');
    loadRemoteMenu().then(() => { renderChips(); render(); renderBag(); });
  });
  status.appendChild(btn);
}

function isValidPrice(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Garante uma loja válida (o cardápio não tem seletor de loja). Sem `?unidade=` ou com uma
 * loja que não existe mais: com uma só loja cadastrada, usa ela e corrige o endereço; com
 * várias, manda para a página inicial, que lista as lojas. Retorna false ao redirecionar.
 */
function resolveUnit() {
  if (!unidades.length || unidades.some((unit) => unit.id === state.unidadeId)) return true;
  if (unidades.length === 1) {
    state.unidadeId = unidades[0].id;
    const url = new URL(window.location.href);
    url.searchParams.set('unidade', state.unidadeId);
    history.replaceState(null, '', url);
    return true;
  }
  showMenuStatus('Escolha uma loja para ver o cardápio…');
  window.location.replace('/');
  return false;
}

/** Avisos da sacola guardados até a tela estar pronta (item esgotado que saiu ao abrir o cardápio). */
const pendingBagNotices = [];

function showBagNotices(notices) {
  if (notices.length) showToast(`📦 ${notices.join(' · ')}.`);
}

/**
 * Estoque ao vivo (18/12): a cada minuto (e ao voltar à aba) relê o estoque da loja no /api/menu
 * (60 s de cache na borda). Mudou? Tira da sacola o que esgotou e redesenha os cards e a sacola.
 */
async function refreshStock() {
  const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
  const unit = unidadeAtiva();
  if (!apiUrl || !unit) return;
  try {
    const response = await fetch(`${apiUrl}/api/menu`);
    if (!response.ok) return;
    const menu = await response.json();
    const fresh = (Array.isArray(menu.units) ? menu.units : []).find((item) => item.id === unit.id);
    if (!fresh || JSON.stringify(fresh.estoque || {}) === JSON.stringify(unit.estoque || {})) return;
    unit.estoque = fresh.estoque || {};
    const notices = pruneSoldOutFromBag();
    renderGrid();
    renderBag();
    if ($('#product-detail')?.open && productDetailState.productId) {
      updateCardAction(productDetailState.productId);
    }
    showBagNotices(notices);
  } catch {
    // Sem conexão: tenta de novo no próximo minuto.
  }
}

/** Carrega o catálogo da API. Em falha, mostra o aviso sem apagar a sacola salva. */
async function loadRemoteMenu() {
  const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
  if (!apiUrl) {
    showMenuStatus('O endereço do cardápio não está configurado.');
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${apiUrl}/api/menu`, { signal: controller.signal });
    if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`);
    const menu = await response.json();
    if (!Array.isArray(menu.categories) || !Array.isArray(menu.products)) {
      throw new Error('O servidor retornou um cardápio inválido.');
    }
    if (Array.isArray(menu.units)) unidades = menu.units;
    if (!resolveUnit()) return;
    // Faixa de aviso do painel e o frete grátis desta loja (public/script/aviso.js).
    window.labolariaAviso?.mostrar({ pagina: 'cardapio', unitId: state.unidadeId, notice: menu.notice, promotions: menu.promotions });
    menuCategorias = menu.categories.map((c) => ({ ...c, cor: safeHexColor(c.cor) }));
    promocoes = Array.isArray(menu.promotions) ? menu.promotions.filter(isValidPromotion) : [];
    bolos = menu.products.map(withoutOffSizes).filter((product) => product.disponivel !== false
      && isValidPrice(product.preco) && productInUnit(product, state.unidadeId));
    rebuildCategorias();
    state.sacola = loadBag();
    pendingBagNotices.push(...pruneSoldOutFromBag());
    loadCoupon();
    saveBag();
    if (!bolos.length) showMenuStatus('O cardápio está sendo preparado. Volte em instantes!');
  } catch (error) {
    console.error('Não foi possível carregar o cardápio atualizado.', error);
    showMenuStatus('Não foi possível carregar o cardápio. Verifique sua conexão.', { retry: true });
  } finally {
    clearTimeout(timeout);
    $('#grid')?.removeAttribute?.('aria-busy');
  }
}

/** Atualiza tamanhos, preço e botão de quantidade de um card. */
function updateCardAction(productId) {
  const bolo = bolos.find((b) => b.id === productId);
  if (!bolo) return;
  // O produto pode estar no card e na janela de detalhes ao mesmo tempo.
  const all = (name) => document.querySelectorAll(`[data-${name}="${CSS.escape(productId)}"]`);
  all('action').forEach((el) => { el.innerHTML = actionHtml(bolo); });
  all('sizes').forEach((el) => { el.innerHTML = sizePickerHtml(bolo); });
  all('price').forEach((el) => { el.innerHTML = priceHtml(bolo); });
  refreshIcons();
}

/* ---------- Descontos automáticos (promoções) ---------- */
// Vêm do /api/menu (ativos e não encerrados). Aqui se decide quais estão no ar agora, pelo relógio
// de Brasília (começo, fim, dias da semana e loja); o Worker refaz a mesma conta ao registrar o
// pedido (cloudflare/promotions.mjs), então o preço mostrado nunca é a palavra final.
const CATEGORIA_PROMO = {
  id: 'promocoes', nome: 'Promoções', icone: 'badge-percent', cor: '#C8452C',
  descricao: 'Descontos no ar agora, já aplicados no preço.',
};
const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
let promocoes = [];

function isValidPromotion(promo) {
  return promo && typeof promo.id === 'string' && typeof promo.name === 'string'
    && ['percent', 'fixed', 'free_shipping'].includes(promo.discountType) && Number.isFinite(promo.discountValue)
    && Array.isArray(promo.productIds) && Array.isArray(promo.weekdays);
}

const weekdayCache = { minute: -1, weekday: -1 };
function brasiliaWeekday(now = Date.now()) {
  const minute = Math.floor(now / 60000);
  if (weekdayCache.minute !== minute) {
    const short = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(new Date(now));
    weekdayCache.minute = minute;
    weekdayCache.weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[short];
  }
  return weekdayCache.weekday;
}

/** No ar agora para esta loja? (A mesma regra de promotionStatus === 'live' no Worker.) */
function promotionLive(promo, now = Date.now(), unitId = state.unidadeId) {
  if (promo.unitId && promo.unitId !== unitId) return false;
  if (promo.endsAt != null && promo.endsAt <= now) return false;
  if (promo.startsAt != null && promo.startsAt > now) return false;
  return !promo.weekdays.length || promo.weekdays.includes(brasiliaWeekday(now));
}

function promotionUnitPrice(promo, priceCents) {
  const discount = promo.discountType === 'percent'
    ? Math.round((priceCents * promo.discountValue) / 100)
    : promo.discountValue;
  return Math.max(0, priceCents - Math.min(priceCents, discount));
}

/** Promoções no ar, de todos os tipos (faixa "Ofertas de hoje"). */
function liveAllPromotions(now = Date.now()) {
  return promocoes.filter((promo) => promotionLive(promo, now));
}

/** Promoções de preço no ar (o frete grátis não muda preço de produto). */
function livePromotions(now = Date.now()) {
  return liveAllPromotions(now).filter((promo) => promo.discountType !== 'free_shipping');
}

/* ---------- Frete grátis (promoção) ---------- */
// O mesmo que freeShippingPromotion no Worker: no ar, na loja, subtotal (o pedido inteiro, com
// promoções) >= mínimo e, se a promoção tiver produtos, pelo menos um deles na sacola;
// entre as que valem, a de menor mínimo.
function freeShippingMin(promo) {
  return Number.isSafeInteger(promo.minSubtotalCents) && promo.minSubtotalCents > 0 ? promo.minSubtotalCents : 0;
}

function freeShippingHasProducts(promo, productIds) {
  return !promo.productIds.length || promo.productIds.some((id) => productIds.includes(id));
}

function liveFreeShipping(now = Date.now()) {
  return liveAllPromotions(now).filter((promo) => promo.discountType === 'free_shipping');
}

function freeShippingFor(subtotalCents, productIds = bagProductIds(), now = Date.now()) {
  return liveFreeShipping(now)
    .filter((promo) => subtotalCents >= freeShippingMin(promo) && freeShippingHasProducts(promo, productIds))
    .sort((left, right) => freeShippingMin(left) - freeShippingMin(right))[0] || null;
}

/** Quanto falta para o frete grátis mais perto, entre as que já têm os produtos (0 = nenhum a alcançar). */
function freeShippingMissingCents(subtotalCents, productIds = bagProductIds(), now = Date.now()) {
  const gaps = liveFreeShipping(now)
    .filter((promo) => freeShippingMin(promo) > subtotalCents && freeShippingHasProducts(promo, productIds))
    .map((promo) => freeShippingMin(promo) - subtotalCents);
  return gaps.length ? Math.min(...gaps) : 0;
}

/** Produtos da promoção de frete grátis que podem ser pedidos nesta loja. */
function freeShippingProducts(promo) {
  return promo.productIds.map((id) => bolos.find((bolo) => bolo.id === id)).filter((bolo) => bolo && isOrderable(bolo));
}

/** "Cenoura", "Cenoura ou Fubá", "Cenoura, Fubá ou Milho", "um de 5 produtos". */
function freeShippingProductNames(promo) {
  const names = freeShippingProducts(promo).map((bolo) => bolo.nome);
  if (names.length > 3) return `um de ${names.length} produtos`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ou ${names.at(-1)}` : names[0] || '';
}

/** Frete grátis por produto que a sacola ainda não tem: a de menor mínimo, para a sacola sugerir. */
function freeShippingProductHint(productIds = bagProductIds(), now = Date.now()) {
  return liveFreeShipping(now)
    .filter((promo) => promo.productIds.length && !freeShippingHasProducts(promo, productIds) && freeShippingProducts(promo).length)
    .sort((left, right) => freeShippingMin(left) - freeShippingMin(right))[0] || null;
}

/** Selo do card: o produto dá frete grátis na entrega (promoção por produto no ar). */
function freeShippingBadge(product, now = Date.now()) {
  return liveFreeShipping(now).some((promo) => promo.productIds.includes(product.id)) ? '🚚 Frete grátis' : '';
}

/** Preço de um produto (ou tamanho) com o melhor desconto no ar: { cents, listCents, promo }. */
function priceInfo(product, size = null, now = Date.now()) {
  const listCents = Math.round((size ? size.preco : product.preco) * 100);
  let best = { cents: listCents, listCents, promo: null };
  for (const promo of livePromotions(now)) {
    if (promo.productIds.length && !promo.productIds.includes(product.id)) continue;
    const cents = promotionUnitPrice(promo, listCents);
    if (cents < best.cents) best = { cents, listCents, promo };
  }
  return best;
}

function productHasPromotion(product, now = Date.now()) {
  return isOrderable(product) && livePromotions(now).some((promo) => !promo.productIds.length || promo.productIds.includes(product.id));
}

/** O desconto que o card destaca: o do tamanho selecionado (ou o do preço único). */
function productPromotion(product) {
  if (!isOrderable(product)) return null;
  return priceInfo(product, selectedSize(product)).promo;
}

function shortCurrency(cents) {
  return formatCurrency(cents / 100).replace(/,00$/, '');
}

/** "-15%" ou "-R$ 5": o número grande da etiqueta. */
function promoValueLabel(promo) {
  return promo.discountType === 'percent' ? `-${promo.discountValue}%` : `-${shortCurrency(promo.discountValue)}`;
}

/** "termina em 3 h", "toda terça", "às sextas e sábados", "até 24/12"… (vazio se não há o que dizer). */
function promoTimeLabel(promo, now = Date.now()) {
  if (promo.endsAt != null) {
    const minutes = Math.max(1, Math.round((promo.endsAt - now) / 60000));
    if (minutes < 60) return { text: `últimos ${minutes} min`, urgent: true };
    if (minutes < 24 * 60) return { text: `termina em ${Math.floor(minutes / 60)} h`, urgent: minutes < 6 * 60 };
    if (minutes < 48 * 60) return { text: 'termina amanhã', urgent: false };
  }
  if (promo.weekdays.length === 1) {
    const day = promo.weekdays[0];
    return { text: `${day === 0 || day === 6 ? 'todo' : 'toda'} ${WEEKDAY_NAMES[day]}`, urgent: false };
  }
  if (promo.weekdays.length >= 5) {
    const missing = WEEKDAY_NAMES.filter((_name, day) => !promo.weekdays.includes(day));
    return { text: `todos os dias, exceto ${missing.join(' e ')}`, urgent: false };
  }
  if (promo.weekdays.length > 1) {
    const names = promo.weekdays.map((day) => `${WEEKDAY_NAMES[day]}s`);
    return { text: `às ${names.slice(0, -1).join(', ')} e ${names.at(-1)}`, urgent: false };
  }
  if (promo.endsAt != null) {
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(new Date(promo.endsAt));
    return { text: `até ${date}`, urgent: false };
  }
  return { text: '', urgent: false };
}

/** Etiqueta de preço pendurada no canto da foto. */
function promoTagHtml(promo) {
  const value = promoValueLabel(promo);
  return `
    <span class="promo-tag" aria-hidden="true">
      <span class="promo-tag__body">${escapeHtml(value)}<small>OFF</small></span>
    </span>`;
}

function promoLineHtml(promo) {
  const time = promoTimeLabel(promo);
  return `
    <p class="promo-line">
      <i data-lucide="tag" class="h-3.5 w-3.5" aria-hidden="true"></i>
      <span class="sr-only">Promoção:</span> ${escapeHtml(promo.name)}${time.text ? `<span class="promo-line__time"> · ${escapeHtml(time.text)}</span>` : ''}
    </p>`;
}

/** Produtos da promoção que estão no cardápio e podem ser pedidos. */
function promotionProducts(promo) {
  return promo.productIds.length
    ? promo.productIds.map((id) => bolos.find((bolo) => bolo.id === id)).filter((bolo) => bolo && isOrderable(bolo))
    : bolos.filter(isOrderable);
}

function promoScopeLabel(promo) {
  if (promo.discountType === 'free_shipping') {
    const min = freeShippingMin(promo) ? `, em pedidos a partir de ${shortCurrency(freeShippingMin(promo))}` : '';
    if (promo.productIds.length) return `na entrega, levando ${freeShippingProductNames(promo)}${min}`;
    return min ? `na entrega${min}` : 'em qualquer pedido de entrega';
  }
  if (!promo.productIds.length) return 'em toda a loja';
  const products = promotionProducts(promo);
  return products.length === 1 ? `em ${products[0].nome}` : `em ${products.length} produtos`;
}

/** Faixa "Ofertas de hoje" no topo do cardápio. */
function renderPromoStrip(now = Date.now()) {
  const strip = $('#promo-strip');
  if (!strip) return;
  const promos = liveAllPromotions(now)
    .filter((promo) => (promo.discountType === 'free_shipping' && (!promo.productIds.length || freeShippingProducts(promo).length))
      || (promo.discountType !== 'free_shipping' && promotionProducts(promo).length));
  strip.classList.toggle('hidden', !promos.length);
  $('#promo-strip-list').innerHTML = promos.map((promo) => {
    const time = promoTimeLabel(promo, now);
    if (promo.discountType === 'free_shipping') {
      // Frete grátis: o cartão abre a sacola (o frete aparece lá, com Entrega).
      return `
      <button type="button" class="promo-card promo-card--shipping" data-promo="${escapeHtml(promo.id)}">
        <span class="promo-card__value"><span aria-hidden="true">🚚</span><small>GRÁTIS</small></span>
        <span class="promo-card__body">
          <span class="promo-card__name">${escapeHtml(promo.name)}</span>
          <span class="promo-card__scope">Frete grátis ${escapeHtml(promoScopeLabel(promo))}</span>
          ${time.text ? `<span class="promo-card__time ${time.urgent ? 'promo-card__time--urgent' : ''}"><i data-lucide="clock" class="h-3 w-3" aria-hidden="true"></i> ${escapeHtml(time.text)}</span>` : ''}
        </span>
        <i data-lucide="chevron-right" class="promo-card__arrow h-5 w-5" aria-hidden="true"></i>
      </button>`;
    }
    const value = promo.discountType === 'percent' ? `${promo.discountValue}%` : shortCurrency(promo.discountValue);
    return `
      <button type="button" class="promo-card" data-promo="${escapeHtml(promo.id)}">
        <span class="promo-card__value"><span>${escapeHtml(value)}</span><small>OFF</small></span>
        <span class="promo-card__body">
          <span class="promo-card__name">${escapeHtml(promo.name)}</span>
          <span class="promo-card__scope">${escapeHtml(promoScopeLabel(promo))}</span>
          ${time.text ? `<span class="promo-card__time ${time.urgent ? 'promo-card__time--urgent' : ''}"><i data-lucide="clock" class="h-3 w-3" aria-hidden="true"></i> ${escapeHtml(time.text)}</span>` : ''}
        </span>
        <i data-lucide="chevron-right" class="promo-card__arrow h-5 w-5" aria-hidden="true"></i>
      </button>`;
  }).join('');
  refreshIcons();
}

/** Clique numa oferta: um produto abre os detalhes; várias ou a loja toda mostram o filtro Promoções. */
function openPromotion(promoId) {
  const promo = promocoes.find((item) => item.id === promoId);
  if (!promo) return;
  if (promo.discountType === 'free_shipping') {
    // Por produto: um só abre o produto; vários, ainda fora da sacola, são lembrados no aviso.
    const products = freeShippingProducts(promo);
    if (promo.productIds.length && !freeShippingHasProducts(promo, bagProductIds())) {
      if (products.length === 1) openProductDetail(products[0].id);
      else showToast(`Leve ${freeShippingProductNames(promo)} e ganhe frete grátis na entrega. 🚚`);
      return;
    }
    if (bagCount()) openBag();
    else showToast('Escolha os produtos: na entrega, o frete grátis entra sozinho na sacola. 🚚');
    return;
  }
  const products = promotionProducts(promo);
  if (promo.productIds.length && products.length === 1) {
    openProductDetail(products[0].id);
    return;
  }
  selectCategoria(CATEGORIA_PROMO.id);
  startScheduledOrder(); // sobe até o começo da lista (o mesmo do "Montar pedido agendado")
}

/** Todos + Promoções (só com desconto no ar) + as categorias cadastradas. */
/** Cardápio por loja: sem `lojas`, o produto aparece em todas; com a lista, só nas lojas dela. */
/**
 * Produto ou tamanho indisponível (available = 0) não aparece. Desde a migration 0030 o painel não
 * marca mais isso (zerado fica "Esgotado"); fica só por segurança. Produto sem nenhum tamanho sai.
 */
function withoutOffSizes(product) {
  const sizes = product.tamanhos || [];
  if (!sizes.length) return product;
  const visible = sizes.filter((size) => size.disponivel !== false);
  return visible.length ? { ...product, tamanhos: visible } : { ...product, disponivel: false };
}

function productInUnit(product, unitId) {
  return !Array.isArray(product.lojas) || product.lojas.includes(unitId);
}

function rebuildCategorias() {
  const hasPromo = bolos.some((bolo) => productHasPromotion(bolo));
  // Categoria sem nenhum produto nesta loja não aparece.
  const used = new Set(bolos.map((bolo) => bolo.categoria));
  categorias = [CATEGORIA_TODOS, ...(hasPromo ? [CATEGORIA_PROMO] : []), ...menuCategorias.filter((c) => used.has(c.id))];
}

function bagPromotionSavingsCents() {
  return Object.entries(state.sacola).reduce((sum, [key, quantity]) => {
    const entry = bagEntry(key);
    return sum + (entry?.promo ? Math.round((entry.precoTabela - entry.preco) * 100) * quantity : 0);
  }, 0);
}

// A cada minuto (e ao voltar à aba): uma promoção pode começar, acabar ou virar o dia.
let lastPromoKey = '';
function livePromoKey() {
  return liveAllPromotions().map((promo) => promo.id).join(',');
}

function refreshPromotions() {
  renderPromoStrip();
  const key = livePromoKey();
  if (key === lastPromoKey) return;
  lastPromoKey = key;
  rebuildCategorias();
  if (!categorias.some((category) => category.id === state.categoria)) state.categoria = 'todos';
  renderChips();
  renderGrid();
  renderBag();
}

/* ---------- Link com cupom (?cupom=CODIGO) ---------- */
// O link guarda o código; ele entra sozinho na sacola quando houver produtos (o Worker precisa
// dos itens para conferir o mínimo). Fica guardado por loja até ser aplicado ou descartado.
function couponLinkKey() {
  return `${storageKey()}:cupom-link`;
}

function pendingCouponCode() {
  try {
    return localStorage.getItem(couponLinkKey()) || '';
  } catch {
    return state.cupomLink || '';
  }
}

function setPendingCoupon(code) {
  state.cupomLink = code || '';
  try {
    if (code) localStorage.setItem(couponLinkKey(), code);
    else localStorage.removeItem(couponLinkKey());
  } catch {
    // Sem armazenamento: vale até recarregar a página.
  }
  renderCouponLinkBanner();
}

function renderCouponLinkBanner() {
  const banner = $('#coupon-link-banner');
  if (!banner) return;
  const code = pendingCouponCode();
  banner.classList.toggle('hidden', !code);
  if (code) $('#coupon-link-code').textContent = code;
}

/** Lê ?cupom= do endereço (e tira do endereço, para não reaplicar ao recarregar). */
function captureCouponLink() {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get('cupom');
  if (raw !== null) {
    url.searchParams.delete('cupom');
    history.replaceState(null, '', url);
    const code = raw.trim().toUpperCase().replace(/\s+/g, '');
    if (/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(code) && state.cupom?.code !== code) {
      setPendingCoupon(code);
      if (!bagCount()) showToast(`🎟️ Cupom ${code} guardado! Ele entra no pedido quando você escolher os produtos.`);
    }
  }
  renderCouponLinkBanner();
  applyPendingCoupon();
}

function applyPendingCoupon() {
  const code = pendingCouponCode();
  if (code && bagCount() && !couponChecking) applyCoupon(code, { fromLink: true });
}

/* ---------- Cupom de desconto ---------- */
// O cardápio só mostra a conta; o Worker confere o cupom, recalcula o desconto e reserva o uso.
let couponChecking = false;

function couponStorageKey() {
  return `${storageKey()}:cupom`;
}

function loadCoupon() {
  try {
    const coupon = JSON.parse(localStorage.getItem(couponStorageKey()) || 'null');
    state.cupom = coupon && typeof coupon.code === 'string' && ['percent', 'fixed'].includes(coupon.discountType) ? coupon : null;
  } catch {
    state.cupom = null;
  }
}

function saveCoupon() {
  try {
    if (state.cupom) localStorage.setItem(couponStorageKey(), JSON.stringify(state.cupom));
    else localStorage.removeItem(couponStorageKey());
  } catch {
    // Sem armazenamento, o cupom vale até recarregar a página.
  }
}

/** Mesma conta do Worker (cloudflare/coupons.mjs): % arredondada ou valor fixo, nunca acima do subtotal. */
function couponDiscountCents(coupon, subtotalCents) {
  if (!coupon || subtotalCents <= 0 || subtotalCents < (coupon.minSubtotalCents || 0)) return 0;
  const discount = coupon.discountType === 'percent'
    ? Math.round((subtotalCents * coupon.discountValue) / 100)
    : coupon.discountValue;
  return Math.max(0, Math.min(subtotalCents, discount));
}

function couponMissingCents(coupon, subtotalCents) {
  return coupon ? Math.max(0, (coupon.minSubtotalCents || 0) - subtotalCents) : 0;
}

function couponOfferLabel(coupon) {
  return coupon.discountType === 'percent'
    ? `${coupon.discountValue}% OFF`
    : `${formatCurrency(coupon.discountValue / 100)} OFF`;
}

function bagItemsPayload() {
  return Object.entries(state.sacola).map(([key, quantity]) => {
    const [productId, variantId] = key.split('|');
    return variantId ? { productId, variantId, quantity } : { productId, quantity };
  });
}

/** Tíquete do cupom aplicado e as linhas de desconto e total. Chamado a cada mudança da sacola. */
function renderCoupon() {
  const subtotal = bagSubtotalCents();
  const coupon = state.cupom;
  const applied = $('#coupon-applied');
  const entry = $('#coupon-entry');
  const discount = couponDiscountCents(coupon, subtotal);
  const missing = couponMissingCents(coupon, subtotal);
  entry?.classList.toggle('hidden', Boolean(coupon));
  if (applied) {
    applied.classList.toggle('hidden', !coupon);
    applied.innerHTML = coupon ? `
      <div class="coupon-applied ${missing ? 'coupon-applied--waiting' : ''}">
        <span class="coupon-applied__badge">${escapeHtml(couponOfferLabel(coupon))}</span>
        <span class="coupon-applied__text">
          <strong class="font-mono tracking-wider">${escapeHtml(coupon.code)}</strong>
          <span>${missing
            ? `Faltam ${escapeHtml(formatCurrency(missing / 100))} para usar (mínimo ${escapeHtml(formatCurrency(coupon.minSubtotalCents / 100))})`
            : `Você economiza ${escapeHtml(formatCurrency(discount / 100))} 🎉`}</span>
        </span>
        <button type="button" data-coupon-remove class="coupon-applied__remove" aria-label="Remover o cupom ${escapeHtml(coupon.code)}">Remover</button>
      </div>` : '';
  }
  const fee = subtotal > 0 ? bagDeliveryFeeCents() : null;
  $('#bag-discount-row')?.classList.toggle('hidden', !discount);
  $('#bag-fee-row')?.classList.toggle('hidden', fee === null);
  $('#bag-total-row')?.classList.toggle('hidden', !discount && fee === null);
  if (discount) {
    $('#bag-discount-label').textContent = `Cupom ${coupon.code}`;
    $('#bag-discount').textContent = `−${formatCurrency(discount / 100)}`;
  }
  if (fee !== null && $('#bag-fee')) $('#bag-fee').textContent = deliveryFeeLabel(fee);
  if (discount || fee !== null) {
    $('#bag-total-label').textContent = fee === null ? 'Total dos produtos' : 'Total';
    $('#bag-total').textContent = formatCurrency((subtotal - discount + (fee || 0)) / 100);
  }
  updateAdminFeeField();
  const feeNote = $('#delivery-fee-note');
  if (feeNote) {
    const fixed = Number.isSafeInteger(unidadeAtiva()?.deliveryFeeCents);
    const freeShipping = freeShippingFor(subtotal);
    const missingFree = freeShippingMissingCents(subtotal);
    const productHint = freeShipping || missingFree ? null : freeShippingProductHint();
    const untilThen = fixed ? 'Até lá, o frete aparece no total assim que você digitar o endereço.' : 'Até lá, o frete é a combinar com a loja.';
    feeNote.textContent = freeShipping
      ? `🎉 Frete grátis neste pedido (${freeShipping.name}). A equipe confere a rota; acima de 7 km, confirme a possibilidade de entrega.`
      : missingFree
        ? `🚚 Faltam ${formatCurrency(missingFree / 100)} em produtos para o frete grátis. ${untilThen}`
        : productHint
          ? `🚚 Leve ${freeShippingProductNames(productHint)} e ganhe frete grátis${freeShippingMin(productHint) ? ` (pedidos a partir de ${formatCurrency(freeShippingMin(productHint) / 100)})` : ''}. ${untilThen}`
        : fixed
      ? 'O frete aparece no total assim que você digitar o endereço. A equipe confere a rota; acima de 7 km, confirme a possibilidade de entrega.'
      : 'Frete a combinar com a loja. A equipe confere a rota manualmente; acima de 7 km, confirme a possibilidade de entrega. O pedido não será recusado automaticamente.';
  }
}

function showCouponError(message) {
  const error = $('#coupon-error');
  if (!error) return;
  error.textContent = message;
  error.classList.toggle('hidden', !message);
}

/** Aplica o código digitado ou, com `fromLink`, o que veio do link (erros viram aviso flutuante). */
async function applyCoupon(codeArg, { fromLink = false } = {}) {
  const input = $('#coupon-code');
  const code = String(codeArg ?? input.value).trim().toUpperCase().replace(/\s+/g, '');
  if (couponChecking) return;
  if (!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(code)) {
    showCouponError('Digite o código do cupom (letras e números).');
    input.focus();
    return;
  }
  if (!bagCount()) {
    showCouponError('Adicione produtos ao pedido antes de aplicar o cupom.');
    return;
  }
  const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
  couponChecking = true;
  $('#coupon-apply').disabled = true;
  showCouponError('');
  try {
    const response = await fetch(`${apiUrl}/api/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, unitId: unidadeAtiva().id, items: bagItemsPayload() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data.error || 'Não foi possível conferir o cupom agora.';
      if (fromLink) {
        setPendingCoupon('');
        showToast(`Cupom ${code}: ${message}`);
      } else {
        showCouponError(message);
      }
      return;
    }
    if (fromLink) setPendingCoupon('');
    state.cupom = data.coupon;
    saveCoupon();
    if (!fromLink) input.value = '';
    renderCoupon();
    showToast(data.missingCents ? `Cupom ${data.coupon.code} guardado: ${data.message}` : `Cupom ${data.coupon.code} aplicado! 🎉`);
  } catch {
    // Do link: continua guardado e tenta de novo na próxima mudança da sacola.
    if (!fromLink) showCouponError('Sem conexão para conferir o cupom. Tente de novo.');
  } finally {
    couponChecking = false;
    $('#coupon-apply').disabled = false;
  }
}

function removeCoupon() {
  state.cupom = null;
  saveCoupon();
  renderCoupon();
}

/* ---------- Sacola / pedido ---------- */
function renderBag() {
  const count = bagCount();
  const ids = Object.keys(state.sacola);

  document.querySelectorAll('[data-bag-count]').forEach((el) => {
    el.textContent = count;
    el.classList.toggle('hidden', count === 0);
  });
  const bar = $('#bag-bar');
  bar.classList.toggle('translate-y-[150%]', count === 0);
  bar.dataset.visible = String(count > 0); // a busca flutuante do celular sobe acima desta barra
  bar.setAttribute('aria-hidden', String(count === 0));
  bar.querySelector('button').tabIndex = count === 0 ? -1 : 0;
  document.querySelectorAll('[data-bag-bar-label]').forEach((el) => {
    el.textContent = `${count} ${count === 1 ? 'item' : 'itens'} no pedido`;
  });
  // O carrinho flutuante da janela "Expandir" (#product-detail-bag) usa o mesmo [data-bag-count]
  // e some com a sacola vazia: o "Ver mais delícias" fica sozinho.
  const detailBag = $('#product-detail-bag');
  if (detailBag) detailBag.hidden = count === 0;

  const list = $('#bag-list');
  if (!ids.length) {
    list.innerHTML = `
      <div class="flex flex-col items-center gap-3 py-12 text-center text-bolaria-forest/70">
        <span class="flex h-16 w-16 items-center justify-center rounded-full bg-bolaria-creamWarm text-bolaria-goldDark"><i data-lucide="shopping-bag" class="h-7 w-7"></i></span>
        <p class="font-serif text-lg text-bolaria-oliveDark">Seu pedido está vazio</p>
        <p class="max-w-[16rem] text-sm">Adicione os sabores que quiser e envie tudo de uma vez. A loja confirma pelo WhatsApp.</p>
      </div>`;
  } else {
    list.innerHTML = ids
      .map((id) => {
        const entry = bagEntry(id);
        if (!entry) return '';
        const b = entry.product;
        const qtd = state.sacola[id];
        const cat = categorias.find((c) => c.id === b.categoria);
        return `
          <li class="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
            <span class="h-14 w-14 shrink-0 overflow-hidden rounded-xl" style="background:${productBackground(b)}">
              ${productVisual(b, { iconSize: 'h-5 w-5', frameSize: 'h-9 w-9' })}
            </span>
            <div class="min-w-0 flex-1">
              <p class="line-clamp-2 font-serif font-semibold leading-tight text-bolaria-oliveDark">${escapeHtml(b.nome)}</p>
              <p class="mt-0.5 text-xs font-semibold" style="color:${safeHexColor(cat?.cor)}">${escapeHtml(entry.size ? `Tamanho ${entry.size.nome}` : cat?.nome || '')}</p>
              <p class="mt-0.5 text-xs text-bolaria-forest/60">${entry.promo
                ? `<s>${formatCurrency(entry.precoTabela)}</s> <strong class="promo-new">${formatCurrency(entry.preco)}</strong>`
                : formatCurrency(entry.preco)} cada</p>
              ${entry.promo ? `<p class="promo-mini"><i data-lucide="tag" class="h-3 w-3" aria-hidden="true"></i> ${escapeHtml(entry.promo.name)}</p>` : ''}
              ${bagStockNote(id, qtd)}
              ${needsCake(b.id) && !bagHasCake() ? '<p class="stock-mini">🍰 Vai junto com um bolo: escolha um bolo</p>' : ''}
            </div>
            <div class="flex items-center gap-1 rounded-full bg-bolaria-creamWarm p-1">
              <button type="button" data-dec="${escapeHtml(id)}" class="flex h-8 w-8 items-center justify-center rounded-full bg-white text-bolaria-oliveDark hover:bg-bolaria-oliveDark hover:text-white" aria-label="Diminuir ${escapeHtml(entry.nome)}">
                <i data-lucide="${qtd === 1 ? 'trash-2' : 'minus'}" class="h-3.5 w-3.5"></i>
              </button>
              <span class="w-6 text-center text-sm font-bold">${qtd}</span>
              <button type="button" data-inc="${escapeHtml(id)}" class="flex h-8 w-8 items-center justify-center rounded-full bg-bolaria-olive text-white hover:bg-bolaria-oliveDark" aria-label="Aumentar ${escapeHtml(entry.nome)}">
                <i data-lucide="plus" class="h-3.5 w-3.5"></i>
              </button>
            </div>
          </li>`;
      })
      .join('');
  }
  renderBagUpsell();
  $('#bag-subtotal').textContent = formatCurrency(bagSubtotalCents() / 100);
  const savings = bagPromotionSavingsCents();
  const savingsLine = $('#bag-promo-savings');
  if (savingsLine) {
    savingsLine.classList.toggle('hidden', !savings);
    savingsLine.textContent = savings ? `🏷️ Você já economiza ${formatCurrency(savings / 100)} com as promoções` : '';
  }
  renderCoupon();
  $('#bag-footer').classList.toggle('hidden', !ids.length);
  if (ids.length) updateWhenOptions();
  refreshIcons();
}

/** Página de acompanhamento do cliente (/p/<código>). */
function orderTrackingUrl(order) {
  return order.publicCode ? new URL(`/p/${order.publicCode}`, window.location.origin).href : '';
}

/* ---------- Pedidos feitos neste aparelho (faixa "Acompanhe seu pedido") ---------- */
// Os últimos 10 pedidos, valendo para todas as lojas. Só o código, o número e a loja: nada de
// endereço nem telefone. A faixa mostra o pedido mais recente desta loja feito nas últimas 12 h.
const ORDERS_STORAGE_KEY = 'labolaria-pedidos';
const TRACKING_BANNER_MS = 12 * 60 * 60 * 1000;

function loadSavedOrders() {
  try {
    const list = JSON.parse(localStorage.getItem(ORDERS_STORAGE_KEY) || '[]');
    return Array.isArray(list)
      ? list.filter((item) => item && /^[0-9A-Za-z]{10}$/.test(item.code) && Number.isFinite(item.createdAt))
      : [];
  } catch {
    return [];
  }
}

function writeSavedOrders(list) {
  try {
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(list.slice(0, 10)));
  } catch {
    // Sem armazenamento: o cliente vai direto para a página do pedido, que tem o link.
  }
}

function rememberOrder(order) {
  if (!order.publicCode) return;
  const unit = unidadeAtiva();
  const entry = {
    code: order.publicCode,
    number: order.number || '',
    unitId: unit.id,
    unitName: unit.nome || '',
    unitWhatsapp: unit.whatsapp || '',
    createdAt: order.createdAt || Date.now(),
  };
  writeSavedOrders([entry, ...loadSavedOrders().filter((item) => item.code !== entry.code)]);
}

/** Pedido desta loja que a faixa deve mostrar (o mais recente, das últimas 12 h, não dispensado). */
function trackingBannerOrder(now = Date.now()) {
  return loadSavedOrders().find((item) => item.unitId === state.unidadeId && !item.dismissed
    && now - item.createdAt < TRACKING_BANNER_MS) || null;
}

function renderTrackingBanner() {
  const banner = $('#order-tracking-banner');
  const floating = $('#floating-track');
  const order = trackingBannerOrder();
  if (floating) {
    floating.hidden = !order;
    if (order) floating.href = `/p/${order.code}`;
  }
  if (!banner) return;
  banner.classList.toggle('hidden', !order);
  if (!order) return;
  const link = $('#order-tracking-link');
  link.href = `/p/${order.code}`;
  $('#order-tracking-number').textContent = order.number ? ` nº ${order.number}` : '';
}

function dismissTrackingBanner() {
  const order = trackingBannerOrder();
  if (order) writeSavedOrders(loadSavedOrders().map((item) => (item.code === order.code ? { ...item, dismissed: true } : item)));
  renderTrackingBanner();
}

/* ---------- Dados do cliente guardados no aparelho ---------- */
// Nome, WhatsApp e endereço do último pedido, para não digitar de novo. Valem para todas as lojas
// e ficam só neste aparelho (localStorage); "Não é você? Limpar" apaga.
const CUSTOMER_STORAGE_KEY = 'labolaria-cliente';

function loadSavedCustomer() {
  // Com a conta do painel lançando pedidos, os campos são de cada cliente: nada vem preenchido.
  if (adminLaunch.active) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOMER_STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
    const customer = {
      name: text(raw.name, 100),
      phone: formatPhoneInput(text(raw.phone, 24)),
      address: text(raw.address, 300),
    };
    return customer.name || customer.phone || customer.address ? customer : null;
  } catch {
    return null;
  }
}

/** Guarda os dados do pedido enviado. Um pedido de retirada mantém o endereço guardado antes. */
function saveCustomer({ name, phone, address }) {
  const customer = { name, phone, address: address || loadSavedCustomer()?.address || '' };
  try {
    localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(customer));
  } catch {
    // Navegação privada ou armazenamento cheio: o pedido segue, só não fica lembrado.
  }
  renderSavedCustomerNote();
}

function forgetCustomer() {
  try {
    localStorage.removeItem(CUSTOMER_STORAGE_KEY);
  } catch {
    // Sem armazenamento, não há o que apagar.
  }
  for (const id of ['customer-name', 'customer-phone', 'delivery-address']) {
    const field = $(`#${id}`);
    if (field) field.value = '';
  }
  renderSavedCustomerNote();
  $('#customer-name')?.focus();
}

/** Preenche só os campos vazios: nunca apaga o que o cliente já digitou. */
function fillSavedCustomer() {
  const customer = loadSavedCustomer();
  if (customer) {
    const name = $('#customer-name');
    const phone = $('#customer-phone');
    const address = $('#delivery-address');
    if (name && !name.value) name.value = customer.name;
    if (phone && !phone.value) phone.value = customer.phone;
    if (address && !address.value && selectedFulfillment() === 'delivery') address.value = customer.address;
  }
  renderSavedCustomerNote();
}

function renderSavedCustomerNote() {
  $('#customer-saved')?.classList.toggle('hidden', !loadSavedCustomer());
}

let lastFocus = null;
function openBag() {
  fillSavedCustomer();
  renderAdminLaunch();
  if (readAdminToken() && !adminLaunch.active) refreshAdminLaunch();
  renderPhoneCheck();
  lastFocus = document.activeElement;
  $('#drawer').dataset.open = 'true';
  $('#backdrop').dataset.open = 'true';
  $('#drawer').removeAttribute('inert');
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#bag-close').focus(), 50);
}
function closeBag() {
  $('#drawer').dataset.open = 'false';
  $('#backdrop').dataset.open = 'false';
  $('#drawer').setAttribute('inert', '');
  document.body.style.overflow = '';
  if (lastFocus) lastFocus.focus();
}

/* ---------- Toast ---------- */
let toastTimer;
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.remove('opacity-0', 'translate-y-4');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('opacity-0', 'translate-y-4'), 2200);
}

/* ---------- Navegação por categorias ---------- */
/**
 * Centraliza o botão da categoria rolando só a faixa de categorias, na horizontal.
 * Não use scrollIntoView: a faixa é sticky e ele rola também a página, que "pula" para baixo.
 */
function centerChip(id, smooth = true) {
  const chips = $('#chips');
  const chip = chips && [...chips.querySelectorAll('[data-categoria]')].find((b) => b.dataset.categoria === id);
  if (!chip || typeof chips.scrollTo !== 'function') return;
  const left = chip.offsetLeft - (chips.clientWidth - chip.offsetWidth) / 2;
  chips.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
}

/** Se a pessoa já desceu além do começo da lista, volta para o primeiro produto filtrado. */
function scrollToResultsIfPast() {
  const filters = document.querySelector('section[aria-label="Buscar e filtrar"]');
  const results = $('#result-info');
  if (!filters || !results?.getBoundingClientRect) return;
  const filtersBottom = filters.getBoundingClientRect().bottom;
  const resultsTop = results.getBoundingClientRect().top;
  if (resultsTop >= filtersBottom) return; // a lista ainda começa abaixo da barra: não mexe
  window.scrollTo({ top: window.scrollY + resultsTop - filtersBottom - 8, behavior: 'auto' });
}

function selectCategoria(id) {
  holdFiltersOpen();
  state.categoria = id;
  document.querySelectorAll('#chips [data-categoria]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.categoria === id))
  );
  centerChip(id);
  const url = new URL(window.location.href);
  if (id === 'todos') url.searchParams.delete('categoria');
  else url.searchParams.set('categoria', id);
  history.replaceState(null, '', url);
  renderGrid();
  scrollToResultsIfPast();
}

/* ---------- Barra de busca flutuante ---------- */
// Rolando para baixo com a barra presa, as categorias somem e a busca vira uma pílula de vidro;
// rolando para cima (ou com a barra ainda no lugar dela), as categorias voltam.
// No celular, rolar para cima não traz nada de volta no topo (pedido do usuário, 17/12/2026): a busca fica
// embaixo, perto do polegar, com o carrinho redondo, e o cabeçalho continua escondido. Tudo volta ao tocar
// na busca, na volta ao começo do cardápio (botão "voltar ao topo") ou numa rolagem do site.
// A altura da barra não muda (só opacidade), então a página não "pula" ao trocar de estado.
const COMPACT_THRESHOLD_PX = 24;
const MOBILE_QUERY = '(max-width: 767px)';
const filtersBarState = { compact: false, lastY: 0, anchor: 0, dir: 0, holdUntil: 0 };

/** Próximo estado da barra: só troca depois de 24 px na mesma direção (evita o vaivém). */
function nextCompactState(prev, y, { stuck, held, mobile = false, threshold = COMPACT_THRESHOLD_PX }) {
  const dir = y > prev.lastY ? 1 : y < prev.lastY ? -1 : prev.dir;
  let anchor = dir !== prev.dir ? prev.lastY : prev.anchor;
  let compact = prev.compact;
  if (!stuck || held) {
    compact = false;
    anchor = y;
  } else if (dir === 1 && y - anchor >= threshold) {
    compact = true;
  } else if (dir === -1 && anchor - y >= threshold && !mobile) {
    // Computador: subir traz as categorias. Celular: continua compacto.
    compact = false;
  }
  return { ...prev, compact, lastY: y, anchor, dir };
}

function applyFiltersCompact(compact) {
  const bar = document.querySelector('section[aria-label="Buscar e filtrar"]');
  if (!bar?.dataset) return;
  // No celular a busca sai do fluxo e desce para perto do polegar: o slot guarda a altura, sem pular.
  const slot = $('.filters-search-slot');
  if (compact && slot?.style && slot.offsetHeight) slot.style.minHeight = `${slot.offsetHeight}px`;
  // Voltando ao topo, a busca entra com animação própria (sem "estalo").
  if (!compact && bar.dataset.compact === 'true') {
    bar.dataset.returning = 'true';
    clearTimeout(applyFiltersCompact.timer);
    applyFiltersCompact.timer = setTimeout(() => { delete bar.dataset.returning; }, 450);
  }
  bar.dataset.compact = String(compact);
  // Categorias invisíveis não recebem foco nem são lidas.
  $('#chips')?.toggleAttribute?.('inert', compact);
}

/** Mantém as categorias visíveis durante uma rolagem feita pelo site (categoria, "Montar pedido agendado"). */
function holdFiltersOpen(ms = 1200) {
  filtersBarState.holdUntil = Date.now() + ms;
  filtersBarState.compact = false;
  applyFiltersCompact(false);
}

function updateFiltersBar() {
  const bar = document.querySelector('section[aria-label="Buscar e filtrar"]');
  if (!bar?.getBoundingClientRect) return;
  const stickyTop = parseFloat(getComputedStyle(bar).top) || 0;
  const stuck = bar.getBoundingClientRect().top <= stickyTop + 1;
  // Digitando, a busca fica no lugar normal, lá em cima (o teclado não a cobre).
  const held = Date.now() < filtersBarState.holdUntil || document.activeElement === $('#search');
  const mobile = Boolean(window.matchMedia?.(MOBILE_QUERY).matches);
  const next = nextCompactState(filtersBarState, window.scrollY, { stuck, held, mobile });
  if (next.compact !== filtersBarState.compact) applyFiltersCompact(next.compact);
  Object.assign(filtersBarState, next);
  updateToTop();
}

/* ---------- Voltar ao topo ---------- */
// Aparece depois de rolar 1 tela, ou antes disso se o rodapé já aparece (I26: no fim da página o ↑
// tem de estar lá). No celular, só com a busca embaixo (acima do carrinho redondo); sem ela, a barra
// "itens no pedido" ocupa o rodapé. Ver ".to-top" no style.css. Página curta (menos de meia tela rolada)
// não mostra o ↑.
const TO_TOP_SCREENS = 1;

function toTopVisible(y, viewportHeight, footerTop = Infinity) {
  if (y > viewportHeight * TO_TOP_SCREENS) return true;
  return y > viewportHeight / 2 && footerTop <= viewportHeight - PAGE_END_FOOTER_PX;
}

// Fim da página (I17/I26): o rodapé já aparece (ao menos 48 px dele) e o ↑ está à vista. No computador,
// a barra "itens no pedido" some e o ↑ vai para o meio, no lugar dela; no celular, a busca de baixo some
// e o ↑ ocupa o lugar dela (CSS: body[data-at-end]). Subindo, tudo volta. Sem o ↑ (página curta), nada muda.
const PAGE_END_FOOTER_PX = 48;

function pageEndReached(footerTop, viewportHeight, toTop) {
  return Boolean(toTop) && footerTop <= viewportHeight - PAGE_END_FOOTER_PX;
}

function updateToTop() {
  const button = $('#to-top');
  if (!button?.dataset) return;
  const viewportHeight = window.innerHeight || 800;
  const footer = document.querySelector('.footer-brand');
  const footerTop = footer?.getBoundingClientRect ? footer.getBoundingClientRect().top : Infinity;
  const visible = toTopVisible(window.scrollY, viewportHeight, footerTop);
  if (button.dataset.visible !== String(visible)) button.dataset.visible = String(visible);
  const body = document.body;
  if (!body?.dataset || !footer?.getBoundingClientRect) return;
  const atEnd = String(pageEndReached(footerTop, viewportHeight, visible));
  if (body.dataset.atEnd !== atEnd) body.dataset.atEnd = atEnd;
}

function scrollToTop() {
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  // O foco sai do botão (que some) e vai para o começo da página.
  const header = document.querySelector('.site-header');
  header?.setAttribute?.('tabindex', '-1');
  header?.focus?.({ preventScroll: true });
}

function setupFiltersBar() {
  filtersBarState.lastY = filtersBarState.anchor = window.scrollY;
  let frame = 0;
  window.addEventListener('scroll', () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      updateFiltersBar();
    });
  }, { passive: true });
  $('#to-top')?.addEventListener('click', scrollToTop);
  // Tocar na busca lá embaixo (celular) a leva de volta para cima, com as categorias.
  $('#search')?.addEventListener('focus', () => {
    if (filtersBarState.compact) holdFiltersOpen();
  });
  // Fim da rolagem feita pelo site: libera antes do prazo.
  window.addEventListener('scrollend', () => {
    if (filtersBarState.holdUntil > Date.now()) filtersBarState.holdUntil = Date.now() + 100;
  });
}

/* ---------- Eventos ---------- */
function bindEvents() {
  setupFiltersBar();
  $('#chips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-categoria]');
    if (btn) selectCategoria(btn.dataset.categoria);
  });

  let searchTimer;
  $('#search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    $('#search-clear').classList.toggle('hidden', !e.target.value);
    searchTimer = setTimeout(() => {
      state.busca = e.target.value;
      renderGrid();
    }, 120);
  });
  const limparBusca = () => {
    $('#search').value = '';
    state.busca = '';
    $('#search-clear').classList.add('hidden');
  };
  $('#search-clear').addEventListener('click', () => {
    limparBusca();
    $('#search').focus();
    renderGrid();
  });
  $('#empty-reset').addEventListener('click', () => {
    limparBusca();
    selectCategoria('todos');
  });

  $('#bag-schedule')?.addEventListener('click', (e) => {
    const day = e.target.closest('[data-schedule-day]');
    const slot = e.target.closest('[data-schedule-slot]');
    if (day) chooseScheduleDay(day.dataset.scheduleDay);
    if (slot) chooseScheduleSlot(slot.dataset.scheduleSlot);
  });

  document.addEventListener('click', (e) => {
    const expand = e.target.closest('[data-expand]');
    if (expand) {
      openProductDetail(expand.dataset.expand);
      return;
    }
    // Foco volta ao mesmo lugar do clique: o card ou a janela de detalhes.
    const scope = e.target.closest('#product-detail') || document;
    const dismissUpsell = e.target.closest('[data-dismiss-upsell]');
    if (dismissUpsell) {
      upsellDismissed = true;
      renderBagUpsell();
      return;
    }
    const sizeButton = e.target.closest('[data-size]');
    const add = e.target.closest('[data-add]');
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    if (sizeButton) {
      const productId = sizeButton.dataset.sizeProduct;
      state.tamanhoEscolhido[productId] = sizeButton.dataset.size;
      updateCardAction(productId);
      scope.querySelector(`[data-sizes="${CSS.escape(productId)}"] [data-size="${CSS.escape(sizeButton.dataset.size)}"]`)?.focus();
    } else if (add) {
      const key = add.dataset.add;
      if (needsCake(key.split('|')[0]) && !bagHasCake()) {
        showToast(CAKE_FIRST_TEXT);
        return;
      }
      if (!canIncrease(key, 1)) return;
      setQty(key, 1);
      showToast(`${bagEntry(key)?.nome || 'Produto'} adicionado ao pedido 🍰`);
      if (scope !== document) pulseProductDetailBack();
      scope.querySelector(`[data-action="${CSS.escape(key.split('|')[0])}"] [data-inc]`)?.focus();
    } else if (inc) {
      const next = (state.sacola[inc.dataset.inc] || 0) + 1;
      if (!canIncrease(inc.dataset.inc, next)) return;
      setQty(inc.dataset.inc, next);
    } else if (dec) {
      setQty(dec.dataset.dec, (state.sacola[dec.dataset.dec] || 0) - 1);
    }
  });

  document.querySelectorAll('[data-open-bag]').forEach((b) => b.addEventListener('click', (event) => {
    if ($('#product-detail')?.open) closeProductDetail();
    openBag(event);
  }));
  setupProductDetail();
  $('#bag-close').addEventListener('click', closeBag);
  $('#backdrop').addEventListener('click', closeBag);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#drawer').dataset.open === 'true') closeBag();
  });

  $('#customer-phone').addEventListener('input', (event) => {
    event.target.value = formatPhoneInput(event.target.value);
    renderPhoneCheck();
  });
  // Lei de Postel: normaliza espaços extras em nome, endereço e cupom ao sair do campo.
  for (const selector of ['#customer-name', '#delivery-address']) {
    $(selector)?.addEventListener('blur', (event) => {
      const cleaned = String(event.target.value || '').replace(/\s+/g, ' ').trim();
      if (cleaned !== event.target.value) event.target.value = cleaned;
    });
  }
  $('#coupon-code')?.addEventListener('blur', (event) => {
    const cleaned = String(event.target.value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (cleaned !== event.target.value) event.target.value = cleaned;
  });
  $('#customer-forget')?.addEventListener('click', forgetCustomer);
  $('#coupon-entry-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    applyCoupon();
  });
  $('#coupon-code')?.addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    showCouponError('');
  });
  $('#coupon-applied')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-coupon-remove]')) removeCoupon();
  });
  $('#coupon-link-dismiss')?.addEventListener('click', () => setPendingCoupon(''));
  $('#promo-strip-list')?.addEventListener('click', (event) => {
    const card = event.target.closest('[data-promo]');
    if (card) openPromotion(card.dataset.promo);
  });

  $('#bag-clear').addEventListener('click', () => {
    const ids = Object.keys(state.sacola);
    state.sacola = {};
    state.cupom = null;
    saveCoupon();
    saveBag();
    new Set(ids.map((key) => key.split('|')[0])).forEach(updateCardAction);
    renderBag();
  });

  $('#bag-send').addEventListener('click', () => {
    submitOrder().catch((error) => showToast(error.message));
  });
}

/* ---------- Envio do pedido ---------- */
/** Máscara do WhatsApp: só números, DDD + 8 ou 9 dígitos, no formato (41) 99999-9999. */
function formatPhoneInput(value) {
  let digits = String(value).replace(/\D/g, '');
  if (digits.length > 11 && digits.startsWith('55')) digits = digits.slice(2);
  digits = digits.slice(0, 11);
  if (!digits) return '';
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  if (!rest) return `(${ddd}`;
  if (rest.length <= 4) return `(${ddd}) ${rest}`;
  const split = rest.length === 9 ? 5 : 4;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

/**
 * Confere a sacola e os campos (os mesmos para "Enviar" e "Lançar") e devolve o corpo do pedido.
 * Lança Error com a mensagem para o aviso.
 */
function collectOrderForm() {
  const availability = unitAvailabilityState();
  const madeToOrder = bagMadeToOrder();
  if (madeToOrder.required && !scheduleEnabled()) {
    throw new Error(madeToOrderMessage(madeToOrder, false));
  }
  // Nenhum item passa do estoque (o Worker confere de novo).
  const [short] = overStockEntries();
  if (short) throw new Error(stockShortageText(short.entry.nome, short.stock));
  if (toppingsWithoutCake().length) throw new Error(CAKE_FIRST_TEXT);
  if (!availability.openToday && state.quando !== 'scheduled') {
    throw new Error(availability.scheduleEnabled
      ? 'A loja está fechada hoje. Escolha um agendamento em um dia aberto.'
      : 'A loja está fechada hoje e não está aceitando agendamentos no momento.');
  }
  if (state.quando === 'scheduled' && !scheduleEnabled()) {
    throw new Error('A loja não está aceitando pedidos agendados no momento.');
  }
  if (state.quando === 'scheduled' && agendaState.days
    && !agendaState.days.some((day) => day.slots.some((slot) => slot.disponivel))) {
    throw new Error('Não há horários disponíveis para agendamento nos próximos dias.');
  }
  const fulfillment = selectedFulfillment();
  const customerName = $('#customer-name').value.trim();
  const customerPhone = $('#customer-phone').value.trim();
  if (!customerName) {
    $('#customer-name').reportValidity();
    throw new Error('Informe seu nome para registrar o pedido.');
  }
  if (!customerPhone) {
    $('#customer-phone').reportValidity();
    throw new Error('Informe seu WhatsApp com DDD para a loja falar com você sobre o pedido.');
  }
  if (!/^[1-9]\d\d{8,9}$/.test(customerPhone.replace(/\D/g, ''))) {
    $('#customer-phone').focus();
    throw new Error('Informe o WhatsApp com DDD, ex.: (41) 99999-9999.');
  }
  if (fulfillment === 'delivery' && !$('#delivery-address').value.trim()) {
    $('#delivery-address').reportValidity();
    throw new Error('Informe o endereço onde deseja receber o pedido.');
  }
  const coupon = state.cupom;
  if (coupon && couponMissingCents(coupon, bagSubtotalCents())) {
    throw new Error(`O cupom ${coupon.code} vale a partir de ${formatCurrency(coupon.minSubtotalCents / 100)}. Adicione itens ou remova o cupom.`);
  }
  const schedule = state.quando === 'scheduled' ? state.agendamento : null;
  if (state.quando === 'scheduled' && !schedule) throw new Error('Escolha a data e o horário.');
  return {
    fulfillment,
    customerName,
    customerPhone,
    body: {
      unitId: unidadeAtiva().id,
      customerName,
      customerPhone,
      fulfillment,
      address: fulfillment === 'delivery' ? $('#delivery-address').value.trim() : '',
      notes: $('#bag-notes').value.trim(),
      items: bagItemsPayload(),
      ...(coupon ? { couponCode: coupon.code } : {}),
      ...(schedule ? { agendamento: { data: schedule.data, faixa: schedule.faixa } } : {}),
    },
  };
}

/** Depois de registrar: sacola, cupom e agendamento voltam ao começo. */
function resetBagAfterOrder() {
  state.sacola = {};
  state.cupom = null;
  saveCoupon();
  state.quando = 'asap';
  state.agendamento = null;
  agendaState = { key: null, days: null, error: '' };
  saveBag();
  renderBag();
  renderGrid();
}

/** O Worker recusou por estoque (409, stock: 'short'): atualiza a quantidade daquele item na tela. */
function applyStockShortage(payload) {
  const unit = unidadeAtiva();
  if (payload?.stock !== 'short' || !unit || typeof payload.stockKey !== 'string' || !Number.isSafeInteger(payload.available)) return;
  unit.estoque = { ...(unit.estoque || {}), [payload.stockKey]: payload.available };
  const notices = pruneSoldOutFromBag();
  updateCardAction(payload.stockKey.split('|')[0]);
  renderBag();
  return notices;
}

async function submitOrder() {
  if (orderSubmitting || !bagCount()) return;
  const { fulfillment, customerName, customerPhone, body } = collectOrderForm();
  const schedule = body.agendamento ? state.agendamento : null;
  const button = $('#bag-send');
  const originalLabel = $('#bag-send-label').textContent;
  let leaving = false;
  orderSubmitting = true;
  button.disabled = true;
  $('#bag-send-label').textContent = 'Enviando pedido…';
  try {
    const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
    if (!apiUrl) throw new Error('O endereço do serviço de pedidos não está configurado.');
    const response = await fetch(`${apiUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let order;
    try {
      order = await response.json();
    } catch {
      throw new Error(`Resposta inválida ao registrar o pedido (${response.status}).`);
    }
    if (response.status === 409 && schedule) {
      // A faixa esgotou enquanto o cliente decidia: limpa a escolha e recarrega os horários.
      state.agendamento = null;
      agendaState.key = null;
      updateWhenOptions();
    }
    const stockNotices = applyStockShortage(order) || [];
    if (stockNotices.length) throw new Error(`${stockNotices.join('. ')}. Confira o pedido e envie de novo.`);
    if (!response.ok && order.coupon === 'invalid') {
      // Nunca envia sem o desconto prometido: tira o cupom e pede para conferir o novo total.
      removeCoupon();
      throw new Error(`${order.error} O cupom foi removido; confira o total e envie de novo.`);
    }
    if (!response.ok) throw new Error(order.error || 'Não foi possível registrar o pedido.');
    rememberOrder(order);
    renderTrackingBanner();
    saveCustomer({
      name: customerName,
      phone: formatPhoneInput(customerPhone),
      address: fulfillment === 'delivery' ? $('#delivery-address').value.trim() : '',
    });
    resetBagAfterOrder();
    // A loja aprova (ou recusa) no painel e avisa o cliente pelo WhatsApp; enquanto isso, o
    // cliente acompanha na página do pedido, que mostra o valor final calculado pelo Worker.
    const tracking = orderTrackingUrl(order);
    if (tracking) {
      leaving = true;
      window.location.href = tracking;
      return;
    }
    showToast(`Pedido ${order.number || order.id.slice(0, 8)} enviado! A loja vai confirmar pelo WhatsApp.`);
  } finally {
    // Indo para a página do pedido, o botão fica travado: evita um segundo envio no caminho.
    if (!leaving) {
      orderSubmitting = false;
      button.disabled = false;
      $('#bag-send-label').textContent = originalLabel;
    }
  }
}

/* ---------- Inicialização ---------- */
/* ---------- Conferência do WhatsApp do cliente ---------- */
// DDDs que existem no Brasil (Anatel). Fixo (8 dígitos começando com 2 a 5) quase nunca tem WhatsApp.
const BRAZIL_DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69,
  71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

/** Só os dígitos com DDD (sem o 55); vazio quando ainda não dá para conferir. */
function customerPhoneDigits(text) {
  let digits = String(text ?? '').replace(/\D/g, '');
  if (digits.length > 11 && digits.startsWith('55')) digits = digits.slice(2);
  return digits.length >= 10 ? digits : '';
}

/** Motivo para desconfiar do número (texto para a tela) ou '' quando parece um celular com WhatsApp. */
function phoneWhatsappIssue(text) {
  const digits = customerPhoneDigits(text);
  if (!digits) return '';
  if (digits.length > 11) return 'Número comprido demais: confira o DDD e o número.';
  if (!BRAZIL_DDDS.has(Number(digits.slice(0, 2)))) return `O DDD ${digits.slice(0, 2)} não existe: confira o número.`;
  const number = digits.slice(2);
  if (number.length === 8 && /^[2-5]/.test(number)) return 'Parece telefone fixo: fixo quase nunca tem WhatsApp.';
  if (number.length === 8) return 'Falta o 9 na frente do celular, ex.: (41) 99999-9999.';
  if (!number.startsWith('9')) return 'Celular começa com 9 depois do DDD: confira o número.';
  return '';
}

/**
 * Aviso embaixo do WhatsApp (DDD, fixo, falta do 9). O botão "Conferir no WhatsApp" do "Lançar pedido"
 * saiu em 18/12 a pedido da loja ("não faz sentido, ele buga").
 */
function renderPhoneCheck() {
  const box = $('#customer-phone-check');
  if (!box) return;
  const issue = phoneWhatsappIssue($('#customer-phone')?.value || '');
  const issueText = $('#customer-phone-issue');
  issueText.textContent = issue ? `⚠️ ${issue}` : '';
  issueText.hidden = !issue;
  box.hidden = !issue;
}

/* ---------- Lançar pedido (conta do painel logada neste aparelho) ---------- */
// O painel guarda a sessão no localStorage desta mesma origem. Com ela válida (GET /api/admin/session),
// a sacola ganha "Lançar pedido" ao lado de "Enviar": POST /api/admin/orders, que grava o pedido já
// aprovado (lançar é a decisão da loja), com origem "painel". O cliente nunca vê o botão.
const ADMIN_TOKEN_KEY = 'labolaria-admin-token';
const adminLaunch = { token: '', active: false, submitting: false };

function apiBaseUrl() {
  const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
  if (!apiUrl) throw new Error('O endereço do serviço de pedidos não está configurado.');
  return apiUrl;
}

function readAdminToken() {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

/** Confere a sessão do painel guardada neste aparelho; sem ela (ou vencida), nada muda. */
async function checkAdminSession() {
  const token = readAdminToken();
  if (!token) return false;
  try {
    const response = await fetch(`${apiBaseUrl()}/api/admin/session`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (response.status === 401 || response.status === 403) return false;
    if (!response.ok) return adminLaunch.active && adminLaunch.token === token;
    const session = await response.json();
    if (session.role !== 'admin' && !(session.role === 'cashier' && session.unitId === unidadeAtiva().id)) return false;
    if (token !== readAdminToken()) return false;
    adminLaunch.token = token;
    return true;
  } catch {
    // Oscilação momentânea de rede não esconde o botão se a sessão já estava confirmada.
    return adminLaunch.active && adminLaunch.token === token;
  }
}

function renderAdminLaunch() {
  const active = adminLaunch.active;
  const button = $('#bag-launch');
  if (button) button.hidden = !active;
  // Lado a lado com "Lançar pedido" no celular, o rótulo curto cabe numa linha.
  const sendLabel = $('#bag-send-label');
  if (!orderSubmitting && sendLabel) sendLabel.textContent = active ? 'Enviar' : 'Enviar pedido';
  $('#admin-launch-note')?.classList.toggle('hidden', !active);
  renderPhoneCheck();
  updateAdminFeeField();
  const feeInput = $('#admin-delivery-fee');
  if (feeInput) {
    const fixed = unidadeAtiva()?.deliveryFeeCents;
    feeInput.placeholder = Number.isSafeInteger(fixed) ? `${formatCurrency(fixed / 100)} (fixo)` : 'Ex.: 8,00';
  }
}

/**
 * "🔐 Frete deste pedido" só ao lançar pelo painel e sem frete grátis: com a promoção no ar, o Worker
 * grava 0 de qualquer jeito, então não há o que digitar (a nota da entrega já diz "Frete grátis").
 */
function updateAdminFeeField() {
  const free = Boolean(freeShippingFor(bagSubtotalCents()));
  $('#admin-fee-field')?.classList.toggle('hidden', !adminLaunch.active || free);
}

/** "8", "7,50" ou "R$ 7,50" → centavos; vazio = undefined; inválido = null. */
function parseAdminFee(text) {
  const raw = String(text ?? '').trim().replace(/^R\$\s*/i, '').replace(',', '.');
  if (!raw) return undefined;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(raw)) return null;
  return Math.round(Number(raw) * 100);
}

/** Frete do lançamento: grátis com a promoção no ar; senão, o digitado ou, vazio, o frete fixo da loja. */
function adminLaunchFeeCents() {
  // Frete grátis no ar: vale sempre (o campo nem aparece), como no Worker.
  if (freeShippingFor(bagSubtotalCents())) return 0;
  const typed = parseAdminFee($('#admin-delivery-fee')?.value);
  if (typed === null) throw new Error('Frete inválido: use só números, como 8 ou 7,50 (0 = grátis).');
  if (typed !== undefined) return typed;
  const fixed = unidadeAtiva()?.deliveryFeeCents;
  if (Number.isSafeInteger(fixed) && fixed >= 0) return fixed;
  throw new Error('Esta loja não tem frete fixo: informe o frete deste pedido (0 = grátis).');
}

/** Mensagem para o cliente: pedido registrado e aprovado, total e link de acompanhamento. */
function launchCustomerMessage(order) {
  const total = order.subtotalCents - (order.discountCents || 0) + (order.deliveryFeeCents || 0);
  const tracking = orderTrackingUrl(order);
  return [
    `Olá, ${order.customerName}! 🧁`,
    '',
    `✅ Seu pedido *${order.number}* na La Bolaria ${order.unitName} foi registrado e aprovado.`,
    ...order.items.map((item) => `• ${item.quantity}x ${item.name}`),
    `💵 *Total:* ${formatCurrency(total / 100)}${order.fulfillment === 'delivery' && order.deliveryFeeCents === 0 ? ' (frete grátis)' : ''}`,
    ...(order.scheduledLabel ? [`📅 *Agendado para:* ${order.scheduledLabel}`] : []),
    ...(tracking ? ['', `📦 Acompanhe aqui: ${tracking}`] : []),
    '',
    `La Bolaria ${order.unitName} 💚`,
  ].join('\n');
}

function showLaunchResult(order) {
  const box = $('#launch-result');
  if (!box) return;
  $('#launch-result-text').textContent = `✅ Pedido ${order.number} de ${order.customerName} lançado e aprovado.`;
  const whatsapp = $('#launch-result-whatsapp');
  whatsapp.href = `https://api.whatsapp.com/send?phone=${encodeURIComponent(order.customerPhone)}&text=${encodeURIComponent(launchCustomerMessage(order))}`;
  whatsapp.classList.toggle('hidden', !order.customerPhone);
  const track = $('#launch-result-track');
  const tracking = orderTrackingUrl(order);
  if (track) {
    track.href = tracking || '#';
    track.classList.toggle('hidden', !tracking);
  }
  box.classList.remove('hidden');
  box.scrollIntoView?.({ block: 'nearest' });
}

async function launchOrder() {
  if (adminLaunch.submitting || !bagCount() || !adminLaunch.active) return;
  const { fulfillment, customerName, body } = collectOrderForm();
  if (fulfillment === 'delivery') body.deliveryFeeCents = adminLaunchFeeCents();
  const phoneIssue = phoneWhatsappIssue($('#customer-phone').value);
  const phoneWarning = phoneIssue ? `\n\n⚠️ ${phoneIssue}` : '';
  if (!window.confirm(`Lançar o pedido de ${customerName} já aprovado? Ele vai direto para "Em andamento" no painel.${phoneWarning}`)) return;
  const button = $('#bag-launch');
  const label = $('#bag-launch-label');
  adminLaunch.submitting = true;
  button.disabled = true;
  label.textContent = 'Lançando…';
  try {
    const response = await fetch(`${apiBaseUrl()}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminLaunch.token}` },
      body: JSON.stringify(body),
    });
    let order;
    try {
      order = await response.json();
    } catch {
      throw new Error(`Resposta inválida ao lançar o pedido (${response.status}).`);
    }
    if (response.status === 401) {
      adminLaunch.active = false;
      renderAdminLaunch();
      throw new Error('A sessão do painel expirou. Entre de novo no painel para lançar pedidos.');
    }
    if (response.status === 409 && body.agendamento) {
      state.agendamento = null;
      agendaState.key = null;
      updateWhenOptions();
    }
    applyStockShortage(order);
    if (!response.ok && order.coupon === 'invalid') {
      removeCoupon();
      throw new Error(`${order.error} O cupom foi removido; confira o total e lance de novo.`);
    }
    if (!response.ok) throw new Error(order.error || 'Não foi possível lançar o pedido.');
    resetBagAfterOrder();
    // Os dados são do cliente, não de quem usa o aparelho: nada fica guardado e os campos limpam.
    for (const id of ['#customer-name', '#customer-phone', '#delivery-address', '#bag-notes', '#admin-delivery-fee']) {
      const field = $(id);
      if (field) field.value = '';
    }
    showLaunchResult(order);
    showToast(`Pedido ${order.number} lançado e aprovado.`);
  } finally {
    adminLaunch.submitting = false;
    button.disabled = false;
    label.textContent = 'Lançar pedido';
  }
}

let adminLaunchChecking = false;
async function refreshAdminLaunch() {
  if (adminLaunchChecking) return;
  adminLaunchChecking = true;
  try {
    const token = readAdminToken();
    const active = await checkAdminSession();
    if (token !== readAdminToken()) return;
    adminLaunch.active = active;
    renderAdminLaunch();
  } finally {
    adminLaunchChecking = false;
  }
}

function setupAdminLaunch() {
  $('#bag-launch')?.addEventListener('click', () => {
    launchOrder().catch((error) => showToast(error.message));
  });
  $('#launch-result-close')?.addEventListener('click', () => $('#launch-result').classList.add('hidden'));
  window.addEventListener('storage', (event) => { if (event.key === ADMIN_TOKEN_KEY) refreshAdminLaunch(); });
  window.addEventListener('pageshow', () => {
    renderAdminLaunch();
    if (readAdminToken() && !adminLaunch.active) refreshAdminLaunch();
  });
  refreshAdminLaunch();
}

document.addEventListener('DOMContentLoaded', async () => {
  if (!$('#grid')) return;
  // Validada depois que as categorias chegam da API.
  state.categoria = new URLSearchParams(window.location.search).get('categoria') || 'todos';

  $('#year').textContent = new Date().getFullYear();
  await loadRemoteMenu();
  renderUnitDetails();
  setupDeliveryOption();
  setupWhenOption();
  refreshClosedState();
  $('#unit-closed-action')?.addEventListener('click', startScheduledOrder);
  lastPromoKey = livePromoKey();
  renderPromoStrip();
  const everyMinute = () => {
    refreshClosedState();
    refreshPromotions();
    refreshStock();
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) everyMinute(); });
  setInterval(() => { if (!document.hidden) everyMinute(); }, 60 * 1000);
  if (!categorias.some((category) => category.id === state.categoria)) {
    state.categoria = 'todos';
    const url = new URL(window.location.href);
    url.searchParams.delete('categoria');
    history.replaceState(null, '', url);
  }
  renderChips();
  renderGrid();
  renderBag();
  showBagNotices(pendingBagNotices.splice(0));
  bindEvents();
  setupAdminLaunch();
  captureCouponLink();
  renderTrackingBanner();
  $('#order-tracking-dismiss')?.addEventListener('click', dismissTrackingBanner);

  if (state.categoria !== 'todos') {
    centerChip(state.categoria, false);
  }
});
