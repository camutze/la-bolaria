// Painel · motoboys: cadastro por loja (Super Admin) e tela "🛵 Entregas" (vínculo, ordem, despacho e contador, I33).

function formatCourierPhone(phone) {
  const digits = String(phone || '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return phone || '';
}

function safeStoreLocationUrl(url) {
  const value = String(url || '').trim();
  return /^https:\/\//i.test(value) ? value : '';
}

function buildCourierWhatsAppMessage(courier, orders, routeUrl, unitName, storeLocationUrl = '', startUrl = '') {
  const header = `🛵 *Rota de entregas · La Bolaria${unitName ? ` ${unitName}` : ''}* (${orders.length} ${orders.length === 1 ? 'entrega' : 'entregas'})`;
  const lines = [header];
  const storeLink = safeStoreLocationUrl(storeLocationUrl);
  if (storeLink) lines.push(`🏪 *Retirada na loja:* ${storeLink}`);
  if (startUrl) lines.push(`▶️ *Iniciar entrega (baixa automática em 1h):* ${startUrl}`);
  lines.push('');
  orders.forEach((order, index) => {
    const num = index + 1;
    const items = (order.items || []).map((item) => `${item.quantity}x ${item.name}`).join(', ');
    lines.push(`*${num}º — ${order.customerName}* (#${order.number || order.id.slice(0, 8)})`);
    lines.push(`📍 ${order.deliveryAddress || 'Endereço não informado'}`);
    if (order.customerPhone) lines.push(`📞 ${formatCourierPhone(order.customerPhone)}`);
    if (items) lines.push(`🎂 ${items}`);
    if (order.deliveryFeeCents != null) lines.push(`💵 Frete: ${formatAdminCurrency(order.deliveryFeeCents)}`);
    if (order.notes) lines.push(`📝 Obs.: ${order.notes}`);
    lines.push('');
  });
  if (routeUrl) {
    lines.push('🗺️ *Rota completa na ordem:*');
    lines.push(routeUrl);
  }
  return lines.join('\n').trim();
}

function courierWhatsAppUrl(phone, text) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return `https://api.whatsapp.com/send?phone=${encodeURIComponent(digits)}&text=${encodeURIComponent(text)}`;
}

async function loadCouriers(unitId = '') {
  const query = unitId ? `?unit=${encodeURIComponent(unitId)}` : '';
  const result = await adminRequest(`/api/admin/couriers${query}`);
  if (Array.isArray(result.couriers)) adminState.couriers = result.couriers;
  renderCouriersAdminList();
  if (adminState.orderView === 'deliveries') renderDeliveriesPanel();
  return adminState.couriers;
}

function currentDeliveryUnitId() {
  if (isCashier()) return adminState.session?.unitId || '';
  if (adminState.deliveryUnitFilter && adminState.units.some((u) => u.id === adminState.deliveryUnitFilter)) {
    return adminState.deliveryUnitFilter;
  }
  return adminState.units[0]?.id || '';
}

function renderCouriersAdminList() {
  const container = admin$('#couriers-admin-list');
  const unitSelect = admin$('#courier-create-form')?.elements?.namedItem('unitId');
  if (unitSelect) {
    const current = unitSelect.value;
    unitSelect.innerHTML = adminState.units
      .map((u) => `<option value="${escapeAdminHtml(u.id)}">${escapeAdminHtml(u.nome)}</option>`)
      .join('');
    if (current && adminState.units.some((u) => u.id === current)) unitSelect.value = current;
  }
  if (!container) return;
  if (!adminState.units.length) {
    container.innerHTML = '<p class="text-sm text-bolaria-forest/70">Crie uma loja primeiro para cadastrar motoboys.</p>';
    return;
  }
  const byUnit = new Map(adminState.units.map((u) => [u.id, []]));
  for (const courier of adminState.couriers) {
    if (byUnit.has(courier.unitId)) byUnit.get(courier.unitId).push(courier);
  }
  container.innerHTML = adminState.units.map((unit) => {
    const list = byUnit.get(unit.id) || [];
    const rows = list.length
      ? list.map((c) => `
        <form data-courier-edit="${escapeAdminHtml(c.id)}" class="flex flex-wrap items-center gap-2 rounded-2xl border border-bolaria-sage/30 bg-bolaria-cream p-3">
          <input name="name" value="${escapeAdminHtml(c.name)}" maxlength="80" required aria-label="Nome do motoboy" class="min-w-[10rem] flex-1 rounded-xl border border-bolaria-sage/40 bg-white px-3 py-1.5 text-sm" />
          <input name="phone" value="${escapeAdminHtml(formatCourierPhone(c.phone))}" type="tel" maxlength="20" required aria-label="WhatsApp do motoboy" class="w-40 rounded-xl border border-bolaria-sage/40 bg-white px-3 py-1.5 text-sm" />
          <label class="inline-flex items-center gap-1.5 text-xs font-semibold">
            <input name="active" type="checkbox" ${c.active ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" />
            Ativo
          </label>
          <span class="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-bolaria-forest/80">${c.deliveredCount} feita(s) · ${formatAdminCurrency(c.deliveredFeeCents)}</span>
          <button type="submit" class="rounded-full bg-bolaria-olive px-3 py-1.5 text-xs font-semibold text-white hover:bg-bolaria-oliveDark">Salvar</button>
          <button type="button" data-courier-delete="${escapeAdminHtml(c.id)}" class="rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50">Excluir</button>
        </form>
      `).join('')
      : '<p class="text-xs text-bolaria-forest/65">Nenhum motoboy cadastrado nesta loja.</p>';
    return `
      <div class="space-y-2 rounded-2xl border border-bolaria-sage/25 p-4">
        <h3 class="font-semibold text-bolaria-oliveDark">${escapeAdminHtml(unit.nome)}</h3>
        <div class="space-y-2">${rows}</div>
      </div>
    `;
  }).join('');
}

async function createCourier(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const unitId = adminFormValue(form, 'unitId').trim();
    const name = adminFormValue(form, 'name').trim();
    const phone = adminFormValue(form, 'phone').trim();
    await adminRequest('/api/admin/couriers', {
      method: 'POST',
      body: JSON.stringify({ unitId, name, phone }),
    });
    form.elements.namedItem('name').value = '';
    form.elements.namedItem('phone').value = '';
    await loadCouriers();
    showFeedback(`Motoboy "${name}" cadastrado.`);
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function saveCourier(form) {
  const id = form.dataset.courierEdit;
  const name = form.elements.namedItem('name').value.trim();
  const phone = form.elements.namedItem('phone').value.trim();
  const active = Boolean(form.elements.namedItem('active').checked);
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ name, phone, active }),
  });
  await loadCouriers();
  showFeedback(`Motoboy "${name}" atualizado.`);
}

async function deleteCourier(id) {
  const courier = adminState.couriers.find((c) => c.id === id);
  if (!(await askConfirm(`Excluir o motoboy "${courier?.name || ''}"? O histórico de entregas já concluídas é mantido.`, { title: 'Excluir motoboy', okLabel: 'Excluir', danger: true }))) return;
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await loadCouriers();
  showFeedback('Motoboy excluído.');
}

/** Renderiza a sub-aba "🛵 Entregas": fila sem motoboy + cartões de rota por motoboy. */
function renderDeliveriesPanel() {
  const panel = admin$('#deliveries-panel');
  if (!panel) return;
  const checkedIds = new Set([...(panel.querySelectorAll?.('[data-delivery-pick]:checked') || [])].map((el) => el.dataset.deliveryPick));
  const selectedCourier = panel.querySelector?.('#delivery-assign-courier')?.value || '';
  const unitId = currentDeliveryUnitId();
  const unit = adminState.units.find((u) => u.id === unitId);
  const storeCouriers = adminState.couriers.filter((c) => !unitId || c.unitId === unitId);
  const activeCouriers = storeCouriers.filter((c) => c.active);
  const deliveryOrders = (adminState.orders || []).filter((o) => o.status === 'approved'
    && o.fulfillment === 'delivery'
    && (!unitId || o.unitId === unitId)
    && o.progress !== 'delivered');

  const unassigned = deliveryOrders.filter((o) => !o.courierId);
  const byCourier = new Map();
  for (const order of deliveryOrders) {
    if (!order.courierId) continue;
    if (!byCourier.has(order.courierId)) byCourier.set(order.courierId, []);
    byCourier.get(order.courierId).push(order);
  }
  for (const list of byCourier.values()) {
    list.sort((a, b) => (a.deliveryOrder ?? 999999) - (b.deliveryOrder ?? 999999) || a.createdAt - b.createdAt);
  }

  const unitFilterHtml = !isCashier() && adminState.units.length > 1
    ? `<div class="flex flex-wrap items-center gap-2">
        <span class="text-sm font-semibold text-bolaria-forest">Loja:</span>
        ${adminState.units.map((u) => `
          <button type="button" data-delivery-unit="${escapeAdminHtml(u.id)}" class="${u.id === unitId
            ? 'rounded-full bg-bolaria-olive px-3.5 py-1.5 text-sm font-semibold text-white'
            : 'rounded-full border border-bolaria-sage px-3.5 py-1.5 text-sm font-semibold hover:bg-bolaria-sageLight'}">${escapeAdminHtml(u.nome)}</button>
        `).join('')}
      </div>`
    : '';

  const assignControls = activeCouriers.length
    ? `<div class="mt-3 flex flex-wrap items-center gap-2">
        <select id="delivery-assign-courier" aria-label="Escolher motoboy" class="rounded-full border border-bolaria-sage/50 bg-white px-3.5 py-2 text-sm font-semibold">
          ${activeCouriers.map((c) => `<option value="${escapeAdminHtml(c.id)}">${escapeAdminHtml(c.name)}</option>`).join('')}
        </select>
        <button type="button" id="delivery-assign-btn" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">➕ Vincular selecionados</button>
      </div>`
    : '<p class="mt-2 text-xs text-bolaria-forest/70">Nenhum motoboy ativo nesta loja. Cadastre em <strong>Lojas e backup → Motoboys</strong> (Super Admin).</p>';

  const unassignedHtml = unassigned.length
    ? `<div class="space-y-2">${unassigned.map((order) => `
        <label class="flex cursor-pointer items-start gap-3 rounded-2xl border border-bolaria-sage/30 bg-white p-3 hover:bg-bolaria-cream/60">
          <input type="checkbox" data-delivery-pick="${escapeAdminHtml(order.id)}" class="mt-1 h-4 w-4 accent-bolaria-olive" />
          <div class="min-w-0 flex-1 text-sm">
            <p class="font-semibold text-bolaria-oliveDark">#${escapeAdminHtml(order.number || order.id.slice(0, 8))} · ${escapeAdminHtml(order.customerName)}${order.scheduledLabel ? ` <span class="rounded-full bg-bolaria-creamWarm px-2 py-0.5 text-xs">${escapeAdminHtml(order.scheduledLabel)}</span>` : ''}</p>
            <p class="mt-0.5 font-medium text-bolaria-forest">📍 ${escapeAdminHtml(order.deliveryAddress || 'Sem endereço')}</p>
            <p class="mt-0.5 text-xs text-bolaria-forest/75">${escapeAdminHtml((order.items || []).map((i) => `${i.quantity}x ${i.name}`).join(', '))}${order.deliveryFeeCents != null ? ` · Frete ${escapeAdminHtml(formatAdminCurrency(order.deliveryFeeCents))}` : ''}</p>
          </div>
        </label>
      `).join('')}</div>${assignControls}`
    : '<p class="text-sm text-bolaria-forest/70">Nenhum pedido de entrega aguardando motoboy nesta loja.</p>';

  const visibleCouriers = storeCouriers.filter((c) => c.active || (byCourier.get(c.id)?.length || 0) > 0 || c.deliveredCount > 0);
  const couriersHtml = visibleCouriers.length
    ? visibleCouriers.map((courier) => {
      const assigned = byCourier.get(courier.id) || [];
      const batchFee = assigned.reduce((acc, o) => acc + (o.deliveryFeeCents || 0), 0);
      const rows = assigned.length
        ? assigned.map((order, idx) => `
          <div data-courier-order="${escapeAdminHtml(order.id)}" class="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-bolaria-sage/30 bg-white p-3 text-sm">
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-bolaria-oliveDark">
                <span class="mr-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-bolaria-olive text-xs font-bold text-white">${idx + 1}</span>
                ${escapeAdminHtml(order.customerName)} <span class="text-xs font-normal text-bolaria-forest/70">#${escapeAdminHtml(order.number || order.id.slice(0, 8))}</span>
                ${order.progress === 'out_for_delivery' ? '<span class="ml-1 rounded-full bg-bolaria-gold/40 px-2 py-0.5 text-xs font-semibold text-bolaria-oliveDark">🛵 Saiu para entrega</span>' : '<span class="ml-1 rounded-full bg-bolaria-sageLight px-2 py-0.5 text-xs">Em preparo</span>'}
              </p>
              <p class="mt-0.5 font-medium text-bolaria-forest">📍 ${escapeAdminHtml(order.deliveryAddress || 'Sem endereço')}</p>
              <p class="mt-0.5 text-xs text-bolaria-forest/75">${escapeAdminHtml((order.items || []).map((i) => `${i.quantity}x ${i.name}`).join(', '))}${order.deliveryFeeCents != null ? ` · Frete ${escapeAdminHtml(formatAdminCurrency(order.deliveryFeeCents))}` : ''}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <button type="button" data-courier-move="up" data-courier-id="${escapeAdminHtml(courier.id)}" data-order-id="${escapeAdminHtml(order.id)}" ${idx === 0 ? 'disabled' : ''} aria-label="Subir na ordem" class="rounded-full border border-bolaria-sage/50 px-2.5 py-1 text-xs font-bold hover:bg-bolaria-sageLight disabled:opacity-40">↑</button>
              <button type="button" data-courier-move="down" data-courier-id="${escapeAdminHtml(courier.id)}" data-order-id="${escapeAdminHtml(order.id)}" ${idx === assigned.length - 1 ? 'disabled' : ''} aria-label="Descer na ordem" class="rounded-full border border-bolaria-sage/50 px-2.5 py-1 text-xs font-bold hover:bg-bolaria-sageLight disabled:opacity-40">↓</button>
              <button type="button" data-courier-deliver-one="${escapeAdminHtml(order.id)}" data-courier-id="${escapeAdminHtml(courier.id)}" class="rounded-full bg-bolaria-olive px-3 py-1 text-xs font-semibold text-white hover:bg-bolaria-oliveDark">✅ Entregue</button>
              <button type="button" data-courier-unassign="${escapeAdminHtml(order.id)}" data-courier-id="${escapeAdminHtml(courier.id)}" aria-label="Remover do motoboy" class="rounded-full border border-red-300 px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-50">✕</button>
            </div>
          </div>
        `).join('')
        : '<p class="text-xs text-bolaria-forest/65">Nenhum pedido em rota com este motoboy.</p>';

      return `
        <article data-courier-card="${escapeAdminHtml(courier.id)}" class="rounded-2xl border border-bolaria-sage/35 bg-bolaria-cream p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="font-serif text-lg font-semibold text-bolaria-oliveDark">🛵 ${escapeAdminHtml(courier.name)}</h3>
              <p class="text-xs text-bolaria-forest/75">${escapeAdminHtml(formatCourierPhone(courier.phone))}${unit ? ` · ${escapeAdminHtml(unit.nome)}` : ''}</p>
            </div>
            <div class="flex flex-wrap gap-2 text-xs font-semibold">
              <span class="rounded-full bg-white px-3 py-1 text-bolaria-oliveDark ring-1 ring-bolaria-sage/30">✅ ${courier.deliveredCount} entregue(s) · ${escapeAdminCurrencySafe(courier.deliveredFeeCents)}</span>
              ${assigned.length ? `<span class="rounded-full bg-bolaria-gold/40 px-3 py-1 text-bolaria-oliveDark">Em rota: ${assigned.length} (${escapeAdminCurrencySafe(batchFee)})</span>` : ''}
            </div>
          </div>
          <div class="mt-3 space-y-2">${rows}</div>
          ${assigned.length ? `
            <div class="mt-3 flex flex-wrap gap-2">
              ${assigned.length >= 2 ? `<button type="button" data-courier-optimize="${escapeAdminHtml(courier.id)}" class="rounded-full border border-bolaria-olive bg-white px-4 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight disabled:opacity-60">✨ Ordenar melhor rota</button>` : ''}
              <button type="button" data-courier-dispatch="${escapeAdminHtml(courier.id)}" class="rounded-full bg-bolaria-gold px-4 py-2 text-sm font-bold text-bolaria-oliveDark hover:bg-[#EBC377]">🛵 Despachar e passar no WhatsApp</button>
              <button type="button" data-courier-deliver-all="${escapeAdminHtml(courier.id)}" class="rounded-full border border-bolaria-olive px-4 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-white">✅ Marcar todos como entregues</button>
            </div>
          ` : ''}
        </article>
      `;
    }).join('')
    : '<p class="text-sm text-bolaria-forest/70">Nenhum motoboy cadastrado para esta loja.</p>';

  panel.innerHTML = `
    ${unitFilterHtml}
    <section class="rounded-2xl border border-bolaria-sage/30 bg-bolaria-cream/60 p-4">
      <h3 class="font-semibold text-bolaria-oliveDark">📦 Prontos para entrega (sem motoboy)</h3>
      <div class="mt-3">${unassignedHtml}</div>
    </section>
    <section class="space-y-3">
      <h3 class="font-semibold text-bolaria-oliveDark">🛵 Rotas por motoboy</h3>
      ${couriersHtml}
    </section>
  `;
  if (checkedIds.size && typeof panel.querySelectorAll === 'function') {
    for (const input of panel.querySelectorAll('[data-delivery-pick]')) {
      if (checkedIds.has(input.dataset.deliveryPick)) input.checked = true;
    }
  }
  const courierSelect = typeof panel.querySelector === 'function' ? panel.querySelector('#delivery-assign-courier') : null;
  if (courierSelect && selectedCourier && activeCouriers.some((c) => c.id === selectedCourier)) {
    courierSelect.value = selectedCourier;
  }
}

function escapeAdminCurrencySafe(cents) {
  return escapeAdminHtml(formatAdminCurrency(cents || 0));
}

async function assignSelectedOrders() {
  const select = admin$('#delivery-assign-courier');
  const courierId = select?.value;
  if (!courierId) throw new Error('Escolha um motoboy.');
  const orderIds = [...document.querySelectorAll('[data-delivery-pick]:checked')].map((el) => el.dataset.deliveryPick);
  if (!orderIds.length) throw new Error('Marque ao menos um pedido para vincular.');
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/assign`, {
    method: 'POST',
    body: JSON.stringify({ orderIds }),
  });
  await refreshOrders('deliveries');
  showFeedback(`${orderIds.length} pedido(s) vinculado(s) ao motoboy.`);
}

async function moveCourierOrder(courierId, orderId, direction) {
  const card = admin$(`[data-courier-card="${courierId}"]`);
  const ids = [...(card?.querySelectorAll('[data-courier-order]') || [])].map((el) => el.dataset.courierOrder);
  const idx = ids.indexOf(orderId);
  const target = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || target < 0 || target >= ids.length) return;
  [ids[idx], ids[target]] = [ids[target], ids[idx]];
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/reorder`, {
    method: 'POST',
    body: JSON.stringify({ orderIds: ids }),
  });
  await refreshOrders('deliveries');
}

async function optimizeCourierRoute(courierId, button) {
  const courier = adminState.couriers.find((c) => c.id === courierId);
  if (button) {
    button.disabled = true;
    button.textContent = '✨ Ordenando rota…';
  }
  try {
    const result = await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/optimize`, {
      method: 'POST',
      body: '{}',
    });
    await refreshOrders('deliveries');
    if (result.unmatchedCount > 0) {
      const names = (result.unmatchedNames || []).join(', ');
      showFeedback(`✨ Rota de ${courier?.name || 'motoboy'} ordenada (${result.matchedCount} encontrada(s)). Não localizado(s) no mapa: ${names || result.unmatchedCount} — ficaram no final para ajuste manual.`);
    } else {
      showFeedback(`✨ Rota de ${courier?.name || 'motoboy'} ordenada automaticamente (${result.matchedCount} parada(s)).`);
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '✨ Ordenar melhor rota';
    }
  }
}

async function dispatchCourier(courierId) {
  const courier = adminState.couriers.find((c) => c.id === courierId);
  if (!courier) throw new Error('Motoboy não encontrado.');
  const card = admin$(`[data-courier-card="${courierId}"]`);
  const orderIds = [...(card?.querySelectorAll('[data-courier-order]') || [])].map((el) => el.dataset.courierOrder);
  const ordered = orderIds
    .map((id) => adminState.orders.find((o) => o.id === id))
    .filter(Boolean);
  if (!ordered.length) throw new Error('Nenhum pedido vinculado a este motoboy.');
  const popup = window.open('about:blank', '_blank');
  if (popup) popup.opener = null;
  try {
    const result = await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/dispatch`, {
      method: 'POST',
      body: JSON.stringify({ orderIds }),
    });
    const unit = adminState.units.find((u) => u.id === courier.unitId);
    const message = buildCourierWhatsAppMessage(courier, ordered, result.routeUrl || '', unit?.nome || '', unit?.locationUrl || '', result.startUrl || '');
    const waUrl = courierWhatsAppUrl(courier.phone, message);
    if (popup && waUrl) popup.location.href = waUrl;
    else popup?.close();
    await refreshOrders('deliveries');
    showFeedback(`Rota despachada para ${courier.name}: ${ordered.length} entrega(s) marcadas como "Saiu para entrega".`);
  } catch (error) {
    popup?.close();
    throw error;
  }
}

async function deliverCourierOrders(courierId, orderId = '') {
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/deliver`, {
    method: 'POST',
    body: JSON.stringify(orderId ? { orderId } : {}),
  });
  await refreshOrders('deliveries');
  showFeedback(orderId ? 'Entrega concluída e somada ao contador do motoboy.' : 'Todas as entregas do motoboy foram marcadas como entregues.');
}

async function unassignCourierOrder(courierId, orderId) {
  await adminRequest(`/api/admin/couriers/${encodeURIComponent(courierId)}/unassign`, {
    method: 'POST',
    body: JSON.stringify({ orderId }),
  });
  await refreshOrders('deliveries');
  showFeedback('Pedido devolvido para a fila de entregas.');
}

function setupCouriersUi() {
  admin$('#courier-create-form')?.addEventListener('submit', (event) => {
    createCourier(event).catch((error) => showFeedback(error.message, true));
  });
  admin$('#couriers-admin-list')?.addEventListener('submit', (event) => {
    const form = event.target.closest?.('[data-courier-edit]');
    if (!form) return;
    event.preventDefault();
    saveCourier(form).catch((error) => showFeedback(error.message, true));
  });
  admin$('#couriers-admin-list')?.addEventListener('click', (event) => {
    const del = event.target.closest?.('[data-courier-delete]');
    if (del) deleteCourier(del.dataset.courierDelete).catch((error) => showFeedback(error.message, true));
  });
  admin$('#deliveries-panel')?.addEventListener('click', (event) => {
    const unitBtn = event.target.closest?.('[data-delivery-unit]');
    if (unitBtn) {
      adminState.deliveryUnitFilter = unitBtn.dataset.deliveryUnit;
      renderDeliveriesPanel();
      return;
    }
    if (event.target.closest?.('#delivery-assign-btn')) {
      assignSelectedOrders().catch((error) => showFeedback(error.message, true));
      return;
    }
    const move = event.target.closest?.('[data-courier-move]');
    if (move) {
      moveCourierOrder(move.dataset.courierId, move.dataset.orderId, move.dataset.courierMove)
        .catch((error) => showFeedback(error.message, true));
      return;
    }
    const optimize = event.target.closest?.('[data-courier-optimize]');
    if (optimize) {
      optimizeCourierRoute(optimize.dataset.courierOptimize, optimize).catch((error) => showFeedback(error.message, true));
      return;
    }
    const dispatch = event.target.closest?.('[data-courier-dispatch]');
    if (dispatch) {
      dispatchCourier(dispatch.dataset.courierDispatch).catch((error) => showFeedback(error.message, true));
      return;
    }
    const deliverOne = event.target.closest?.('[data-courier-deliver-one]');
    if (deliverOne) {
      deliverCourierOrders(deliverOne.dataset.courierId, deliverOne.dataset.courierDeliverOne)
        .catch((error) => showFeedback(error.message, true));
      return;
    }
    const deliverAll = event.target.closest?.('[data-courier-deliver-all]');
    if (deliverAll) {
      deliverCourierOrders(deliverAll.dataset.courierDeliverAll).catch((error) => showFeedback(error.message, true));
      return;
    }
    const unassign = event.target.closest?.('[data-courier-unassign]');
    if (unassign) {
      unassignCourierOrder(unassign.dataset.courierId, unassign.dataset.courierUnassign)
        .catch((error) => showFeedback(error.message, true));
    }
  });
}
