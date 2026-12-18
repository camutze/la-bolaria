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
  return [
    `Olá, ${order.customerName}! 🧁`,
    '',
    text,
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

function renderOrders() {
  const list = admin$('#orders-list');
  const scheduledView = adminState.orderView === 'scheduled';
  const historyView = adminState.orderView === 'history';
  updateOrderStatusFilter();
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
    const message = order.status === 'approved' ? buildOrderApprovalMessage(order) : '';
    const receiptLink = adminState.receiptLinks[order.id];
    const whatsappUrl = customerWhatsAppUrl(order, message);
    const itemRows = order.items.map((item) => `
      <li class="flex justify-between gap-3 text-sm">
        <span>${item.quantity} × ${escapeAdminHtml(item.name)}${item.promotion
          ? `<span class="promo-mini">🏷️ ${escapeAdminHtml(item.promotion)}: de ${formatAdminCurrency(item.listPriceCents)} por ${formatAdminCurrency(item.unitPriceCents)}</span>`
          : ''}</span>
        <span class="shrink-0">${formatAdminCurrency(item.lineTotalCents)}</span>
      </li>
    `).join('');
    const deliveryFeeField = hasFixedDeliveryFee(order)
      ? `<p class="rounded-lg bg-bolaria-sageLight px-3 py-2 text-xs font-semibold">🚚 Frete fixo da loja: ${order.deliveryFeeCents === 0 ? 'grátis' : formatAdminCurrency(order.deliveryFeeCents)}</p>`
      : order.status === 'pending' && order.fulfillment === 'delivery'
      ? `<label class="block text-xs font-semibold">Frete combinado (R$)
           <input data-delivery-fee type="number" min="0" step="0.01" inputmode="decimal" required placeholder="Ex.: 8.00" class="mt-1 w-full rounded-lg border border-bolaria-sage/40 bg-white px-3 py-2 text-sm font-normal" />
         </label>
         <button type="button" data-order-action="approve" data-free-delivery="true" data-order-id="${escapeAdminHtml(order.id)}" class="w-full rounded-full border-2 border-bolaria-olive bg-bolaria-sageLight px-4 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-olive hover:text-white">🚚 Aprovar com frete grátis</button>`
      : '';
    const decisionButtons = order.status === 'pending'
      ? `<div class="flex flex-wrap gap-2">
           <button type="button" data-order-action="approve" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">Aprovar</button>
           <button type="button" data-order-action="reject" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50">Rejeitar</button>
         </div>`
      : order.status === 'approved'
        ? `<button type="button" data-order-action="cancel" data-order-id="${escapeAdminHtml(order.id)}" class="rounded-full border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50">Cancelar pedido</button>`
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
    // Etapas: os botões ficam em "Em andamento"; as outras listas mostram só o selo.
    const nextSteps = order.status === 'approved' && adminState.orderView === 'active' ? remainingProgressSteps(order) : [];
    const progressMessage = order.status === 'approved' ? buildProgressMessage(order) : '';
    const progressWhatsapp = progressMessage ? customerWhatsAppUrl(order, progressMessage) : '';
    const progressPanel = nextSteps.length || progressWhatsapp
      ? `<div data-progress-panel class="mt-4 rounded-xl border border-bolaria-sage/30 bg-bolaria-cream p-3">
           ${nextSteps.length ? `<div class="flex flex-wrap items-center gap-2">
             ${nextSteps.map((step, index) => `<button type="button" data-order-progress="${escapeAdminHtml(step)}" data-order-id="${escapeAdminHtml(order.id)}" class="${index === 0
               ? 'rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark'
               : 'rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white'}">${escapeAdminHtml(progressButtonLabel(step, order.fulfillment))}</button>`).join('')}
           </div>` : ''}
           ${awaitingCustomer(order) ? `<p data-progress-timer="${escapeAdminHtml(order.id)}" class="mt-2 text-xs font-semibold text-bolaria-forest/75">${escapeAdminHtml(progressTimerText(order))}</p>` : ''}
           ${progressWhatsapp ? `<a href="${escapeAdminHtml(progressWhatsapp)}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex rounded-full border border-bolaria-olive px-4 py-2 text-sm font-semibold text-bolaria-oliveDark hover:bg-bolaria-sageLight">📲 Avisar cliente: ${escapeAdminHtml(orderProgressLabel(order).toLowerCase())}</a>` : ''}
         </div>`
      : '';
    const calendarUrl = order.status === 'approved' ? googleCalendarUrl(order) : '';
    // Com a Agenda conectada, o evento é criado sozinho; o link manual fica para quando não há evento.
    const calendarLink = calendarUrl && order.calendarEventId && !order.calendarSyncError
      ? '<span class="inline-flex rounded-full bg-bolaria-sageLight px-4 py-2 text-sm font-semibold">📅 Na Google Agenda</span>'
      : calendarUrl
      ? `${order.calendarSyncError ? `<button type="button" data-calendar-retry="${escapeAdminHtml(order.id)}" title="${escapeAdminHtml(order.calendarSyncError)}" class="inline-flex rounded-full bg-red-50 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-100">⚠️ Agenda falhou · tentar de novo</button>` : ''}<a href="${escapeAdminHtml(calendarUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-bolaria-sageLight">📅 Adicionar ao Google Agenda</a>`
      : '';
    const delivery = order.fulfillment === 'delivery'
      ? `<p><span class="font-semibold">Entrega:</span> ${escapeAdminHtml(order.deliveryAddress)}</p>`
      : '<p><span class="font-semibold">Modalidade:</span> Retirada</p>';
    const fee = order.fulfillment === 'delivery' && order.deliveryFeeCents != null
      ? `<p><span class="font-semibold">Frete:</span> ${order.deliveryFeeCents === 0 ? 'grátis' : formatAdminCurrency(order.deliveryFeeCents)}</p>`
      : '';
    const discount = order.discountCents
      ? `<p><span class="font-semibold">Cupom:</span> <span class="rounded-md bg-bolaria-creamWarm px-1.5 py-0.5 font-mono text-xs font-bold">${escapeAdminHtml(order.couponCode)}</span> −${formatAdminCurrency(order.discountCents)}</p>`
      : '';
    const total = (order.fulfillment === 'delivery' && order.deliveryFeeCents != null) || order.discountCents
      ? `<p><span class="font-semibold">Total:</span> ${formatAdminCurrency(orderTotalCents(order))}${order.fulfillment === 'delivery' && order.deliveryFeeCents == null ? ' + frete' : ''}</p>`
      : '';
    return `${dayHeading}
      <article data-order-row="${escapeAdminHtml(order.id)}" class="rounded-2xl border border-bolaria-sage/25 p-4 md:p-5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="font-semibold"><time datetime="${escapeAdminHtml(new Date(order.createdAt).toISOString())}" class="mr-1 rounded-lg bg-bolaria-sageLight px-2 py-0.5 text-sm">${escapeAdminHtml(time)}</time> ${escapeAdminHtml(order.customerName)} <span class="font-normal text-bolaria-forest/60">· ${escapeAdminHtml(order.unitName)}</span></h3>
            <p class="mt-1 text-xs text-bolaria-forest/65">Pedido <span class="font-semibold tabular-nums">${escapeAdminHtml(orderNumberLabel(order))}</span> · ${new Date(order.createdAt).toLocaleString('pt-BR')}</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${order.scheduledLabel ? `<span class="rounded-full bg-bolaria-creamWarm px-3 py-1 text-xs font-semibold text-bolaria-oliveDark">📅 ${escapeAdminHtml(order.scheduledLabel)}</span>` : ''}
            ${order.source === 'painel' ? '<span class="rounded-full bg-white px-3 py-1 text-xs font-semibold text-bolaria-oliveDark ring-1 ring-bolaria-sage/40">✍️ Lançado no painel</span>' : ''}
            <span class="rounded-full ${awaitingCustomer(order) ? 'bg-bolaria-gold text-bolaria-oliveDark' : 'bg-bolaria-sageLight'} px-3 py-1 text-xs font-semibold">${escapeAdminHtml(orderProgressLabel(order))}</span>
          </div>
        </div>
        <div class="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,.7fr)]">
          <div class="space-y-2">
            <ul class="space-y-1">${itemRows}</ul>
            <p><span class="font-semibold">Subtotal:</span> ${formatAdminCurrency(order.subtotalCents)}</p>
            ${discount}${fee}${total}${delivery}
            <p><span class="font-semibold">WhatsApp:</span> ${order.customerPhone ? escapeAdminHtml(order.customerPhone) : 'não informado'}</p>
            ${order.notes ? `<p><span class="font-semibold">Observações:</span> ${escapeAdminHtml(order.notes)}</p>` : ''}
            <p class="text-xs text-bolaria-forest/60">Status atualizado em ${new Date(order.statusUpdatedAt).toLocaleString('pt-BR')}</p>
          </div>
          ${order.status === 'pending'
            ? `<div class="space-y-3">${deliveryFeeField}${decisionButtons}</div>`
            : decisionButtons || calendarLink ? `<div class="flex flex-wrap content-start items-start gap-2">${calendarLink}${decisionButtons}</div>` : ''}
        </div>
        ${progressPanel}
        ${approvalMessage ? `<div class="mt-4">${approvalMessage}</div>` : ''}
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

async function refreshOrders(view = adminState.orderView) {
  const result = await adminRequest(`/api/admin/orders?view=${encodeURIComponent(view)}`);
  if (!Array.isArray(result.orders)) throw new Error('O servidor retornou uma lista de pedidos inválida.');
  adminState.orderView = view;
  adminState.orders = result.orders;
  if (Number.isSafeInteger(result.autoCompleteMs) && result.autoCompleteMs > 0) adminState.autoCompleteMs = result.autoCompleteMs;
  ensureProgressTimer();
  for (const button of admin$('#order-filters').querySelectorAll('[data-order-view]')) {
    const selected = button.dataset.orderView === view;
    button.setAttribute('aria-pressed', String(selected));
    button.className = selected
      ? 'rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white'
      : 'rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-bolaria-sageLight';
  }
  renderOrders();
}

async function performOrderAction(button) {
  const orderId = button.dataset.orderId;
  const action = button.dataset.orderAction;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order) throw new Error('Atualize a lista antes de alterar este pedido.');

  let body = {};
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
    if (!window.confirm(`Aprovar este pedido?${feeConfirmation}`)) return;
  } else if (action === 'reject') {
    if (!window.confirm('Rejeitar este pedido? Essa decisão não poderá ser desfeita.')) return;
  } else if (action === 'cancel') {
    if (!window.confirm('Cancelar este pedido aprovado? Essa decisão não poderá ser desfeita.')) return;
  } else {
    throw new Error('Ação de pedido desconhecida.');
  }

  button.disabled = true;
  try {
    await adminRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (action === 'approve') {
      try {
        const receiptError = await showApprovedOrder(orderId);
        showFeedback(receiptError
          ? `Pedido aprovado, mas o PDF não foi gerado (${receiptError.message}). Use “Gerar PDF” no pedido.`
          : 'Pedido aprovado e PDF gerado. A mensagem de aprovação está no pedido, para revisão e envio manual.', Boolean(receiptError));
      } catch (error) {
        showFeedback(`Pedido aprovado, mas não foi possível atualizar o histórico: ${error.message}`, true);
      }
    } else {
      showFeedback(action === 'reject' ? 'Pedido rejeitado.' : 'Pedido cancelado.');
      try {
        await refreshOrders();
      } catch (error) {
        showFeedback(`A ação foi salva, mas não foi possível atualizar a lista: ${error.message}`, true);
      }
    }
  } finally {
    button.disabled = false;
  }
}

/** Leva o pedido aprovado para a etapa do botão. Entregue/retirado sai de "Em andamento". */
async function performOrderProgress(button) {
  const orderId = button.dataset.orderId;
  const progress = button.dataset.orderProgress;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order || order.status !== 'approved') throw new Error('Atualize a lista antes de alterar este pedido.');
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

/**
 * Depois de aprovar: gera o PDF, abre a mensagem do pedido no histórico e rola até ele.
 * Falha no PDF não desfaz a aprovação; o botão "Gerar PDF" continua disponível.
 */
async function showApprovedOrder(orderId) {
  let receiptError = null;
  try {
    await requestReceiptLink(orderId);
  } catch (error) {
    receiptError = error;
  }
  adminState.openOrderMessages.add(orderId);
  // Aprovado para hoje (ou sem data): vai para "Em andamento", onde ficam as etapas.
  // Encomenda para outro dia: fica em "Agendados".
  await refreshOrders('active');
  if (!adminState.orders.some((item) => item.id === orderId)) await refreshOrders('scheduled');
  if (!adminState.orders.some((item) => item.id === orderId)) await refreshOrders('history');
  highlightOrder(orderId);
  return receiptError;
}

async function generateOrderReceiptLink(button) {
  const orderId = button.dataset.orderId;
  const order = adminState.orders.find((item) => item.id === orderId);
  if (!order || order.status !== 'approved') throw new Error('O PDF só pode ser gerado para um pedido aprovado.');

  button.disabled = true;
  try {
    await requestReceiptLink(orderId);
    // A mensagem continua aberta e o foco volta ao mesmo botão, sem rolar a página.
    adminState.openOrderMessages.add(orderId);
    renderOrders();
    document.querySelector?.(`[data-order-receipt][data-order-id="${orderId}"]`)?.focus({ preventScroll: true });
    showFeedback(`Link do PDF gerado. Ele vale até ${new Date(adminState.receiptLinks[orderId].expiresAt).toLocaleString('pt-BR')} e foi incluído na mensagem de aprovação.`);
  } finally {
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

/** Data agendada do pedido (ex.: "20/12/2026 9h–12h"); vazio quando é "o quanto antes". */
function scheduledLabel(order) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(order.scheduledDate || '');
  if (!match) return '';
  const slot = /^(\d{2})-(\d{2})$/.exec(order.scheduledSlot || '');
  return `${match[3]}/${match[2]}/${match[1]}${slot ? ` ${Number(slot[1])}h–${Number(slot[2])}h` : ''}`;
}

/** "Bolo · Médio" com variantName "Médio" → { product: "Bolo", size: "Médio" }. */
function splitItemName(item) {
  const size = item.variantName || '';
  const suffix = size ? ` · ${size}` : '';
  const product = suffix && item.name.endsWith(suffix) ? item.name.slice(0, -suffix.length) : item.name;
  return { product, size };
}

function promotionSavingsCents(order) {
  return order.items.reduce((sum, item) => sum + (item.listPriceCents ? (item.listPriceCents - item.unitPriceCents) * item.quantity : 0), 0);
}

function formatPhoneForSheet(phone) {
  const digits = String(phone || '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return phone || '';
}

/**
 * Etapa na planilha do fechamento. "Saiu para entrega" e "Pronto para retirar" fecham como
 * concluídos (decisão do usuário em 15/12/2026), mesmo antes da baixa automática.
 */
function closingProgressLabel(order) {
  if (order.status !== 'approved') return '';
  if (order.progress === 'out_for_delivery') return 'Concluído (saiu para entrega)';
  if (order.progress === 'ready_for_pickup') return 'Concluído (pronto para retirar)';
  return orderProgressLabel(order);
}

/**
 * Planilha do fechamento (.xlsx), com 4 abas:
 * - Resumo: caixa, contagens e valores dos aprovados;
 * - Pedidos: um pedido por linha (valores em R$ como números, data de verdade, WhatsApp como texto);
 * - Itens: um produto por linha, para filtrar e somar;
 * - Produtos: quanto saiu de cada produto e tamanho nos aprovados.
 */
function closingWorkbookSheets(orders, { cashier = '', closedAt = Date.now() } = {}) {
  const closed = brasiliaParts(closedAt);
  const approved = orders.filter((order) => order.status === 'approved');
  const countStatus = (status) => orders.filter((order) => order.status === status).length;
  const sum = (list, pick) => list.reduce((total, order) => total + (pick(order) || 0), 0);
  const stores = [...new Set(orders.map((order) => order.unitName).filter(Boolean))].join(', ');
  const fee = (order) => (order.fulfillment === 'delivery' ? order.deliveryFeeCents ?? null : null);
  const approvedTotal = sum(approved, orderTotalCents);
  const dateOf = (timestamp) => {
    const parts = brasiliaParts(timestamp);
    return { date: { year: parts.year, month: parts.month, day: parts.day }, time: `${parts.hour}:${parts.minute}` };
  };
  const label = (text) => ({ value: text, type: 'bold' });
  const int = (value) => ({ value, type: 'int' });
  const money = (value) => ({ value, type: 'money' });

  const summary = {
    name: 'Resumo',
    table: false,
    columns: [{ width: 44 }, { width: 24 }],
    rows: [
      [{ value: ['La Bolaria', stores, 'Fechamento de caixa'].filter(Boolean).join(' — '), type: 'title' }],
      [],
      ['Caixa', cashier],
      ['Fechado em', `${closed.day}/${closed.month}/${closed.year} ${closed.hour}:${closed.minute}`],
      [],
      [label('Pedidos')],
      ['Total de pedidos', int(orders.length)],
      ['Aprovados (entram no caixa)', int(approved.length)],
      ['Rejeitados', int(countStatus('rejected'))],
      ['Cancelados', int(countStatus('cancelled'))],
      ['Agendados (encomendas)', int(orders.filter((order) => order.scheduledDate).length)],
      ['Entregas aprovadas', int(approved.filter((order) => order.fulfillment === 'delivery').length)],
      ['Retiradas aprovadas', int(approved.filter((order) => order.fulfillment !== 'delivery').length)],
      [],
      [label('Valores dos aprovados')],
      ['Produtos (subtotal, já com as promoções)', money(sum(approved, (order) => order.subtotalCents))],
      ['Economia dos clientes com promoções', money(sum(approved, promotionSavingsCents))],
      ['Descontos de cupom', money(sum(approved, (order) => order.discountCents))],
      ['Frete', money(sum(approved, fee))],
      [label('Total aprovado'), { value: approvedTotal, type: 'moneyBold' }],
      ['Ticket médio', money(approved.length ? Math.round(approvedTotal / approved.length) : 0)],
      [],
      [{ value: 'Abas: "Pedidos" (um por linha), "Itens" (um produto por linha) e "Produtos" (o que saiu nos aprovados). Use os filtros do cabeçalho para separar por situação. Os pedidos desta planilha foram apagados do banco: guarde este arquivo.', type: 'note' }],
    ],
  };

  const orderRows = orders.map((order) => {
    const when = dateOf(order.createdAt);
    return [
      orderNumberLabel(order),
      { value: when.date, type: 'date' },
      when.time,
      scheduledLabel(order),
      order.unitName,
      order.customerName,
      formatPhoneForSheet(order.customerPhone),
      orderStatusLabel(order.status),
      closingProgressLabel(order),
      order.status === 'approved' ? 'Sim' : 'Não',
      order.fulfillment === 'delivery' ? 'Entrega' : 'Retirada',
      order.fulfillment === 'delivery' ? order.deliveryAddress : '',
      order.items.map((item) => `${item.quantity}x ${item.name}`).join('\n'),
      order.subtotalCents,
      order.couponCode || '',
      order.discountCents || 0,
      fee(order),
      orderTotalCents(order),
      order.notes || '',
      order.source === 'painel' ? 'Lançado no painel' : 'Site',
    ];
  });
  const ordersSheet = {
    name: 'Pedidos',
    columns: [
      { header: 'Pedido', width: 13, type: 'code' }, { header: 'Data', width: 11, type: 'date' }, { header: 'Hora', width: 7 },
      { header: 'Agendado para', width: 18 }, { header: 'Loja', width: 12 }, { header: 'Cliente', width: 24 },
      { header: 'WhatsApp', width: 16, type: 'code' }, { header: 'Situação', width: 11 }, { header: 'Etapa', width: 26 },
      { header: 'Entra no caixa', width: 13 },
      { header: 'Modalidade', width: 11 }, { header: 'Endereço', width: 30, type: 'wrap' }, { header: 'Itens', width: 42, type: 'wrap' },
      { header: 'Subtotal', width: 12, type: 'money' }, { header: 'Cupom', width: 12 }, { header: 'Desconto do cupom', width: 12, type: 'money' },
      { header: 'Frete', width: 10, type: 'money' }, { header: 'Total', width: 12, type: 'money' }, { header: 'Observações', width: 30, type: 'wrap' },
      { header: 'Origem', width: 16 },
    ],
    rows: orderRows,
  };

  const itemsSheet = {
    name: 'Itens',
    columns: [
      { header: 'Pedido', width: 13, type: 'code' }, { header: 'Data', width: 11, type: 'date' }, { header: 'Situação', width: 11 },
      { header: 'Cliente', width: 22 }, { header: 'Produto', width: 36 }, { header: 'Tamanho', width: 10 },
      { header: 'Quantidade', width: 11, type: 'int' }, { header: 'Preço unitário', width: 13, type: 'money' },
      { header: 'Preço de tabela', width: 13, type: 'money' }, { header: 'Promoção', width: 20 }, { header: 'Total do item', width: 13, type: 'money' },
    ],
    rows: orders.flatMap((order) => order.items.map((item) => {
      const { product, size } = splitItemName(item);
      return [
        orderNumberLabel(order), { value: dateOf(order.createdAt).date, type: 'date' }, orderStatusLabel(order.status),
        order.customerName, product, size, item.quantity, item.unitPriceCents,
        item.listPriceCents ?? null, item.promotion || '', item.lineTotalCents,
      ];
    })),
  };

  const byProduct = new Map();
  for (const order of approved) {
    for (const item of order.items) {
      const { product, size } = splitItemName(item);
      const key = `${product}|${size}`;
      const entry = byProduct.get(key) || { product, size, quantity: 0, total: 0, orders: new Set() };
      entry.quantity += item.quantity;
      entry.total += item.lineTotalCents;
      entry.orders.add(order.id);
      byProduct.set(key, entry);
    }
  }
  const productsSheet = {
    name: 'Produtos',
    columns: [
      { header: 'Produto', width: 36 }, { header: 'Tamanho', width: 10 }, { header: 'Quantidade', width: 11, type: 'int' },
      { header: 'Total vendido', width: 14, type: 'money' }, { header: 'Pedidos', width: 9, type: 'int' },
    ],
    rows: [...byProduct.values()]
      .sort((left, right) => right.quantity - left.quantity || right.total - left.total || left.product.localeCompare(right.product))
      .map((entry) => [entry.product, entry.size, entry.quantity, entry.total, entry.orders.size]),
  };
  return [summary, ordersSheet, itemsSheet, productsSheet];
}

/**
 * Envia a planilha do fechamento para "Fechamento caixa / ano / mês" no Google Drive.
 * Devolve `{ saved, path }`, `{ saved: false }` (Google não conectado) ou `{ error }`: nunca interrompe o fechamento.
 */
async function sendClosingToDrive(bytes, closedAt) {
  try {
    return await adminRequest(`/api/admin/orders/close/drive?closedAt=${closedAt}`, {
      method: 'POST',
      body: new Blob([bytes], { type: XLSX_MIME }),
    });
  } catch (error) {
    const message = String(error.message || 'falha de rede').trim();
    return { error: /[.!?]$/.test(message) ? message : `${message}.` };
  }
}

/** Baixa a planilha (.xlsx) dos pedidos decididos, salva uma cópia no Drive e depois os apaga do banco. */
async function closeRegister(button) {
  const lastCashier = globalThis.localStorage?.getItem('labolaria-cashier-name') || '';
  const typed = window.prompt('Nome de quem está fechando o caixa:', lastCashier);
  if (typed === null) return;
  const cashier = typed.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!cashier) {
    showFeedback('Informe o nome de quem está fechando o caixa.', true);
    return;
  }
  globalThis.localStorage?.setItem('labolaria-cashier-name', cashier);
  const cashierStore = isCashier() ? adminState.units.find((unit) => unit.id === adminState.session.unitId)?.nome : '';
  if (!window.confirm(`Fechar o caixa${cashierStore ? ` da loja ${cashierStore}` : ''} em nome de ${cashier}?\n\nVai baixar uma planilha do Excel com os pedidos do histórico (aprovados, rejeitados e cancelados) e depois APAGAR esses pedidos do banco de dados. Guarde a planilha: ela passa a ser o único registro deles. Pedidos pendentes continuam na lista.`)) return;
  button.disabled = true;
  try {
    const result = await adminRequest('/api/admin/orders/close', { method: 'POST', body: JSON.stringify({}) });
    if (!Array.isArray(result.orders)) throw new Error('O servidor retornou um fechamento inválido.');
    const pendingNote = result.pendingCount ? ` ${result.pendingCount} pedido(s) pendente(s) continuam na lista.` : '';
    if (!result.orders.length) {
      showFeedback(`Não havia pedidos no histórico para fechar.${pendingNote}`);
      return;
    }
    const when = brasiliaParts(result.closedAt);
    const cashierSlug = cashier.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const workbook = buildXlsx(closingWorkbookSheets(result.orders, { cashier, closedAt: result.closedAt }));
    downloadBinaryFile(
      `fechamento-${when.year}-${when.month}-${when.day}-${when.hour}${when.minute}${cashierSlug ? `-${cashierSlug}` : ''}.xlsx`,
      workbook,
    );
    const drive = await sendClosingToDrive(workbook, result.closedAt);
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
  } finally {
    button.disabled = false;
  }
}
