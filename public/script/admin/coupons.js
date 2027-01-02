// Painel · cupons: cadastro com prévia em forma de tíquete, lista com usos, pausar, editar e excluir.
// Regras no Worker (cloudflare/coupons.mjs): pendente reserva o uso, aprovado conta, rejeitado libera.
const COUPON_STATUS = {
  active: { label: 'Ativo', icon: '✅' },
  paused: { label: 'Pausado', icon: '⏸️' },
  expired: { label: 'Expirado', icon: '⌛' },
  exhausted: { label: 'Esgotado', icon: '🎟️' },
};
const COUPON_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I/L, que se confundem

function couponDiscountLabel(coupon) {
  return coupon.discountType === 'percent'
    ? `${coupon.discountValue}% de desconto`
    : `${formatAdminCurrency(coupon.discountValue)} de desconto`;
}

function formatCouponDate(epochMs) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(epochMs)).replace(', ', ' às ');
}

/** "expira hoje", "expira em 3 dias", "expirou": dá o senso de urgência no cartão. */
function couponRelativeExpiry(expiresAt, now = Date.now()) {
  if (expiresAt == null) return '';
  const diff = expiresAt - now;
  if (diff <= 0) return 'expirou';
  const hours = diff / 3_600_000;
  if (hours < 24) return hours < 1 ? 'expira em menos de 1 hora' : `expira em ${Math.floor(hours)} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'expira amanhã' : `expira em ${days} dias`;
}

function couponUsage(coupon) {
  const used = coupon.usedCount || 0;
  const pending = coupon.pendingCount || 0;
  const max = coupon.maxUses ?? null;
  return { used, pending, max, remaining: max == null ? null : Math.max(0, max - used - pending) };
}

/** Regras do cupom em frases curtas (cartão da lista e prévia). */
function couponRules(coupon, units = adminState.units, now = Date.now()) {
  const rules = [couponDiscountLabel(coupon)];
  if (coupon.minSubtotalCents) rules.push(`pedidos a partir de ${formatAdminCurrency(coupon.minSubtotalCents)}`);
  rules.push(coupon.unitId ? `só na loja ${units.find((unit) => unit.id === coupon.unitId)?.nome || '(loja apagada)'}` : 'todas as lojas');
  if (coupon.expiresAt != null) {
    rules.push(`${coupon.expiresAt <= now ? 'expirou em' : 'válido até'} ${formatCouponDate(coupon.expiresAt)}`);
  }
  if (coupon.maxUses != null) rules.push(`${coupon.maxUses} ${coupon.maxUses === 1 ? 'uso' : 'usos'} no total`);
  if (coupon.expiresAt == null && coupon.maxUses == null) rules.push('sem prazo e sem limite de usos');
  return rules;
}

/** Link do cardápio que já aplica o cupom (cardapio.js: captureCouponLink). */
function couponMenuUrl(code, unitId, origin = window.location?.origin || '') {
  return `${origin}/pages/cardapio?unidade=${encodeURIComponent(unitId)}&cupom=${encodeURIComponent(code)}`;
}

/** Botão "🔗 Link": copia direto com uma loja só; com várias, abre a lista das lojas. */
function couponLinkActionHtml(coupon, units = adminState.units) {
  const stores = coupon.unitId ? units.filter((unit) => unit.id === coupon.unitId) : units;
  const code = escapeAdminHtml(coupon.code);
  if (!stores.length) return '';
  if (stores.length === 1) {
    return `<button type="button" data-coupon-link="${code}" data-unit="${escapeAdminHtml(stores[0].id)}" title="Copiar o link do cardápio com o cupom">🔗 Link</button>`;
  }
  return `
        <details class="coupon-link-menu">
          <summary>🔗 Link</summary>
          <div class="coupon-link-menu__list">
            <p>Link do cardápio de qual loja?</p>
            ${stores.map((unit) => `<button type="button" data-coupon-link="${code}" data-unit="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</button>`).join('')}
          </div>
        </details>`;
}

function couponTicketHtml(coupon, { preview = false, now = Date.now() } = {}) {
  const status = preview ? 'active' : coupon.status || 'active';
  const usage = couponUsage(coupon);
  const total = usage.max ?? Math.max(usage.used + usage.pending, 1);
  const pct = (value) => Math.min(100, Math.round((value / total) * 100));
  const relative = couponRelativeExpiry(coupon.expiresAt, now);
  const usageText = usage.max == null
    ? `${usage.used} ${usage.used === 1 ? 'uso aprovado' : 'usos aprovados'}${usage.pending ? ` · ${usage.pending} pendente${usage.pending === 1 ? '' : 's'}` : ''}`
    : `${usage.used} de ${usage.max} usados${usage.pending ? ` · ${usage.pending} reservado${usage.pending === 1 ? '' : 's'}` : ''} · restam ${usage.remaining}`;
  const id = escapeAdminHtml(coupon.id || '');
  const code = escapeAdminHtml(coupon.code || 'SEU-CODIGO');
  const actions = preview ? '' : `
      <div class="coupon-ticket__actions">
        <button type="button" data-coupon-copy="${code}">📋 Copiar</button>
        ${coupon.status === 'active' ? couponLinkActionHtml(coupon) : ''}
        <button type="button" data-coupon-edit="${id}">✏️ Editar</button>
        <button type="button" data-coupon-toggle="${id}">${coupon.active ? '⏸️ Pausar' : '▶️ Reativar'}</button>
        <button type="button" data-coupon-delete="${id}" class="coupon-ticket__danger">🗑️ Excluir</button>
      </div>`;
  return `
    <article class="coupon-ticket coupon-ticket--${status}" ${preview ? '' : `data-coupon="${id}"`}>
      <div class="coupon-ticket__stub">
        <span class="coupon-ticket__value">${coupon.discountType === 'fixed'
          ? escapeAdminHtml(formatAdminCurrency(coupon.discountValue || 0)).replace(/,00$/, '')
          : `${escapeAdminHtml(String(coupon.discountValue || 0))}%`}</span>
        <span class="coupon-ticket__off">OFF</span>
      </div>
      <div class="coupon-ticket__body">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="coupon-ticket__code">${code}</span>
          <span class="coupon-status coupon-status--${status}">${COUPON_STATUS[status].icon} ${COUPON_STATUS[status].label}</span>
        </div>
        ${coupon.description ? `<p class="coupon-ticket__description">${escapeAdminHtml(coupon.description)}</p>` : ''}
        <ul class="coupon-ticket__rules">${couponRules(coupon, adminState.units, now).map((rule) => `<li>${escapeAdminHtml(rule)}</li>`).join('')}</ul>
        ${preview ? '' : `
        <div class="coupon-usage" title="${escapeAdminHtml(usageText)}">
          <span class="coupon-usage__used" style="width:${pct(usage.used)}%"></span>
          <span class="coupon-usage__pending" style="width:${pct(usage.pending)}%"></span>
        </div>
        <p class="coupon-ticket__meta">${escapeAdminHtml(usageText)}${relative ? ` · <strong>${escapeAdminHtml(relative)}</strong>` : ''}</p>`}
        ${actions}
      </div>
    </article>`;
}

function generateCouponCode(random = Math.random) {
  let suffix = '';
  for (let i = 0; i < 4; i += 1) suffix += COUPON_CODE_CHARS[Math.floor(random() * COUPON_CODE_CHARS.length)];
  return `BOLARIA-${suffix}`;
}

/** Fim do dia (23:59) daqui a N dias, ou o último dia do mês. "Hoje" = days 1. */
function quickCouponExpiry(days, now = new Date()) {
  const date = new Date(now);
  if (days === 'month') date.setMonth(date.getMonth() + 1, 0);
  else date.setDate(date.getDate() + Number(days) - 1);
  date.setHours(23, 59, 0, 0);
  return date.getTime();
}

/** epoch ms → valor do <input type="datetime-local"> no fuso do navegador. */
function datetimeLocalValue(epochMs) {
  const date = new Date(epochMs);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const couponField = (form, name) => form.elements.namedItem(name);

/** Formulário → corpo da API. Lança Error com a mensagem para o aviso. */
function readCouponForm(form) {
  const discountType = couponField(form, 'discountType').value === 'fixed' ? 'fixed' : 'percent';
  const rawValue = Number(String(couponField(form, 'discountValue').value).replace(',', '.'));
  const discountValue = discountType === 'fixed' ? Math.round(rawValue * 100) : Math.round(rawValue);
  if (!Number.isFinite(rawValue) || discountValue < 1 || (discountType === 'percent' && discountValue > 100)) {
    throw new Error(discountType === 'percent' ? 'Informe uma porcentagem de 1 a 100.' : 'Informe o desconto em reais.');
  }
  const minRaw = String(couponField(form, 'minSubtotal').value || '').replace(',', '.');
  const minSubtotalCents = minRaw ? Math.round(Number(minRaw) * 100) : 0;
  if (!Number.isFinite(minSubtotalCents) || minSubtotalCents < 0) throw new Error('O pedido mínimo é inválido.');
  let expiresAt = null;
  if (couponField(form, 'expiresByDate').checked) {
    expiresAt = new Date(couponField(form, 'expiresAt').value).getTime();
    if (!Number.isFinite(expiresAt)) throw new Error('Escolha a data e a hora em que o cupom expira.');
  }
  let maxUses = null;
  if (couponField(form, 'expiresByUses').checked) {
    maxUses = Number(couponField(form, 'maxUses').value);
    if (!Number.isInteger(maxUses) || maxUses < 1) throw new Error('Informe quantos usos o cupom permite.');
  }
  return {
    code: String(couponField(form, 'code').value || '').trim().toUpperCase(),
    description: String(couponField(form, 'description').value || '').trim(),
    discountType,
    discountValue,
    minSubtotalCents,
    unitId: couponField(form, 'unitId').value || null,
    expiresAt,
    maxUses,
    active: adminState.editingCouponId
      ? adminState.coupons.find((coupon) => coupon.id === adminState.editingCouponId)?.active !== false
      : true,
  };
}

/** Liga/desliga os campos dependentes e redesenha a prévia. */
function updateCouponForm(form = admin$('#coupon-form')) {
  if (!form) return;
  const fixed = couponField(form, 'discountType').value === 'fixed';
  admin$('#coupon-value-prefix')?.classList.toggle('hidden', !fixed);
  admin$('#coupon-value-suffix')?.classList.toggle('hidden', fixed);
  couponField(form, 'discountValue').step = fixed ? '0.01' : '1';
  couponField(form, 'discountValue').max = fixed ? '' : '100';
  couponField(form, 'expiresAt').disabled = !couponField(form, 'expiresByDate').checked;
  couponField(form, 'maxUses').disabled = !couponField(form, 'expiresByUses').checked;
  const preview = admin$('#coupon-preview');
  if (!preview) return;
  let draft;
  try {
    draft = readCouponForm(form);
  } catch {
    draft = { ...readCouponDraft(form) };
  }
  preview.innerHTML = couponTicketHtml(draft, { preview: true });
}

/** Rascunho tolerante (para a prévia enquanto o formulário ainda está incompleto). */
function readCouponDraft(form) {
  const discountType = couponField(form, 'discountType').value === 'fixed' ? 'fixed' : 'percent';
  // Campo vazio: a prévia usa o exemplo do placeholder, para não mostrar "0% OFF".
  const valueField = couponField(form, 'discountValue');
  const raw = Number(String(valueField.value || valueField.placeholder || '').replace(',', '.')) || 0;
  return {
    code: String(couponField(form, 'code').value || '').trim().toUpperCase(),
    description: String(couponField(form, 'description').value || '').trim(),
    discountType,
    discountValue: discountType === 'fixed' ? Math.round(raw * 100) : Math.round(raw),
    minSubtotalCents: Math.round((Number(String(couponField(form, 'minSubtotal').value || '0').replace(',', '.')) || 0) * 100),
    unitId: couponField(form, 'unitId').value || null,
    expiresAt: null,
    maxUses: null,
  };
}

function renderCouponUnitOptions() {
  const select = admin$('#coupon-form')?.elements.namedItem('unitId');
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">Todas as lojas</option>${adminState.units
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`).join('')}`;
  select.value = current;
}

function resetCouponForm() {
  const form = admin$('#coupon-form');
  if (!form) return;
  form.reset();
  adminState.editingCouponId = '';
  couponField(form, 'code').disabled = false;
  admin$('#coupon-form-heading').textContent = 'Novo cupom';
  admin$('#coupon-submit').textContent = 'Criar cupom';
  admin$('#coupon-cancel-edit').classList.add('hidden');
  updateCouponForm(form);
}

function editCoupon(couponId) {
  const coupon = adminState.coupons.find((item) => item.id === couponId);
  const form = admin$('#coupon-form');
  if (!coupon || !form) return;
  adminState.editingCouponId = coupon.id;
  couponField(form, 'code').value = coupon.code;
  couponField(form, 'code').disabled = true; // o código não muda: pedidos já guardam ele
  couponField(form, 'description').value = coupon.description || '';
  for (const radio of form.querySelectorAll('input[name="discountType"]')) radio.checked = radio.value === coupon.discountType;
  couponField(form, 'discountValue').value = coupon.discountType === 'fixed'
    ? (coupon.discountValue / 100).toFixed(2) : String(coupon.discountValue);
  couponField(form, 'minSubtotal').value = coupon.minSubtotalCents ? (coupon.minSubtotalCents / 100).toFixed(2) : '';
  couponField(form, 'unitId').value = coupon.unitId || '';
  couponField(form, 'expiresByDate').checked = coupon.expiresAt != null;
  couponField(form, 'expiresAt').value = coupon.expiresAt != null ? datetimeLocalValue(coupon.expiresAt) : '';
  couponField(form, 'expiresByUses').checked = coupon.maxUses != null;
  couponField(form, 'maxUses').value = coupon.maxUses ?? '';
  admin$('#coupon-form-heading').textContent = `Editar cupom ${coupon.code}`;
  admin$('#coupon-submit').textContent = 'Salvar alterações';
  admin$('#coupon-cancel-edit').classList.remove('hidden');
  updateCouponForm(form);
  form.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

function renderCoupons() {
  const list = admin$('#coupon-list');
  if (!list) return;
  renderCouponUnitOptions();
  if (!adminState.coupons.length) {
    list.innerHTML = '<p class="rounded-2xl bg-bolaria-cream p-5 text-center text-sm text-bolaria-forest/70 md:col-span-2">Nenhum cupom ainda. Crie o primeiro acima: ele aparece aqui como um tíquete.</p>';
    return;
  }
  // Ativos primeiro; depois pausados, esgotados e expirados.
  const order = { active: 0, paused: 1, exhausted: 2, expired: 3 };
  list.innerHTML = [...adminState.coupons]
    .sort((left, right) => (order[left.status] ?? 9) - (order[right.status] ?? 9) || right.createdAt - left.createdAt)
    .map((coupon) => couponTicketHtml(coupon)).join('');
}

async function loadCoupons() {
  const { coupons } = await adminRequest('/api/admin/coupons');
  adminState.coupons = Array.isArray(coupons) ? coupons : [];
  renderCoupons();
}

async function saveCoupon(event) {
  event.preventDefault();
  const form = event.currentTarget || event.target;
  const body = readCouponForm(form);
  const editing = adminState.editingCouponId;
  if (!editing && !/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(body.code)) {
    throw new Error('O código deve ter de 3 a 24 caracteres: letras, números, hífen ou sublinhado.');
  }
  const { coupon } = await adminRequest(editing ? `/api/admin/coupons/${encodeURIComponent(editing)}` : '/api/admin/coupons', {
    method: editing ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  });
  resetCouponForm();
  await loadCoupons();
  showFeedback(editing ? `Cupom ${coupon.code} atualizado.` : `Cupom ${coupon.code} criado. Já pode divulgar!`);
}

async function toggleCouponActive(couponId) {
  const coupon = adminState.coupons.find((item) => item.id === couponId);
  if (!coupon) return;
  const { coupon: updated } = await adminRequest(`/api/admin/coupons/${encodeURIComponent(couponId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      description: coupon.description,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      minSubtotalCents: coupon.minSubtotalCents,
      unitId: coupon.unitId,
      expiresAt: coupon.expiresAt,
      maxUses: coupon.maxUses,
      active: !coupon.active,
    }),
  });
  await loadCoupons();
  showFeedback(updated.active ? `Cupom ${updated.code} reativado.` : `Cupom ${updated.code} pausado: ninguém consegue usar até reativar.`);
}

async function deleteCoupon(couponId) {
  const coupon = adminState.coupons.find((item) => item.id === couponId);
  if (!coupon) return;
  const pending = coupon.pendingCount
    ? `\n\n${coupon.pendingCount} pedido(s) pendente(s) usam este cupom e mantêm o desconto já calculado.`
    : '';
  if (!(await askConfirm(`Excluir o cupom ${coupon.code}? Para só suspender, use "Pausar".${pending}`, { title: 'Excluir cupom', okLabel: 'Excluir', danger: true }))) return;
  await adminRequest(`/api/admin/coupons/${encodeURIComponent(couponId)}`, { method: 'DELETE' });
  if (adminState.editingCouponId === couponId) resetCouponForm();
  await loadCoupons();
  showFeedback(`Cupom ${coupon.code} excluído.`);
}

async function handleCouponListClick(event) {
  const link = event.target.closest('[data-coupon-link]');
  const copy = event.target.closest('[data-coupon-copy]');
  const edit = event.target.closest('[data-coupon-edit]');
  const toggle = event.target.closest('[data-coupon-toggle]');
  const remove = event.target.closest('[data-coupon-delete]');
  if (link) {
    if (!navigator.clipboard?.writeText) throw new Error('A cópia não está disponível neste navegador.');
    const url = couponMenuUrl(link.dataset.couponLink, link.dataset.unit);
    await navigator.clipboard.writeText(url);
    link.closest('details')?.removeAttribute('open');
    const unit = adminState.units.find((item) => item.id === link.dataset.unit);
    showFeedback(`Link copiado${unit ? ` (${unit.nome})` : ''}: quem abrir já entra no cardápio com o cupom ${link.dataset.couponLink}.`);
  } else if (copy) {
    if (!navigator.clipboard?.writeText) throw new Error('A cópia não está disponível neste navegador.');
    await navigator.clipboard.writeText(copy.dataset.couponCopy);
    showFeedback(`Código ${copy.dataset.couponCopy} copiado.`);
  } else if (edit) {
    editCoupon(edit.dataset.couponEdit);
  } else if (toggle) {
    await toggleCouponActive(toggle.dataset.couponToggle);
  } else if (remove) {
    await deleteCoupon(remove.dataset.couponDelete);
  }
}

/** Liga os eventos da aba (chamado no DOMContentLoaded do main.js). */
function setupCouponForm() {
  const form = admin$('#coupon-form');
  if (!form) return;
  form.addEventListener('submit', (event) => {
    saveCoupon(event).catch((error) => showFeedback(error.message, true));
  });
  form.addEventListener('input', () => updateCouponForm(form));
  form.addEventListener('change', () => updateCouponForm(form));
  couponField(form, 'code').addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  });
  admin$('#coupon-generate').addEventListener('click', () => {
    couponField(form, 'code').value = generateCouponCode();
    updateCouponForm(form);
  });
  form.querySelector('[data-coupon-quick-dates]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-coupon-days]');
    if (!button) return;
    const days = button.dataset.couponDays === 'month' ? 'month' : Number(button.dataset.couponDays);
    couponField(form, 'expiresByDate').checked = true;
    couponField(form, 'expiresAt').value = datetimeLocalValue(quickCouponExpiry(days));
    updateCouponForm(form);
  });
  admin$('#coupon-cancel-edit').addEventListener('click', resetCouponForm);
  admin$('#coupon-refresh').addEventListener('click', () => {
    loadCoupons().catch((error) => showFeedback(error.message, true));
  });
  admin$('#coupon-list').addEventListener('click', (event) => {
    handleCouponListClick(event).catch((error) => showFeedback(error.message, true));
  });
  updateCouponForm(form);
}
