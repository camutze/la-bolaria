// Painel · lojas: links do Linktree, slug, criar, editar e apagar loja.
let customLinkUid = 0;

/** Setas ↑↓ de uma linha da caixa "Botões do Linktree". */
function linkMoveButtons(label) {
  return `
      <div class="flex shrink-0 flex-col">
        <button type="button" data-move-link="up" aria-label="Subir ${escapeAdminHtml(label)}" class="rounded-lg px-2 py-0.5 text-sm font-bold hover:bg-bolaria-sageLight">↑</button>
        <button type="button" data-move-link="down" aria-label="Descer ${escapeAdminHtml(label)}" class="rounded-lg px-2 py-0.5 text-sm font-bold hover:bg-bolaria-sageLight">↓</button>
      </div>`;
}

/** Botão personalizado: a linha dele é também o lugar dele na ordem do Linktree. */
function renderCustomLinkRow(link = {}, uid = `c${++customLinkUid}`) {
  const selectedIcon = typeof link.icon === 'string' && /^[a-z0-9-]{1,40}$/i.test(link.icon) ? link.icon : 'link';
  return `
    <li data-link-order-item data-link-key="custom" data-custom-link data-link-row data-custom-uid="${uid}" class="link-row flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-black/5 sm:flex-nowrap">
      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bolaria-sageLight text-lg" aria-hidden="true">🔗</span>
      <div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
        <input data-custom-link-title maxlength="60" required value="${escapeAdminHtml(link.title || '')}" placeholder="Nome do botão" aria-label="Nome do botão personalizado" class="min-w-0 rounded-lg border border-bolaria-sage/30 px-2.5 py-2 text-sm" />
        <input data-custom-link-url type="url" maxlength="500" required value="${escapeAdminHtml(link.url || '')}" placeholder="https://..." aria-label="Link HTTPS do botão personalizado" class="min-w-0 rounded-lg border border-bolaria-sage/30 px-2.5 py-2 text-sm" />
        <div class="flex items-center gap-1">
          <input type="hidden" data-custom-link-icon value="${selectedIcon}" />
          <button type="button" data-open-icon-picker aria-haspopup="dialog" aria-controls="icon-picker" class="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-bolaria-sage/30 px-2 py-2 text-left text-sm hover:bg-bolaria-sageLight">
            <span class="sr-only">Ícone: </span>${iconChoicePreview(selectedIcon)}
          </button>
          <button type="button" data-remove-custom-link aria-label="Apagar botão personalizado" class="rounded-lg px-2 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">×</button>
        </div>
      </div>
      <span data-link-actions class="link-actions"></span>
      ${linkMoveButtons(link.title ? `botão ${link.title}` : 'botão personalizado')}
    </li>
  `;
}

/** Campo de um link fixo (WhatsApp no topo; os outros, como linha da caixa "Botões do Linktree"). */
function renderUnitLinkField(unit, field) {
  const value = unit[field.name] || '';
  const inList = Boolean(field.linkKey);
  return `
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${['99', 'ifood'].includes(field.icon) ? 'overflow-hidden' : 'bg-bolaria-sageLight'} text-bolaria-olive">${UNIT_LINK_ICONS[field.icon]}</span>
          <label class="min-w-0 flex-1 text-xs font-semibold text-bolaria-forest" for="${escapeAdminHtml(unit.id)}-${field.name}">${field.label}${inList ? ` <span data-link-hidden-note ${value ? 'hidden' : ''} class="font-normal text-bolaria-forest/55">· oculto: sem link</span>` : ''}
            <input id="${escapeAdminHtml(unit.id)}-${field.name}" name="${field.name}" type="${field.type}" ${field.type === 'tel' ? 'inputmode="tel" maxlength="24"' : 'maxlength="500"'} value="${escapeAdminHtml(value)}" placeholder="${field.placeholder}" aria-label="${field.label} da loja ${escapeAdminHtml(unit.nome)} (clique para editar)" class="link-input mt-1 w-full min-w-0 rounded-lg border border-bolaria-sage/30 bg-bolaria-cream px-2.5 py-2 text-sm font-normal text-bolaria-oliveDark" />
          </label>
          <span data-link-actions class="link-actions"></span>`;
}

/** Linhas da caixa "Botões do Linktree", na ordem salva: fixos, cardápio e personalizados juntos. */
function unitLinkRows(unit) {
  const customLinks = Array.isArray(unit.customLinks) ? unit.customLinks : [];
  const fields = new Map(UNIT_LINK_FIELDS.filter((field) => field.linkKey).map((field) => [field.linkKey, field]));
  return initialLinkOrder(unit).map((key) => {
    const custom = /^custom-(\d+)$/.exec(key);
    if (custom) return renderCustomLinkRow(customLinks[Number(custom[1])]);
    const field = fields.get(key);
    if (!field) {
      return `
    <li data-link-order-item data-link-key="menu" class="flex items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-black/5">
      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bolaria-sageLight text-lg" aria-hidden="true">🛒</span>
      <p class="min-w-0 flex-1 text-xs font-semibold text-bolaria-forest">Cardápio <span class="block font-normal text-bolaria-forest/65">Sempre aparece: abre o cardápio desta loja.</span></p>
      ${linkMoveButtons('Cardápio')}
    </li>`;
    }
    return `
    <li data-link-order-item data-link-row data-link-key="${escapeAdminHtml(key)}" class="link-row flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-black/5 sm:flex-nowrap">
      ${renderUnitLinkField(unit, field)}
      ${linkMoveButtons(field.label)}
    </li>`;
  }).join('');
}

/** Chaves de units.link_order a partir da lista; o personalizado vira custom-<posição entre os personalizados>. */
function readLinkOrder(form, customRows) {
  const indexByUid = new Map(customRows.map((row, index) => [row.dataset.customUid, index]));
  return [...form.querySelectorAll('[data-link-order-item]')].map((item) => (item.dataset.linkKey === 'custom'
    ? (indexByUid.has(item.dataset.customUid) ? `custom-${indexByUid.get(item.dataset.customUid)}` : '')
    : item.dataset.linkKey)).filter(Boolean);
}

/* ---------- Editar um botão do Linktree (I16) ----------
 * Clicar num campo de link abre a linha em edição, com "Salvar" e "Cancelar" nela. Uma linha por
 * vez: outra linha não abre (a aberta balança e pede para salvar ou cancelar). Enter salva, Esc
 * cancela, e dois cliques fora da linha desfazem (o primeiro avisa). "Salvar" grava o cartão
 * inteiro (saveUnit), como o "Salvar alterações". */
let linkEdit = null; // { row, form, values: [[campo, valor]], isNew, armed }

function linkRowFields(row) {
  return [...row.querySelectorAll('input, select')];
}

function linkActionsHtml(hint = '') {
  return `<button type="button" data-link-save class="rounded-full bg-bolaria-gold px-3 py-1.5 text-xs font-bold text-bolaria-oliveDark hover:bg-[#EBC377]">Salvar</button>
    <button type="button" data-link-cancel class="rounded-full px-3 py-1.5 text-xs font-bold text-bolaria-forest/70 hover:bg-bolaria-sageLight">Cancelar</button>
    <span data-link-hint class="link-hint" role="status">${escapeAdminHtml(hint)}</span>`;
}

/** Abre a linha em edição (guarda os valores para o "Cancelar"). */
function startLinkEdit(row, { isNew = false } = {}) {
  linkEdit = {
    row,
    form: row.closest('[data-unit-form]'),
    values: linkRowFields(row).map((field) => [field, field.value]),
    isNew,
    armed: false,
  };
  row.classList.add('link-row--editing');
  const actions = row.querySelector('[data-link-actions]');
  if (actions) actions.innerHTML = linkActionsHtml();
}

function finishLinkEdit() {
  if (!linkEdit) return;
  linkEdit.row.classList.remove('link-row--editing', 'link-row--nudge');
  const actions = linkEdit.row.querySelector('[data-link-actions]');
  if (actions) actions.innerHTML = '';
  linkEdit = null;
}

/** "Cancelar", Esc ou o segundo clique fora: volta o que era (linha nova sai). */
function cancelLinkEdit() {
  if (!linkEdit) return;
  const { row, values, isNew } = linkEdit;
  finishLinkEdit();
  if (isNew) {
    row.remove();
    return;
  }
  for (const [field, value] of values) field.value = value;
  const iconButton = row.querySelector('[data-open-icon-picker]');
  if (iconButton) syncIconChoice(iconButton);
  const note = row.querySelector('[data-link-hidden-note]');
  const input = row.querySelector('input');
  if (note && input) note.hidden = Boolean(input.value.trim());
}

/** A linha aberta balança e mostra o aviso (outra linha clicada, ou o primeiro clique fora). */
function nudgeLinkEdit(message) {
  if (!linkEdit) return;
  const { row } = linkEdit;
  row.classList.remove('link-row--nudge');
  void row.offsetWidth; // reinicia a animação
  row.classList.add('link-row--nudge');
  const hint = row.querySelector('[data-link-hint]');
  if (hint) hint.textContent = message;
}

/** Algo foi tocado: dentro da linha aberta não faz nada; fora, o 1º clique avisa e o 2º desfaz. */
function linkEditPointer(target) {
  if (!linkEdit) return 'idle';
  if (linkEdit.row.contains(target)) {
    linkEdit.armed = false;
    return 'inside';
  }
  if (linkEdit.armed) {
    cancelLinkEdit();
    return 'cancelled';
  }
  linkEdit.armed = true;
  nudgeLinkEdit(target.closest?.('[data-link-row]') ? 'Salve ou cancele este botão primeiro.' : 'Clique fora de novo para desfazer.');
  return 'armed';
}

/** Um campo de link ganhou o foco: abre a linha, ou recusa se outra está aberta. */
function linkEditFocus(field) {
  const row = field.closest?.('[data-link-row]');
  if (!row) return true;
  if (!linkEdit) {
    startLinkEdit(row);
    return true;
  }
  if (linkEdit.row === row) return true;
  nudgeLinkEdit('Salve ou cancele este botão primeiro.');
  return false;
}

/** "Salvar" da linha: grava o cartão inteiro. Com erro, a linha continua aberta. */
async function saveLinkEdit() {
  if (!linkEdit) return;
  const { form } = linkEdit;
  await saveUnit({ target: form, preventDefault() {} });
  finishLinkEdit();
}

/** Endereço do cardápio público de uma loja (o cardápio precisa de `?unidade=<id>`). */
function publicMenuUrl(unit) {
  return `cardapio.html?unidade=${encodeURIComponent(unit.id)}`;
}

/** Links "Ver cardápio público" no topo do painel, um por loja. */
function renderPublicMenuLinks() {
  const container = admin$('#public-menu-links');
  if (!container) return;
  container.innerHTML = adminState.units.length
    ? `<span class="font-semibold">Ver cardápio público:</span>${adminState.units.map((unit) =>
      `<a href="${escapeAdminHtml(publicMenuUrl(unit))}" target="_blank" rel="noopener noreferrer" class="font-semibold text-bolaria-olive underline">${escapeAdminHtml(unit.nome)}</a>`).join('')}`
    : 'Cadastre uma loja para ver o cardápio público.';
}

function renderUnitList() {
  linkEdit = null; // as linhas são desenhadas de novo
  renderPublicMenuLinks();
  renderStoreToday();
  admin$('#unit-list').innerHTML = adminState.units.map((unit) => { return `
    <div class="rounded-2xl bg-bolaria-cream p-4">
    <form data-unit-form="${escapeAdminHtml(unit.id)}">
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h3 class="font-semibold">${escapeAdminHtml(unit.nome)}</h3>
          <a href="/${encodeURIComponent(unit.slug)}" target="_blank" rel="noopener noreferrer" class="text-xs font-medium text-bolaria-olive underline">${escapeAdminHtml(window.location.origin)}/${escapeAdminHtml(unit.slug)}</a>
          <a href="${escapeAdminHtml(publicMenuUrl(unit))}" target="_blank" rel="noopener noreferrer" class="ml-2 text-xs font-semibold text-bolaria-olive underline">Ver cardápio</a>
          <div data-today-slot="${escapeAdminHtml(unit.id)}" class="mt-2 flex flex-wrap items-center gap-2">${storeTodayHtml(unit)}</div>
        </div>
        <button type="submit" class="shrink-0 rounded-full bg-bolaria-gold px-4 py-2 text-sm font-bold text-bolaria-oliveDark hover:bg-[#EBC377]">Salvar alterações</button>
      </div>
      <div class="mt-3 space-y-3">
        <div data-link-row class="link-row flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-black/5 sm:flex-nowrap">
          ${renderUnitLinkField(unit, UNIT_LINK_FIELDS.find((field) => field.name === 'whatsapp'))}
        </div>
        <section class="rounded-xl border border-bolaria-sage/25 p-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-sm font-semibold">Botões do Linktree</h4>
            <button type="button" data-add-custom-link class="rounded-full px-3 py-2 text-xs font-bold text-bolaria-olive hover:bg-bolaria-sageLight">+ Botão personalizado</button>
          </div>
          <p class="mt-1 text-xs text-bolaria-forest/65">Na ordem em que o cliente vê. <b>Clique num link para editar</b> e salve na própria linha. Use ↑ e ↓ para mudar a posição e clique em "Salvar alterações". Botão sem link fica oculto para o cliente, mas guarda o lugar dele. Até 20 botões personalizados; o link precisa começar com https://.</p>
          <ol data-link-order class="mt-3 space-y-2">${unitLinkRows(unit)}</ol>
        </section>
        <section class="rounded-xl border border-bolaria-sage/25 p-3">
          <h4 class="text-sm font-semibold">Entrega</h4>
          <p class="mt-1 text-xs text-bolaria-forest/65">Com o frete fixo preenchido, o cliente vê o valor na sacola assim que digita o endereço, e a aprovação não pede o frete. Vazio, o frete é combinado pelo WhatsApp. Rotas acima de 7 km precisam de conferência manual e não são recusadas automaticamente.</p>
          <label class="mt-3 block text-xs font-semibold text-bolaria-forest" for="${escapeAdminHtml(unit.id)}-delivery-fee">Frete fixo (R$)
            <input id="${escapeAdminHtml(unit.id)}-delivery-fee" data-delivery-fee-fixed type="text" inputmode="decimal" maxlength="7" value="${Number.isSafeInteger(unit.deliveryFeeCents) ? (unit.deliveryFeeCents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="Vazio = a combinar · 0 = grátis" class="mt-1 w-full rounded-lg border border-bolaria-sage/30 bg-white px-2.5 py-2 text-sm font-normal" />
          </label>
          <label class="mt-3 block text-xs font-semibold text-bolaria-forest" for="${escapeAdminHtml(unit.id)}-delivery-origin">Endereço de origem da loja
            <input id="${escapeAdminHtml(unit.id)}-delivery-origin" data-delivery-origin type="text" maxlength="300" autocomplete="street-address" value="${escapeAdminHtml(unit.deliveryOriginAddress || '')}" placeholder="Rua, número, bairro, cidade - UF" class="mt-1 w-full rounded-lg border border-bolaria-sage/30 bg-white px-2.5 py-2 text-sm font-normal" />
          </label>
          <p class="mt-1 text-xs text-bolaria-forest/65">Esse endereço será usado como origem no link de rota enviado ao cliente.</p>
        </section>
        <button type="submit" class="w-full rounded-full bg-bolaria-gold px-4 py-3 text-sm font-bold text-bolaria-oliveDark hover:bg-[#EBC377]">Salvar alterações</button>
      </div>
    </form>
    <details data-unit-cashier="${escapeAdminHtml(unit.id)}" class="mt-3 rounded-xl border border-bolaria-sage/25 bg-white/70">
      <summary class="cursor-pointer select-none p-3 text-sm font-semibold">Acesso do caixa</summary>
      <form data-unit-cashier-form="${escapeAdminHtml(unit.id)}" class="space-y-3 px-3 pb-3">
        <p class="text-xs text-bolaria-forest/65">Carregando acesso do caixa…</p>
      </form>
    </details>
    <details data-unit-agenda="${escapeAdminHtml(unit.id)}" class="mt-3 rounded-xl border border-bolaria-sage/25 bg-white/70">
      <summary class="cursor-pointer select-none p-3 text-sm font-semibold">📅 Funcionamento e agenda de encomendas <span class="font-normal text-bolaria-forest/60">· agenda ${unit.agenda?.enabled ? 'ativa' : 'desligada'}</span></summary>
      <form data-unit-agenda-form="${escapeAdminHtml(unit.id)}" class="space-y-3 px-3 pb-3">
        <p class="text-xs text-bolaria-forest/65">Carregando agenda…</p>
      </form>
    </details>
    <div class="flex justify-end pt-2">
      <button type="button" data-delete-unit="${escapeAdminHtml(unit.id)}" class="rounded-full px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">Apagar loja</button>
    </div>
    </div>
  `; }).join('');
  if (window.lucide) window.lucide.createIcons();
}

function cashierSettingsFields(settings = {}, { creating = false } = {}) {
  return `<fieldset class="space-y-2 rounded-xl border border-bolaria-sage/25 p-3">
    <legend class="px-1 text-sm font-semibold">${creating ? 'Acesso do caixa' : 'Senha e permissões'}</legend>
    <label class="flex items-center gap-2 text-sm">
      <input name="cashierEnabled" type="checkbox" ${settings.enabled ? 'checked' : ''} /> Ativar acesso do caixa
    </label>
    <label class="block text-sm font-semibold">${creating || !settings.enabled ? 'Senha do caixa' : 'Nova senha do caixa'}
      <input name="cashierPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password"
        class="mt-1 w-full rounded-xl border border-bolaria-sage/40 bg-white px-3 py-2 font-normal" />
    </label>
    <p class="text-xs text-bolaria-forest/65">${creating
      ? 'Opcional. Use pelo menos 8 caracteres para ativar.'
      : 'Deixe a senha em branco para manter a que já existe. Trocar a senha ou desativar o acesso encerra as sessões deste caixa.'}</p>
    <p class="pt-1 text-xs font-semibold uppercase tracking-wide text-bolaria-forest/60">O Caixa pode:</p>
    ${CASHIER_PERMISSION_BOXES.map(([name, label, hint]) => `<label class="flex items-start gap-2 text-sm">
      <input name="${name}" type="checkbox" class="mt-1" ${settings[name] ? 'checked' : ''} />
      <span>${label}${hint ? `<span class="block text-xs text-bolaria-forest/60">${hint}</span>` : ''}</span>
    </label>`).join('')}
  </fieldset>`;
}

/** Caixinhas do Caixa (Worker: CASHIER_PERMISSIONS em profiles.mjs). Texto fixo, sem dado de cadastro. */
const CASHIER_PERMISSION_BOXES = [
  ['canEditStock', 'Alterar estoque da loja', ''],
  ['canCloseToday', 'Fechar / reabrir a loja hoje', ''],
  ['canEditProducts', 'Criar e editar produtos', 'Preço, foto e tamanhos valem em todas as lojas do produto. Produto novo aparece só nesta loja.'],
  ['canDeleteProducts', 'Apagar produtos', 'Só os que aparecem apenas nesta loja.'],
  ['canEditCategories', 'Criar, editar e apagar categorias', 'Valem para todas as lojas.'],
  ['canViewSales', 'Ver Mais vendidos desta loja', 'Sem zerar a contagem.'],
];

function readCashierSettings(form) {
  const enabled = form.elements.namedItem('cashierEnabled')?.checked ?? false;
  const password = form.elements.namedItem('cashierPassword')?.value || '';
  return {
    enabled,
    ...(password ? { password } : {}),
    ...Object.fromEntries(CASHIER_PERMISSION_BOXES.map(([name]) => [name, form.elements.namedItem(name)?.checked ?? false])),
  };
}

function cashierSettingsPath(unitId) {
  return `/api/admin/units/${encodeURIComponent(unitId)}/cashier`;
}

function writeCashierSettings(unitId, settings) {
  return adminRequest(cashierSettingsPath(unitId), { method: 'PUT', body: JSON.stringify(settings) });
}

function renderCashierSettings(form, settings) {
  form.innerHTML = `${cashierSettingsFields(settings)}
    <button type="submit" class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-semibold text-white hover:bg-bolaria-oliveDark">Salvar acesso do caixa</button>`;
}

async function loadCashierSettings(details) {
  if (!details.open || details.dataset.loaded || details.dataset.loading) return;
  const form = details.querySelector('[data-unit-cashier-form]');
  details.dataset.loading = 'true';
  try {
    const settings = await adminRequest(cashierSettingsPath(details.dataset.unitCashier));
    renderCashierSettings(form, settings);
    details.dataset.loaded = 'true';
  } catch (error) {
    form.textContent = 'Não foi possível carregar o acesso. Feche e reabra este bloco para tentar novamente.';
    throw error;
  } finally {
    delete details.dataset.loading;
  }
}

async function submitCashierSettings(event) {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const settings = await writeCashierSettings(form.dataset.unitCashierForm, readCashierSettings(form));
    renderCashierSettings(form, settings);
    showFeedback('Acesso do caixa atualizado.');
  } finally {
    button.disabled = false;
  }
}

/** "8", "8,50" ou "8.50" → centavos; vazio → null (a combinar). Até R$ 500,00. */
function parseDeliveryFeeInput(raw) {
  const text = String(raw ?? '').trim().replace(/^R\$\s*/i, '');
  if (!text) return null;
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(text)) throw new Error('Frete fixo inválido. Use, por exemplo, 8,00; deixe vazio para combinar pelo WhatsApp.');
  const cents = Math.round(Number(text.replace(',', '.')) * 100);
  if (cents > 50000) throw new Error('O frete fixo deve ficar entre R$ 0,00 e R$ 500,00.');
  return cents;
}

async function saveUnit(event) {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) throw new Error('Formulário da loja inválido.');
  const unitId = form.dataset.unitForm;
  const customRows = [...form.querySelectorAll('[data-custom-link]')];
  const customLinks = customRows.map((row) => ({
    title: row.querySelector('[data-custom-link-title]').value.trim(),
    url: row.querySelector('[data-custom-link-url]').value.trim(),
    icon: row.querySelector('[data-custom-link-icon]').value,
  }));
  if (customLinks.some((link) => !link.title || !link.url)) {
    throw new Error('Preencha o nome e o link de cada botão personalizado ou remova a linha vazia.');
  }
  if (customLinks.length > 20) throw new Error('Cada loja pode ter até 20 botões personalizados.');
  const originAddress = form.querySelector('[data-delivery-origin]').value.trim();
  if (originAddress.length > 300) throw new Error('O endereço de origem deve ter até 300 caracteres.');
  const deliveryFeeCents = parseDeliveryFeeInput(form.querySelector('[data-delivery-fee-fixed]')?.value);
  await adminRequest(`/api/admin/units/${encodeURIComponent(unitId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      whatsapp: adminFormValue(form, 'whatsapp').trim(),
      locationUrl: adminFormValue(form, 'locationUrl').trim(),
      instagramUrl: adminFormValue(form, 'instagramUrl').trim(),
      delivery99Url: adminFormValue(form, 'delivery99Url').trim(),
      ifoodUrl: adminFormValue(form, 'ifoodUrl').trim(),
      yoogaUrl: adminFormValue(form, 'yoogaUrl').trim(),
      facebookUrl: adminFormValue(form, 'facebookUrl').trim(),
      reviewUrl: adminFormValue(form, 'reviewUrl').trim(),
      customLinks,
      deliveryOriginAddress: originAddress,
      deliveryFeeCents,
      linkOrder: readLinkOrder(form, customRows),
    }),
  });
  await refreshMenu();
  showFeedback(`Configurações da unidade ${adminState.units.find((unit) => unit.id === unitId)?.nome || ''} atualizadas.`);
}

/* ---------- Fechar a loja hoje (I15; Worker: POST /api/admin/units/<id>/closed-today) ---------- */

/** Situação da loja hoje (Brasília), pela agenda do /api/menu: 'manual-closed', 'day-off', 'closed' ou 'open'. */
function unitTodayStatus(unit, today = brasiliaDateKey()) {
  const agenda = unit?.agenda || {};
  if (agenda.manualClosed === true) return 'manual-closed';
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  if ((agenda.closedWeekdays || []).includes(weekday)) return 'day-off';
  return (agenda.blockedDates || []).includes(today) ? 'closed' : 'open';
}

/** Selo e botões da loja: fechar só hoje (reabre amanhã) ou fechar loja até clicar em "Abrir loja" novamente. */
function storeTodayHtml(unit, today = brasiliaDateKey()) {
  const id = escapeAdminHtml(unit.id);
  const name = escapeAdminHtml(unit.nome);
  const status = unitTodayStatus(unit, today);
  const canToggle = !isCashier() || (adminState.session.unitId === unit.id && adminState.session.permissions?.canCloseToday);
  if (status === 'manual-closed') {
    return `<span class="rounded-full bg-red-700 px-3 py-1 text-xs font-bold text-white">⛔ Fechada (só reabre manualmente)</span>
      ${canToggle ? `<button type="button" data-manual-close="${id}" data-closed="false" aria-label="Abrir a loja ${name} novamente" class="rounded-full bg-bolaria-olive px-3 py-1 text-xs font-bold text-white hover:bg-bolaria-oliveDark">🔓 Abrir loja</button>` : ''}`;
  }
  const manualBtn = canToggle
    ? ` <button type="button" data-manual-close="${id}" data-closed="true" aria-label="Fechar a loja ${name} até reabrir manualmente" title="Fecha a loja por tempo indeterminado até você clicar em Abrir loja" class="rounded-full border border-red-400 bg-red-50 px-3 py-1 text-xs font-bold text-red-800 hover:bg-red-100">⛔ Fechar loja</button>`
    : '';
  if (status === 'day-off') {
    return `<span class="rounded-full bg-bolaria-sageLight px-3 py-1 text-xs font-semibold text-bolaria-forest">😴 Hoje é dia de folga</span>${manualBtn}`;
  }
  if (status === 'closed') {
    return `<span class="rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800">🔒 Fechada hoje</span>
      ${canToggle ? `<button type="button" data-close-today="${id}" data-closed="false" aria-label="Reabrir a loja ${name} hoje" class="rounded-full border border-bolaria-sage px-3 py-1 text-xs font-bold text-bolaria-olive hover:bg-bolaria-sageLight">🔓 Reabrir hoje</button>` : ''}${manualBtn}`;
  }
  if (!canToggle) return '<span class="rounded-full bg-bolaria-sageLight px-3 py-1 text-xs font-semibold">Aberta hoje</span>';
  return `<button type="button" data-close-today="${id}" data-closed="true" aria-label="Fechar a loja ${name} hoje" class="rounded-full border border-red-200 px-3 py-1 text-xs font-bold text-red-700 hover:bg-red-50">🔒 Fechar a loja hoje</button>${manualBtn}`;
}

/** Na aba Pedidos: uma linha por loja com o mesmo selo e botão do cartão da loja. */
function renderStoreToday() {
  const container = admin$('#store-today');
  if (!container) return;
  container.innerHTML = adminState.units.map((unit) => `
    <div class="flex flex-wrap items-center gap-2"><span class="text-sm font-semibold">${escapeAdminHtml(unit.nome)}</span><span data-today-slot="${escapeAdminHtml(unit.id)}" class="flex flex-wrap items-center gap-2">${storeTodayHtml(unit)}</span></div>`).join('');
  container.classList.toggle('hidden', !adminState.units.length);
}

/** Fecha (ou reabre) a loja hoje. Só redesenha os selos: não perde o que está sendo editado nos cartões. */
async function setUnitClosedToday(unitId, closed) {
  const unit = adminState.units.find((item) => item.id === unitId);
  if (!unit) return '';
  if (closed && !(await askConfirm(
    `Fechar a ${unit.nome} hoje?\n\nO cardápio passa a mostrar "Hoje não abrimos" e não aceita pedidos para hoje (pode levar até 1 minuto em todos os aparelhos). Os pedidos já feitos continuam valendo, e as encomendas para outros dias continuam abertas.\n\nAmanhã a loja abre sozinha.`,
    { title: 'Fechar loja hoje', okLabel: 'Fechar hoje', danger: true },
  ))) return '';
  const result = await adminRequest(`/api/admin/units/${encodeURIComponent(unitId)}/closed-today`, {
    method: 'POST',
    body: JSON.stringify({ closed }),
  });
  unit.agenda = { ...(unit.agenda || {}), blockedDates: result.agenda.blockedDates, closedWeekdays: result.agenda.closedWeekdays };
  document.querySelectorAll?.(`[data-today-slot="${CSS.escape(unitId)}"]`).forEach((slot) => { slot.innerHTML = storeTodayHtml(unit, result.today); });
  // A agenda aberta no cartão mostra as datas bloqueadas: carrega de novo.
  const details = document.querySelector?.(`[data-unit-agenda="${CSS.escape(unitId)}"]`);
  if (details?.open) {
    details.dataset.loaded = 'false';
    await loadUnitAgenda(details);
  }
  return closed
    ? `${unit.nome} fechada hoje. O cardápio já mostra "Hoje não abrimos"; amanhã ela abre sozinha.`
    : `${unit.nome} reaberta: já aceita pedidos hoje.`;
}

/** Fecha (ou reabre) a loja por tempo indeterminado: só volta a abrir ao clicar em "Abrir loja". */
async function setUnitManualClosed(unitId, closed) {
  const unit = adminState.units.find((item) => item.id === unitId);
  if (!unit) return '';
  if (closed && !(await askConfirm(
    `Fechar a ${unit.nome} por tempo indeterminado?\n\nEla NÃO abre sozinha amanhã: ficará fechada sem aceitar pedidos até você clicar em "Abrir loja" novamente.\n\nOs pedidos já feitos continuam valendo.`,
    { title: 'Fechar loja', okLabel: 'Fechar loja', danger: true },
  ))) return '';
  const result = await adminRequest(`/api/admin/units/${encodeURIComponent(unitId)}/manual-closed`, {
    method: 'POST',
    body: JSON.stringify({ closed }),
  });
  unit.agenda = { ...(unit.agenda || {}), manualClosed: Boolean(result.agenda.manualClosed), blockedDates: result.agenda.blockedDates, closedWeekdays: result.agenda.closedWeekdays };
  document.querySelectorAll?.(`[data-today-slot="${CSS.escape(unitId)}"]`).forEach((slot) => { slot.innerHTML = storeTodayHtml(unit, result.today); });
  return closed
    ? `${unit.nome} fechada. Ela só volta a abrir quando você clicar em "Abrir loja".`
    : `${unit.nome} aberta novamente: já pode receber pedidos.`;
}

/* ---------- Agenda de encomendas da loja ---------- */
const AGENDA_WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const AGENDA_HOURS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));

function agendaHourOptions(selected) {
  return AGENDA_HOURS.map((hour) => `<option value="${hour}" ${hour === selected ? 'selected' : ''}>${Number(hour)}h</option>`).join('');
}

/** Uma linha de faixa: início, fim e limite de pedidos. O rótulo salvo só é mantido se a faixa não mudar. */
function renderAgendaSlotRow(slot = { id: '09-12', label: '', capacity: 5 }) {
  const [start, end] = slot.id.split('-');
  return `
    <div data-agenda-slot data-slot-id="${escapeAdminHtml(slot.id)}" data-slot-label="${escapeAdminHtml(slot.label || '')}" class="flex flex-wrap items-end gap-2 rounded-xl bg-bolaria-cream p-2">
      <label class="text-xs font-semibold">Início
        <select data-slot-start class="mt-1 block rounded-lg border border-bolaria-sage/30 bg-white px-2 py-1.5 text-sm font-normal">${agendaHourOptions(start)}</select>
      </label>
      <label class="text-xs font-semibold">Fim
        <select data-slot-end class="mt-1 block rounded-lg border border-bolaria-sage/30 bg-white px-2 py-1.5 text-sm font-normal">${agendaHourOptions(end)}</select>
      </label>
      <label class="text-xs font-semibold">Limite de pedidos
        <input data-slot-capacity type="number" min="1" max="100" step="1" required value="${Number(slot.capacity) || 1}" class="mt-1 block w-24 rounded-lg border border-bolaria-sage/30 bg-white px-2 py-1.5 text-sm font-normal" />
      </label>
      <button type="button" data-remove-agenda-slot aria-label="Remover faixa" class="ml-auto rounded-lg px-2 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50">×</button>
    </div>`;
}

function renderBlockedDateChip(date) {
  const [year, month, day] = date.split('-');
  return `
    <span data-blocked-date="${escapeAdminHtml(date)}" class="inline-flex items-center gap-1 rounded-full bg-bolaria-cream px-2.5 py-1 text-xs font-semibold">
      ${escapeAdminHtml(`${day}/${month}/${year}`)}
      <button type="button" data-remove-blocked-date aria-label="Desbloquear ${escapeAdminHtml(`${day}/${month}/${year}`)}" class="font-bold text-red-700">×</button>
    </span>`;
}

function renderAgendaForm(form, config) {
  const inputClass = 'mt-1 w-full rounded-lg border border-bolaria-sage/30 bg-white px-2.5 py-2 text-sm font-normal';
  form.innerHTML = `
    <label class="flex items-center gap-2 text-sm font-semibold">
      <input name="enabled" type="checkbox" ${config.enabled ? 'checked' : ''} class="h-4 w-4 accent-bolaria-olive" />
      Aceitar pedidos agendados pelo cardápio
    </label>
    <div class="grid grid-cols-2 gap-2">
      <label class="text-xs font-semibold">Antecedência mínima (horas)
        <input name="leadTimeHours" type="number" min="0" max="720" step="1" required value="${config.leadTimeHours}" class="${inputClass}" />
      </label>
      <label class="text-xs font-semibold">Dias à frente na agenda
        <input name="maxDaysAhead" type="number" min="1" max="90" step="1" required value="${config.maxDaysAhead}" class="${inputClass}" />
      </label>
    </div>
    <div class="grid grid-cols-2 gap-2">
      <label class="text-xs font-semibold">Abre às <span class="font-normal text-bolaria-forest/60">(opcional)</span>
        <input name="openTime" type="time" value="${escapeAdminHtml(config.openTime || '')}" class="${inputClass}" />
      </label>
      <label class="text-xs font-semibold">Fecha às <span class="font-normal text-bolaria-forest/60">(opcional)</span>
        <input name="closeTime" type="time" value="${escapeAdminHtml(config.closeTime || '')}" class="${inputClass}" />
      </label>
    </div>
    <p class="text-xs text-bolaria-forest/65">Fora deste horário (Brasília), a loja aparece como fechada na página inicial e não aceita pedidos imediatos. Deixe em branco para não limitar por horário.</p>
    <fieldset>
      <legend class="text-xs font-semibold">Dias de funcionamento</legend>
      <p class="mt-1 text-xs text-bolaria-forest/65">Pedidos imediatos e agendados ficam indisponíveis nos dias desmarcados. Esta configuração vale mesmo quando a agenda está desligada.</p>
      <div class="mt-1 flex flex-wrap gap-1.5">
        ${AGENDA_WEEKDAYS.map((label, day) => `
          <label class="inline-flex items-center gap-1 rounded-full bg-bolaria-cream px-2.5 py-1 text-xs font-semibold">
            <input data-open-weekday="${day}" type="checkbox" ${config.closedWeekdays.includes(day) ? '' : 'checked'} class="h-3.5 w-3.5 accent-bolaria-olive" /> ${label}
          </label>`).join('')}
      </div>
    </fieldset>
    <fieldset>
      <legend class="text-xs font-semibold">Faixas de horário <span class="font-normal text-bolaria-forest/60">(até 8; o limite vale por dia)</span></legend>
      <div data-agenda-slots class="mt-1 space-y-2">${config.slots.map((slot) => renderAgendaSlotRow(slot)).join('')}</div>
      <button type="button" data-add-agenda-slot class="mt-2 rounded-full border border-bolaria-sage px-3 py-1.5 text-xs font-semibold hover:bg-bolaria-sageLight">+ Adicionar faixa</button>
    </fieldset>
    <fieldset>
      <legend class="text-xs font-semibold">Datas bloqueadas <span class="font-normal text-bolaria-forest/60">(feriados, folgas)</span></legend>
      <div class="mt-1 flex gap-2">
        <input data-blocked-date-input type="date" aria-label="Data a bloquear" class="min-w-0 flex-1 rounded-lg border border-bolaria-sage/30 bg-white px-2.5 py-1.5 text-sm" />
        <button type="button" data-add-blocked-date class="rounded-full border border-bolaria-sage px-3 py-1.5 text-xs font-semibold hover:bg-bolaria-sageLight">Adicionar</button>
      </div>
      <div data-blocked-dates class="mt-2 flex flex-wrap gap-1.5">${config.blockedDates.map(renderBlockedDateChip).join('')}</div>
    </fieldset>
    <button type="submit" class="w-full rounded-full bg-bolaria-olive px-4 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">Salvar agenda</button>`;
}

/** Ao abrir a agenda da loja, busca a configuração completa (o /api/menu não traz os limites). */
async function loadUnitAgenda(details) {
  if (!details.open || details.dataset.loaded === 'true') return;
  const form = details.querySelector('[data-unit-agenda-form]');
  try {
    const { agenda } = await adminRequest(`/api/admin/units/${encodeURIComponent(details.dataset.unitAgenda)}/agenda`);
    renderAgendaForm(form, agenda);
    details.dataset.loaded = 'true';
  } catch (error) {
    form.innerHTML = `<p class="text-xs text-red-700">${escapeAdminHtml(error.message)}</p>`;
    throw error;
  }
}

function addAgendaSlotRow(form) {
  const list = form.querySelector('[data-agenda-slots]');
  const rows = list.querySelectorAll('[data-agenda-slot]');
  if (rows.length >= 8) throw new Error('Cadastre no máximo 8 faixas de horário.');
  const lastEnd = rows.length ? Number(rows[rows.length - 1].querySelector('[data-slot-end]').value) : 9;
  const start = Math.min(lastEnd, 22);
  const end = Math.min(start + 3, 23);
  const id = `${String(start).padStart(2, '0')}-${String(end).padStart(2, '0')}`;
  list.insertAdjacentHTML('beforeend', renderAgendaSlotRow({ id, label: '', capacity: 5 }));
}

function addBlockedDate(form) {
  const input = form.querySelector('[data-blocked-date-input]');
  const date = input.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Escolha a data que deseja bloquear.');
  const list = form.querySelector('[data-blocked-dates]');
  if ([...list.querySelectorAll('[data-blocked-date]')].some((chip) => chip.dataset.blockedDate === date)) {
    throw new Error('Essa data já está bloqueada.');
  }
  list.insertAdjacentHTML('beforeend', renderBlockedDateChip(date));
  input.value = '';
}

/** Monta a agenda no formato do Worker (DEFAULT_SCHEDULE); o Worker valida e gera os rótulos. */
function readAgendaForm(form) {
  const whole = (name, label) => {
    const raw = String(adminFormValue(form, name)).trim();
    const value = Number(raw);
    if (raw === '' || !Number.isSafeInteger(value)) throw new Error(`Informe ${label} em número inteiro.`);
    return value;
  };
  return {
    enabled: form.elements.namedItem('enabled').checked,
    openTime: String(form.elements.namedItem('openTime')?.value || '').trim(),
    closeTime: String(form.elements.namedItem('closeTime')?.value || '').trim(),
    leadTimeHours: whole('leadTimeHours', 'a antecedência mínima'),
    maxDaysAhead: whole('maxDaysAhead', 'quantos dias à frente a agenda abre'),
    closedWeekdays: [...form.querySelectorAll('[data-open-weekday]')]
      .filter((box) => !box.checked)
      .map((box) => Number(box.dataset.openWeekday)),
    blockedDates: [...form.querySelectorAll('[data-blocked-date]')].map((chip) => chip.dataset.blockedDate),
    slots: [...form.querySelectorAll('[data-agenda-slot]')].map((row) => {
      const id = `${row.querySelector('[data-slot-start]').value}-${row.querySelector('[data-slot-end]').value}`;
      return {
        id,
        label: row.dataset.slotId === id ? row.dataset.slotLabel || '' : '',
        capacity: Number(row.querySelector('[data-slot-capacity]').value),
      };
    }),
  };
}

async function saveUnitAgenda(event) {
  event.preventDefault();
  const form = event.target;
  const unitId = form.dataset.unitAgendaForm;
  const agenda = readAgendaForm(form);
  await adminRequest(`/api/admin/units/${encodeURIComponent(unitId)}/agenda`, {
    method: 'PUT',
    body: JSON.stringify(agenda),
  });
  showFeedback('Agenda salva.');
  await refreshMenu();
}

/* ---------- Faixa de aviso no topo (Worker: cloudflare/notice.mjs; site: public/script/aviso.js) ---------- */
const NOTICE_MAX_LENGTH = 120;

function noticeFormValues(form = admin$('#notice-form')) {
  return {
    text: adminFormValue(form, 'text').trim().replace(/\s+/g, ' '),
    enabled: Boolean(admin$('#notice-enabled')?.checked),
    until: adminFormValue(form, 'until') || null,
    unitId: adminFormValue(form, 'unitId') || null,
  };
}

/** Contador de caracteres, prévia (só textContent) e o rótulo do botão deslizante. */
function updateNoticeForm(form = admin$('#notice-form')) {
  if (!form) return;
  const text = form.elements.namedItem('text').value;
  admin$('#notice-count').textContent = `${text.length} / ${NOTICE_MAX_LENGTH}`;
  admin$('#notice-preview').textContent = text.trim() || 'Escreva o aviso acima para ver a prévia.';
  admin$('#notice-enabled-label').textContent = admin$('#notice-enabled').checked ? 'Ligada' : 'Desligada';
  // Desligada, a caixa fecha os campos (I16): só o título e o botão deslizante.
  form.hidden = !admin$('#notice-enabled').checked;
}

function renderNoticeForm(notice, form = admin$('#notice-form')) {
  if (!form) return;
  const select = form.elements.namedItem('unitId');
  select.innerHTML = `<option value="">Todas as lojas</option>${adminState.units
    .map((unit) => `<option value="${escapeAdminHtml(unit.id)}">${escapeAdminHtml(unit.nome)}</option>`).join('')}`;
  form.elements.namedItem('text').value = notice.text || '';
  form.elements.namedItem('until').value = notice.until || '';
  select.value = notice.unitId || '';
  admin$('#notice-enabled').checked = Boolean(notice.enabled);
  updateNoticeForm(form);
}

async function loadNotice() {
  const { notice } = await adminRequest('/api/admin/notice');
  adminState.notice = notice;
  renderNoticeForm(notice);
}

/** Salva o que está na caixa. Pelo botão deslizante, salva na hora e, se der erro, ele volta. */
async function saveNotice({ fromSwitch = false } = {}) {
  const values = noticeFormValues();
  if (values.text.length > NOTICE_MAX_LENGTH) throw new Error(`O aviso pode ter até ${NOTICE_MAX_LENGTH} caracteres.`);
  if (values.enabled && values.text.length < 2) {
    if (fromSwitch) admin$('#notice-enabled').checked = false;
    updateNoticeForm();
    throw new Error('Escreva o aviso antes de ligar a faixa.');
  }
  try {
    const { notice } = await adminRequest('/api/admin/notice', { method: 'PUT', body: JSON.stringify(values) });
    adminState.notice = notice;
    renderNoticeForm(notice);
    showFeedback(fromSwitch
      ? (notice.enabled ? 'Faixa ligada: já aparece no site.' : 'Faixa desligada: saiu do site (em até 1 minuto em todos os aparelhos).')
      : `Faixa salva${notice.enabled ? '' : ' (está desligada: ligue no botão para aparecer)'}.`);
  } catch (error) {
    if (fromSwitch) admin$('#notice-enabled').checked = !values.enabled;
    updateNoticeForm();
    throw error;
  }
}

function setupNoticeForm() {
  const form = admin$('#notice-form');
  if (!form) return;
  const fail = (error) => showFeedback(error.message, true);
  form.addEventListener('input', () => updateNoticeForm(form));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    saveNotice().catch(fail);
  });
  admin$('#notice-enabled').addEventListener('change', (event) => {
    updateNoticeForm(form);
    const on = event.currentTarget.checked;
    // Ligar sem texto: abre os campos para escrever; o "Salvar" grava a faixa ligada.
    if (on && noticeFormValues(form).text.length < 2) {
      form.elements.namedItem('text').focus();
      showFeedback('Escreva o aviso e clique em Salvar para ligar a faixa.');
      return;
    }
    // Desligar o que nunca foi salvo ligado: só fecha.
    if (!on && !adminState.notice?.enabled) return;
    saveNotice({ fromSwitch: true }).catch(fail);
  });
  updateNoticeForm(form);
}

function makeStoreSlug(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
}

function updateStoreUrlPreview() {
  const slug = admin$('#create-unit-form').elements.namedItem('slug').value;
  admin$('#store-url-origin').textContent = `${window.location.origin}/`;
  admin$('#store-url-preview').textContent = `${window.location.origin}/${slug || 'nome-da-loja'}`;
}

/** "➕ Nova loja": o formulário de criar loja só aparece no clique (e some ao criar ou cancelar). */
function showCreateUnitForm(open) {
  const form = admin$('#create-unit-form');
  const button = admin$('#new-unit');
  if (!form || !button) return;
  form.hidden = !open;
  button.hidden = open;
  button.setAttribute('aria-expanded', String(open));
  if (open) {
    form.elements.namedItem('nome').focus();
  } else {
    form.reset();
    form.elements.namedItem('slug').dataset.customized = '';
    updateStoreUrlPreview();
  }
}

async function createUnit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (button.disabled) return;
  const cashier = readCashierSettings(form);
  if (cashier.enabled && !cashier.password) throw new Error('Defina a senha para ativar o caixa.');
  button.disabled = true;
  try {
    const result = await adminRequest('/api/admin/units', {
      method: 'POST',
      body: JSON.stringify({
        nome: adminFormValue(form, 'nome').trim(),
        slug: adminFormValue(form, 'slug').trim(),
      }),
    });
    showCreateUnitForm(false);
    let cashierError;
    if (cashier.enabled || cashier.password || CASHIER_PERMISSION_BOXES.some(([name]) => cashier[name])) {
      try {
        await writeCashierSettings(result.id, cashier);
      } catch (error) {
        cashierError = error;
      }
    }
    await refreshMenu();
    if (cashierError) {
      const details = admin$(`[data-unit-cashier="${CSS.escape(result.id)}"]`);
      if (details) details.open = true;
      showFeedback(`Loja criada, mas o acesso do caixa não foi salvo. Configure-o no cartão da loja. ${cashierError.message}`, true);
      return;
    }
    showFeedback(`Loja criada: ${window.location.origin}/${result.slug}`);
  } finally {
    button.disabled = false;
  }
}

async function deleteUnit(unitId) {
  const unit = adminState.units.find((item) => item.id === unitId);
  if (!unit) return;
  // Cardápio por loja: produtos marcados só para esta loja deixam de aparecer em qualquer cardápio.
  const onlyHere = adminState.products.filter((product) => Array.isArray(product.lojas)
    && product.lojas.length === 1 && product.lojas[0] === unit.id);
  const productsNote = onlyHere.length
    ? `\n\n⚠️ ${onlyHere.length} produto(s) aparecem só nesta loja e ficarão sem loja: ${onlyHere.slice(0, 5).map((product) => product.nome).join(', ')}${onlyHere.length > 5 ? '…' : ''}.`
    : '';
  const typedName = window.prompt(`Para confirmar a exclusão permanente, digite o nome exato da loja: "${unit.nome}"${productsNote}`);
  if (typedName === null) return;
  // Ignora espaços nas pontas e maiúsculas ("hauer" confirma "HAUER"), comuns no celular.
  if (typedName.trim().toLocaleLowerCase('pt-BR') !== unit.nome.trim().toLocaleLowerCase('pt-BR')) {
    showFeedback('O nome digitado não confere. A loja não foi apagada.', true);
    return;
  }
  const path = `/api/admin/units/${encodeURIComponent(unit.id)}`;
  let result;
  try {
    result = await adminRequest(path, { method: 'DELETE' });
  } catch (error) {
    // Loja com pedidos: o servidor informa quantos são; só apaga tudo com uma segunda confirmação.
    const orderCount = error.status === 409 ? Number(error.data?.orderCount || 0) : 0;
    if (!orderCount) throw error;
    const closedCount = Number(error.data?.closedOrderCount || 0);
    const closedNote = closedCount ? `, ${closedCount} deles já fechados no caixa` : '';
    const confirmed = await askConfirm(
      `A loja "${unit.nome}" tem ${orderCount} pedido(s)${closedNote}.\n\nApagar a loja E TODOS esses pedidos para sempre? O histórico deles some do painel e do banco; só fica nas planilhas de fechamento já baixadas e em backups feitos antes.\n\nSe quiser guardar, cancele e baixe um backup na aba Lojas e backup.`,
      { title: 'Apagar loja e pedidos', okLabel: 'Apagar tudo', danger: true },
    );
    if (!confirmed) {
      showFeedback('A loja não foi apagada.');
      return;
    }
    result = await adminRequest(`${path}?pedidos=apagar`, { method: 'DELETE' });
  }
  await refreshMenu();
  if (result?.deletedOrders) await refreshOrders().catch(() => {});
  showFeedback(result?.deletedOrders ? `Loja apagada, junto com ${result.deletedOrders} pedido(s).` : 'Loja apagada.');
}
