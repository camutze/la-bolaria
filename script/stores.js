const storesContainer = document.getElementById('store-list');

/**
 * Para onde voltar depois do login. O painel manda para cá com ?voltar=<endereço do painel>
 * (inclusive ?aprovar=<id>). Só aceita caminhos do próprio painel: nada de outro site.
 */
function adminReturnPath(search = window.location?.search || '') {
  const value = new URLSearchParams(search).get('voltar') || '';
  const isPanelPath = /^\/pages\/admin(?:\.html)?(?:[?#].*)?$/.test(value);
  return isPanelPath && !value.includes('//') && !value.includes('\\') ? value : '/pages/admin';
}

/** Com sessão salva, mostra o atalho para o painel; vindo do painel, explica por que entrar. */
function setupAdminAccess() {
  const returning = new URLSearchParams(window.location?.search || '').has('voltar');
  const hint = document.getElementById('admin-return-hint');
  if (hint && returning) hint.classList.remove('hidden');
  const openPanel = document.getElementById('open-admin-link');
  if (openPanel && localStorage.getItem('labolaria-admin-token')) {
    openPanel.href = adminReturnPath();
    openPanel.classList.remove('hidden');
    openPanel.classList.add('inline-flex');
  }
}

function showGoogleSignInFeedback(message) {
  const feedback = document.getElementById('google-signin-feedback');
  if (!feedback) return;
  feedback.textContent = message;
  feedback.classList.remove('hidden');
}

async function completeStoreGoogleSignIn(credential) {
  if (typeof credential !== 'string' || !credential) {
    throw new Error('O Google não retornou uma credencial válida.');
  }
  const apiUrl = (window.LABOLARIA_API_URL?.trim() || window.location.origin).replace(/\/+$/, '');
  const response = await fetch(`${apiUrl}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(`Resposta inválida do servidor (${response.status}).`);
  }
  if (!response.ok) throw new Error(result.error || `A autenticação falhou (${response.status}).`);
  if (typeof result.token !== 'string' || !result.token) {
    throw new Error('O servidor não retornou uma sessão administrativa válida.');
  }
  localStorage.setItem('labolaria-admin-token', result.token);
  window.location.assign(adminReturnPath());
}

async function initializeStoreGoogleSignIn() {
  const button = document.getElementById('google-signin-button');
  if (!button) return;
  try {
    const apiUrl = (window.LABOLARIA_API_URL?.trim() || window.location.origin).replace(/\/+$/, '');
    const configResponse = await fetch(`${apiUrl}/api/auth/google/config`);
    const config = await configResponse.json();
    if (!configResponse.ok) throw new Error(config.error || `O login Google não está disponível (${configResponse.status}).`);

    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Não foi possível carregar o login do Google.'));
      document.head.appendChild(script);
    });
    if (!window.google?.accounts?.id) throw new Error('O login do Google não ficou disponível.');
    window.google.accounts.id.initialize({
      client_id: config.clientId,
      callback: ({ credential }) => {
        completeStoreGoogleSignIn(credential).catch((error) => showGoogleSignInFeedback(error.message));
      },
      auto_select: false,
    });
    window.google.accounts.id.renderButton(button, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      width: Math.min(320, Math.max(200, button.clientWidth || 320)),
    });
  } catch (error) {
    console.error('Não foi possível inicializar o login do Google.', error);
    showGoogleSignInFeedback(error.message);
  }
}

function renderStores(units) {
  storesContainer.replaceChildren();
  const stores = units.filter((unit) => typeof unit.nome === 'string' && typeof unit.slug === 'string');
  if (!stores.length) {
    const empty = document.createElement('div');
    empty.className = 'rounded-3xl border border-dashed border-bolaria-sage/50 bg-white/75 px-6 py-9 text-center sm:col-span-2';
    const title = document.createElement('p');
    title.className = 'font-serif text-xl font-semibold text-bolaria-oliveDark';
    title.textContent = 'Em breve, uma loja pertinho de você';
    const message = document.createElement('p');
    message.className = 'mt-2 text-sm text-bolaria-forest/65';
    message.textContent = 'As lojas cadastradas aparecerão aqui para você escolher.';
    empty.append(title, message);
    storesContainer.appendChild(empty);
    return;
  }

  for (const unit of stores) {
    const link = document.createElement('a');
    link.href = `/${encodeURIComponent(unit.slug)}`;
    link.setAttribute('aria-label', `Visitar ${unit.nome}`);
    link.className = 'group flex min-h-24 items-center justify-between gap-4 rounded-3xl bg-white px-5 py-5 text-left shadow-sm ring-1 ring-bolaria-sage/20 transition hover:-translate-y-0.5 hover:bg-bolaria-sageLight hover:shadow-md focus:outline-none focus:ring-4 focus:ring-bolaria-sage/40';
    const copy = document.createElement('span');
    copy.className = 'flex min-w-0 flex-col';
    const name = document.createElement('span');
    name.className = 'truncate font-serif text-xl font-semibold text-bolaria-oliveDark sm:text-2xl';
    name.textContent = unit.nome;
    const label = document.createElement('span');
    label.className = 'mt-1 text-xs font-semibold uppercase tracking-[0.12em] text-bolaria-olive/75';
    label.textContent = 'Ver loja e cardápio';
    copy.append(name, label);
    const arrow = document.createElement('span');
    arrow.className = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bolaria-creamWarm text-lg text-bolaria-oliveDark transition group-hover:translate-x-0.5 group-hover:bg-bolaria-gold';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';
    link.append(copy, arrow);
    storesContainer.appendChild(link);
  }
}

async function loadStores() {
  const apiUrl = (window.LABOLARIA_API_URL?.trim() || window.location.origin).replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${apiUrl}/api/menu`, { signal: controller.signal });
    if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`);
    const menu = await response.json();
    renderStores(Array.isArray(menu.units) ? menu.units : []);
  } catch (error) {
    console.error('Não foi possível carregar as lojas.', error);
    const message = document.createElement('p');
    message.className = 'rounded-2xl bg-red-50 px-5 py-6 text-center text-sm text-red-800 ring-1 ring-red-200 sm:col-span-2';
    message.textContent = 'Não foi possível carregar as lojas. Tente novamente mais tarde.';
    storesContainer.replaceChildren(message);
  } finally {
    clearTimeout(timeout);
  }
}

document.getElementById('year').textContent = new Date().getFullYear();
setupAdminAccess();
loadStores();
initializeStoreGoogleSignIn();
