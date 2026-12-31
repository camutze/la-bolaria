// Painel · exportação do cardápio em PDF para impressão (I38, somente Super Admin).
// Monta o layout A4 nas cores e fontes oficiais da La Bolaria direto no navegador (@media print),
// sem consumir CPU do Worker nem bibliotecas externas.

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

/** Gera o HTML completo A4 do cardápio para impressão/PDF nas cores oficiais da La Bolaria. */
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
  const subtitle = String(options.subtitle || '').trim() || 'Bolos caseiros feitos com carinho';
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
    phoneLabel ? `📱 WhatsApp: ${escapeAdminHtml(phoneLabel)}` : '',
  ].filter(Boolean);

  const renderPrice = (priceReais, productId) => {
    const cents = Math.round(Number(priceReais || 0) * 100);
    if (!includePromotions) return `<span class="price-now">${escapeAdminHtml(formatAdminCurrency(cents))}</span>`;
    const promo = menuPrintPromoPriceCents(cents, productId, promotions, unitId);
    if (!promo.promoName) return `<span class="price-now">${escapeAdminHtml(formatAdminCurrency(cents))}</span>`;
    return `<span class="price-old">${escapeAdminHtml(formatAdminCurrency(promo.listPriceCents))}</span> <span class="price-now price-promo">${escapeAdminHtml(formatAdminCurrency(promo.priceCents))}</span>`;
  };

  const sectionsHtml = groups.length
    ? groups.map(({ category, items }) => {
        const cardsHtml = items.map((product) => {
          const sizes = Array.isArray(product.tamanhos) ? product.tamanhos : [];
          const photoUrl = includePhotos ? menuPrintSafeUrl(product.imagemUrl, origin) : '';
          const tags = Array.isArray(product.tags) ? product.tags.filter(Boolean).slice(0, 3) : [];
          const isMadeToOrder = sizes.length ? sizes.every((s) => s.sobEncomenda) : Boolean(product.sobEncomenda);
          const pricingHtml = sizes.length
            ? `<div class="sizes">${sizes.map((size) => `
                <div class="size-row">
                  <span class="size-name">${escapeAdminHtml(size.nome)}${size.sobEncomenda ? ' <em class="tag-inline">encomenda</em>' : ''}</span>
                  <span class="size-dots" aria-hidden="true"></span>
                  <span class="size-price">${renderPrice(size.preco, product.id)}</span>
                </div>`).join('')}</div>`
            : `<div class="single-price">${renderPrice(product.preco, product.id)}</div>`;
          return `
            <article class="card${photoUrl ? ' card--photo' : ''}">
              ${photoUrl ? `<div class="card-photo"><img src="${escapeAdminHtml(photoUrl)}" alt="${escapeAdminHtml(product.nome)}" /></div>` : ''}
              <div class="card-body">
                <div class="card-top">
                  <h3 class="card-name">${escapeAdminHtml(product.nome)}</h3>
                  ${!sizes.length ? pricingHtml : ''}
                </div>
                ${product.descricao ? `<p class="card-desc">${escapeAdminHtml(product.descricao)}</p>` : ''}
                ${(isMadeToOrder || tags.length) ? `<div class="card-badges">
                  ${isMadeToOrder ? '<span class="badge badge--order">📅 Sob encomenda</span>' : ''}
                  ${tags.map((tag) => `<span class="badge">${escapeAdminHtml(tag)}</span>`).join('')}
                </div>` : ''}
                ${sizes.length ? pricingHtml : ''}
              </div>
            </article>`;
        }).join('');
        return `
          <section class="category">
            <header class="category-head">
              <div class="category-title-wrap">
                <h2>${escapeAdminHtml(category.nome)}</h2>
                <span class="category-rule" aria-hidden="true"></span>
              </div>
              ${category.descricao ? `<p class="category-desc">${escapeAdminHtml(category.descricao)}</p>` : ''}
            </header>
            <div class="grid">${cardsHtml}</div>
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
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 11mm 12mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #FAF6EE; color: #2C3A2B; font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .toolbar { position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; background: #2F3C1E; color: #FAF6EE; border-bottom: 3px solid #E3B45A; }
    .toolbar p { margin: 0; font-size: 13px; color: #FAF6EE; }
    .toolbar button { cursor: pointer; border: 0; border-radius: 999px; background: #E3B45A; color: #2F3C1E; padding: 10px 20px; font-weight: 700; font-size: 14px; }
    .toolbar button:hover { background: #EBC377; }
    .sheet { max-width: 210mm; margin: 16px auto 28px; background: #FAF6EE; padding: 8px 14px 20px; }
    .hero { position: relative; display: flex; align-items: center; gap: 18px; padding: 18px 22px; border-radius: 22px; background: linear-gradient(135deg, #2F3C1E 0%, #485A36 62%, #6B7B5E 100%); color: #FAF6EE; border: 2px solid #E3B45A; }
    .hero-logo { width: 74px; height: 74px; border-radius: 999px; background: #FAF6EE; padding: 4px; object-fit: contain; flex-shrink: 0; border: 2px solid #E3B45A; }
    .hero-text { min-width: 0; flex: 1; }
    .hero-kicker { display: inline-block; padding: 3px 10px; border-radius: 999px; background: rgba(227,180,90,0.22); border: 1px solid rgba(227,180,90,0.65); color: #F3D9A4; font-size: 10px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; }
    .hero h1 { margin: 6px 0 2px; font-family: 'Playfair Display', Georgia, serif; font-size: 32px; line-height: 1.05; color: #FAF6EE; }
    .hero-sub { margin: 0; font-size: 13px; color: #EBF1E8; }
    .hero-contact { margin: 8px 0 0; font-size: 11.5px; color: #F3D9A4; font-weight: 600; }
    .category { margin-top: 18px; }
    .category-head { break-after: avoid; page-break-after: avoid; margin-bottom: 10px; }
    .category-title-wrap { display: flex; align-items: center; gap: 12px; }
    .category h2 { margin: 0; font-family: 'Playfair Display', Georgia, serif; font-size: 20px; color: #2F3C1E; white-space: nowrap; }
    .category-rule { flex: 1; height: 2px; border-radius: 999px; background: linear-gradient(90deg, #E3B45A 0%, #96B08A 65%, transparent 100%); }
    .category-desc { margin: 3px 0 0; font-size: 11.5px; color: #546652; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .card { break-inside: avoid; page-break-inside: avoid; display: flex; gap: 10px; padding: 10px 12px; border-radius: 16px; background: #FFFFFF; border: 1px solid #E8DFCE; box-shadow: 0 2px 8px rgba(44,58,43,0.05); }
    .card-photo { width: 64px; height: 64px; border-radius: 12px; overflow: hidden; flex-shrink: 0; background: #F5EFE4; border: 1px solid #E8DFCE; }
    .card-photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .card-body { min-width: 0; flex: 1; display: flex; flex-direction: column; justify-content: center; }
    .card-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .card-name { margin: 0; font-family: 'Playfair Display', Georgia, serif; font-size: 14.5px; font-weight: 700; line-height: 1.2; color: #2F3C1E; }
    .card-desc { margin: 3px 0 0; font-size: 11px; line-height: 1.35; color: #50614E; }
    .card-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
    .badge { display: inline-block; padding: 1.5px 7px; border-radius: 999px; background: #EBF1E8; color: #2F3C1E; font-size: 9.5px; font-weight: 600; }
    .badge--order { background: #F3D9A4; color: #2F3C1E; }
    .sizes { margin-top: 6px; padding-top: 5px; border-top: 1px dashed #E8DFCE; display: flex; flex-direction: column; gap: 3px; }
    .size-row { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; }
    .size-name { font-weight: 600; color: #2C3A2B; }
    .tag-inline { font-style: normal; font-size: 9.5px; color: #916E2A; font-weight: 600; }
    .size-dots { flex: 1; border-bottom: 1px dotted #C8D4C2; }
    .size-price, .single-price { white-space: nowrap; font-size: 12px; }
    .price-now { font-weight: 700; color: #2F3C1E; }
    .price-old { text-decoration: line-through; color: #8A9688; font-size: 10.5px; margin-right: 3px; }
    .price-promo { color: #916E2A; }
    .footer { break-inside: avoid; page-break-inside: avoid; margin-top: 22px; padding: 14px 18px; border-radius: 18px; background: #EBF1E8; border: 1.5px solid #96B08A; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .footer-info { font-size: 11.5px; line-height: 1.5; color: #2F3C1E; }
    .footer-info strong { font-family: 'Playfair Display', Georgia, serif; font-size: 15px; display: block; margin-bottom: 2px; }
    .footer-qr { display: flex; align-items: center; gap: 10px; background: #FFFFFF; padding: 7px 10px; border-radius: 14px; border: 1px solid #96B08A; flex-shrink: 0; }
    .footer-qr-box { width: 64px; height: 64px; flex-shrink: 0; }
    .footer-qr-box svg { width: 100%; height: 100%; display: block; }
    .footer-qr-text { font-size: 10.5px; line-height: 1.35; color: #2F3C1E; max-width: 120px; }
    .footer-qr-text b { display: block; font-size: 11px; }
    .empty { padding: 32px; text-align: center; border-radius: 16px; background: #FFFFFF; border: 1px solid #E8DFCE; color: #50614E; }
    @media print {
      .no-print { display: none !important; }
      html, body { background: #FAF6EE; }
      .sheet { max-width: none; margin: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <p><strong>Prévia do cardápio para impressão (A4)</strong> · Na janela de impressão, escolha <em>Salvar como PDF</em> e mantenha <em>Gráficos de segundo plano</em> ativado.</p>
    <button id="print-now" type="button">🖨️ Imprimir / Salvar em PDF</button>
  </div>
  <main class="sheet">
    <header class="hero">
      <img class="hero-logo" src="${escapeAdminHtml(logoSrc)}" alt="Logo La Bolaria" />
      <div class="hero-text">
        <span class="hero-kicker">${escapeAdminHtml(storeTitle)}</span>
        <h1>La Bolaria</h1>
        <p class="hero-sub">${escapeAdminHtml(subtitle)}</p>
        ${contactParts.length ? `<p class="hero-contact">${contactParts.join(' &nbsp;·&nbsp; ')}</p>` : ''}
      </div>
    </header>
    ${sectionsHtml}
    <footer class="footer">
      <div class="footer-info">
        <strong>La Bolaria · ${escapeAdminHtml(storeTitle)}</strong>
        ${contactParts.length ? `<div>${contactParts.join(' · ')}</div>` : ''}
        <div>Preços sujeitos a alteração sem aviso prévio. Consulte a disponibilidade do dia.</div>
      </div>
      ${renderedQr ? `<div class="footer-qr">
        <div class="footer-qr-box">${renderedQr}</div>
        <div class="footer-qr-text"><b>Peça online</b>Escaneie o QR Code para ver fotos, estoque ao vivo e fazer seu pedido.</div>
      </div>` : ''}
    </footer>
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
