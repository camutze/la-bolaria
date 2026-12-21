// Painel · Google Drive e Agenda (aba Lojas e backup): conectar a conta, eventos automáticos das
// encomendas e backup no Drive. "Fazer backup agora" monta o ZIP aqui (buildBackupZip, em backup.js) e o
// envia direto ao Drive pela sessão que o Worker abre; o automático das 3h envia os dados e as fotos novas.

const GOOGLE_WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const GOOGLE_RETURN_MESSAGES = {
  conectado: ['Conta Google conectada: Drive e Agenda prontos.', false],
  parcial: ['Conta conectada, mas faltou marcar uma permissão (Drive ou Agenda). Conecte de novo e marque as duas caixas.', true],
  cancelado: ['A conexão com o Google foi cancelada.', true],
  expirado: ['O pedido de conexão expirou ou não é desta conta. Tente de novo.', true],
  'outra-conta': ['Use a mesma conta Google do login do painel.', true],
  'nao-configurado': ['Falta configurar o GOOGLE_CLIENT_SECRET no Worker.', true],
  erro: ['O Google não completou a conexão. Tente de novo.', true],
};

/** "?google=conectado" na volta do Google: lê, tira do endereço e devolve a chave do aviso. */
function readGoogleReturn() {
  const match = /[?&]google=([a-z-]+)/.exec(window.location?.search || '');
  if (!match || !GOOGLE_RETURN_MESSAGES[match[1]]) return '';
  try {
    window.history?.replaceState?.(null, '', `${window.location.pathname}${window.location.hash || '#lojas'}`);
  } catch {
    // Sem history: o parâmetro só fica no endereço.
  }
  return match[1];
}

function formatGoogleDate(timestamp) {
  if (!timestamp) return '';
  const parts = brasiliaParts(timestamp);
  return `${parts.day}/${parts.month}/${parts.year} às ${parts.hour}:${parts.minute}`;
}

function googleWeekdaysLabel(days) {
  if (!days.length) return 'Backup automático desligado.';
  if (days.length === 7) return 'Backup automático todos os dias, às 3h.';
  return `Backup automático ${days.length === 1 ? 'toda' : 'às'} ${days.map((day) => GOOGLE_WEEKDAYS[day].toLowerCase()).join(', ')}, às 3h (${days.length}× por semana).`;
}

function renderGoogleCard() {
  const box = admin$('#google-card');
  if (!box) return;
  const status = adminState.google;
  if (!status) {
    box.innerHTML = '<p class="text-sm text-bolaria-forest/60">Carregando…</p>';
    return;
  }
  if (!status.configured) {
    box.innerHTML = `
      <div class="rounded-2xl bg-bolaria-creamWarm p-4 text-sm">
        <p class="font-semibold">Ainda falta uma configuração no Google Cloud.</p>
        <p class="mt-1 text-bolaria-forest/75">Quem cuida do site precisa ativar as APIs do Drive e do Agenda e cadastrar a chave <code>GOOGLE_CLIENT_SECRET</code> no Worker (passo a passo em <code>docs/IMPLANTACAO.md</code>, "Google Drive e Agenda"). Depois disso, o botão "Conectar" aparece aqui.</p>
      </div>`;
    return;
  }
  if (!status.connected) {
    box.innerHTML = `
      <div class="flex flex-col gap-3 rounded-2xl bg-bolaria-cream p-4 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-sm text-bolaria-forest/75">Conecte a mesma conta Google do login. O site só enxerga os arquivos que ele mesmo cria no Drive e só mexe nos eventos das encomendas.</p>
        <button type="button" data-google-connect class="shrink-0 rounded-full bg-bolaria-olive px-5 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark">🔗 Conectar Google</button>
      </div>`;
    return;
  }
  const days = status.driveWeekdays || [];
  const missing = [!status.drive && 'Drive', !status.calendar && 'Agenda'].filter(Boolean);
  const warning = status.tokenError || (missing.length ? `Falta a permissão do ${missing.join(' e do ')}. Conecte de novo e marque todas as caixas.` : '');
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm">Conectado como <strong>${escapeAdminHtml(status.email)}</strong>
        <span class="google-chip ${status.drive ? '' : 'google-chip--off'}">📁 Drive</span>
        <span class="google-chip ${status.calendar ? '' : 'google-chip--off'}">📅 Agenda</span></p>
      <div class="flex gap-2">
        ${warning ? '<button type="button" data-google-connect class="rounded-full bg-bolaria-gold px-4 py-2 text-sm font-bold text-bolaria-oliveDark">Conectar de novo</button>' : ''}
        <button type="button" data-google-disconnect class="rounded-full border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Desconectar</button>
      </div>
    </div>
    ${warning ? `<p class="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800">⚠️ ${escapeAdminHtml(warning)}</p>` : ''}
    <div class="mt-4 grid gap-4 md:grid-cols-2">
      <div class="rounded-2xl bg-bolaria-cream p-4">
        <p class="font-semibold">📅 Google Agenda</p>
        <label class="mt-2 flex items-start gap-2 text-sm">
          <input type="checkbox" data-google-calendar ${status.calendarEnabled ? 'checked' : ''} ${status.calendar ? '' : 'disabled'} class="mt-0.5 h-4 w-4 accent-bolaria-olive" />
          <span>Criar o evento quando eu aprovar uma encomenda (e apagar se eu cancelar). Vai para a agenda principal da conta.</span>
        </label>
      </div>
      <div class="rounded-2xl bg-bolaria-cream p-4">
        <p class="font-semibold">📁 Backup no Google Drive</p>
        <p class="mt-1 text-xs text-bolaria-forest/70">"Fazer backup agora" envia o ZIP completo, o mesmo do "Exportar banco". O automático, às 3h, envia os dados e copia as fotos novas para a pasta "fotos". Ficam os 2 mais recentes de cada; os antigos vão para a lixeira do Drive. Para restaurar um automático, baixe a pasta inteira no Drive e importe o ZIP aqui embaixo.</p>
        <fieldset class="mt-3" ${status.drive ? '' : 'disabled'}>
          <legend class="sr-only">Dias do backup automático</legend>
          <div class="flex flex-wrap gap-1.5">${GOOGLE_WEEKDAYS.map((label, day) => `
            <label class="google-day"><input type="checkbox" data-google-day="${day}" ${days.includes(day) ? 'checked' : ''} class="sr-only" /><span>${label}</span></label>`).join('')}
          </div>
        </fieldset>
        <p class="mt-2 text-xs text-bolaria-forest/70" data-google-days-label>${escapeAdminHtml(googleWeekdaysLabel(days))}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" data-google-save-days class="rounded-full border border-bolaria-sage px-4 py-2 text-sm font-semibold hover:bg-white" ${status.drive ? '' : 'disabled'}>Salvar dias</button>
          <button type="button" data-google-backup-now class="rounded-full bg-bolaria-olive px-4 py-2 text-sm font-bold text-white hover:bg-bolaria-oliveDark disabled:opacity-60" ${status.drive ? '' : 'disabled'}>Fazer backup agora</button>
          ${status.driveFolderUrl ? `<a href="${escapeAdminHtml(status.driveFolderUrl)}" target="_blank" rel="noopener noreferrer" class="rounded-full px-3 py-2 text-sm font-semibold underline">Abrir pasta</a>` : ''}
        </div>
        <p class="mt-3 text-sm">${status.lastBackupAt
          ? `✅ Último backup: ${escapeAdminHtml(formatGoogleDate(status.lastBackupAt))} <span class="text-xs text-bolaria-forest/60">(${escapeAdminHtml(status.lastBackupName || '')})</span>`
          : 'Nenhum backup enviado ainda.'}</p>
        ${status.lastBackupError ? `<p class="mt-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">⚠️ Falhou em ${escapeAdminHtml(formatGoogleDate(status.lastBackupAttemptAt))}: ${escapeAdminHtml(status.lastBackupError)}</p>` : ''}
      </div>
    </div>`;
}

async function loadGoogleStatus() {
  adminState.google = await adminRequest('/api/admin/google');
  renderGoogleCard();
  renderSalesSheets(); // os botões do Google Planilhas na aba Vendas dependem da conexão
}

async function connectGoogle() {
  const { url } = await adminRequest('/api/admin/google/connect', { method: 'POST', body: '{}' });
  if (!/^https:\/\/accounts\.google\.com\//i.test(String(url || ''))) {
    throw new Error('Endereço de conexão do Google inválido.');
  }
  window.location.assign(url);
}

async function disconnectGoogle() {
  if (!window.confirm('Desconectar a conta Google?\n\nO backup automático e os eventos das encomendas param. Os arquivos que já estão no Drive e os eventos já criados continuam lá.')) return;
  await adminRequest('/api/admin/google', { method: 'DELETE' });
  showFeedback('Conta Google desconectada.');
  await loadGoogleStatus();
}

async function saveGoogleSettings(changes, message) {
  adminState.google = await adminRequest('/api/admin/google/settings', { method: 'PUT', body: JSON.stringify(changes) });
  renderGoogleCard();
  showFeedback(message);
}

function selectedGoogleDays() {
  return [...document.querySelectorAll('[data-google-day]')].filter((input) => input.checked).map((input) => Number(input.dataset.googleDay));
}

/** Envia os bytes para a sessão aberta pelo Worker (o endereço já autoriza o envio) e devolve o id do arquivo. */
async function uploadToDriveSession(uploadUrl, zip) {
  let response;
  try {
    response = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'application/zip' }, body: zip });
  } catch {
    throw new Error('A conexão caiu durante o envio ao Google Drive. Tente de novo.');
  }
  const file = await response.json().catch(() => null);
  if (!response.ok || !file?.id) throw new Error(`O Google Drive não recebeu o arquivo (${response.status}).`);
  return file.id;
}

async function backupToDriveNow(button) {
  button.disabled = true;
  button.textContent = 'Enviando…';
  try {
    const { zip, images } = await buildBackupZip();
    const size = `${(zip.byteLength / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    showFeedback(`Enviando ao Google Drive (${size})…`);
    const { uploadUrl } = await adminRequest('/api/admin/google/backup/start', { method: 'POST', body: JSON.stringify({ size: zip.byteLength }) });
    let fileId;
    try {
      fileId = await uploadToDriveSession(uploadUrl, zip);
    } catch (error) {
      await adminRequest('/api/admin/google/backup/finish', { method: 'POST', body: JSON.stringify({ error: error.message }) }).catch(() => {});
      throw error;
    }
    const result = await adminRequest('/api/admin/google/backup/finish', { method: 'POST', body: JSON.stringify({ fileId }) });
    adminState.google = result.status;
    renderGoogleCard();
    showFeedback(`Backup enviado ao Drive: ${result.name} (dados e ${images.length} fotos, ${size}).${result.trashed.length ? ` ${result.trashed.length} antigo(s) foram para a lixeira do Drive.` : ''}`);
  } catch (error) {
    await loadGoogleStatus().catch(() => {});
    throw error;
  }
}

async function retryOrderCalendar(button) {
  button.disabled = true;
  try {
    await adminRequest(`/api/admin/orders/${button.dataset.calendarRetry}/calendar`, { method: 'POST', body: '{}' });
    showFeedback('Evento salvo no Google Agenda.');
  } finally {
    await refreshOrders().catch(() => {});
  }
}

function setupGoogleCard() {
  const box = admin$('#google-card');
  if (!box) return;
  box.addEventListener('change', (event) => {
    if (event.target.matches('[data-google-day]')) {
      box.querySelector('[data-google-days-label]').textContent = googleWeekdaysLabel(selectedGoogleDays());
    } else if (event.target.matches('[data-google-calendar]')) {
      const enabled = event.target.checked;
      saveGoogleSettings({ calendarEnabled: enabled }, enabled ? 'As encomendas aprovadas vão para o Google Agenda.' : 'Eventos automáticos desligados.')
        .catch((error) => showFeedback(error.message, true));
    }
  });
  box.addEventListener('click', (event) => {
    const fail = (error) => showFeedback(error.message, true);
    if (event.target.closest('[data-google-connect]')) connectGoogle().catch(fail);
    else if (event.target.closest('[data-google-disconnect]')) disconnectGoogle().catch(fail);
    else if (event.target.closest('[data-google-save-days]')) {
      const days = selectedGoogleDays();
      saveGoogleSettings({ driveWeekdays: days }, googleWeekdaysLabel(days)).catch(fail);
    } else if (event.target.closest('[data-google-backup-now]')) {
      const button = event.target.closest('[data-google-backup-now]');
      backupToDriveNow(button).catch(fail);
    }
  });
  const returned = readGoogleReturn();
  if (returned) {
    const [message, isError] = GOOGLE_RETURN_MESSAGES[returned];
    showFeedback(message, isError);
  }
}
