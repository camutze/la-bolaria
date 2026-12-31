// Painel · exportação do cardápio em PDF para impressão (I38, somente Super Admin).
// Layout editorial oficial da La Bolaria (Frente + Verso A4):
// - Fundo listrado creme suave de alto contraste para máxima legibilidade;
// - Selos de alérgenos/restrições ao lado de cada sabor + quadro oficial de legenda;
// - Fotos reais do banco escolhidas pelo Super Admin no modal (topo + medalhões redondos nos cantinhos);
// - Montado 100% no navegador (@media print), sem consumir CPU do Worker nem bibliotecas externas.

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

/** Coleta fotos únicas cadastradas no banco (1 por categoria primeiro, depois demais) para topo e medalhões. */
function menuPrintShowcasePhotos(groups = [], origin = '', max = 8) {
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
    }
    if (custom.length) return custom;
  }
  return menuPrintShowcasePhotos(groups, origin, 10);
}

/** Peso aproximado em "linhas" de uma categoria para distribuir páginas A4 sem vazar nem quebrar no meio. */
function menuPrintGroupWeight(group) {
  let weight = 2.6;
  for (const item of group?.items || []) {
    const len = String(item?.nome || '').length;
    weight += len > 36 ? 2 : 1;
  }
  return Math.ceil(weight);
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

/**
 * Divide as categorias entre Página 1 (Frente, estilo capa com 1 coluna + fotos circulares) e
 * Página 2+ (Verso, estilo 2 colunas + fotos circulares + canto verde-sálvia), respeitando
 * estritamente a altura útil de cada folha A4 (297 mm) e priorizando categorias largas (3+ tamanhos
 * ou 2+ ícones) na coluna esquerda para nunca sobrepor nem espremer nomes.
 */
function paginateMenuPrintGroups(groups = []) {
  if (!groups.length) return { front: [], backPages: [] };
  const FRONT_BUDGET = 34;
  const front = [];
  let frontWeight = 0;
  let index = 0;
  while (index < groups.length) {
    const w = menuPrintGroupWeight(groups[index]);
    if (front.length > 0 && frontWeight + w > FRONT_BUDGET) break;
    front.push(groups[index]);
    frontWeight += w;
    index++;
  }

  const remaining = groups.slice(index);
  const backPages = [];
  const pending = [...remaining];
  while (pending.length) {
    const LEFT_BUDGET = 46;
    const RIGHT_BUDGET = 22;
    const left = [];
    const right = [];
    let leftWeight = 0;
    let rightWeight = 0;

    // 1) Preenche a coluna esquerda (mais larga) mantendo a ordem das categorias.
    for (let i = 0; i < pending.length; ) {
      const group = pending[i];
      const w = menuPrintGroupWeight(group);
      if (left.length === 0 || leftWeight + w <= LEFT_BUDGET) {
        left.push(group);
        leftWeight += w;
        pending.splice(i, 1);
      } else {
        i++;
      }
    }

    // 2) Preenche a coluna direita preferindo categorias compactas (≤2 colunas de tamanho e ≤1 ícone).
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < pending.length; ) {
        const group = pending[i];
        const cols = menuPrintCategoryColumns(group.items).length;
        const maxIcons = menuPrintMaxIcons(group.items);
        const compact = cols <= 2 && maxIcons <= 1;
        if (pass === 0 && !compact) {
          i++;
          continue;
        }
        const w = menuPrintGroupWeight(group);
        if (rightWeight + w <= RIGHT_BUDGET || (right.length === 0 && compact && w <= 26)) {
          right.push(group);
          rightWeight += w;
          pending.splice(i, 1);
        } else {
          i++;
        }
      }
    }

    backPages.push({ left, right });
  }

  return { front, backPages };
}

function menuPrintDietaryIconsHtml(selos = []) {
  const valid = (Array.isArray(selos) ? selos : []).filter((code) => Object.hasOwn(MENU_PRINT_DIETARY_MAP, code));
  if (!valid.length) return '';
  return `<span class="diet-icons">${valid.map((code) => {
    const item = MENU_PRINT_DIETARY_MAP[code];
    return `<span class="diet-dot" title="${escapeAdminHtml(item.label)}">${item.svg}</span>`;
  }).join('')}</span>`;
}

/** Gera o HTML completo A4 (Frente e Verso) do cardápio no estilo editorial listrado da La Bolaria. */
function buildMenuPrintHtml({
  categories = [],
  products = [],
  unit = null,
  promotions = [],
  options = {},
  origin = '',
  qrSvg = '',
} = {}) {
  const includePhotos = options.includePhotos !== false;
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
  const contactParts = [
    unit?.address ? `📍 ${escapeAdminHtml(unit.address)}` : '',
    phoneLabel ? `📱 ${escapeAdminHtml(phoneLabel)}` : '',
  ].filter(Boolean);
  const footerLine = customFooter || 'www.labolaria.com.br';

  const allPhotos = menuPrintResolvePhotos(groups, options, origin);
  const heroPhoto = allPhotos[0] || null;
  const frontPhotos = allPhotos.slice(heroPhoto && allPhotos.length > 1 ? 1 : 0, 4);
  const hasFrontPhotos = includePhotos && frontPhotos.length > 0;
  const { front, backPages } = paginateMenuPrintGroups(groups);

  const formatMoneyShort = (cents) => formatAdminCurrency(cents).replace(/^R\$\s*/, '');

  const renderPriceCell = (priceReais, productId) => {
    if (priceReais == null) return '<span class="price-dash">-</span>';
    const cents = Math.round(Number(priceReais || 0) * 100);
    if (!includePromotions) {
      return `<span class="price-cur">R$</span> <span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    const promo = menuPrintPromoPriceCents(cents, productId, promotions, unitId);
    if (!promo.promoName) {
      return `<span class="price-cur">R$</span> <span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    return `<span class="price-old">${escapeAdminHtml(formatMoneyShort(promo.listPriceCents))}</span> <span class="price-val price-promo">${escapeAdminHtml(formatMoneyShort(promo.priceCents))}</span>`;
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
    return `
      <section class="cat-block" style="--icons:${maxIcons}">
        <header class="cat-pill">
          <h2 class="cat-title">${escapeAdminHtml(category.nome)}</h2>
          <div class="cat-cols" style="--cols:${colCount}">${headerCols}</div>
        </header>
        <ul class="menu-list">${rowsHtml}</ul>
      </section>`;
  };

  const allergenBoxHtml = `
    <div class="allergen-box">
      <div class="allergen-card">
        <div class="allergen-grid">
          ${MENU_PRINT_DIETARY.map((item) => `
            <div class="allergen-item">
              <span class="diet-dot diet-dot--legend">${item.svg}</span>
              <span>${escapeAdminHtml(item.label)}</span>
            </div>`).join('')}
        </div>
      </div>
      <p class="allergen-note">Os ícones informam a presença ou ausência dos ingredientes destacados. Quando houver o ícone de oleaginosas, significa que o produto contém esse ingrediente. Ressaltamos que todos os nossos produtos são preparados em ambientes que manipulam oleaginosas e outros alergênicos, podendo ocorrer contaminação cruzada. Por isso, NÃO garantimos a isenção TOTAL de traços desses componentes.</p>
      ${renderedQr ? `<div class="allergen-qr">
        <div class="qr-svg">${renderedQr}</div>
        <div>
          <strong>La Bolaria · ${escapeAdminHtml(storeTitle)}</strong>
          ${contactParts.length ? `<div class="allergen-contact">${contactParts.join(' · ')}</div>` : ''}
          <div>Escaneie para ver o cardápio ao vivo e fazer seu pedido.</div>
        </div>
      </div>` : (contactParts.length ? `<p class="allergen-contact">${contactParts.join(' · ')}</p>` : '')}
    </div>`;

  const frontPageHtml = `
    <section class="sheet sheet--front">
      <div class="top-wave${heroPhoto ? ' top-wave--photo' : ''}" aria-hidden="true">
        ${heroPhoto ? `<img src="${escapeAdminHtml(heroPhoto.url)}" alt="" />` : ''}
      </div>
      <div class="sheet-body">
        <header class="brand${hasFrontPhotos ? ' brand--split' : ''}">
          <img class="brand-logo" src="${escapeAdminHtml(logoSrc)}" alt="Logo La Bolaria" />
          <h1 class="brand-name">LA BOLARIA</h1>
          <div class="brand-rule" aria-hidden="true"></div>
          <p class="brand-headline">BOLOS CASEIROS</p>
          <p class="brand-script">${escapeAdminHtml(customSubtitle || 'com amor')}</p>
        </header>

        <div class="front-grid${hasFrontPhotos ? ' front-grid--photos' : ''}">
          <div class="menu-col">
            ${front.length ? front.map(renderCategoryBlock).join('') : '<p class="empty">Nenhum produto ativo encontrado para esta seleção.</p>'}
            ${backPages.length === 0 ? allergenBoxHtml : ''}
          </div>
          ${hasFrontPhotos ? `<aside class="photo-col" aria-label="Fotos dos produtos">
            ${frontPhotos.map((photo) => `<figure class="photo-circle"><img src="${escapeAdminHtml(photo.url)}" alt="${escapeAdminHtml(photo.name)}" /></figure>`).join('')}
          </aside>` : ''}
        </div>
      </div>
      <footer class="bottom-wave">
        <span>${escapeAdminHtml(footerLine)}</span>
      </footer>
    </section>`;

  const backPagesHtml = backPages.map((page, pageIdx) => {
    const startIdx = Math.min(allPhotos.length, 4 + pageIdx * 2);
    let pagePhotos = includePhotos ? allPhotos.slice(startIdx, startIdx + 2) : [];
    if (includePhotos && pagePhotos.length === 0 && allPhotos.length > 0) {
      pagePhotos = allPhotos.slice(0, Math.min(2, allPhotos.length));
    }
    const isLast = pageIdx === backPages.length - 1;
    return `
      <section class="sheet sheet--back">
        <div class="back-grid">
          <div class="menu-col">
            ${page.left.map(renderCategoryBlock).join('')}
          </div>
          <div class="back-right">
            ${page.right.length ? `<div class="menu-col">${page.right.map(renderCategoryBlock).join('')}</div>` : ''}
            ${isLast ? allergenBoxHtml : ''}
            ${pagePhotos.length ? `<div class="back-photos">
              ${pagePhotos.map((photo) => `<figure class="photo-circle photo-circle--lg"><img src="${escapeAdminHtml(photo.url)}" alt="${escapeAdminHtml(photo.name)}" /></figure>`).join('')}
            </div>` : ''}
          </div>
        </div>
        <div class="corner-badge" aria-hidden="true">
          <img src="${escapeAdminHtml(logoSrc)}" alt="" />
          <span>LA BOLARIA</span>
        </div>
      </section>`;
  }).join('');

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

    .sheet {
      position: relative;
      width: 210mm;
      height: 297mm;
      max-height: 297mm;
      margin: 14px auto 24px;
      background: repeating-linear-gradient(90deg, #FCF8EC 0px, #FCF8EC 11px, #F5EEDB 11px, #F5EEDB 22px);
      box-shadow: 0 12px 36px rgba(47, 60, 30, 0.18);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
    }
    .sheet:last-child { page-break-after: auto; break-after: auto; }

    .top-wave {
      position: relative;
      height: 76px;
      background: linear-gradient(135deg, #4D5E41 0%, #7C9270 55%, #96B08A 100%);
      overflow: hidden;
      flex-shrink: 0;
    }
    .top-wave--photo img {
      width: 100%; height: 100%; object-fit: cover; object-position: center; display: block;
    }
    .top-wave::after {
      content: '';
      position: absolute; left: -6%; right: -6%; bottom: -28px; height: 48px;
      background: repeating-linear-gradient(90deg, #FCF8EC 0px, #FCF8EC 11px, #F5EEDB 11px, #F5EEDB 22px);
      border-radius: 50% 50% 0 0 / 100% 100% 0 0;
      border-top: 3px solid #8FA882;
    }

    .sheet-body {
      padding: 2px 11mm 8mm 18mm;
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .brand { text-align: center; margin-bottom: 10px; }
    .brand--split { width: 64%; }
    .brand-logo {
      width: 52px; height: 52px; object-fit: contain; display: block; margin: 0 auto 2px;
      border-radius: 999px; background: rgba(252,248,236,0.9); padding: 2px;
    }
    .brand-name {
      margin: 0;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 27px;
      font-weight: 600;
      letter-spacing: 0.14em;
      color: #46533B;
      text-transform: uppercase;
      line-height: 1.05;
    }
    .brand-rule {
      width: 200px; height: 1.5px; margin: 4px auto 0;
      background: linear-gradient(90deg, transparent, #8E6E36 20%, #8E6E36 80%, transparent);
    }
    .brand-headline {
      margin: 7px 0 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 30px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: #8E6E36;
      text-transform: uppercase;
      line-height: 1;
    }
    .brand-script {
      margin: -6px 0 0;
      font-family: 'Dancing Script', 'Playfair Display', cursive;
      font-size: 31px;
      font-weight: 700;
      color: #3C4A33;
      line-height: 1.05;
      padding-left: 60px;
    }

    .front-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
      align-items: start;
      flex: 1;
      min-height: 0;
    }
    .front-grid--photos {
      grid-template-columns: minmax(0, 1fr) 168px;
    }

    .sheet--back { padding: 10mm 10mm 12mm 18mm; }
    .back-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
      gap: 18px;
      align-items: start;
      flex: 1;
      min-height: 0;
    }
    .back-right {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    /* Na coluna direita, cada bloco reserva espaço interno exato para seus ícones (0 sobreposição com a coluna esquerda). */
    .back-right .cat-block {
      padding-left: calc(var(--icons, 0) * 15.5px + 6px);
    }

    .menu-col { display: flex; flex-direction: column; gap: 10px; }
    .cat-block { break-inside: avoid; page-break-inside: avoid; }
    .cat-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4.5px 12px;
      border-radius: 999px;
      background: #4A583E;
      color: #FFFFFF;
    }
    .cat-title {
      margin: 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .cat-cols {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), 58px);
      gap: 4px;
      text-align: right;
    }
    .cat-col {
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 10px;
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
      margin: 4px 0 0;
      padding: 0 4px 0 0;
      display: flex;
      flex-direction: column;
      gap: 2.5px;
    }
    .menu-row {
      position: relative;
      display: flex;
      align-items: baseline;
      gap: 4px;
      font-size: 11.2px;
      line-height: 1.38;
      color: #1F2A1A;
    }
    .menu-row--wrap { flex-wrap: wrap; }
    /* Ícones na margem esquerda (fora do alinhamento do texto): todas as letras ficam 100% alinhadas. */
    .diet-icons {
      position: absolute;
      right: calc(100% + 5px);
      top: 50%;
      transform: translateY(-50%);
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 2px;
      white-space: nowrap;
    }
    .diet-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 13.5px;
      height: 13.5px;
      flex-shrink: 0;
    }
    .diet-dot--legend { width: 22px; height: 22px; }
    .diet-svg { width: 100%; height: 100%; display: block; }
    .row-name { font-weight: 600; color: #1F2A1A; }
    .row-dots {
      flex: 1;
      min-width: 10px;
      border-bottom: 1.2px dotted #9E9680;
      transform: translateY(-2.5px);
    }
    .row-prices {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), 58px);
      gap: 4px;
      flex-shrink: 0;
      text-align: right;
    }
    .price-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .price-cur { font-size: 8.2px; font-weight: 700; color: #4A583E; }
    .price-val { font-weight: 700; color: #1B2416; font-size: 11.4px; }
    .price-dash { display: inline-block; width: 100%; text-align: center; color: #6E7666; font-weight: 700; }
    .price-old { text-decoration: line-through; color: #8A8372; font-size: 8.5px; margin-right: 2px; }
    .price-promo { color: #916E2A; }
    .row-inline-sizes { font-size: 10.2px; color: #36432D; margin-left: auto; font-weight: 600; }

    .photo-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      padding-top: 2px;
    }
    .back-photos {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      margin-top: 2px;
    }
    .photo-circle {
      margin: 0;
      width: 162px;
      height: 162px;
      border-radius: 50%;
      overflow: hidden;
      border: 4px solid #FCF8EC;
      box-shadow: 0 7px 20px rgba(47, 60, 30, 0.22);
      background: #E8DFCE;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .photo-circle--lg { width: 172px; height: 172px; }
    .photo-circle img { width: 100%; height: 100%; object-fit: cover; display: block; }

    /* Quadro oficial de legenda dos alérgenos (borda verde-oliva escuro igual ao cardápio) + QR Code */
    .allergen-box {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .allergen-card {
      padding: 8px 11px;
      border-radius: 14px;
      border: 2px solid #4A583E;
      background: rgba(252, 248, 236, 0.55);
    }
    .allergen-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 10px;
    }
    .allergen-item {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10.2px;
      font-weight: 700;
      color: #241F1A;
    }
    .allergen-note {
      margin: 6px 2px 0;
      font-size: 8.6px;
      line-height: 1.38;
      color: #353F2E;
      font-weight: 600;
    }
    .allergen-qr {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed #C7D4BF;
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 9.5px;
      line-height: 1.35;
      color: #2F3C1E;
    }
    .allergen-qr strong {
      display: block;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 12px;
    }
    .allergen-contact { font-weight: 600; color: #4A583E; margin: 2px 0; }
    .allergen-qr .qr-svg { width: 52px; height: 52px; flex-shrink: 0; background: #FFF; padding: 3px; border-radius: 8px; border: 1px solid #96B08A; }
    .allergen-qr .qr-svg svg { width: 100%; height: 100%; display: block; }

    .bottom-wave {
      position: relative;
      margin-top: auto;
      height: 54px;
      background: #8FA882;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding-bottom: 13px;
      color: #FFFFFF;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 14px;
      letter-spacing: 0.04em;
      flex-shrink: 0;
    }
    .bottom-wave::before {
      content: '';
      position: absolute; left: -6%; right: -6%; top: -22px; height: 34px;
      background: repeating-linear-gradient(90deg, #FCF8EC 0px, #FCF8EC 11px, #F5EEDB 11px, #F5EEDB 22px);
      border-radius: 0 0 50% 50% / 0 0 100% 100%;
    }

    .corner-badge {
      position: absolute;
      right: -24px;
      bottom: -24px;
      width: 245px;
      height: 118px;
      background: #8FA882;
      border-top-left-radius: 180px 100px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 12px 26px 18px 42px;
      color: #FFFFFF;
    }
    .corner-badge img {
      width: 34px; height: 34px; object-fit: contain;
      border-radius: 999px; background: rgba(255,255,255,0.92); padding: 2px;
    }
    .corner-badge span {
      margin-top: 3px;
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 17px;
      letter-spacing: 0.12em;
      font-weight: 600;
    }

    .empty { padding: 28px; text-align: center; border-radius: 14px; background: rgba(255,255,255,0.85); color: #46543C; }
    @media print {
      .no-print { display: none !important; }
      html, body { background: transparent; margin: 0; padding: 0; }
      .sheet { width: 210mm; height: 297mm; max-height: 297mm; overflow: hidden; margin: 0; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <p><strong>Prévia do cardápio para impressão (A4)</strong> · Na janela de impressão, escolha <em>Salvar como PDF</em>, margens <em>Nenhuma</em> e ative <em>Gráficos de segundo plano</em>.</p>
    <button id="print-now" type="button">🖨️ Imprimir / Salvar em PDF</button>
  </div>
  ${frontPageHtml}
  ${backPagesHtml}
</body>
</html>`;
}

function menuPrintPhotoSlotLabel(index) {
  if (index === 0) return 'Topo';
  if (index <= 3) return `Frente ${index}`;
  return `Verso ${index - 3}`;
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
  menuPrintSelectedPhotos = menuPrintSelectedPhotos.filter((item) => validUrls.has(item.url));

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
  admin$('#menu-print-dialog')?.close?.();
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
    else if (menuPrintSelectedPhotos.length < 6) menuPrintSelectedPhotos.push({ url, name });
    else showFeedback('Você pode escolher até 6 fotos (Topo + 3 da Frente + 2 do Verso).', true);
    renderMenuPrintPhotoPicker();
  });
}
