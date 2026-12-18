function iconChoicePreview(name) {
  const known = Object.hasOwn(ICON_CHOICES, name);
  const icon = known ? name : 'shapes';
  const label = known ? ICON_CHOICES[name] : `Outro (${escapeAdminHtml(name)})`;
  return `<i data-lucide="${icon}" class="h-4 w-4 shrink-0" aria-hidden="true"></i><span>${label}</span>`;
}

// O campo imediatamente anterior guarda o nome Lucide que o formulário já envia.
function syncIconChoice(trigger) {
  trigger.innerHTML = `<span class="sr-only">Ícone: </span>${iconChoicePreview(trigger.previousElementSibling.value)}`;
  window.lucide?.createIcons();
}

function setupIconPicker() {
  const dialog = admin$('#icon-picker');
  if (!dialog) return;
  const search = dialog.querySelector('#icon-search');
  const options = dialog.querySelector('#icon-options');
  const empty = dialog.querySelector('#icon-empty');
  let trigger;

  function renderChoices() {
    const query = normalizeText(search.value);
    const choices = Object.entries(ICON_CHOICES).filter(([name, label]) =>
      normalizeText(label).includes(query) || name.includes(query));
    options.innerHTML = choices.map(([name]) => `
      <button type="button" data-pick-icon="${name}" aria-pressed="${name === trigger.previousElementSibling.value}"
        class="flex flex-col items-center justify-center gap-1 rounded-xl border border-bolaria-sage/40 p-2 text-center text-xs hover:bg-bolaria-sageLight aria-pressed:bg-bolaria-sageLight aria-pressed:border-bolaria-olive">
        ${iconChoicePreview(name)}
      </button>`).join('');
    empty.hidden = choices.length > 0;
    window.lucide?.createIcons();
  }

  window.lucide?.createIcons();
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-open-icon-picker]');
    if (!button || dialog.open || !linkEditFocus(button)) return;
    trigger = button;
    search.value = '';
    renderChoices();
    dialog.showModal();
  });
  search.addEventListener('input', renderChoices);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // No campo de busca, Esc pode limpar o texto em vez de fechar a janela.
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-close-icon-picker]')) {
      dialog.close();
      return;
    }
    const choice = event.target.closest('[data-pick-icon]');
    if (!choice) return;
    trigger.previousElementSibling.value = choice.dataset.pickIcon;
    syncIconChoice(trigger);
    dialog.close();
  });
}
