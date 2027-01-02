// Painel · exportação do cardápio em PDF para impressão (I38, somente Super Admin).
// Layout editorial oficial da La Bolaria em 1 ÚNICA página A4 Retrato (210 × 297 mm) sem bordas:
// - Fundo listrado creme suave de ponta a ponta;
// - Cabeçalho da marca à esquerda + 3 fotos circulares lado a lado à direita (sem box-shadow, evitando quadrado escuro no PDF);
// - 2 colunas balanceadas com auto-ajuste de densidade para caber todo o cardápio sem quebrar página;
// - Ícones SVG oficiais de alérgenos alinhados na margem esquerda + legenda oficial + QR Code + rodapé verde-sálvia.
// Montado 100% no navegador (@media print), sem consumir CPU do Worker nem bibliotecas externas.

const MENU_PRINT_DIETARY = [
  {
    code: 'oleaginosas',
    label: 'COM Oleaginosas',
    color: '#79553D',
    svg: '<svg viewBox="0 0 32 32" class="diet-svg" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#79553D" stroke-width="2.4"/><path d="M12.3 10.6c-1.8 1.2-2.2 4.1-.4 6.7 1.8 2.6 4.7 4.4 7.1 3.7 2-.6 2.5-2.7 1.1-4.3-.9-1-1.9-1.2-2.3-2.2-.5-1.1-.1-2.5-1.4-3.6-1.2-1-2.8-1.1-4.1-.3Z" fill="#79553D"/><path d="M18.6 10.4c1.3-.3 2.8.6 3.2 2.1.4 1.3-.3 2.6-1.4 3.2-.5-.9-1.4-1.3-2-2.3-.5-.9-.6-2.2.2-3Z" fill="#79553D" opacity=".88"/><path d="M10.2 13.7c-.8 1.1-.7 2.9.3 4.3.7 1 1.7 1.7 2.6 2.1-1.4-1.5-2.3-3.6-2.2-5.6 0-.3-.3-.6-.7-.8Z" fill="#79553D" opacity=".82"/></svg>',
  },
  {
    code: 'sem_leite',
    label: 'Sem Leite',
    color: '#1EB1D5',
    svg: '<svg viewBox="0 0 32 32" class="diet-svg" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#1EB1D5" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#1EB1D5" stroke-width="2.4" stroke-linecap="round"/><rect x="13.5" y="7.8" width="5" height="2" rx=".6" fill="#1EB1D5"/><path d="M13.9 10.4h4.2l1.2 3.3v9.7c0 .8-.6 1.4-1.4 1.4h-3.8c-.8 0-1.4-.6-1.4-1.4v-9.7l1.2-3.3Z" fill="#1EB1D5"/><path d="M12.7 15.2c1.2-.8 2.4-.8 3.3-.2.9.6 2.1.6 3.3-.2v1.3c-1.2.8-2.4.8-3.3.2-.9-.6-2.1-.6-3.3.2v-1.3Z" fill="#FCF8EC"/></svg>',
  },
  {
    code: 'sem_acucar',
    label: 'Sem Açúcar',
    color: '#E07A22',
    svg: '<svg viewBox="0 0 32 32" class="diet-svg" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#E07A22" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#E07A22" stroke-width="2.4" stroke-linecap="round"/><polygon points="16,9.2 22.2,12.6 16,16 9.8,12.6" fill="#E07A22"/><polygon points="9.8,13.8 15.3,16.8 15.3,23.2 9.8,20.2" fill="#E07A22"/><polygon points="22.2,13.8 16.7,16.8 16.7,23.2 22.2,20.2" fill="#E07A22"/></svg>',
  },
  {
    code: 'sem_gluten',
    label: 'Sem Farinha de trigo',
    color: '#4A8738',
    svg: '<svg viewBox="0 0 32 32" class="diet-svg" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="#4A8738" stroke-width="2.4"/><line x1="6.8" y1="25.2" x2="25.2" y2="6.8" stroke="#4A8738" stroke-width="2.4" stroke-linecap="round"/><path d="M16 7.4c1 1.4 1 3.1 0 4.4-1-1.3-1-3 0-4.4Z" fill="#4A8738"/><path d="M15.4 12.2c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 4c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 4c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Zm-1.2 3.9c-1.8-.3-3.2-1.4-3.6-2.9 1.7-.2 3.1.9 3.6 2.9Zm1.2 0c.5-2 1.9-3.1 3.6-2.9-.4 1.5-1.8 2.6-3.6 2.9Z" fill="#4A8738"/></svg>',
  },
];
const MENU_PRINT_DIETARY_MAP = Object.fromEntries(MENU_PRINT_DIETARY.map((item) => [item.code, item]));
const MENU_PRINT_MAX_PHOTOS = 3;

let menuPrintSelectedPhotos = [];

function menuPrintTodayKey() {
  return typeof brasiliaDateKey === 'function' ? brasiliaDateKey() : new Date().toISOString().slice(0, 10);
}

function menuPrintSafeUrl(url, origin = '') {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/')) return origin ? `${origin}${raw}` : raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    return '';
  }
  return '';
}

function menuPrintSafeHexColor(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '').trim()) ? String(value).trim() : '#4A583E';
}

function menuPrintProductImage(product, origin = '') {
  return menuPrintSafeUrl(product?.imagem || product?.imagemUrl || '', origin);
}

function menuPrintStockOf(product, sizeName, unitId) {
  if (!unitId) return null;
  const key = sizeName ? `${product.id}|${sizeName}` : product.id;
  const byUnit = product.estoquePorLoja || {};
  const map = byUnit[unitId] || byUnit;
  if (map && Object.hasOwn(map, key)) return Number(map[key]);
  if (product.estoque && Object.hasOwn(product.estoque, unitId)) return Number(product.estoque[unitId]);
  return null;
}

/** Filtra produtos ativos, não vencidos, da loja escolhida e (opcionalmente) em estoque para o cardápio impresso. */
function filterProductsForMenuPrint(products = [], { unitId = '', includeSoldOut = true, today = menuPrintTodayKey() } = {}) {
  const list = [];
  for (const product of Array.isArray(products) ? products : []) {
    if (!product || !product.id) continue;
    if (product.disponivel === false) continue;
    if (product.validoAte && String(product.validoAte) < today) continue;
    if (unitId && product.allUnits === false && !(Array.isArray(product.unitIds) && product.unitIds.includes(unitId))) {
      continue;
    }
    if (unitId && Array.isArray(product.lojas) && !product.lojas.includes(unitId)) {
      continue;
    }
    const sizes = Array.isArray(product.tamanhos) ? product.tamanhos : [];
    if (sizes.length) {
      const visibleSizes = sizes.filter((size) => {
        if (size.disponivel === false) return false;
        if (!includeSoldOut && unitId && size.controlarEstoque !== false && size.controlaEstoque !== false && !size.sobEncomenda) {
          const qty = menuPrintStockOf(product, size.nome, unitId);
          if (qty !== null && qty <= 0) return false;
        }
        return true;
      });
      if (!visibleSizes.length) continue;
      list.push({ ...product, tamanhos: visibleSizes });
    } else {
      if (product.disponivel === false) continue;
      if (!includeSoldOut && unitId && product.controlarEstoque !== false && product.controlaEstoque !== false && !product.sobEncomenda) {
        const qty = menuPrintStockOf(product, '', unitId);
        if (qty !== null && qty <= 0) continue;
      }
      list.push(product);
    }
  }
  return list;
}

/** Agrupa os produtos na ordem oficial das categorias cadastradas, ocultando categorias vazias. */
function groupMenuPrintCategories(categories = [], products = []) {
  const groups = [];
  const used = new Set();
  for (const category of Array.isArray(categories) ? categories : []) {
    const items = products.filter((product) => product.categoria === category.id);
    if (!items.length) continue;
    items.forEach((item) => used.add(item.id));
    groups.push({ category, items });
  }
  const rest = products.filter((product) => !used.has(product.id));
  if (rest.length) groups.push({ category: { id: 'outros', nome: 'Outros sabores', descricao: '' }, items: rest });
  return groups;
}

/** Melhor preço promocional ativo (em centavos) para um produto na loja escolhida. */
function menuPrintPromoPriceCents(priceCents, productId, promotions = [], unitId = '', nowMs = Date.now()) {
  let best = priceCents;
  let promoName = '';
  for (const promo of Array.isArray(promotions) ? promotions : []) {
    if (!promo || promo.active === false || promo.discountType === 'free_shipping') continue;
    if (promo.expiresAt && Date.parse(promo.expiresAt) <= nowMs) continue;
    if (promo.unitId && unitId && promo.unitId !== unitId) continue;
    if (promo.unitId && !unitId) continue;
    if (Array.isArray(promo.productIds) && promo.productIds.length && !promo.productIds.includes(productId)) continue;
    const discounted = promo.discountType === 'fixed'
      ? Math.max(0, priceCents - Math.round(Number(promo.discountValue) || 0))
      : Math.max(0, Math.round(priceCents * (100 - Math.min(100, Math.max(0, Number(promo.discountValue) || 0))) / 100));
    if (discounted < best) {
      best = discounted;
      promoName = promo.name || '';
    }
  }
  return { priceCents: best, listPriceCents: priceCents, promoName: best < priceCents ? promoName : '' };
}

function menuPrintQrSvg(url) {
  if (!url || typeof window.qrcode !== 'function') return '';
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ scalable: true, margin: 2, title: 'QR Code do cardápio online' });
  } catch {
    return '';
  }
}

function menuPrintPhoneLabel(phone) {
  const digits = String(phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return String(phone || '').trim();
}

/** Colunas de tamanhos de uma categoria (ex.: ['Baby', 'Médio', 'Grande'] ou [] quando todos são preço único). */
function menuPrintCategoryColumns(items = []) {
  const cols = [];
  const seen = new Set();
  for (const item of items) {
    for (const size of Array.isArray(item.tamanhos) ? item.tamanhos : []) {
      const label = String(size?.nome || '').trim();
      const key = label.toLowerCase();
      if (label && !seen.has(key)) {
        seen.add(key);
        cols.push(label);
      }
    }
  }
  return cols;
}

function menuPrintMaxIcons(items = []) {
  let max = 0;
  for (const item of items) {
    const count = (Array.isArray(item?.selos) ? item.selos : [])
      .filter((code) => Object.hasOwn(MENU_PRINT_DIETARY_MAP, code)).length;
    if (count > max) max = count;
  }
  return max;
}

/** Coleta até 3 fotos únicas cadastradas no banco (1 por categoria primeiro) para o cabeçalho. */
function menuPrintShowcasePhotos(groups = [], origin = '', max = MENU_PRINT_MAX_PHOTOS) {
  const picked = [];
  const seen = new Set();
  const tryAdd = (product) => {
    const url = menuPrintProductImage(product, origin);
    if (!url || seen.has(url)) return false;
    seen.add(url);
    picked.push({ url, name: product.nome || 'La Bolaria' });
    return true;
  };
  for (const { items } of groups) {
    for (const item of items) {
      if (tryAdd(item)) break;
    }
    if (picked.length >= max) return picked;
  }
  for (const { items } of groups) {
    for (const item of items) {
      if (picked.length >= max) return picked;
      tryAdd(item);
    }
  }
  return picked;
}

function menuPrintResolvePhotos(groups, options = {}, origin = '') {
  if (options.includePhotos === false) return [];
  const selected = Array.isArray(options.selectedPhotos) ? options.selectedPhotos : [];
  if (selected.length) {
    const custom = [];
    const seen = new Set();
    for (const item of selected) {
      const rawUrl = typeof item === 'string' ? item : item?.url;
      const url = menuPrintSafeUrl(rawUrl, origin);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      custom.push({ url, name: (typeof item === 'object' && item?.name) || 'La Bolaria' });
      if (custom.length >= MENU_PRINT_MAX_PHOTOS) break;
    }
    if (custom.length) return custom;
  }
  return menuPrintShowcasePhotos(groups, origin, MENU_PRINT_MAX_PHOTOS);
}

/** Peso aproximado em "linhas" de uma categoria para balancear as 2 colunas na única folha A4. */
function menuPrintGroupWeight(group) {
  let weight = 2.3;
  for (const item of group?.items || []) {
    const len = String(item?.nome || '').length;
    weight += len > 42 ? 1.8 : 1;
  }
  return weight;
}

/**
 * Distribui todas as categorias em 2 colunas na mesma página A4:
 * - Categorias largas (3+ colunas de tamanho ou 2+ ícones) vão preferencialmente para a coluna esquerda;
 * - Categorias compactas (≤2 colunas e ≤1 ícone) equilibram a coluna direita (ou esquerda se faltar).
 */
function balanceMenuPrintTwoColumns(groups = []) {
  if (!groups.length) return { left: [], right: [], maxWeight: 0 };
  const left = [];
  const right = [];
  let leftWeight = 0;
  let rightWeight = 0;

  const wide = [];
  const compact = [];
  for (const group of groups) {
    const cols = menuPrintCategoryColumns(group.items).length;
    const icons = menuPrintMaxIcons(group.items);
    if (cols >= 3 || icons >= 2) wide.push(group);
    else compact.push(group);
  }

  for (const group of wide) {
    left.push(group);
    leftWeight += menuPrintGroupWeight(group);
  }
  for (const group of compact) {
    const w = menuPrintGroupWeight(group);
    if (rightWeight <= leftWeight) {
      right.push(group);
      rightWeight += w;
    } else {
      left.push(group);
      leftWeight += w;
    }
  }
  // Se tudo era largo (ex.: só categorias de 3 tamanhos), balanceia movendo do fim da esquerda para a direita.
  while (right.length === 0 && left.length > 1 && leftWeight > 36) {
    const moved = left.pop();
    const w = menuPrintGroupWeight(moved);
    leftWeight -= w;
    right.unshift(moved);
    rightWeight += w;
  }

  return { left, right, maxWeight: Math.max(leftWeight, rightWeight) };
}

/** Calcula densidade tipográfica inicial (depois `fitMenuPrintToPage` maximiza até o limite exato dos 297 mm). */
function menuPrintDensityVars(maxWeight) {
  if (maxWeight <= 36) {
    return { font: '11px', price: '11.2px', line: '1.34', rowGap: '2px', catGap: '8px', pillPad: '4px 10px', pillTitle: '12px', colW: '50px', iconSz: '13px' };
  }
  if (maxWeight <= 52) {
    return { font: '9.8px', price: '10px', line: '1.26', rowGap: '1.4px', catGap: '6.5px', pillPad: '3.2px 9px', pillTitle: '11px', colW: '45px', iconSz: '12px' };
  }
  if (maxWeight <= 68) {
    return { font: '9.2px', price: '9.4px', line: '1.2', rowGap: '0.8px', catGap: '4.5px', pillPad: '2.6px 8.5px', pillTitle: '10.2px', colW: '42px', iconSz: '11px' };
  }
  return { font: '8.4px', price: '8.6px', line: '1.15', rowGap: '0.4px', catGap: '3.8px', pillPad: '2.2px 8px', pillTitle: '9.6px', colW: '40px', iconSz: '10.5px' };
}

function menuPrintDietaryIconsHtml(selos = []) {
  const valid = (Array.isArray(selos) ? selos : []).filter((code) => Object.hasOwn(MENU_PRINT_DIETARY_MAP, code));
  if (!valid.length) return '';
  return `<span class="diet-icons">${valid.map((code) => {
    const item = MENU_PRINT_DIETARY_MAP[code];
    return `<span class="diet-dot" title="${escapeAdminHtml(item.label)}">${item.svg}</span>`;
  }).join('')}</span>`;
}

/** Gera o HTML de 1 ÚNICA página A4 Retrato sem bordas no estilo editorial listrado da La Bolaria. */
function buildMenuPrintHtml({
  categories = [],
  products = [],
  unit = null,
  promotions = [],
  options = {},
  origin = '',
  qrSvg = '',
} = {}) {
  const includePromotions = options.includePromotions !== false;
  const includeQr = options.includeQr !== false;
  const customSubtitle = String(options.subtitle || '').trim();
  const customFooter = String(options.footerText || '').trim();
  const unitId = unit?.id || '';
  const filtered = filterProductsForMenuPrint(products, {
    unitId,
    includeSoldOut: options.includeSoldOut !== false,
    today: options.today || menuPrintTodayKey(),
  });
  const groups = groupMenuPrintCategories(categories, filtered);
  const logoSrc = origin ? `${origin}/src/logo.webp` : '/src/logo.webp';
  const storeTitle = unit?.nome ? `${unit.nome} · Curitiba` : 'Curitiba';
  const onlineUrl = unit?.slug
    ? `${origin || ''}/${unit.slug}`
    : unit?.id
    ? `${origin || ''}/pages/cardapio?unidade=${encodeURIComponent(unit.id)}`
    : origin || '';
  const renderedQr = includeQr ? (qrSvg || menuPrintQrSvg(onlineUrl)) : '';
  const phoneLabel = menuPrintPhoneLabel(unit?.whatsapp);
  const footerLine = customFooter || 'www.labolaria.com.br';

  const photos = menuPrintResolvePhotos(groups, options, origin);
  const { left, right, maxWeight } = balanceMenuPrintTwoColumns(groups);
  const density = menuPrintDensityVars(maxWeight);

  const formatMoneyShort = (cents) => formatAdminCurrency(cents).replace(/^R\$\s*/, '');

  const renderPriceCell = (priceReais, productId) => {
    if (priceReais == null) return '<span class="price-dash">-</span>';
    const cents = Math.round(Number(priceReais || 0) * 100);
    if (!includePromotions) {
      return `<span class="price-cur">R$</span><span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    const promo = menuPrintPromoPriceCents(cents, productId, promotions, unitId);
    if (!promo.promoName) {
      return `<span class="price-cur">R$</span><span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    return `<span class="price-old">${escapeAdminHtml(formatMoneyShort(promo.listPriceCents))}</span><span class="price-val price-promo">${escapeAdminHtml(formatMoneyShort(promo.priceCents))}</span>`;
  };

  const renderCategoryBlock = ({ category, items }) => {
    const columns = menuPrintCategoryColumns(items);
    const tabular = columns.length > 0 && columns.length <= 4;
    const colCount = tabular ? columns.length : 1;
    const headerCols = tabular
      ? columns.map((col) => `<span class="cat-col">${escapeAdminHtml(col)}</span>`).join('')
      : '<span class="cat-col"></span>';

    const rowsHtml = items.map((product) => {
      const sizes = Array.isArray(product.tamanhos) ? product.tamanhos : [];
      const dietaryHtml = menuPrintDietaryIconsHtml(product.selos);

      if (tabular) {
        const cells = columns.map((col, idx) => {
          if (sizes.length) {
            const match = sizes.find((s) => String(s.nome || '').trim().toLowerCase() === col.toLowerCase());
            return `<span class="price-cell">${match ? renderPriceCell(match.preco, product.id) : '<span class="price-dash">-</span>'}</span>`;
          }
          return `<span class="price-cell">${idx === columns.length - 1 ? renderPriceCell(product.preco, product.id) : '<span class="price-dash">-</span>'}</span>`;
        }).join('');
        return `
          <li class="menu-row">
            ${dietaryHtml}
            <span class="row-name">${escapeAdminHtml(product.nome)}</span>
            <span class="row-dots" aria-hidden="true"></span>
            <span class="row-prices" style="--cols:${colCount}">${cells}</span>
          </li>`;
      }

      if (sizes.length > 4) {
        const inlineSizes = sizes.map((s) => `${escapeAdminHtml(s.nome)} ${renderPriceCell(s.preco, product.id)}`).join(' · ');
        return `
          <li class="menu-row menu-row--wrap">
            ${dietaryHtml}
            <span class="row-name">${escapeAdminHtml(product.nome)}</span>
            <span class="row-inline-sizes">${inlineSizes}</span>
          </li>`;
      }

      return `
        <li class="menu-row">
          ${dietaryHtml}
          <span class="row-name">${escapeAdminHtml(product.nome)}</span>
          <span class="row-dots" aria-hidden="true"></span>
          <span class="row-prices" style="--cols:1"><span class="price-cell">${renderPriceCell(product.preco, product.id)}</span></span>
        </li>`;
    }).join('');

    const maxIcons = menuPrintMaxIcons(items);
    const pillColor = menuPrintSafeHexColor(category.cor);
    return `
      <section class="cat-block" style="--icons:${maxIcons}">
        <header class="cat-pill" style="background:${pillColor}">
          <h2 class="cat-title">${escapeAdminHtml(category.nome)}</h2>
          <div class="cat-cols" style="--cols:${colCount}">${headerCols}</div>
        </header>
        <ul class="menu-list">${rowsHtml}</ul>
      </section>`;
  };

  const singlePageHtml = `
    <section class="sheet" style="--row-font:${density.font};--price-font:${density.price};--row-line:${density.line};--row-gap:${density.rowGap};--cat-gap:${density.catGap};--pill-pad:${density.pillPad};--pill-title:${density.pillTitle};--col-w:${density.colW};--icon-sz:${density.iconSz}">
      <header class="top-header">
        <div class="brand">
          <img class="brand-logo" src="${escapeAdminHtml(logoSrc)}" alt="Logo La Bolaria" />
          <div class="brand-text">
            <h1 class="brand-name">LA BOLARIA</h1>
            <div class="brand-rule" aria-hidden="true"></div>
            <p class="brand-headline">BOLOS CASEIROS <span class="brand-script">${escapeAdminHtml(customSubtitle || 'com amor')}</span></p>
            <p class="brand-store">${escapeAdminHtml(storeTitle)}${phoneLabel ? ` · WhatsApp ${escapeAdminHtml(phoneLabel)}` : ''}</p>
          </div>
        </div>
        ${photos.length ? `<div class="top-photos" aria-label="Fotos dos produtos">
          ${photos.map((photo) => `<figure class="photo-circle"><img src="${escapeAdminHtml(photo.url)}" alt="${escapeAdminHtml(photo.name)}" /></figure>`).join('')}
        </div>` : ''}
      </header>

      <div class="columns-grid">
        <div class="menu-col menu-col--left">
          ${left.length ? left.map(renderCategoryBlock).join('') : '<p class="empty">Nenhum produto ativo encontrado para esta seleção.</p>'}
        </div>
        <div class="menu-col menu-col--right">
          ${right.map(renderCategoryBlock).join('')}
        </div>
      </div>

      <div class="allergen-strip">
        <div class="allergen-card">
          <div class="allergen-row">
            ${MENU_PRINT_DIETARY.map((item) => `
              <span class="allergen-item">
                <span class="diet-dot diet-dot--legend">${item.svg}</span>
                <span>${escapeAdminHtml(item.label)}</span>
              </span>`).join('')}
          </div>
          <p class="allergen-note">Os ícones informam a presença ou ausência dos ingredientes destacados. Todos os produtos são preparados em ambiente que manipula oleaginosas e outros alergênicos, podendo ocorrer contaminação cruzada.</p>
        </div>
        ${renderedQr ? `<div class="strip-qr">
          <div class="qr-svg">${renderedQr}</div>
          <span>Peça online</span>
        </div>` : ''}
      </div>

      <footer class="bottom-wave">
        <svg class="bottom-wave__curve" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0,26 Q300,0 600,18 T1200,12 L1200,40 L0,40 Z" fill="#8FA882"/></svg>
        <div class="bottom-wave__bar"><span>${escapeAdminHtml(footerLine)}</span><span class="bottom-wave__date">Atualizado em ${escapeAdminHtml(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date()))}</span></div>
      </footer>
    </section>`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cardápio · La Bolaria${unit?.nome ? ` (${escapeAdminHtml(unit.nome)})` : ''}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600;700&family=Oswald:wght@500;600;700&family=Playfair+Display:wght@500;600;700&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      color: #1F2A1A;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: #E9E2CE;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky; top: 0; z-index: 40;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 12px 20px; background: #2F3C1E; color: #FAF6EE; border-bottom: 3px solid #E3B45A;
    }
    .toolbar p { margin: 0; font-size: 13px; color: #FAF6EE; }
    .toolbar button {
      cursor: pointer; border: 0; border-radius: 999px; background: #E3B45A; color: #2F3C1E;
      padding: 10px 20px; font-weight: 700; font-size: 14px;
    }
    .toolbar button:hover { background: #EBC377; }

    /* Folha única A4 Retrato sem bordas */
    .sheet {
      position: relative;
      width: 210mm;
      height: 297mm;
      max-height: 297mm;
      margin: 14px auto 24px;
      background: repeating-linear-gradient(90deg, #FCF8EC 0px, #FCF8EC 11px, #F5EEDB 11px, #F5EEDB 22px);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }

    /* Topo compacto com margem segura (5 mm) para Epson EcoTank L3250: marca maior + 3 fotos com zoom out */
    .top-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5.5mm 6mm 3mm 15mm;
      flex-shrink: 0;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-logo {
      width: 62px;
      height: 62px;
      object-fit: contain;
      border-radius: 50%;
      background: #FFFFFF;
      border: 2px solid #2F3C1E;
      padding: 3px;
      filter: contrast(1.18) saturate(1.12);
      flex-shrink: 0;
    }
    .brand-text { min-width: 0; }
    .brand-name {
      margin: 0;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 26px;
      font-weight: 700;
      letter-spacing: 0.12em;
      color: #1E2B16;
      text-transform: uppercase;
      line-height: 1;
    }
    .brand-rule {
      width: 195px;
      height: 2px;
      margin: 3px 0;
      background: linear-gradient(90deg, #7A5820 0%, #7A5820 78%, transparent 100%);
    }
    .brand-headline {
      margin: 2px 0 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 23px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #7A5820;
      text-transform: uppercase;
      line-height: 1;
      white-space: nowrap;
    }
    .brand-script {
      font-family: 'Dancing Script', 'Playfair Display', cursive;
      font-size: 25px;
      font-weight: 700;
      color: #1E2B16;
      text-transform: none;
      letter-spacing: 0;
      margin-left: 3px;
    }
    .brand-store {
      margin: 3px 0 0;
      font-size: 9.2px;
      font-weight: 700;
      color: #2F3C1E;
      letter-spacing: 0.04em;
    }

    /* 3 fotos circulares limpas e nítidas (sem box-shadow para evitar quadrado escuro no PDF) */
    .top-photos {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }
    .photo-circle {
      margin: 0;
      width: 78px;
      height: 78px;
      border-radius: 50%;
      border: 2.5px solid #FCF8EC;
      outline: 1.5px solid #8FA882;
      background: transparent;
      flex-shrink: 0;
      overflow: hidden;
    }
    .photo-circle img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      border-radius: 50%;
      clip-path: circle(50%);
    }

    /* Corpo em 2 colunas balanceadas com margem segura (direita 6 mm, esquerda 15 mm) */
    .columns-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr);
      gap: 11px;
      padding: 0 6mm 1.5mm 15mm;
      flex: 1;
      min-height: 0;
      align-items: start;
    }
    .menu-col {
      display: flex;
      flex-direction: column;
      gap: var(--cat-gap, 5.5px);
    }
    .menu-col--right .cat-block {
      padding-left: calc(var(--icons, 0) * 13px + 4px);
    }
    .cat-block { break-inside: avoid; page-break-inside: avoid; }
    .cat-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: var(--pill-pad, 3px 9px);
      border-radius: 999px;
      background: #4A583E;
      color: #FFFFFF;
    }
    .cat-title {
      margin: 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: var(--pill-title, 10.2px);
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .cat-cols {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), var(--col-w, 44px));
      gap: 3px;
      text-align: right;
    }
    .cat-col {
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 8.5px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: #F6EFE0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .menu-list {
      list-style: none;
      margin: 2.5px 0 0;
      padding: 0 3px 0 0;
      display: flex;
      flex-direction: column;
      gap: var(--row-gap, 1px);
    }
    .menu-row {
      position: relative;
      display: flex;
      align-items: baseline;
      gap: 3px;
      font-size: var(--row-font, 8.5px);
      line-height: var(--row-line, 1.22);
      color: #1F2A1A;
    }
    .menu-row--wrap { flex-wrap: wrap; }
    .diet-icons {
      position: absolute;
      right: calc(100% + 4px);
      top: 50%;
      transform: translateY(-50%);
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 1.5px;
      white-space: nowrap;
    }
    .diet-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: var(--icon-sz, 11px);
      height: var(--icon-sz, 11px);
      flex-shrink: 0;
    }
    .diet-dot--legend { width: 15px; height: 15px; }
    .diet-svg { width: 100%; height: 100%; display: block; }
    .row-name { font-weight: 600; color: #1F2A1A; }
    .row-dots {
      flex: 1;
      min-width: 8px;
      border-bottom: 1px dotted #9E9680;
      transform: translateY(-2px);
    }
    .row-prices {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), var(--col-w, 44px));
      gap: 3px;
      flex-shrink: 0;
      text-align: right;
    }
    .price-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .price-cur { font-size: 7px; font-weight: 700; color: #4A583E; margin-right: 1px; }
    .price-val { font-weight: 700; color: #1B2416; font-size: var(--price-font, 8.8px); }
    .price-dash { display: inline-block; width: 100%; text-align: center; color: #6E7666; font-weight: 700; }
    .price-old { text-decoration: line-through; color: #8A8372; font-size: 7px; margin-right: 2px; }
    .price-promo { color: #916E2A; }
    .row-inline-sizes { font-size: 8px; color: #36432D; margin-left: auto; font-weight: 600; }

    /* Faixa compacta de alérgenos + QR Code no pé da folha (zona segura para Epson L3250) */
    .allergen-strip {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 1.5mm 6mm 2mm 15mm;
      flex-shrink: 0;
    }
    .allergen-card {
      flex: 1;
      padding: 5px 10px;
      border-radius: 10px;
      border: 1.5px solid #4A583E;
      background: rgba(252, 248, 236, 0.86);
    }
    .allergen-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .allergen-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 8.6px;
      font-weight: 700;
      color: #241F1A;
    }
    .allergen-note {
      margin: 3px 0 0;
      font-size: 7.2px;
      line-height: 1.28;
      color: #353F2E;
      font-weight: 600;
    }
    .strip-qr {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1.5px;
      background: #FFFFFF;
      padding: 4px;
      border-radius: 8px;
      border: 1.2px solid #96B08A;
      flex-shrink: 0;
    }
    .strip-qr .qr-svg { width: 40px; height: 40px; }
    .strip-qr .qr-svg svg { width: 100%; height: 100%; display: block; }
    .strip-qr span { font-size: 7px; font-weight: 700; color: #2F3C1E; }

    /* Rodapé curvo verde-sálvia com onda SVG limpa (nunca invade o conteúdo acima) */
    .bottom-wave {
      position: relative;
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      margin-top: auto;
    }
    .bottom-wave__curve {
      width: 100%;
      height: 10px;
      display: block;
    }
    .bottom-wave__bar {
      position: relative;
      background: #8FA882;
      padding: 2px 10mm 5.5mm;
      text-align: center;
      color: #FFFFFF;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: 0.05em;
      line-height: 1.2;
    }
    .bottom-wave__date {
      position: absolute;
      right: 7mm;
      bottom: 5.5mm;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      font-size: 7.5px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: rgba(255, 255, 255, 0.9);
    }

    .empty { padding: 20px; text-align: center; border-radius: 12px; background: rgba(255,255,255,0.85); color: #46543C; font-size: 12px; }
    @media print {
      .no-print { display: none !important; }
      html, body { background: transparent; margin: 0; padding: 0; }
      .sheet { width: 210mm; height: 297mm; max-height: 297mm; overflow: hidden; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <p><strong>Prévia do cardápio (1 página A4 Retrato sem bordas)</strong> · Na janela de impressão, escolha <em>Salvar como PDF</em>, margens <em>Nenhuma</em> e ative <em>Gráficos de segundo plano</em>.</p>
    <button id="print-now" type="button">🖨️ Imprimir / Salvar em PDF</button>
  </div>
  ${singlePageHtml}
</body>
</html>`;
}

function menuPrintPhotoSlotLabel(index) {
  return `Foto ${index + 1}`;
}

function menuPrintAvailablePhotos(unitId = '') {
  const origin = window.location?.origin || '';
  const products = filterProductsForMenuPrint(adminState.products, { unitId, includeSoldOut: true });
  const list = [];
  const seen = new Set();
  for (const product of products) {
    const url = menuPrintProductImage(product, origin);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    list.push({ url, name: product.nome || 'Produto' });
  }
  return list;
}

function renderMenuPrintPhotoPicker() {
  const picker = admin$('#menu-print-photo-picker');
  const grid = admin$('#menu-print-photo-grid');
  const form = admin$('#menu-print-form');
  if (!picker || !grid || !form) return;
  const includePhotos = Boolean(form.elements.namedItem('includePhotos')?.checked);
  picker.hidden = !includePhotos;
  if (!includePhotos) return;

  const unitId = String(form.elements.namedItem('unitId')?.value || '');
  const available = menuPrintAvailablePhotos(unitId);
  const validUrls = new Set(available.map((item) => item.url));
  menuPrintSelectedPhotos = menuPrintSelectedPhotos.filter((item) => validUrls.has(item.url)).slice(0, MENU_PRINT_MAX_PHOTOS);

  if (!available.length) {
    grid.innerHTML = '<p class="col-span-full text-xs text-bolaria-forest/65">Nenhum produto com foto cadastrada nesta loja.</p>';
    return;
  }

  grid.innerHTML = available.map((photo) => {
    const orderIdx = menuPrintSelectedPhotos.findIndex((item) => item.url === photo.url);
    const selected = orderIdx >= 0;
    return `
      <button type="button" data-pick-print-photo="${escapeAdminHtml(photo.url)}" data-pick-print-name="${escapeAdminHtml(photo.name)}"
        aria-pressed="${selected}"
        class="relative flex flex-col items-center gap-1 rounded-2xl border p-1.5 text-center transition ${selected
          ? 'border-bolaria-olive bg-bolaria-sageLight ring-2 ring-bolaria-olive'
          : 'border-bolaria-sage/30 bg-white hover:bg-bolaria-sageLight/50'}">
        <img src="${escapeAdminHtml(photo.url)}" alt="${escapeAdminHtml(photo.name)}" class="h-14 w-14 rounded-full object-cover ring-1 ring-black/10" />
        <span class="line-clamp-1 w-full text-[11px] font-semibold text-bolaria-oliveDark">${escapeAdminHtml(photo.name)}</span>
        ${selected ? `<span class="absolute right-1 top-1 rounded-full bg-bolaria-olive px-1.5 py-0.5 text-[10px] font-bold text-white">${escapeAdminHtml(menuPrintPhotoSlotLabel(orderIdx))}</span>` : ''}
      </button>`;
  }).join('');
}

function populateMenuPrintUnits() {
  const select = admin$('#menu-print-form')?.elements?.namedItem('unitId');
  if (!select) return;
  const units = Array.isArray(adminState.units) ? adminState.units : [];
  const options = [];
  if (units.length !== 1) options.push('<option value="">Todas as lojas</option>');
  for (const unit of units) {
    options.push(`<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`);
  }
  select.innerHTML = options.join('');
}

function openMenuPrintDialog() {
  if (isCashier()) return;
  const dialog = admin$('#menu-print-dialog');
  if (!dialog) return;
  populateMenuPrintUnits();
  renderMenuPrintPhotoPicker();
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', 'open');
}

function generateMenuPrint(event) {
  event.preventDefault();
  if (isCashier()) {
    showFeedback('Somente o Super Admin pode exportar o cardápio em PDF.', true);
    return;
  }
  const form = event.currentTarget;
  const unitId = String(form.elements.namedItem('unitId')?.value || '');
  const unit = (adminState.units || []).find((item) => item.id === unitId) || null;
  const options = {
    includePhotos: Boolean(form.elements.namedItem('includePhotos')?.checked),
    includeSoldOut: Boolean(form.elements.namedItem('includeSoldOut')?.checked),
    includePromotions: Boolean(form.elements.namedItem('includePromotions')?.checked),
    includeQr: Boolean(form.elements.namedItem('includeQr')?.checked),
    subtitle: String(form.elements.namedItem('subtitle')?.value || '').trim(),
    footerText: String(form.elements.namedItem('footerText')?.value || '').trim(),
    selectedPhotos: [...menuPrintSelectedPhotos],
  };
  const html = buildMenuPrintHtml({
    categories: adminState.categories,
    products: adminState.products,
    unit,
    promotions: adminState.promotions,
    options,
    origin: window.location?.origin || '',
  });
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showFeedback('O navegador bloqueou a janela do cardápio. Libere pop-ups para este site e tente de novo.', true);
    return;
  }
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.document.getElementById('print-now')?.addEventListener('click', () => printWindow.print());
  fitMenuPrintToPage(printWindow);
  admin$('#menu-print-dialog')?.close?.();
}

/**
 * Maximiza a fonte do cardápio na prévia até o maior tamanho que cabe exatamente dentro da folha A4
 * (sem cortar nem vazar), respeitando a CSP (roda a partir do painel, sem <script> inline).
 */
function fitMenuPrintToPage(printWindow) {
  const run = () => {
    const sheet = printWindow.document?.querySelector?.('.sheet');
    const grid = printWindow.document?.querySelector?.('.columns-grid');
    if (!sheet || !grid) return;
    const fits = () => sheet.scrollHeight <= sheet.clientHeight + 1 && grid.scrollHeight <= grid.clientHeight + 1;
    let size = parseFloat(sheet.style.getPropertyValue('--row-font')) || 9.2;
    const apply = (val) => {
      sheet.style.setProperty('--row-font', `${val.toFixed(2)}px`);
      sheet.style.setProperty('--price-font', `${(val + 0.25).toFixed(2)}px`);
      sheet.style.setProperty('--pill-title', `${Math.min(13, val + 1.1).toFixed(2)}px`);
    };
    // Se já estourou, reduz suavemente até caber 100%.
    while (!fits() && size > 7.2) {
      size -= 0.2;
      apply(size);
    }
    // Se sobrou espaço vertical, aumenta até o máximo legível sem estourar.
    while (fits() && size < 11.4) {
      const next = size + 0.2;
      apply(next);
      if (!fits()) {
        apply(size);
        break;
      }
      size = next;
    }
  };
  if (printWindow.document?.fonts?.ready) {
    printWindow.document.fonts.ready.then(run).catch(run);
  }
  printWindow.setTimeout?.(run, 250);
}

function setupMenuPrint() {
  admin$('#open-menu-print')?.addEventListener('click', openMenuPrintDialog);
  admin$('#menu-print-cancel')?.addEventListener('click', () => admin$('#menu-print-dialog')?.close?.());
  admin$('#menu-print-form')?.addEventListener('submit', generateMenuPrint);
  admin$('#menu-print-form')?.elements?.namedItem('includePhotos')?.addEventListener('change', renderMenuPrintPhotoPicker);
  admin$('#menu-print-form')?.elements?.namedItem('unitId')?.addEventListener('change', renderMenuPrintPhotoPicker);
  admin$('#menu-print-photo-grid')?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-pick-print-photo]');
    if (!btn) return;
    const url = btn.dataset.pickPrintPhoto;
    const name = btn.dataset.pickPrintName || 'Produto';
    const existing = menuPrintSelectedPhotos.findIndex((item) => item.url === url);
    if (existing >= 0) menuPrintSelectedPhotos.splice(existing, 1);
    else if (menuPrintSelectedPhotos.length < MENU_PRINT_MAX_PHOTOS) menuPrintSelectedPhotos.push({ url, name });
    else showFeedback('Você pode escolher até 3 fotos para o cardápio.', true);
    renderMenuPrintPhotoPicker();
  });
}
