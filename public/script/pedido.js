/**
 * La Bolaria · Acompanhamento do pedido (/p/<código>).
 *
 * Consulta /api/orders/by-code/<código> e desenha a linha do tempo. A API nunca devolve endereço,
 * telefone nem nome completo. Atualiza a cada 60 s (20 s enquanto espera a aprovação) com a aba visível e ao voltar para a aba;
 * para de consultar quando o pedido termina (entregue, retirado, rejeitado ou cancelado).
 */
(() => {
  const REFRESH_MS = 60 * 1000;
  // Logo depois de enviar, o cliente fica olhando a tela à espera da loja: consulta mais vezes.
  const PENDING_REFRESH_MS = 20 * 1000;
  const ORDERS_STORAGE_KEY = 'labolaria-pedidos';
  const $ = (id) => document.getElementById(id);
  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  const dayTimeFormat = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const brasiliaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });

  const formatMoney = (cents) => money.format((cents || 0) / 100);
  /** "14:32" se for hoje; "15/12, 14:32" se for outro dia. */
  function when(timestamp) {
    if (!Number.isFinite(timestamp)) return '';
    const date = new Date(timestamp);
    return brasiliaDay.format(date) === brasiliaDay.format(new Date()) ? timeFormat.format(date) : dayTimeFormat.format(date);
  }

  function codeFromPath(pathname = window.location.pathname) {
    const match = /^\/p\/([0-9A-Za-z]{10})\/?$/.exec(pathname);
    return match ? match[1] : '';
  }

  /** O pedido guardado no aparelho (cardapio.js: rememberOrder), para "Falar com a loja" depois do fechamento. */
  function savedOrder(code) {
    try {
      const list = JSON.parse(localStorage.getItem(ORDERS_STORAGE_KEY) || '[]');
      return Array.isArray(list) ? list.find((item) => item && item.code === code) || null : null;
    } catch {
      return null;
    }
  }

  function whatsappUrl(phone, number) {
    if (!/^\d{10,15}$/.test(String(phone || ''))) return '';
    const text = `Olá! Quero falar sobre o meu pedido${number ? ` nº ${number}` : ''} na La Bolaria.`;
    return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`;
  }

  /** Etapas da linha do tempo para a modalidade. */
  function timelineSteps(order) {
    const delivery = order.fulfillment === 'delivery';
    return [
      { key: 'received', icon: '🧾', label: 'Pedido recebido' },
      { key: 'approved', icon: '✅', label: 'Aprovado pela loja' },
      { key: 'preparing', icon: '👩‍🍳', label: 'Em preparo' },
      delivery
        ? { key: 'out_for_delivery', icon: '🛵', label: 'Saiu para entrega' }
        : { key: 'ready_for_pickup', icon: '🛍️', label: 'Pronto para retirar' },
      { key: 'delivered', icon: delivery ? '🏡' : '🎉', label: delivery ? 'Entregue' : 'Retirado' },
    ];
  }

  /** Índice da etapa atual (0 = recebido … 4 = entregue/retirado). */
  function currentStepIndex(order) {
    if (order.status === 'pending') return 0;
    if (order.status !== 'approved') return 1;
    return {
      preparing: 2, out_for_delivery: 3, ready_for_pickup: 3, delivered: 4,
    }[order.progress] ?? 1;
  }

  function headline(order) {
    const delivery = order.fulfillment === 'delivery';
    if (order.status === 'pending') return 'Recebemos o seu pedido! Agora é só esperar a loja aprovar.';
    if (order.status === 'rejected') return 'A loja não pôde aceitar este pedido.';
    if (order.status === 'cancelled') return order.cancelledBy === 'customer' ? 'Você cancelou este pedido.' : 'Este pedido foi cancelado.';
    return {
      preparing: 'Seu pedido está sendo preparado com carinho. 🧁',
      out_for_delivery: 'Seu pedido saiu para entrega! Logo chega aí.',
      ready_for_pickup: 'Seu pedido está pronto! Pode vir buscar na loja.',
      delivered: delivery ? 'Pedido entregue. Bom apetite! 💚' : 'Pedido retirado. Bom apetite! 💚',
    }[order.progress] || (order.scheduledLabel
      ? 'Seu pedido foi aprovado e está agendado.'
      : 'Seu pedido foi aprovado! Logo ele entra em preparo.');
  }

  /** Intervalo até a próxima consulta: menor enquanto o pedido espera a loja. */
  function refreshDelay(order) {
    return order?.status === 'pending' ? PENDING_REFRESH_MS : REFRESH_MS;
  }

  /** Texto do quadro vermelho de pedido recusado ou cancelado (o motivo é só texto, via textContent). */
  function finalMessage(order) {
    if (order.status === 'cancelled') return 'Se tiver alguma dúvida, fale com a loja pelo WhatsApp.';
    const reason = typeof order.rejectionReason === 'string' ? order.rejectionReason.trim() : '';
    return reason
      ? `Motivo: ${reason}. Se quiser, fale com a loja ou faça um novo pedido.`
      : 'Fale com a loja para entender o motivo ou para fazer um novo pedido.';
  }

  function isFinished(order) {
    return order.status === 'rejected' || order.status === 'cancelled'
      || (order.status === 'approved' && order.progress === 'delivered');
  }

  /** Link de avaliação no Google: só depois de entregue/retirado e se a loja cadastrou (https). */
  function reviewUrl(order) {
    const url = String(order.unit?.reviewUrl || '');
    if (order.status !== 'approved' || order.progress !== 'delivered' || !/^https:\/\//i.test(url)) return '';
    return url;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderTimeline(order) {
    const list = $('order-timeline');
    const stopped = order.status === 'rejected' || order.status === 'cancelled';
    const current = currentStepIndex(order);
    const steps = stopped ? timelineSteps(order).slice(0, 1) : timelineSteps(order);
    const times = {
      received: order.createdAt,
      approved: order.status === 'approved' ? order.statusUpdatedAt : null,
    };
    list.replaceChildren(...steps.map((step, index) => {
      const done = index < current || (index === current && step.key === 'delivered');
      const item = element('li', `step ${done ? 'step--done' : index === current ? 'step--current' : ''}`);
      if (index === current && !done) item.setAttribute('aria-current', 'step');
      item.append(element('span', 'dot', step.icon));
      const text = element('span', 'step-text');
      text.append(element('b', '', step.label));
      const time = step.key === 'received' ? times.received
        : step.key === 'approved' ? times.approved
          : index === current ? order.progressUpdatedAt : null;
      if (time) text.append(element('span', '', when(time)));
      item.append(text);
      return item;
    }));
  }

  function renderTotals(order) {
    $('order-items').replaceChildren(...order.items.map((item) => {
      const row = element('li');
      row.append(element('span', '', `${item.quantity}× ${item.name}`), element('span', '', formatMoney(item.lineTotalCents)));
      return row;
    }));
    const rows = [['Subtotal', formatMoney(order.subtotalCents)]];
    if (order.discountCents) rows.push([`Cupom ${order.couponCode || ''}`.trim(), `−${formatMoney(order.discountCents)}`]);
    let total = order.subtotalCents - (order.discountCents || 0);
    let totalKnown = true;
    if (order.fulfillment === 'delivery') {
      if (order.deliveryFeeCents == null) {
        rows.push(['Frete', 'a combinar']);
        totalKnown = false;
      } else {
        rows.push(['Frete', order.deliveryFeeCents === 0 ? 'grátis' : formatMoney(order.deliveryFeeCents)]);
        total += order.deliveryFeeCents;
      }
    }
    rows.push([totalKnown ? 'Total' : 'Total (sem o frete)', formatMoney(total)]);
    $('order-totals').replaceChildren(...rows.map(([label, value], index) => {
      const row = element('div', index === rows.length - 1 ? 'total' : '');
      row.append(element('dt', '', label), element('dd', '', value));
      return row;
    }));
  }

  function render(order) {
    $('state-loading').hidden = true;
    $('state-missing').hidden = true;
    $('state-order').hidden = false;
    $('order-number').textContent = `Pedido nº ${order.number}`;
    $('order-title').textContent = order.customerFirstName ? `Olá, ${order.customerFirstName}!` : 'Seu pedido';
    $('order-headline').textContent = headline(order);
    $('order-schedule').hidden = !order.scheduledLabel;
    $('order-schedule').textContent = order.scheduledLabel ? `📅 ${order.scheduledLabel}` : '';
    renderTimeline(order);

    $('order-waiting').hidden = order.status !== 'pending';
    renderCustomerActions(order);
    const final = $('order-final');
    final.hidden = order.status !== 'rejected' && order.status !== 'cancelled';
    final.textContent = finalMessage(order);

    const auto = $('order-auto');
    auto.hidden = !(order.progress === 'delivered' && order.progressAuto);
    auto.textContent = 'Concluído automaticamente pelo sistema. Se ainda não recebeu, fale com a loja.';

    renderTotals(order);
    const review = reviewUrl(order);
    $('order-review').hidden = !review;
    $('order-review-link').href = review || '#';
    const contact = whatsappUrl(order.unit?.whatsapp, order.number);
    $('order-contact').hidden = !contact;
    $('order-contact').href = contact || '#';
    $('order-contact').textContent = `Falar com a La Bolaria ${order.unit?.name || ''}`.trim();
    const store = $('order-store');
    store.hidden = !order.unit?.slug;
    store.href = order.unit?.slug ? `/${encodeURIComponent(order.unit.slug)}` : '/';
    $('order-updated').textContent = isFinished(order)
      ? `Atualizado às ${timeFormat.format(new Date())}.`
      : `Atualizado às ${timeFormat.format(new Date())} · a página se atualiza sozinha.`;
    document.title = `Pedido nº ${order.number} · La Bolaria`;
  }

  function showActionFeedback(message, isError = false) {
    const el = $('order-action-feedback');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
    el.className = isError ? 'action-feedback action-feedback--error' : 'action-feedback';
  }

  function renderCustomerActions(order) {
    const box = $('order-customer-actions');
    const confirmBtn = $('order-confirm-received');
    const hurryBtn = $('order-hurry');
    const cancelBtn = $('order-cancel');
    if (!box || !confirmBtn || !hurryBtn || !cancelBtn) return;

    const showConfirm = Boolean(order.canConfirmReceived);
    const showHurry = Boolean(order.canHurryEligible);
    const showCancel = Boolean(order.canCancel);

    confirmBtn.hidden = !showConfirm;
    confirmBtn.textContent = order.fulfillment === 'pickup' ? '✅ Já retirei meu pedido' : '✅ Já recebi meu pedido';

    hurryBtn.hidden = !showHurry;
    if (showHurry) {
      const waitMin = order.hurryCooldownMs > 0 ? Math.max(1, Math.ceil(order.hurryCooldownMs / 60000)) : 0;
      hurryBtn.disabled = !order.canHurry;
      hurryBtn.textContent = waitMin
        ? `⚡ Aviso enviado · aguarde ${waitMin} min`
        : '⚡ Pedir para acelerar';
    }

    cancelBtn.hidden = !showCancel;
    box.hidden = !showConfirm && !showHurry && !showCancel;
  }

  async function confirmCustomerAction(title, message, okLabel, { danger = false } = {}) {
    const dialog = $('order-confirm-dialog');
    if (typeof dialog?.showModal !== 'function') return window.confirm(message);
    $('order-confirm-title').textContent = title;
    $('order-confirm-message').textContent = message;
    const okBtn = $('order-confirm-ok');
    const cancelBtn = $('order-confirm-cancel');
    okBtn.textContent = okLabel;
    okBtn.className = danger ? 'button button--danger' : 'button button--primary';
    return new Promise((resolve) => {
      const done = (accepted) => {
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancel);
        if (dialog.open) dialog.close();
        resolve(accepted);
      };
      const onOk = () => done(true);
      const onCancel = () => done(false);
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
    });
  }

  async function runCustomerAction(code, action, button, confirmOpts, successMessage) {
    if (confirmOpts) {
      const ok = await confirmCustomerAction(confirmOpts.title, confirmOpts.message, confirmOpts.okLabel, { danger: confirmOpts.danger });
      if (!ok) return;
    }
    button.disabled = true;
    showActionFeedback('');
    try {
      const response = await fetch(`/api/orders/by-code/${code}/${action}`, {
        method: 'POST',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showActionFeedback(data.error || 'Não foi possível concluir agora.', true);
        if (lastOrder) renderCustomerActions(lastOrder);
        return;
      }
      lastOrder = data;
      render(lastOrder);
      showActionFeedback(successMessage);
      if (isFinished(lastOrder)) clearTimeout(timer);
    } catch {
      showActionFeedback('Sem conexão agora. Tente novamente em instantes.', true);
      if (lastOrder) renderCustomerActions(lastOrder);
    }
  }

  function renderMissing(code, message, { retry = false } = {}) {
    $('state-loading').hidden = true;
    $('state-order').hidden = true;
    $('state-missing').hidden = false;
    if (message) $('missing-text').textContent = message;
    const retryBtn = $('missing-retry');
    if (retryBtn) retryBtn.hidden = !retry;
    const saved = code ? savedOrder(code) : null;
    const contact = saved ? whatsappUrl(saved.unitWhatsapp, saved.number) : '';
    $('missing-contact').hidden = !contact;
    $('missing-contact').href = contact || '#';
  }

  let lastOrder = null;
  let timer = null;

  async function refresh(code) {
    let response;
    try {
      response = await fetch(`/api/orders/by-code/${code}`, { cache: 'no-store', headers: { Accept: 'application/json' } });
    } catch {
      // Sem internet: mantém o que já estava na tela e tenta de novo depois.
      if (lastOrder) $('order-updated').textContent = 'Sem conexão agora. Tentando de novo em instantes…';
      else renderMissing(code, 'Não conseguimos carregar o pedido. Confira a sua internet e tente novamente.', { retry: true });
      return true;
    }
    if (response.status === 404) {
      renderMissing(code);
      return false;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (lastOrder) $('order-updated').textContent = body.error || 'Não foi possível atualizar agora.';
      else renderMissing(code, body.error || 'Não foi possível carregar o pedido agora. Tente de novo em alguns minutos.', { retry: response.status !== 429 });
      return response.status !== 429;
    }
    lastOrder = await response.json();
    render(lastOrder);
    return !isFinished(lastOrder);
  }

  function schedule(code) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (document.visibilityState === 'hidden') return; // volta a consultar quando a aba aparecer
      if (await refresh(code)) schedule(code);
    }, refreshDelay(lastOrder));
  }

  async function start() {
    $('year').textContent = new Date().getFullYear();
    const code = codeFromPath();
    if (!code) {
      renderMissing('', 'O link do pedido está incompleto. Confira o link que veio na mensagem do WhatsApp.');
      return;
    }
    $('missing-retry')?.addEventListener('click', async () => {
      $('state-missing').hidden = true;
      $('state-loading').hidden = false;
      if (await refresh(code)) schedule(code);
    });
    $('order-confirm-received')?.addEventListener('click', (event) => {
      runCustomerAction(
        code,
        'confirm-received',
        event.currentTarget,
        { title: 'Confirmar recebimento', message: 'Confirmar que você já recebeu este pedido?', okLabel: 'Sim, já recebi' },
        'Obrigado por confirmar! Bom apetite 💚',
      );
    });
    $('order-hurry')?.addEventListener('click', (event) => {
      runCustomerAction(
        code,
        'hurry',
        event.currentTarget,
        null,
        'Aviso enviado para a loja! Vamos priorizar o seu pedido.',
      );
    });
    $('order-cancel')?.addEventListener('click', (event) => {
      runCustomerAction(
        code,
        'cancel',
        event.currentTarget,
        { title: 'Cancelar encomenda', message: 'Tem certeza que deseja cancelar esta encomenda?', okLabel: 'Cancelar encomenda', danger: true },
        'Sua encomenda foi cancelada.',
      );
    });
    if (await refresh(code)) schedule(code);
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || (lastOrder && isFinished(lastOrder))) return;
      if (await refresh(code)) schedule(code);
    });
  }

  // Exposto para os testes (tests/admin-ui.test.mjs).
  window.LaBolariaPedido = {
    codeFromPath, currentStepIndex, finalMessage, headline, isFinished, refreshDelay, reviewUrl, timelineSteps, whatsappUrl,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
