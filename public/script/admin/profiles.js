// A prova Google habilita somente a escolha do perfil ou a configuração do Authenticator.
// O token intermediário e os códigos de reserva nunca vão para o armazenamento do navegador.
let profileProof = null;
let googleSignIn;
let cashierScreenLock;
let requestingScreenLock = false;

async function handleGoogleCredential(credential) {
  if (typeof credential !== 'string' || !credential) {
    throw new Error('O Google não retornou uma credencial válida.');
  }
  const result = await adminRequest('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential }),
  });
  renderProfileChallenge(result);
}

function initializeGoogleSignIn() {
  googleSignIn ??= loadGoogleSignIn().catch((error) => {
    googleSignIn = null;
    throw error;
  });
  return googleSignIn;
}

async function loadGoogleSignIn() {
  const config = await adminRequest('/api/auth/google/config');
  adminRequest('/api/menu').then((menu) => applyStoreLabel(menu.units)).catch(() => {});
  if (!window.google?.accounts?.id) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Não foi possível carregar o login do Google.'));
      document.head.appendChild(script);
    });
  }
  if (!window.google?.accounts?.id) throw new Error('O login do Google não ficou disponível.');
  window.google.accounts.id.initialize({
    client_id: config.clientId,
    callback: ({ credential }) => {
      handleGoogleCredential(credential).catch((error) => showFeedback(error.message, true));
    },
    auto_select: false,
  });
  const button = admin$('#google-signin-button');
  window.google.accounts.id.renderButton(button, {
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    text: 'signin_with',
    width: Math.min(320, Math.max(200, button.clientWidth || 320)),
  });
}

const PROFILE_BUTTON = 'rounded-full bg-bolaria-olive px-4 py-2.5 font-semibold text-white hover:bg-bolaria-oliveDark disabled:opacity-50';
const PROFILE_SECONDARY = 'rounded-full border border-bolaria-sage px-4 py-2.5 text-sm font-semibold hover:bg-bolaria-sageLight disabled:opacity-50';
const PROFILE_FIELD = 'mt-1 block w-full rounded-xl border border-bolaria-sage/40 px-3 py-2.5 font-normal';

function showProfilePanel(title, contents, { focus = '#profile-title' } = {}) {
  const panel = admin$('#profile-panel');
  panel.innerHTML = `<h1 id="profile-title" tabindex="-1" class="font-serif text-3xl font-semibold">${title}</h1>${contents}`;
  setAuthPanel('profile-panel');
  hideStandby();
  panel.querySelector(focus)?.focus();
}

function profileBackButton(label = 'Voltar') {
  return `<button type="button" data-profile-back class="${PROFILE_SECONDARY}">${label}</button>`;
}

function profileForm(contents, submitLabel) {
  return `<form id="profile-form" class="mt-4 space-y-4">
    ${contents}
    <div class="flex flex-wrap gap-2">
      <button type="submit" class="${PROFILE_BUTTON}">${submitLabel}</button>
      ${profileBackButton()}
    </div>
  </form>`;
}

function authCodeInput({ setup = false } = {}) {
  return `<label class="block text-sm font-semibold">${setup ? 'Código de 6 dígitos' : 'Código do Authenticator ou código de reserva'}
    <input name="code" type="text" ${setup ? 'inputmode="numeric" pattern="[0-9]{6}" maxlength="6"' : 'maxlength="20"'}
      autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required class="${PROFILE_FIELD}" />
  </label>`;
}

function authenticatorQr(uri) {
  // A URI só é codificada localmente. Nenhuma chave passa por um serviço de QR Code.
  const qr = window.qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  return qr.createSvgTag({ scalable: true, title: 'Código QR do Google Authenticator' });
}

function renderProfileChallenge(result, { replacing = false } = {}) {
  if (!result.token || !['totp_setup', 'profile_select'].includes(result.stage)) {
    throw new Error('Não foi possível iniciar a seleção de perfil.');
  }
  profileProof = { ...result, replacing };
  if (result.stage === 'totp_setup') {
    const qr = window.qrcode && result.uri ? authenticatorQr(result.uri) : '';
    showProfilePanel('Configurar Google Authenticator', `
      <p class="mt-3 text-sm">Leia o QR Code no app ou adicione a chave manualmente. Depois, digite o código mostrado no app.</p>
      ${qr ? `<div class="mx-auto mt-3 w-48">${qr}</div>` : ''}
      <p class="mt-3 text-sm">Chave manual: <code class="select-all break-all font-semibold">${escapeAdminHtml(result.secret)}</code></p>
      ${profileForm(authCodeInput({ setup: true }), 'Confirmar código')}
    `, { focus: '#profile-title' });
    admin$('#profile-form').addEventListener('submit', (event) => submitProfileForm(event, '/api/auth/totp/confirm', ['code']));
  } else {
    showProfileOptions();
  }
}

function showProfileOptions() {
  const units = profileProof.units || [];
  const activeRole = profileProof.replacing ? adminState.session?.role : '';
  const activeUnit = profileProof.replacing && activeRole === 'cashier' ? adminState.session?.unitId : '';
  const currentBadge = '<span class="ml-2 inline-block rounded-full bg-bolaria-gold/40 px-2 py-0.5 text-[11px] font-bold text-bolaria-oliveDark">Atual</span>';
  showProfilePanel('Quem está acessando?', `
    <div class="mt-4 grid gap-2 sm:grid-cols-2">
      <button type="button" data-super-profile class="${PROFILE_SECONDARY} text-left">👑 Super Admin${activeRole === 'admin' ? currentBadge : ''}</button>
      ${units.map((unit, index) => `<button type="button" data-cashier-profile="${index}" ${unit.cashierEnabled ? '' : 'disabled'}
        class="rounded-xl border border-bolaria-sage/40 px-4 py-3 text-left font-semibold hover:bg-bolaria-sageLight disabled:opacity-50">
        🧾 Caixa · ${escapeAdminHtml(unit.nome)}${activeUnit === unit.id ? currentBadge : ''}
        ${unit.cashierEnabled ? '' : '<span class="block text-xs font-normal">Caixa sem senha configurada</span>'}
      </button>`).join('')}
    </div>
    <div class="mt-4">${profileBackButton(profileProof.replacing ? 'Voltar ao painel' : 'Voltar ao Google')}</div>
  `);
}

function showProfileSecretForm(unit) {
  const cashier = Boolean(unit);
  showProfilePanel(cashier ? `Caixa · ${escapeAdminHtml(unit.nome)}` : 'Super Admin', profileForm(
    cashier ? `<label class="block text-sm font-semibold">Senha da loja
      <input name="password" type="password" autocomplete="current-password" maxlength="128" required class="${PROFILE_FIELD}" />
    </label>` : authCodeInput(),
    'Entrar',
  ), { focus: 'input' });
  admin$('#profile-form').addEventListener('submit', (event) => submitProfileForm(
    event, cashier ? '/api/auth/cashier/login' : '/api/auth/totp/login',
    cashier ? ['password'] : ['code'], cashier ? { unitId: unit.id } : {},
  ));
}

async function submitProfileForm(event, path, names, values = {}) {
  event.preventDefault();
  const form = event.currentTarget;
  const controls = [...form.querySelectorAll('button')];
  if (controls.some((button) => button.disabled)) return;
  controls.forEach((button) => { button.disabled = true; });
  try {
    const result = await adminRequest(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${profileProof.token}` },
      body: JSON.stringify({ ...values, ...Object.fromEntries(names.map((name) => [name, adminFormValue(form, name)])) }),
    });
    if (Array.isArray(result.recoveryCodes) && result.recoveryCodes.length) showRecoveryCodes(result);
    else await enterProfile(result);
  } catch (error) {
    showFeedback(error.message, true);
  } finally {
    controls.forEach((button) => { button.disabled = false; });
  }
}

function showRecoveryCodes({ recoveryCodes, ...session }) {
  profileProof = null;
  showProfilePanel('Códigos de reserva', `
    <p class="mt-3 text-sm">Guarde estes códigos em um lugar seguro. Cada um pode ser usado uma vez e esta é a única vez que eles aparecem.</p>
    <ul class="mt-3 grid gap-2 rounded-xl bg-bolaria-cream p-4 font-mono text-sm sm:grid-cols-2">
      ${recoveryCodes.map((code) => `<li class="select-all">${escapeAdminHtml(code)}</li>`).join('')}
    </ul>
    <button id="copy-recovery-codes" type="button" class="mt-3 ${PROFILE_SECONDARY}">Copiar códigos</button>
    <form id="profile-recovery-form" class="mt-4 space-y-3">
      <label class="flex items-center gap-2 text-sm"><input type="checkbox" required /> Já guardei os códigos de reserva</label>
      <button type="submit" class="${PROFILE_BUTTON}">Abrir painel</button>
    </form>
  `);
  admin$('#copy-recovery-codes').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      showFeedback('Códigos copiados. Guarde-os em um lugar seguro.');
    } catch {
      showFeedback('Não foi possível copiar. Selecione os códigos e copie manualmente.', true);
    }
  });
  admin$('#profile-recovery-form').addEventListener('submit', (event) => {
    event.preventDefault();
    enterProfile(session).catch((error) => showFeedback(error.message, true));
  });
}

async function enterProfile(result) {
  if (!result.token || !['admin', 'cashier'].includes(result.role)) throw new Error('Sessão inválida. Entre novamente.');
  const previousToken = adminState.token;
  profileProof = null;
  admin$('#profile-panel').replaceChildren();
  stopOrderAlerts();
  cashierScreenLock?.release().catch(() => {});
  cashierScreenLock = null;
  adminState.token = result.token;
  localStorage.setItem('labolaria-admin-token', result.token);
  if (previousToken && previousToken !== result.token && typeof fetch === 'function') {
    fetch(adminUrl('/api/admin/logout'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${previousToken}` },
    }).catch(() => {});
  }
  await loadSessionPanel(result);
}

/** Abre a seleção de perfis usando a sessão atual, sem deslogar do Google. */
async function startProfileSwitch() {
  const result = await adminRequest('/api/admin/switch-profile', { method: 'POST' });
  renderProfileChallenge(result, { replacing: true });
}

async function loadSessionPanel(session) {
  adminState.session = session;
  setAuthenticated(true);
  showAdminTab(adminTabFromHash(window.location.hash));
  requestCashierWakeLock();
  await refreshMenu().catch((error) => showFeedback(error.message, true));
  if (!isCashier()) {
    loadNotice().catch((error) => showFeedback(error.message, true));
    loadCoupons().catch((error) => showFeedback(error.message, true));
    loadPromotions().catch((error) => showFeedback(error.message, true));
    loadGoogleStatus().catch((error) => showFeedback(error.message, true));
    if (typeof loadCouriers === 'function') loadCouriers().catch((error) => showFeedback(error.message, true));
  }
  // Vendas: Super Admin, ou Caixa com "Ver Mais vendidos desta loja" (o Worker filtra na loja dele).
  if (adminTabFromHash(window.location.hash) === 'vendas') loadSalesReport().catch((error) => showFeedback(error.message, true));
  await refreshOrders();
  startOrderAlerts();
  loadClosingStatus().catch(() => {});
  await handleApprovalLink();
}

async function requestCashierWakeLock() {
  if (!isCashier() || !adminState.token || document.hidden || requestingScreenLock
    || (cashierScreenLock && !cashierScreenLock.released)) return;
  const token = adminState.token;
  requestingScreenLock = true;
  try {
    const lock = await globalThis.navigator?.wakeLock?.request('screen');
    if (token !== adminState.token) await lock?.release();
    else cashierScreenLock = lock;
  } catch {
    // Sem suporte ou permissão, o caixa continua funcionando.
  } finally {
    requestingScreenLock = false;
  }
}

function clearAdminSession() {
  // Uma aba antiga revogada não deve apagar a sessão nova aberta em outra aba.
  if (localStorage.getItem('labolaria-admin-token') === adminState.token) localStorage.removeItem('labolaria-admin-token');
  adminState.token = '';
  adminState.session = null;
  stopOrderAlerts();
  cashierScreenLock?.release().catch(() => {});
  cashierScreenLock = null;
}

/** "Sair": encerra também no servidor. Trocar de perfil recarrega sem perder ?aprovar. */
async function logoutAdmin({ switchProfile = false } = {}) {
  if (adminState.token) {
    try {
      await adminRequest('/api/admin/logout', { method: 'POST' });
    } catch (error) {
      if ((switchProfile || isCashier()) && error.status !== 401) throw error;
      console.warn('Não foi possível encerrar a sessão no servidor.', error);
    }
  }
  clearAdminSession();
  window.google?.accounts?.id?.disableAutoSelect();
  setAuthenticated(false);
  if (typeof allowNextUnload === 'function') allowNextUnload();
  if (switchProfile) window.location.reload();
  else {
    showFeedback('Você saiu do painel.');
    window.location.assign('/');
  }
}

/** Carrega e renderiza as últimas 50 tentativas de acesso (somente Super Admin, I44). */
async function loadAuthLogs() {
  const list = admin$('#auth-logs-list');
  if (!list || isCashier()) return;
  list.innerHTML = '<div class="space-y-2" aria-busy="true"><div class="skeleton h-14 w-full rounded-xl"></div><div class="skeleton h-14 w-full rounded-xl"></div><div class="skeleton h-14 w-full rounded-xl"></div></div>';
  try {
    const { logs = [] } = await adminRequest('/api/admin/auth-logs');
    if (!logs.length) {
      list.innerHTML = '<p class="text-bolaria-forest/60">Nenhuma tentativa registrada ainda.</p>';
      return;
    }
    const fmt = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    const eventLabel = (log) => (log.event === 'admin' ? '👑 Super Admin'
      : log.event === 'cashier' ? `🧾 Caixa${log.unitName ? ` · ${log.unitName}` : ''}`
        : '🔑 Google');
    const badgeClass = (outcome) => (outcome === 'ok'
      ? 'bg-bolaria-sageLight text-bolaria-oliveDark'
      : outcome === 'blocked'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-red-100 text-red-800');
    const badgeText = (outcome) => (outcome === 'ok' ? '✅ Entrou' : outcome === 'blocked' ? '⛔ Bloqueado' : '❌ Negado');
    list.innerHTML = logs.map((log) => `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bolaria-cream px-3 py-2">
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-bolaria-forest">
            <span class="mr-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${badgeClass(log.outcome)}">${badgeText(log.outcome)}</span>
            ${escapeAdminHtml(eventLabel(log))}
            ${log.actor ? `<span class="font-normal text-bolaria-forest/70">· ${escapeAdminHtml(log.actor)}</span>` : ''}
          </p>
          <p class="mt-0.5 text-bolaria-forest/70">${escapeAdminHtml(log.detail || '')}${log.ipMasked ? ` · IP ${escapeAdminHtml(log.ipMasked)}` : ''}</p>
          ${log.userAgent ? `<p class="truncate text-[11px] text-bolaria-forest/55">${escapeAdminHtml(log.userAgent)}</p>` : ''}
        </div>
        <span class="shrink-0 font-mono text-[11px] text-bolaria-forest/70">${escapeAdminHtml(fmt.format(new Date(log.createdAt)))}</span>
      </div>`).join('');
  } catch (error) {
    list.innerHTML = `<p class="text-red-700">${escapeAdminHtml(error.message)}</p>`;
  }
}

function setupProfileUi() {
  document.addEventListener('visibilitychange', requestCashierWakeLock);
  window.addEventListener('storage', (event) => {
    if (event.key === 'labolaria-admin-token' && (event.newValue || '') !== adminState.token) {
      if (typeof allowNextUnload === 'function') allowNextUnload();
      window.location.reload();
    }
  });
  admin$('#switch-profile')?.addEventListener('click', () => {
    exitPanel({ switchProfile: true }).catch((error) => showFeedback(error.message, true));
  });
  admin$('#auth-logs-section')?.addEventListener('toggle', (event) => {
    if (event.currentTarget.open) loadAuthLogs();
  });
  admin$('#refresh-auth-logs')?.addEventListener('click', () => { loadAuthLogs(); });
  admin$('#profile-panel')?.addEventListener('click', (event) => {
    if (!profileProof) return;
    if (event.target.closest('[data-profile-back]')) {
      if (profileProof.stage === 'profile_select' && admin$('#profile-form')) {
        showProfileOptions();
      } else {
        const replacing = profileProof.replacing;
        profileProof = null;
        admin$('#profile-panel').replaceChildren();
        setAuthPanel(replacing ? 'admin-panel' : 'login-panel');
      }
      return;
    }
    const cashier = event.target.closest('[data-cashier-profile]');
    if (cashier && !cashier.disabled) showProfileSecretForm(profileProof.units[Number(cashier.dataset.cashierProfile)]);
    else if (event.target.closest('[data-super-profile]')) showProfileSecretForm();
  });
  admin$('#totp-reset-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const result = await adminRequest('/api/admin/totp/reset', {
        method: 'POST', body: JSON.stringify({ code: adminFormValue(form, 'code') }),
      });
      form.reset();
      renderProfileChallenge(result, { replacing: true });
    } catch (error) {
      showFeedback(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}
