// Painel · núcleo: estado, API autenticada, feedback e utilidades. Carregue antes dos outros scripts do painel.
const adminApiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '') || '';

// Link enviado na mensagem do cliente: /pages/admin?aprovar=<id do pedido>.
function readApprovalLinkOrderId(search = '') {
  if (!search) return '';
  const orderId = new URLSearchParams(search).get('aprovar') || '';
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(orderId) ? orderId.toLowerCase() : '';
}

function readStoredOrderSort() {
  try {
    return globalThis.localStorage?.getItem('labolaria-order-sort') === 'newest' ? 'newest' : 'oldest';
  } catch {
    return 'oldest';
  }
}

function readStoredAdminToken() {
  try {
    return globalThis.localStorage?.getItem('labolaria-admin-token') || '';
  } catch {
    return '';
  }
}

const adminState = {
  token: readStoredAdminToken(),
  session: null,
  categories: [],
  products: [],
  units: [],
  orders: [],
  orderView: 'pending',
  orderSort: readStoredOrderSort(),
  // Filtro do Histórico por situação: all | approved | cancelled | rejected.
  orderStatusFilter: 'all',
  orderCounts: { pending: 0, active: 0, deliveries: 0, scheduled: 0 },
  scheduledToday: [],
  couriers: [],
  deliveryUnitFilter: '',
  coupons: [],
  editingCouponId: '',
  promotions: [],
  editingPromotionId: '',
  promotionProductIds: new Set(), // produtos marcados no formulário de desconto
  promotionProductQuery: '',
  approvalLinkOrderId: readApprovalLinkOrderId(window.location?.search),
  receiptLinks: {},
  // Prazo da baixa automática (o Worker manda junto com a lista de pedidos).
  autoCompleteMs: 4 * 60 * 60 * 1000,
  // Pedidos com a "Mensagem de aprovação" aberta: renderOrders mantém abertos ao redesenhar.
  openOrderMessages: new Set(),
  editingProductId: '',
  productQuery: '',
  productCategoryFilter: '',
  productUnitFilter: '', // loja escolhida nos botões da lista de produtos ('' = todas)
  productSoldOutOnly: false, // "Só os esgotados" na lista de produtos (I13)
  productDisabledOnly: false, // "Só os desativados" na lista de produtos
  imageKey: '',
  imageUrl: '',
};

const admin$ = (selector) => document.querySelector(selector);

const adminFormValue = (form, name) => form.elements.namedItem(name).value;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const MAX_PRODUCT_SIZES = 10;

const DEFAULT_SIZE_NAMES = ['Baby', 'Médio', 'Grande'];

const UNIT_LINK_FIELDS = [
  { name: 'whatsapp', label: 'WhatsApp', type: 'tel', icon: 'whatsapp', placeholder: '(41) 90000-0000' },
  { name: 'locationUrl', linkKey: 'location', label: 'Localização', type: 'url', icon: 'google-maps', placeholder: 'Link do Google Maps' },
  { name: 'delivery99Url', linkKey: '99', label: '99', type: 'url', icon: '99', placeholder: 'Link da loja na 99' },
  { name: 'ifoodUrl', linkKey: 'ifood', label: 'iFood', type: 'url', icon: 'ifood', placeholder: 'Link da loja no iFood' },
  { name: 'yoogaUrl', linkKey: 'yooga', label: 'Yooga', type: 'url', icon: 'yooga', placeholder: 'Link da loja no Yooga' },
  { name: 'instagramUrl', linkKey: 'instagram', label: 'Instagram', type: 'url', icon: 'instagram', placeholder: 'Link do Instagram' },
  { name: 'facebookUrl', linkKey: 'facebook', label: 'Facebook', type: 'url', icon: 'facebook', placeholder: 'Link do Facebook' },
  { name: 'reviewUrl', linkKey: 'review', label: 'Avaliação no Google', type: 'url', icon: 'review', placeholder: 'https://g.page/r/…/review (Perfil da Empresa > Pedir avaliações)' },
];

// Botões fixos do Linktree, na ordem padrão (a mesma de linkList em links.js), com a chave de units.link_order.
const LINKTREE_BUTTONS = [
  { key: 'menu', label: '🛒 Cardápio' },
  { key: 'location', label: '📍 Localização' },
  { key: '99', label: '🛵 99' },
  { key: 'ifood', label: '🛵 iFood' },
  { key: 'yooga', label: '🛍️ Yooga' },
  { key: 'instagram', label: '📸 Instagram' },
  { key: 'facebook', label: '👍 Facebook' },
  { key: 'review', label: '⭐ Avaliação no Google' },
];

/** Ordem inicial da lista do painel: a salva e, depois, o que faltar na ordem padrão (como orderLinks em links.js). */
function initialLinkOrder(unit) {
  const customCount = Array.isArray(unit.customLinks) ? unit.customLinks.length : 0;
  const defaults = [...LINKTREE_BUTTONS.map((button) => button.key), ...Array.from({ length: customCount }, (_, i) => `custom-${i}`)];
  const valid = new Set(defaults);
  const saved = (Array.isArray(unit.linkOrder) ? unit.linkOrder : []).filter((key, index, list) => valid.has(key) && list.indexOf(key) === index);
  return [...saved, ...defaults.filter((key) => !saved.includes(key))];
}

const UNIT_LINK_ICONS = {
  whatsapp: '<svg viewBox="0 0 24 24" class="h-6 w-6" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#25D366"/><path d="M7.2 5.4 9 5.2c.4 0 .7.2.8.6l.5 1.8c.1.3 0 .6-.2.9L9 9.6a9 9 0 0 0 5.4 5.4l1.1-1.1c.2-.2.6-.3.9-.2l1.8.5c.4.1.6.4.6.8l-.2 1.8c0 .5-.4.8-.9.8A12 12 0 0 1 6.4 6.3c0-.5.3-.9.8-.9Z" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"/></svg>',
  'google-maps': '<svg viewBox="0 0 92.3 132.3" class="h-6 w-auto" aria-hidden="true"><path fill="#1a73e8" d="M60.2 2.2C55.8.8 51 0 46.1 0 32 0 19.3 6.4 10.8 16.5l21.8 18.3L60.2 2.2z"/><path fill="#ea4335" d="M10.8 16.5C4.1 24.5 0 34.9 0 46.1c0 8.7 1.7 15.7 4.6 22l28-33.3-21.8-18.3z"/><path fill="#4285f4" d="M46.2 28.5c9.8 0 17.7 7.9 17.7 17.7 0 4.3-1.6 8.3-4.2 11.4 0 0 13.9-16.6 27.5-32.7-5.6-10.8-15.3-19-27-22.7L32.6 34.8c3.3-3.8 8.1-6.3 13.6-6.3"/><path fill="#fbbc04" d="M46.2 63.8c-9.8 0-17.7-7.9-17.7-17.7 0-4.3 1.5-8.3 4.1-11.3l-28 33.3c4.8 10.6 12.8 19.2 21 29.9l34.1-40.5c-3.3 3.9-8.1 6.3-13.5 6.3"/><path fill="#34a853" d="M59.1 109.2c15.4-24.1 33.3-35 33.3-63 0-7.7-1.9-14.9-5.2-21.3L25.6 98c2.6 3.4 5.3 7.3 7.9 11.3 9.4 14.5 6.8 23.1 12.8 23.1s3.4-8.7 12.8-23.2"/></svg>',
  '99': '<svg viewBox="0 0 24 24" class="h-full w-full" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FFDD00"/><text x="12" y="16.1" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="11.5" letter-spacing="-.6" fill="#1A1A1A">99</text></svg>',
  ifood: '<svg viewBox="0 0 24 24" class="h-full w-full" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#EA1D2C"/><path transform="translate(5 5.2) scale(.5833)" fill="#fff" d="M8.428 1.67c-4.65 0-7.184 4.149-7.184 6.998 0 2.294 2.2 3.299 4.25 3.299l-.006-.006c4.244 0 7.184-3.854 7.184-6.998 0-2.29-2.175-3.293-4.244-3.293zm11.328 0c-4.65 0-7.184 4.149-7.184 6.998 0 2.294 2.2 3.299 4.25 3.299l-.006-.006C21.061 11.96 24 8.107 24 4.963c0-2.29-2.18-3.293-4.244-3.293zM14.172 14.52l2.435 1.834c-2.17 2.07-6.124 3.525-9.353 3.17A8.913 8.913 0 01.23 14.541H0a9.598 9.598 0 008.828 7.758c3.814.24 7.323-.905 9.947-3.13l-.004.007 1.08 2.988 1.555-7.623-7.234-.02Z"/></svg>',
  yooga: '<span class="text-[11px] font-black text-[#6953A6]">Yooga</span>',
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="h-5 w-5" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor"/></svg>',
  facebook: '<svg viewBox="0 0 24 24" fill="currentColor" class="h-5 w-5" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5h1.7V3.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3V10H7.3v3h2.8v8h3.4z"/></svg>',
  review: '<svg viewBox="0 0 24 24" fill="#E3B45A" stroke="#916E2A" stroke-width="1.2" stroke-linejoin="round" class="h-5 w-5" aria-hidden="true"><path d="M12 2.8l2.8 5.7 6.3.9-4.55 4.43 1.07 6.27L12 17.15l-5.62 2.95 1.07-6.27L2.9 9.4l6.3-.9z"/></svg>',
};

let feedbackTimer = null;

/**
 * Aviso flutuante no topo da tela, visível em qualquer ponto da rolagem (antes ficava só no
 * topo da página e passava despercebido, como no "Apagar loja" recusado). Some sozinho:
 * 6 s para confirmações, 12 s para erros; tocar nele fecha.
 */
function showFeedback(message, isError = false) {
  const feedback = admin$('#feedback');
  feedback.textContent = message;
  feedback.setAttribute('role', isError ? 'alert' : 'status');
  feedback.className = `fixed inset-x-4 top-4 z-50 mx-auto max-w-xl cursor-pointer rounded-2xl px-4 py-3 text-sm font-medium shadow-lg ring-1 ${isError ? 'bg-red-50 text-red-800 ring-red-200' : 'bg-bolaria-sageLight text-bolaria-forest ring-bolaria-sage/40'}`;
  if (feedbackTimer) globalThis.clearTimeout?.(feedbackTimer);
  feedbackTimer = globalThis.setTimeout?.(() => feedback.classList.add('hidden'), isError ? 12000 : 6000) ?? null;
}

/** Texto para comparar e buscar: sem acentos, em minúsculas, com os espaços simplificados ("Médio " = "medio"). */
function normalizeText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function escapeAdminHtml(value) {
  const element = document.createElement('span');
  element.textContent = value ?? '';
  return element.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

/** Confirmação padronizada via <dialog id="action-confirm"> (Task 009), com fallback gracioso para window.confirm. */
async function askConfirm(message, options = {}) {
  if (typeof confirmAction === 'function') {
    return Boolean(await confirmAction(message, options));
  }
  return window.confirm(message);
}

function adminUrl(path) {
  if (!adminApiUrl) throw new Error('Configure LABOLARIA_API_URL em script/config.js com o endereço do Worker.');
  return `${adminApiUrl}${path}`;
}

async function adminRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = adminState.token;
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', options.body instanceof Blob ? options.body.type || 'application/octet-stream' : 'application/json');
  }
  const response = await fetch(adminUrl(path), { ...options, headers });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Resposta inválida do servidor (${response.status}).`);
  }
  if (response.status === 401 && path.startsWith('/api/admin/') && path !== '/api/admin/logout'
    && token && token === adminState.token) {
    clearAdminSession();
    setAuthenticated(false);
    allowNextUnload();
    // Descarte também os pedidos, links e formulários carregados pelo perfil anterior.
    window.location.reload();
  }
  if (!response.ok) {
    throw Object.assign(new Error(data.error || `A operação falhou (${response.status}).`), { status: response.status, data });
  }
  return data;
}

// Abas do painel, com endereço próprio na URL (#pedidos, #cardapio, #vendas, #lojas). Pedidos é a principal.
const ADMIN_TABS = {
  pedidos: 'Pedidos',
  cardapio: 'Cardápio',
  cupons: 'Cupons',
  vendas: 'Mais vendidos',
  lojas: 'Lojas e backup',
};

function isCashier() {
  return adminState.session?.role === 'cashier';
}

/** Super Admin pode tudo; o Caixa só o que a caixinha da loja liberou (Lojas → Acesso do caixa). */
function canDo(permission) {
  return !isCashier() || adminState.session?.permissions?.[permission] === true;
}

/** Caixa que só mexe no estoque vê a aba como "Estoque"; com produtos ou categorias, como "Cardápio". */
function cashierStockOnly() {
  return isCashier() && !canDo('canEditProducts') && !canDo('canDeleteProducts') && !canDo('canEditCategories');
}

function canShowAdminTab(tab) {
  if (!Object.hasOwn(ADMIN_TABS, tab)) return false;
  if (!isCashier() || tab === 'pedidos') return true;
  if (tab === 'cardapio') return ['canEditStock', 'canEditProducts', 'canDeleteProducts', 'canEditCategories'].some(canDo);
  return tab === 'vendas' && canDo('canViewSales');
}

function adminTabFromHash(hash) {
  const tab = String(hash || '').replace(/^#/, '');
  return canShowAdminTab(tab) ? tab : 'pedidos';
}

function showAdminTab(tab) {
  const current = canShowAdminTab(tab) ? tab : 'pedidos';
  for (const panel of document.querySelectorAll?.('[data-admin-tab]') ?? []) {
    panel.classList.toggle('hidden', panel.dataset.adminTab !== current);
  }
  for (const link of document.querySelectorAll?.('[data-admin-tab-link]') ?? []) {
    link.hidden = !canShowAdminTab(link.dataset.adminTabLink);
    const selected = link.dataset.adminTabLink === current;
    if (selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.className = `rounded-full px-1.5 py-2.5 text-center text-xs font-semibold transition sm:px-3 sm:text-sm ${selected
      ? 'bg-bolaria-olive text-white shadow-sm'
      : 'bg-white text-bolaria-oliveDark ring-1 ring-bolaria-sage/40 hover:bg-bolaria-sageLight'}`;
    if (link.dataset.adminTabLink === 'cardapio') link.textContent = cashierStockOnly() ? 'Estoque' : 'Cardápio';
  }
  const tabs = document.querySelector?.('#admin-tab-links');
  const visible = Object.keys(ADMIN_TABS).filter(canShowAdminTab).length;
  ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4', 'grid-cols-5']
    .forEach((name, index) => tabs?.classList.toggle(name, index + 1 === visible));
  const title = document.querySelector?.('#admin-tab-title');
  if (title) title.textContent = cashierStockOnly() && current === 'cardapio' ? 'Estoque' : ADMIN_TABS[current];
  return current;
}

// Sem sessão, o painel mostra o cartão de boas-vindas com o login Google (#login-panel).
function setAuthenticated(authenticated) {
  setAuthPanel(authenticated ? 'admin-panel' : 'login-panel');
  admin$('#logout').classList.toggle('hidden', !authenticated);
  admin$('#switch-profile')?.classList.toggle('hidden', !authenticated);
  for (const control of document.querySelectorAll?.('[data-super-admin]') ?? []) {
    // data-super-admin="canEditProducts": também aparece para o Caixa com essa caixinha.
    const permissions = String(control.dataset.superAdmin || '').split(/\s+/).filter(Boolean);
    control.hidden = isCashier() && !permissions.some(canDo);
  }
  admin$('#admin-catalog-grid')?.classList.toggle('lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,.7fr)]',
    !isCashier() || ['canEditProducts', 'canEditCategories'].some(canDo));
  applyRoleTheme(authenticated ? adminState.session?.role : '');
  if (!authenticated) hideStandby();
  else markActivity();
}

/**
 * Cor do perfil: Super Admin tem cabeçalho escuro com faixa dourada e selo "👑 Super Admin"; o Caixa
 * fica com o cabeçalho claro e selo verde "🧾 Caixa". Assim ninguém mexe no cardápio ou nas lojas
 * achando que está no Caixa (css/style.css: html[data-role]).
 */
function applyRoleTheme(role) {
  const theme = role === 'admin' || role === 'cashier' ? role : '';
  if (document.documentElement) {
    if (theme) document.documentElement.dataset.role = theme;
    else delete document.documentElement.dataset.role;
  }
  const badge = admin$('#role-badge');
  if (!badge) return;
  badge.hidden = !theme;
  badge.textContent = theme === 'admin' ? '👑 Super Admin' : theme === 'cashier' ? '🧾 Caixa' : '';
}

// Tela de descanso (#standby): só com sessão. Aparece ao abrir o painel e depois de 5 min sem uso;
// some com qualquer movimento. O clique que a dispensa não chega ao que estava embaixo. Mostra em
// letra grande os pendentes e os agendados de hoje e dos próximos dias (orders.js: refreshStandbyBoard, I22).
const STANDBY_IDLE_MS = 5 * 60 * 1000;
const STANDBY_CHECK_MS = 30 * 1000;
// Sem isso, o mousemove que o navegador dispara quando a tela aparece sob o cursor a fecharia na hora.
const STANDBY_MOVE_GRACE_MS = 1000;
const STANDBY_CLICK_GUARD_MS = 700;
const STANDBY_WAKE_EVENTS = ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'];
const standbyState = { lastActivity: Date.now(), shownAt: 0, hiddenAt: 0 };

function isStandbyVisible() {
  const overlay = admin$('#standby');
  return Boolean(overlay) && !overlay.classList.contains('hidden');
}

function showStandby(now = Date.now()) {
  const overlay = admin$('#standby');
  if (!overlay || !adminState.token || isStandbyVisible()) return false;
  const picker = admin$('#icon-picker');
  if (picker?.open) picker.close();
  overlay.classList.remove('hidden');
  standbyState.shownAt = now;
  if (typeof refreshStandbyBoard === 'function') refreshStandbyBoard();
  return true;
}

function hideStandby(now = Date.now()) {
  if (!isStandbyVisible()) return false;
  admin$('#standby').classList.add('hidden');
  standbyState.hiddenAt = now;
  standbyState.lastActivity = now;
  return true;
}

function markActivity(now = Date.now()) {
  standbyState.lastActivity = now;
}

/** Atividade do usuário: fecha a tela de descanso ou só reinicia a contagem dos 5 min. */
function handleStandbyActivity(event, now = Date.now()) {
  if (!isStandbyVisible()) {
    markActivity(now);
    return;
  }
  if ((event.type === 'mousemove' || event.type === 'wheel') && now - standbyState.shownAt < STANDBY_MOVE_GRACE_MS) return;
  // Tecla que fecha a espera não aciona o botão que estiver em foco embaixo.
  if (event.type === 'keydown') event.preventDefault?.();
  hideStandby(now);
}

/** Bloqueia o clique que vem logo depois de fechar a tela de espera (toque ou clique). */
function guardStandbyClick(event, now = Date.now()) {
  if (now - standbyState.hiddenAt >= STANDBY_CLICK_GUARD_MS) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function checkStandbyIdle(now = Date.now()) {
  if (adminState.token && now - standbyState.lastActivity >= STANDBY_IDLE_MS) return showStandby(now);
  return false;
}

function startStandbyWatch() {
  for (const type of STANDBY_WAKE_EVENTS) {
    window.addEventListener(type, (event) => handleStandbyActivity(event), { capture: true, passive: type !== 'keydown' });
  }
  window.addEventListener('click', (event) => guardStandbyClick(event), true);
  // Aba em segundo plano atrasa o intervalo; ao voltar, confere na hora.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkStandbyIdle();
  });
  setInterval(() => checkStandbyIdle(), STANDBY_CHECK_MS);
}

// "<LOJA> · CURITIBA" no cartão de login e na tela de descanso (como o selo do Linktree): o nome de
// cada loja, na ordem do cadastro ("HAUER · ÁGUA VERDE · CURITIBA"); sem loja, só "CURITIBA". Sem
// saudação nem nome de pessoa.
const STORE_LABEL_KEY = 'labolaria-store-label';

function storeLabelText(units = []) {
  const names = (Array.isArray(units) ? units : []).map((unit) => String(unit?.nome || '').trim()).filter(Boolean);
  return [...names.map((name) => name.toUpperCase()), 'CURITIBA'].join(' · ');
}

/** Escreve o selo (só textContent) e guarda uma cópia para a próxima abertura já vir certa. */
function applyStoreLabel(units) {
  const text = typeof units === 'string' ? units : storeLabelText(units);
  document.querySelectorAll?.('[data-store-label]').forEach((node) => { node.textContent = text; });
  try {
    localStorage.setItem(STORE_LABEL_KEY, text);
    localStorage.removeItem('labolaria-welcome'); // saudação antiga, que não existe mais
  } catch {
    // Só um atalho visual.
  }
  return text;
}

function readCachedStoreLabel() {
  try {
    const cached = localStorage.getItem(STORE_LABEL_KEY);
    return typeof cached === 'string' && cached.endsWith('CURITIBA') && cached.length <= 300 ? cached : 'CURITIBA';
  } catch {
    return 'CURITIBA';
  }
}

function setAuthPanel(panelId) {
  for (const id of ['login-panel', 'profile-panel', 'admin-panel']) {
    admin$(`#${id}`)?.classList.toggle('hidden', id !== panelId);
  }
}

let allowAdminUnload = false;

function allowNextUnload() {
  allowAdminUnload = true;
}

/** Evita fechar a aba ou janela do painel por engano (I37) enquanto houver Caixa aberto, pendentes, estoque salvando ou edição ativa. */
function shouldGuardUnload() {
  if (allowAdminUnload || !adminState.token) return false;
  if (isCashier()) return true;
  if ((adminState.orderCounts?.pending || 0) > 0) return true;
  if (typeof standbyBoard === 'object' && (standbyBoard?.pending?.length || 0) > 0) return true;
  if (adminState.editingProductId || adminState.editingCouponId || adminState.editingPromotionId) return true;
  const inputs = document.querySelectorAll?.('[data-stock-input]');
  if (inputs) {
    for (const input of inputs) {
      if (input.stockSaving) return true;
    }
  }
  return false;
}

function handleAdminBeforeUnload(event) {
  if (!shouldGuardUnload()) return;
  event.preventDefault();
  event.returnValue = '';
  return '';
}

function formatAdminPrice(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function formatAdminCurrency(cents) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}
