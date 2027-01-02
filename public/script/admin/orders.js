// Painel · pedidos: pendentes/histórico, decisões, link de aprovação e PDF.
function orderStatusLabel(status) {
  return {
    pending: 'Pendente',
    approved: 'Aprovado',
    rejected: 'Rejeitado',
    cancelled: 'Cancelado',
  }[status] || 'Status desconhecido';
}

/* ---------- Etapas do pedido aprovado (acompanhamento) ---------- */
// Mesma ordem do Worker (cloudflare/order-tracking.mjs: PROGRESS_STEPS). `delivered` vale para
// entrega e retirada; o rótulo muda com a modalidade.
const ORDER_PROGRESS_STEPS = {
  delivery: ['preparing', 'out_for_delivery', 'delivered'],
  pickup: ['preparing', 'ready_for_pickup', 'delivered'],
};
const DEFAULT_AUTO_COMPLETE_MS = 4 * 60 * 60 * 1000;

/** Selo do pedido aprovado: "Em preparo", "Saiu para entrega", "Entregue (baixa automática)"… */
function orderProgressLabel(order) {
  if (order.status !== 'approved') return orderStatusLabel(order.status);
  if (order.progress === 'delivered') {
    const done = order.fulfillment === 'delivery' ? 'Entregue' : 'Retirado';
    return order.progressAuto ? `${done} (baixa automática)` : done;
  }
  return {
    preparing: 'Em preparo',
    out_for_delivery: 'Saiu para entrega',
    ready_for_pickup: 'Pronto para retirar',
  }[order.progress] || 'Aprovado';
}

/** Rótulo do botão que leva à etapa. */
function progressButtonLabel(step, fulfillment) {
  return {
    preparing: '👩‍🍳 Iniciar preparo',
    out_for_delivery: '🛵 Saiu para entrega',
    ready_for_pickup: '🛍️ Pronto para retirar',
    delivered: fulfillment === 'delivery' ? '✅ Entregue' : '✅ Retirado',
  }[step];
}

/** Etapas que ainda podem vir (pode pular, nunca voltar). */
function remainingProgressSteps(order) {
  const steps = ORDER_PROGRESS_STEPS[order.fulfillment] || ORDER_PROGRESS_STEPS.pickup;
  return steps.slice(order.progress ? steps.indexOf(order.progress) + 1 : 0);
}

function awaitingCustomer(order) {
  return order.status === 'approved' && ['out_for_delivery', 'ready_for_pickup'].includes(order.progress);
}

/** "1h20" ou "35 min". */
function shortDuration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h${String(rest).padStart(2, '0')}` : `${hours}h`;
}

/** "Saiu há 1h20 · baixa automática em 2h40". */
function progressTimerText(order, now = Date.now()) {
  if (!awaitingCustomer(order) || !Number.isFinite(order.progressUpdatedAt)) return '';
  const elapsed = now - order.progressUpdatedAt;
  const remaining = (adminState.autoCompleteMs || DEFAULT_AUTO_COMPLETE_MS) - elapsed;
  const since = `${order.progress === 'out_for_delivery' ? 'Saiu' : 'Pronto'} há ${shortDuration(elapsed)}`;
  return remaining > 0
    ? `${since} · baixa automática em ${shortDuration(remaining)}`
    : `${since} · a baixa automática acontece na próxima atualização`;
}

/** Atualiza os tempos na tela sem redesenhar os cartões. */
function updateProgressTimers(now = Date.now()) {
  for (const element of document.querySelectorAll?.('[data-progress-timer]') || []) {
    const order = adminState.orders.find((item) => item.id === element.dataset.progressTimer);
    if (order) element.textContent = progressTimerText(order, now);
  }
}

let progressTimerInterval = null;
function ensureProgressTimer() {
  if (progressTimerInterval || typeof setInterval !== 'function') return;
  progressTimerInterval = setInterval(() => {
    if (document.visibilityState !== 'hidden') updateProgressTimers();
  }, 60 * 1000);
}

/** Link curto de acompanhamento do cliente (/p/<código>); vazio para pedidos de antes dos links curtos. */
function orderTrackingUrl(order) {
  const base = adminApiUrl || window.location?.origin;
  if (!order.publicCode || !base) return '';
  try {
    return new URL(`/p/${order.publicCode}`, base).href;
  } catch {
    return '';
  }
}

/** Link de localização da loja (Google Maps), se cadastrado com HTTPS. */
function orderUnitLocationUrl(order) {
  const unit = (adminState.units || []).find((u) => u.id === order?.unitId);
  const value = String(unit?.locationUrl || '').trim();
  return /^https:\/\//i.test(value) ? value : '';
}

/** Mensagem da etapa para o cliente (rascunho no WhatsApp; nada é enviado sozinho). */
function buildProgressMessage(order) {
  const number = orderNumberLabel(order);
  const text = {
    preparing: `👩‍🍳 Seu pedido *${number}* já está sendo preparado com carinho!`,
    out_for_delivery: `🛵 Seu pedido *${number}* saiu para entrega! Logo chega aí.`,
    ready_for_pickup: `🛍️ Seu pedido *${number}* está pronto! Pode vir buscar na loja.`,
    delivered: order.fulfillment === 'delivery'
      ? `✅ Seu pedido *${number}* foi entregue. Bom apetite!`
      : `✅ Seu pedido *${number}* foi retirado. Bom apetite!`,
  }[order.progress];
  if (!text) return '';
  const tracking = orderTrackingUrl(order);
  const storeLocation = order.progress === 'ready_for_pickup' ? orderUnitLocationUrl(order) : '';
  return [
    `Olá, ${order.customerName}! 🧁`,
    '',
    text,
    ...(storeLocation ? ['', `📍 Endereço da loja: ${storeLocation}`] : []),
    ...(tracking && order.progress !== 'delivered' ? ['', `📦 Acompanhe aqui: ${tracking}`] : []),
    '',
    `La Bolaria ${order.unitName} 💚`,
  ].join('\n');
}

function customerWhatsAppUrl(order, message) {
  return order.customerPhone
    ? `https://api.whatsapp.com/send?phone=${encodeURIComponent(order.customerPhone)}&text=${encodeURIComponent(message)}`
    : '';
}

/** Número exibido do pedido (DDMMHHMMSS, calculado pelo Worker); cai para o início do id se faltar. */
function orderNumberLabel(order) {
  return order?.number || String(order?.id || '').slice(0, 8);
}

/** Pedido de entrega pendente que já veio com o frete fixo da loja: a aprovação não pede o frete. */
function hasFixedDeliveryFee(order) {
  return order.status === 'pending' && order.fulfillment === 'delivery' && Number.isSafeInteger(order.deliveryFeeCents);
}

/** Total do pedido: subtotal − cupom + frete (quando já combinado). */
function orderTotalCents(order) {
  const fee = order.fulfillment === 'delivery' && order.deliveryFeeCents != null ? order.deliveryFeeCents : 0;
  return order.subtotalCents - (order.discountCents || 0) + fee;
}

/** Linha do cupom para mensagens: "🎟️ Cupom BOLO10: −R$ 5,00". */
function couponLine(order) {
  return order.discountCents ? `🎟️ Cupom ${order.couponCode}: −${formatAdminCurrency(order.discountCents)}` : '';
}

function buildOrderApprovalMessage(order) {
  const isDelivery = order.fulfillment === 'delivery';
  const hasFee = isDelivery && order.deliveryFeeCents != null;
  const lines = [
    `Olá, ${order.customerName}! 🧁`,
    '',
    `✅ Seu pedido *${orderNumberLabel(order)}* da *La Bolaria ${order.unitName}* foi *aprovado*!`,
    '',
    ...(order.scheduledLabel ? [`📅 Agendado para: *${order.scheduledLabel}*`, ''] : []),
    '🛒 *Resumo do pedido*',
    ...order.items.map((item) => `• ${item.quantity}x ${item.name} — ${formatAdminCurrency(item.lineTotalCents)}`),
    '',
    `💰 Subtotal: ${formatAdminCurrency(order.subtotalCents)}`,
    ...(order.discountCents ? [couponLine(order)] : []),
  ];
  if (isDelivery) {
    lines.push(!hasFee
      ? '🚚 Frete: a combinar com a loja.'
      : order.deliveryFeeCents === 0
        ? '🚚 Frete: *grátis* 🎉'
        : `🚚 Frete combinado: ${formatAdminCurrency(order.deliveryFeeCents)}`);
    if (hasFee) lines.push(`💵 *Total: ${formatAdminCurrency(orderTotalCents(order))}*`);
    lines.push('', `📍 Endereço de entrega: ${order.deliveryAddress}`);
  } else {
    if (order.discountCents) lines.push(`💵 *Total: ${formatAdminCurrency(orderTotalCents(order))}*`);
    lines.push('', '🏪 Retirada na loja.');
    const storeLocation = orderUnitLocationUrl(order);
    if (storeLocation) lines.push(`📍 Endereço da loja: ${storeLocation}`);
  }
  const tracking = orderTrackingUrl(order);
  if (tracking) lines.push('', `📦 Acompanhe o seu pedido: ${tracking}`);
  const receiptLink = adminState.receiptLinks[order.id];
  if (receiptLink) {
    lines.push('', `📄 PDF do pedido (link válido até ${new Date(receiptLink.expiresAt).toLocaleString('pt-BR')}):`, receiptLink.url);
  }
  lines.push('', 'Obrigado pela preferência! 💚');
  return lines.join('\n');
}

/** Motivo do botão "Cliente não encontrado": recusa direta, sem a janela de motivo. */
const CUSTOMER_NOT_FOUND = 'Cliente não encontrado';

/** Sugestões da janela de recusa (o motivo é opcional; vai para o cliente na mensagem e em /p/). */
const REJECTION_SUGGESTIONS = ['Esgotado', 'Fora da área de entrega', 'Loja fechada'];

/** Mensagem de cancelamento para o cliente (rascunho no WhatsApp; sem a API, todo aviso é manual). */
function buildOrderCancellationMessage(order) {
  const tracking = orderTrackingUrl(order);
  return [
    `Olá, ${order.customerName}! 🧁`,
    '',
    `Precisamos cancelar o seu pedido *${orderNumberLabel(order)}* da *La Bolaria ${order.unitName}*. Pedimos desculpas pelo transtorno. 😔`,
    ...(tracking ? ['', `📦 Detalhes do pedido: ${tracking}`] : []),
    '',
    'Se tiver alguma dúvida ou quiser fazer um novo pedido, é só responder esta mensagem. 💚',
  ].join('\n');
}

/** Mensagem de recusa para o cliente (rascunho no WhatsApp; nada é enviado sozinho). */
function buildOrderRejectionMessage(order) {
  const tracking = orderTrackingUrl(order);
  return [
    `Olá, ${order.customerName}! 🧁`,
    '',
    `Recebemos o seu pedido *${orderNumberLabel(order)}* na *La Bolaria ${order.unitName}*, mas infelizmente não vamos conseguir atendê-lo desta vez. 😔`,
    ...(order.rejectionReason ? ['', `Motivo: ${order.rejectionReason}.`] : []),
    ...(tracking ? ['', `📦 Detalhes do pedido: ${tracking}`] : []),
    '',
    'Se quiser, responda esta mensagem que a gente ajuda a montar um novo pedido. 💚',
  ].join('\n');
}

/** Rota no Google Maps calculada pelo Worker (só aceita o endereço do Google, para não virar link qualquer). */
function safeRouteUrl(order) {
  const url = String(order.routeUrl || '');
  return order.fulfillment === 'delivery' && url.startsWith('https://www.google.com/maps/dir/') ? url : '';
}

const HISTORY_STATUS_FILTERS = {
  all: { label: 'Todos', empty: 'Ainda não há pedidos no histórico.' },
  approved: { label: 'Aprovados', empty: 'Nenhum pedido aprovado no histórico.' },
  cancelled: { label: 'Cancelados', empty: 'Nenhum pedido cancelado no histórico.' },
  rejected: { label: 'Rejeitados', empty: 'Nenhum pedido rejeitado no histórico.' },
};

/** Histórico filtrado pela situação escolhida em "Mostrar" (as outras listas não filtram). */
function filterOrdersByStatus(orders, status) {
  return status && status !== 'all' && HISTORY_STATUS_FILTERS[status] ? orders.filter((order) => order.status === status) : orders;
}

/** Mostra o "Mostrar" só no Histórico, com a contagem de cada situação nas opções. */
function updateOrderStatusFilter() {
  const label = admin$('#order-status-filter-label');
  const select = admin$('#order-status-filter');
  if (!label || !select) return;
  const history = adminState.orderView === 'history';
  label.classList.toggle('hidden', !history);
  // Com o "Mostrar" visível, ele empurra a "Ordem" para a direita; senão, a "Ordem" faz isso.
  admin$('label[for="order-sort"]')?.classList.toggle('ml-auto', !history);
  for (const option of select.options || []) {
    const count = filterOrdersByStatus(adminState.orders, option.value).length;
    option.textContent = `${HISTORY_STATUS_FILTERS[option.value].label} (${count})`;
  }
  select.value = adminState.orderStatusFilter;
}

function sortOrders(orders, direction) {
  const sign = direction === 'newest' ? -1 : 1;
  return [...orders].sort((a, b) => sign * ((a.createdAt - b.createdAt) || a.id.localeCompare(b.id)));
}

function orderDayLabel(timestamp, now = new Date()) {
  const date = new Date(timestamp);
  const dayStart = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diffDays = Math.round((dayStart(now) - dayStart(date)) / 86400000);
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  return date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Data de hoje em Brasília, AAAA-MM-DD (en-CA formata assim). */
function brasiliaDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
}

/** Título do dia na lista de agendados: "Hoje", "Amanhã" ou "sábado, 19/12/2026". */
function scheduledDayLabel(date, now = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  if (!match) return 'Sem data';
  const today = brasiliaDateKey(now);
  const [year, month, day] = today.split('-').map(Number);
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  if (date === today) return 'Hoje';
  if (date === tomorrow) return 'Amanhã';
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    .toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
}

const GOOGLE_CALENDAR_DATE = (date, hour) => `${date.replaceAll('-', '')}T${hour}0000`;

/** Link "Adicionar ao Google Agenda" de um pedido agendado (sem configuração; o Google abre o evento pronto). */
function googleCalendarUrl(order) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(order.scheduledDate || '') ? order.scheduledDate : '';
  const slot = /^(\d{2})-(\d{2})$/.exec(order.scheduledSlot || '');
  if (!date || !slot) return '';
  const isDelivery = order.fulfillment === 'delivery';
  const totalCents = orderTotalCents(order);
  const receiptLink = adminState.receiptLinks[order.id];
  const details = [
    ...order.items.map((item) => `• ${item.quantity}x ${item.name} — ${formatAdminCurrency(item.lineTotalCents)}`),
    '',
    `Total: ${formatAdminCurrency(totalCents)}${isDelivery && order.deliveryFeeCents == null ? ' + frete' : ''}`,
    `WhatsApp: ${order.customerPhone || 'não informado'}`,
    ...(order.notes ? [`Observações: ${order.notes}`] : []),
    ...(receiptLink ? ['', `PDF: ${receiptLink.url}`] : []),
  ].join('\n');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `🧁 Pedido #${orderNumberLabel(order)} · ${order.customerName}`,
    dates: `${GOOGLE_CALENDAR_DATE(date, slot[1])}/${GOOGLE_CALENDAR_DATE(date, slot[2])}`,
    ctz: 'America/Sao_Paulo',
    details,
    location: isDelivery ? order.deliveryAddress : `Retirada na loja ${order.unitName}`,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

function scheduledOrdersForToday(orders = [], today = brasiliaDateKey()) {
  return (Array.isArray(orders) ? orders : []).filter(
    (order) => order && order.status === 'approved' && order.scheduledDate === today && order.progress !== 'delivered',
  );
}

/** Bloco "📅 Encomendas para fazer hoje" no topo de Pendentes (I40): evita esquecer agendados do dia. */
function renderScheduledTodayBanner() {
  const banner = admin$('#scheduled-today-banner');
  if (!banner) return;
  const items = adminState.orderView === 'pending' ? (adminState.scheduledToday || []) : [];
  if (!items.length) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }
  const showUnit = !isCashier() && (adminState.units?.length || 0) > 1;
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="font-bold text-bolaria-oliveDark">📅 Encomendas para fazer hoje (${items.length})</p>
      <button type="button" data-open-active-orders class="rounded-full bg-bolaria-olive px-3.5 py-1.5 text-xs font-bold text-white hover:bg-bolaria-oliveDark">Ver em Em andamento →</button>
    </div>
    <ul class="mt-2.5 space-y-1.5">
      ${items.map((order) => {
        const line = (order.items || []).map((item) => `${item.quantity}× ${item.name}`).join(' · ');
        return `<li class="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-white/85 px-3 py-2 ring-1 ring-bolaria-gold/30">
          <span><strong>${escapeAdminHtml(standbyTimeLabel(order))}</strong> · ${escapeAdminHtml(order.customerName)}${showUnit ? ` <span class="text-xs text-bolaria-forest/65">(${escapeAdminHtml(order.unitName)})</span>` : ''} — <span class="text-bolaria-forest/85">${escapeAdminHtml(line)}</span></span>
          <span class="rounded-full bg-bolaria-sageLight px-2.5 py-0.5 text-xs font-semibold text-bolaria-oliveDark">${escapeAdminHtml(orderProgressLabel(order))}</span>
        </li>`;
      }).join('')}
    </ul>`;
}

function renderOrders() {
  const list = admin$('#orders-list');
  const scheduledView = adminState.orderView === 'scheduled';
  const historyView = adminState.orderView === 'history';
  const todayKey = brasiliaDateKey();
  updateOrderStatusFilter();
  renderScheduledTodayBanner();
  const visibleOrders = historyView ? filterOrdersByStatus(adminState.orders, adminState.orderStatusFilter) : adminState.orders;
  if (!visibleOrders.length) {
    const empty = {
      pending: 'Não há pedidos pendentes.',
      active: 'Nenhum pedido em andamento. Os aprovados de hoje aparecem aqui até serem entregues ou retirados.',
      scheduled: 'Não há pedidos agendados de hoje em diante.',
    }[adminState.orderView] || HISTORY_STATUS_FILTERS[adminState.orderStatusFilter]?.empty || HISTORY_STATUS_FILTERS.all.empty;
    list.innerHTML = `<p class="rounded-2xl bg-bolaria-cream p-5 text-center text-sm text-bolaria-forest/70">${empty}</p>`;
    return;
  }

  let currentDay = '';
  // Agendados chegam do Worker na ordem da agenda (data, faixa, chegada) e são agrupados pela data marcada.
  const orders = scheduledView ? visibleOrders : sortOrders(visibleOrders, adminState.orderSort);
  list.innerHTML = orders.map((order) => {
    const day = scheduledView ? scheduledDayLabel(order.scheduledDate) : orderDayLabel(order.createdAt);
    const dayHeading = day !== currentDay
      ? `<h3 class="pt-2 text-sm font-semibold capitalize text-bolaria-forest/70">${escapeAdminHtml(day)}</h3>`
      : '';
    currentDay = day;
    const time = new Date(order.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const message = order.status === 'approved' ? buildOrderApprovalMessage(order)
      : order.status === 'rejected' ? buildOrderRejectionMessage(order)
      : order.status === 'cancelled' ? buildOrderCancellationMessage(order) : '';
    const receiptLink = adminState.receiptLinks[order.id];
    const whatsappUrl = customerWhatsAppUrl(order, message);
    const itemRows = order.items.map((item) => `
      <li class="flex justify-between gap-3 text-base font-medium text-bolaria-oliveDark">
        <span>${item.quantity} × ${escapeAdminHtml(item.name)}${item.promotion
          ? `<span class="promo-mini">🏷️ ${escapeAdminHtml(item.promotion)}: de ${formatAdminCurrency(item.listPriceCents)} por ${formatAdminCurrency(item.unitPriceCents)}</span>`
          : ''}</span>
        <span class="shrink-0 font-semibold">${formatAdminCurrency(item.lineTotalCents)}</span>
      </li>
    `).join('');
    const busyAttr = inFlightOrders.has(order.id) ? ' disabled' : '';
    const deliveryFeeField = hasFixedDeliveryFee(order)
      ? `<p class="rounded-lg bg-bolaria-sageLight px-3 py-2 text-xs font-semibold">🚚 Frete fixo da loja: ${order.deliveryFeeCents === 0 ? 'grátis' : formatAdminCurrency(order.deliveryFeeCents)}</p>`
      : order.status === 'pending' && order.fulfillment === 'delivery'
      ? `<label class="block text-xs font-semibold">Frete combinado (R$)
           <input data-delivery-fee type="number" min="0" step="0.01" inputmode="decimal" required placeholder="Ex.: 8.00" class="mt-1 w-full rounded-lg border border-bolaria-sage/40 bg-white px-3 py-2 text-sm font-normal" />
         </label>`
      : '';
    const canFreeDelivery = order.status === 'pending' && order.fulfillment === 'delivery' && !hasFixedDeliveryFee(order);
    const pendingMoreItems = [
      order.customerPhone
        ? `<button type="button"${busyAttr} data-order-action="approve" data-order-id="${escapeAdminHtml(order.id)}" class="w-full rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-bolaria-sageLight">Só aprovar (sem abrir WhatsApp)</button>`
        : '',
      canFreeDelivery
        ? `<button type="button"${busyAttr} data-order-action="approve" data-free-delivery="true"${order.customerPhone ? ' data-notify="true"' : ''} data-order-id="${escapeAdminHtml(order.id)}" class="w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight">🚚 ${order.customerPhone ? 'Aceitar com frete grátis e avisar' : 'Aprovar com frete grátis'}</button>`
        : '',
      `<button type="button"${busyAttr} data-order-action="reject" data-reject-reason="${escapeAdminHtml(CUSTOMER_NOT_FOUND)}" data-order-id="${escapeAdminHtml(order.id)}" class="w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-red-800 hover:bg-red-50">📵 Cliente não encontrado</button>`,
    ].filter(Boolean).join('');
    const decisionButtons = order.status === 'pending'
      ? `<div class="space-y-2">
           <div class="flex flex-wrap gap-2">
             ${order.customerPhone
               ? `<button type="button"${busyAttr} data-order-action="approve" data-notify="true" data-order-id="${escapeAdminHtml(order.id)}" class="flex-1 rounded-full bg-bolaria-olive px-4 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">✅ Aceitar e avisar</button>`
               : `<button type="button"${busyAttr} data-order-action="approve" data-order-id="${escapeAdminHtml(order.id)}" class="flex-1 rounded-full bg-bolaria-olive px-4 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">✅ Aprovar</button>`}
             <button type="button"${busyAttr} data-order-action="reject" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-800 hover:bg-red-50">❌ Recusar</button>
           </div>
           <details class="rounded-2xl border border-bolaria-sage/30 bg-bolaria-cream/70 px-3 py-1.5">
             <summary class="cursor-pointer select-none text-xs font-semibold text-bolaria-forest/75">⋯ Mais opções</summary>
             <div class="mt-2 space-y-1">${pendingMoreItems}</div>
           </details>
         </div>`
      : '';
    const approvalMessage = order.status === 'approved'
      ? `<details data-order-details="${escapeAdminHtml(order.id)}" ${adminState.openOrderMessages.has(order.id) ? 'open' : ''} class="rounded-xl bg-bolaria-sageLight/60 p-3">
           <summary class="cursor-pointer text-sm font-semibold">Mensagem de aprovação para WhatsApp</summary>
           <textarea data-order-message readonly rows="8" aria-label="Mensagem de aprovação para ${escapeAdminHtml(order.customerName)}" class="mt-3 w-full rounded-lg border border-bolaria-sage/30 bg-white p-3 text-sm">${escapeAdminHtml(message)}</textarea>
           <div class="mt-3 rounded-xl border border-bolaria-sage/25 p-3">
             <div class="flex flex-wrap items-center gap-2">
               <button type="button" data-order-receipt data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white">${receiptLink ? 'Gerar novo link do PDF' : 'Gerar PDF e link (7 dias)'}</button>
               ${receiptLink ? `<a href="${escapeAdminHtml(receiptLink.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">Abrir PDF</a><button type="button" data-copy-receipt-link data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white">Copiar link</button>` : ''}
             </div>
             ${receiptLink ? `<p class="mt-2 text-xs text-bolaria-forest/70">Link protegido, válido até ${new Date(receiptLink.expiresAt).toLocaleString('pt-BR')}. A mensagem abaixo também inclui esse link.</p>` : ''}
           </div>
           <div class="mt-2 flex flex-wrap items-center gap-2">
             <button type="button" data-copy-order-message class="rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white">Copiar mensagem</button>
             ${whatsappUrl ? `<a href="${escapeAdminHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">Revisar no WhatsApp</a>` : '<span class="text-xs text-bolaria-forest/70">O cliente não informou telefone; copie a mensagem para enviá-la por outro meio.</span>'}
           </div>
           <p class="mt-2 text-xs text-bolaria-forest/70">A mensagem abre como rascunho. Revise e envie manualmente; nada é enviado automaticamente.</p>
         </details>`
      : '';
    const closedKind = order.status === 'rejected' ? 'recusa' : 'cancelamento';
    const rejectionMessage = order.status === 'rejected' || order.status === 'cancelled'
      ? `<details data-order-details="${escapeAdminHtml(order.id)}" ${adminState.openOrderMessages.has(order.id) ? 'open' : ''} class="rounded-xl bg-red-50/70 p-3">
           <summary class="cursor-pointer text-sm font-semibold">Mensagem de ${closedKind} para WhatsApp</summary>
           <textarea data-order-message readonly rows="7" aria-label="Mensagem de ${closedKind} para ${escapeAdminHtml(order.customerName)}" class="mt-3 w-full rounded-lg border border-bolaria-sage/30 bg-white p-3 text-sm">${escapeAdminHtml(message)}</textarea>
           <div class="mt-2 flex flex-wrap items-center gap-2">
             <button type="button" data-copy-order-message class="rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white">Copiar mensagem</button>
             ${whatsappUrl ? `<a href="${escapeAdminHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">Revisar no WhatsApp</a>` : '<span class="text-xs text-bolaria-forest/70">O cliente não informou telefone; copie a mensagem para enviá-la por outro meio.</span>'}
           </div>
           <p class="mt-2 text-xs text-bolaria-forest/70">A mensagem abre como rascunho. Revise e envie manualmente; nada é enviado automaticamente.</p>
         </details>`
      : '';
    // Etapas (I36): destaca só o próximo passo lógico; pular etapa e cancelar ficam protegidos em "⋯ Mais".
    const nextSteps = order.status === 'approved' && adminState.orderView === 'active' ? remainingProgressSteps(order) : [];
    const primaryStep = nextSteps[0] || '';
    const skipSteps = nextSteps.slice(1);
    const progressMessage = order.status === 'approved' ? buildProgressMessage(order) : '';
    const progressWhatsapp = progressMessage ? customerWhatsAppUrl(order, progressMessage) : '';
    const quickPdf = order.status === 'approved'
      ? (receiptLink
        ? `<a href="${escapeAdminHtml(receiptLink.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" class="rounded-full border border-bolaria-sage bg-white px-3.5 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight">📄 Abrir PDF</a>`
        : `<button type="button" data-order-receipt data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-bolaria-sage bg-white px-3.5 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight">📄 PDF</button>`)
      : '';
    const approvedMoreMenu = order.status === 'approved'
      ? `<details class="inline-block rounded-2xl border border-bolaria-sage/35 bg-white px-3 py-1.5">
           <summary class="cursor-pointer select-none text-xs font-semibold text-bolaria-forest/80">⋯ Mais</summary>
           <div class="mt-2 flex flex-col gap-1">
             ${skipSteps.map((step) => `<button type="button" data-order-progress="${escapeAdminHtml(step)}" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-xl px-3 py-1.5 text-left text-xs font-semibold hover:bg-bolaria-sageLight">${escapeAdminHtml(progressButtonLabel(step, order.fulfillment))}</button>`).join('')}
             <button type="button"${busyAttr} data-order-action="cancel" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-xl px-3 py-1.5 text-left text-xs font-semibold text-red-800 hover:bg-red-50">❌ ${order.customerPhone ? 'Cancelar e avisar cliente' : 'Cancelar pedido'}</button>
           </div>
         </details>`
      : '';
    const progressPanel = order.status === 'approved'
      ? `<div data-progress-panel class="mt-4 rounded-xl border border-bolaria-sage/30 bg-bolaria-cream p-3">
           <div class="flex flex-wrap items-center gap-2">
             ${primaryStep ? `<button type="button" data-order-progress="${escapeAdminHtml(primaryStep)}" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-bold text-white hover:bg-bolaria-oliveDark">${escapeAdminHtml(progressButtonLabel(primaryStep, order.fulfillment))}</button>` : ''}
             ${progressWhatsapp ? `<a href="${escapeAdminHtml(progressWhatsapp)}" target="_blank" rel="noopener noreferrer" class="inline-flex rounded-full border border-bolaria-olive bg-white px-3.5 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight">📲 Avisar cliente</a>` : ''}
             ${quickPdf}
             ${approvedMoreMenu}
           </div>
           ${awaitingCustomer(order) ? `<p data-progress-timer="${escapeAdminHtml(order.id)}" class="mt-2 text-xs font-semibold text-bolaria-forest/75">${escapeAdminHtml(progressTimerText(order))}</p>` : ''}
         </div>`
      : '';
    const calendarUrl = order.status === 'approved' ? googleCalendarUrl(order) : '';
    // Com a Agenda conectada, o evento é criado sozinho; o link manual fica para quando não há evento.
    const calendarLink = calendarUrl && order.calendarEventId && !order.calendarSyncError
      ? '<span class="inline-flex rounded-full bg-bolaria-sageLight px-4 py-2 text-sm font-semibold">📅 Na Google Agenda</span>'
      : calendarUrl
      ? `${order.calendarSyncError ? `<button type="button" data-calendar-retry="${escapeAdminHtml(order.id)}" title="${escapeAdminHtml(order.calendarSyncError)}" class="inline-flex rounded-full bg-red-50 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-100">⚠️ Agenda falhou · tentar de novo</button>` : ''}<a href="${escapeAdminHtml(calendarUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-bolaria-sageLight">📅 Adicionar ao Google Agenda</a>`
      : '';
    const routeUrl = order.status === 'pending' || order.status === 'approved' ? safeRouteUrl(order) : '';
    const delivery = order.fulfillment === 'delivery'
      ? `<p><span class="font-semibold">Entrega:</span> ${escapeAdminHtml(order.deliveryAddress)}</p>${routeUrl
        ? `<p class="flex flex-wrap items-center gap-2 text-xs text-bolaria-forest/70"><a href="${escapeAdminHtml(routeUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" class="inline-flex rounded-full border border-bolaria-sage px-3 py-1 text-sm font-semibold text-bolaria-forest hover:bg-bolaria-sageLight">🗺️ Ver rota</a> Acima de 7 km, confirme se dá para entregar.</p>`
        : ''}`
      : '<p><span class="font-semibold">Modalidade:</span> Retirada</p>';
    const rejectionReason = order.status === 'rejected' && order.rejectionReason
      ? `<p><span class="font-semibold">Motivo da recusa:</span> ${escapeAdminHtml(order.rejectionReason)}</p>`
      : '';
    const hurryBanner = order.hurryRequestedAt && (order.status === 'pending' || (order.status === 'approved' && order.progress !== 'delivered'))
      ? `<p class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">⚡ Cliente pediu para acelerar às ${escapeAdminHtml(new Date(order.hurryRequestedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}${order.hurryCount > 1 ? ` (${order.hurryCount}×)` : ''}</p>`
      : '';
    const customerBadges = [
      order.status === 'cancelled' && order.cancelledBy === 'customer'
        ? '<span class="rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800">❌ Cancelado pelo cliente</span>'
        : '',
      order.status === 'approved' && order.progress === 'delivered' && order.customerConfirmedAt
        ? '<span class="rounded-full bg-bolaria-sageLight px-3 py-1 text-xs font-bold text-bolaria-oliveDark">✅ Confirmado pelo cliente</span>'
        : '',
    ].filter(Boolean).join('');
    const fee = order.fulfillment === 'delivery' && order.deliveryFeeCents != null
      ? `<p><span class="font-semibold">Frete:</span> ${order.deliveryFeeCents === 0 ? 'grátis' : formatAdminCurrency(order.deliveryFeeCents)}</p>`
      : '';
    const discount = order.discountCents
      ? `<p><span class="font-semibold">Cupom:</span> <span class="rounded-md bg-bolaria-creamWarm px-1.5 py-0.5 font-mono text-xs font-bold">${escapeAdminHtml(order.couponCode)}</span> −${formatAdminCurrency(order.discountCents)}</p>`
      : '';
    const total = (order.fulfillment === 'delivery' && order.deliveryFeeCents != null) || order.discountCents
      ? `<p><span class="font-semibold">Total:</span> ${formatAdminCurrency(orderTotalCents(order))}${order.fulfillment === 'delivery' && order.deliveryFeeCents == null ? ' + frete' : ''}</p>`
      : '';
    const totalBadge = `<span class="rounded-full bg-bolaria-oliveDark px-3 py-1 text-xs font-bold text-white">${formatAdminCurrency(orderTotalCents(order))}${order.fulfillment === 'delivery' && order.deliveryFeeCents == null ? ' + frete' : ''}</span>`;
    const fulfillmentBadge = order.fulfillment === 'delivery'
      ? '<span class="rounded-full bg-bolaria-creamWarm px-2.5 py-1 text-xs font-semibold text-bolaria-oliveDark">🛵 Entrega</span>'
      : '<span class="rounded-full bg-bolaria-sageLight px-2.5 py-1 text-xs font-semibold text-bolaria-oliveDark">🏪 Retirada</span>';
    return `${dayHeading}
      <article data-order-row="${escapeAdminHtml(order.id)}" class="rounded-2xl border border-bolaria-sage/25 p-4 md:p-5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-bolaria-oliveDark"><time datetime="${escapeAdminHtml(new Date(order.createdAt).toISOString())}" class="mr-1 rounded-lg bg-bolaria-sageLight px-2 py-0.5 text-sm font-semibold">${escapeAdminHtml(time)}</time> ${escapeAdminHtml(order.customerName)} <span class="font-normal text-bolaria-forest/60">· ${escapeAdminHtml(order.unitName)}</span></h3>
            <p class="mt-1 text-xs text-bolaria-forest/65">Pedido <span class="font-semibold tabular-nums">${escapeAdminHtml(orderNumberLabel(order))}</span> · ${new Date(order.createdAt).toLocaleString('pt-BR')}</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${fulfillmentBadge}
            ${totalBadge}
            ${order.scheduledLabel ? `<span class="rounded-full ${order.scheduledDate === todayKey && order.status === 'approved' && order.progress !== 'delivered' ? 'bg-bolaria-gold font-bold' : 'bg-bolaria-creamWarm font-semibold'} px-3 py-1 text-xs text-bolaria-oliveDark">${order.scheduledDate === todayKey && order.status === 'approved' && order.progress !== 'delivered' ? `📅 Fazer hoje · ${escapeAdminHtml(standbyTimeLabel(order))}` : `📅 ${escapeAdminHtml(order.scheduledLabel)}`}</span>` : ''}
            ${order.source === 'painel' ? '<span class="rounded-full bg-white px-3 py-1 text-xs font-semibold text-bolaria-oliveDark ring-1 ring-bolaria-sage/40">✍️ Lançado no painel</span>' : ''}
            ${customerBadges}
            <span class="rounded-full ${awaitingCustomer(order) ? 'bg-bolaria-gold text-bolaria-oliveDark' : 'bg-bolaria-sageLight'} px-3 py-1 text-xs font-semibold">${escapeAdminHtml(orderProgressLabel(order))}</span>
          </div>
        </div>
        <div class="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,.7fr)]">
          <div class="space-y-2">
            ${hurryBanner}
            <ul class="space-y-1">${itemRows}</ul>
            ${order.notes ? `<p class="rounded-xl border border-bolaria-gold/60 bg-bolaria-creamWarm px-3 py-2 text-sm font-semibold text-bolaria-oliveDark">📝 Obs.: ${escapeAdminHtml(order.notes)}</p>` : ''}
            <p class="text-sm"><span class="font-semibold">Subtotal:</span> ${formatAdminCurrency(order.subtotalCents)}</p>
            ${discount}${fee}${total}${delivery}
            <p class="text-sm"><span class="font-semibold">WhatsApp:</span> ${order.customerPhone ? escapeAdminHtml(order.customerPhone) : 'não informado'}</p>
            ${rejectionReason}
            <p class="text-xs text-bolaria-forest/60">Atualizado em ${new Date(order.statusUpdatedAt).toLocaleString('pt-BR')}</p>
          </div>
          ${order.status === 'pending'
            ? `<div class="space-y-3">${deliveryFeeField}${decisionButtons}</div>`
            : calendarLink ? `<div class="flex flex-wrap content-start items-start gap-2">${calendarLink}</div>` : ''}
        </div>
        ${progressPanel}
        ${approvalMessage || rejectionMessage ? `<div class="mt-4">${approvalMessage || rejectionMessage}</div>` : ''}
      </article>
    `;
  }).join('');
}

function highlightOrder(orderId) {
  const row = document.querySelector(`[data-order-row="${orderId}"]`);
  if (!row) return null;
  // O pedido fica na aba Pedidos: abre a aba sem criar entrada no histórico do navegador.
  if (adminTabFromHash(window.location?.hash) !== 'pedidos' || window.location?.hash !== '#pedidos') {
    globalThis.history?.replaceState?.(null, '', '#pedidos');
  }
  showAdminTab('pedidos');
  row.classList.add('ring-2', 'ring-bolaria-olive');
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return row;
}

function clearApprovalLinkFromUrl() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('aprovar');
    window.history.replaceState(null, '', url);
  } catch {
    // Sem histórico disponível: o link continua na barra, mas não aprova de novo (o pedido deixa de estar pendente).
  }
}

// Aprova pelo link da mensagem. Só roda depois da escolha do perfil: a sessão autenticada
// é a decisão humana. Entrega sem frete fixo ainda exige o frete combinado, então só abre o pedido.
async function handleApprovalLink() {
  const orderId = adminState.approvalLinkOrderId;
  if (!orderId) return;
  if (isCashier()) {
    // Se pertencer a outra loja, mantém o link para o operador trocar de perfil.
    await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/access`);
  }
  adminState.approvalLinkOrderId = '';
  clearApprovalLinkFromUrl();

  await refreshOrders('pending');
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order) {
    await refreshOrders('history');
    const decided = adminState.orders.find((item) => item.id === orderId);
    if (decided) {
      highlightOrder(orderId);
      showFeedback(`O pedido ${orderNumberLabel(decided)} já está ${orderStatusLabel(decided.status).toLowerCase()}.`, decided.status !== 'approved');
    } else {
      showFeedback(`O pedido ${orderId.slice(0, 8)} do link não foi encontrado.`, true);
    }
    return;
  }
  const number = orderNumberLabel(order);
  if (order.fulfillment === 'delivery' && !hasFixedDeliveryFee(order)) {
    highlightOrder(orderId)?.querySelector('[data-delivery-fee]')?.focus();
    showFeedback(`Pedido ${number} é de entrega: informe o frete e toque em Aprovar, ou use “Aprovar com frete grátis”.`);
    return;
  }
  await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/approve`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const receiptError = await showApprovedOrder(orderId);
  showFeedback(receiptError
    ? `Pedido ${number} de ${order.customerName} aprovado pelo link, mas o PDF não foi gerado (${receiptError.message}). Use “Gerar PDF” no pedido.`
    : `Pedido ${number} de ${order.customerName} aprovado pelo link e PDF gerado. Revise a mensagem de confirmação no pedido.`, Boolean(receiptError));
}

let ordersRequestSeq = 0;
const inFlightOrders = new Set();

const ORDER_VIEW_LABELS = {
  pending: 'Pendentes',
  active: 'Em andamento',
  deliveries: '🛵 Entregas',
  scheduled: 'Agendados',
  history: 'Histórico',
};

function renderOrderViewCounts(counts = adminState.orderCounts) {
  if (counts && typeof counts === 'object') {
    adminState.orderCounts = {
      pending: Number(counts.pending || 0),
      active: Number(counts.active || 0),
      deliveries: Number(counts.deliveries || 0),
      scheduled: Number(counts.scheduled || 0),
    };
  }
  const filters = typeof document.querySelector === 'function' ? admin$('#order-filters') : null;
  if (!filters) return;
  for (const button of filters.querySelectorAll('[data-order-view]')) {
    const view = button.dataset.orderView;
    const base = ORDER_VIEW_LABELS[view];
    if (!base) continue;
    const count = view in adminState.orderCounts ? adminState.orderCounts[view] : 0;
    button.textContent = count > 0 ? `${base} (${count})` : base;
    const selected = view === adminState.orderView;
    const highlightPending = view === 'pending' && count > 0 && !selected;
    button.className = selected
      ? 'rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white'
      : highlightPending
        ? 'rounded-full border border-bolaria-gold bg-bolaria-creamWarm px-4 py-2 text-sm font-bold text-bolaria-oliveDark ring-2 ring-bolaria-gold/60 hover:bg-bolaria-gold/40'
        : 'rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-bolaria-sageLight';
  }
}

function markOrdersSyncedNow() {
  const button = typeof document.querySelector === 'function' ? admin$('#refresh-orders') : null;
  if (!button) return;
  const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  button.textContent = `↻ Atualizado ${now}`;
}

async function refreshOrders(view = adminState.orderView) {
  const reqId = ++ordersRequestSeq;
  const apiView = view === 'deliveries' ? 'active' : view;
  const [result] = await Promise.all([
    adminRequest(`/api/admin/orders?view=${encodeURIComponent(apiView)}`),
    view === 'deliveries' && typeof loadCouriers === 'function' ? loadCouriers() : null,
  ]);
  if (reqId !== ordersRequestSeq) return;
  if (!Array.isArray(result.orders)) throw new Error('O servidor retornou uma lista de pedidos inválida.');
  adminState.orderView = view;
  adminState.orders = result.orders;
  if (view === 'scheduled' || view === 'active') {
    adminState.scheduledToday = scheduledOrdersForToday(result.orders);
  } else if (view === 'pending' && (result.counts?.scheduled || 0) > 0) {
    adminRequest('/api/admin/orders?view=scheduled').then((scheduledRes) => {
      if (Array.isArray(scheduledRes?.orders)) {
        adminState.scheduledToday = scheduledOrdersForToday(scheduledRes.orders);
        renderScheduledTodayBanner();
      }
    }).catch(() => {});
  } else if (view === 'pending' && result.counts && result.counts.scheduled === 0) {
    adminState.scheduledToday = [];
  }
  if (Number.isSafeInteger(result.autoCompleteMs) && result.autoCompleteMs > 0) adminState.autoCompleteMs = result.autoCompleteMs;
  ensureProgressTimer();
  markOrdersSyncedNow();
  for (const button of admin$('#order-filters').querySelectorAll('[data-order-view]')) {
    const selected = button.dataset.orderView === view;
    button.setAttribute('aria-pressed', String(selected));
  }
  renderOrderViewCounts(result.counts);
  const deliveriesPanel = admin$('#deliveries-panel');
  const ordersList = admin$('#orders-list');
  if (view === 'deliveries') {
    ordersList?.classList.add('hidden');
    deliveriesPanel?.classList.remove('hidden');
    if (typeof renderDeliveriesPanel === 'function') renderDeliveriesPanel();
  } else {
    deliveriesPanel?.classList.add('hidden');
    ordersList?.classList.remove('hidden');
    renderOrders();
  }
}

async function performOrderAction(button) {
  const orderId = button.dataset.orderId;
  const action = button.dataset.orderAction;
  if (inFlightOrders.has(orderId)) return;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order) throw new Error('Atualize a lista antes de alterar este pedido.');

  let body = {};
  // "Aceitar e avisar cliente": a aba do WhatsApp abre já no clique (depois de esperar o servidor,
  // o navegador bloquearia) e recebe a mensagem de aprovação quando o pedido for aprovado.
  // Cancelar também avisa: sem a API do WhatsApp, todo aviso ao cliente é manual (18/12).
  const notify = ((action === 'approve' && button.dataset.notify === 'true') || action === 'cancel') && Boolean(order.customerPhone);
  let popup = null;
  if (action === 'approve') {
    if (hasFixedDeliveryFee(order)) {
      // Frete fixo da loja, já gravado no pedido: o Worker usa esse valor.
    } else if (order.fulfillment === 'delivery' && button.dataset.freeDelivery === 'true') {
      body.deliveryFeeCents = 0;
    } else if (order.fulfillment === 'delivery') {
      const rawFee = button.closest('[data-order-row]').querySelector('[data-delivery-fee]').value.trim();
      const amount = Number(rawFee);
      if (!/^\d+(?:\.\d{1,2})?$/.test(rawFee)
        || !Number.isFinite(amount) || !Number.isSafeInteger(Math.round(amount * 100))) {
        throw new Error('Informe um valor válido para o frete combinado, incluindo 0 se não houver cobrança.');
      }
      body.deliveryFeeCents = Math.round(amount * 100);
    }
    const feeConfirmation = hasFixedDeliveryFee(order)
      ? (order.deliveryFeeCents === 0 ? ' Frete fixo da loja: grátis.' : ` Frete fixo da loja: ${formatAdminCurrency(order.deliveryFeeCents)}.`)
      : order.fulfillment === 'delivery'
      ? (body.deliveryFeeCents === 0 ? ' O frete será grátis.' : ` O frete combinado será ${formatAdminCurrency(body.deliveryFeeCents)}.`)
      : '';
    const question = notify ? 'Aceitar este pedido e abrir o WhatsApp com a mensagem para o cliente?' : 'Aprovar este pedido?';
    const confirmed = await confirmAction(`${question}${feeConfirmation}`, {
      title: notify ? 'Aceitar e avisar cliente' : 'Aprovar pedido',
      okLabel: notify ? '✅ Aceitar e abrir WhatsApp' : 'Aprovar',
      onConfirm: () => (notify ? openBlankTab() : null),
    });
    if (!confirmed) return;
    popup = confirmed.value;
  } else if (action === 'reject' && button.dataset.rejectReason) {
    const reason = button.dataset.rejectReason;
    const confirmed = await confirmAction(`Recusar este pedido com o motivo “${reason}”? O cliente vê o motivo na página do pedido.`, {
      title: reason, okLabel: 'Recusar pedido', danger: true,
    });
    if (!confirmed) return;
    body = { reason };
  } else if (action === 'reject') {
    const reason = await askRejectionReason(order);
    if (reason === null) return;
    body = { reason };
  } else if (action === 'cancel') {
    const question = notify
      ? 'Cancelar este pedido aprovado e abrir o WhatsApp com a mensagem para o cliente? Essa decisão não poderá ser desfeita.'
      : 'Cancelar este pedido aprovado? Essa decisão não poderá ser desfeita.';
    const confirmed = await confirmAction(question, {
      title: 'Cancelar pedido',
      okLabel: notify ? 'Cancelar e abrir WhatsApp' : 'Cancelar pedido',
      danger: true,
      onConfirm: () => (notify ? openBlankTab() : null),
    });
    if (!confirmed) return;
    popup = confirmed.value;
  } else {
    throw new Error('Ação de pedido desconhecida.');
  }

  inFlightOrders.add(orderId);
  button.disabled = true;
  try {
    try {
      await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/${action}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    } catch (error) {
      popup?.close();
      throw error;
    }
    if (action === 'approve') {
      const approvedOrder = {
        ...order,
        status: 'approved',
        ...(body.deliveryFeeCents !== undefined ? { deliveryFeeCents: body.deliveryFeeCents } : {}),
      };
      let receiptError = null;
      try {
        receiptError = await showApprovedOrder(orderId, approvedOrder);
        showFeedback(receiptError
          ? `Pedido aprovado, mas o PDF não foi gerado (${receiptError.message}). Use “Gerar PDF” no pedido.`
          : 'Pedido aprovado e PDF gerado. Use “Mandar mensagem para o cliente” no topo para avisar pelo WhatsApp.', Boolean(receiptError));
      } catch (error) {
        showFeedback(`Pedido aprovado, mas não foi possível atualizar a lista: ${error.message}`, true);
      }
      if (notify) openApprovalWhatsApp(orderId, popup, approvedOrder, receiptError);
    } else if (action === 'reject') {
      // Abre o pedido no Histórico com a mensagem de recusa pronta para o WhatsApp.
      adminState.openOrderMessages.add(orderId);
      try {
        await refreshOrders('history');
        highlightOrder(orderId);
        showFeedback(body.reason === CUSTOMER_NOT_FOUND
          ? 'Pedido recusado: cliente não encontrado. O cliente vê o motivo na página do pedido.'
          : order.customerPhone
          ? 'Pedido recusado. A mensagem para o cliente está no pedido: toque em “Revisar no WhatsApp”.'
          : 'Pedido recusado. O cliente não informou telefone: copie a mensagem do pedido.');
      } catch (error) {
        showFeedback(`Pedido recusado, mas não foi possível atualizar a lista: ${error.message}`, true);
      }
    } else {
      // Abre o pedido no Histórico com a mensagem de cancelamento (e o WhatsApp, se a aba abriu).
      adminState.openOrderMessages.add(orderId);
      showFeedback(order.customerPhone
        ? 'Pedido cancelado. A mensagem para o cliente está no pedido, no Histórico.'
        : 'Pedido cancelado. O cliente não informou telefone: copie a mensagem do pedido.');
      try {
        await refreshOrders('history');
        highlightOrder(orderId);
      } catch (error) {
        showFeedback(`A ação foi salva, mas não foi possível atualizar a lista: ${error.message}`, true);
      }
      if (notify) {
        const cancelled = adminState.orders.find((item) => item.id === orderId) || { ...order, status: 'cancelled' };
        openCustomerWhatsApp(popup, customerWhatsAppUrl(cancelled, buildOrderCancellationMessage(cancelled)),
          'Pedido cancelado. A mensagem para o cliente abriu no WhatsApp: confira e envie.',
          'Pedido cancelado, mas o navegador bloqueou a janela do WhatsApp. Use “Revisar no WhatsApp” no pedido.');
      }
    }
  } finally {
    inFlightOrders.delete(orderId);
    button.disabled = false;
  }
}

/**
 * Leva a aba aberta no clique para o WhatsApp do cliente com a mensagem de aprovação (já com o frete
 * aprovado e o link do PDF). Sem a aba (bloqueada pelo navegador), a mensagem continua no pedido.
 */
function openApprovalWhatsApp(orderId, popup, fallbackOrder, receiptError) {
  const approved = adminState.orders.find((item) => item.id === orderId) || { ...fallbackOrder, status: 'approved' };
  openCustomerWhatsApp(popup, customerWhatsAppUrl(approved, buildOrderApprovalMessage(approved)),
    receiptError ? '' : 'Pedido aprovado. A mensagem para o cliente abriu no WhatsApp: confira e envie.',
    'Pedido aprovado, mas o navegador bloqueou a janela do WhatsApp. Use “Revisar no WhatsApp” no pedido.');
}

/** Leva a aba aberta no clique para o WhatsApp; sem a aba (bloqueada) ou sem link, fecha e avisa. */
function openCustomerWhatsApp(popup, url, okText, blockedText) {
  if (popup && url) {
    popup.location.href = url;
    if (okText) showFeedback(okText);
    return;
  }
  popup?.close();
  showFeedback(blockedText, true);
}

/**
 * Confirmação dos pedidos na janela do painel (#action-confirm), no lugar do confirm() do navegador.
 * `onConfirm` roda DENTRO do clique em "Confirmar": a aba do WhatsApp aberta ali nunca é bloqueada
 * (com o confirm(), o navegador bloqueava se a pessoa levasse alguns segundos para responder).
 * Devolve { value } com o retorno de onConfirm, ou null se a pessoa voltou.
 */
function confirmAction(text, { title = 'Confirmar', okLabel = 'Confirmar', danger = false, onConfirm = () => null } = {}) {
  const dialog = typeof document.querySelector === 'function' ? admin$('#action-confirm') : null;
  if (typeof dialog?.showModal !== 'function') {
    return Promise.resolve(window.confirm(text) ? { value: onConfirm() } : null);
  }
  admin$('#action-confirm-title').textContent = title;
  admin$('#action-confirm-text').textContent = text;
  const ok = dialog.querySelector('[data-action-confirm="ok"]');
  const cancel = dialog.querySelector('[data-action-confirm="cancel"]');
  ok.textContent = okLabel;
  ok.className = danger
    ? 'rounded-full bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800'
    : 'rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark';
  return new Promise((resolve) => {
    let result = null;
    const onOk = () => {
      result = { value: onConfirm() };
      dialog.close();
    };
    const onCancel = () => dialog.close();
    ok.addEventListener('click', onOk);
    cancel.addEventListener('click', onCancel);
    dialog.addEventListener('close', () => {
      ok.removeEventListener('click', onOk);
      cancel.removeEventListener('click', onCancel);
      resolve(result);
    }, { once: true });
    dialog.showModal();
    ok.focus();
  });
}

/** Aba vazia aberta no clique, levada depois ao WhatsApp (sem acesso de volta ao painel). */
function openBlankTab() {
  const popup = window.open('about:blank', '_blank');
  if (popup) popup.opener = null;
  return popup;
}

/**
 * Janela "Recusar pedido" (#reject-dialog): motivo opcional (até 200 caracteres) com sugestões.
 * Devolve o motivo ('' sem motivo) ou null se a pessoa desistiu.
 */
function askRejectionReason(order) {
  const dialog = admin$('#reject-dialog');
  if (typeof dialog?.showModal !== 'function') {
    return Promise.resolve(window.confirm('Recusar este pedido? Essa decisão não poderá ser desfeita.') ? '' : null);
  }
  const input = admin$('#reject-reason');
  if (!dialog.dataset.ready) {
    dialog.dataset.ready = 'true';
    dialog.addEventListener('click', (event) => {
      const chip = event.target.closest?.('[data-reject-suggestion]');
      if (!chip) return;
      input.value = chip.dataset.rejectSuggestion;
      input.focus();
    });
  }
  input.value = '';
  admin$('#reject-dialog-order').textContent = `Pedido ${orderNumberLabel(order)} · ${order.customerName}`;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'confirm' ? input.value.replace(/\s+/g, ' ').trim().slice(0, 200) : null);
    }, { once: true });
    dialog.showModal();
    input.focus();
  });
}

/* ---------- Aviso de pedido novo (som + título piscando + recarga rápida, I35) ---------- */
// Com o painel aberto e visível, consulta a cada 10 s (30 s em segundo plano) e recarrega na hora
// ao voltar para a aba. Atualiza badges das sub-abas e mantém Em andamento / Entregas atualizados.
const ORDER_ALERT_MS = 10 * 1000;
const ORDER_ALERT_HIDDEN_MS = 30 * 1000;
const orderAlerts = {
  timer: null, knownIds: null, polling: false, audio: null, titleTimer: null, baseTitle: '', unseen: 0, listening: false,
  wakeListening: false, lastWakeAt: 0, active: false,
};

/** Ids novos em relação aos já vistos (null na primeira consulta, que só registra o que já existe). */
function newPendingIds(known, orders) {
  if (!known) return [];
  return orders.map((order) => order.id).filter((id) => !known.has(id));
}

function unlockOrderAlertSound() {
  if (orderAlerts.audio) {
    orderAlerts.audio.resume?.().catch?.(() => {});
    return;
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    orderAlerts.audio = new AudioContextClass();
  } catch {
    orderAlerts.audio = null;
  }
}

/** Duas notas curtas (o navegador só toca depois do primeiro toque ou tecla no painel). */
function playOrderAlertSound() {
  const audio = orderAlerts.audio;
  if (!audio || audio.state === 'closed') return;
  try {
    audio.resume?.().catch?.(() => {});
    const start = audio.currentTime + 0.02;
    [[880, 0], [1318.5, 0.18]].forEach(([frequency, offset]) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.35, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.32);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.35);
    });
  } catch {
    // Sem som disponível: o título piscando e o aviso continuam.
  }
}

function flashOrderTitle(count) {
  orderAlerts.unseen += count;
  if (!orderAlerts.baseTitle) orderAlerts.baseTitle = document.title;
  const alertTitle = `🔔 (${orderAlerts.unseen}) Pedido novo!`;
  document.title = alertTitle;
  if (orderAlerts.titleTimer || typeof setInterval !== 'function') return;
  orderAlerts.titleTimer = setInterval(() => {
    document.title = document.title === orderAlerts.baseTitle ? `🔔 (${orderAlerts.unseen}) Pedido novo!` : orderAlerts.baseTitle;
  }, 1000);
}

function stopOrderTitleFlash() {
  if (orderAlerts.titleTimer) clearInterval(orderAlerts.titleTimer);
  orderAlerts.titleTimer = null;
  if (orderAlerts.baseTitle) document.title = orderAlerts.baseTitle;
  orderAlerts.baseTitle = '';
  orderAlerts.unseen = 0;
}

/** Qualquer toque ou tecla no painel: libera o som (regra do navegador) e para o título piscando. */
function handleOrderAlertInteraction() {
  unlockOrderAlertSound();
  standbyBoard.fresh.clear();
  if (orderAlerts.titleTimer && document.visibilityState !== 'hidden') stopOrderTitleFlash();
}

/** Mantém os fretes digitados nos pendentes quando a lista se redesenha sozinha. */
function renderOrdersKeepingInputs() {
  const typed = {};
  for (const input of document.querySelectorAll?.('[data-order-row] [data-delivery-fee]') || []) {
    const id = input.closest('[data-order-row]')?.dataset.orderRow;
    if (id && input.value) typed[id] = input.value;
  }
  renderOrders();
  for (const row of document.querySelectorAll?.('[data-order-row]') || []) {
    const input = typed[row.dataset.orderRow] ? row.querySelector('[data-delivery-fee]') : null;
    if (input) input.value = typed[row.dataset.orderRow];
  }
}

async function pollPendingOrders() {
  if (!adminState.token || orderAlerts.polling) return;
  orderAlerts.polling = true;
  try {
    const prevCounts = { ...adminState.orderCounts };
    const result = await adminRequest('/api/admin/orders?view=pending');
    if (!Array.isArray(result.orders)) return;
    const fresh = newPendingIds(orderAlerts.knownIds, result.orders);
    orderAlerts.knownHurries ??= new Map();
    const freshHurries = [];
    for (const order of result.orders) {
      if (order.hurryRequestedAt && orderAlerts.knownHurries.get(order.id) !== order.hurryRequestedAt) {
        if (orderAlerts.knownIds) freshHurries.push(order);
        orderAlerts.knownHurries.set(order.id, order.hurryRequestedAt);
      }
    }
    const changed = !orderAlerts.knownIds || orderAlerts.knownIds.size !== result.orders.length || fresh.length > 0 || freshHurries.length > 0;
    orderAlerts.knownIds = new Set(result.orders.map((order) => order.id));
    if (result.counts) renderOrderViewCounts(result.counts);
    else renderOrderViewCounts({ ...adminState.orderCounts, pending: result.orders.length });
    markOrdersSyncedNow();

    if (changed && adminState.orderView === 'pending') {
      adminState.orders = result.orders;
      renderOrdersKeepingInputs();
    } else if (result.counts && document.visibilityState !== 'hidden'
      && ['active', 'deliveries', 'scheduled'].includes(adminState.orderView)
      && prevCounts[adminState.orderView] !== adminState.orderCounts[adminState.orderView]) {
      refreshOrders(adminState.orderView).catch(() => {});
    }
    standbyBoard.pending = result.orders;
    for (const id of fresh) standbyBoard.fresh.add(id);
    // Com a tela de descanso à vista (e aba visível), o quadro dela se atualiza (e busca os agendados de hoje).
    if (isStandbyVisible() && document.visibilityState !== 'hidden') refreshStandbyBoard({ pending: false });
    if (!fresh.length) {
      if (freshHurries.length) {
        playOrderAlertSound();
        showFeedback(`⚡ ${freshHurries[0].customerName || 'Cliente'} pediu para acelerar o pedido!`);
      }
      return;
    }
    playOrderAlertSound();
    flashOrderTitle(fresh.length);
    const first = result.orders.find((order) => order.id === fresh[0]);
    showFeedback(fresh.length === 1
      ? `🔔 Pedido novo de ${first?.customerName || 'cliente'}${first?.unitName ? ` · ${first.unitName}` : ''}. Veja em Pendentes.`
      : `🔔 ${fresh.length} pedidos novos. Veja em Pendentes.`);
  } catch {
    // Sem conexão ou sessão vencida: tenta de novo na próxima volta (o resto do painel avisa o erro).
  } finally {
    orderAlerts.polling = false;
  }
}

function scheduleNextOrderPoll() {
  if (!orderAlerts.active || typeof setTimeout !== 'function') return;
  if (orderAlerts.timer) clearTimeout(orderAlerts.timer);
  const delay = document.visibilityState === 'hidden' ? ORDER_ALERT_HIDDEN_MS : ORDER_ALERT_MS;
  orderAlerts.timer = setTimeout(async () => {
    await pollPendingOrders();
    scheduleNextOrderPoll();
  }, delay);
}

/** Ao voltar para a aba (ex.: depois de lançar pedido no cardápio ou voltar do WhatsApp), atualiza na hora. */
function handleOrderAlertWake() {
  if (!adminState.token || document.visibilityState === 'hidden') return;
  const now = Date.now();
  if (now - orderAlerts.lastWakeAt < 1500) return;
  orderAlerts.lastWakeAt = now;
  pollPendingOrders().finally(() => scheduleNextOrderPoll());
  if (['active', 'deliveries', 'scheduled'].includes(adminState.orderView)) {
    refreshOrders(adminState.orderView).catch(() => {});
  }
}

function startOrderAlerts() {
  stopOrderAlerts();
  orderAlerts.active = true;
  if (!orderAlerts.listening && typeof window.addEventListener === 'function') {
    orderAlerts.listening = true;
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, handleOrderAlertInteraction, { capture: true, passive: true });
  }
  if (!orderAlerts.wakeListening && typeof window.addEventListener === 'function') {
    orderAlerts.wakeListening = true;
    window.addEventListener('focus', handleOrderAlertWake);
    document.addEventListener?.('visibilitychange', handleOrderAlertWake);
  }
  pollPendingOrders().finally(() => scheduleNextOrderPoll());
}

function stopOrderAlerts() {
  orderAlerts.active = false;
  if (orderAlerts.timer) clearTimeout(orderAlerts.timer);
  orderAlerts.timer = null;
  orderAlerts.knownIds = null;
  stopOrderTitleFlash();
  // Sem sessão a tela de descanso some; os pedidos guardados para ela também.
  Object.assign(standbyBoard, { pending: [], scheduled: [], fresh: new Set() });
}

/* ---------- Pedidos na tela de descanso (I22) ---------- */
// O monitor pode estar à vista dos clientes: só primeiro nome, itens, horário e loja (nunca
// telefone, endereço, observações nem sobrenome). O Caixa só recebe os pedidos da própria loja.
const STANDBY_BOARD_MAX = 8;
const standbyBoard = { pending: [], scheduled: [], fresh: new Set(), loading: false };

function standbyFirstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'Cliente';
}

/** Hora da fila: a faixa do agendamento ("15h–18h") ou a hora em que o pedido chegou. */
function standbyTimeLabel(order) {
  const slot = String(order.scheduledLabel || '').split(' · ').pop();
  if (order.scheduledLabel && slot) return slot;
  return new Date(order.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
}

/**
 * Agendados já aprovados, de hoje e dos próximos dias, ainda não entregues (18/12: antes eram só os de
 * hoje). Os pendentes ficam na outra coluna. A ordem é a da agenda (o Worker já devolve assim).
 */
function standbyScheduledUpcoming(orders, today = brasiliaDateKey()) {
  return orders.filter((order) => order.status === 'approved' && order.scheduledDate >= today && order.progress !== 'delivered');
}

/** Dia do agendado na tela de descanso: "Hoje", "Amanhã" ou o dia da agenda ("qui 01/01"). */
function standbyDayLabel(order, today = brasiliaDateKey()) {
  if (!order.scheduledDate) return '';
  if (order.scheduledDate === today) return 'Hoje';
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  if (order.scheduledDate === tomorrow) return 'Amanhã';
  const day = String(order.scheduledLabel || '').split(' · ')[0];
  return day || order.scheduledDate.split('-').reverse().slice(0, 2).join('/');
}

function standbyRowsHtml(orders, { showUnit, kind }) {
  const rows = orders.slice(0, STANDBY_BOARD_MAX).map((order) => {
    const items = (order.items || []).map((item) => `${item.quantity}× ${item.name}`).join(' · ');
    const extra = kind === 'pending' && order.scheduledLabel ? `📅 ${order.scheduledLabel}` : kind === 'scheduled' ? orderProgressLabel(order) : '';
    const day = kind === 'scheduled' ? standbyDayLabel(order) : '';
    return `<li class="standby__row${standbyBoard.fresh.has(order.id) ? ' standby__row--new' : ''}">
        <span class="standby__time">${day ? `<span class="standby__day">${escapeAdminHtml(day)}</span>` : ''}${escapeAdminHtml(standbyTimeLabel(order))}</span>
        <span class="standby__who"><b>${escapeAdminHtml(standbyFirstName(order.customerName))}</b>${showUnit ? ` <span class="standby__unit">${escapeAdminHtml(order.unitName)}</span>` : ''}${order.fulfillment === 'delivery' ? ' <span class="standby__unit">🛵 entrega</span>' : ''}
          <span class="standby__items">${escapeAdminHtml(items)}</span>
          ${extra ? `<span class="standby__unit">${escapeAdminHtml(extra)}</span>` : ''}</span>
      </li>`;
  });
  const more = orders.length - STANDBY_BOARD_MAX;
  if (more > 0) rows.push(`<li class="standby__more">+ ${more} ${more === 1 ? 'pedido' : 'pedidos'}</li>`);
  return rows.join('');
}

function renderStandbyBoard() {
  const board = admin$('#standby-board');
  if (!board) return;
  const { pending, scheduled } = standbyBoard;
  // Super Admin com mais de uma loja vê o nome da loja em cada pedido.
  const showUnit = !isCashier() && (adminState.units?.length || 0) > 1;
  const columns = [['pending', pending], ['scheduled', scheduled]];
  for (const [kind, orders] of columns) {
    const column = admin$(`#standby-${kind}`);
    if (!column) continue;
    const section = column.closest?.('section');
    if (section) section.hidden = !orders.length;
    column.innerHTML = standbyRowsHtml(orders, { showUnit, kind });
    const count = admin$(`[data-standby-count="${kind}"]`);
    if (count) count.textContent = String(orders.length);
  }
  const hasOrders = pending.length + scheduled.length > 0;
  board.hidden = !hasOrders;
  admin$('#standby')?.classList.toggle('standby--board', hasOrders);
}

/** Busca os pendentes (opcional) e os agendados de hoje em diante para o quadro da tela de descanso. */
async function refreshStandbyBoard({ pending = true } = {}) {
  if (!adminState.token || standbyBoard.loading) return;
  standbyBoard.loading = true;
  try {
    const [pendingResult, scheduledResult] = await Promise.all([
      pending ? adminRequest('/api/admin/orders?view=pending') : null,
      adminRequest('/api/admin/orders?view=scheduled'),
    ]);
    if (Array.isArray(pendingResult?.orders)) standbyBoard.pending = pendingResult.orders;
    if (Array.isArray(scheduledResult?.orders)) {
      standbyBoard.scheduled = standbyScheduledUpcoming(scheduledResult.orders);
      adminState.scheduledToday = scheduledOrdersForToday(scheduledResult.orders);
      renderScheduledTodayBanner();
    }
  } catch {
    // Sem conexão: o quadro fica como estava e tenta de novo na próxima consulta.
  } finally {
    standbyBoard.loading = false;
  }
  renderStandbyBoard();
}

/** Leva o pedido aprovado para a etapa do botão. Entregue/retirado sai de "Em andamento". */
async function performOrderProgress(button) {
  const orderId = button.dataset.orderId;
  const progress = button.dataset.orderProgress;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order || order.status !== 'approved') throw new Error('Atualize a lista antes de alterar este pedido.');
  inFlightOrders.add(orderId);
  button.disabled = true;
  try {
    const result = await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/progress`, {
      method: 'POST',
      body: JSON.stringify({ progress }),
    });
    Object.assign(order, {
      progress: result.progress,
      progressUpdatedAt: result.progressUpdatedAt,
      progressAuto: Boolean(result.progressAuto),
    });
    const label = orderProgressLabel(order);
    const notice = order.customerPhone ? ' Use “Avisar cliente” para mandar a mensagem no WhatsApp.' : '';
    if (progress === 'delivered' && adminState.orderView === 'active') {
      // Saiu da lista "Em andamento": continua no Histórico até o fechamento de caixa.
      adminState.orders = adminState.orders.filter((item) => item.id !== orderId);
      showFeedback(`Pedido ${orderNumberLabel(order)}: ${label.toLowerCase()}. Ele continua no Histórico até o fechamento de caixa.`);
    } else {
      showFeedback(`Pedido ${orderNumberLabel(order)}: ${label.toLowerCase()}.${notice}`);
    }
    renderOrders();
  } finally {
    inFlightOrders.delete(orderId);
    button.disabled = false;
  }
}

/** Pede ao Worker o link assinado do PDF, valida e guarda em adminState.receiptLinks. */
async function requestReceiptLink(orderId) {
  const result = await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/receipt-link`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const receiptUrl = new URL(result.url);
  const expectedOrigin = new URL(adminUrl('/')).origin;
  const order = adminState.orders.find((item) => item.id === orderId);
  const day = 24 * 60 * 60 * 1000;
  // Link curto (/r/<código>.<assinatura>): vale até 7 dias depois da aprovação ou da data agendada
  // (até 30 dias à frente). Pedido de antes dos links curtos: token longo de 7 dias.
  const shortLink = Boolean(order?.publicCode)
    && new RegExp(`^/r/${order.publicCode}\\.[A-Za-z0-9_-]{16}$`).test(receiptUrl.pathname) && !receiptUrl.search;
  const longLink = receiptUrl.pathname === `/api/order-receipts/${orderId}.pdf` && receiptUrl.searchParams.has('token');
  const maxValidity = shortLink ? 38 * day : 7 * day;
  if (receiptUrl.origin !== expectedOrigin
    || (!shortLink && !longLink)
    || !Number.isSafeInteger(result.expiresAt)
    || result.expiresAt <= Date.now()
    || result.expiresAt > Date.now() + maxValidity + 5000) {
    throw new Error('O servidor retornou um link de PDF inválido ou com validade incorreta.');
  }
  adminState.receiptLinks[orderId] = { url: receiptUrl.toString(), expiresAt: result.expiresAt };
  return adminState.receiptLinks[orderId];
}

function hideApprovedOrderBanner() {
  const banner = typeof document.querySelector === 'function' ? admin$('#approved-order-banner') : null;
  if (!banner) return;
  banner.classList.add('hidden');
  banner.innerHTML = '';
}

function showApprovedOrderBanner(order) {
  const banner = typeof document.querySelector === 'function' ? admin$('#approved-order-banner') : null;
  if (!banner || !order) return;
  const message = buildOrderApprovalMessage(order);
  const waUrl = customerWhatsAppUrl(order, message);
  const targetView = order.scheduledDate ? 'scheduled' : 'active';
  const targetLabel = targetView === 'scheduled' ? 'Ver em Agendados' : 'Ver em Em andamento';
  banner.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="font-semibold">✅ Pedido #${escapeAdminHtml(orderNumberLabel(order))} de ${escapeAdminHtml(order.customerName)} aprovado!</p>
      <div class="flex flex-wrap items-center gap-2">
        ${waUrl ? `<a href="${escapeAdminHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="rounded-full bg-[#25A244] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E8A39]">📲 Mandar mensagem para o cliente</a>` : ''}
        <button type="button" data-approved-goto="${targetView}" data-approved-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-bolaria-olive px-3.5 py-2 text-xs font-bold hover:bg-white">${targetLabel}</button>
        <button type="button" data-approved-dismiss aria-label="Fechar aviso" class="rounded-full px-2.5 py-1.5 text-xs font-semibold text-bolaria-forest/70 hover:bg-white">✕</button>
      </div>
    </div>
  `;
  banner.classList.remove('hidden');
}

/**
 * Depois de aprovar: gera o PDF, mostra no topo o botão "Mandar mensagem para o cliente" e mantém
 * o operador na lista de Pendentes sem rolar a página lá para baixo.
 */
async function showApprovedOrder(orderId, approvedOrder = null) {
  let receiptError = null;
  try {
    await requestReceiptLink(orderId);
  } catch (error) {
    receiptError = error;
  }
  const order = approvedOrder || adminState.orders.find((item) => item.id === orderId);
  adminState.openOrderMessages.add(orderId);
  await refreshOrders('pending');
  if (order) showApprovedOrderBanner(order);
  return receiptError;
}

async function generateOrderReceiptLink(button) {
  const orderId = button.dataset.orderId;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order || order.status !== 'approved') throw new Error('O PDF só pode ser gerado para um pedido aprovado.');

  inFlightOrders.add(orderId);
  button.disabled = true;
  try {
    await requestReceiptLink(orderId);
    // A mensagem continua aberta e o foco volta ao mesmo botão, sem rolar a página.
    adminState.openOrderMessages.add(orderId);
    renderOrders();
    document.querySelector?.(`[data-order-receipt][data-order-id="${orderId}"]`)?.focus({ preventScroll: true });
    showFeedback(`Link do PDF gerado. Ele vale até ${new Date(adminState.receiptLinks[orderId].expiresAt).toLocaleString('pt-BR')} e foi incluído na mensagem de aprovação.`);
  } finally {
    inFlightOrders.delete(orderId);
    button.disabled = false;
  }
}

/* ---------- Fechamento de caixa ---------- */

const BRASILIA_DATE_TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function brasiliaParts(timestamp) {
  return Object.fromEntries(BRASILIA_DATE_TIME.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
}

/**
 * Envia a planilha do fechamento para "Fechamento caixa / ano / mês" no Google Drive.
 * Devolve `{ saved, path }`, `{ saved: false }` (Google não conectado) ou `{ error }`: nunca interrompe o fechamento.
 */
async function sendClosingToDrive(bytes, closedAt, unitId = '') {
  try {
    return await adminRequest(`/api/admin/orders/close/drive?closedAt=${closedAt}${unitId ? `&unitId=${encodeURIComponent(unitId)}` : ''}`, {
      method: 'POST',
      body: new Blob([bytes], { type: XLSX_MIME }),
    });
  } catch (error) {
    const message = String(error.message || 'falha de rede').trim();
    return { error: /[.!?]$/.test(message) ? message : `${message}.` };
  }
}

/** Nome da loja do fechamento: a do Caixa, a escolhida pelo Super Admin ou "todas as lojas". */
function closingStoreLabel(unitId) {
  const id = isCashier() ? adminState.session.unitId : unitId;
  if (id) return adminState.units.find((unit) => unit.id === id)?.nome || '';
  return adminState.units.length > 1 ? 'todas as lojas' : '';
}

/**
 * Baixa a planilha (.xlsx) dos pedidos decididos, salva uma cópia no Drive e depois os apaga do banco.
 * `unitId`: a loja escolhida pelo Super Admin (vazio = todas); o Caixa fecha sempre a própria.
 * Devolve false se a pessoa desistiu e true quando o fechamento terminou (mesmo sem pedidos).
 */
async function closeRegister(button, unitId = '') {
  requireXlsxEngine();
  const lastCashier = globalThis.localStorage?.getItem('labolaria-cashier-name') || '';
  const typed = window.prompt('Nome de quem está fechando o caixa:', lastCashier);
  if (typed === null) return false;
  const cashier = typed.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!cashier) {
    showFeedback('Informe o nome de quem está fechando o caixa.', true);
    return false;
  }
  globalThis.localStorage?.setItem('labolaria-cashier-name', cashier);
  const store = closingStoreLabel(unitId);
  const storeText = store === 'todas as lojas' ? ' de todas as lojas' : store ? ` da loja ${store}` : '';
  if (!(await askConfirm(
    `Fechar o caixa${storeText} em nome de ${cashier}?\n\nVai baixar uma planilha do Excel com os pedidos do histórico (aprovados, rejeitados e cancelados) e depois APAGAR esses pedidos do banco de dados. Guarde a planilha: ela passa a ser o único registro deles. Pedidos pendentes continuam na lista.`,
    { title: 'Fechar caixa', okLabel: 'Fechar caixa', danger: true },
  ))) return false;
  button.disabled = true;
  try {
    const result = await adminRequest('/api/admin/orders/close', { method: 'POST', body: JSON.stringify(unitId ? { unitId } : {}) });
    if (!Array.isArray(result.orders)) throw new Error('O servidor retornou um fechamento inválido.');
    const pendingNote = result.pendingCount ? ` ${result.pendingCount} pedido(s) pendente(s) continuam na lista.` : '';
    if (!result.orders.length) {
      showFeedback(`Não havia pedidos no histórico para fechar.${pendingNote}`);
      loadClosingStatus().catch(() => {});
      return true;
    }
    const when = brasiliaParts(result.closedAt);
    const cashierSlug = cashier.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const workbook = buildXlsx(closingWorkbookSheets(result.orders, { cashier, closedAt: result.closedAt }));
    downloadBinaryFile(
      `fechamento-${when.year}-${when.month}-${when.day}-${when.hour}${when.minute}${cashierSlug ? `-${cashierSlug}` : ''}.xlsx`,
      workbook,
    );
    const drive = await sendClosingToDrive(workbook, result.closedAt, unitId);
    const driveNote = drive.error
      ? ` Planilha baixada, mas não foi para o Drive: ${drive.error} Guarde o arquivo baixado.`
      : (drive.saved ? ` Salva no Drive em ${drive.path}.` : '');
    const approved = result.orders.filter((order) => order.status === 'approved');
    const approvedTotal = approved.reduce((sum, order) => sum + orderTotalCents(order), 0);
    const summary = `Caixa fechado por ${cashier}: ${result.orders.length} pedido(s) na planilha, ${approved.length} aprovado(s) somando ${formatAdminCurrency(approvedTotal)}.${driveNote}`;
    // Só depois de a planilha ser baixada (e enviada ao Drive, dando certo ou não): apaga do banco
    // exatamente os pedidos deste fechamento. Se falhar, eles entram de novo no próximo fechamento.
    try {
      await adminRequest('/api/admin/orders/purge', { method: 'POST', body: JSON.stringify({ closedAt: result.closedAt }) });
      showFeedback(`${summary} Os pedidos foram apagados do banco.${pendingNote}`, Boolean(drive.error));
    } catch (error) {
      showFeedback(`${summary} Mas não foi possível apagá-los do banco (${error.message}); eles entram de novo no próximo fechamento.${pendingNote}`, true);
    }
    await refreshOrders();
    loadClosingStatus().catch(() => {});
    return true;
  } finally {
    button.disabled = false;
  }
}

/* ---------- Fechar caixa por loja e fechamento automático (I21) ---------- */

/** Super Admin com várias lojas escolhe a loja (ou todas) num menu; nos outros casos fecha direto. */
function renderCloseRegisterUnits() {
  const menu = admin$('#close-register-units');
  if (!menu) return;
  const option = (id, label) => `<button type="button" data-close-unit="${escapeAdminHtml(id)}"
      class="block w-full rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-bolaria-sageLight">${label}</button>`;
  menu.innerHTML = `<p class="px-2 pb-1 text-xs font-bold text-bolaria-forest/60">Fechar o caixa de qual loja?</p>${option('', '🏪 Todas as lojas')}${adminState.units
    .map((unit) => option(unit.id, `🧁 ${escapeAdminHtml(unit.nome)}`)).join('')}`;
}

function setCloseRegisterMenu(open) {
  admin$('#close-register-units')?.classList.toggle('hidden', !open);
  admin$('#close-register')?.setAttribute('aria-expanded', String(open));
}

async function startCloseRegister(button) {
  if (isCashier() || adminState.units.length <= 1) return closeRegister(button);
  renderCloseRegisterUnits();
  setCloseRegisterMenu(admin$('#close-register-units').classList.contains('hidden'));
  return false;
}

function setupCloseRegister() {
  const button = admin$('#close-register');
  if (!button) return;
  button.addEventListener('click', () => {
    startCloseRegister(button).catch((error) => showFeedback(error.message, true));
  });
  admin$('#close-register-units')?.addEventListener('click', (event) => {
    const option = event.target.closest('[data-close-unit]');
    if (!option) return;
    setCloseRegisterMenu(false);
    closeRegister(button, option.dataset.closeUnit).catch((error) => showFeedback(error.message, true));
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('#close-register, #close-register-units')) setCloseRegisterMenu(false);
  });
}

const CLOSING_STATUS_WINDOW_MS = 36 * 60 * 60 * 1000;

/** Linhas do aviso do fechamento automático: só o resultado das últimas 36 h. */
function closingStatusLines(units, now = Date.now()) {
  const recent = (at) => Number.isFinite(at) && now - at < CLOSING_STATUS_WINDOW_MS;
  const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const many = units.length > 1;
  return units.flatMap((unit) => {
    const store = many ? ` de ${unit.unitName}` : '';
    if (recent(unit.autoErrorAt) && !(unit.autoAt > unit.autoErrorAt)) {
      return [{ error: true, text: `⚠️ O fechamento automático${store} não aconteceu (${when(unit.autoErrorAt)}): ${unit.autoError} Nenhum pedido foi apagado.` }];
    }
    if (recent(unit.autoAt)) {
      return [{ error: false, text: `🌙 Fechamento automático${store} em ${when(unit.autoAt)}: ${unit.autoCount} pedido(s) na planilha ${unit.autoName}, no Drive em ${unit.autoPath}.` }];
    }
    return [];
  });
}

function renderClosingStatus(units) {
  const box = admin$('#closing-status');
  if (!box) return;
  const lines = closingStatusLines(units);
  box.hidden = !lines.length;
  box.innerHTML = lines.map((line) => `<p class="${line.error ? 'text-red-800' : ''}">${escapeAdminHtml(line.text)}</p>`).join('');
}

async function loadClosingStatus() {
  const result = await adminRequest('/api/admin/orders/closing-status');
  renderClosingStatus(Array.isArray(result.units) ? result.units : []);
}

/** Pedidos que entrariam num fechamento agora (fora as encomendas aprovadas para depois de hoje). */
function closableOrders(orders, today = brasiliaDateKey()) {
  return orders.filter((order) => order.status !== 'pending'
    && !(order.status === 'approved' && order.scheduledDate && order.scheduledDate > today));
}

/**
 * Antes de o Caixa sair ou trocar de perfil: com pedidos para fechar, pergunta se fecha agora ou
 * deixa para o fechamento automático das 3h. Devolve 'leave', 'close' ou null (voltou).
 */
async function cashierExitChoice() {
  if (!isCashier()) return 'leave';
  let open = 0;
  try {
    const result = await adminRequest('/api/admin/orders?view=history');
    open = closableOrders(Array.isArray(result.orders) ? result.orders : []).length;
  } catch {
    return 'leave';
  }
  if (!open) return 'leave';
  const dialog = admin$('#exit-dialog');
  if (typeof dialog?.showModal !== 'function') {
    return window.confirm(`Há ${open} pedido(s) no caixa. Sair e deixar para o fechamento automático das 3h?`) ? 'leave' : null;
  }
  admin$('#exit-dialog-count').textContent = open === 1 ? 'Há 1 pedido decidido no caixa desta loja.' : `Há ${open} pedidos decididos no caixa desta loja.`;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve({ close: 'close', auto: 'auto' }[dialog.returnValue] || null);
    }, { once: true });
    dialog.showModal();
  });
}

/** "Sair" e "Trocar perfil": o Caixa escolhe antes o que fazer com o caixa aberto; sem caixa aberto, confirma para evitar sair sem querer (I37). */
async function exitPanel({ switchProfile = false } = {}) {
  const choice = await cashierExitChoice();
  if (!choice) return;
  if (!switchProfile && choice === 'leave' && typeof admin$('#action-confirm')?.showModal === 'function') {
    const ok = await confirmAction(
      isCashier() ? 'Deseja sair do Caixa agora? O painel deixará de tocar avisos de pedidos novos.' : 'Deseja sair da administração agora?',
      { title: 'Sair do painel', okLabel: 'Sair', danger: true },
    );
    if (!ok) return;
  }
  if (choice === 'close' && !(await closeRegister(admin$('#close-register')))) return;
  if (switchProfile) {
    await startProfileSwitch();
    return;
  }
  await logoutAdmin();
}
