// Painel · inicialização: login Google, sair e os listeners da página. Carregue por último.
/** Botão "Fechar a loja hoje" / "Reabrir hoje" (cartão da loja e aba Pedidos). */
function closeToday(button) {
  button.disabled = true;
  setUnitClosedToday(button.dataset.closeToday, button.dataset.closed === 'true')
    .then((message) => { if (message) showFeedback(message); })
    .catch((error) => showFeedback(error.message, true))
    .finally(() => { button.disabled = false; });
}

/** Botão "Fechar loja" / "Abrir loja" (fechamento manual que só reabre ao clicar em Abrir). */
function toggleManualClose(button) {
  button.disabled = true;
  setUnitManualClosed(button.dataset.manualClose, button.dataset.closed === 'true')
    .then((message) => { if (message) showFeedback(message); })
    .catch((error) => showFeedback(error.message, true))
    .finally(() => { button.disabled = false; });
}

document.addEventListener('DOMContentLoaded', async () => {
  if (!adminApiUrl) {
    showFeedback('O painel precisa do endereço do Worker em script/config.js antes do primeiro acesso.', true);
    return;
  }
  applyStoreLabel(readCachedStoreLabel());
  startStandbyWatch();
  window.addEventListener('beforeunload', handleAdminBeforeUnload);
  // Com sessão, o painel abre na tela de espera (menos quando chega pelo link de aprovação).
  // Na volta do Google (?google=…) também não: o aviso da conexão aparece direto.
  if (adminState.token && !adminState.approvalLinkOrderId && !/[?&]google=/.test(window.location.search || '')) showStandby();
  setupIconPicker();
  setupProfileUi();
  const newCashier = admin$('#new-unit-cashier');
  if (newCashier) newCashier.innerHTML = cashierSettingsFields({}, { creating: true });
  admin$('#product-form').addEventListener('submit', (event) => {
    saveProduct(event).catch((error) => showFeedback(error.message, true));
  });
  admin$('#category-form').addEventListener('submit', (event) => {
    addCategory(event).catch((error) => showFeedback(error.message, true));
  });
  setupNoticeForm();
  admin$('#new-unit').addEventListener('click', () => showCreateUnitForm(true));
  admin$('#cancel-new-unit').addEventListener('click', () => showCreateUnitForm(false));
  admin$('#create-unit-form').addEventListener('submit', (event) => {
    createUnit(event).catch((error) => showFeedback(error.message, true));
  });
  admin$('#export-backup').addEventListener('click', () => {
    exportBackup().catch((error) => showFeedback(error.message, true));
  });
  admin$('#import-backup-form').addEventListener('submit', (event) => {
    importBackup(event).catch((error) => showFeedback(error.message, true));
  });
  const storeNameInput = admin$('#create-unit-form').elements.namedItem('nome');
  const storeSlugInput = admin$('#create-unit-form').elements.namedItem('slug');
  storeNameInput.addEventListener('input', () => {
    if (!storeSlugInput.dataset.customized) storeSlugInput.value = makeStoreSlug(storeNameInput.value);
    updateStoreUrlPreview();
  });
  storeSlugInput.addEventListener('input', () => {
    storeSlugInput.dataset.customized = 'true';
    storeSlugInput.value = makeStoreSlug(storeSlugInput.value);
    updateStoreUrlPreview();
  });
  updateStoreUrlPreview();
  admin$('#unit-list').addEventListener('submit', (event) => {
    if (event.target.matches('[data-unit-form]')) {
      saveUnit(event).catch((error) => showFeedback(error.message, true));
    } else if (event.target.matches('[data-unit-agenda-form]')) {
      saveUnitAgenda(event).catch((error) => showFeedback(error.message, true));
    } else if (event.target.matches('[data-unit-cashier-form]')) {
      submitCashierSettings(event).catch((error) => showFeedback(error.message, true));
    }
  });
  // "toggle" não borbulha: escuta na captura para abrir a agenda de qualquer loja.
  // Editar um botão do Linktree (I16): o foco num campo de link abre a linha; com outra aberta, não.
  const linkEditControl = 'input:not([type="hidden"]), [data-open-icon-picker]';
  admin$('#unit-list').addEventListener('focusin', (event) => {
    if (!event.target.closest?.('[data-link-row]') || !event.target.matches?.(linkEditControl)) return;
    if (!linkEditFocus(event.target)) {
      event.target.blur();
      linkEdit?.row.querySelector(linkEditControl)?.focus({ preventScroll: true });
    }
  });
  // Enter salva e Esc cancela a linha aberta.
  admin$('#unit-list').addEventListener('keydown', (event) => {
    if (!linkEdit || !linkEdit.row.contains(event.target)) return;
    if (event.key === 'Enter' && event.target.matches('input')) {
      event.preventDefault();
      saveLinkEdit().catch((error) => showFeedback(error.message, true));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelLinkEdit();
    }
  });
  // Toque fora da linha aberta: o primeiro avisa, o segundo desfaz. Outra linha não ganha o foco.
  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('#icon-picker')) return;
    const result = linkEditPointer(event.target);
    if (result === 'armed' && event.target.closest?.('[data-link-row]') && event.target.closest?.(linkEditControl)) {
      event.preventDefault();
    }
    if (result === 'cancelled') showFeedback('Alteração do botão desfeita.');
  }, true);
  // Botão fixo sem link: a linha avisa que ele fica oculto no Linktree.
  admin$('#unit-list').addEventListener('input', (event) => {
    const note = event.target.closest?.('[data-link-order-item]')?.querySelector('[data-link-hidden-note]');
    if (note) note.hidden = Boolean(event.target.value.trim());
  });
  admin$('#unit-list').addEventListener('toggle', (event) => {
    if (event.target.matches?.('[data-unit-agenda]')) {
      loadUnitAgenda(event.target).catch((error) => showFeedback(error.message, true));
    } else if (event.target.matches?.('[data-unit-cashier]')) {
      loadCashierSettings(event.target).catch((error) => showFeedback(error.message, true));
    }
  }, true);
  setupCouponForm();
  setupPromotionForm();
  setupGoogleCard();
  setupSalesTab();
  setupManualOrder();
  setupCouriersUi();
  if (typeof setupMenuPrint === 'function') setupMenuPrint();
  if (typeof setupImageCropper === 'function') setupImageCropper();
  showAdminTab(adminTabFromHash(window.location.hash));
  window.addEventListener('hashchange', () => {
    const tab = showAdminTab(adminTabFromHash(window.location.hash));
    window.scrollTo({ top: 0 });
    // Usos e reservas mudam com os pedidos: a aba Cupons sempre abre atualizada.
    if (tab === 'cupons' && adminState.token) {
      loadCoupons().catch((error) => showFeedback(error.message, true));
      loadPromotions().catch((error) => showFeedback(error.message, true));
    }
    if (tab === 'vendas' && adminState.token) loadSalesReport().catch((error) => showFeedback(error.message, true));
    if (tab === 'lojas' && adminState.token && !isCashier() && typeof loadCouriers === 'function') {
      loadCouriers().catch((error) => showFeedback(error.message, true));
    }
  });
  admin$('#feedback').addEventListener('click', (event) => event.currentTarget.classList.add('hidden'));
  admin$('#unit-list').addEventListener('click', async (event) => {
    const agendaForm = event.target.closest('[data-unit-agenda-form]');
    if (agendaForm) {
      try {
        if (event.target.closest('[data-add-agenda-slot]')) addAgendaSlotRow(agendaForm);
        else if (event.target.closest('[data-remove-agenda-slot]')) event.target.closest('[data-agenda-slot]').remove();
        else if (event.target.closest('[data-add-blocked-date]')) addBlockedDate(agendaForm);
        else if (event.target.closest('[data-remove-blocked-date]')) event.target.closest('[data-blocked-date]').remove();
      } catch (error) {
        showFeedback(error.message, true);
      }
      return;
    }
    const closeTodayButton = event.target.closest('[data-close-today]');
    if (closeTodayButton) {
      closeToday(closeTodayButton);
      return;
    }
    const manualCloseButton = event.target.closest('[data-manual-close]');
    if (manualCloseButton) {
      toggleManualClose(manualCloseButton);
      return;
    }
    const deleteUnitButton = event.target.closest('[data-delete-unit]');
    if (deleteUnitButton) {
      deleteUnit(deleteUnitButton.dataset.deleteUnit).catch((error) => showFeedback(error.message, true));
      return;
    }

    // Editar um botão do Linktree (I16): "Salvar" e "Cancelar" da linha aberta.
    if (event.target.closest('[data-link-save]')) {
      saveLinkEdit().catch((error) => showFeedback(error.message, true));
      return;
    }
    if (event.target.closest('[data-link-cancel]')) {
      cancelLinkEdit();
      return;
    }

    const addButton = event.target.closest('[data-add-custom-link]');
    if (addButton) {
      if (linkEdit) return; // o clique fora já avisou a linha aberta
      const form = addButton.closest('[data-unit-form]');
      if (form.querySelectorAll('[data-custom-link]').length >= 20) {
        showFeedback('Cada loja pode ter até 20 botões personalizados.', true);
        return;
      }
      // Entra no fim da caixa "Botões do Linktree", já aberto; as setas mudam a posição.
      const list = form.querySelector('[data-link-order]');
      list.insertAdjacentHTML('beforeend', renderCustomLinkRow());
      window.lucide?.createIcons();
      startLinkEdit(list.lastElementChild, { isNew: true });
      list.lastElementChild.querySelector('[data-custom-link-title]').focus();
      return;
    }

    const removeButton = event.target.closest('[data-remove-custom-link]');
    if (removeButton) {
      const row = removeButton.closest('[data-custom-link]');
      if (linkEdit?.isNew && linkEdit.row === row) {
        cancelLinkEdit(); // botão novo, ainda não salvo: só sai
        return;
      }
      const title = row.querySelector('[data-custom-link-title]')?.value.trim() || 'este botão';
      if (!(await askConfirm(`Apagar o botão "${title}" do Linktree?`, { title: 'Apagar botão', okLabel: 'Apagar', danger: true }))) return;
      const form = row.closest('[data-unit-form]');
      if (linkEdit?.row === row) finishLinkEdit();
      row.remove();
      saveUnit({ target: form, preventDefault() {} }).catch((error) => showFeedback(error.message, true));
      return;
    }

    // Ordem dos botões no Linktree.
    const moveButton = event.target.closest('[data-move-link]');
    if (moveButton) {
      const item = moveButton.closest('[data-link-order-item]');
      const up = moveButton.dataset.moveLink === 'up';
      const sibling = up ? item.previousElementSibling : item.nextElementSibling;
      if (!sibling) return;
      if (up) item.parentElement.insertBefore(item, sibling);
      else item.parentElement.insertBefore(sibling, item);
      moveButton.focus();
    }
  });
  // "Fechar a loja hoje" e "Fechar loja" (permanente) também na aba Pedidos.
  admin$('#store-today')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-close-today]');
    if (button) {
      closeToday(button);
      return;
    }
    const manual = event.target.closest('[data-manual-close]');
    if (manual) toggleManualClose(manual);
  });
  admin$('#order-filters').addEventListener('click', (event) => {
    const button = event.target.closest('[data-order-view]');
    if (!button) return;
    refreshOrders(button.dataset.orderView).catch((error) => showFeedback(error.message, true));
  });
  admin$('#approved-order-banner')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-approved-dismiss]')) {
      hideApprovedOrderBanner();
      return;
    }
    const goto = event.target.closest('[data-approved-goto]');
    if (goto) {
      const targetView = goto.dataset.approvedGoto;
      const targetId = goto.dataset.approvedOrderId;
      hideApprovedOrderBanner();
      refreshOrders(targetView).then(() => highlightOrder(targetId)).catch((error) => showFeedback(error.message, true));
    }
  });
  setupCloseRegister();
  admin$('#order-sort').value = adminState.orderSort;
  admin$('#order-sort').addEventListener('change', (event) => {
    adminState.orderSort = event.target.value === 'newest' ? 'newest' : 'oldest';
    try {
      localStorage.setItem('labolaria-order-sort', adminState.orderSort);
    } catch {
      // Preferência apenas local; sem armazenamento, vale até recarregar.
    }
    renderOrders();
  });
  admin$('#order-status-filter').addEventListener('change', (event) => {
    adminState.orderStatusFilter = HISTORY_STATUS_FILTERS[event.target.value] ? event.target.value : 'all';
    renderOrders();
  });
  admin$('#refresh-orders').addEventListener('click', () => {
    refreshOrders().catch((error) => showFeedback(error.message, true));
  });
  admin$('#orders-list').addEventListener('toggle', (event) => {
    const details = event.target.closest?.('[data-order-details]');
    if (!details) return;
    if (details.open) adminState.openOrderMessages.add(details.dataset.orderDetails);
    else adminState.openOrderMessages.delete(details.dataset.orderDetails);
  }, true);
  admin$('#orders-list').addEventListener('click', async (event) => {
    const actionButton = event.target.closest('[data-order-action]');
    if (actionButton) {
      try {
        await performOrderAction(actionButton);
      } catch (error) {
        showFeedback(error.message, true);
      }
      return;
    }

    const progressButton = event.target.closest('[data-order-progress]');
    if (progressButton) {
      performOrderProgress(progressButton).catch((error) => showFeedback(error.message, true));
      return;
    }

    const calendarRetryButton = event.target.closest('[data-calendar-retry]');
    if (calendarRetryButton) {
      retryOrderCalendar(calendarRetryButton).catch((error) => showFeedback(error.message, true));
      return;
    }

    const receiptButton = event.target.closest('[data-order-receipt]');
    if (receiptButton) {
      try {
        await generateOrderReceiptLink(receiptButton);
      } catch (error) {
        showFeedback(error.message, true);
      }
      return;
    }

    const copyReceiptButton = event.target.closest('[data-copy-receipt-link]');
    if (copyReceiptButton) {
      try {
        const receiptLink = adminState.receiptLinks[copyReceiptButton.dataset.orderId];
        if (!receiptLink) throw new Error('Gere um link de PDF válido antes de copiá-lo.');
        if (!navigator.clipboard?.writeText) throw new Error('A cópia não está disponível neste navegador.');
        await navigator.clipboard.writeText(receiptLink.url);
        showFeedback('Link protegido do PDF copiado. Ele expira em 7 dias.');
      } catch (error) {
        showFeedback(error.message, true);
      }
      return;
    }

    const copyButton = event.target.closest('[data-copy-order-message]');
    if (copyButton) {
      try {
        const message = copyButton.closest('[data-order-row]').querySelector('[data-order-message]').value;
        if (!navigator.clipboard?.writeText) throw new Error('A cópia não está disponível neste navegador.');
        await navigator.clipboard.writeText(message);
        showFeedback('Mensagem copiada. Revise e envie manualmente pelo WhatsApp.');
      } catch (error) {
        showFeedback(error.message, true);
      }
    }
  });
  admin$('#scheduled-today-banner')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-active-orders]')) {
      refreshOrders('active').catch((error) => showFeedback(error.message, true));
    }
  });
  admin$('#logout').addEventListener('click', () => {
    exitPanel().catch((error) => showFeedback(`Não foi possível sair. ${error.message}`, true));
  });
  admin$('#go-product-form').addEventListener('click', () => {
    admin$('#product-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    admin$('#product-form').elements.namedItem('nome').focus({ preventScroll: true });
  });
  admin$('#product-search').addEventListener('input', (event) => {
    adminState.productQuery = event.target.value;
    renderProductList();
  });
  admin$('#product-search').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && event.target.value) {
      event.preventDefault();
      event.target.value = '';
      adminState.productQuery = '';
      renderProductList();
    } else if (event.key === 'Enter' && canDo('canEditProducts')) {
      // Enter com um único resultado abre a edição direto.
      event.preventDefault();
      const matches = filterProducts(adminState.products, adminState.productQuery, adminState.productCategoryFilter, adminState.productUnitFilter);
      if (matches.length === 1) editProduct(matches[0]);
    }
  });
  admin$('#product-category-filter').addEventListener('change', (event) => {
    adminState.productCategoryFilter = event.target.value;
    renderProductList();
  });
  admin$('#product-unit-filter').addEventListener('click', (event) => {
    const button = event.target.closest('[data-product-unit-filter]');
    if (button) selectProductUnitFilter(button.dataset.productUnitFilter);
  });
  admin$('#product-units').addEventListener('change', updateProductUnitsField);
  admin$('#add-size').addEventListener('click', () => {
    try { addSizeRows([{}]); } catch (error) { showFeedback(error.message, true); }
  });
  admin$('#add-default-sizes').addEventListener('click', () => {
    try { addSizeRows(DEFAULT_SIZE_NAMES.map((nome) => ({ nome }))); } catch (error) { showFeedback(error.message, true); }
  });
  admin$('#size-rows').addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove-size]');
    if (!remove) return;
    remove.closest('[data-size-row]').remove();
    updatePriceFieldForSizes();
    updateLeadTimeField();
  });
  admin$('#cancel-product-edit').addEventListener('click', resetProductForm);
  admin$('#remove-image').addEventListener('click', () => {
    adminState.imageKey = '';
    adminState.imageUrl = '';
    admin$('#product-form').elements.namedItem('image').value = '';
    resetImageCrop();
    admin$('#image-preview').classList.add('hidden');
  });
  admin$('#product-list').addEventListener('click', async (event) => {
    if (event.target.closest('[data-clear-product-filters]')) {
      adminState.productQuery = '';
      adminState.productCategoryFilter = '';
      adminState.productUnitFilter = '';
      adminState.productSoldOutOnly = false;
      adminState.productDisabledOnly = false;
      const search = admin$('#product-search');
      if (search) search.value = '';
      const cat = admin$('#product-category-filter');
      if (cat) cat.value = '';
      const sold = admin$('#product-soldout-only');
      if (sold) sold.checked = false;
      const off = admin$('#product-disabled-only');
      if (off) off.checked = false;
      renderProductUnitFilter();
      renderProductList();
      return;
    }
    const editButton = event.target.closest('[data-edit-product]');
    const deleteButton = event.target.closest('[data-delete-product]');
    try {
      if (editButton) {
        const product = adminState.products.find((item) => item.id === editButton.dataset.editProduct);
        if (product) editProduct(product);
      } else if (deleteButton && (await askConfirm('Excluir este produto e a foto associada?', { title: 'Excluir produto', okLabel: 'Excluir', danger: true }))) {
        await adminRequest(`/api/admin/products/${encodeURIComponent(deleteButton.dataset.deleteProduct)}`, { method: 'DELETE' });
        await refreshMenu();
        showFeedback('Produto excluído.');
      }
    } catch (error) {
      showFeedback(error.message, true);
    }
  });
  // Estoque e caixas "Sem controle" / "Somente agendado" / "Desativado" de cada item da lista: gravam na hora.
  admin$('#product-list').addEventListener('change', async (event) => {
    const input = event.target.closest?.('[data-stock-input]');
    const box = event.target.closest?.('[data-stock-flag]');
    try {
      const message = input ? await saveListStock(input) : box ? await saveStockFlag(box) : '';
      if (message) showFeedback(message);
    } catch (error) {
      if (box) box.checked = !box.checked;
      showFeedback(error.message, true);
    }
  });
  // Botões − e + do estoque: o campo muda na hora e grava depois de uma pausa sem cliques.
  admin$('#product-list').addEventListener('click', (event) => {
    const step = event.target.closest?.('[data-stock-step]');
    if (!step) return;
    stepListStock(step, (message, error) => showFeedback(error ? error.message : message, Boolean(error)));
  });
  // Enter no campo do estoque grava e passa para o próximo.
  admin$('#product-list').addEventListener('keydown', (event) => {
    const input = event.target.closest?.('[data-stock-input]');
    if (!input || event.key !== 'Enter') return;
    event.preventDefault();
    const fields = [...admin$('#product-list').querySelectorAll('[data-stock-input]')];
    const next = fields[fields.indexOf(input) + 1];
    input.blur();
    next?.focus();
    next?.select?.();
  });
  admin$('#product-soldout-only').addEventListener('change', (event) => {
    adminState.productSoldOutOnly = event.target.checked;
    if (event.target.checked && adminState.productDisabledOnly) {
      adminState.productDisabledOnly = false;
      const disabledBox = admin$('#product-disabled-only');
      if (disabledBox) disabledBox.checked = false;
    }
    renderProductList();
  });
  admin$('#product-disabled-only')?.addEventListener('change', (event) => {
    adminState.productDisabledOnly = event.target.checked;
    if (event.target.checked && adminState.productSoldOutOnly) {
      adminState.productSoldOutOnly = false;
      const soldOutBox = admin$('#product-soldout-only');
      if (soldOutBox) soldOutBox.checked = false;
    }
    renderProductList();
  });
  admin$('#category-list').addEventListener('change', (event) => {
    const counts = event.target.closest?.('[data-category-counts-cake]');
    if (counts) {
      saveCategoryCountsCake(counts).then((message) => showFeedback(message), (error) => showFeedback(error.message, true));
      return;
    }
    const box = event.target.closest?.('[data-category-needs-cake]');
    if (!box) return;
    saveCategoryNeedsCake(box).then((message) => showFeedback(message), (error) => showFeedback(error.message, true));
  });
  admin$('#category-list').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-delete-category]');
    if (!button || !(await askConfirm('Excluir esta categoria? Ela precisa estar sem produtos.', { title: 'Excluir categoria', okLabel: 'Excluir', danger: true }))) return;
    try {
      await adminRequest(`/api/admin/categories/${encodeURIComponent(button.dataset.deleteCategory)}`, { method: 'DELETE' });
      await refreshMenu();
      showFeedback('Categoria excluída.');
    } catch (error) {
      showFeedback(error.message, true);
    }
  });
  admin$('#product-form').elements.namedItem('sobEncomenda').addEventListener('change', (event) => {
    if (event.target.checked) {
      const form = admin$('#product-form');
      const untracked = form.elements.namedItem('semControle');
      if (untracked) untracked.checked = true;
      for (const box of admin$('#size-rows')?.querySelectorAll?.('[data-size-untracked]') || []) box.checked = true;
    }
    updateLeadTimeField();
  });
  admin$('#product-form').elements.namedItem('semValidade')?.addEventListener('change', () => updateExpiryField());
  admin$('#product-form').elements.namedItem('ehCombo')?.addEventListener('change', () => updateComboBuilder());
  admin$('#add-combo-item')?.addEventListener('click', () => {
    const container = admin$('#combo-item-rows');
    if (!container) return;
    if (!comboEligibleProducts().length) {
      showFeedback('Cadastre produtos antes de montar um combo.', true);
      return;
    }
    if (container.querySelectorAll('[data-combo-row]').length >= 12) {
      showFeedback('Um combo pode ter no máximo 12 itens.', true);
      return;
    }
    container.insertAdjacentHTML('beforeend', comboItemRowHtml());
    updateComboSumPreview();
  });
  admin$('#combo-item-rows')?.addEventListener('change', (event) => {
    const select = event.target.closest?.('[data-combo-product]');
    if (select) {
      const row = select.closest('[data-combo-row]');
      const variantSelect = row?.querySelector('[data-combo-variant]');
      if (variantSelect) {
        const opts = comboVariantOptionsHtml(select.value);
        variantSelect.innerHTML = opts;
        variantSelect.classList.toggle('hidden', !opts);
      }
    }
    updateComboSumPreview();
  });
  admin$('#combo-item-rows')?.addEventListener('click', (event) => {
    const remove = event.target.closest?.('[data-remove-combo-item]');
    if (!remove) return;
    remove.closest('[data-combo-row]')?.remove();
    updateComboSumPreview();
  });
  admin$('#size-rows').addEventListener('change', (event) => {
    const scheduled = event.target.closest?.('[data-size-scheduled]');
    if (scheduled) {
      if (scheduled.checked) {
        const untracked = scheduled.closest('[data-size-row]')?.querySelector?.('[data-size-untracked]');
        if (untracked) untracked.checked = true;
      }
      updateLeadTimeField();
    }
  });
  admin$('#product-form').elements.namedItem('image').addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;
    revokeProductPreviewUrl();
    const previewUrl = URL.createObjectURL(file);
    adminState.previewObjectUrl = previewUrl;
    startImageCropPreview(previewUrl);
  });

  if (adminState.token) {
    try {
      const session = await adminRequest('/api/admin/session');
      await loadSessionPanel(session);
    } catch (error) {
      if (error.status === 401) return; // adminRequest já está recarregando sem a sessão inválida
      if (adminState.token && !adminState.session) {
        hideStandby();
        showProfilePanel('Não foi possível verificar a sessão', `
          <p class="mt-3 text-sm">Verifique a conexão e tente novamente. Sua sessão continua guardada neste navegador.</p>
          <button id="retry-session" type="button" class="mt-4 ${PROFILE_BUTTON}">Tentar novamente</button>
        `);
        admin$('#retry-session').addEventListener('click', () => window.location.reload());
      }
      showFeedback(error.message, true);
    }
  }
  if (!adminState.token) {
    setAuthenticated(false);
    try {
      await initializeGoogleSignIn();
    } catch (error) {
      showFeedback(error.message, true);
    }
  }
});
