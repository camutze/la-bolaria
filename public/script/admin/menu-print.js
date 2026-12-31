// Painel · exportação do cardápio em PDF para impressão (I38, somente Super Admin).
// Layout editorial oficial da La Bolaria: fundo listrado vertical creme, título "BOLOS CASEIROS com amor",
// barras pílula verde-oliva com colunas de tamanhos (BABY / MÉDIO / GRANDE), linhas pontilhadas e fotos circulares.
// Montado 100% no navegador (@media print), sem consumir CPU do Worker nem bibliotecas externas.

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
    const sizes = Array.isArray(product.tamanhos) ? product.tamanhos : [];
    if (sizes.length) {
      const visibleSizes = sizes.filter((size) => {
        if (size.disponivel === false) return false;
        if (!includeSoldOut && unitId && size.controlarEstoque !== false && !size.sobEncomenda) {
          const qty = menuPrintStockOf(product, size.nome, unitId);
          if (qty !== null && qty <= 0) return false;
        }
        return true;
      });
      if (!visibleSizes.length) continue;
      list.push({ ...product, tamanhos: visibleSizes });
    } else {
      if (product.disponivel === false) continue;
      if (!includeSoldOut && unitId && product.controlarEstoque !== false && !product.sobEncomenda) {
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

/** Seleciona fotos únicas e variadas (1 por categoria primeiro) para os medalhões circulares da lateral. */
function menuPrintShowcasePhotos(groups = [], origin = '', max = 5) {
  const picked = [];
  const seen = new Set();
  const tryAdd = (product) => {
    const url = menuPrintSafeUrl(product?.imagemUrl, origin);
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

/** Gera o HTML completo A4 do cardápio no estilo editorial listrado da La Bolaria. */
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

  const photos = includePhotos ? menuPrintShowcasePhotos(groups, origin, 5) : [];
  const heroPhoto = photos[0] || null;
  const sidePhotos = photos.slice(heroPhoto && photos.length > 1 ? 1 : 0, 5);
  const hasSideColumn = includePhotos && sidePhotos.length > 0;

  const formatMoneyShort = (cents) => {
    const formatted = formatAdminCurrency(cents);
    return formatted.replace(/^R\$\s*/, '');
  };

  const renderPriceCell = (priceReais, productId) => {
    if (priceReais == null) return '<span class="price-empty"></span>';
    const cents = Math.round(Number(priceReais || 0) * 100);
    if (!includePromotions) {
      return `<span class="price-cur">R$</span> <span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    const promo = menuPrintPromoPriceCents(cents, productId, promotions, unitId);
    if (!promo.promoName) {
      return `<span class="price-cur">R$</span> <span class="price-val">${escapeAdminHtml(formatMoneyShort(cents))}</span>`;
    }
    return `<span class="price-old">${escapeAdminHtml(formatMoneyShort(promo.listPriceCents))}</span> <span class="price-val price-promo">R$ ${escapeAdminHtml(formatMoneyShort(promo.priceCents))}</span>`;
  };

  const sectionsHtml = groups.length
    ? groups.map(({ category, items }) => {
        const columns = menuPrintCategoryColumns(items);
        const tabular = columns.length > 0 && columns.length <= 4;
        const headerCols = tabular
          ? columns.map((col) => `<span class="cat-col">${escapeAdminHtml(col)}</span>`).join('')
          : '<span class="cat-col">UNID.</span>';

        const rowsHtml = items.map((product) => {
          const sizes = Array.isArray(product.tamanhos) ? product.tamanhos : [];
          const isOrder = sizes.length ? sizes.every((s) => s.sobEncomenda) : Boolean(product.sobEncomenda);
          const isHighlight = Array.isArray(product.tags) && product.tags.some((t) => /mais pedido|destaque|clássico|classico/i.test(String(t)));
          const marker = isOrder
            ? '<span class="row-mark row-mark--order" title="Sob encomenda">●</span>'
            : isHighlight
            ? '<span class="row-mark" title="Destaque">★</span>'
            : '';

          if (tabular) {
            const cells = columns.map((col, idx) => {
              if (sizes.length) {
                const match = sizes.find((s) => String(s.nome || '').trim().toLowerCase() === col.toLowerCase());
                return `<span class="price-cell">${match ? renderPriceCell(match.preco, product.id) : '<span class="price-empty"></span>'}</span>`;
              }
              // Produto sem tamanhos numa categoria com tamanhos (como "Calda de Chocolate" em Adicionais): vai na última coluna.
              return `<span class="price-cell">${idx === columns.length - 1 ? renderPriceCell(product.preco, product.id) : '<span class="price-empty"></span>'}</span>`;
            }).join('');
            return `
              <li class="menu-row">
                <span class="row-name">${marker}${escapeAdminHtml(product.nome)}</span>
                <span class="row-dots" aria-hidden="true"></span>
                <span class="row-prices" style="--cols:${columns.length}">${cells}</span>
              </li>`;
          }

          if (sizes.length > 4) {
            const inlineSizes = sizes.map((s) => `${escapeAdminHtml(s.nome)} ${renderPriceCell(s.preco, product.id)}`).join(' · ');
            return `
              <li class="menu-row menu-row--wrap">
                <span class="row-name">${marker}${escapeAdminHtml(product.nome)}</span>
                <span class="row-inline-sizes">${inlineSizes}</span>
              </li>`;
          }

          return `
            <li class="menu-row">
              <span class="row-name">${marker}${escapeAdminHtml(product.nome)}</span>
              <span class="row-dots" aria-hidden="true"></span>
              <span class="row-prices" style="--cols:1"><span class="price-cell">${renderPriceCell(product.preco, product.id)}</span></span>
            </li>`;
        }).join('');

        return `
          <section class="cat-block">
            <header class="cat-pill">
              <h2 class="cat-title">${escapeAdminHtml(category.nome)}</h2>
              <div class="cat-cols" style="--cols:${tabular ? columns.length : 1}">${headerCols}</div>
            </header>
            <ul class="menu-list">${rowsHtml}</ul>
          </section>`;
      }).join('')
    : '<p class="empty">Nenhum produto ativo encontrado para esta seleção.</p>';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cardápio · La Bolaria${unit?.nome ? ` (${escapeAdminHtml(unit.nome)})` : ''}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600;700&family=Oswald:wght@500;600;700&family=Playfair+Display:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      color: #2F3A28;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: repeating-linear-gradient(90deg, #FBF6E8 0px, #FBF6E8 12px, #F3EAD3 12px, #F3EAD3 24px);
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky; top: 0; z-index: 30;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 12px 20px; background: #2F3C1E; color: #FAF6EE; border-bottom: 3px solid #E3B45A;
    }
    .toolbar p { margin: 0; font-size: 13px; color: #FAF6EE; }
    .toolbar button {
      cursor: pointer; border: 0; border-radius: 999px; background: #E3B45A; color: #2F3C1E;
      padding: 10px 20px; font-weight: 700; font-size: 14px;
    }
    .toolbar button:hover { background: #EBC377; }
    .page {
      position: relative;
      max-width: 210mm;
      min-height: 297mm;
      margin: 14px auto 28px;
      background: repeating-linear-gradient(90deg, #FBF6E8 0px, #FBF6E8 11px, #F2E9D2 11px, #F2E9D2 22px);
      box-shadow: 0 12px 36px rgba(47, 60, 30, 0.16);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    /* Faixa superior com onda suave igual ao cardápio impresso */
    .top-wave {
      position: relative;
      height: 76px;
      background: linear-gradient(135deg, #4D5E41 0%, #7C9270 55%, #96B08A 100%);
      overflow: hidden;
    }
    .top-wave--photo img {
      width: 100%; height: 100%; object-fit: cover; object-position: center; display: block; filter: saturate(1.06);
    }
    .top-wave::after {
      content: '';
      position: absolute; left: -6%; right: -6%; bottom: -26px; height: 48px;
      background: repeating-linear-gradient(90deg, #FBF6E8 0px, #FBF6E8 11px, #F2E9D2 11px, #F2E9D2 22px);
      border-radius: 50% 50% 0 0 / 100% 100% 0 0;
      border-top: 3px solid #96B08A;
    }
    .content { padding: 4px 14mm 12mm; flex: 1; display: flex; flex-direction: column; }
    /* Cabeçalho da marca */
    .brand { text-align: center; margin-bottom: 10px; }
    .brand--split { width: 67%; }
    .brand-logo {
      width: 58px; height: 58px; object-fit: contain; display: block; margin: 0 auto 2px;
      border-radius: 999px; background: rgba(251,246,232,0.85); padding: 2px;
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
      width: 190px; height: 1px; margin: 5px auto 0;
      background: linear-gradient(90deg, transparent, #8A6A34 25%, #8A6A34 75%, transparent);
    }
    .brand-headline {
      margin: 8px 0 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 30px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: #8A6A34;
      text-transform: uppercase;
      line-height: 1;
    }
    .brand-script {
      margin: -6px 0 0;
      font-family: 'Dancing Script', 'Playfair Display', cursive;
      font-size: 31px;
      font-weight: 700;
      color: #3E4C34;
      line-height: 1.05;
      padding-left: 58px;
    }
    .brand-sub {
      margin: 4px 0 0;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #5C6B50;
    }
    /* Corpo editorial: lista à esquerda + medalhões circulares à direita */
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
      align-items: start;
      flex: 1;
    }
    .layout--with-photos {
      grid-template-columns: minmax(0, 1fr) 156px;
    }
    .menu-col { display: flex; flex-direction: column; gap: 11px; }
    .cat-block { break-inside: avoid; page-break-inside: avoid; }
    .cat-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4.5px 12px;
      border-radius: 999px;
      background: #46543C;
      color: #FAF6EE;
    }
    .cat-title {
      margin: 0;
      font-family: 'Oswald', 'Plus Jakarta Sans', sans-serif;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .cat-cols {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), 54px);
      gap: 4px;
      text-align: right;
    }
    .cat-col {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #F3EAD3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .menu-list {
      list-style: none;
      margin: 4px 0 0;
      padding: 0 6px;
      display: flex;
      flex-direction: column;
      gap: 2.5px;
    }
    .menu-row {
      display: flex;
      align-items: baseline;
      gap: 5px;
      font-size: 11px;
      line-height: 1.38;
      color: #2F3A28;
    }
    .menu-row--wrap { flex-wrap: wrap; }
    .row-name { font-weight: 500; color: #2C3726; }
    .row-mark { color: #8A6A34; font-size: 9px; margin-right: 4px; }
    .row-mark--order { color: #46543C; font-size: 8px; }
    .row-dots {
      flex: 1;
      min-width: 12px;
      border-bottom: 1.2px dotted #A69D86;
      transform: translateY(-2.5px);
    }
    .row-prices {
      display: grid;
      grid-template-columns: repeat(var(--cols, 1), 54px);
      gap: 4px;
      flex-shrink: 0;
      text-align: right;
    }
    .price-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .price-cur { font-size: 8.5px; font-weight: 600; color: #5E6B53; }
    .price-val { font-weight: 700; color: #2F3A28; font-size: 10.8px; }
    .price-old { text-decoration: line-through; color: #8C8573; font-size: 8.5px; margin-right: 2px; }
    .price-promo { color: #916E2A; }
    .price-empty { display: inline-block; }
    .row-inline-sizes { font-size: 10px; color: #46543C; margin-left: auto; }
    /* Coluna direita com fotos circulares */
    .photo-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      padding-top: 10px;
    }
    .photo-circle {
      width: 146px;
      height: 146px;
      border-radius: 50%;
      overflow: hidden;
      border: 4px solid #FAF6EE;
      box-shadow: 0 6px 18px rgba(47, 60, 30, 0.2);
      background: #E8DFCE;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .photo-circle img { width: 100%; height: 100%; object-fit: cover; display: block; }
    /* Rodapé editorial + QR */
    .footer {
      break-inside: avoid;
      page-break-inside: avoid;
      margin-top: 16px;
      padding: 10px 14px;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.72);
      border: 1.5px solid #96B08A;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }
    .footer-info { font-size: 10.5px; line-height: 1.45; color: #36432D; }
    .footer-info strong {
      font-family: 'Playfair Display', Georgia, serif;
      font-size: 13.5px;
      color: #2F3C1E;
      display: block;
      margin-bottom: 1px;
    }
    .footer-legend { margin-top: 3px; font-size: 9.5px; color: #5C6B50; }
    .footer-qr {
      display: flex; align-items: center; gap: 8px;
      background: #FFFFFF; padding: 5px 8px; border-radius: 12px;
      border: 1px solid #96B08A; flex-shrink: 0;
    }
    .footer-qr-box { width: 54px; height: 54px; flex-shrink: 0; }
    .footer-qr-box svg { width: 100%; height: 100%; display: block; }
    .footer-qr-text { font-size: 9.5px; line-height: 1.3; color: #2F3C1E; max-width: 105px; }
    .footer-qr-text b { display: block; font-size: 10.5px; }
    .empty { padding: 28px; text-align: center; border-radius: 14px; background: rgba(255,255,255,0.8); color: #46543C; }
    @media print {
      .no-print { display: none !important; }
      .page { max-width: none; margin: 0; box-shadow: none; min-height: 297mm; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <p><strong>Prévia do cardápio para impressão (A4)</strong> · Na janela de impressão, escolha <em>Salvar como PDF</em> e mantenha <em>Gráficos de segundo plano</em> ativado.</p>
    <button id="print-now" type="button">🖨️ Imprimir / Salvar em PDF</button>
  </div>
  <main class="page">
    <div class="top-wave${heroPhoto ? ' top-wave--photo' : ''}" aria-hidden="true">
      ${heroPhoto ? `<img src="${escapeAdminHtml(heroPhoto.url)}" alt="" />` : ''}
    </div>
    <div class="content">
      <header class="brand${hasSideColumn ? ' brand--split' : ''}">
        <img class="brand-logo" src="${escapeAdminHtml(logoSrc)}" alt="Logo La Bolaria" />
        <h1 class="brand-name">LA BOLARIA</h1>
        <div class="brand-rule" aria-hidden="true"></div>
        <p class="brand-headline">BOLOS CASEIROS</p>
        <p class="brand-script">${escapeAdminHtml(customSubtitle || 'com amor')}</p>
        <p class="brand-sub">${escapeAdminHtml(storeTitle)}</p>
      </header>

      <div class="layout${hasSideColumn ? ' layout--with-photos' : ''}">
        <div class="menu-col">${sectionsHtml}</div>
        ${hasSideColumn ? `<aside class="photo-col" aria-label="Fotos dos bolos">
          ${sidePhotos.map((photo) => `<figure class="photo-circle" style="margin:0"><img src="${escapeAdminHtml(photo.url)}" alt="${escapeAdminHtml(photo.name)}" /></figure>`).join('')}
        </aside>` : ''}
      </div>

      <footer class="footer">
        <div class="footer-info">
          <strong>La Bolaria · ${escapeAdminHtml(storeTitle)}</strong>
          ${contactParts.length ? `<div>${contactParts.join(' &nbsp;·&nbsp; ')}</div>` : ''}
          <div class="footer-legend">★ Mais pedidos · ● Sob encomenda · Consulte disponibilidade do dia.</div>
        </div>
        ${renderedQr ? `<div class="footer-qr">
          <div class="footer-qr-box">${renderedQr}</div>
          <div class="footer-qr-text"><b>Peça online</b>Escaneie para ver o cardápio ao vivo e fazer seu pedido.</div>
        </div>` : ''}
      </footer>
    </div>
  </main>
</body>
</html>`;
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
}
