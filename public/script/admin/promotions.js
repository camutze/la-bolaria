// Painel · Descontos automáticos (aba Cupons, seletor "Descontos"). Sem código: o cardápio já mostra o
// preço com desconto. Regras e validação no Worker: cloudflare/promotions.mjs.
const PROMOTION_STATUS = {
  live: { label: 'No ar agora', icon: '🟢' },
  scheduled: { label: 'Agendado', icon: '🗓️' },
  'off-day': { label: 'Hoje não', icon: '💤' },
  ended: { label: 'Encerrado', icon: '⌛' },
  paused: { label: 'Pausado', icon: '⏸️' },
};
const PROMOTION_WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DISCOUNT_VIEW_KEY = 'labolaria-discount-view';

const promotionField = (form, name) => form.elements.namedItem(name);

/** Tipo escolhido no formulário: percent, fixed ou free_shipping (frete grátis). */
function promotionTypeValue(form) {
  const value = promotionField(form, 'discountType').value;
  return value === 'fixed' || value === 'free_shipping' ? value : 'percent';
}

/** "R$ 10,50" → 1050; vazio = 0 (qualquer pedido). null se inválido. */
function parsePromotionMinSubtotal(text) {
  const raw = String(text ?? '').trim().replace(/^R\$\s*/i, '').replace(/\./g, '').replace(',', '.');
  if (!raw) return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
}

/** "qualquer pedido de entrega", "entregas a partir de R$ 80" ou "entregas levando um destes 2 produtos". */
function freeShippingRuleText(promotion) {
  const count = promotion.productIds?.length || 0;
  const products = count === 1 ? ' levando o produto escolhido' : count > 1 ? ` levando um destes ${count} produtos` : '';
  if (promotion.minSubtotalCents > 0) {
    return `entregas${products} a partir de ${formatAdminCurrency(promotion.minSubtotalCents).replace(/,00$/, '')}`;
  }
  return products ? `entregas${products}` : 'qualquer pedido de entrega';
}

/** Chips dos produtos escolhidos (os apagados somem; até 6 e "+N"). */
function promotionProductChipsHtml(promotion) {
  const names = promotionProductNames(promotion);
  return `${names.slice(0, 6).map((name) => `<span class="promotion-product-chip">${escapeAdminHtml(name)}</span>`).join('')}${names.length > 6 ? `<span class="promotion-product-chip">+${names.length - 6}</span>` : ''}${names.length ? '' : '<span class="promotion-product-chip">(produtos apagados)</span>'}`;
}

/** Selo grande do cartão: "15% OFF", "R$ 5 OFF" ou "🚚 GRÁTIS". */
function promotionBadgeHtml(promotion, className) {
  if (promotion.discountType === 'free_shipping') {
    return `<span class="${className}"><span aria-hidden="true">🚚</span><small>GRÁTIS</small></span>`;
  }
  return `<span class="${className}"><span>${escapeAdminHtml(promotionValueLabel(promotion))}</span><small>OFF</small></span>`;
}

function promotionValueLabel(promotion) {
  if (promotion.discountType === 'free_shipping') return 'Frete grátis';
  return promotion.discountType === 'fixed'
    ? formatAdminCurrency(promotion.discountValue || 0).replace(/,00$/, '')
    : `${promotion.discountValue || 0}%`;
}

/** Nomes dos produtos (os apagados somem da lista). */
function promotionProductNames(promotion, products = adminState.products) {
  return promotion.productIds.map((id) => products.find((product) => product.id === id)?.nome).filter(Boolean);
}

/** "toda terça", "às sextas e sábados": o mesmo texto que o cliente vê no cardápio. */
function promotionWeekdaysText(weekdays) {
  if (!weekdays.length) return '';
  if (weekdays.length === 1) {
    const day = weekdays[0];
    return `${day === 0 || day === 6 ? 'todo' : 'toda'} ${PROMOTION_WEEKDAY_NAMES[day]}`;
  }
  if (weekdays.length >= 5) {
    const missing = PROMOTION_WEEKDAY_NAMES.filter((_name, day) => !weekdays.includes(day));
    return `todos os dias, exceto ${missing.join(' e ')}`;
  }
  const names = weekdays.map((day) => `${PROMOTION_WEEKDAY_NAMES[day]}s`);
  return `às ${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
}

/** Regras curtas do cartão: loja, período e dias. */
function promotionRules(promotion, units = adminState.units, now = Date.now()) {
  const rules = [promotion.unitId
    ? `só na loja ${units.find((unit) => unit.id === promotion.unitId)?.nome || '(loja apagada)'}`
    : 'todas as lojas'];
  if (promotion.startsAt != null && promotion.startsAt > now) rules.push(`começa ${formatCouponDate(promotion.startsAt)}`);
  if (promotion.endsAt != null) {
    rules.push(`${promotion.endsAt <= now ? 'terminou' : 'até'} ${formatCouponDate(promotion.endsAt)}`);
  } else {
    rules.push('sem data para acabar');
  }
  rules.push(promotion.weekdays.length ? promotionWeekdaysText(promotion.weekdays) : 'todos os dias');
  return rules;
}

function promotionCardHtml(promotion, now = Date.now()) {
  const status = promotion.status || 'live';
  const id = escapeAdminHtml(promotion.id);
  const productChips = promotion.discountType === 'free_shipping'
    ? `<span class="promotion-product-chip promotion-product-chip--all">🚚 ${escapeAdminHtml(freeShippingRuleText(promotion))}</span>${promotion.productIds.length ? promotionProductChipsHtml(promotion) : ''}`
    : promotion.productIds.length
    ? promotionProductChipsHtml(promotion)
    : '<span class="promotion-product-chip promotion-product-chip--all">🏪 Loja toda</span>';
  return `
    <article class="promotion-item promotion-item--${status}" data-promotion="${id}">
      ${promotionBadgeHtml(promotion, 'promotion-item__value')}
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="promotion-item__name">${escapeAdminHtml(promotion.name)}</h3>
          <span class="coupon-status promotion-status--${status}">${PROMOTION_STATUS[status].icon} ${PROMOTION_STATUS[status].label}</span>
        </div>
        <div class="mt-2 flex flex-wrap gap-1.5">${productChips}</div>
        <ul class="coupon-ticket__rules mt-2">${promotionRules(promotion, adminState.units, now).map((rule) => `<li>${escapeAdminHtml(rule)}</li>`).join('')}</ul>
        <div class="coupon-ticket__actions">
          <button type="button" data-promotion-edit="${id}">✏️ Editar</button>
          <button type="button" data-promotion-toggle="${id}">${promotion.active ? '⏸️ Pausar' : '▶️ Reativar'}</button>
          <button type="button" data-promotion-delete="${id}" class="coupon-ticket__danger">🗑️ Excluir</button>
        </div>
      </div>
    </article>`;
}

/* ---------- Formulário ---------- */
function selectedPromotionWeekdays(form) {
  return [...form.querySelectorAll('input[name="weekdays"]')].filter((input) => input.checked).map((input) => Number(input.value));
}

/** Formulário → corpo da API. Lança Error com a mensagem para o aviso. */
function readPromotionForm(form) {
  const name = String(promotionField(form, 'name').value || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2) throw new Error('Dê um nome ao desconto: é o que o cliente vê (ex.: Semana do Cenoura).');
  const discountType = promotionTypeValue(form);
  const common = readPromotionWhen(form);
  const scope = promotionField(form, 'scope').value === 'products' ? 'products' : 'all';
  const productIds = scope === 'products' ? [...adminState.promotionProductIds] : [];
  if (scope === 'products' && !productIds.length) throw new Error('Escolha pelo menos um produto (ou marque "Loja toda").');
  if (discountType === 'free_shipping') {
    const minSubtotalCents = parsePromotionMinSubtotal(promotionField(form, 'minSubtotal')?.value);
    if (minSubtotalCents === null) throw new Error('Informe o pedido mínimo do frete grátis (0 para qualquer pedido).');
    return { name, discountType, discountValue: 0, minSubtotalCents, productIds, ...common };
  }
  const rawValue = Number(String(promotionField(form, 'discountValue').value).replace(',', '.'));
  const discountValue = discountType === 'fixed' ? Math.round(rawValue * 100) : Math.round(rawValue);
  if (!Number.isFinite(rawValue) || discountValue < 1 || (discountType === 'percent' && discountValue > 100)) {
    throw new Error(discountType === 'percent' ? 'Informe uma porcentagem de 1 a 100.' : 'Informe o desconto em reais.');
  }
  return { name, discountType, discountValue, minSubtotalCents: 0, productIds, ...common };
}

/** Loja, começo, fim e dias da semana (iguais em todos os tipos). */
function readPromotionWhen(form) {
  const startsRaw = promotionField(form, 'startsAt').value;
  const startsAt = startsRaw ? new Date(startsRaw).getTime() : null;
  if (startsRaw && !Number.isFinite(startsAt)) throw new Error('A data de começo é inválida.');
  let endsAt = null;
  if (promotionField(form, 'endsByDate').checked) {
    endsAt = new Date(promotionField(form, 'endsAt').value).getTime();
    if (!Number.isFinite(endsAt)) throw new Error('Escolha a data e a hora em que o desconto termina.');
  }
  const weekdays = selectedPromotionWeekdays(form);
  if (!weekdays.length) throw new Error('Marque pelo menos um dia da semana.');
  return {
    unitId: promotionField(form, 'unitId').value || null,
    startsAt,
    endsAt,
    weekdays: weekdays.length === 7 ? [] : weekdays,
    active: adminState.editingPromotionId
      ? adminState.promotions.find((item) => item.id === adminState.editingPromotionId)?.active !== false
      : true,
  };
}

/** Rascunho tolerante, para a prévia enquanto o formulário está incompleto. */
function readPromotionDraft(form) {
  const discountType = promotionTypeValue(form);
  const valueField = promotionField(form, 'discountValue');
  const raw = Number(String(valueField.value || valueField.placeholder || '').replace(',', '.')) || 0;
  const weekdays = selectedPromotionWeekdays(form);
  const endsRaw = promotionField(form, 'endsByDate').checked ? new Date(promotionField(form, 'endsAt').value).getTime() : NaN;
  return {
    name: String(promotionField(form, 'name').value || '').trim() || 'Nome do desconto',
    discountType,
    discountValue: discountType === 'free_shipping' ? 0 : discountType === 'fixed' ? Math.round(raw * 100) : Math.round(raw),
    minSubtotalCents: discountType === 'free_shipping' ? parsePromotionMinSubtotal(promotionField(form, 'minSubtotal')?.value) ?? 0 : 0,
    productIds: promotionField(form, 'scope').value === 'products' ? [...adminState.promotionProductIds] : [],
    weekdays: weekdays.length === 7 ? [] : weekdays,
    endsAt: Number.isFinite(endsRaw) ? endsRaw : null,
  };
}

/** Prévia "assim aparece no cardápio": cartão do produto com etiqueta e preço riscado. */
function promotionPreviewHtml(draft, products = adminState.products) {
  if (draft.discountType === 'free_shipping') return freeShippingPreviewHtml(draft, products);
  const chosen = draft.productIds.map((id) => products.find((product) => product.id === id)).filter(Boolean);
  const sample = chosen[0] || products.find((product) => product.disponivel !== false && Number.isFinite(product.preco))
    || { nome: 'Bolo de Cenoura', preco: 30 };
  const listCents = Math.round((Number(sample.preco) || 0) * 100);
  const discount = draft.discountType === 'percent' ? Math.round((listCents * draft.discountValue) / 100) : draft.discountValue;
  const cents = Math.max(0, listCents - Math.min(listCents, discount));
  const tag = draft.discountType === 'percent' ? `-${draft.discountValue}%` : `-${formatAdminCurrency(draft.discountValue).replace(/,00$/, '')}`;
  const time = draft.endsAt != null ? `até ${formatCouponDate(draft.endsAt)}` : promotionWeekdaysText(draft.weekdays);
  const scope = draft.productIds.length
    ? (chosen.length === 1 ? `em ${chosen[0].nome}` : `em ${chosen.length} produtos`)
    : 'em toda a loja';
  return `
    <div class="promotion-preview-card">
      <div class="promotion-preview-card__photo">
        ${sample.imagem ? `<img src="${escapeAdminHtml(sample.imagem)}" alt="" class="h-full w-full object-cover" />` : '<span aria-hidden="true">🍰</span>'}
        <span class="promo-tag" aria-hidden="true"><span class="promo-tag__body">${escapeAdminHtml(tag)}<small>OFF</small></span></span>
      </div>
      <div class="p-4">
        <p class="font-serif text-lg font-semibold leading-snug text-bolaria-oliveDark">${escapeAdminHtml(sample.nome)}</p>
        <p class="promo-line">🏷️ ${escapeAdminHtml(draft.name)}${time ? `<span class="promo-line__time"> · ${escapeAdminHtml(time)}</span>` : ''}</p>
        <p class="mt-3 text-sm font-semibold"><s class="promo-old">${escapeAdminHtml(formatAdminCurrency(listCents))}</s>
          <span class="promo-new text-base">${escapeAdminHtml(formatAdminCurrency(cents))}</span></p>
      </div>
    </div>
    <p class="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-bolaria-forest/60">Na faixa "Ofertas de hoje"</p>
    <div class="promo-card mt-2 w-full" aria-hidden="true">
      <span class="promo-card__value"><span>${escapeAdminHtml(promotionValueLabel(draft))}</span><small>OFF</small></span>
      <span class="promo-card__body">
        <span class="promo-card__name">${escapeAdminHtml(draft.name)}</span>
        <span class="promo-card__scope">${escapeAdminHtml(scope)}</span>
        ${time ? `<span class="promo-card__time">⏰ ${escapeAdminHtml(time)}</span>` : ''}
      </span>
    </div>`;
}

/** Prévia do frete grátis: a faixa "Ofertas de hoje", o selo no produto e a linha do frete na sacola. */
function freeShippingPreviewHtml(draft, products = adminState.products) {
  const time = draft.endsAt != null ? `até ${formatCouponDate(draft.endsAt)}` : promotionWeekdaysText(draft.weekdays);
  const chosen = draft.productIds.map((id) => products.find((product) => product.id === id)).filter(Boolean);
  return `
    <p class="text-xs font-bold uppercase tracking-[0.18em] text-bolaria-forest/60">Na faixa "Ofertas de hoje"</p>
    <div class="promo-card mt-2 w-full" aria-hidden="true">
      ${promotionBadgeHtml(draft, 'promo-card__value')}
      <span class="promo-card__body">
        <span class="promo-card__name">${escapeAdminHtml(draft.name)}</span>
        <span class="promo-card__scope">${escapeAdminHtml(freeShippingRuleText(draft))}</span>
        ${time ? `<span class="promo-card__time">⏰ ${escapeAdminHtml(time)}</span>` : ''}
      </span>
    </div>
    ${chosen.length ? `<p class="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-bolaria-forest/60">Na foto ${chosen.length === 1 ? 'do produto' : `dos ${chosen.length} produtos`}</p>
    <p class="mt-2"><span class="shipping-badge rounded-full px-3 py-1 text-xs font-bold">🚚 Frete grátis</span>
      <span class="ml-1 text-xs text-bolaria-forest/70">${escapeAdminHtml(chosen.slice(0, 3).map((product) => product.nome).join(', '))}${chosen.length > 3 ? '…' : ''}</span></p>` : ''}
    <p class="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-bolaria-forest/60">Na sacola, com Entrega</p>
    <div class="mt-2 flex items-center justify-between rounded-2xl bg-white p-3 text-sm font-semibold ring-1 ring-black/5">
      <span>🚚 Frete</span><span class="text-[#1E8A39]">Frete grátis</span>
    </div>
    <p class="mt-2 text-xs text-bolaria-forest/70">${chosen.length
    ? 'Sem um desses produtos, a sacola sugere: "Leve … e ganhe frete grátis". Basta um deles no pedido. '
    : ''}${draft.minSubtotalCents > 0
    ? `Abaixo de ${escapeAdminHtml(formatAdminCurrency(draft.minSubtotalCents))} (o pedido inteiro), a sacola mostra quanto falta para o frete grátis.`
    : chosen.length ? 'Sem pedido mínimo.' : 'Vale para qualquer pedido de entrega, mesmo nas lojas com frete a combinar.'}</p>`;
}

/** Lista de produtos com caixas de seleção, agrupada por categoria e filtrada pela busca. */
function renderPromotionProductPicker() {
  const list = admin$('#promotion-product-list');
  if (!list) return;
  const query = normalizeText(adminState.promotionProductQuery);
  // Cardápio por loja: com uma loja escolhida, só os produtos dela (e os já marcados, com aviso).
  const form = admin$('#promotion-form');
  const unitId = form ? promotionField(form, 'unitId')?.value || '' : '';
  const outsideUnit = (product) => Boolean(unitId) && !productInUnit(product, unitId);
  const products = adminState.products.filter((product) => (!query || normalizeText(product.nome).includes(query))
    && (!outsideUnit(product) || adminState.promotionProductIds.has(product.id)));
  const groups = adminState.categories
    .map((category) => ({ category, items: products.filter((product) => product.categoria === category.id) }))
    .filter((group) => group.items.length);
  const loose = products.filter((product) => !adminState.categories.some((category) => category.id === product.categoria));
  if (loose.length) groups.push({ category: { nome: 'Sem categoria' }, items: loose });
  list.innerHTML = groups.length ? groups.map(({ category, items }) => `
    <p class="promotion-picker__group">${escapeAdminHtml(category.nome)}</p>
    ${items.map((product) => `
      <label class="promotion-picker__item">
        <input type="checkbox" data-promotion-product="${escapeAdminHtml(product.id)}" ${adminState.promotionProductIds.has(product.id) ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" />
        <span class="min-w-0 flex-1 truncate">${escapeAdminHtml(product.nome)}${outsideUnit(product) ? ' <span class="text-xs font-semibold text-red-700">⚠️ não está nesta loja</span>' : ''}</span>
        <span class="shrink-0 text-xs text-bolaria-forest/60">${Number.isFinite(product.preco) ? escapeAdminHtml(formatAdminCurrency(Math.round(product.preco * 100))) : ''}${product.tamanhos?.length ? ' ou mais' : ''}</span>
      </label>`).join('')}`).join('')
    : '<p class="p-3 text-sm text-bolaria-forest/60">Nenhum produto encontrado.</p>';
  renderPromotionProductCount();
}

function renderPromotionProductCount() {
  const count = adminState.promotionProductIds.size;
  admin$('#promotion-product-count').textContent = `${count} ${count === 1 ? 'produto escolhido' : 'produtos escolhidos'}`;
}

/** Liga/desliga os campos dependentes e redesenha a prévia. */
function updatePromotionForm(form = admin$('#promotion-form')) {
  if (!form) return;
  const type = promotionTypeValue(form);
  const freeShipping = type === 'free_shipping';
  // Frete grátis: sem valor; pedido mínimo (padrão R$ 0 = qualquer pedido) e, opcional, os produtos
  // (basta um deles na sacola). "Aplica em" muda de texto.
  admin$('#promotion-value-box')?.classList.toggle('hidden', freeShipping);
  admin$('#promotion-free-shipping')?.classList.toggle('hidden', !freeShipping);
  const scopeLegend = admin$('#promotion-scope-legend');
  if (scopeLegend) scopeLegend.textContent = freeShipping ? 'Frete grátis quando a sacola tiver' : 'Aplica em';
  const scopeAll = admin$('#promotion-scope-all');
  if (scopeAll) scopeAll.textContent = freeShipping ? '🛍️ Qualquer produto' : '🏪 Loja toda';
  admin$('#promotion-scope-note')?.classList.toggle('hidden', !freeShipping);
  const valueField = promotionField(form, 'discountValue');
  if (valueField) valueField.required = !freeShipping;
  const note = admin$('#promotion-free-shipping-note');
  if (note && freeShipping) {
    const min = parsePromotionMinSubtotal(promotionField(form, 'minSubtotal')?.value);
    const withProducts = promotionField(form, 'scope').value === 'products' ? ' com um dos produtos escolhidos' : '';
    note.textContent = min === null ? 'Valor inválido: use só números, como 80 ou 79,90.'
      : min === 0 ? `Com R$ 0, todo pedido de entrega${withProducts} sai com frete grátis.`
        : `Entregas${withProducts} a partir de ${formatAdminCurrency(min)} (o pedido inteiro, em produtos, já com as promoções e antes do cupom) saem com frete grátis.`;
  }
  const fixed = type === 'fixed';
  admin$('#promotion-value-prefix').classList.toggle('hidden', !fixed);
  admin$('#promotion-value-suffix').classList.toggle('hidden', fixed);
  const valueInput = promotionField(form, 'discountValue');
  valueInput.step = fixed ? '0.01' : '1';
  valueInput.max = fixed ? '' : '100';
  const products = promotionField(form, 'scope').value === 'products';
  admin$('#promotion-products').classList.toggle('hidden', !products);
  promotionField(form, 'endsAt').disabled = !promotionField(form, 'endsByDate').checked;
  admin$('#promotion-preview').innerHTML = promotionPreviewHtml(readPromotionDraft(form));
}

function renderPromotionUnitOptions() {
  const select = admin$('#promotion-form')?.elements.namedItem('unitId');
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">Todas as lojas</option>${adminState.units
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`).join('')}`;
  select.value = current;
}

function resetPromotionForm() {
  const form = admin$('#promotion-form');
  if (!form) return;
  form.reset();
  adminState.editingPromotionId = '';
  adminState.promotionProductIds = new Set();
  adminState.promotionProductQuery = '';
  admin$('#promotion-form-heading').textContent = 'Novo desconto';
  admin$('#promotion-submit').textContent = 'Criar desconto';
  admin$('#promotion-cancel-edit').classList.add('hidden');
  renderPromotionProductPicker();
  updatePromotionForm(form);
}

function editPromotion(promotionId) {
  const promotion = adminState.promotions.find((item) => item.id === promotionId);
  const form = admin$('#promotion-form');
  if (!promotion || !form) return;
  adminState.editingPromotionId = promotion.id;
  promotionField(form, 'name').value = promotion.name;
  for (const radio of form.querySelectorAll('input[name="discountType"]')) radio.checked = radio.value === promotion.discountType;
  promotionField(form, 'discountValue').value = promotion.discountType === 'free_shipping' ? ''
    : promotion.discountType === 'fixed' ? (promotion.discountValue / 100).toFixed(2) : String(promotion.discountValue);
  promotionField(form, 'minSubtotal').value = promotion.minSubtotalCents
    ? (promotion.minSubtotalCents / 100).toFixed(2).replace('.', ',') : '0';
  for (const radio of form.querySelectorAll('input[name="scope"]')) {
    radio.checked = radio.value === (promotion.productIds.length ? 'products' : 'all');
  }
  adminState.promotionProductIds = new Set(promotion.productIds);
  promotionField(form, 'unitId').value = promotion.unitId || '';
  promotionField(form, 'startsAt').value = promotion.startsAt != null ? datetimeLocalValue(promotion.startsAt) : '';
  promotionField(form, 'endsByDate').checked = promotion.endsAt != null;
  promotionField(form, 'endsAt').value = promotion.endsAt != null ? datetimeLocalValue(promotion.endsAt) : '';
  for (const box of form.querySelectorAll('input[name="weekdays"]')) {
    box.checked = !promotion.weekdays.length || promotion.weekdays.includes(Number(box.value));
  }
  admin$('#promotion-form-heading').textContent = `Editar "${promotion.name}"`;
  admin$('#promotion-submit').textContent = 'Salvar alterações';
  admin$('#promotion-cancel-edit').classList.remove('hidden');
  renderPromotionProductPicker();
  updatePromotionForm(form);
  form.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

/* ---------- Lista e ações ---------- */
function renderPromotions() {
  const list = admin$('#promotion-list');
  if (!list) return;
  renderPromotionUnitOptions();
  if (!adminState.promotions.length) {
    list.innerHTML = '<p class="rounded-2xl bg-bolaria-cream p-5 text-center text-sm text-bolaria-forest/70">Nenhum desconto ainda. Crie o primeiro acima: ele aparece no cardápio com etiqueta e preço riscado.</p>';
    return;
  }
  const order = { live: 0, 'off-day': 1, scheduled: 2, paused: 3, ended: 4 };
  list.innerHTML = [...adminState.promotions]
    .sort((left, right) => (order[left.status] ?? 9) - (order[right.status] ?? 9) || right.createdAt - left.createdAt)
    .map((promotion) => promotionCardHtml(promotion)).join('');
}

async function loadPromotions() {
  const { promotions } = await adminRequest('/api/admin/promotions');
  adminState.promotions = Array.isArray(promotions) ? promotions : [];
  renderPromotions();
  renderPromotionProductPicker();
  updatePromotionForm();
}

async function savePromotion(event) {
  event.preventDefault();
  const form = event.currentTarget || event.target;
  const body = readPromotionForm(form);
  const editing = adminState.editingPromotionId;
  const { promotion } = await adminRequest(editing ? `/api/admin/promotions/${encodeURIComponent(editing)}` : '/api/admin/promotions', {
    method: editing ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  });
  resetPromotionForm();
  await loadPromotions();
  const live = promotion.status === 'live' ? ' Já está no cardápio (pode levar até 1 minuto para aparecer).' : '';
  showFeedback(editing ? `Desconto "${promotion.name}" atualizado.${live}` : `Desconto "${promotion.name}" criado.${live}`);
}

function promotionBody(promotion, changes = {}) {
  const { name, discountType, discountValue, minSubtotalCents, productIds, unitId, startsAt, endsAt, weekdays, active } = { ...promotion, ...changes };
  return { name, discountType, discountValue, minSubtotalCents: minSubtotalCents ?? 0, productIds, unitId, startsAt, endsAt, weekdays, active };
}

async function togglePromotionActive(promotionId) {
  const promotion = adminState.promotions.find((item) => item.id === promotionId);
  if (!promotion) return;
  // Produtos apagados saem da lista (o Worker recusa ids que não existem mais).
  const productIds = promotion.productIds.filter((id) => adminState.products.some((product) => product.id === id));
  if (promotion.productIds.length && !productIds.length) {
    throw new Error('Os produtos deste desconto foram apagados. Edite e escolha outros, ou exclua o desconto.');
  }
  const { promotion: updated } = await adminRequest(`/api/admin/promotions/${encodeURIComponent(promotionId)}`, {
    method: 'PUT',
    body: JSON.stringify(promotionBody(promotion, { productIds, active: !promotion.active })),
  });
  await loadPromotions();
  showFeedback(updated.active ? `Desconto "${updated.name}" reativado.` : `Desconto "${updated.name}" pausado: sai do cardápio até reativar.`);
}

async function deletePromotion(promotionId) {
  const promotion = adminState.promotions.find((item) => item.id === promotionId);
  if (!promotion) return;
  if (!(await askConfirm(`Excluir o desconto "${promotion.name}"? Para só tirar do cardápio por um tempo, use "Pausar".\n\nPedidos já feitos mantêm o preço com desconto.`, { title: 'Excluir desconto', okLabel: 'Excluir', danger: true }))) return;
  await adminRequest(`/api/admin/promotions/${encodeURIComponent(promotionId)}`, { method: 'DELETE' });
  if (adminState.editingPromotionId === promotionId) resetPromotionForm();
  await loadPromotions();
  showFeedback(`Desconto "${promotion.name}" excluído.`);
}

async function handlePromotionListClick(event) {
  const edit = event.target.closest('[data-promotion-edit]');
  const toggle = event.target.closest('[data-promotion-toggle]');
  const remove = event.target.closest('[data-promotion-delete]');
  if (edit) editPromotion(edit.dataset.promotionEdit);
  else if (toggle) await togglePromotionActive(toggle.dataset.promotionToggle);
  else if (remove) await deletePromotion(remove.dataset.promotionDelete);
}

/* ---------- Seletor Cupons | Descontos ---------- */
function showDiscountView(view) {
  const target = view === 'descontos' ? 'descontos' : 'cupons';
  document.querySelectorAll('[data-discount-view]').forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.discountView === target));
  });
  document.querySelectorAll('[data-discount-panel]').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.discountPanel !== target);
  });
  try {
    localStorage.setItem(DISCOUNT_VIEW_KEY, target);
  } catch {
    // sem armazenamento: só não lembra a escolha
  }
}

/** Liga os eventos (chamado no DOMContentLoaded do main.js). */
function setupPromotionForm() {
  const form = admin$('#promotion-form');
  if (!form) return;
  document.querySelectorAll('[data-discount-view]').forEach((button) => {
    button.addEventListener('click', () => showDiscountView(button.dataset.discountView));
  });
  let stored = 'cupons';
  try {
    stored = localStorage.getItem(DISCOUNT_VIEW_KEY) || 'cupons';
  } catch {
    // padrão: cupons
  }
  showDiscountView(stored);

  form.addEventListener('submit', (event) => {
    savePromotion(event).catch((error) => showFeedback(error.message, true));
  });
  form.addEventListener('input', () => updatePromotionForm(form));
  form.addEventListener('change', (event) => {
    const box = event.target.closest?.('[data-promotion-product]');
    if (box) {
      if (box.checked) adminState.promotionProductIds.add(box.dataset.promotionProduct);
      else adminState.promotionProductIds.delete(box.dataset.promotionProduct);
      renderPromotionProductCount(); // sem redesenhar a lista: ela não pula enquanto se marca
    }
    if (event.target.name === 'unitId') renderPromotionProductPicker();
    updatePromotionForm(form);
  });
  admin$('#promotion-product-search').addEventListener('input', (event) => {
    adminState.promotionProductQuery = event.target.value;
    renderPromotionProductPicker();
  });
  admin$('#promotion-products').addEventListener('click', (event) => {
    const action = event.target.closest('[data-promotion-select]');
    if (!action) return;
    if (action.dataset.promotionSelect === 'none') adminState.promotionProductIds.clear();
    else {
      admin$('#promotion-product-list').querySelectorAll('[data-promotion-product]')
        .forEach((box) => adminState.promotionProductIds.add(box.dataset.promotionProduct));
    }
    renderPromotionProductPicker();
    updatePromotionForm(form);
  });
  form.querySelector('[data-promotion-quick-dates]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-promotion-days]');
    if (!button) return;
    const days = button.dataset.promotionDays === 'month' ? 'month' : Number(button.dataset.promotionDays);
    promotionField(form, 'endsByDate').checked = true;
    promotionField(form, 'endsAt').value = datetimeLocalValue(quickCouponExpiry(days));
    updatePromotionForm(form);
  });
  admin$('#promotion-cancel-edit').addEventListener('click', resetPromotionForm);
  admin$('#promotion-refresh').addEventListener('click', () => {
    loadPromotions().catch((error) => showFeedback(error.message, true));
  });
  admin$('#promotion-list').addEventListener('click', (event) => {
    handlePromotionListClick(event).catch((error) => showFeedback(error.message, true));
  });
  renderPromotionProductPicker();
  updatePromotionForm(form);
}
