// Painel · "➕ Lançar pedido" (aba Pedidos): pedido que chegou por telefone, Instagram ou balcão.
// O lançamento acontece no próprio cardápio da loja: com a sessão do painel neste aparelho, a sacola
// mostra "Lançar pedido" ao lado de "Enviar" (cardapio.js, launchOrder → POST /api/admin/orders, que
// grava o pedido já aprovado). Este botão só abre o cardápio da loja numa aba nova.

/** Endereço do cardápio de uma loja. */
function manualOrderMenuUrl(unitId, origin = window.location.origin) {
  const url = new URL('/pages/cardapio', origin);
  url.searchParams.set('unidade', unitId);
  return url.href;
}

function renderManualOrderUnits() {
  const menu = admin$('#manual-order-units');
  if (!menu) return;
  menu.innerHTML = `<p class="px-2 pb-1 text-xs font-bold text-bolaria-forest/60">Lançar pedido em qual loja?</p>${adminState.units
    .map((unit) => `<a href="${escapeAdminHtml(manualOrderMenuUrl(unit.id))}" target="_blank" rel="noopener" data-manual-unit
      class="block rounded-xl px-3 py-2 text-sm font-semibold hover:bg-bolaria-sageLight">🧁 ${escapeAdminHtml(unit.nome)}</a>`).join('')}`;
}

function setManualOrderMenu(open) {
  admin$('#manual-order-units')?.classList.toggle('hidden', !open);
  admin$('#new-manual-order')?.setAttribute('aria-expanded', String(open));
}

/** Uma loja: abre o cardápio dela. Várias: mostra a lista para escolher. */
function openManualOrder() {
  if (!adminState.units.length) throw new Error('Cadastre uma loja antes de lançar pedidos.');
  if (adminState.units.length === 1) {
    window.open(manualOrderMenuUrl(adminState.units[0].id), '_blank', 'noopener');
    return;
  }
  renderManualOrderUnits();
  setManualOrderMenu(admin$('#manual-order-units').classList.contains('hidden'));
}

function setupManualOrder() {
  const button = admin$('#new-manual-order');
  if (!button) return;
  button.addEventListener('click', () => {
    try { openManualOrder(); } catch (error) { showFeedback(error.message, true); }
  });
  admin$('#manual-order-units')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-manual-unit]')) setManualOrderMenu(false);
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('#new-manual-order, #manual-order-units')) setManualOrderMenu(false);
  });
}
