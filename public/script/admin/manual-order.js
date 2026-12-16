// Painel · Lançar pedido (aba Pedidos): pedido que chegou por telefone, Instagram ou balcão.
// Nasce aprovado (POST /api/admin/orders) com as mesmas regras do cardápio; o Worker recalcula tudo.

function manualOrderState() {
  adminState.manualOrder ||= { items: [], agendaDays: [] };
  return adminState.manualOrder;
}

function manualUnitId(form = admin$('#manual-order-form')) {
  return form?.elements.namedItem('unitId')?.value || '';
}

/** Produtos que a loja pode vender agora: disponíveis e no cardápio dela. */
function manualOrderProducts(unitId) {
  return adminState.products.filter((product) => product.disponivel !== false && productInUnit(product, unitId));
}

function renderManualProductOptions() {
  const select = admin$('#manual-product');
  if (!select) return;
  const unitId = manualUnitId();
  const products = manualOrderProducts(unitId);
  const byCategory = adminState.categories.map((category) => ({
    category, items: products.filter((product) => product.categoria === category.id),
  })).filter((group) => group.items.length);
  select.innerHTML = '<option value="">Escolha o produto…</option>' + byCategory.map(({ category, items }) => `
    <optgroup label="${escapeAdminHtml(category.nome)}">${items.map((product) =>
    `<option value="${escapeAdminHtml(product.id)}">${escapeAdminHtml(product.nome)}</option>`).join('')}</optgroup>`).join('');
  renderManualSizeOptions();
}

function renderManualSizeOptions() {
  const product = adminState.products.find((item) => item.id === admin$('#manual-product')?.value);
  const select = admin$('#manual-size');
  if (!select) return;
  const sizes = (product?.tamanhos || []).filter((size) => size.disponivel !== false);
  select.classList.toggle('hidden', !sizes.length);
  select.innerHTML = sizes.map((size) =>
    `<option value="${escapeAdminHtml(size.id)}">${escapeAdminHtml(size.nome)} · ${formatAdminCurrency(Math.round(size.preco * 100))}</option>`).join('');
}

/** Junta o item à lista (mesmo produto e tamanho somam a quantidade). */
function addManualItem(productId, variantId, quantity) {
  const product = adminState.products.find((item) => item.id === productId);
  if (!product) throw new Error('Escolha um produto.');
  const size = variantId ? (product.tamanhos || []).find((item) => item.id === variantId) : null;
  if (product.tamanhos?.length && !size) throw new Error(`Escolha o tamanho de "${product.nome}".`);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw new Error('A quantidade vai de 1 a 99.');
  const state = manualOrderState();
  const key = size ? `${product.id}|${size.id}` : product.id;
  const existing = state.items.find((item) => item.key === key);
  if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
  else {
    state.items.push({
      key,
      productId: product.id,
      variantId: size?.id,
      name: size ? `${product.nome} · ${size.nome}` : product.nome,
      priceCents: Math.round((size ? size.preco : product.preco) * 100),
      quantity,
    });
  }
  renderManualItems();
}

function renderManualItems() {
  const state = manualOrderState();
  const list = admin$('#manual-items');
  if (!list) return;
  list.innerHTML = state.items.map((item, index) => `
    <li class="flex items-center justify-between gap-2 py-1.5">
      <span class="min-w-0 flex-1 truncate">${item.quantity} × ${escapeAdminHtml(item.name)}</span>
      <span class="shrink-0 text-xs text-bolaria-forest/70">${formatAdminCurrency(item.priceCents * item.quantity)}</span>
      <button type="button" data-manual-remove="${index}" class="shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50" aria-label="Tirar ${escapeAdminHtml(item.name)}">Tirar</button>
    </li>`).join('') || '<li class="py-1.5 text-xs text-bolaria-forest/60">Nenhum item ainda.</li>';
  const subtotal = state.items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
  admin$('#manual-subtotal').textContent = state.items.length
    ? `Subtotal pela tabela: ${formatAdminCurrency(subtotal)}. Promoções e cupom entram na conta do sistema ao lançar.`
    : '';
}

/** Corpo do POST /api/admin/orders a partir dos campos do formulário e dos itens. */
function manualOrderBody(values, items) {
  if (!values.unitId) throw new Error('Escolha a loja.');
  if (!values.customerName.trim()) throw new Error('Informe o nome do cliente.');
  const phone = values.customerPhone.replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 13) throw new Error('Informe o WhatsApp do cliente com DDD.');
  if (!items.length) throw new Error('Adicione ao menos um item.');
  const body = {
    unitId: values.unitId,
    customerName: values.customerName.trim(),
    customerPhone: phone,
    fulfillment: values.fulfillment === 'delivery' ? 'delivery' : 'pickup',
    items: items.map((item) => (item.variantId
      ? { productId: item.productId, variantId: item.variantId, quantity: item.quantity }
      : { productId: item.productId, quantity: item.quantity })),
  };
  if (body.fulfillment === 'delivery') {
    if (!values.address.trim()) throw new Error('Informe o endereço de entrega.');
    const fee = parseDeliveryFeeInput(values.deliveryFee);
    if (fee === null) throw new Error('Informe o frete da entrega (0 para frete grátis).');
    body.address = values.address.trim();
    body.deliveryFeeCents = fee;
  }
  if (values.when === 'schedule') {
    if (!values.scheduleDate || !values.scheduleSlot) throw new Error('Escolha o dia e a faixa do agendamento.');
    body.agendamento = { data: values.scheduleDate, faixa: values.scheduleSlot };
  }
  if (values.couponCode.trim()) body.couponCode = values.couponCode.trim().toUpperCase();
  if (values.notes.trim()) body.notes = values.notes.trim();
  return body;
}

function manualFormValues(form = admin$('#manual-order-form')) {
  const value = (name) => form.elements.namedItem(name)?.value || '';
  const checked = (name) => form.querySelector(`input[name="${name}"]:checked`)?.value || '';
  return {
    unitId: value('unitId'), customerName: value('customerName'), customerPhone: value('customerPhone'),
    fulfillment: checked('fulfillment'), address: value('address'), deliveryFee: value('deliveryFee'),
    when: checked('when'), scheduleDate: value('scheduleDate'), scheduleSlot: value('scheduleSlot'),
    couponCode: value('couponCode'), notes: value('notes'),
  };
}

/** Mostra endereço e frete na entrega (o frete vem com o frete fixo da loja) e a agenda ao agendar. */
function updateManualOrderFields(form = admin$('#manual-order-form')) {
  if (!form) return;
  const values = manualFormValues(form);
  const delivery = values.fulfillment === 'delivery';
  form.querySelector('[data-manual-delivery]').classList.toggle('hidden', !delivery);
  const feeInput = form.elements.namedItem('deliveryFee');
  const unit = adminState.units.find((item) => item.id === values.unitId);
  if (delivery && !feeInput.value && Number.isSafeInteger(unit?.deliveryFeeCents)) {
    feeInput.value = (unit.deliveryFeeCents / 100).toFixed(2).replace('.', ',');
  }
  form.querySelector('[data-manual-schedule]').classList.toggle('hidden', values.when !== 'schedule');
}

function renderManualSlots(form = admin$('#manual-order-form')) {
  const state = manualOrderState();
  const day = state.agendaDays.find((item) => item.date === form.elements.namedItem('scheduleDate').value);
  form.elements.namedItem('scheduleSlot').innerHTML = (day?.slots || []).map((slot) =>
    `<option value="${escapeAdminHtml(slot.id)}" ${slot.disponivel ? '' : 'disabled'}>${escapeAdminHtml(slot.label)}${slot.disponivel ? ` · ${slot.vagas} vaga(s)` : ' · lotada'}</option>`).join('');
}

/** Dias e faixas com vaga da loja, para os itens escolhidos (a antecedência dos itens sob encomenda conta). */
async function loadManualAgenda(form = admin$('#manual-order-form')) {
  const state = manualOrderState();
  const unitId = manualUnitId(form);
  const note = form.querySelector('[data-manual-schedule-note]');
  if (!unitId) return;
  const ids = [...new Set(state.items.map((item) => item.productId))].join(',');
  const result = await adminRequest(`/api/units/${encodeURIComponent(unitId)}/agenda${ids ? `?itens=${encodeURIComponent(ids)}` : ''}`);
  state.agendaDays = Array.isArray(result.days) ? result.days : [];
  form.elements.namedItem('scheduleDate').innerHTML = state.agendaDays.map((day) =>
    `<option value="${escapeAdminHtml(day.date)}">${escapeAdminHtml(day.label)}</option>`).join('');
  note.textContent = state.agendaDays.length ? '' : 'A agenda desta loja está desligada ou sem dias livres (veja "Lojas e backup").';
  renderManualSlots(form);
}

function openManualOrder() {
  const dialog = admin$('#manual-order');
  const form = admin$('#manual-order-form');
  if (!adminState.units.length) throw new Error('Cadastre uma loja antes de lançar pedidos.');
  form.reset();
  manualOrderState().items = [];
  manualOrderState().agendaDays = [];
  form.elements.namedItem('unitId').innerHTML = adminState.units
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`).join('');
  renderManualProductOptions();
  renderManualItems();
  updateManualOrderFields(form);
  dialog.showModal();
}

async function submitManualOrder(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = manualOrderBody(manualFormValues(form), manualOrderState().items);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const order = await adminRequest('/api/admin/orders', { method: 'POST', body: JSON.stringify(body) });
    admin$('#manual-order').close();
    const receiptError = await showApprovedOrder(order.id);
    showFeedback(receiptError
      ? `Pedido ${order.number} de ${order.customerName} lançado e aprovado, mas o PDF não foi gerado (${receiptError.message}).`
      : `Pedido ${order.number} de ${order.customerName} lançado e aprovado. Envie a confirmação pelo WhatsApp no cartão do pedido.`, Boolean(receiptError));
  } finally {
    button.disabled = false;
  }
}

function setupManualOrder() {
  const form = admin$('#manual-order-form');
  if (!form) return;
  const fail = (error) => showFeedback(error.message, true);
  admin$('#new-manual-order').addEventListener('click', () => {
    try { openManualOrder(); } catch (error) { fail(error); }
  });
  form.addEventListener('submit', (event) => submitManualOrder(event).catch(fail));
  form.addEventListener('click', (event) => {
    if (event.target.closest('[data-manual-close]')) admin$('#manual-order').close();
    const remove = event.target.closest('[data-manual-remove]');
    if (remove) {
      manualOrderState().items.splice(Number(remove.dataset.manualRemove), 1);
      renderManualItems();
    }
    if (event.target.closest('#manual-add-item')) {
      try {
        addManualItem(admin$('#manual-product').value, admin$('#manual-size').value || undefined, Number(admin$('#manual-quantity').value));
        admin$('#manual-quantity').value = '1';
        if (manualFormValues(form).when === 'schedule') loadManualAgenda(form).catch(fail);
      } catch (error) { fail(error); }
    }
  });
  form.addEventListener('change', (event) => {
    const name = event.target.name || event.target.id;
    if (name === 'unitId') {
      // Outra loja: os produtos e a agenda mudam; itens de fora da loja saem da lista.
      const unitId = manualUnitId(form);
      const state = manualOrderState();
      state.items = state.items.filter((item) => {
        const product = adminState.products.find((candidate) => candidate.id === item.productId);
        return product && productInUnit(product, unitId);
      });
      form.elements.namedItem('deliveryFee').value = '';
      renderManualProductOptions();
      renderManualItems();
    }
    if (name === 'manual-product') renderManualSizeOptions();
    if (name === 'scheduleDate') renderManualSlots(form);
    updateManualOrderFields(form);
    if ((name === 'when' || name === 'unitId') && manualFormValues(form).when === 'schedule') loadManualAgenda(form).catch(fail);
  });
}
