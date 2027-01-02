import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { unzipSync, zipSync } from 'fflate';
import { readXlsx } from './helpers/read-xlsx.mjs';
import * as xlsxEngine from '../public/script/xlsx.mjs';

// No navegador, o motor .xlsx (módulo) usa o fflate global e se expõe no `window`; aqui, o mesmo.
globalThis.fflate ??= { zipSync };
const XLSX_GLOBALS = {
  buildXlsx: xlsxEngine.buildXlsx,
  closingWorkbookSheets: xlsxEngine.closingWorkbookSheets,
  salesWorkbookSheets: xlsxEngine.salesWorkbookSheets,
};

function loadScript(file, globals = {}) {
  const context = vm.createContext({
    document: { addEventListener() {} },
    window: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ...globals,
  });
  vm.runInContext(readFileSync(new URL(file, import.meta.url), 'utf8'), context);
  return context;
}

// O painel é dividido por tela em script/admin/; carregue na mesma ordem de pages/admin.html.
const ADMIN_SCRIPTS = ['core', 'profiles', 'icon-choices', 'icon-picker', 'sheets', 'catalog', 'menu-print', 'units', 'orders', 'couriers', 'coupons', 'promotions', 'backup', 'google', 'sales-charts', 'sales', 'manual-order', 'main'];

function readAdminScripts() {
  return ADMIN_SCRIPTS
    .map((name) => readFileSync(new URL(`../public/script/admin/${name}.js`, import.meta.url), 'utf8'))
    .join('\n');
}

function loadAdminScripts(globals = {}) {
  const context = loadScript('../public/script/admin/core.js', { TextDecoder, TextEncoder, ...globals });
  // O fflate (ZIP do .xlsx) vem antes do núcleo no admin.html; aqui basta estar no mesmo contexto.
  vm.runInContext(readFileSync(new URL('../public/script/vendor/fflate.js', import.meta.url), 'utf8'), context);
  for (const name of ADMIN_SCRIPTS.slice(1)) {
    vm.runInContext(readFileSync(new URL(`../public/script/admin/${name}.js`, import.meta.url), 'utf8'), context);
  }
  Object.assign(context, XLSX_GLOBALS);
  return context;
}

test('o seletor de ícones abre, busca sem acento e altera só o campo escolhido', () => {
  const listeners = {};
  const input = { value: 'cake' };
  const trigger = { previousElementSibling: input };
  const search = { value: '', addEventListener: (name, handler) => { listeners[name] = handler; } };
  const options = { innerHTML: '' };
  const empty = { hidden: true };
  const dialog = {
    open: false,
    querySelector: (selector) => ({
      '#icon-search': search,
      '#icon-options': options,
      '#icon-empty': empty,
    })[selector],
    showModal() { this.open = true; },
    close() { this.open = false; },
    addEventListener(name, handler) { listeners[`dialog:${name}`] = handler; },
  };
  const context = loadAdminScripts({
    document: {
      addEventListener(name, handler) { listeners[name] = handler; },
      querySelector: (selector) => selector === '#icon-picker' ? dialog : null,
    },
  });
  context.setupIconPicker();
  listeners.click({ target: { closest: () => trigger } });
  assert.equal(dialog.open, true);
  assert.match(options.innerHTML, /data-pick-icon="cake" aria-pressed="true"/);
  search.value = 'CORACAO';
  listeners.input();
  assert.match(options.innerHTML, /Coração/);
  assert.doesNotMatch(options.innerHTML, /Bolo/);
  search.value = 'inexistente';
  listeners.input();
  assert.equal(empty.hidden, false);
  listeners['dialog:keydown']({ key: 'Escape', preventDefault() {} });
  assert.equal(dialog.open, false);
  assert.equal(input.value, 'cake');

  listeners.click({ target: { closest: () => trigger } });
  assert.equal(search.value, '');
  listeners['dialog:click']({ target: {
    closest: (selector) => selector === '[data-pick-icon]' ? { dataset: { pickIcon: 'heart' } } : null,
  } });
  assert.equal(input.value, 'heart');
  assert.match(trigger.innerHTML, /Coração/);
  assert.equal(dialog.open, false);
});

test('botão do Linktree preserva ícone antigo e o mostra como Outro', () => {
  const context = loadAdminScripts({ document: {
    addEventListener() {},
    createElement: () => ({ get innerHTML() { return this.textContent; } }),
  } });
  const html = context.renderCustomLinkRow({ icon: 'accessibility' });
  assert.match(html, /type="hidden" data-custom-link-icon value="accessibility"/);
  assert.match(html, /data-open-icon-picker/);
  assert.match(html, /Outro \(accessibility\)/);
  assert.doesNotMatch(html, /<select/);
});

test('saving a store uses the submitted form from the delegated submit event', async () => {
  class TestForm {
    constructor() {
      this.dataset = { unitForm: 'store-1' };
      const values = {
        whatsapp: '5541999999999',
        locationUrl: '',
        instagramUrl: '',
        delivery99Url: '',
        ifoodUrl: '',
        yoogaUrl: '',
        facebookUrl: '',
        reviewUrl: 'https://g.page/r/abc/review',
      };
      this.elements = {
        namedItem: (name) => ({ value: values[name] }),
      };
      const customRow = {
        dataset: { customUid: 'c7' },
        querySelector(selector) {
          return {
            '[data-custom-link-title]': { value: 'Reservar' },
            '[data-custom-link-url]': { value: 'https://example.test/reservar' },
            '[data-custom-link-icon]': { value: 'calendar-days' },
          }[selector];
        },
      };
      // Ordem do Linktree: o personalizado primeiro, depois o iFood e o cardápio (os demais vão para o fim).
      const orderItems = [
        { dataset: { linkKey: 'custom', customUid: 'c7' } },
        { dataset: { linkKey: 'ifood' } },
        { dataset: { linkKey: 'menu' } },
      ];
      this.querySelectorAll = (selector) => (selector === '[data-link-order-item]' ? orderItems : [customRow]);
      this.querySelector = (selector) => ({
        '[data-delivery-origin]': { value: 'Rua de origem, Curitiba' },
      })[selector];
    }
  }
  const calls = [];
  const context = loadAdminScripts( {
    HTMLFormElement: TestForm,
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' } },
  });
  context.adminRequest = async (...args) => { calls.push(args); };
  context.refreshMenu = async () => {};
  context.showFeedback = () => {};
  vm.runInContext("adminState.units = [{ id: 'store-1', nome: 'Loja teste' }]", context);

  const form = new TestForm();
  let prevented = false;
  await context.saveUnit({
    target: form,
    currentTarget: {},
    preventDefault() { prevented = true; },
  });

  assert.equal(prevented, true);
  assert.equal(calls[0][0], '/api/admin/units/store-1');
  assert.equal(calls[0][1].method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    whatsapp: '5541999999999',
    locationUrl: '',
    instagramUrl: '',
    delivery99Url: '',
    ifoodUrl: '',
    yoogaUrl: '',
    facebookUrl: '',
    reviewUrl: 'https://g.page/r/abc/review',
    customLinks: [{ title: 'Reservar', url: 'https://example.test/reservar', icon: 'calendar-days' }],
    deliveryOriginAddress: 'Rua de origem, Curitiba',
    deliveryFeeCents: null,
    linkOrder: ['custom-0', 'ifood', 'menu'],
  });
  // Lista inicial do painel: a ordem salva, depois o que faltar, na ordem padrão.
  assert.deepEqual([...context.initialLinkOrder({ linkOrder: ['review', 'custom-1', 'menu', 'xyz'], customLinks: [{}, {}] })],
    ['review', 'custom-1', 'menu', 'location', '99', 'ifood', 'yooga', 'instagram', 'facebook', 'custom-0']);
  assert.deepEqual([...context.initialLinkOrder({})], ['menu', 'location', '99', 'ifood', 'yooga', 'instagram', 'facebook', 'review']);
  assert.equal(context.parseDeliveryFeeInput(''), null);
  assert.equal(context.parseDeliveryFeeInput('8'), 800);
  assert.equal(context.parseDeliveryFeeInput('8,5'), 850);
  assert.equal(context.parseDeliveryFeeInput('R$ 12.90'), 1290);
  assert.equal(context.parseDeliveryFeeInput('0'), 0);
  assert.throws(() => context.parseDeliveryFeeInput('-1'), /inválido/);
  assert.throws(() => context.parseDeliveryFeeInput('oito'), /inválido/);
  assert.throws(() => context.parseDeliveryFeeInput('600'), /R\$ 500,00/);
});

test('store card: one "Botões do Linktree" box, in the saved order, with the arrows on every row', () => {
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' } },
    document: { addEventListener() {}, createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); } }) },
  });
  const html = context.unitLinkRows({
    id: 'store-1', nome: 'Hauer', ifoodUrl: 'https://ifood.test', reviewUrl: '',
    customLinks: [{ title: 'Reservar', url: 'https://a.test', icon: 'link' }, { title: 'Blog', url: 'https://b.test', icon: 'globe' }],
    linkOrder: ['custom-1', 'review', 'ifood', 'menu'],
  });
  const rows = html.split('<li data-link-order-item').slice(1);
  // A ordem salva primeiro, depois o que faltar na ordem padrão; personalizado no meio, como linha própria.
  assert.deepEqual(rows.map((row) => /data-link-key="([^"]+)"/.exec(row)[1]),
    ['custom', 'review', 'ifood', 'menu', 'location', '99', 'yooga', 'instagram', 'facebook', 'custom']);
  assert.match(rows[0], /data-custom-link /);
  assert.match(rows[0], /value="Blog"/);
  assert.match(rows[9], /value="Reservar"/);
  assert.ok(rows.every((row) => row.includes('data-move-link="up"') && row.includes('data-move-link="down"')), 'setas em todas as linhas');
  // O campo fixo fica na própria linha; sem link, a linha avisa que fica oculto.
  assert.match(rows[1], /name="reviewUrl"/);
  assert.match(rows[1], /<span data-link-hidden-note  class=/);
  assert.match(rows[2], /name="ifoodUrl"/);
  assert.match(rows[2], /data-link-hidden-note hidden/);
  assert.match(rows[3], /Sempre aparece/);
  assert.ok(!html.includes('name="whatsapp"'), 'o WhatsApp fica fora da ordem');
  // Salvar: personalizados na ordem da tela, e a ordem aponta para eles.
  const customRows = [{ dataset: { customUid: 'x' } }, { dataset: { customUid: 'y' } }];
  const form = { querySelectorAll: () => [
    { dataset: { linkKey: 'custom', customUid: 'x' } }, { dataset: { linkKey: 'menu' } }, { dataset: { linkKey: 'custom', customUid: 'y' } },
  ] };
  assert.deepEqual([...context.readLinkOrder(form, customRows)], ['custom-0', 'menu', 'custom-1']);
});

test('o login Google abre a seleção de perfil sem guardar o token intermediário', async () => {
  const writes = [];
  const context = loadAdminScripts({
    localStorage: { getItem: () => null, setItem: (...entry) => writes.push(entry), removeItem() {} },
  });
  context.adminRequest = async () => ({ token: 'intermediario', stage: 'profile_select', units: [] });
  const displayed = [];
  context.renderProfileChallenge = (challenge) => displayed.push(challenge);
  await context.handleGoogleCredential('google');
  assert.equal(displayed[0].stage, 'profile_select');
  assert.equal(vm.runInContext('adminState.token', context), '');
  assert.deepEqual(writes, []);
});

test('o perfil Caixa só pode abrir Pedidos e, se autorizado, Cardápio', () => {
  const context = loadAdminScripts();
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'a', permissions: {} }", context);
  assert.equal(context.adminTabFromHash('#cardapio'), 'pedidos');
  assert.equal(context.adminTabFromHash('#vendas'), 'pedidos');
  vm.runInContext('adminState.session.permissions.canEditStock = true', context);
  assert.equal(context.adminTabFromHash('#cardapio'), 'cardapio');
  assert.equal(context.adminTabFromHash('#lojas'), 'pedidos');
});

test('o modo Caixa mantém a tela ligada e libera o bloqueio ao sair', async () => {
  const storage = { value: 'cashier-token' };
  const lock = { released: false, async release() { this.released = true; } };
  let requests = 0;
  const context = loadAdminScripts({
    navigator: { wakeLock: { async request(type) { assert.equal(type, 'screen'); requests += 1; return lock; } } },
    localStorage: { getItem: () => storage.value, setItem() {}, removeItem() { storage.value = null; } },
  });
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'a' }", context);
  await context.requestCashierWakeLock();
  await context.requestCashierWakeLock();
  assert.equal(requests, 1);
  context.clearAdminSession();
  assert.equal(lock.released, true);
  assert.equal(storage.value, null);
});

test('link de aprovação de outra loja preserva o pedido para trocar de perfil', async () => {
  const context = loadAdminScripts();
  const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  vm.runInContext(`adminState.session = { role: 'cashier', unitId: 'a' }; adminState.approvalLinkOrderId = '${orderId}'`, context);
  context.refreshOrders = () => assert.fail('não consulta listas para um pedido sem acesso');
  context.clearApprovalLinkFromUrl = () => assert.fail('não remove o link ao negar o acesso');
  context.adminRequest = async (path) => {
    assert.equal(path, `/api/admin/orders/${orderId}/access`);
    throw Object.assign(new Error('Pedido de outra loja.'), { status: 403 });
  };
  await assert.rejects(context.handleApprovalLink(), { status: 403 });
  assert.equal(vm.runInContext('adminState.approvalLinkOrderId', context), orderId);
});

test('o Caixa ajusta quantidades sem controles de disponibilidade globais', () => {
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      createElement: () => ({ get innerHTML() { return this.textContent; } }),
    },
  });
  vm.runInContext(`adminState.session = { role: 'cashier', unitId: 'a', permissions: { canEditStock: true } };
    adminState.units = [{ id: 'a', estoque: { 'bolo|m': 3 } }]`, context);
  const product = { id: 'bolo', nome: 'Bolo', tamanhos: [{ id: 'm', nome: 'Médio', controlaEstoque: true }] };
  const stock = context.productStockHtml(product, 'a');
  assert.match(stock, /data-stock-input="bolo\|m"[^>]*value="3"/);
  assert.doesNotMatch(stock, /data-stock-flag|Todos os tamanhos/);
  assert.doesNotMatch(context.storeTodayHtml({ id: 'a', nome: 'Loja' }), /data-close-today/);
});

test('o login começa com Google no cartão de boas-vindas', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  const script = readAdminScripts();

  assert.match(html, /id="login-panel"[\s\S]*<h1 id="login-title"[^>]*>La Bolaria<\/h1>[\s\S]*data-store-label[\s\S]*id="google-signin-button"/);
  // I6: sem saudação, sem nome de pessoa, sem logo e sem a caixa para editar.
  assert.doesNotMatch(html, /id="welcome-form"|manager-greeting|manager-name|Seja bem-vinda|Cléia|standby__logo/);
  const loginCard = html.slice(html.indexOf('<section id="login-panel"'), html.indexOf('<section id="admin-panel"'));
  assert.doesNotMatch(loginCard, /<img/);
  assert.match(loginCard, /id="login-exit"[^>]*href="\/"[^>]*>Sair<\/a>/);
  assert.doesNotMatch(loginCard, /type="password"|id="login-form"|password-recovery-form|account-setup-form|auth-redirect/);
  assert.match(script, /accounts\.google\.com\/gsi\/client/);
  assert.match(script, /\/api\/auth\/google/);
  assert.doesNotMatch(html, /maps\.js|GOOGLE_MAPS/);
  assert.match(script, /deliveryOriginAddress/);
});

test('admin panel exposes pending orders, history, and manual human decisions', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  const script = readAdminScripts();

  assert.match(html, /id="orders-heading"[^>]*>Pedidos/);
  assert.match(html, /data-order-view="pending"/);
  assert.match(html, /data-order-view="history"/);
  assert.match(html, /id="orders-list"/);
  assert.match(html, /script\/admin\/orders\.js\?v=\d+/);
  // Os scripts do painel carregam do núcleo para a inicialização, na ordem de ADMIN_SCRIPTS.
  const loaded = [...html.matchAll(/script\/admin\/([\w-]+)\.js\?v=\d+/g)].map((match) => match[1]);
  assert.deepEqual(loaded, ADMIN_SCRIPTS);
  assert.match(script, /\/api\/admin\/orders/);
  assert.match(script, /data-delivery-fee/);
  assert.match(script, /Revise e envie manualmente/);
});

test('approval records the manually agreed delivery fee and prepares a customer message', async () => {
  const context = loadAdminScripts( {
    window: { confirm: (message) => { context.confirmation = message; return true; }, LABOLARIA_API_URL: 'https://cleia.example' },
    URL,
  });
  const order = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    number: '1212153045',
    customerName: 'Cliente',
    unitName: 'Loja',
    customerPhone: '5541999991234',
    items: [{ quantity: 2, name: 'Bolo', lineTotalCents: 5000 }],
    fulfillment: 'delivery',
    deliveryAddress: 'Rua das Flores, 123',
    subtotalCents: 5000,
    deliveryFeeCents: 875,
  };
  const message = context.buildOrderApprovalMessage(order);
  assert.match(message, /^Olá, Cliente! 🧁\n\n✅ Seu pedido \*1212153045\* da \*La Bolaria Loja\* foi \*aprovado\*!/);
  assert.match(message, /• 2x Bolo — R\$\s*50,00/);
  assert.match(message, /Obrigado pela preferência! 💚$/);
  assert.match(message, /Frete combinado: R\$\s*8,75/);
  assert.match(message, /💵 \*Total: R\$\s*58,75\*/);
  assert.match(message, /Endereço de entrega: Rua das Flores, 123/);

  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'pending', deliveryFeeCents: null })}]`, context);
  const requests = [];
  const receiptExpiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  context.adminRequest = async (...args) => {
    requests.push(args);
    if (args[0].endsWith('/receipt-link')) {
      return { url: `https://cleia.example/api/order-receipts/${order.id}.pdf?token=abc`, expiresAt: receiptExpiresAt };
    }
    return {};
  };
  context.refreshOrders = async (view) => { context.refreshedView = view; };
  context.highlightOrder = (id) => { context.highlighted = id; };
  context.showFeedback = (text) => { context.feedback = text; };
  const button = {
    dataset: { orderId: order.id, orderAction: 'approve' },
    closest: () => ({ querySelector: () => ({ value: '8.75' }) }),
    disabled: false,
  };
  await context.performOrderAction(button);

  assert.match(context.confirmation, /frete combinado será R\$\s*8,75/);
  assert.equal(requests[0][0], `/api/admin/orders/${order.id}/approve`);
  assert.deepEqual(JSON.parse(requests[0][1].body), { deliveryFeeCents: 875 });
  // Aprovar já gera o PDF, permanece em "Pendentes" (sem rolar lá para baixo) e mostra o botão no topo.
  assert.equal(requests[1][0], `/api/admin/orders/${order.id}/receipt-link`);
  assert.equal(context.refreshedView, 'pending');
  assert.equal(context.highlighted, undefined);
  assert.equal(vm.runInContext(`adminState.openOrderMessages.has('${order.id}')`, context), true);
  assert.match(context.buildOrderApprovalMessage(order), /💳 Pagamento: na entrega\./);
  assert.doesNotMatch(context.buildOrderApprovalMessage(order), /PDF do pedido|order-receipts/);
  assert.match(context.feedback, /PDF gerado.*Mandar mensagem para o cliente/);
  assert.equal(button.disabled, false);

  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'pending', deliveryFeeCents: null })}]`, context);
  const invalidButton = {
    dataset: { orderId: order.id, orderAction: 'approve' },
    closest: () => ({ querySelector: () => ({ value: '8.755' }) }),
    disabled: false,
  };
  await assert.rejects(context.performOrderAction(invalidButton), /valor válido para o frete/);
  assert.equal(requests.length, 2);

  // "Aprovar com frete grátis" manda frete 0 sem ler o campo.
  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'pending', deliveryFeeCents: null })}]`, context);
  const freeButton = {
    dataset: { orderId: order.id, orderAction: 'approve', freeDelivery: 'true' },
    closest: () => ({ querySelector: () => ({ value: '' }) }),
    disabled: false,
  };
  await context.performOrderAction(freeButton);
  assert.match(context.confirmation, /frete será grátis/);
  assert.deepEqual(JSON.parse(requests[2][1].body), { deliveryFeeCents: 0 });
  assert.match(context.buildOrderApprovalMessage({ ...order, deliveryFeeCents: 0 }), /🚚 Frete: \*grátis\* 🎉\n💵 \*Total: R\$\s*50,00\*/);
  requests.length = 2;

  // Se o PDF falhar, a aprovação continua valendo e o aviso explica o que fazer.
  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'pending', deliveryFeeCents: null })}]`, context);
  context.adminRequest = async (path) => {
    if (path.endsWith('/receipt-link')) throw new Error('falha no servidor');
    return {};
  };
  await context.performOrderAction(button);
  assert.match(context.feedback, /aprovado, mas o PDF não foi gerado \(falha no servidor\)/);
});

test('pending orders: "Aceitar e avisar cliente" opens WhatsApp in the click and "Cliente não encontrado" rejects with that reason', async () => {
  const opened = [];
  const confirmations = [];
  const list = { innerHTML: '' };
  const context = loadAdminScripts({
    window: {
      LABOLARIA_API_URL: 'https://la.bolaria.workers.dev',
      confirm: (message) => { confirmations.push(message); return true; },
      open: (url, target) => {
        const popup = { url, target, opener: 'painel', closed: false, location: { href: url }, close() { this.closed = true; } };
        opened.push(popup);
        return popup;
      },
    },
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#orders-list' ? list : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
    URL,
  });
  context.updateOrderStatusFilter = () => {};
  const order = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', number: '1812153045', publicCode: 'aB3dE5gH9k', status: 'pending',
    customerName: 'Ana', unitName: 'Hauer', customerPhone: '5541999991234', items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 5000 }],
    fulfillment: 'pickup', subtotalCents: 5000, createdAt: Date.UTC(2026, 11, 18, 15),
  };
  const requests = [];
  let failApprove = false;
  context.adminRequest = async (path, options) => {
    requests.push([path, options]);
    if (failApprove && path.endsWith('/approve')) throw new Error('Pedido já decidido.');
    if (path.endsWith('/receipt-link')) return { url: `https://la.bolaria.workers.dev/r/aB3dE5gH9k.0123456789abcdef`, expiresAt: Date.now() + 86400000 };
    return {};
  };
  context.refreshOrders = async (view) => {
    vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: view === 'history' ? 'rejected' : 'approved' })}]`, context);
  };
  context.highlightOrder = () => {};
  context.showFeedback = (text, error) => { context.feedback = text; context.feedbackError = Boolean(error); };

  // O cartão pendente tem os dois botões novos (e "Só aprovar" e "Rejeitar").
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]; adminState.orderView = 'pending'`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /data-order-action="approve" data-notify="true"[^>]*>✅ Aceitar e avisar</);
  assert.match(list.innerHTML, />Só aprovar \(sem abrir WhatsApp\)</);
  assert.match(list.innerHTML, /data-order-action="reject" data-reject-reason="Cliente não encontrado"[^>]*>📵 Cliente não encontrado</);
  // Sem telefone, não há o que avisar: fica o "Aprovar" de sempre.
  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, customerPhone: '' })}]`, context);
  context.renderOrders();
  assert.doesNotMatch(list.innerHTML, /data-notify|Aceitar e avisar/);
  assert.match(list.innerHTML, />✅ Aprovar</);

  // Aceitar e avisar: a aba abre no clique, o pedido é aprovado e a aba vai para o WhatsApp com a mensagem e o PDF.
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  const notifyButton = { dataset: { orderId: order.id, orderAction: 'approve', notify: 'true' }, disabled: false };
  await context.performOrderAction(notifyButton);
  assert.match(confirmations[0], /Aceitar este pedido e abrir o WhatsApp/);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].opener, null);
  assert.equal(requests[0][0], `/api/admin/orders/${order.id}/approve`);
  const whatsapp = new URL(opened[0].location.href);
  assert.equal(whatsapp.origin + whatsapp.pathname, 'https://api.whatsapp.com/send');
  assert.equal(whatsapp.searchParams.get('phone'), '5541999991234');
  assert.match(whatsapp.searchParams.get('text'), /foi \*aprovado\*![\s\S]*Pagamento: na retirada na loja\.[\s\S]*\/p\/aB3dE5gH9k/);
  assert.doesNotMatch(whatsapp.searchParams.get('text'), /\/r\/aB3dE5gH9k\./);
  assert.match(context.feedback, /abriu no WhatsApp/);

  // Se a aprovação falhar, a aba vazia fecha.
  failApprove = true;
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  await assert.rejects(context.performOrderAction(notifyButton), /Pedido já decidido/);
  assert.equal(opened[1].closed, true);
  failApprove = false;

  // Navegador bloqueou a aba: o pedido é aprovado e o aviso manda usar o botão do pedido.
  context.window.open = () => null;
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  await context.performOrderAction(notifyButton);
  assert.match(context.feedback, /bloqueou a janela do WhatsApp/);

  // Cliente não encontrado: confirma e recusa com o motivo, sem a janela de motivo.
  requests.length = 0;
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  await context.performOrderAction({ dataset: { orderId: order.id, orderAction: 'reject', rejectReason: 'Cliente não encontrado' }, disabled: false });
  assert.match(confirmations.at(-1), /motivo “Cliente não encontrado”/);
  assert.equal(requests[0][0], `/api/admin/orders/${order.id}/reject`);
  assert.deepEqual(JSON.parse(requests[0][1].body), { reason: 'Cliente não encontrado' });
  assert.match(context.feedback, /cliente não encontrado/);

  // Hierarquia IHC (I36): ação principal + Recusar + menu "⋯ Mais opções".
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /<button type="button" data-order-action="approve" data-notify="true"[^>]*>✅ Aceitar e avisar<\/button>\s*<button type="button" data-order-action="reject"/);

  // Cancelar um aprovado também avisa: aba aberta no clique, pedido no Histórico com a mensagem de cancelamento.
  requests.length = 0;
  context.window.open = (url, target) => {
    const popup = { url, target, opener: 'painel', closed: false, location: { href: url }, close() { this.closed = true; } };
    opened.push(popup);
    return popup;
  };
  context.refreshOrders = async (view) => {
    context.refreshedView = view;
    vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'cancelled' })}]`, context);
  };
  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...order, status: 'approved' })}]; adminState.orderView = 'active'`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /data-order-action="cancel"[^>]*>❌ Cancelar e avisar cliente</);
  await context.performOrderAction({ dataset: { orderId: order.id, orderAction: 'cancel' }, disabled: false });
  assert.match(confirmations.at(-1), /Cancelar este pedido aprovado e abrir o WhatsApp/);
  assert.equal(requests[0][0], `/api/admin/orders/${order.id}/cancel`);
  assert.equal(context.refreshedView, 'history');
  const cancelText = new URL(opened.at(-1).location.href).searchParams.get('text');
  assert.match(cancelText, /^Olá, Ana! 🧁\n\nPrecisamos cancelar o seu pedido \*1812153045\* da \*La Bolaria Hauer\*/);
  assert.match(cancelText, /\/p\/aB3dE5gH9k/);
  assert.match(context.feedback, /mensagem para o cliente abriu no WhatsApp/);
  vm.runInContext(`adminState.orderView = 'history'`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /Mensagem de cancelamento para WhatsApp/);
  assert.match(list.innerHTML, /Revisar no WhatsApp/);
});

test('I23: rejecting asks an optional reason, sends it and opens the rejection message for WhatsApp', async () => {
  const listeners = {};
  const input = { value: 'texto antigo', focus() { this.focused = true; } };
  const orderLabel = { textContent: '' };
  const dialog = {
    dataset: {},
    returnValue: '',
    addEventListener(name, handler) { (listeners[name] ||= []).push(handler); },
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; for (const handler of listeners.close.splice(0)) handler(); },
  };
  const elements = { '#reject-dialog': dialog, '#reject-reason': input, '#reject-dialog-order': orderLabel };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev', confirm: () => { throw new Error('sem confirm'); } },
    document: { addEventListener() {}, querySelector: (selector) => elements[selector] ?? null },
    URL,
  });
  const order = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', number: '1812153045', publicCode: 'aB3dE5gH9k', status: 'pending',
    customerName: 'Ana', unitName: 'Hauer', customerPhone: '5541999991234', items: [], fulfillment: 'pickup', subtotalCents: 5000,
  };
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  const requests = [];
  context.adminRequest = async (...args) => { requests.push(args); return {}; };
  context.refreshOrders = async (view) => { context.refreshedView = view; };
  context.highlightOrder = (id) => { context.highlighted = id; };
  context.showFeedback = (text) => { context.feedback = text; };
  const button = { dataset: { orderId: order.id, orderAction: 'reject' }, disabled: false };

  // Desistir ("Voltar" ou Esc) não envia nada.
  let pending = context.performOrderAction(button);
  assert.equal(dialog.open, true);
  assert.equal(input.value, '');
  assert.equal(orderLabel.textContent, 'Pedido 1812153045 · Ana');
  dialog.close('cancel');
  await pending;
  assert.equal(requests.length, 0);

  // A sugestão preenche o motivo; espaços extras somem.
  pending = context.performOrderAction(button);
  listeners.click[0]({ target: { closest: () => ({ dataset: { rejectSuggestion: 'Fora da área de entrega' } }) } });
  assert.equal(input.value, 'Fora da área de entrega');
  input.value = '  Fora  da área   de entrega ';
  dialog.close('confirm');
  await pending;
  assert.equal(requests[0][0], `/api/admin/orders/${order.id}/reject`);
  assert.deepEqual(JSON.parse(requests[0][1].body), { reason: 'Fora da área de entrega' });
  assert.equal(context.refreshedView, 'history');
  assert.equal(context.highlighted, order.id);
  assert.equal(vm.runInContext(`adminState.openOrderMessages.has('${order.id}')`, context), true);
  assert.match(context.feedback, /Revisar no WhatsApp/);
  assert.equal(listeners.click.length, 1, 'as sugestões são ligadas uma vez só');

  // Sem motivo, vai vazio (o Worker grava NULL).
  pending = context.performOrderAction(button);
  dialog.close('confirm');
  await pending;
  assert.deepEqual(JSON.parse(requests[1][1].body), { reason: '' });

  const message = context.buildOrderRejectionMessage({ ...order, status: 'rejected', rejectionReason: 'Esgotado' });
  assert.match(message, /^Olá, Ana! 🧁\n\nRecebemos o seu pedido \*1812153045\* na \*La Bolaria Hauer\*, mas infelizmente/);
  assert.match(message, /\n\nMotivo: Esgotado\.\n\n📦 Detalhes do pedido: https:\/\/la\.bolaria\.workers\.dev\/p\/aB3dE5gH9k\n/);
  assert.doesNotMatch(context.buildOrderRejectionMessage({ ...order, rejectionReason: null }), /Motivo/);

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="reject-dialog"[\s\S]*?<input id="reject-reason" type="text" maxlength="200"/);
  for (const suggestion of ['Esgotado', 'Fora da área de entrega', 'Loja fechada']) {
    assert.match(html, new RegExp(`data-reject-suggestion="${suggestion}"`));
  }
});

test('I23: order cards show the route for deliveries and the rejection reason and message', () => {
  const list = { innerHTML: '' };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev' },
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#orders-list' ? list : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
    URL,
  });
  context.updateOrderStatusFilter = () => {};
  const base = {
    id: 'o1', number: '1', status: 'pending', customerName: 'Ana', unitName: 'Hauer', customerPhone: '5541999991234',
    items: [], fulfillment: 'delivery', deliveryAddress: 'Rua A, 1', subtotalCents: 1000, createdAt: Date.now(), statusUpdatedAt: Date.now(),
    routeUrl: 'https://www.google.com/maps/dir/?api=1&origin=Loja&destination=Rua%20A',
  };
  vm.runInContext(`adminState.orderView = 'pending'; adminState.orders = [${JSON.stringify(base)}]`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&#38;origin=Loja&#38;destination=Rua%20A"[^>]*>🗺️ Ver rota<\/a> Acima de 7 km/);

  vm.runInContext(`adminState.orders = [${JSON.stringify({ ...base, routeUrl: 'javascript:alert(1)' })}]`, context);
  context.renderOrders();
  assert.doesNotMatch(list.innerHTML, /Ver rota|javascript:/);

  vm.runInContext(`adminState.orderView = 'history'; adminState.orderStatusFilter = 'all'; adminState.orders = [${JSON.stringify({ ...base, status: 'rejected', rejectionReason: 'Loja <fechada>' })}]`, context);
  context.renderOrders();
  assert.match(list.innerHTML, /Motivo da recusa:<\/span> Loja &#60;fechada&#62;/);
  assert.match(list.innerHTML, /Mensagem de recusa para WhatsApp/);
  assert.match(list.innerHTML, /api\.whatsapp\.com\/send\?phone=5541999991234/);
  assert.doesNotMatch(list.innerHTML, /Ver rota/, 'pedido recusado não precisa de rota');
});

test('I23: new pending orders ring, flash the title and wake the standby screen', async () => {
  const timers = [];
  const doc = { title: 'Painel · La Bolaria', visibilityState: 'visible', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const notes = [];
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev', addEventListener() {} },
    document: doc,
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearInterval() {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    URL,
  });
  let pendingOrders = [{ id: 'a', customerName: 'Ana', unitName: 'Hauer' }];
  context.adminRequest = async (path) => { assert.equal(path, '/api/admin/orders?view=pending'); return { orders: pendingOrders }; };
  context.showFeedback = (text) => notes.push(text);
  context.isStandbyVisible = () => false;
  context.renderOrders = () => { context.rendered = (context.rendered || 0) + 1; };
  let rings = 0;
  context.playOrderAlertSound = () => { rings += 1; };
  vm.runInContext("adminState.token = 't'; adminState.orderView = 'pending'", context);

  assert.deepEqual([...context.newPendingIds(null, pendingOrders)], []);
  context.startOrderAlerts();
  await flush();
  assert.equal(timers.at(-1).ms, 10000);
  assert.equal(rings, 0, 'a primeira consulta só registra o que já existia');

  pendingOrders = [...pendingOrders, { id: 'b', customerName: 'Bia', unitName: 'Hauer' }];
  await context.pollPendingOrders();
  assert.equal(rings, 1);
  assert.equal(vm.runInContext("standbyBoard.fresh.has('b')", context), true, 'destacado no quadro da tela de descanso');
  assert.equal(doc.title, '🔔 (1) Pedido novo!');
  assert.match(notes.at(-1), /Pedido novo de Bia · Hauer/);
  assert.equal(vm.runInContext('adminState.orders.length', context), 2, 'a lista de pendentes já mostra o pedido novo');

  await context.pollPendingOrders();
  assert.equal(rings, 1, 'o mesmo pedido não toca de novo');

  context.handleOrderAlertInteraction();
  assert.equal(doc.title, 'Painel · La Bolaria');
  assert.equal(vm.runInContext('standbyBoard.fresh.size', context), 0);
  context.stopOrderAlerts();
  assert.equal(vm.runInContext('orderAlerts.knownIds', context), null);
});

test('PDF receipt links are validated and added to the approval message', async () => {
  const context = loadAdminScripts( {
    window: { LABOLARIA_API_URL: 'https://cleia.example' },
    URL,
  });
  const order = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    status: 'approved',
    customerName: 'Cliente',
    unitName: 'Loja',
    items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 2500 }],
    fulfillment: 'pickup',
    subtotalCents: 2500,
    deliveryFeeCents: null,
  };
  vm.runInContext(`adminState.orders = [${JSON.stringify(order)}]`, context);
  context.renderOrders = () => {};
  context.showFeedback = (text) => { context.feedback = text; };
  const button = { dataset: { orderId: order.id }, disabled: false };
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const goodUrl = `https://cleia.example/api/order-receipts/${order.id}.pdf?token=abc`;

  context.adminRequest = async () => ({ url: `https://evil.example/api/order-receipts/${order.id}.pdf?token=abc`, expiresAt });
  await assert.rejects(context.generateOrderReceiptLink(button), /link de PDF inválido/);
  context.adminRequest = async () => ({ url: goodUrl, expiresAt: expiresAt + 60_000 });
  await assert.rejects(context.generateOrderReceiptLink(button), /link de PDF inválido/);
  assert.equal(button.disabled, false);

  context.adminRequest = async (path) => { context.requestedPath = path; return { url: goodUrl, expiresAt }; };
  await context.generateOrderReceiptLink(button);
  assert.equal(context.requestedPath, `/api/admin/orders/${order.id}/receipt-link`);
  assert.match(context.feedback, /Link do PDF gerado\. Ele vale até .* e foi incluído na mensagem de aprovação\./);
  assert.match(context.buildOrderApprovalMessage(order), /Pagamento: na retirada na loja\./);
  assert.doesNotMatch(context.buildOrderApprovalMessage(order), /PDF do pedido|order-receipts/);

  vm.runInContext(`adminState.orders[0].status = 'pending'`, context);
  await assert.rejects(context.generateOrderReceiptLink(button), /só pode ser gerado para um pedido aprovado/);
});

test('cardapio requires an address for delivery, keeps phone optional and explains manual freight', () => {
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');

  assert.match(html, /id="customer-name"/);
  assert.match(html, /id="customer-phone"/);
  assert.match(html, /Seu WhatsApp <span[^>]*>\(com DDD\)/);
  assert.match(html, /id="customer-phone"[^>]*required/);
  assert.match(html, /id="customer-saved" class="hidden[^"]*"/);
  assert.match(html, /<button type="button" id="customer-forget"[^>]*>Não é você\? Limpar<\/button>/);
  assert.match(html, /id="delivery-address"/);
  assert.doesNotMatch(html, /<select id="bag-fulfillment"/);
  assert.match(html, /type="radio" name="fulfillment" value="pickup" checked/);
  assert.match(html, /<label id="delivery-option" class="fulfillment-option">[\s\S]*?type="radio" name="fulfillment" value="delivery"/);
  assert.match(html, /acima de 7 km/);
  // Endereço numa caixa só, e o formulário inteiro rola junto com a lista (sem altura máxima no rodapé).
  assert.doesNotMatch(html, /delivery-address-details/);
  assert.doesNotMatch(script, /delivery-address-details|addressDetails/);
  assert.match(html, /placeholder="Rua, número, complemento e bairro"/);
  assert.match(html, /<div id="bag-scroll" class="[^"]*overflow-y-auto[^"]*">\s*(?:<!--[^>]*-->\s*<div id="launch-result"[\s\S]*?<\/div>\s*<\/div>\s*)?<ul id="bag-list"/);
  assert.doesNotMatch(html, /id="bag-footer" class="[^"]*(max-h|overflow)/);
  assert.match(html, /Frete a combinar com a loja/);
  assert.doesNotMatch(html, /maps\.js|delivery-place-id|12 km|Maps API/i);
  assert.match(script, /address\.required = deliverySelected/);
  assert.match(script, /\/api\/orders/);
  // I23: a rota e o frete a combinar ficam no painel (a loja confere ao aprovar).
  assert.doesNotMatch(script, /order\.routeUrl|Revise e envie a mensagem no WhatsApp/);
});

test('delivery address becomes required only when delivery is selected', () => {
  const elements = {
    'delivery-fields': { classList: { toggle(_className, hidden) { this.hidden = hidden; } } },
    'bag-fulfillment': {
      value: 'pickup',
      radios: { pickup: { checked: true }, delivery: { checked: false } },
      addEventListener(_event, listener) { this.listener = listener; },
      querySelector(selector) {
        if (selector.includes(':checked')) {
          const value = Object.keys(this.radios).find((key) => this.radios[key].checked);
          return value ? { value } : null;
        }
        return this.radios[selector.match(/value="(\w+)"/)[1]];
      },
      select(value) {
        for (const key of Object.keys(this.radios)) this.radios[key].checked = key === value;
      },
    },
    'delivery-address': { required: true, value: 'old address', focus() { this.focused = true; }, addEventListener() {} },
  };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    window: { location: { search: '' } },
    document: {
      addEventListener() {},
      querySelector(selector) { return elements[selector.slice(1)]; },
    },
  });
  // Sem origem de entrega cadastrada, a opção Entrega continua disponível.
  vm.runInContext("unidades = [{ id: 'store-1', deliveryEnabled: false }]; state.unidadeId = 'store-1'", context);
  context.setupDeliveryOption();

  assert.equal(elements['delivery-address'].required, false);
  assert.equal(elements['delivery-address'].value, '');
  elements['bag-fulfillment'].select('delivery');
  elements['bag-fulfillment'].listener({ type: 'change' });
  assert.equal(elements['delivery-fields'].classList.hidden, false);
  assert.equal(elements['delivery-address'].required, true);
  assert.equal(elements['delivery-address'].focused, true);
  elements['bag-fulfillment'].select('pickup');
  elements['bag-fulfillment'].listener({ type: 'change' });
  assert.equal(elements['delivery-address'].required, false);
  assert.equal(elements['delivery-fields'].classList.hidden, true);
});

function loadMenuScript({ fetch, storage = {} } = {}) {
  const status = { textContent: '', classList: { hidden: true, toggle(_name, value) { this.hidden = value; } } };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    console: { error() {} },
    fetch,
    localStorage: {
      getItem: (key) => storage[key] ?? null,
      setItem: (key, value) => { storage[key] = value; },
    },
    window: { location: { search: '?unidade=store-1' }, LABOLARIA_API_URL: 'https://cleia.example' },
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#menu-status' ? status : null),
      createElement: () => {
        const element = { set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } };
        return element;
      },
    },
  });
  return { context, status, storage };
}

test('cardapio has no hardcoded catalog or generated illustrations', () => {
  const script = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /Bolo de Cenoura|cakeSvg|arteAutomatica|SABORES|svgPiscininha/);
  assert.match(script, /\/api\/menu/);
});

test('cardapio keeps the saved bag when the menu request fails', async () => {
  const storage = { 'labolaria-store-1:sacola': JSON.stringify({ 'p-1': 2 }) };
  const { context, status } = loadMenuScript({
    storage,
    fetch: async () => { throw new Error('offline'); },
  });
  await context.loadRemoteMenu();
  assert.equal(storage['labolaria-store-1:sacola'], JSON.stringify({ 'p-1': 2 }));
  assert.match(status.textContent, /Não foi possível carregar o cardápio/);
  assert.equal(status.classList.hidden, false);
});

test('cardapio restores priced, available bag items and shows the category icon without a photo', async () => {
  const storage = { 'labolaria-store-1:sacola': JSON.stringify({ 'p-1': 2, 'p-2': 1, removido: 3 }) };
  const { context } = loadMenuScript({
    storage,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        units: [{ id: 'store-1', nome: 'Loja', whatsapp: '5541999991234' }],
        categories: [{ id: 'c-1', nome: 'Bolos', icone: 'cake-slice', cor: '#C9852C' }],
        products: [
          { id: 'p-1', nome: 'Bolo', categoria: 'c-1', preco: 25, disponivel: true, imagem: '' },
          { id: 'p-2', nome: 'Pudim', categoria: 'c-1', preco: 10, disponivel: false, imagem: '' },
          { id: 'p-3', nome: 'Sem preço', categoria: 'c-1', preco: null, disponivel: true, imagem: '' },
        ],
      }),
    }),
  });
  await context.loadRemoteMenu();
  // Só o Bolo: o Pudim está "Fora do cardápio" e o outro não tem preço.
  assert.equal(vm.runInContext('bolos.length', context), 1);
  assert.equal(JSON.stringify(vm.runInContext('state.sacola', context)), JSON.stringify({ 'p-1': 2 }));
  assert.equal(storage['labolaria-store-1:sacola'], JSON.stringify({ 'p-1': 2 }));
  const visual = vm.runInContext('productVisual(bolos[0])', context);
  assert.match(visual, /data-lucide="cake-slice"/);
  assert.match(visual, /color:#C9852C/);
  const photo = vm.runInContext("productVisual({ ...bolos[0], imagem: 'https://cleia.example/media/a.webp' })", context);
  assert.match(photo, /<img src="https:\/\/cleia\.example\/media\/a\.webp"/);
});

test('cardapio shows only the products of the open store and hides categories left empty', async () => {
  const storage = { 'labolaria-store-1:sacola': JSON.stringify({ 'p-1': 1, 'p-2': 1 }) };
  const { context } = loadMenuScript({
    storage,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        units: [{ id: 'store-1', nome: 'Hauer', whatsapp: '5541999991234' }, { id: 'store-2', nome: 'Centro', whatsapp: '5541999995678' }],
        categories: [
          { id: 'c-1', nome: 'Bolos', icone: 'cake', cor: '#688048' },
          { id: 'c-2', nome: 'Salgados', icone: 'sandwich', cor: '#688048' },
        ],
        products: [
          { id: 'p-1', nome: 'Bolo de Cenoura', categoria: 'c-1', preco: 25, disponivel: true, imagem: '' },
          { id: 'p-2', nome: 'Bolo de Pamonha', categoria: 'c-1', preco: 30, disponivel: true, imagem: '', lojas: ['store-2'] },
          { id: 'p-3', nome: 'Pão de queijo', categoria: 'c-2', preco: 8, disponivel: true, imagem: '', lojas: ['store-2'] },
          { id: 'p-4', nome: 'Broa', categoria: 'c-1', preco: 12, disponivel: true, imagem: '', lojas: ['store-1', 'store-2'] },
        ],
      }),
    }),
  });
  await context.loadRemoteMenu();
  assert.deepEqual([...vm.runInContext('bolos.map((b) => b.id)', context)], ['p-1', 'p-4']);
  assert.deepEqual([...vm.runInContext('categorias.map((c) => c.id)', context)], ['todos', 'c-1']);
  // A sacola guardada perde o produto que não é desta loja.
  assert.equal(storage['labolaria-store-1:sacola'], JSON.stringify({ 'p-1': 1 }));
});

test('cardapio: o esgotado sai da sacola sozinho (ao abrir e a cada minuto) e cobertura só vai com bolo', async () => {
  const storage = { 'labolaria-store-1:sacola': JSON.stringify({ bolo: 2, broa: 5, cobertura: 1 }) };
  let estoque = { bolo: 0, broa: 3 };
  const { context } = loadMenuScript({
    storage,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        units: [{ id: 'store-1', nome: 'Hauer', whatsapp: '5541999991234', estoque: { ...estoque } }],
        categories: [
          { id: 'bolos', nome: 'Bolos', icone: 'cake', cor: '#688048', precisaBolo: false },
          { id: 'coberturas', nome: 'Coberturas no Bolo', icone: 'paintbrush', cor: '#688048', precisaBolo: true },
        ],
        products: [
          { id: 'bolo', nome: 'Bolo de Cenoura', categoria: 'bolos', preco: 25, disponivel: true, imagem: '', controlaEstoque: true },
          { id: 'broa', nome: 'Broa', categoria: 'bolos', preco: 12, disponivel: true, imagem: '', controlaEstoque: true },
          { id: 'cobertura', nome: 'Cobertura de Brigadeiro', categoria: 'coberturas', preco: 8, disponivel: true, imagem: '' },
        ],
      }),
    }),
  });
  await context.loadRemoteMenu();
  // Ao abrir: o bolo esgotado sai, a broa fica no que tem de estoque, e o aviso espera a tela.
  assert.equal(JSON.stringify(vm.runInContext('state.sacola', context)), JSON.stringify({ broa: 3, cobertura: 1 }));
  assert.deepEqual([...vm.runInContext('pendingBagNotices', context)], [
    'Bolo de Cenoura esgotou e saiu do seu pedido', 'Só restam 3 de Broa: ajustamos a quantidade',
  ]);
  // Cobertura: precisa de um bolo (a broa conta, é de categoria sem a marca).
  assert.equal(context.needsCake('cobertura'), true);
  assert.equal(context.needsCake('broa'), false);
  assert.equal(context.bagHasCake(), true);
  assert.deepEqual([...context.toppingsWithoutCake()], []);
  vm.runInContext("state.sacola = { cobertura: 1 }", context);
  assert.equal(context.bagHasCake(), false);
  assert.deepEqual([...context.toppingsWithoutCake()], ['cobertura']);
  // 0037: categoria com "Conta como bolo" desmarcado (pudim, broa…) não libera a cobertura.
  vm.runInContext("menuCategorias.find((category) => category.id === 'bolos').contaComoBolo = false; state.sacola = { broa: 1, cobertura: 1 }", context);
  assert.equal(context.countsAsCake('broa'), false);
  assert.equal(context.bagHasCake(), false);
  assert.deepEqual([...context.toppingsWithoutCake()], ['cobertura']);
  vm.runInContext("menuCategorias.find((category) => category.id === 'bolos').contaComoBolo = true", context);

  // A cada minuto: a broa esgotou com a página aberta e sai da sacola, com aviso.
  const toasts = [];
  context.renderGrid = () => {};
  context.renderBag = () => {};
  context.showToast = (text) => toasts.push(text);
  vm.runInContext("state.sacola = { broa: 2, cobertura: 1 }", context);
  estoque = { bolo: 0, broa: 0 };
  await context.refreshStock();
  assert.equal(JSON.stringify(vm.runInContext('state.sacola', context)), JSON.stringify({ cobertura: 1 }));
  assert.deepEqual(toasts, ['📦 Broa esgotou e saiu do seu pedido.']);
  // Sem mudança no estoque: nada acontece.
  await context.refreshStock();
  assert.equal(toasts.length, 1);
});

test('cardapio keeps one card per product and stores each chosen size separately in the bag', async () => {
  const storage = {
    'labolaria-store-1:sacola': JSON.stringify({ 'cake-1|v-baby': 1, 'cake-1|v-medio': 2, 'cake-1': 1, 'cake-1|sumiu': 1 }),
  };
  const { context } = loadMenuScript({
    storage,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        units: [],
        categories: [{ id: 'c-1', nome: 'Bolos', icone: 'cake', cor: '#688048' }],
        products: [{
          id: 'cake-1', nome: 'Bolo de Cenoura', categoria: 'c-1', preco: 22, disponivel: true, imagem: '',
          tamanhos: [
            { id: 'v-baby', nome: 'Baby', preco: 22, disponivel: true },
            { id: 'v-medio', nome: 'Médio', preco: 26, disponivel: false },
            { id: 'v-grande', nome: 'Grande', preco: 36, disponivel: true },
          ],
        }],
      }),
    }),
  });
  await context.loadRemoteMenu();
  // Só o tamanho disponível e existente sobrevive; produto com tamanhos não aceita chave sem tamanho.
  assert.equal(JSON.stringify(vm.runInContext('state.sacola', context)), JSON.stringify({ 'cake-1|v-baby': 1 }));

  const product = vm.runInContext('bolos[0]', context);
  assert.equal(vm.runInContext('selectedSize(bolos[0]).id', context), 'v-baby', 'médio indisponível: o primeiro disponível');
  // Com o médio disponível, ele já vem marcado (Médio, Média, "Medio (12 fatias)"), sem perder a escolha do cliente.
  for (const nome of ['Médio', 'Média', 'Medio (12 fatias)']) {
    const sizes = JSON.stringify([
      { id: 'b', nome: 'Baby', preco: 22, disponivel: true },
      { id: 'm', nome, preco: 26, disponivel: true },
      { id: 'g', nome: 'Grande', preco: 36, disponivel: true },
    ]);
    assert.equal(vm.runInContext(`selectedSize({ id: 'x', tamanhos: ${sizes} }).id`, context), 'm', nome);
  }
  assert.equal(vm.runInContext(`selectedSize({ id: 'x', tamanhos: [{ id: 'b', nome: 'Baby', preco: 1 }, { id: 'g', nome: 'Grande', preco: 2 }] }).id`, context), 'b', 'sem médio: o primeiro');
  vm.runInContext("state.tamanhoEscolhido.y = 'g'", context);
  assert.equal(vm.runInContext(`selectedSize({ id: 'y', tamanhos: [{ id: 'm', nome: 'Médio', preco: 1 }, { id: 'g', nome: 'Grande', preco: 2 }] }).id`, context), 'g', 'a escolha do cliente vale');
  // O Médio está "Fora do cardápio": nem aparece na escolha (I10).
  const picker = context.sizePickerHtml(product);
  assert.equal((picker.match(/role="radio"/g) || []).length, 2);
  assert.doesNotMatch(picker, /data-size="v-medio"/);

  vm.runInContext("state.tamanhoEscolhido['cake-1'] = 'v-grande'", context);
  assert.equal(context.priceHtml(product).replace(/\s/g, ' '), 'R$ 36,00');
  assert.match(context.actionHtml(product), /data-add="cake-1\|v-grande"/);
  vm.runInContext("state.sacola['cake-1|v-grande'] = 2", context);
  assert.equal(context.bagSubtotalCents(), 2200 + 2 * 3600);
  assert.equal(context.bagEntry('cake-1|v-grande').nome, 'Bolo de Cenoura · Grande');
  assert.equal(context.bagEntry('cake-1|v-medio'), null);
});

test('admin size rows are validated and the product list shows the starting price', () => {
  const context = loadAdminScripts();
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.collectProductSizes([
      { id: 'v-1', nome: ' Baby ', preco: '22', controlaEstoque: true },
      { id: '', nome: 'Grande', preco: '36.5', controlaEstoque: false },
      { id: '', nome: 'Festa', preco: '90', controlaEstoque: true, sobEncomenda: true, disponivel: false },
      { id: '', nome: '', preco: '' },
    ]))),
    [
      { id: 'v-1', nome: 'Baby', preco: 22, controlaEstoque: true, sobEncomenda: false, disponivel: true },
      { nome: 'Grande', preco: 36.5, controlaEstoque: false, sobEncomenda: false, disponivel: true },
      { nome: 'Festa', preco: 90, controlaEstoque: true, sobEncomenda: true, disponivel: false },
    ],
  );
  assert.equal(context.collectProductSizes([{ nome: 'Pote', preco: '0.29' }])[0].preco, 0.29);
  assert.throws(() => context.collectProductSizes([{ nome: 'Baby', preco: '1' }, { nome: 'baby', preco: '2' }]), /repetido/);
  assert.throws(() => context.collectProductSizes([{ nome: 'Baby', preco: '' }]), /preço do tamanho "Baby"/);
  assert.throws(() => context.collectProductSizes([{ nome: '', preco: '10' }]), /nome/);
  assert.throws(() => context.collectProductSizes([{ nome: 'Baby', preco: '1.234' }]), /preço/);
  assert.match(
    context.productPriceSummary({ preco: 22, tamanhos: [{ preco: 36 }, { preco: 22 }, { preco: 26 }] }).replace(/\s/g, ' '),
    /^3 tamanhos · a partir de R\$ 22,00$/,
  );
  assert.match(context.productPriceSummary({ preco: 15, tamanhos: [] }).replace(/\s/g, ' '), /^R\$ 15,00$/);
});

test('fixed delivery fee: shows only after an address with a number', () => {
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    URL,
    window: { location: { search: '', origin: 'https://cleia.example' } },
  });
  vm.runInContext(
    "unidades = [{ id: 'store-1', nome: 'Loja', whatsapp: '5541999991234', deliveryFeeCents: 800 }]; state.unidadeId = 'store-1'",
    context,
  );
  assert.equal(context.deliveryAddressReady('Rua'), false);
  assert.equal(context.deliveryAddressReady('Rua das Flores'), false);
  assert.equal(context.deliveryAddressReady('Rua das Flores, 10'), true);
  assert.equal(context.deliveryFeeLabel(0), 'Frete grátis');
  assert.match(context.deliveryFeeLabel(800), /^R\$\s*8,00$/);
});

test('WhatsApp field accepts only digits and formats them as a Brazilian phone', () => {
  const context = loadScript('../public/script/cardapio.js', { URLSearchParams, window: { location: { search: '' } } });
  assert.equal(context.formatPhoneInput('41abc9'), '(41) 9');
  assert.equal(context.formatPhoneInput('4133334444'), '(41) 3333-4444');
  assert.equal(context.formatPhoneInput('41999991234'), '(41) 99999-1234');
  assert.equal(context.formatPhoneInput('+55 41 99999-1234'), '(41) 99999-1234');
  assert.equal(context.formatPhoneInput('419999912345678'), '(41) 99999-1234');
  assert.equal(context.formatPhoneInput(''), '');
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /id="customer-phone"[^>]*maxlength="15"[^>]*inputmode="numeric"/);
});

test('choosing a category scrolls only the chip bar sideways and never pushes the page down', () => {
  const chipScrolls = [];
  const windowScrolls = [];
  const chip = (id, offsetLeft) => ({ dataset: { categoria: id }, offsetLeft, offsetWidth: 80, setAttribute() {},
    scrollIntoView() { throw new Error('scrollIntoView rola a página inteira'); } });
  const buttons = [chip('todos', 0), chip('bolos', 400)];
  const chips = { clientWidth: 300, querySelectorAll: () => buttons, scrollTo: (options) => chipScrolls.push(options) };
  let resultsTop = 300;
  const elements = {
    '#chips': chips,
    'section[aria-label="Buscar e filtrar"]': { getBoundingClientRect: () => ({ bottom: 180 }) },
    '#result-info': { getBoundingClientRect: () => ({ top: resultsTop }) },
  };
  const context = loadScript('../public/script/cardapio.js', {
    URL, URLSearchParams,
    history: { replaceState() {} },
    window: { location: { search: '', href: 'https://cleia.example/pages/cardapio' }, scrollY: 900,
      scrollTo: (options) => windowScrolls.push(options) },
    document: {
      addEventListener() {},
      querySelector: (selector) => elements[selector] ?? null,
      querySelectorAll: (selector) => (selector === '#chips [data-categoria]' ? buttons : []),
    },
  });
  context.renderGrid = () => {};

  // No topo (lista abaixo da barra): só a faixa de categorias rola, centralizando o botão.
  context.selectCategoria('bolos');
  const plain = (value) => JSON.parse(JSON.stringify(value)); // objetos criados dentro do vm
  assert.deepEqual(plain(chipScrolls), [{ left: 290, behavior: 'smooth' }]);
  assert.deepEqual(windowScrolls, []);

  // Já no meio da lista: volta para o começo dela, logo abaixo da barra fixa.
  resultsTop = -500;
  context.selectCategoria('todos');
  assert.deepEqual(plain(windowScrolls), [{ top: 900 - 500 - 180 - 8, behavior: 'auto' }]);
});

test('home page presents the Curitiba franchise stores, the official site and the admin area, without login', () => {
  const html = readFileSync(new URL('../public/pages/stores.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../public/script/stores.js', import.meta.url), 'utf8');

  assert.match(html, /La Bolaria\s*<span[^>]*>Curitiba<\/span>/);
  // A escolha da loja vem antes da apresentação das lojas franqueadas.
  assert.ok(html.indexOf('id="store-list"') < html.indexOf('id="franchise-heading"'));
  assert.match(html, /<title>La Bolaria Curitiba/);
  assert.match(html, /lojas franqueadas da La Bolaria em Curitiba/);
  assert.match(html, /<a href="https:\/\/labolaria\.com\.br\/"[^>]*>\s*Site oficial La Bolaria/);
  assert.match(html, /<a href="\/pages\/admin"[^>]*>[\s\S]*?Área do franqueado/);
  assert.match(html, /<h1 id="stores-heading"[^>]*>Escolha sua loja/);
  assert.match(html, /script\/stores\.js\?v=\d+/);
  assert.doesNotMatch(html, /Cléia|google-signin-button|acesso-administrativo/);
  assert.doesNotMatch(script, /accounts\.google\.com|\/api\/auth\/google|labolaria-admin-token/);
});

test('every public page has the "Área do franqueado" button to the admin page in the footer', () => {
  for (const file of ['../public/linktree.html', '../public/pages/cardapio.html', '../public/pages/stores.html', '../public/pages/loja-nao-encontrada.html']) {
    const html = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(html, /<a href="\/pages\/admin" class="admin-access"><svg[^>]*aria-hidden="true">.*?<\/svg>Área do franqueado<\/a>/, file);
    assert.doesNotMatch(html, />Acesso administrativo<\/a>/, file);
    assert.doesNotMatch(html, /#acesso-administrativo/, file);
  }
});

test('without a session the panel shows the login card with "La Bolaria" and the store label', () => {
  const nodes = {};
  const node = (id) => (nodes[id] ||= { id, textContent: '', classList: fakeClassList() });
  const labels = [{ textContent: '' }, { textContent: '' }];
  const store = {};
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { replace() { assert.fail('não redireciona'); } } },
    document: { addEventListener() {}, querySelector: (selector) => node(selector.slice(1)), querySelectorAll: (selector) => (selector === '[data-store-label]' ? labels : []) },
    localStorage: { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } },
  });
  context.setAuthenticated(false);
  assert.equal(nodes['login-panel'].classList.contains('hidden'), false);
  assert.equal(nodes['admin-panel'].classList.contains('hidden'), true);

  // Uma loja: o nome dela, em maiúsculas; várias ou nenhuma: só CURITIBA.
  assert.equal(context.storeLabelText([{ nome: 'Hauer' }]), 'HAUER · CURITIBA');
  assert.equal(context.storeLabelText([{ nome: 'Hauer' }, { nome: 'Água Verde' }]), 'HAUER · ÁGUA VERDE · CURITIBA', 'cada loja antes de Curitiba');
  assert.equal(context.storeLabelText([]), 'CURITIBA');
  assert.equal(context.storeLabelText(undefined), 'CURITIBA');
  store['labolaria-welcome'] = '{"managerGreeting":"Olá,"}';
  context.applyStoreLabel([{ nome: 'Hauer' }]);
  assert.deepEqual(labels.map((label) => label.textContent), ['HAUER · CURITIBA', 'HAUER · CURITIBA']);
  assert.equal(context.readCachedStoreLabel(), 'HAUER · CURITIBA', 'guardado para a próxima abertura');
  assert.equal(store['labolaria-welcome'], undefined, 'a saudação antiga sai do aparelho');
  store['labolaria-store-label'] = '<b>x</b>';
  assert.equal(context.readCachedStoreLabel(), 'CURITIBA', 'cópia estranha não é usada');
});

test('the panel standby screen shows after 5 idle minutes, only with a session, and wakes on movement', () => {
  const nodes = {};
  const node = (id) => (nodes[id] ||= { id, textContent: '', classList: fakeClassList() });
  const store = {};
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test' },
    document: { addEventListener() {}, querySelector: (selector) => node(selector.slice(1)) },
    localStorage: { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem() {} },
  });
  const visible = () => !node('standby').classList.contains('hidden');
  const t0 = 1_000_000;

  // Sem sessão, nunca aparece.
  vm.runInContext("adminState.token = ''", context);
  context.markActivity(t0);
  assert.equal(context.checkStandbyIdle(t0 + 6 * 60_000), false);
  assert.equal(visible(), false);

  vm.runInContext("adminState.token = 'token'", context);
  context.markActivity(t0);
  assert.equal(context.checkStandbyIdle(t0 + 4 * 60_000), false, 'antes dos 5 min');
  context.handleStandbyActivity({ type: 'mousemove' }, t0 + 4 * 60_000);
  assert.equal(context.checkStandbyIdle(t0 + 6 * 60_000), false, 'o uso reinicia a contagem');
  assert.equal(context.checkStandbyIdle(t0 + 9 * 60_000), true, '5 min depois do último uso');
  assert.equal(visible(), true);

  // O mousemove logo depois de aparecer não fecha; o seguinte fecha.
  const shown = t0 + 9 * 60_000;
  context.handleStandbyActivity({ type: 'mousemove' }, shown + 200);
  assert.equal(visible(), true);
  context.handleStandbyActivity({ type: 'mousemove' }, shown + 1500);
  assert.equal(visible(), false);

  // O clique que vem logo depois de fechar não chega ao que estava embaixo.
  let stopped = false;
  const click = { preventDefault() {}, stopPropagation() { stopped = true; } };
  assert.equal(context.guardStandbyClick(click, shown + 1600), true);
  assert.equal(stopped, true);
  assert.equal(context.guardStandbyClick(click, shown + 3000), false);

  // Tecla fecha sem acionar o botão em foco.
  context.showStandby(shown + 5000);
  let prevented = false;
  context.handleStandbyActivity({ type: 'keydown', preventDefault() { prevented = true; } }, shown + 5100);
  assert.equal(prevented, true);
  assert.equal(visible(), false);

  // Sair esconde a tela de espera.
  context.showStandby(shown + 9000);
  context.setAuthenticated(false);
  assert.equal(visible(), false);
});

test('I22: the standby screen lists pending and upcoming scheduled orders in large type, without private data', async () => {
  const fakeList = () => ({ innerHTML: '', closest() { return this.section; }, section: { hidden: true } });
  const nodes = {
    '#standby': { classList: fakeClassList() },
    '#standby-board': { hidden: true },
    '#standby-pending': fakeList(),
    '#standby-scheduled': fakeList(),
    '[data-standby-count="pending"]': { textContent: '' },
    '[data-standby-count="scheduled"]': { textContent: '' },
  };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev' },
    document: {
      addEventListener() {},
      querySelector: (selector) => nodes[selector] ?? null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
    URL,
  });
  const today = context.brasiliaDateKey();
  const order = (fields) => ({
    id: 'p1', status: 'pending', customerName: 'Ana Maria Souza', customerPhone: '5541999991234', unitName: 'Hauer',
    fulfillment: 'delivery', deliveryAddress: 'Rua Secreta, 99', notes: 'apto 12',
    items: [{ quantity: 2, name: 'Bolo <Cenoura>' }], createdAt: Date.parse('2026-12-18T17:05:00Z'), ...fields,
  });
  const pending = [order({}), ...Array.from({ length: 9 }, (_, index) => order({ id: `x${index}`, customerName: `Cliente${index}` }))];
  const scheduled = [
    order({ id: 's1', status: 'approved', scheduledDate: today, scheduledLabel: 'sex 18/12 · 15h–18h', customerName: 'Bia', fulfillment: 'pickup', progress: 'preparing' }),
    order({ id: 's2', status: 'approved', scheduledDate: '2099-01-01', scheduledLabel: 'qui 01/01 · 9h–12h', customerName: 'Futuro' }),
    order({ id: 's3', status: 'pending', scheduledDate: today, scheduledLabel: 'sex 18/12 · 9h–12h', customerName: 'Pendente' }),
    order({ id: 's4', status: 'approved', scheduledDate: today, scheduledLabel: 'sex 18/12 · 9h–12h', customerName: 'Entregue', progress: 'delivered' }),
  ];
  const requests = [];
  context.adminRequest = async (path) => {
    requests.push(path);
    return { orders: path.endsWith('pending') ? pending : scheduled };
  };
  vm.runInContext("adminState.token = 't'; adminState.session = { role: 'admin' }; adminState.units = [{ id: 'a' }, { id: 'b' }]", context);
  await context.refreshStandbyBoard();
  assert.deepEqual(requests, ['/api/admin/orders?view=pending', '/api/admin/orders?view=scheduled']);

  const pendingHtml = nodes['#standby-pending'].innerHTML;
  assert.match(pendingHtml, /standby__time">14:05<\/span>/, 'hora de Brasília');
  assert.match(pendingHtml, /<b>Ana<\/b> <span class="standby__unit">Hauer<\/span>/);
  assert.match(pendingHtml, /2× Bolo &#60;Cenoura&#62;/);
  assert.doesNotMatch(pendingHtml, /Maria|Souza|99999|Secreta|apto/, 'sem sobrenome, telefone, endereço nem observações');
  assert.equal((pendingHtml.match(/class="standby__row/g) || []).length, 8);
  assert.match(pendingHtml, /\+ 2 pedidos/);
  assert.equal(nodes['[data-standby-count="pending"]'].textContent, '10');

  const scheduledHtml = nodes['#standby-scheduled'].innerHTML;
  assert.match(scheduledHtml, /<span class="standby__day">Hoje<\/span>15h–18h<\/span>[\s\S]*<b>Bia<\/b>[\s\S]*Em preparo/);
  // Os agendados dos próximos dias também aparecem (18/12), com o dia da agenda.
  assert.match(scheduledHtml, /<span class="standby__day">qui 01\/01<\/span>9h–12h<\/span>[\s\S]*<b>Futuro<\/b>/);
  assert.doesNotMatch(scheduledHtml, /Pendente|Entregue/, 'só os aprovados, ainda não entregues');
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  assert.equal(context.standbyDayLabel({ scheduledDate: tomorrow, scheduledLabel: 'sáb 19/12 · 9h–12h' }), 'Amanhã');
  assert.equal(nodes['#standby-board'].hidden, false);
  assert.equal(nodes['#standby'].classList.contains('standby--board'), true);

  // Caixa: só a própria loja chega do Worker, e o nome da loja não aparece.
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'a' }", context);
  context.renderStandbyBoard();
  assert.doesNotMatch(nodes['#standby-pending'].innerHTML, /Hauer/);

  // Sem pedidos, só o nome da marca.
  context.adminRequest = async () => ({ orders: [] });
  await context.refreshStandbyBoard();
  assert.equal(nodes['#standby-board'].hidden, true);
  assert.equal(nodes['#standby-pending'].section.hidden, true);
  assert.equal(nodes['#standby'].classList.contains('standby--board'), false);

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<div id="standby-board" class="standby__board" aria-live="polite" hidden>/);
});

test('admin page starts with the login card hidden (no flash) and has the standby screen', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="login-panel" class="hidden /);
  assert.match(html, /<div id="standby" class="standby hidden" role="dialog"[^>]*>\s*<div class="standby__aurora" aria-hidden="true"><\/div>/);
  assert.match(html, /<h2 id="standby-title" class="standby__title">La Bolaria<\/h2>\s*<p class="standby__store"><span data-store-label/);
  const standby = html.slice(html.indexOf('<div id="standby"'), html.indexOf('<script src="../script/config.js'));
  assert.doesNotMatch(standby, /<img|standby-name|standby-greeting/);
  // Gradiente cônico girando (só transform) e parado com prefers-reduced-motion.
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.standby__aurora \{[^}]*conic-gradient[^}]*animation: standby-spin/);
  assert.match(css, /@keyframes standby-spin \{ to \{ transform: rotate\(1turn\); \} \}/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.standby, \.standby__hint, \.standby__aurora, \.login-glow, \.standby__row--new \{ animation: none; \}/);
  assert.match(readFileSync(new URL('../public/script/admin/core.js', import.meta.url), 'utf8'), /const STANDBY_IDLE_MS = 5 \* 60 \* 1000;/);
  const main = readFileSync(new URL('../public/script/admin/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(adminState\.token && !adminState\.approvalLinkOrderId && !\/\[\?&\]google=\/\.test\(window\.location\.search \|\| ''\)\) showStandby\(\);/);
});

/** Painel com a lista de produtos num elemento falso (#product-list e o aviso da loja). */
function loadProductList() {
  const list = { innerHTML: '' };
  const hint = { hidden: true, classList: { toggle(_name, force) { hint.hidden = force; } } };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); } }),
      querySelector(selector) {
        if (selector === '#product-list') return list;
        if (selector === '#product-stock-hint') return hint;
        return null;
      },
    },
  });
  vm.runInContext(`adminState.categories = [{ id: 'bolos', nome: 'Bolos' }];
  adminState.units = [
    { id: 'hauer', nome: 'Hauer', estoque: { broa: 0, 'bolo|m': 3 } },
    { id: 'centro', nome: 'Centro', estoque: {} },
  ];
  adminState.products = [
    { id: 'broa', nome: 'Broa', categoria: 'bolos', preco: 10, controlaEstoque: true, tamanhos: [] },
    { id: 'bolo', nome: 'Bolo', categoria: 'bolos', preco: 30, controlaEstoque: false, tamanhos: [
      { id: 'm', nome: 'Médio', preco: 30, controlaEstoque: true },
      { id: 'g', nome: 'Grande', preco: 40, controlaEstoque: true, sobEncomenda: true },
      { id: 'b', nome: 'Baby', preco: 20 },
    ] },
    { id: 'pudim', nome: 'Pudim', categoria: 'bolos', preco: 12, controlaEstoque: false, tamanhos: [] },
  ];`, context);
  return { context, list, hint };
}

test('I13: the product list shows the stock of the chosen store, "Esgotado" at 0, and the two boxes per item', () => {
  const { context, list, hint } = loadProductList();
  // "Todas as lojas", com duas lojas: as caixas aparecem, o estoque pede a loja.
  context.renderProductList();
  assert.equal(hint.hidden, false);
  assert.doesNotMatch(list.innerHTML, /data-stock-input/);
  assert.match(list.innerHTML, /escolha a loja/);

  vm.runInContext("adminState.productUnitFilter = 'hauer'", context);
  context.renderProductList();
  assert.equal(hint.hidden, true);
  const html = list.innerHTML;
  // Broa: controlada, 0 na Hauer = Esgotado.
  assert.match(html, /<span class="stock-out">Esgotado<\/span><span class="stock-stepper"><button type="button" data-stock-step="-1"[^>]*>−<\/button><input data-stock-input="broa" data-stock-product="broa" type="number"[^>]*value="0"[^>]*\/><button type="button" data-stock-step="1"[^>]*>\+<\/button><\/span>/);
  // I27: a pílula vem por último na linha (depois das caixas), para ficar na direita.
  const broaLine = html.split('data-stock-line="broa"')[1].split('</div>')[0];
  assert.ok(broaLine.indexOf('stock-line__flags') < broaLine.indexOf('stock-stepper'));
  assert.match(html, /data-stock-step="-1" aria-label="Tirar 1 de Broa"/);
  // Médio: 3; Grande somente agendado (sem campo, sem controle desabilitado); Baby sem controle.
  assert.match(html, /data-stock-input="bolo\|m"[^>]*value="3"/);
  assert.match(html, /data-stock-line="bolo\|g">[\s\S]*?data-stock-flag="untracked"[^>]*disabled[\s\S]*?sob encomenda/);
  assert.match(html, /data-stock-line="bolo\|b">[\s\S]*?data-stock-flag="untracked" data-stock-product="bolo" data-stock-size="b" checked[\s\S]*?sem limite/);
  assert.match(html, /Todos os tamanhos[\s\S]*?data-stock-flag="scheduled" data-stock-product="bolo"\s+class/);
  assert.match(html, /data-stock-line="pudim">[\s\S]*?sem limite/);
  assert.doesNotMatch(html, /data-product-sale|Pronta entrega|Fora do cardápio/);

  // "Só os esgotados": só a Broa (na Hauer); no Centro, a Broa e o Médio (sem lançamento = 0).
  vm.runInContext('adminState.productSoldOutOnly = true', context);
  context.renderProductList();
  assert.deepEqual([...list.innerHTML.matchAll(/data-product-row="([^"]+)"/g)].map((match) => match[1]), ['broa']);
  vm.runInContext("adminState.productUnitFilter = 'centro'", context);
  context.renderProductList();
  assert.deepEqual([...list.innerHTML.matchAll(/data-product-row="([^"]+)"/g)].map((match) => match[1]), ['broa', 'bolo']);
});

test('I13: the stock field and the boxes of the list save at once, and go back if the request fails', async () => {
  const { context } = loadProductList();
  vm.runInContext("adminState.productUnitFilter = 'hauer'", context);
  const requests = [];
  context.adminRequest = async (path, options) => {
    const body = JSON.parse(options.body);
    requests.push([path, options.method, body]);
    if (path.endsWith('/stock-flags')) {
      return { ok: true, controlaEstoque: body.controlaEstoque ?? true, sobEncomenda: body.sobEncomenda ?? false };
    }
    return { ok: true };
  };
  const field = (key, value, product, size) => { const input = {
    value, disabled: false, dataset: { stockInput: key, stockProduct: product, ...(size ? { stockSize: size } : {}) },
    parentElement: { querySelector: () => null, insertAdjacentHTML() { input.badge = true; } },
  }; return input; };

  const medio = field('bolo|m', '5', 'bolo', 'm');
  assert.match(await context.saveListStock(medio), /Bolo · Médio: 5 na Hauer\./);
  assert.deepEqual(requests.at(-1), ['/api/admin/stock', 'PUT', { unitId: 'hauer', items: [{ productId: 'bolo', variantId: 'm', quantity: 5 }] }]);
  assert.equal(vm.runInContext("adminState.units[0].estoque['bolo|m']", context), 5);

  // Vazio = 0 (Esgotado), com o selo na hora.
  const broa = field('broa', '', 'broa');
  vm.runInContext("adminState.units[0].estoque.broa = 2", context);
  assert.match(await context.saveListStock(broa), /Broa: esgotado na Hauer\./);
  assert.equal(broa.badge, true);
  // Igual ao salvo: nada é enviado. Inválido: volta ao que era.
  const count = requests.length;
  assert.equal(await context.saveListStock(field('broa', '0', 'broa')), undefined);
  assert.equal(requests.length, count);
  const bad = field('broa', '-2', 'broa');
  await assert.rejects(context.saveListStock(bad), /"Broa": use um número inteiro/);
  assert.equal(bad.value, 0);
  // Falha no servidor: o campo volta.
  context.adminRequest = async () => { throw new Error('servidor indisponível'); };
  const failed = field('bolo|m', '9', 'bolo', 'm');
  await assert.rejects(context.saveListStock(failed), /servidor indisponível/);
  assert.equal(failed.value, 5);

  // "Sem controle" do Médio: o estoque dele sai da lista (o Worker apaga).
  context.adminRequest = async (path, options) => {
    const body = JSON.parse(options.body);
    requests.push([path, options.method, body]);
    // Como o Worker: com tamanho, a lista dos tamanhos com as caixas de cada um.
    const flags = { controlaEstoque: body.controlaEstoque ?? true, sobEncomenda: body.sobEncomenda ?? false, desativado: body.desativado ?? false };
    return { ok: true, ...flags, ...(body.variantId ? { tamanhos: [{ id: body.variantId, ...flags }] } : {}) };
  };
  const box = (flag, checked, product, size) => ({ checked, disabled: false, dataset: { stockFlag: flag, stockProduct: product, ...(size ? { stockSize: size } : {}) } });
  assert.match(await context.saveStockFlag(box('untracked', true, 'bolo', 'm')), /Bolo · Médio: sem controle de estoque\./);
  assert.deepEqual(requests.at(-1), ['/api/admin/products/bolo/stock-flags', 'PATCH', { variantId: 'm', controlaEstoque: false }]);
  assert.equal(vm.runInContext("'bolo|m' in adminState.units[0].estoque", context), false);
  // "Somente agendado" do produto inteiro.
  assert.match(await context.saveStockFlag(box('scheduled', true, 'broa')), /Broa: somente agendado\./);
  assert.deepEqual(requests.at(-1), ['/api/admin/products/broa/stock-flags', 'PATCH', { sobEncomenda: true }]);
  assert.equal(vm.runInContext("adminState.products[0].sobEncomenda", context), true);
});

test('I14: "Desativado" in the list and the form, "Todos os tamanhos" with every box (mixed state), and the − and + buttons', async () => {
  const { context, list } = loadProductList();
  vm.runInContext(`adminState.productUnitFilter = 'hauer';
  adminState.products[0].disponivel = false;
  adminState.products[1].tamanhos[2].disponivel = false;`, context);
  context.renderProductList();
  const html = list.innerHTML;
  // Broa desativada: selo no nome e na linha, sem "Esgotado" (está fora do cardápio, não esgotada).
  assert.match(html, /Broa <span class="stock-off">Desativado<\/span>/);
  assert.match(html, /stock-line stock-line--off" data-stock-line="broa"[\s\S]*?data-stock-flag="off" data-stock-product="broa" checked/);
  assert.doesNotMatch(html.split('data-stock-line="broa"')[1].split('</div>')[0], /stock-out/);
  // "Todos os tamanhos" do Bolo: Sem controle e Desativado mistos (só o Baby), com data-stock-all.
  const whole = html.split('Todos os tamanhos')[1].split('</div>')[0];
  assert.match(whole, /data-stock-flag="untracked" data-stock-product="bolo" data-stock-all\s+data-mixed/);
  assert.match(whole, /data-stock-flag="off" data-stock-product="bolo" data-stock-all\s+data-mixed/);
  assert.match(whole, /data-stock-flag="scheduled" data-stock-product="bolo"\s+class/);
  // O Bolo ainda tem tamanhos ativos: sem o selo no nome.
  assert.doesNotMatch(html, /Bolo <span class="stock-off">/);
  // Desativado não conta como esgotado.
  vm.runInContext('adminState.productSoldOutOnly = true', context);
  context.renderProductList();
  assert.doesNotMatch(list.innerHTML, /data-product-row="broa"/);

  const requests = [];
  context.adminRequest = async (path, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    return { ok: true, controlaEstoque: true, sobEncomenda: false, desativado: false, tamanhos: [
      { id: 'm', controlaEstoque: true, sobEncomenda: false, desativado: true },
      { id: 'g', controlaEstoque: true, sobEncomenda: true, desativado: true },
      { id: 'b', controlaEstoque: false, sobEncomenda: false, desativado: true },
    ] };
  };
  const box = (flag, checked, dataset) => ({ checked, disabled: false, dataset: { stockFlag: flag, stockProduct: 'bolo', ...dataset } });
  assert.match(await context.saveStockFlag(box('off', true, { stockAll: '' })), /Bolo · todos os tamanhos: desativado \(some do cardápio\)\./);
  assert.deepEqual(requests.at(-1), { todosTamanhos: true, desativado: true });
  assert.deepEqual([...vm.runInContext('adminState.products[1].tamanhos.map((size) => size.disponivel)', context)], [false, false, false]);
  assert.equal(vm.runInContext('productOff(adminState.products[1])', context), true);
  await context.saveStockFlag(box('untracked', false, { stockAll: '' }));
  assert.deepEqual(requests.at(-1), { todosTamanhos: true, controlaEstoque: true });
  await context.saveStockFlag(box('off', false, { stockSize: 'm' }));
  assert.deepEqual(requests.at(-1), { variantId: 'm', desativado: false });

  // − e +: o campo muda na hora; grava uma vez só, depois da pausa.
  const timers = [];
  context.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  context.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
  const saved = [];
  context.saveListStock = async (input) => { saved.push(input.value); return 'ok'; };
  const input = { value: '3', disabled: false };
  const holder = { querySelector: () => input };
  const button = (step) => ({ dataset: { stockStep: String(step) }, parentElement: holder });
  const messages = [];
  context.stepListStock(button(1), (message) => messages.push(message));
  context.stepListStock(button(1), (message) => messages.push(message));
  context.stepListStock(button(-1), (message) => messages.push(message));
  assert.equal(input.value, 4);
  assert.equal(timers.filter((timer) => timer.fn).length, 1, 'só o último clique fica valendo');
  assert.equal(timers.at(-1).ms, 400);
  timers.at(-1).fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved, [4]);
  assert.deepEqual(messages, ['ok']);
  input.value = '0';
  context.stepListStock(button(-1), () => {});
  assert.equal(input.value, 0, 'nunca abaixo de 0');

  // A demora (18/12): antes, clique durante a gravação era ignorado. Agora o número sobe na hora e a
  // próxima gravação espera a anterior terminar, sem perder nenhum clique.
  let finishSave;
  const order = [];
  context.saveListStock = (field, options) => {
    order.push([field.value, options?.stepping]);
    return order.length === 1 ? new Promise((resolve) => { finishSave = () => resolve('primeira'); }) : Promise.resolve('segunda');
  };
  timers.length = 0;
  input.value = '5';
  context.stepListStock(button(1), (message) => messages.push(message));
  timers.at(-1).fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, [[6, true]], 'gravando o 6');
  context.stepListStock(button(1), (message) => messages.push(message));
  context.stepListStock(button(1), (message) => messages.push(message));
  assert.equal(input.value, 8, 'os cliques durante a gravação contam na hora');
  timers.filter((timer) => timer.fn).at(-1).fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(order.length, 1, 'a segunda gravação espera a primeira');
  finishSave();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, [[6, true], [8, true]]);
  assert.deepEqual(messages.slice(-2), ['primeira', 'segunda']);
});

test('estoque: gravar pelos botões não trava o campo nem apaga o número clicado durante a gravação', async () => {
  const context = loadAdminScripts({});
  vm.runInContext(`adminState.session = { role: 'admin' }; adminState.units = [{ id: 'u1', nome: 'Hauer', estoque: { bolo: 2 } }];
    adminState.products = [{ id: 'bolo', nome: 'Bolo', controlaEstoque: true, disponivel: true, tamanhos: [] }];`, context);
  let release;
  context.adminRequest = () => new Promise((resolve) => { release = resolve; });
  const parent = { querySelector: () => null, insertAdjacentHTML() {} };
  const input = { value: '3', disabled: false, dataset: { stockProduct: 'bolo', stockInput: 'bolo' }, parentElement: parent };
  const pending = context.saveListStock(input, { stepping: true });
  assert.equal(input.disabled, false, 'o campo continua livre');
  input.value = '5'; // cliques durante a gravação
  release({});
  assert.match(await pending, /Bolo: 3 na Hauer\./);
  assert.equal(input.value, '5', 'o número clicado não volta para 3');
  assert.equal(vm.runInContext('adminState.units[0].estoque.bolo', context), 3);
});

test('I15: "Fechar a loja hoje" in the store card and in the orders tab: states, confirmation and only the badges redrawn', async () => {
  const slots = [{ innerHTML: '' }, { innerHTML: '' }];
  const container = { innerHTML: '', classList: fakeClassList() };
  let confirmAnswer = false;
  const context = loadAdminScripts({
    CSS: { escape: (value) => value },
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' }, confirm: () => confirmAnswer },
    document: {
      addEventListener() {},
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); } }),
      querySelector: (selector) => (selector === '#store-today' ? container : null),
      querySelectorAll: (selector) => (selector === '[data-today-slot="hauer"]' ? slots : []),
    },
  });
  // 17/12/2026 é quinta (4).
  const today = '2026-12-17';
  const unit = (agenda) => ({ id: 'hauer', nome: 'Hauer', agenda });
  assert.equal(context.unitTodayStatus(unit({ closedWeekdays: [4], blockedDates: [] }), today), 'day-off');
  assert.equal(context.unitTodayStatus(unit({ closedWeekdays: [], blockedDates: [today] }), today), 'closed');
  assert.equal(context.unitTodayStatus(unit({}), today), 'open', 'loja sem agenda salva abre todos os dias');
  assert.match(context.storeTodayHtml(unit({}), today), /data-close-today="hauer" data-closed="true"[^>]*>🔒 Fechar a loja hoje/);
  const closedHtml = context.storeTodayHtml(unit({ blockedDates: [today] }), today);
  assert.match(closedHtml, /🔒 Fechada hoje/);
  assert.match(closedHtml, /data-closed="false"[^>]*>🔓 Reabrir hoje/);
  const dayOff = context.storeTodayHtml(unit({ closedWeekdays: [4] }), today);
  assert.match(dayOff, /Hoje é dia de folga/);
  assert.doesNotMatch(dayOff, /data-close-today/, 'dia de folga não tem botão');

  // Aba Pedidos: uma linha por loja.
  vm.runInContext("adminState.units = [{ id: 'hauer', nome: 'Hauer', agenda: { closedWeekdays: [], blockedDates: [] } }]", context);
  context.renderStoreToday();
  assert.match(container.innerHTML, /Hauer<\/span><span data-today-slot="hauer"/);
  assert.equal(container.classList.contains('hidden'), false);

  // Fechar pede confirmação; sem ela, nada é enviado.
  const calls = [];
  context.adminRequest = async (path, options) => {
    calls.push([path, JSON.parse(options.body)]);
    const closed = JSON.parse(options.body).closed;
    return { ok: true, today, status: closed ? 'closed' : 'open', agenda: { closedWeekdays: [], blockedDates: closed ? [today] : [] } };
  };
  assert.equal(await context.setUnitClosedToday('hauer', true), '');
  assert.equal(calls.length, 0);
  confirmAnswer = true;
  assert.match(await context.setUnitClosedToday('hauer', true), /Hauer fechada hoje\. .*amanhã ela abre sozinha/);
  assert.deepEqual(calls.at(-1), ['/api/admin/units/hauer/closed-today', { closed: true }]);
  assert.ok(slots.every((slot) => /Fechada hoje/.test(slot.innerHTML)), 'o cartão e a aba Pedidos mudam juntos');
  confirmAnswer = false;
  assert.match(await context.setUnitClosedToday('hauer', false), /Hauer reaberta/, 'reabrir não pede confirmação');
  assert.deepEqual(calls.at(-1), ['/api/admin/units/hauer/closed-today', { closed: false }]);
  assert.ok(slots.every((slot) => /Fechar a loja hoje/.test(slot.innerHTML)));
  const adminHtml = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.doesNotMatch(adminHtml, /id="store-today"/, 'fechar loja fica somente na aba Lojas, não na aba Pedidos');
});

test('I16: editing a Linktree button opens one row at a time, Esc/Cancelar undo, two clicks outside undo, Salvar saves the card', async () => {
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' }, confirm: () => true },
    document: {
      addEventListener() {},
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); } }),
    },
  });
  const form = { id: 'form' };
  const makeRow = (name, value) => {
    const input = { value, matches: () => true };
    const note = { hidden: Boolean(value) };
    const actions = { innerHTML: '' };
    const hint = { textContent: '' };
    const classes = new Set();
    const row = {
      name, input, actions, hint, note, removed: false, offsetWidth: 1,
      classList: { add: (...names) => names.forEach((n) => classes.add(n)), remove: (...names) => names.forEach((n) => classes.delete(n)), has: (n) => classes.has(n) },
      querySelectorAll: () => [input],
      querySelector: (selector) => ({ '[data-link-actions]': actions, '[data-link-hint]': hint, '[data-link-hidden-note]': note, input })[selector],
      closest: (selector) => (selector === '[data-unit-form]' ? form : null),
      contains: (node) => node === row || node === input,
      remove() { row.removed = true; },
    };
    input.closest = (selector) => (selector === '[data-link-row]' ? row : null);
    return row;
  };
  const ifood = makeRow('ifood', 'https://ifood.test');
  const insta = makeRow('instagram', '');
  const outside = { closest: () => null };

  // O foco no campo abre a linha, com Salvar e Cancelar.
  assert.equal(context.linkEditFocus(ifood.input), true);
  assert.ok(ifood.classList.has('link-row--editing'));
  assert.match(ifood.actions.innerHTML, /data-link-save[\s\S]*Salvar[\s\S]*data-link-cancel[\s\S]*Cancelar/);
  // Outra linha não abre: a aberta balança e avisa.
  assert.equal(context.linkEditFocus(insta.input), false);
  assert.ok(!insta.classList.has('link-row--editing'));
  assert.ok(ifood.classList.has('link-row--nudge'));
  assert.equal(ifood.hint.textContent, 'Salve ou cancele este botão primeiro.');

  // Cancelar volta o valor antigo.
  ifood.input.value = 'https://errado.test';
  context.cancelLinkEdit();
  assert.equal(ifood.input.value, 'https://ifood.test');
  assert.ok(!ifood.classList.has('link-row--editing'));
  assert.equal(ifood.actions.innerHTML, '');

  // Dois cliques fora: o primeiro avisa, o segundo desfaz. Clique dentro zera a contagem.
  context.linkEditFocus(insta.input);
  insta.input.value = 'https://instagram.com/loja';
  assert.equal(context.linkEditPointer(outside), 'armed');
  assert.equal(insta.hint.textContent, 'Clique fora de novo para desfazer.');
  assert.equal(context.linkEditPointer(insta.input), 'inside');
  assert.equal(context.linkEditPointer(outside), 'armed');
  assert.equal(context.linkEditPointer(outside), 'cancelled');
  assert.equal(insta.input.value, '');
  assert.equal(insta.note.hidden, false, 'sem link: "oculto" de novo');
  assert.equal(context.linkEditPointer(outside), 'idle');

  // Botão personalizado novo: cancelar tira a linha.
  const fresh = makeRow('custom', '');
  context.startLinkEdit(fresh, { isNew: true });
  context.cancelLinkEdit();
  assert.equal(fresh.removed, true);

  // Salvar grava o cartão inteiro; com erro, a linha continua aberta.
  const saved = [];
  context.saveUnit = async (event) => {
    saved.push(event.target);
    if (saved.length === 1) throw new Error('Preencha o nome e o link de cada botão personalizado.');
  };
  context.linkEditFocus(ifood.input);
  await assert.rejects(context.saveLinkEdit(), /Preencha o nome/);
  assert.ok(ifood.classList.has('link-row--editing'), 'com erro, continua aberta');
  await context.saveLinkEdit();
  assert.deepEqual(saved, [form, form]);
  assert.ok(!ifood.classList.has('link-row--editing'));
});

test('I16: "Nova loja" opens the form only on click, the notice fields close when it is off, and the panel has no real example data', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  const core = readFileSync(new URL('../public/script/admin/core.js', import.meta.url), 'utf8');
  assert.match(html, /<button id="new-unit"[^>]*>➕ Nova loja<\/button>\s*<form id="create-unit-form" hidden/);
  assert.match(html, /id="cancel-new-unit"/);
  assert.match(html, /<form id="notice-form" hidden/);
  assert.doesNotMatch(html, /id="new-product"|Adicionar produto/, '"Adicionar produto" saiu (I16)');
  assert.match(html, /id="go-product-form"[^>]*lg:hidden[^>]*>↓ Ir para o formulário/);
  assert.match(html, /<html lang="pt-BR" class="admin-root">/);
  assert.match(readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8'), /@media \(min-width: 1024px\) \{\s*html\.admin-root \{ font-size: 112\.5%; \}/);
  for (const real of ['98452-5572', 'saibamais.yooga.com.br', 'Inauguração da La Bolaria Hauer']) {
    assert.ok(!html.includes(real) && !core.includes(real), `sem dado real nos exemplos: ${real}`);
  }

  // Formulário da loja: abre, foca o nome; fechar limpa.
  const fields = { nome: { value: 'X', focused: false, focus() { this.focused = true; } }, slug: { value: 'x', dataset: { customized: '1' } } };
  const createForm = { hidden: true, elements: { namedItem: (name) => fields[name] }, reset() { fields.nome.value = ''; fields.slug.value = ''; } };
  const newUnit = { hidden: false, attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
  const preview = { textContent: '' };
  const context = loadAdminScripts({
    window: { location: { origin: 'https://admin.example.test' } },
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#create-unit-form': createForm, '#new-unit': newUnit, '#store-url-preview': preview, '#store-url-origin': preview })[selector] ?? null,
    },
  });
  context.showCreateUnitForm(true);
  assert.deepEqual([createForm.hidden, newUnit.hidden, newUnit.attrs['aria-expanded'], fields.nome.focused], [false, true, 'true', true]);
  context.showCreateUnitForm(false);
  assert.deepEqual([createForm.hidden, newUnit.hidden, fields.nome.value, fields.slug.dataset.customized], [true, false, '', '']);
});

test('Linktree keeps its first actions visible on a compact mobile screen', () => {
  const html = readFileSync(new URL('../public/linktree.html', import.meta.url), 'utf8');

  assert.match(html, /pt-8/);
  assert.match(html, /md:pt-20/);
  assert.match(html, /h-24 w-24 rounded-full md:h-48 md:w-48 lg:h-56 lg:w-56/);
  assert.match(html, /mt-5 flex w-full flex-col gap-2\.5 md:mt-12 md:gap-5/);
  assert.match(html, /css\/style\.css\?v=\d+/);
  assert.match(html, /script\/links\.js\?v=\d+/);
});

test('the mouse-following bubbles and logo effect were removed from the Linktree', () => {
  const html = readFileSync(new URL('../public/linktree.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /logo-fx\.js|data-logo-motion/);
  assert.doesNotMatch(css, /--blob-translate|\.logo-motion/);
  assert.equal(existsSync(new URL('../public/script/logo-fx.js', import.meta.url)), false);
  assert.match(css, /\.blob \{[^}]*pointer-events: none;/s);
});

test('Linktree renders only links with a non-empty URL', () => {
  const container = { children: [], replaceChildren(fragment) { this.children = fragment.children; } };
  const createElement = (tagName) => ({
    tagName,
    className: '',
    style: { setProperty() {}, animationDelay: '' },
    setAttribute() {},
    set innerHTML(value) { this.html = value; },
    get innerHTML() {
      return this.html ?? String(this.textContent || '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
    },
  });
  const document = {
    addEventListener() {},
    getElementById: () => container,
    createElement,
    createDocumentFragment: () => ({
      children: [],
      appendChild(element) { this.children.push(element); },
    }),
  };
  const context = loadScript('../public/script/links.js', { document, URL });

  context.renderLinks([
    { title: 'Vazio', url: '' },
    { title: 'Espaços', url: '   ' },
  ]);
  assert.equal(container.children.length, 0);

  context.renderLinks([
    { title: 'Vazio', url: '' },
    { title: 'Pedido', subtitle: 'WhatsApp', url: 'https://example.test/order', icon: 'whatsapp' },
  ]);
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0].href, 'https://example.test/order');

  const customLinks = context.linksForUnit({
    id: '',
    nome: 'Loja',
    customLinks: [{ title: 'Reservar', url: 'https://example.test/reservar', icon: 'calendar-days' }],
  });
  context.renderLinks(customLinks);
  assert.equal(container.children.length, 1);
  assert.match(container.children[0].innerHTML, /Reservar/);
  // Botão pronto de avaliação no Google: só aparece com o link cadastrado.
  const review = context.linksForUnit({ id: '', nome: 'Hauer', reviewUrl: 'https://g.page/r/abc/review' })
    .find((link) => link.title === 'Avalie a gente no Google');
  assert.equal(review.url, 'https://g.page/r/abc/review');
  assert.equal(review.icon, 'star');
  context.renderLinks(context.linksForUnit({ id: '', nome: 'Hauer' }));
  assert.equal(container.children.length, 0, 'sem link, sem botão');

  // Ordem escolhida no painel (units.link_order): o que não está na lista vai para o fim, na ordem padrão.
  const ordered = context.linksForUnit({
    id: 'store-1', nome: 'Hauer', ifoodUrl: 'https://ifood.test', instagramUrl: 'https://instagram.com/hauer',
    reviewUrl: 'https://g.page/r/abc/review',
    customLinks: [{ title: 'A', url: 'https://a.test', icon: 'link' }, { title: 'B', url: 'https://b.test', icon: 'link' }],
    linkOrder: ['custom-1', 'review', 'ifood', 'menu', 'inexistente', 'custom-9'],
  });
  assert.deepEqual([...ordered.map((link) => link.key)].slice(0, 5), ['custom-1', 'review', 'ifood', 'menu', 'location']);
  assert.deepEqual([...ordered.map((link) => link.key)].slice(-2), ['facebook', 'custom-0']);
  assert.deepEqual([...context.linksForUnit({ id: '', nome: 'X' }).map((link) => link.key)],
    ['menu', 'location', '99', 'ifood', 'yooga', 'instagram', 'facebook', 'review'], 'sem ordem salva, a padrão');
});

test('home page: each store gets a card with "Fazer pedido", the Linktree link and whether it opens today', () => {
  const container = {
    children: [],
    replaceChildren(...children) { this.children = children; },
    appendChild(child) { this.children.push(child); },
  };
  const node = (tagName, text) => ({
    tagName,
    children: [],
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this[name] = value; },
    className: '',
    set textContent(value) { this.text = value; },
    get textContent() { return this.text ?? this.children.map((child) => child.textContent).join(''); },
    ...(text !== undefined ? { text } : {}),
  });
  const document = {
    getElementById: (id) => ['store-list', 'year'].includes(id) ? container : null,
    createElement: (tagName) => node(tagName),
    createTextNode: (text) => node('#text', text),
  };
  const context = loadScript('../public/script/stores.js', {
    URLSearchParams,
    Intl,
    document,
    fetch: () => new Promise(() => {}),
    AbortController: class { signal = {}; abort() {} },
    setTimeout: () => 1,
    clearTimeout() {},
    window: { location: { origin: 'https://bolaria.example' } },
  });
  const find = (root, predicate) => (predicate(root) ? root : root.children?.map((child) => find(child, predicate)).find(Boolean));

  // Terça, 15/12/2026, 12:00 em Brasília.
  const now = Date.UTC(2026, 11, 15, 15);
  context.renderStores([
    { id: 'u-1', nome: 'Centro', slug: 'centro', agenda: { closedWeekdays: [] } },
    { id: 'u-2', nome: 'São José', slug: 'sao-jose', agenda: { enabled: true, closedWeekdays: [2] } },
    { id: 'u-3', nome: 'Batel', slug: 'batel', agenda: { closedWeekdays: [], blockedDates: ['2026-12-15'] } },
  ], now);

  assert.equal(container.children.length, 3);
  const [centro, saoJose, batel] = container.children;
  assert.equal(find(centro, (n) => n.tagName === 'h2').textContent, 'Centro');
  const anchors = (card) => {
    const found = [];
    const walk = (n) => { if (n.tagName === 'a') found.push([n.href, n.textContent]); n.children?.forEach(walk); };
    walk(card);
    return found;
  };
  assert.deepEqual(anchors(saoJose), [['/pages/cardapio?unidade=u-2', '🛒 Fazer pedido'], ['/sao-jose', 'Links da loja ↗']]);
  assert.equal(find(centro, (n) => /store-status/.test(n.className)).textContent, 'Aberta hoje');
  assert.equal(find(saoJose, (n) => /store-status/.test(n.className)).textContent, 'Loja fechada hoje · aceita encomendas');
  assert.equal(find(batel, (n) => /store-status/.test(n.className)).textContent, 'Loja fechada hoje', 'data bloqueada');

  context.renderStores([]);
  assert.match(container.children[0].textContent, /Em breve, uma loja pertinho de você/);
});

test('selected product images are converted to WebP without retaining the source file', async () => {
  let closed = false;
  const bitmap = { width: 4, height: 3, close() { closed = true; } };
  const context2d = { drawImage(image) { assert.equal(image, bitmap); } };
  const canvas = {
    getContext: () => context2d,
    toBlob(callback, type, quality) {
      assert.equal(type, 'image/webp');
      assert.equal(quality, 0.9);
      callback(new Blob(['converted-image'], { type }));
    },
  };
  const context = loadAdminScripts( {
    File,
    createImageBitmap: async () => bitmap,
    document: { addEventListener() {}, createElement: () => canvas },
  });

  const converted = await context.convertImageToWebP(new File(['jpeg'], 'bolo.jpg', { type: 'image/jpeg' }));

  assert.equal(converted.type, 'image/webp');
  assert.equal(converted.name, 'bolo.webp');
  assert.equal(await converted.text(), 'converted-image');
  assert.equal(closed, true);
});

test('backup ZIP is built in the browser from the data route and the cached /media photos', async () => {
  const downloads = [];
  const feedback = [];
  const context = loadAdminScripts({
    document: { addEventListener() {}, querySelector: () => null },
    fetch: async (url) => {
      assert.match(url, /^\/media\/aaaa\.webp$|^\/media\/bbbb\.webp$/);
      return new Response(url.includes('aaaa') ? 'foto-a' : 'foto-b');
    },
  });
  context.adminUrl = (path) => path;
  context.showFeedback = (message) => feedback.push(message);
  context.downloadBinaryFile = (name, bytes, type) => downloads.push({ name, bytes, type });
  const backup = { format: 'la-bolaria-d1-backup', version: 5, tables: { products: [{ image_key: 'products/aaaa.webp' }, { image_key: 'products/bbbb.webp' }] } };
  const requests = [];
  context.adminRequest = async (path) => { requests.push(path); return { backup, imageKeys: ['products/aaaa.webp', 'products/bbbb.webp'] }; };

  await context.exportBackup();
  assert.deepEqual(requests, ['/api/admin/backup/data']);
  const [download] = downloads;
  assert.match(download.name, /^la-bolaria-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  assert.equal(download.type, 'application/zip');
  const fflate = vm.runInContext('fflate', context);
  const files = fflate.unzipSync(download.bytes);
  // Mesmo formato de antes: backup.json primeiro, fotos em images/<chave>.
  assert.deepEqual(Object.keys(files), ['backup.json', 'images/products/aaaa.webp', 'images/products/bbbb.webp']);
  assert.equal(new TextDecoder().decode(files['images/products/bbbb.webp']), 'foto-b');
  assert.match(feedback.at(-1), /Backup baixado: dados e 2 fotos/);

  // O mesmo ZIP volta pelo leitor do navegador.
  const read = context.readBackupZipFile(download.bytes);
  assert.equal(read.backup.version, 5);
  assert.deepEqual([...read.images.keys()], ['products/aaaa.webp', 'products/bbbb.webp']);
  const withoutPhoto = fflate.zipSync({ 'backup.json': new TextEncoder().encode(JSON.stringify(backup)) });
  assert.throws(() => context.readBackupZipFile(withoutPhoto), /não tem a foto products\/aaaa\.webp/);
  assert.throws(() => context.readBackupZipFile(new Uint8Array([1, 2, 3])), /Não foi possível abrir o ZIP/);
});

test('backup import also reads the Drive folder downloaded as ZIP: newest data file and photos by name', () => {
  const context = loadAdminScripts({ document: { addEventListener() {}, querySelector: () => null } });
  const fflate = vm.runInContext('fflate', context);
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
  const data = (version) => ({ format: 'la-bolaria-d1-backup', version, tables: { products: [{ image_key: 'products/aaaa.webp' }] } });
  const folder = 'La Bolaria · Backups/';
  const zip = fflate.zipSync({
    [`${folder}la-bolaria-dados-2026-12-14-0300.json`]: encode(data(4)),
    [`${folder}la-bolaria-dados-2026-12-17-0300.json`]: encode(data(5)),
    [`${folder}la-bolaria-backup-2026-12-10-1000.zip`]: new Uint8Array([80, 75, 3, 4]),
    [`${folder}fotos/aaaa.webp`]: new TextEncoder().encode('foto-a'),
  });
  const read = context.readBackupZipFile(zip);
  assert.equal(read.backup.version, 5, 'usa o arquivo de dados mais recente');
  assert.equal(new TextDecoder().decode(read.images.get('products/aaaa.webp')), 'foto-a');

  const missingPhoto = fflate.zipSync({ [`${folder}la-bolaria-dados-2026-12-17-0300.json`]: encode(data(5)) });
  assert.throws(() => context.readBackupZipFile(missingPhoto), /não tem a foto products\/aaaa\.webp/);
  assert.throws(() => context.readBackupZipFile(fflate.zipSync({ 'outro.txt': new Uint8Array([1]) })), /não tem o backup\.json/);
});

test('"backup now" builds the ZIP in the browser and sends it straight to the Drive session opened by the Worker', async () => {
  const puts = [];
  let driveFails = false;
  const context = loadAdminScripts({
    document: { addEventListener() {}, querySelector: () => null },
    fetch: async (url, init = {}) => {
      if (url.startsWith('/media/')) return new Response('foto');
      assert.equal(url, 'https://upload.example/sessao');
      puts.push(init);
      return driveFails ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ id: 'arquivo-novo-123' }));
    },
  });
  context.adminUrl = (path) => path;
  const feedback = [];
  context.showFeedback = (message) => feedback.push(message);
  context.renderGoogleCard = () => {};
  const calls = [];
  context.adminRequest = async (path, options = {}) => {
    calls.push({ path, body: options.body && JSON.parse(options.body) });
    if (path === '/api/admin/backup/data') return { backup: { format: 'la-bolaria-d1-backup', tables: {} }, imageKeys: ['products/aaaa.webp'] };
    if (path === '/api/admin/google/backup/start') return { uploadUrl: 'https://upload.example/sessao', name: 'b.zip' };
    if (path === '/api/admin/google/backup/finish') return { name: 'b.zip', size: 10, trashed: ['velho.zip'], status: { connected: true } };
    if (path === '/api/admin/google') return { connected: true };
    throw new Error(`rota inesperada ${path}`);
  };
  const button = { disabled: false, textContent: '' };
  await context.backupToDriveNow(button);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].method, 'PUT');
  assert.equal(puts[0].headers.Authorization, undefined, 'o navegador não recebe o token do Google');
  const start = calls.find((call) => call.path === '/api/admin/google/backup/start');
  assert.equal(start.body.size, puts[0].body.byteLength);
  assert.deepEqual(calls.find((call) => call.path === '/api/admin/google/backup/finish').body, { fileId: 'arquivo-novo-123' });
  assert.match(feedback.at(-1), /Backup enviado ao Drive: b\.zip \(dados e 1 fotos.*1 antigo/);

  driveFails = true;
  calls.length = 0;
  await assert.rejects(context.backupToDriveNow(button), /não recebeu o arquivo \(500\)/);
  assert.match(calls.find((call) => call.path === '/api/admin/google/backup/finish').body.error, /não recebeu/);
});

test('backup restore sends each photo, then the data with the photo map; a failure discards the sent photos', async () => {
  const context = loadAdminScripts({ document: { addEventListener() {}, querySelector: () => null } });
  context.showFeedback = () => {};
  const calls = [];
  let applyFails = false;
  context.adminRequest = async (path, options = {}) => {
    calls.push({ path, body: options.body });
    if (path.startsWith('/api/admin/backup/import/image')) return { key: `products/novo-${calls.length}.webp` };
    if (path === '/api/admin/backup/import/apply') {
      if (applyFails) throw new Error('backup inválido');
      return { ok: true, imported: { units: 1 } };
    }
    return { deleted: 1 };
  };
  const backup = { tables: { products: [{ image_key: 'products/a.webp' }] } };
  const images = new Map([['products/a.webp', new Uint8Array([1])]]);

  const result = await context.restoreBackup(backup, images);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, imported: { units: 1 } });
  assert.deepEqual(calls.map((call) => call.path), ['/api/admin/backup/import/image?ext=webp', '/api/admin/backup/import/apply']);
  assert.deepEqual(JSON.parse(calls[1].body).images, { 'products/a.webp': 'products/novo-1.webp' });

  calls.length = 0;
  applyFails = true;
  await assert.rejects(context.restoreBackup(backup, images), /backup inválido/);
  assert.deepEqual(calls.map((call) => call.path), [
    '/api/admin/backup/import/image?ext=webp', '/api/admin/backup/import/apply', '/api/admin/backup/import/discard',
  ]);
  assert.deepEqual(JSON.parse(calls[2].body), { keys: ['products/novo-1.webp'] });
});

test('admin orders are sorted by time and grouped by day', () => {
  const context = loadAdminScripts();
  const orders = [
    { id: 'b', createdAt: new Date(2026, 11, 12, 15, 30).getTime() },
    { id: 'a', createdAt: new Date(2026, 11, 11, 9, 0).getTime() },
    { id: 'c', createdAt: new Date(2026, 11, 12, 8, 5).getTime() },
  ];
  assert.deepEqual([...context.sortOrders(orders, 'oldest')].map((order) => order.id), ['a', 'c', 'b']);
  assert.deepEqual([...context.sortOrders(orders, 'newest')].map((order) => order.id), ['b', 'c', 'a']);
  assert.equal(orders[0].id, 'b', 'sorting must not mutate the loaded list');
  const now = new Date(2026, 11, 12, 20, 0);
  assert.equal(context.orderDayLabel(orders[0].createdAt, now), 'Hoje');
  assert.equal(context.orderDayLabel(orders[1].createdAt, now), 'Ontem');
  assert.match(context.orderDayLabel(new Date(2026, 11, 1).getTime(), now), /01\/12\/2026/);

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /id="order-sort"[\s\S]*value="oldest"[\s\S]*value="newest"/);
});

test('approval link approves a pickup order only after the admin session is ready', async () => {
  const orderId = '11111111-2222-4333-8444-555555555555';
  const requests = [];
  const feedback = [];
  const rows = {};
  const context = loadAdminScripts( {
    URLSearchParams,
    URL,
    window: { LABOLARIA_API_URL: 'https://cleia.example', location: { search: `?aprovar=${orderId.toUpperCase()}`, href: `https://cleia.example/pages/admin?aprovar=${orderId}` }, history: { replaceState(_s, _t, url) { feedback.push(`url:${url}`); } } },
    document: {
      addEventListener() {},
      querySelector(selector) {
        const match = selector.match(/data-order-row="([^"]+)"/);
        if (match) {
          rows[match[1]] ||= { classList: { add() {} }, scrollIntoView() {}, querySelector: () => ({ focus() { rows.focused = true; } }) };
          return rows[match[1]];
        }
        return null;
      },
    },
  });
  assert.equal(vm.runInContext('adminState.approvalLinkOrderId', context), orderId);
  let pending = [{ id: orderId, number: '1212090807', fulfillment: 'pickup', customerName: 'Ana', status: 'pending' }];
  context.refreshOrders = async (view) => {
    vm.runInContext(`adminState.orders = ${JSON.stringify(view === 'pending' ? pending : [{ id: orderId, status: 'approved' }])}`, context);
  };
  context.adminRequest = async (path, options) => {
    requests.push([path, options.method, options.body]);
    return path.endsWith('/receipt-link')
      ? { url: `https://cleia.example/api/order-receipts/${orderId}.pdf?token=abc`, expiresAt: Date.now() + 60_000 }
      : {};
  };
  context.showFeedback = (message) => feedback.push(message);

  await context.handleApprovalLink();
  assert.deepEqual(requests, [
    [`/api/admin/orders/${orderId}/approve`, 'POST', '{}'],
    [`/api/admin/orders/${orderId}/receipt-link`, 'POST', '{}'],
  ]);
  assert.ok(feedback.some((message) => /Pedido 1212090807 de Ana aprovado pelo link e PDF gerado/.test(message)));
  assert.ok(feedback.some((message) => message === 'url:https://cleia.example/pages/admin'));

  // O link é consumido: chamar de novo não aprova outra vez.
  await context.handleApprovalLink();
  assert.equal(requests.length, 2);

  // Entrega precisa do frete: o link só abre o pedido.
  vm.runInContext(`adminState.approvalLinkOrderId = '${orderId}'`, context);
  pending = [{ id: orderId, fulfillment: 'delivery', customerName: 'Ana', status: 'pending' }];
  await context.handleApprovalLink();
  assert.equal(requests.length, 2);
  assert.equal(rows.focused, true);
  assert.match(feedback.at(-1), /informe o frete.*frete grátis/);

  // Com o frete fixo da loja já no pedido, o link aprova a entrega direto, sem frete no corpo.
  vm.runInContext(`adminState.approvalLinkOrderId = '${orderId}'`, context);
  pending = [{ id: orderId, number: '1212090807', fulfillment: 'delivery', deliveryFeeCents: 800, customerName: 'Ana', status: 'pending' }];
  await context.handleApprovalLink();
  assert.deepEqual(requests.slice(2, 3), [[`/api/admin/orders/${orderId}/approve`, 'POST', '{}']]);
  assert.ok(feedback.some((message) => /aprovado pelo link/.test(message)));
});

test('selected size keeps its contrast on hover and the home logo links to the official site', () => {
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  const stores = readFileSync(new URL('../public/pages/stores.html', import.meta.url), 'utf8');

  // O hover não pode trocar o fundo do tamanho escolhido (a letra branca sumia).
  assert.match(css, /\.size-option\[aria-checked='true'\],\s*\.size-option\[aria-checked='true'\]:hover:not\(:disabled\)\s*\{[^}]*background: var\(--accent\);[^}]*color: white;/);
  assert.match(stores, /<a href="https:\/\/labolaria\.com\.br\/" target="_blank" rel="noopener" aria-label="Site oficial da La Bolaria[^"]*"[^>]*>\s*<img src="\.\.\/src\/logo\.webp" alt="Logo La Bolaria"/);
  // A logo pequena do topo também leva ao site oficial.
  assert.match(stores, /<a href="https:\/\/labolaria\.com\.br\/" target="_blank" rel="noopener" class="[^"]*" aria-label="Site oficial da La Bolaria[^"]*">\s*<img src="\.\.\/src\/logo\.webp" alt="" width="52"/);
  assert.doesNotMatch(stores, /aria-label="La Bolaria — página inicial"/);
});

test('logout ends the session on the server, clears it and redirects to root', async () => {
  const removed = [];
  const assigned = [];
  const requests = [];
  let disabledAutoSelect = false;
  const context = loadAdminScripts( {
    Headers,
    fetch: async (url, options) => {
      requests.push([url, options.method, options.headers.get('Authorization')]);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
    localStorage: {
      getItem: () => 'active-token',
      setItem() {},
      removeItem(key) { removed.push(key); },
    },
    window: {
      LABOLARIA_API_URL: 'https://api.example.test',
      google: { accounts: { id: { disableAutoSelect() { disabledAutoSelect = true; } } } },
      location: { assign(url) { assigned.push(url); } },
    },
  });
  context.setAuthenticated = () => {};
  context.showFeedback = () => {};

  await context.logoutAdmin();
  assert.deepEqual(requests, [['https://api.example.test/api/admin/logout', 'POST', 'Bearer active-token']]);

  assert.deepEqual(removed, ['labolaria-admin-token']);
  assert.equal(vm.runInContext('adminState.token', context), '');
  assert.equal(disabledAutoSelect, true);
  assert.deepEqual(assigned, ['/']);
});

test('I19: Caixa não perde o token antes de o servidor confirmar que saiu', async () => {
  const context = loadAdminScripts({
    localStorage: {
      getItem: () => 'cashier-token',
      removeItem() { assert.fail('sessão permanente ainda não revogada'); },
    },
  });
  vm.runInContext("adminState.session = { role: 'cashier' }", context);
  context.adminRequest = async () => { throw new Error('Sem conexão'); };
  await assert.rejects(context.logoutAdmin(), /Sem conexão/);
  assert.equal(vm.runInContext('adminState.token', context), 'cashier-token');
});

test('I19: sessão invalidada recarrega o painel sem reutilizar dados de outro perfil', async () => {
  const actions = [];
  const context = loadAdminScripts({
    Headers,
    fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: 'Sessão inválida' }) }),
    localStorage: {
      getItem: () => 'expired-admin-token',
      removeItem(key) { actions.push(key); },
    },
    window: {
      LABOLARIA_API_URL: 'https://api.example.test',
      location: { reload() { actions.push('reload'); } },
    },
  });
  context.setAuthenticated = (active) => actions.push(active);
  context.initializeGoogleSignIn = () => assert.fail('a página antiga não pode iniciar outro perfil');
  await assert.rejects(context.adminRequest('/api/admin/session'), /Sessão inválida/);
  assert.deepEqual(actions, ['labolaria-admin-token', false, 'reload']);
});

test('store deletion requires typing the exact store name and reloads stores on success', async () => {
  const unitList = { innerHTML: '' };
  const feedback = [];
  const calls = [];
  let promptReply = 'Outro nome';
  let refreshed = 0;
  const context = loadAdminScripts( {
    document: {
      addEventListener() {},
      createElement() {
        return {
          set textContent(value) { this.value = value; },
          get innerHTML() {
            return String(this.value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
          },
        };
      },
      querySelector(selector) { return selector === '#unit-list' ? unitList : null; },
    },
    window: {
      location: { origin: 'https://cleia.example' },
      prompt() { return promptReply; },
    },
  });
  context.showFeedback = (message, isError = false) => feedback.push({ message, isError });
  context.adminRequest = async (path, options) => {
    calls.push([path, options]);
    return { ok: true };
  };
  context.refreshMenu = async () => { refreshed += 1; };
  vm.runInContext(`adminState.units = [{ id: 'store-1', nome: 'Hauer', slug: 'hauer' }]`, context);

  context.renderUnitList();
  assert.match(unitList.innerHTML, /data-delete-unit="store-1"/);
  assert.match(unitList.innerHTML, /Apagar loja/);

  await context.deleteUnit('store-1');
  assert.equal(calls.length, 0);
  assert.equal(feedback.at(-1).isError, true);

  promptReply = ' hauer ';
  await context.deleteUnit('store-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/api/admin/units/store-1');
  assert.equal(calls[0][1].method, 'DELETE');
  assert.equal(refreshed, 1);
  assert.equal(feedback.at(-1).isError, false);

  context.adminRequest = async () => {
    throw new Error('Esta loja tem pedidos e não pode ser apagada.');
  };
  await assert.rejects(context.deleteUnit('store-1'), /Esta loja tem pedidos e não pode ser apagada\./);
});

test('closing the register downloads an Excel workbook and refreshes the list', async () => {
  const downloads = [];
  const feedback = [];
  const stored = {};
  const prompts = [];
  let promptAnswer = '  Maria  da Silva ';
  const context = loadAdminScripts({
    window: {
      confirm: (message) => { context.confirmation = message; return true; },
      prompt: (message, value) => { prompts.push([message, value]); return promptAnswer; },
    },
    localStorage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; }, removeItem() {} },
    URL: { createObjectURL: (blob) => { downloads.push(blob); return 'blob:x'; }, revokeObjectURL() {} },
    Blob: class { constructor(parts, options) { this.bytes = parts[0]; this.type = options.type; } },
    setTimeout: () => {},
    document: {
      addEventListener() {},
      querySelector: () => null,
      body: { appendChild() {} },
      createElement: () => ({ click() { downloads.push(this.download); }, remove() {}, textContent: '', get innerHTML() { return this.textContent; } }),
    },
  });
  const orders = [{
    id: 'a', number: '1212153045', status: 'approved', unitName: 'Hauer', customerName: '=HYPERLINK("x")',
    customerPhone: '5541999991234', fulfillment: 'delivery', deliveryAddress: 'Rua "A", 1',
    items: [{ quantity: 2, name: 'Bolo · Médio' }], subtotalCents: 9000, deliveryFeeCents: 875, notes: 'sem açúcar',
    createdAt: Date.UTC(2026, 11, 12, 18, 30, 45),
  }, {
    id: 'b', number: '1212160000', status: 'rejected', unitName: 'Hauer', customerName: 'Bia', customerPhone: '',
    fulfillment: 'pickup', items: [{ quantity: 1, name: 'Broa' }], subtotalCents: 1200, deliveryFeeCents: null, notes: '',
    createdAt: Date.UTC(2026, 11, 12, 19), scheduledDate: '2026-12-20', scheduledSlot: '09-12', rejectionReason: 'sem estoque',
  }];
  const requests = [];
  const purgeBodies = [];
  const driveBodies = [];
  let purgeFails = false;
  let driveAnswer = { saved: true, name: 'fechamento_caixa_12_1905.xlsx', path: 'Fechamento caixa › 2026 › 12 - dezembro' };
  context.adminRequest = async (path, options) => {
    requests.push(path);
    if (path.startsWith('/api/admin/orders/close/drive')) {
      driveBodies.push(options.body);
      if (driveAnswer instanceof Error) throw driveAnswer;
      return driveAnswer;
    }
    if (path === '/api/admin/orders/purge') {
      purgeBodies.push(JSON.parse(options.body));
      if (purgeFails) throw new Error('falha de rede');
      return { deleted: 2 };
    }
    return { closedAt: Date.UTC(2026, 11, 12, 22, 5), orders, pendingCount: 1 };
  };
  context.refreshOrders = async () => { context.refreshed = true; };
  context.loadClosingStatus = async () => { context.statusLoaded = (context.statusLoaded || 0) + 1; };
  const feedbackErrors = [];
  context.showFeedback = (message, isError = false) => { feedback.push(message); feedbackErrors.push(isError); };
  const button = { disabled: false };

  await context.closeRegister(button);
  // Primeiro fecha, baixa a planilha e a envia ao Drive; só depois apaga exatamente aquele fechamento.
  assert.deepEqual(requests, ['/api/admin/orders/close', `/api/admin/orders/close/drive?closedAt=${Date.UTC(2026, 11, 12, 22, 5)}`, '/api/admin/orders/purge']);
  assert.deepEqual(purgeBodies, [{ closedAt: Date.UTC(2026, 11, 12, 22, 5) }]);
  assert.match(context.confirmation, /APAGAR esses pedidos do banco/);
  assert.match(prompts[0][0], /Nome de quem está fechando o caixa/);
  assert.equal(prompts[0][1], '');
  assert.match(context.confirmation, /em nome de Maria da Silva\?/);
  assert.equal(stored['labolaria-cashier-name'], 'Maria da Silva');
  const [blob, filename] = downloads;
  assert.equal(filename, 'fechamento-2026-12-12-1905-maria-da-silva.xlsx');
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  // O Drive recebe exatamente a planilha baixada.
  assert.equal(driveBodies[0].type, blob.type);
  assert.deepEqual([...driveBodies[0].bytes], [...blob.bytes]);
  const sheets = readXlsx(blob.bytes);
  assert.deepEqual([...sheets.map((sheet) => sheet.name)], ['Resumo', 'Pedidos', 'Itens', 'Produtos', 'Pagamentos']);
  const [summary, ordersSheet, itemsSheet, productsSheet, paymentsSheet] = sheets.map((sheet) => sheet.rows.map((row) => [...row]));
  const summaryRow = (label) => summary.find((row) => row[0] === label)?.slice(1);
  const summaryValue = (label) => summaryRow(label)?.[0];
  assert.equal(summary[0][0], 'La Bolaria — Hauer — Fechamento de caixa');
  assert.equal(summaryValue('Loja'), 'Hauer');
  assert.equal(summaryValue('Caixa'), 'Maria da Silva');
  assert.equal(summaryValue('Fechado em'), '12/12/2026 19:05');
  assert.deepEqual(summaryRow('Total de pedidos'), [2, 1]);
  assert.deepEqual(summaryRow('Aprovados (entram no caixa)'), [1, 0.5]);
  assert.deepEqual(summaryRow('Rejeitados'), [1, 0.5]);
  assert.equal(summaryValue('Agendados (encomendas)'), 1);
  assert.equal(summaryValue('Frete'), 8.75);
  assert.equal(summaryValue('Total aprovado'), 98.75);
  assert.equal(summaryValue('Ticket médio'), 98.75);
  // Quebra por forma de pagamento (aprovados): antes do I23, a modalidade define a forma.
  assert.deepEqual(summaryRow('Pagamento na entrega'), [1, 98.75]);
  assert.deepEqual(summaryRow('Pagamento na retirada'), [0, 0]);
  assert.deepEqual(summaryRow('PIX'), [0, 0]);
  assert.deepEqual(summaryRow('Entrega'), [1, 98.75]);
  assert.deepEqual(summaryRow('Site'), [1, 98.75]);
  assert.equal(summaryRow('Lançado no painel')[0], 0);
  assert.equal(summary.some((row) => row[0] === 'Por loja (aprovados)'), false, 'uma loja só: sem quebra por loja');
  assert.deepEqual(ordersSheet[0].slice(0, 10), ['Pedido', 'Data', 'Hora', 'Agendado para', 'Loja', 'Cliente', 'WhatsApp', 'Situação', 'Etapa', 'Entra no caixa']);
  // Data como data do Excel (número de série), WhatsApp formatado como texto, valores em reais.
  // A fórmula vira texto puro numa célula de string: a planilha não a executa.
  assert.deepEqual(ordersSheet[1], ['1212153045', 46368, '15:30', '', 'Hauer', '=HYPERLINK("x")', '(41) 99999-1234', 'Aprovado', 'Aprovado', 'Sim',
    'Entrega', 'Rua "A", 1', '2x Bolo · Médio', 90, '', 0, 8.75, 98.75, 'Pagamento na entrega', 'Cobrar na entrega', '', 'sem açúcar', 'Site', '']);
  assert.equal(ordersSheet[0].at(-1), 'Motoboy');
  assert.deepEqual(ordersSheet[2].slice(3, 14), ['20/12/2026 9h–12h', 'Hauer', 'Bia', '', 'Rejeitado', '', 'Não', 'Retirada', '', '1x Broa', 12]);
  assert.deepEqual(ordersSheet[2].slice(18, 21), ['Pagamento na retirada', 'Não cobrado', 'sem estoque']);
  // Linha TOTAL: SUBTOTAL (respeita o filtro) com o resultado já gravado.
  assert.deepEqual(ordersSheet[3].slice(0, 1), ['TOTAL']);
  assert.deepEqual(ordersSheet[3].slice(13, 18), [102, '', 0, 8.75, 110.75]);
  assert.deepEqual([...itemsSheet[0].slice(0, 6)], ['Pedido', 'Data', 'Loja', 'Situação', 'Cliente', 'Produto']);
  assert.deepEqual([...itemsSheet.slice(0, 3).map((row) => row[5])], ['Produto', 'Bolo · Médio', 'Broa']);
  assert.equal(itemsSheet[1][2], 'Hauer');
  // Produtos: só os aprovados, com %, preço médio e TOTAL.
  assert.deepEqual(productsSheet[0], ['Produto', 'Tamanho', 'Quantidade', '% unidades', 'Total vendido', '% receita', 'Preço médio', 'Pedidos']);
  assert.deepEqual([...productsSheet.slice(1).map((row) => [row[0], row[2], row[3]])], [['Bolo · Médio', 2, 1], ['TOTAL', 2, '']]);
  assert.deepEqual(paymentsSheet.slice(1).map((row) => row.slice(0, 5)), [
    ['Pagamento na entrega', 'Cobrar na entrega', 'Sim', 1, 98.75],
    ['Pagamento na retirada', 'Não cobrado', 'Não', 1, 12],
    ['TOTAL', '', '', 2, 110.75],
  ]);
  // Estilo: aba colorida, paisagem em 1 página de largura, cabeçalho repetido, cor da situação e fórmula fixa.
  const files = unzipSync(blob.bytes);
  const xml = (path) => new TextDecoder().decode(files[path]);
  assert.match(xml('xl/worksheets/sheet2.xml'), /<sheetPr><tabColor rgb="FF688048"\/><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(xml('xl/worksheets/sheet2.xml'), /<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.match(xml('xl/worksheets/sheet2.xml'), /<f>SUBTOTAL\(109,R2:R3\)<\/f><v>110\.75<\/v>/);
  assert.match(xml('xl/worksheets/sheet2.xml'), /<autoFilter ref="A1:X3"\/>/, 'o filtro não pega a linha TOTAL');
  assert.match(xml('xl/workbook.xml'), /<definedName name="_xlnm.Print_Titles" localSheetId="1">'Pedidos'!\$1:\$1<\/definedName>/);
  assert.doesNotMatch(xml('xl/worksheets/sheet2.xml'), /<f>[^<]*HYPERLINK/);
  const styleOf = (sheetXml, ref) => Number(new RegExp(`<c r="${ref}"[^>]* s="(\\d+)"`).exec(sheetXml)[1]);
  assert.equal(styleOf(xml('xl/worksheets/sheet2.xml'), 'A2'), xlsxEngine.XLSX_STYLE['code:approved']);
  assert.equal(styleOf(xml('xl/worksheets/sheet2.xml'), 'A3'), xlsxEngine.XLSX_STYLE['code:rejected']);
  assert.match(feedback.at(-1), /apagados do banco\. 1 pedido\(s\) pendente/);
  assert.match(feedback.at(-1), /Caixa fechado por Maria da Silva: 2 pedido\(s\) na planilha, 1 aprovado\(s\) somando R\$\s*98,75\. Salva no Drive em Fechamento caixa › 2026 › 12 - dezembro\. Os pedidos foram apagados do banco\. 1 pedido\(s\) pendente/);
  assert.equal(feedbackErrors.at(-1), false);

  // Drive falhou: os pedidos são apagados mesmo assim, e o aviso (de erro) manda guardar o arquivo.
  driveAnswer = new Error('O Google Drive recusou o envio (500).');
  requests.length = 0;
  await context.closeRegister(button);
  assert.equal(requests.at(-1), '/api/admin/orders/purge');
  assert.match(feedback.at(-1), /Planilha baixada, mas não foi para o Drive: O Google Drive recusou o envio \(500\)\. Guarde o arquivo baixado\./);
  assert.match(feedback.at(-1), /Os pedidos foram apagados do banco/);
  assert.equal(feedbackErrors.at(-1), true);

  // Sem o Google conectado: nada a mais no aviso.
  driveAnswer = { saved: false };
  await context.closeRegister(button);
  assert.doesNotMatch(feedback.at(-1), /Drive/);
  assert.equal(feedbackErrors.at(-1), false);
  driveAnswer = { saved: true, name: 'x.xlsx', path: 'Fechamento caixa › 2026 › 12 - dezembro' };
  assert.equal(context.refreshed, true);
  assert.equal(button.disabled, false);

  // Falha ao apagar: o CSV já foi baixado e o aviso explica que entram no próximo fechamento.
  purgeFails = true;
  downloads.length = 0;
  await context.closeRegister(button);
  assert.equal(downloads.length, 2, 'planilha baixada mesmo assim');
  assert.match(feedback.at(-1), /não foi possível apagá-los do banco \(falha de rede\); eles entram de novo no próximo fechamento/);
  purgeFails = false;

  // Cancelar o nome ou deixar em branco não fecha o caixa; o último nome vem sugerido.
  requests.length = 0;
  promptAnswer = null;
  await context.closeRegister(button);
  assert.equal(prompts.at(-1)[1], 'Maria da Silva');
  promptAnswer = '   ';
  await context.closeRegister(button);
  assert.equal(requests.length, 0);
  assert.match(feedback.at(-1), /Informe o nome/);
  promptAnswer = 'Maria da Silva';

  // Histórico vazio: não baixa nada.
  downloads.length = 0;
  context.adminRequest = async () => ({ closedAt: Date.now(), orders: [], pendingCount: 0 });
  await context.closeRegister(button);
  assert.equal(downloads.length, 0);
  assert.match(feedback.at(-1), /Não havia pedidos no histórico/);
});

test('Linktree shows WhatsApp only as a floating button, hidden when the store has no number', () => {
  const classes = new Set(['hidden']);
  const attributes = {};
  const button = {
    href: '#',
    classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } },
    setAttribute(name, value) { attributes[name] = value; },
  };
  const context = loadScript('../public/script/links.js', {
    document: { addEventListener() {}, getElementById: (id) => (id === 'whatsapp-float' ? button : null) },
  });
  const unit = { id: 'store-1', nome: 'Hauer', whatsapp: '+55 (41) 99999-1234' };

  assert.equal(context.linksForUnit(unit).some((link) => /whatsapp/i.test(`${link.title} ${link.icon}`)), false);
  // O cardápio é o destaque da página (botão verde).
  assert.deepEqual([...context.linksForUnit(unit).filter((link) => link.highlight).map((link) => link.title)], ['Cardápio La Bolaria']);
  context.renderWhatsAppFloat(unit);
  assert.equal(classes.has('hidden'), false);
  assert.equal(classes.has('flex'), true);
  assert.match(button.href, /^https:\/\/api\.whatsapp\.com\/send\?phone=5541999991234&text=/);
  assert.match(decodeURIComponent(button.href), /pedido\. 🧁$/, 'emoji fora do BMP chega inteiro');
  assert.match(decodeURIComponent(button.href), /Linktree da La Bolaria Hauer/);
  assert.equal(attributes['aria-label'], 'Fale com a La Bolaria Hauer pelo WhatsApp');

  context.renderWhatsAppFloat({ ...unit, whatsapp: '' });
  assert.equal(classes.has('hidden'), true);

  const html = readFileSync(new URL('../public/linktree.html', import.meta.url), 'utf8');
  assert.match(html, /<a id="whatsapp-float"[^>]*class="[^"]*fixed[^"]*hidden/);
});

test('admin product search ignores accents, matches every word and filters by category', () => {
  const elements = {
    'product-list': { innerHTML: '' },
    'product-search-count': { textContent: '' },
  };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => elements[selector.slice(1)] || null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } }),
    },
  });
  vm.runInContext(`
    adminState.categories = [{ id: 'bolos', nome: 'Nossos Bolos' }, { id: 'broas', nome: 'Broas' }];
    adminState.products = [
      { id: 'p1', nome: 'Bolo de Cenoura', categoria: 'bolos', descricao: 'Com cobertura', tags: ['chocolate'], tamanhos: [{ nome: 'Médio' }], disponivel: true, preco: 45 },
      { id: 'p2', nome: 'Bolo de Fubá', categoria: 'bolos', descricao: '', tags: [], tamanhos: [{ nome: 'Grande' }], disponivel: true, preco: 40 },
      { id: 'p3', nome: 'Broa de Milho', categoria: 'broas', descricao: '', tags: [], tamanhos: [], disponivel: false, preco: 8 },
    ];
  `, context);
  const ids = (query, category = '') => [...context.filterProducts(vm.runInContext('adminState.products', context), query, category)].map((product) => product.id);

  assert.deepEqual(ids(''), ['p1', 'p2', 'p3']);
  assert.deepEqual(ids('fuba'), ['p2'], 'sem acento encontra "Fubá"');
  assert.deepEqual(ids('CENOURA medio'), ['p1'], 'todas as palavras, inclusive o tamanho');
  assert.deepEqual(ids('chocolate'), ['p1'], 'etiquetas');
  assert.deepEqual(ids('broas'), ['p3'], 'nome da categoria');
  assert.deepEqual(ids('bolo', 'broas'), []);
  assert.deepEqual(ids('', 'bolos'), ['p1', 'p2']);

  vm.runInContext(`adminState.productQuery = 'fuba'`, context);
  context.renderProductList();
  assert.match(elements['product-list'].innerHTML, /Bolo de Fubá/);
  assert.doesNotMatch(elements['product-list'].innerHTML, /Cenoura/);
  assert.equal(elements['product-search-count'].textContent, '1 de 3 produtos · Enter abre a edição');

  vm.runInContext(`adminState.productQuery = 'xyz'`, context);
  context.renderProductList();
  assert.match(elements['product-list'].innerHTML, /Nenhum produto encontrado/);
});

test('WhatsApp links with text use api.whatsapp.com, because the wa.me redirect breaks emojis', () => {
  for (const file of ['../public/script/links.js', '../public/script/cardapio.js', '../public/script/admin/orders.js']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /wa\.me\/[^`'"]*\?text=/, file);
    assert.match(source, /api\.whatsapp\.com\/send\?phone=\$\{[^}]+\}&text=\$\{encodeURIComponent\(/, file);
  }
});

test('cardapio without a valid store uses the only store or sends to the store list', () => {
  const replaced = [];
  const historyCalls = [];
  const status = { textContent: '', classList: { toggle() {} } };
  const context = loadScript('../public/script/cardapio.js', {
    URL,
    URLSearchParams,
    history: { replaceState: (_state, _title, url) => historyCalls.push(String(url)) },
    window: {
      location: { search: '', href: 'https://cleia.example/pages/cardapio', replace: (url) => replaced.push(url) },
    },
    document: { addEventListener() {}, querySelector: (selector) => (selector === '#menu-status' ? status : null) },
  });

  // Uma só loja: usa ela, corrige o endereço e a sacola passa a ser dessa loja.
  vm.runInContext("unidades = [{ id: 'store-1', nome: 'Hauer' }]; state.unidadeId = ''", context);
  assert.equal(context.resolveUnit(), true);
  assert.equal(vm.runInContext('state.unidadeId', context), 'store-1');
  assert.equal(vm.runInContext('storageKey()', context), 'labolaria-store-1:sacola');
  assert.equal(historyCalls.at(-1), 'https://cleia.example/pages/cardapio?unidade=store-1');

  // Várias lojas e nenhuma escolhida: vai para a página inicial, que lista as lojas.
  vm.runInContext("unidades = [{ id: 'store-1' }, { id: 'store-2' }]; state.unidadeId = 'apagada'", context);
  assert.equal(context.resolveUnit(), false);
  assert.deepEqual(replaced, ['/']);

  // Loja válida ou lista vazia (falha de rede): não mexe em nada.
  vm.runInContext("state.unidadeId = 'store-2'", context);
  assert.equal(context.resolveUnit(), true);
  vm.runInContext("unidades = []; state.unidadeId = ''", context);
  assert.equal(context.resolveUnit(), true);
  assert.equal(replaced.length, 1);
});

test('admin links the public menu of each store with its id', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /href="cardapio\.html"/, 'sem link de cardápio sem loja');
  const container = { innerHTML: '' };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#public-menu-links' ? container : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); } }),
    },
  });
  vm.runInContext("adminState.units = [{ id: 'store-1', nome: 'Hauer' }, { id: 'a&b', nome: 'Água <Verde>' }]", context);
  context.renderPublicMenuLinks();
  assert.match(container.innerHTML, /href="cardapio\.html\?unidade=store-1"[^>]*>Hauer</);
  assert.match(container.innerHTML, /href="cardapio\.html\?unidade=a%26b"[^>]*>Água &lt;Verde&gt;</);
  vm.runInContext('adminState.units = []', context);
  context.renderPublicMenuLinks();
  assert.match(container.innerHTML, /Cadastre uma loja/);
});

test('admin feedback floats over the page and hides itself', () => {
  const classes = new Set();
  const attributes = {};
  const timers = [];
  const feedbackEl = {
    textContent: '',
    set className(value) { classes.clear(); value.split(/\s+/).forEach((name) => classes.add(name)); },
    classList: { add: (name) => classes.add(name) },
    setAttribute: (name, value) => { attributes[name] = value; },
  };
  const context = loadAdminScripts({
    setTimeout: (callback, delay) => { timers.push([callback, delay]); return timers.length; },
    clearTimeout() {},
    document: { addEventListener() {}, querySelector: (selector) => (selector === '#feedback' ? feedbackEl : null) },
  });
  context.showFeedback('Esta loja tem pedidos e não pode ser apagada.', true);
  assert.equal(feedbackEl.textContent, 'Esta loja tem pedidos e não pode ser apagada.');
  assert.ok(classes.has('fixed') && classes.has('top-4') && classes.has('z-50'), 'visível em qualquer rolagem');
  assert.equal(attributes.role, 'alert');
  assert.equal(timers.at(-1)[1], 12000);
  timers.at(-1)[0]();
  assert.ok(classes.has('hidden'));
  context.showFeedback('Loja salva.');
  assert.equal(attributes.role, 'status');
  assert.equal(timers.at(-1)[1], 6000);
});

test('admin panel has four tabs with their own address, Pedidos being the main one', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  for (const [tab, label] of [['pedidos', 'Pedidos'], ['cardapio', 'Cardápio'], ['cupons', 'Cupons'], ['lojas', 'Lojas']]) {
    assert.match(html, new RegExp(`href="#${tab}" data-admin-tab-link="${tab}"[^>]*>${label}<`));
    assert.match(html, new RegExp(`data-admin-tab="${tab}"`));
  }
  // Cada seção na aba certa.
  const between = (from, to) => html.slice(html.indexOf(from), html.indexOf(to));
  assert.match(between('data-admin-tab="pedidos"', 'data-admin-tab="cupons"'), /id="orders-heading"/);
  assert.match(between('data-admin-tab="cupons"', 'data-admin-tab="lojas"'), /id="coupon-form"[\s\S]*id="coupon-list"/);
  assert.match(between('data-admin-tab="lojas"', 'data-admin-tab="cardapio"'), /id="unit-list"[\s\S]*Backup do banco/);
  assert.match(html.slice(html.indexOf('data-admin-tab="cardapio"')), /id="product-list"[\s\S]*id="product-form"[\s\S]*id="category-form"/);

  const panels = ['pedidos', 'cardapio', 'lojas'].map((tab) => {
    const classes = new Set(tab === 'pedidos' ? [] : ['hidden']);
    return { dataset: { adminTab: tab }, classes, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  });
  const links = ['pedidos', 'cardapio', 'lojas'].map((tab) => ({
    dataset: { adminTabLink: tab }, attrs: {}, className: '',
    setAttribute(name, value) { this.attrs[name] = value; }, removeAttribute(name) { delete this.attrs[name]; },
  }));
  const title = { textContent: '' };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#admin-tab-title' ? title : null),
      querySelectorAll: (selector) => (selector === '[data-admin-tab]' ? panels : links),
    },
  });
  assert.equal(context.adminTabFromHash(''), 'pedidos');
  assert.equal(context.adminTabFromHash('#lojas'), 'lojas');
  assert.equal(context.adminTabFromHash('#qualquer'), 'pedidos');

  context.showAdminTab('cardapio');
  assert.deepEqual(panels.map((panel) => panel.classes.has('hidden')), [true, false, true]);
  assert.equal(links[1].attrs['aria-current'], 'page');
  assert.equal(links[0].attrs['aria-current'], undefined);
  assert.equal(title.textContent, 'Cardápio');
});

test('deleting a store with orders asks a second confirmation and deletes the orders too', async () => {
  const calls = [];
  const feedback = [];
  const confirms = [];
  let confirmReply = false;
  const context = loadAdminScripts({
    window: { prompt: () => 'hauer', confirm: (message) => { confirms.push(message); return confirmReply; } },
  });
  vm.runInContext(`adminState.units = [{ id: 'store-1', nome: 'HAUER', slug: 'hauer' }]`, context);
  context.showFeedback = (message, isError = false) => feedback.push({ message, isError });
  context.refreshMenu = async () => { calls.push('refreshMenu'); };
  context.refreshOrders = async () => { calls.push('refreshOrders'); };
  context.adminRequest = async (path) => {
    calls.push(path);
    if (!path.endsWith('?pedidos=apagar')) {
      throw Object.assign(new Error('Esta loja tem 6 pedido(s).'), { status: 409, data: { orderCount: 6, closedOrderCount: 5 } });
    }
    return { ok: true, deletedOrders: 6 };
  };

  // Cancelar a segunda confirmação não apaga nada.
  await context.deleteUnit('store-1');
  assert.match(confirms[0], /"HAUER" tem 6 pedido\(s\), 5 deles já fechados no caixa[\s\S]*E TODOS esses pedidos para sempre/);
  assert.deepEqual(calls, ['/api/admin/units/store-1']);
  assert.equal(feedback.at(-1).message, 'A loja não foi apagada.');

  calls.length = 0;
  confirmReply = true;
  await context.deleteUnit('store-1');
  assert.deepEqual(calls, ['/api/admin/units/store-1', '/api/admin/units/store-1?pedidos=apagar', 'refreshMenu', 'refreshOrders']);
  assert.equal(feedback.at(-1).message, 'Loja apagada, junto com 6 pedido(s).');
});

/* ---------- Agendamentos no cardápio (T15–T18) ---------- */
function fakeClassList() {
  const names = new Set(['hidden']);
  return {
    names,
    toggle(name, force) { if (force ?? !names.has(name)) names.add(name); else names.delete(name); },
    contains: (name) => names.has(name),
    add: (name) => names.add(name),
    remove: (name) => names.delete(name),
  };
}

function loadScheduleScript({ agenda = { enabled: true }, products = [], fetch } = {}) {
  const radios = { asap: { value: 'asap', checked: true, disabled: false }, scheduled: { value: 'scheduled', checked: false, disabled: false } };
  const elements = {
    'bag-when': {
      classList: fakeClassList(),
      querySelector: (selector) => radios[selector.match(/value="(\w+)"/)[1]],
      addEventListener(_event, listener) { this.listener = listener; },
      choose(value) { this.listener({ target: radios[value] }); },
    },
    'when-asap-option': { classList: fakeClassList() },
    'bag-closed-notice': { classList: fakeClassList() },
    'bag-closed-message': { textContent: '' },
    'unit-closed-banner': { classList: fakeClassList() },
    'unit-closed-badge': { classList: fakeClassList() },
    'unit-closed-message': { textContent: '' },
    'unit-closed-action': { classList: fakeClassList() },
    'unit-closed-whatsapp': { classList: fakeClassList(), href: '#' },
    'bag-made-to-order': { classList: fakeClassList(), textContent: '' },
    'bag-schedule': { classList: fakeClassList(), innerHTML: '' },
    'customer-phone': { required: false, value: '', reportValidity() {} },
    'customer-phone-hint': { textContent: '(opcional)' },
  };
  const requests = [];
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    URL,
    console: { error() {} },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return fetch(url, options);
    },
    window: { location: { search: '?unidade=store-1', origin: 'https://cleia.example' }, LABOLARIA_API_URL: 'https://cleia.example' },
    document: {
      addEventListener() {},
      querySelector: (selector) => elements[selector.slice(1)] ?? null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  context.__agenda = agenda;
  context.__products = products;
  vm.runInContext(`
    unidades = [{ id: 'store-1', nome: 'Loja', whatsapp: '5541999991234', agenda: __agenda }];
    state.unidadeId = 'store-1';
    bolos = __products;
  `, context);
  return { context, elements, radios, requests };
}

const AGENDA_DAYS = [
  { date: '2026-12-19', label: 'sáb 19/12', slots: [
    { id: '09-12', label: '9h–12h', vagas: 0, disponivel: false },
    { id: '15-18', label: '15h–18h', vagas: 2, disponivel: true },
  ] },
  { date: '2026-12-21', label: 'seg 21/12', slots: [{ id: '09-12', label: '9h–12h', vagas: 5, disponivel: true }] },
];
const agendaFetch = (days = AGENDA_DAYS) => async () => ({ ok: true, status: 200, json: async () => ({ days }) });
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('T15: "Para quando?" appears only when the store schedules online and toggles the schedule box', async () => {
  const off = loadScheduleScript({ agenda: { enabled: false }, fetch: agendaFetch() });
  off.context.setupWhenOption();
  assert.equal(off.elements['bag-when'].classList.contains('hidden'), true);
  assert.equal(off.elements['bag-schedule'].classList.contains('hidden'), true);

  const on = loadScheduleScript({ fetch: agendaFetch() });
  on.context.setupWhenOption();
  assert.equal(on.elements['bag-when'].classList.contains('hidden'), false);
  assert.equal(on.radios.asap.checked, true);
  assert.equal(on.elements['bag-schedule'].classList.contains('hidden'), true);
  on.elements['bag-when'].choose('scheduled');
  assert.equal(vm.runInContext('state.quando', on.context), 'scheduled');
  assert.equal(on.elements['bag-schedule'].classList.contains('hidden'), false);
  on.elements['bag-when'].choose('asap');
  assert.equal(vm.runInContext('state.quando', on.context), 'asap');
  assert.equal(on.elements['bag-schedule'].classList.contains('hidden'), true);
});

test('closed weekdays hide immediate orders and explain scheduling availability', async () => {
  const weekdayNames = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const todayName = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(new Date());
  const today = weekdayNames[todayName];
  const closed = loadScheduleScript({
    agenda: { enabled: true, closedWeekdays: [today], blockedDates: [] },
    fetch: agendaFetch(),
  });
  closed.context.setupWhenOption();
  assert.equal(closed.elements['bag-when'].classList.contains('hidden'), false);
  assert.equal(closed.elements['when-asap-option'].classList.contains('hidden'), true);
  assert.equal(closed.radios.asap.disabled, true);
  assert.equal(closed.radios.scheduled.checked, true);
  assert.equal(closed.elements['bag-closed-notice'].classList.contains('hidden'), false);
  assert.match(closed.elements['bag-closed-message'].textContent, /Hoje não fazemos pedidos imediatos\. Escolha uma data/);
  await flush();
  assert.match(closed.elements['bag-schedule'].innerHTML, /data-schedule-day=/);

  const noAgenda = loadScheduleScript({
    agenda: { enabled: false, closedWeekdays: [today], blockedDates: [] },
    fetch: agendaFetch(),
  });
  noAgenda.context.setupWhenOption();
  assert.equal(noAgenda.elements['bag-when'].classList.contains('hidden'), true);
  assert.match(noAgenda.elements['bag-closed-message'].textContent, /agendamento online não está disponível/);
  vm.runInContext('state.sacola = { bolo: 1 }', noAgenda.context);
  await assert.rejects(noAgenda.context.submitOrder(), /fechada hoje/);
  assert.equal(noAgenda.requests.some((request) => request.url.endsWith('/api/orders')), false);
});

const todayInBrasilia = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return {
    weekday: { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday],
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
};

test('closed-store banner and header badge show before any item, with honest copy for each agenda state', () => {
  const { weekday, date } = todayInBrasilia();
  const hidden = (page, id) => page.elements[id].classList.contains('hidden');

  // Aberta: nada de aviso.
  const open = loadScheduleScript({ agenda: { enabled: true, closedWeekdays: [], blockedDates: [] }, fetch: agendaFetch() });
  open.context.renderClosedState();
  assert.equal(hidden(open, 'unit-closed-banner'), true);
  assert.equal(hidden(open, 'unit-closed-badge'), true);

  // Fechada com agenda: banner e selo visíveis, sacola vazia, promete só agendamento.
  const scheduled = loadScheduleScript({ agenda: { enabled: true, closedWeekdays: [weekday], blockedDates: [] }, fetch: agendaFetch() });
  scheduled.context.renderClosedState();
  assert.equal(hidden(scheduled, 'unit-closed-banner'), false);
  assert.equal(hidden(scheduled, 'unit-closed-badge'), false);
  assert.match(scheduled.elements['unit-closed-message'].textContent, /Hoje a Loja não abre\. Por isso, pedidos para hoje não estão disponíveis\. .*agendá-lo/);
  assert.equal(hidden(scheduled, 'unit-closed-action'), false);
  assert.equal(hidden(scheduled, 'unit-closed-whatsapp'), true);

  // Fechada sem agenda: não promete agendamento; oferece falar com a loja pelo WhatsApp.
  const noAgenda = loadScheduleScript({ agenda: { enabled: false, closedWeekdays: [weekday], blockedDates: [] }, fetch: agendaFetch() });
  noAgenda.context.renderClosedState();
  const message = noAgenda.elements['unit-closed-message'].textContent;
  assert.match(message, /agendamento online não está disponível/);
  assert.doesNotMatch(message, /agendá-lo/);
  assert.equal(hidden(noAgenda, 'unit-closed-action'), true);
  assert.equal(hidden(noAgenda, 'unit-closed-whatsapp'), false);
  assert.match(noAgenda.elements['unit-closed-whatsapp'].href, /^https:\/\/api\.whatsapp\.com\/send\?phone=5541999991234&text=/);

  // Data de hoje bloqueada: mesmo estado do dia da semana fechado.
  const blocked = loadScheduleScript({ agenda: { enabled: true, closedWeekdays: [], blockedDates: [date] }, fetch: agendaFetch() });
  assert.equal(blocked.context.unitAvailabilityState().openToday, false);
  blocked.context.renderClosedState();
  assert.equal(hidden(blocked, 'unit-closed-banner'), false);
});

test('"Montar pedido agendado" always slides the menu up under the stuck search bar, with or without items', () => {
  const { weekday } = todayInBrasilia();
  const page = loadScheduleScript({ agenda: { enabled: true, closedWeekdays: [weekday], blockedDates: [] }, fetch: agendaFetch() });
  const scrolls = [];
  let focused = false;
  const extra = {
    header: { getBoundingClientRect: () => ({ height: 61 }) },
    // Antes de rolar, a barra ainda está mais abaixo (bottom 900); presa, ela ocupa 61 + 120 px.
    'section[aria-label="Buscar e filtrar"]': { getBoundingClientRect: () => ({ height: 120, bottom: 900 }) },
    '#result-info': { getBoundingClientRect: () => ({ top: 930 }) },
    '#grid': { setAttribute() {}, focus() { focused = true; } },
  };
  const original = page.context.document.querySelector;
  page.context.document.querySelector = (selector) => extra[selector] ?? original(selector);
  page.context.window.scrollY = 100;
  page.context.window.scrollTo = (options) => scrolls.push(options);
  let opened = 0;
  page.context.openBag = () => { opened += 1; };

  page.context.startScheduledOrder();
  assert.equal(scrolls[0].top, 100 + 930 - (61 + 120) - 8, 'usa a altura da barra presa, não a posição atual');
  assert.equal(focused, true);

  vm.runInContext('state.sacola = { bolo: 1 }', page.context);
  page.context.startScheduledOrder();
  assert.equal(opened, 0, 'não abre a sacola: sobe o cardápio');
  assert.equal(scrolls.length, 2);
});

test('T16: choosing a day and an available slot fills the schedule; sold-out slots are disabled', async () => {
  const { context, elements, requests } = loadScheduleScript({ fetch: agendaFetch() });
  vm.runInContext("state.sacola = { 'bolo|grande': 1, 'bolo|baby': 2, torta: 1 }", context);
  context.setupWhenOption();
  elements['bag-when'].choose('scheduled');
  assert.match(elements['bag-schedule'].innerHTML, /Carregando horários/);
  await flush();
  assert.equal(requests[0].url, 'https://cleia.example/api/units/store-1/agenda?itens=bolo%7Cbaby%2Cbolo%7Cgrande%2Ctorta');
  const html = elements['bag-schedule'].innerHTML;
  assert.match(html, /data-schedule-day="2026-12-19"/);
  assert.match(html, /disabled data-schedule-slot="09-12"[\s\S]*esgotado/);

  context.chooseScheduleSlot('09-12');
  assert.equal(vm.runInContext('state.agendamento', context), null);
  context.chooseScheduleSlot('15-18');
  assert.deepEqual({ ...vm.runInContext('state.agendamento', context) }, { data: '2026-12-19', faixa: '15-18', label: 'sáb 19/12 · 15h–18h' });
  context.chooseScheduleDay('2026-12-21');
  context.chooseScheduleSlot('09-12');
  assert.equal(vm.runInContext('state.agendamento.label', context), 'seg 21/12 · 9h–12h');

  const empty = loadScheduleScript({ fetch: agendaFetch([]) });
  vm.runInContext("state.sacola = { torta: 1 }", empty.context);
  empty.context.setupWhenOption();
  empty.elements['bag-when'].choose('scheduled');
  await flush();
  assert.match(empty.elements['bag-schedule'].innerHTML, /Sem horários disponíveis nos próximos dias\./);
  vm.runInContext('state.sacola = { torta: 1 }', empty.context);
  await assert.rejects(empty.context.submitOrder(), /Não há horários disponíveis para agendamento/);
});

test('T17: a made-to-order item locks the order on "Agendar"', async () => {
  const products = [
    { id: 'bolo', nome: 'Bolo', sobEncomenda: true, antecedenciaHoras: 48 },
    { id: 'torta', nome: 'Torta', sobEncomenda: false },
  ];
  const { context, elements, radios } = loadScheduleScript({ products, fetch: agendaFetch() });
  vm.runInContext("state.sacola = { torta: 1 }", context);
  context.setupWhenOption();
  assert.equal(radios.asap.disabled, false);

  vm.runInContext("state.sacola = { torta: 1, 'bolo|grande': 1 }", context);
  context.updateWhenOptions();
  assert.equal(vm.runInContext('state.quando', context), 'scheduled');
  assert.equal(radios.scheduled.checked, true);
  assert.equal(radios.asap.disabled, true);
  assert.equal(elements['bag-made-to-order'].textContent, 'Este pedido tem item sob encomenda: escolha uma data. Antecedência mínima: 2 dias.');
  assert.equal(elements['bag-made-to-order'].classList.contains('hidden'), false);

  vm.runInContext("state.sacola = { torta: 1 }", context);
  context.updateWhenOptions();
  assert.equal(radios.asap.disabled, false);
  assert.equal(elements['bag-made-to-order'].classList.contains('hidden'), true);

  const card = context.cardHtml({ id: 'bolo', nome: 'Bolo', categoria: 'x', preco: 10, sobEncomenda: true }, 0);
  assert.match(card, />Sob encomenda</);
  assert.doesNotMatch(context.cardHtml({ id: 'torta', nome: 'Torta', categoria: 'x', preco: 10 }, 0), /Sob encomenda/);
});

test('the customer name, WhatsApp and address are remembered on the device and can be cleared', () => {
  const stored = {};
  const storage = {
    getItem: (key) => stored[key] ?? null,
    setItem: (key, value) => { stored[key] = String(value); },
    removeItem: (key) => { delete stored[key]; },
  };
  const elements = {
    'customer-name': { value: '', focus() { this.focused = true; } },
    'customer-phone': { value: '' },
    'delivery-address': { value: '' },
    'customer-saved': { classList: fakeClassList() },
    'bag-fulfillment': { querySelector: () => ({ value: elements.fulfillment }) },
    fulfillment: 'pickup',
  };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    localStorage: storage,
    window: { location: { search: '' } },
    document: { addEventListener() {}, querySelector: (selector) => elements[selector.slice(1)] ?? null },
  });

  // Nada guardado: os campos ficam vazios e o aviso some.
  context.fillSavedCustomer();
  assert.equal(elements['customer-name'].value, '');
  assert.equal(elements['customer-saved'].classList.contains('hidden'), true);

  // Pedido de entrega: guarda nome, WhatsApp formatado e endereço.
  context.saveCustomer({ name: 'Ana', phone: '(41) 99999-1234', address: 'Rua das Flores, 10' });
  assert.deepEqual(JSON.parse(stored['labolaria-cliente']), { name: 'Ana', phone: '(41) 99999-1234', address: 'Rua das Flores, 10' });
  assert.equal(elements['customer-saved'].classList.contains('hidden'), false);

  // Pedido de retirada depois: o endereço de antes continua guardado.
  context.saveCustomer({ name: 'Ana Maria', phone: '(41) 99999-1234', address: '' });
  assert.equal(JSON.parse(stored['labolaria-cliente']).address, 'Rua das Flores, 10');
  assert.equal(JSON.parse(stored['labolaria-cliente']).name, 'Ana Maria');

  // Ao abrir a sacola, preenche só o que está vazio; o endereço só com Entrega escolhida.
  elements['customer-phone'].value = '(41) 98888-7777';
  context.fillSavedCustomer();
  assert.equal(elements['customer-name'].value, 'Ana Maria');
  assert.equal(elements['customer-phone'].value, '(41) 98888-7777');
  assert.equal(elements['delivery-address'].value, '');
  elements.fulfillment = 'delivery';
  context.fillSavedCustomer();
  assert.equal(elements['delivery-address'].value, 'Rua das Flores, 10');

  // Telefone guardado só com números volta formatado; dados estranhos são ignorados.
  stored['labolaria-cliente'] = JSON.stringify({ name: 'Bia', phone: '41977776666', address: 42 });
  assert.deepEqual({ ...context.loadSavedCustomer() }, { name: 'Bia', phone: '(41) 97777-6666', address: '' });
  stored['labolaria-cliente'] = 'não é JSON';
  assert.equal(context.loadSavedCustomer(), null);
  stored['labolaria-cliente'] = JSON.stringify(['Ana']);
  assert.equal(context.loadSavedCustomer(), null);

  // "Não é você? Limpar" apaga o aparelho e os campos.
  stored['labolaria-cliente'] = JSON.stringify({ name: 'Ana', phone: '(41) 99999-1234', address: 'Rua' });
  context.forgetCustomer();
  assert.equal(stored['labolaria-cliente'], undefined);
  assert.equal(elements['customer-name'].value, '');
  assert.equal(elements['customer-phone'].value, '');
  assert.equal(elements['delivery-address'].value, '');
  assert.equal(elements['customer-name'].focused, true);
  assert.equal(elements['customer-saved'].classList.contains('hidden'), true);

  // Sem localStorage (navegação privada), nada quebra.
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.doesNotThrow(() => context.saveCustomer({ name: 'Ana', phone: '(41) 99999-1234', address: '' }));
});

test('an order without the customer WhatsApp is not sent, and a registered order remembers the customer', async () => {
  const { context, elements, requests } = loadScheduleScript({
    products: [{ id: 'bolo', nome: 'Bolo', categoria: 'x', preco: 50 }],
    fetch: agendaFetch(),
  });
  Object.assign(elements, {
    'customer-name': { value: 'Ana', reportValidity() {} },
    'delivery-address': { value: '' },
    'bag-fulfillment': { querySelector: () => ({ value: 'pickup' }) },
  });
  elements['customer-phone'].reportValidity = function reportValidity() { this.reported = true; };
  elements['customer-phone'].focus = function focus() { this.focused = true; };
  vm.runInContext("state.sacola = { bolo: 1 }", context);

  await assert.rejects(context.submitOrder(), /Informe seu WhatsApp com DDD/);
  assert.equal(elements['customer-phone'].reported, true);
  elements['customer-phone'].value = '(41) 9999';
  await assert.rejects(context.submitOrder(), /Informe o WhatsApp com DDD, ex\.: \(41\) 99999-9999\.$/);
  assert.equal(elements['customer-phone'].focused, true);
  assert.equal(requests.filter((request) => request.url.endsWith('/api/orders')).length, 0);

  // Os dados só são guardados depois que o Worker registrou o pedido.
  const source = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(source, /if \(!response\.ok\) throw new Error\(order\.error \|\| 'Não foi possível registrar o pedido\.'\);\n\s+rememberOrder\(order\);\n\s+renderTrackingBanner\(\);\n\s+saveCustomer\(\{/);
});

test('T18: the order carries the schedule and a sold-out slot clears the choice', async () => {
  const products = [{ id: 'bolo', nome: 'Bolo', categoria: 'x', preco: 50, sobEncomenda: false }];
  let orderResponse;
  const fetch = async (url) => (url.includes('/agenda') ? agendaFetch()() : orderResponse());
  const { context, elements, requests } = loadScheduleScript({ products, fetch });
  const inputs = {
    'customer-name': { value: 'Ana', reportValidity() {} },
    'delivery-address': { value: '' },
    'bag-notes': { value: '' },
    'bag-send': { disabled: false },
    'bag-send-label': { textContent: 'Enviar' },
    'bag-fulfillment': { querySelector: () => ({ value: 'pickup' }) },
  };
  Object.assign(elements, inputs);
  vm.runInContext("state.sacola = { bolo: 1 }", context);
  context.setupWhenOption();
  elements['bag-when'].choose('scheduled');
  await flush();

  elements['customer-phone'].value = '(41) 99999-1234';
  await assert.rejects(context.submitOrder(), /Escolha a data e o horário\./);
  assert.equal(requests.filter((request) => request.url.endsWith('/api/orders')).length, 0);

  context.chooseScheduleSlot('15-18');
  orderResponse = async () => ({ ok: false, status: 409, json: async () => ({ error: 'Essa faixa acabou de esgotar. Escolha outro horário.' }) });
  await assert.rejects(context.submitOrder(), /acabou de esgotar/);
  const sent = JSON.parse(requests.find((request) => request.url.endsWith('/api/orders')).options.body);
  assert.deepEqual(sent.agendamento, { data: '2026-12-19', faixa: '15-18' });
  assert.equal(vm.runInContext('state.agendamento', context), null);
  await flush();
  assert.equal(requests.filter((request) => request.url.includes('/agenda')).length, 2);

});

test('I23: a sent order goes to the order page without opening WhatsApp, even when the store has no number', async () => {
  const { context, elements, requests } = loadScheduleScript({
    products: [{ id: 'bolo', nome: 'Bolo', categoria: 'x', preco: 50 }],
    fetch: async () => ({ ok: true, status: 201, json: async () => ({ id: 'order-1', publicCode: 'aB3dE5gH9k', number: '1812120000', subtotalCents: 5000 }) }),
  });
  Object.assign(elements, {
    'customer-name': { value: 'Ana', reportValidity() {} },
    'delivery-address': { value: '' },
    'bag-notes': { value: '' },
    'bag-send': { disabled: false },
    'bag-send-label': { textContent: 'Enviar pedido' },
    'bag-fulfillment': { querySelector: () => ({ value: 'pickup' }) },
  });
  elements['customer-phone'].value = '(41) 99999-1234';
  context.window.open = () => { throw new Error('não deveria abrir o WhatsApp'); };
  vm.runInContext("unidades[0].whatsapp = ''; state.sacola = { bolo: 1 }; renderBag = () => {}; renderGrid = () => {}", context);

  await context.submitOrder();
  assert.equal(requests.filter((request) => request.url.endsWith('/api/orders')).length, 1);
  assert.equal(context.window.location.href, 'https://cleia.example/p/aB3dE5gH9k');
  assert.deepEqual({ ...vm.runInContext('state.sacola', context) }, {});
  // A caminho da página do pedido, o botão fica travado para não enviar duas vezes.
  assert.equal(elements['bag-send'].disabled, true);
  assert.equal(elements['bag-send-label'].textContent, 'Enviando pedido…');

  const source = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /buildWhatsAppUrl|orderApprovalUrl|window\.open/);
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /<span id="bag-send-label">Enviar pedido<\/span>/);
});

test('T19: product form sends made-to-order and lead time, and editing fills both', async () => {
  const fields = {
    nome: { value: 'Bolo de festa' }, categoria: { value: 'bolos' }, descricao: { value: '' }, preco: { value: '120' },
    tags: { value: '' }, image: { value: '', files: [] },
    semControle: { checked: false }, sobEncomenda: { checked: true }, desativado: { checked: false }, antecedenciaHoras: { value: '48' },
  };
  // "Aparece em": rádios Todas/Só nestas e as caixas das lojas.
  const unitRadios = { todas: { checked: true }, algumas: { checked: false } };
  const unitBoxes = [{ value: 'store-1', checked: false }, { value: 'store-2', checked: true }];
  const form = {
    elements: { namedItem: (name) => fields[name] },
    scrollIntoView() {},
    reset() {},
    querySelector: (selector) => unitRadios[selector.match(/lojasModo"\]\[value="(\w+)"/)?.[1]] ?? null,
    querySelectorAll: (selector) => (selector.includes(':checked')
      ? unitBoxes.filter((box) => box.checked)
      : selector.includes('name="lojas"') ? unitBoxes : []),
  };
  const leadField = { classList: fakeClassList() };
  const stub = { classList: fakeClassList(), scrollIntoView() {}, removeAttribute() {}, querySelectorAll: () => [], innerHTML: '' };
  let confirmAnswer = true;
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' }, confirm: () => confirmAnswer },
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#product-form': form, '#lead-time-field': leadField })[selector] ?? stub,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const calls = [];
  context.adminRequest = async (...args) => { calls.push(args); };
  context.refreshMenu = async () => {};
  context.showFeedback = () => {};
  context.renderSizeRows = () => {};
  context.renderCategoryOptions = () => {};

  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  const sent = JSON.parse(calls[0][1].body);
  assert.equal(sent.sobEncomenda, true);
  assert.equal(sent.antecedenciaHoras, 48);
  assert.equal(sent.lojas, null);

  fields.antecedenciaHoras.value = '';
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.equal(JSON.parse(calls[1][1].body).antecedenciaHoras, null);
  fields.antecedenciaHoras.value = '1.5';
  await assert.rejects(context.saveProduct({ preventDefault() {}, currentTarget: form }), /horas inteiras/);
  fields.sobEncomenda.checked = false;
  fields.semControle.checked = true;
  fields.antecedenciaHoras.value = '72';
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  const plain = JSON.parse(calls[2][1].body);
  assert.equal(plain.sobEncomenda, false);
  assert.equal(plain.controlaEstoque, false, '"Sem controle" marcado');
  assert.equal(plain.antecedenciaHoras, null);
  assert.equal(plain.disponivel, true, '"Desativado" desmarcado');
  fields.desativado.checked = true;
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.equal(JSON.parse(calls.at(-1)[1].body).disponivel, false, '"Desativado" marcado: some do cardápio');
  calls.pop();
  fields.desativado.checked = false;
  fields.semControle.checked = false;
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.equal(JSON.parse(calls[3][1].body).controlaEstoque, true);
  calls.length = 3;

  context.editProduct({ id: 'p1', nome: 'Bolo', categoria: 'bolos', preco: 10, sobEncomenda: true, controlaEstoque: false, antecedenciaHoras: 24 });
  assert.equal(fields.sobEncomenda.checked, true);
  assert.equal(fields.semControle.checked, true);
  assert.equal(fields.desativado.checked, false);
  assert.equal(fields.antecedenciaHoras.value, 24);
  assert.equal(leadField.classList.contains('hidden'), false);
  context.editProduct({ id: 'p3', nome: 'Pudim', categoria: 'bolos', preco: 10, disponivel: false });
  assert.equal(fields.desativado.checked, true);
  context.editProduct({ id: 'p2', nome: 'Torta', categoria: 'bolos', preco: 10, sobEncomenda: false, controlaEstoque: true, antecedenciaHoras: null });
  assert.equal(fields.sobEncomenda.checked, false);
  assert.equal(fields.semControle.checked, false);
  assert.equal(fields.antecedenciaHoras.value, '');
  assert.equal(leadField.classList.contains('hidden'), true);

  // Cardápio por loja: "Só nestas lojas" manda a lista; nenhuma loja pede confirmação.
  unitRadios.todas.checked = false;
  unitRadios.algumas.checked = true;
  fields.preco.value = '10'; // editProduct deixou um número no campo
  calls.length = 0;
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.deepEqual(JSON.parse(calls[0][1].body).lojas, ['store-2']);
  unitBoxes[1].checked = false;
  confirmAnswer = false;
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.equal(calls.length, 1, 'sem loja e sem confirmação, nada é salvo');
  confirmAnswer = true;
  await context.saveProduct({ preventDefault() {}, currentTarget: form });
  assert.deepEqual(JSON.parse(calls[1][1].body).lojas, []);

  context.editProduct({ id: 'p3', nome: 'Pamonha', categoria: 'bolos', preco: 10, lojas: ['store-1'] });
  assert.equal(unitRadios.algumas.checked, true);
  assert.equal(unitBoxes[0].disabled, false);
  unitRadios.algumas.checked = false;
  context.editProduct({ id: 'p4', nome: 'Cenoura', categoria: 'bolos', preco: 10 });
  assert.equal(unitRadios.todas.checked, true);
  assert.equal(unitBoxes[0].disabled, true);
});

test('admin product list filters by store and flags products without a store', () => {
  const context = loadAdminScripts();
  vm.runInContext(`adminState.units = [{ id: 'store-1', nome: 'Hauer' }, { id: 'store-2', nome: 'Centro' }];
    adminState.categories = [{ id: 'bolos', nome: 'Bolos' }];`, context);
  const products = [
    { id: 'a', nome: 'Cenoura', categoria: 'bolos' },
    { id: 'b', nome: 'Pamonha', categoria: 'bolos', lojas: ['store-2'] },
    { id: 'c', nome: 'Sumido', categoria: 'bolos', lojas: [] },
  ];
  assert.deepEqual(context.filterProducts(products, '', '', 'store-1').map((p) => p.id), ['a']);
  assert.deepEqual(context.filterProducts(products, '', '', 'store-2').map((p) => p.id), ['a', 'b']);
  assert.deepEqual(context.filterProducts(products, '', '').map((p) => p.id), ['a', 'b', 'c']);
  assert.equal(context.productUnitsLabel(products[0]), '');
  assert.equal(context.productUnitsLabel(products[1]), 'Só em Centro');
  assert.match(context.productUnitsLabel(products[2]), /não aparece em nenhuma loja/i);
});

test('T20: the store agenda form builds the Worker JSON and shows Worker errors', async () => {
  const slotRow = (id, label, start, end, capacity) => ({
    dataset: { slotId: id, slotLabel: label },
    querySelector: (selector) => ({
      '[data-slot-start]': { value: start },
      '[data-slot-end]': { value: end },
      '[data-slot-capacity]': { value: String(capacity) },
    })[selector],
  });
  const fields = { enabled: { checked: true }, leadTimeHours: { value: '48' }, maxDaysAhead: { value: '30' } };
  const nodes = {
    '[data-open-weekday]': [0, 1, 2, 3, 4, 5, 6].map((day) => ({ dataset: { openWeekday: String(day) }, checked: day !== 0 && day !== 1 })),
    '[data-blocked-date]': [{ dataset: { blockedDate: '2026-12-25' } }, { dataset: { blockedDate: '2027-01-01' } }],
    '[data-agenda-slot]': [slotRow('09-12', 'Manhã', '09', '12', 4), slotRow('15-18', 'Tarde', '14', '18', 6)],
  };
  const form = {
    dataset: { unitAgendaForm: 'store-1' },
    elements: { namedItem: (name) => fields[name] },
    querySelectorAll: (selector) => nodes[selector],
  };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://admin.example.test' } },
    document: {
      addEventListener() {},
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const calls = [];
  const feedback = [];
  context.refreshMenu = async () => {};
  context.showFeedback = (message, isError = false) => feedback.push([message, isError]);
  context.adminRequest = async (...args) => { calls.push(args); return { ok: true }; };

  const agenda = context.readAgendaForm(form);
  assert.deepEqual(JSON.parse(JSON.stringify(agenda)), {
    enabled: true,
    openTime: '',
    closeTime: '',
    leadTimeHours: 48,
    maxDaysAhead: 30,
    closedWeekdays: [0, 1],
    blockedDates: ['2026-12-25', '2027-01-01'],
    // A faixa que mudou (15-18 → 14-18) perde o rótulo antigo; o Worker gera um novo.
    slots: [{ id: '09-12', label: 'Manhã', capacity: 4 }, { id: '14-18', label: '', capacity: 6 }],
  });
  const rendered = { innerHTML: '' };
  context.renderAgendaForm(rendered, {
    enabled: false, leadTimeHours: 24, maxDaysAhead: 30, closedWeekdays: [0],
    blockedDates: [], slots: [{ id: '09-12', label: '9h–12h', capacity: 5 }],
  });
  assert.match(rendered.innerHTML, /Dias de funcionamento/);
  assert.match(rendered.innerHTML, /mesmo quando a agenda está desligada/);
  assert.match(rendered.innerHTML, /data-open-weekday="1" type="checkbox" checked/);
  assert.match(rendered.innerHTML, /data-open-weekday="0" type="checkbox"\s+class=/);

  let prevented = false;
  await context.saveUnitAgenda({ target: form, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(calls[0][0], '/api/admin/units/store-1/agenda');
  assert.equal(calls[0][1].method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0][1].body), JSON.parse(JSON.stringify(agenda)));
  assert.deepEqual(feedback.at(-1), ['Agenda salva.', false]);

  context.adminRequest = async () => { throw new Error('Deixe pelo menos um dia da semana aberto.'); };
  await assert.rejects(context.saveUnitAgenda({ target: form, preventDefault() {} }), /pelo menos um dia/);

  fields.leadTimeHours.value = '';
  assert.throws(() => context.readAgendaForm(form), /antecedência mínima em número inteiro/);

  const main = readFileSync(new URL('../public/script/admin/main.js', import.meta.url), 'utf8');
  assert.match(main, /\[data-unit-agenda-form\]'\)\) \{\n\s+saveUnitAgenda\(event\)\.catch\(\(error\) => showFeedback\(error\.message, true\)\)/);
});

const scheduledOrder = (overrides = {}) => ({
  id: 'o1', number: '1912090000', customerName: 'Ana', customerPhone: '5541999991234', unitName: 'Hauer',
  status: 'approved', fulfillment: 'pickup', deliveryAddress: '', deliveryFeeCents: null, notes: '',
  items: [{ quantity: 2, name: 'Bolo de cenoura', lineTotalCents: 10000 }], subtotalCents: 10000,
  createdAt: Date.UTC(2026, 11, 12, 15), statusUpdatedAt: Date.UTC(2026, 11, 12, 16),
  scheduledDate: '2030-12-19', scheduledSlot: '09-12', scheduledLabel: 'qui 19/12 · 9h–12h',
  ...overrides,
});

test('T21: the scheduled view groups orders by scheduled date and every list shows the 📅 tag', () => {
  const list = { innerHTML: '' };
  const context = loadAdminScripts({
    URLSearchParams,
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#orders-list' ? list : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const adminState = vm.runInContext('adminState', context);
  // A partir das 21h em Brasília já é o dia seguinte em UTC; "hoje" segue Brasília.
  const now = new Date(Date.UTC(2026, 11, 13, 1, 30));
  assert.equal(context.scheduledDayLabel('2026-12-12', now), 'Hoje');
  assert.equal(context.scheduledDayLabel('2026-12-13', now), 'Amanhã');
  assert.equal(context.scheduledDayLabel('2026-12-19', now), 'sábado, 19/12/2026');

  adminState.orderView = 'scheduled';
  adminState.orders = [
    scheduledOrder({ id: 'o1' }),
    scheduledOrder({ id: 'o2', scheduledSlot: '15-18', scheduledLabel: 'qui 19/12 · 15h–18h', status: 'pending' }),
    scheduledOrder({ id: 'o3', scheduledDate: '2030-12-20', scheduledLabel: 'sex 20/12 · 9h–12h', createdAt: Date.UTC(2026, 11, 1) }),
  ];
  context.renderOrders();
  const headings = [...list.innerHTML.matchAll(/<h3 class="pt-2[^>]*>([^<]+)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(headings, ['quinta-feira, 19/12/2030', 'sexta-feira, 20/12/2030']);
  // Mantém a ordem da agenda vinda do Worker, mesmo que o pedido mais antigo seja o último.
  assert.deepEqual([...list.innerHTML.matchAll(/data-order-row="(\w+)"/g)].map((match) => match[1]), ['o1', 'o2', 'o3']);
  assert.match(list.innerHTML, /📅 qui 19\/12 · 9h–12h/);

  adminState.orderView = 'history';
  adminState.orders = [scheduledOrder({ status: 'rejected' }), scheduledOrder({ id: 'o9', scheduledDate: null, scheduledSlot: null, scheduledLabel: '' })];
  context.renderOrders();
  assert.equal((list.innerHTML.match(/📅 /g) || []).length, 1);

  adminState.orderView = 'scheduled';
  adminState.orders = [];
  context.renderOrders();
  assert.match(list.innerHTML, /Não há pedidos agendados de hoje em diante\./);
  assert.match(readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8'), /data-order-view="scheduled"[^>]*>Agendados</);
});

test('T22: approval message carries the schedule and the Google Calendar link has the slot times', () => {
  const list = { innerHTML: '' };
  const context = loadAdminScripts({
    URLSearchParams,
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#orders-list' ? list : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const order = scheduledOrder({ fulfillment: 'delivery', deliveryAddress: 'Rua das Flores, 10', deliveryFeeCents: 800, scheduledDate: '2026-12-19' });
  const adminState = vm.runInContext('adminState', context);
  const message = context.buildOrderApprovalMessage(order);
  assert.match(message, /foi \*aprovado\*!\n\n📅 Agendado para: \*qui 19\/12 · 9h–12h\*\n\n🛒 \*Resumo do pedido\*/);
  assert.doesNotMatch(context.buildOrderApprovalMessage(scheduledOrder({ scheduledLabel: '' })), /📅/);

  const url = new URL(context.googleCalendarUrl(order));
  assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(url.searchParams.get('dates'), '20261219T090000/20261219T120000');
  assert.equal(url.searchParams.get('ctz'), 'America/Sao_Paulo');
  assert.equal(url.searchParams.get('text'), '🧁 Pedido #1912090000 · Ana');
  assert.equal(url.searchParams.get('location'), 'Rua das Flores, 10');
  assert.match(url.searchParams.get('details'), /• 2x Bolo de cenoura — R\$\s*100,00\n\nTotal: R\$\s*108,00\nWhatsApp: 5541999991234/);
  assert.equal(new URL(context.googleCalendarUrl(scheduledOrder())).searchParams.get('location'), 'Retirada na loja Hauer');
  assert.equal(context.googleCalendarUrl(scheduledOrder({ scheduledDate: null })), '');

  adminState.orderView = 'scheduled';
  adminState.orders = [scheduledOrder(), scheduledOrder({ id: 'o2', status: 'pending' })];
  context.renderOrders();
  assert.equal((list.innerHTML.match(/Adicionar ao Google Agenda/g) || []).length, 1);
  assert.match(list.innerHTML, /href="https:\/\/calendar\.google\.com\/calendar\/render\?[^"]+" target="_blank" rel="noopener noreferrer"[^>]*>📅 Adicionar ao Google Agenda/);
});

test('"Expandir" opens the product in full view with the whole description, sizes and add button; back closes it', () => {
  const nodes = {};
  const node = (id, extra = {}) => (nodes[id] ||= { id, innerHTML: '', textContent: '', focus() { node.focused = id; }, ...extra });
  let historyCalls = [];
  const dialog = node('product-detail', {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    addEventListener() {},
  });
  const copies = { action: [node('a1'), node('a2')], sizes: [node('s1'), node('s2')], price: [node('p1'), node('p2')] };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    CSS: { escape: (value) => value },
    window: { location: { search: '' }, addEventListener() {} },
    history: { pushState: (...args) => historyCalls.push(['push', ...args]), back: () => historyCalls.push(['back']), replaceState() {} },
    document: {
      addEventListener() {},
      activeElement: null,
      querySelector: (selector) => (selector.startsWith('#') ? node(selector.slice(1)) : null),
      querySelectorAll: (selector) => copies[selector.match(/^\[data-(\w+)=/)?.[1]] || [],
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const descricao = 'Bolo de pamonha feito com milho in natura, assado na palha. '.repeat(6).trim();
  vm.runInContext(`bolos = [${JSON.stringify({ id: 'pamonha', nome: 'Bolo de Pamonha', categoria: 'x', preco: 40, descricao, tags: ['Diet'], sobEncomenda: true, antecedenciaHoras: 24 })}]`, context);
  const bolo = vm.runInContext('bolos[0]', context);

  // No card: descrição em 3 linhas e só o botão "Expandir" na foto.
  const card = context.cardHtml(bolo, 0);
  assert.match(card, /data-expand="pamonha"[^>]*aria-label="Expandir Bolo de Pamonha/);
  assert.match(card, /line-clamp-3[^"]*">Bolo de pamonha/);
  assert.doesNotMatch(card, /Ler descrição completa/);
  assert.match(context.cardHtml({ id: 'b', nome: 'B', categoria: 'x', preco: 1 }, 0), /data-expand="b"[^>]*aria-label="Expandir B/, 'sem descrição, o Expandir continua');

  // Celular (2 colunas): os tamanhos continuam no próprio card, só com o nome (sem "Escolher").
  const sized = { id: 'cenoura', nome: 'Cenoura', categoria: 'x', preco: 30, tamanhos: [
    { id: 'p', nome: 'Baby', preco: 30 }, { id: 'm', nome: 'Médio', preco: 50 }, { id: 'g', nome: 'Grande', preco: 70, disponivel: false },
  ] };
  const sizedCard = context.cardHtml(sized, 0);
  assert.doesNotMatch(sizedCard, /menu-card--sizes|menu-card__from|menu-card__choose|a partir de|Escolher/);
  assert.match(sizedCard, /data-sizes="cenoura"[\s\S]*data-size="m"[\s\S]*data-price="cenoura"[\s\S]*data-action="cenoura"/);
  assert.match(sizedCard, /<span class="size-option__price block/, 'o preço do tamanho tem classe própria para sumir no celular');
  assert.equal(vm.runInContext('typeof fromPriceHtml', context), 'undefined');
  const menuHtml = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(menuHtml, /<div id="grid" class="[^"]*\bgrid-cols-2\b/, 'duas colunas já no celular');
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  const mobile = css.slice(css.indexOf('/* ---------- Cardápio em 2 colunas no celular'));
  const mobileBlock = mobile.slice(0, mobile.indexOf('\n}\n'));
  assert.match(mobileBlock, /@media \(max-width: 639px\)/);
  assert.doesNotMatch(mobileBlock, /\[data-sizes\] \{ display: none; \}|menu-card--sizes|\[data-price\][^{]*\{ display: none/, 'tamanhos, preço e Adicionar aparecem no celular');
  assert.match(mobileBlock, /\.menu-card \.size-option \.size-option__price \{ display: none; \}/);
  assert.match(mobileBlock, /\.menu-card \.menu-card__desc[^{]*\{ display: none; \}/);

  // Janela: descrição inteira, sem corte, com antecedência, tamanhos, preço e botão.
  assert.equal(context.openProductDetail('pamonha'), true);
  assert.equal(dialog.open, true);
  const detail = nodes['product-detail-content'].innerHTML;
  assert.ok(detail.includes(descricao));
  assert.doesNotMatch(detail, /line-clamp/);
  assert.match(detail, /Sob encomenda · 24 h de antecedência/);
  assert.match(detail, /data-sizes="pamonha"/);
  assert.match(detail, /data-price="pamonha"/);
  assert.match(detail, /data-action="pamonha"[^>]*>.*data-add="pamonha"/s);
  assert.equal(historyCalls[0][0], 'push', 'o voltar do celular fecha a janela');
  assert.equal(context.openProductDetail('nao-existe'), false);

  // Adicionar na janela atualiza o card e a janela juntos.
  context.updateCardAction('pamonha');
  assert.ok([...copies.action].every((el) => /data-add="pamonha"/.test(el.innerHTML)));
  assert.ok([...copies.price].every((el) => el.innerHTML.includes('40')));

  // Fechar pelo X desfaz a entrada do histórico; pelo "voltar", não.
  context.closeProductDetail();
  assert.equal(dialog.open, false);
  assert.deepEqual(historyCalls.at(-1), ['back']);
  context.openProductDetail('pamonha');
  historyCalls = [];
  context.closeProductDetail({ fromHistory: true });
  assert.equal(dialog.open, false);
  assert.deepEqual(historyCalls, []);

  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="product-detail"[^>]*aria-labelledby="product-detail-title"/);
  assert.match(html, /id="product-detail-close"[^>]*aria-label="Fechar detalhes do produto"/);
});

test('floating search bar: compact after 24 px scrolling down while stuck, back on 24 px up, never when held or not stuck', () => {
  const bar = { dataset: { compact: 'false' } };
  const chips = { inert: false, toggleAttribute(name, force) { this.inert = force; } };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    setTimeout,
    clearTimeout,
    window: { location: { search: '' } },
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === 'section[aria-label="Buscar e filtrar"]' ? bar : selector === '#chips' ? chips : null),
    },
  });
  const step = (state, y, opts = {}) => JSON.parse(JSON.stringify(context.nextCompactState(state, y, { stuck: true, held: false, ...opts })));
  let s = { compact: false, lastY: 1000, anchor: 1000, dir: 0 };

  s = step(s, 1010);
  assert.equal(s.compact, false, '10 px não basta');
  s = step(s, 1023);
  assert.equal(s.compact, false, '23 px não basta');
  s = step(s, 1024);
  assert.equal(s.compact, true, '24 px para baixo recolhe');
  s = step(s, 1300);
  assert.equal(s.compact, true);

  s = step(s, 1290);
  assert.equal(s.compact, true, 'subir 10 px não volta');
  s = step(s, 1276);
  assert.equal(s.compact, false, '24 px para cima volta');

  s = step(s, 2000, { stuck: false });
  assert.equal(s.compact, false, 'com a barra ainda no lugar dela, nunca recolhe');
  s = step(s, 2100, { held: true });
  assert.equal(s.compact, false, 'durante a rolagem do site, as categorias ficam');
  s = step(s, 2110);
  assert.equal(s.compact, false, 'depois de segurar, conta de novo a partir dali');

  // Celular: subir não traz nada de volta no topo; a busca e o carrinho redondo continuam embaixo.
  let m = { compact: false, lastY: 1000, anchor: 1000, dir: 0 };
  m = step(m, 1100, { mobile: true });
  assert.equal(m.compact, true, 'celular: descer recolhe');
  m = step(m, 600, { mobile: true });
  assert.equal(m.compact, true, 'celular: subir 500 px continua compacto (nada volta no topo)');
  assert.equal('peek' in m, false);
  m = step(m, 500, { mobile: true, stuck: false });
  assert.equal(m.compact, false, 'celular: com a barra de volta ao lugar dela, a busca sobe');
  m = step(m, 1100, { mobile: true });
  m = step(m, 1200, { mobile: true, held: true });
  assert.equal(m.compact, false, 'celular: rolagem do site (categoria) traz tudo de volta');

  // Escolher categoria e "Montar pedido agendado" seguram a barra aberta.
  bar.dataset.compact = 'true';
  chips.inert = true;
  context.holdFiltersOpen();
  assert.equal(bar.dataset.compact, 'false');
  assert.equal(chips.inert, false);
  context.applyFiltersCompact(true);
  assert.equal(chips.inert, true, 'categorias escondidas não recebem foco');

  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /<section aria-label="Buscar e filtrar" data-compact="false" class="filters-bar sticky/);
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.filters-bar\[data-compact="true"\] #search \{[^}]*backdrop-filter: blur\(16px\) saturate\(160%\)/);
});

test('mobile: the search docks near the thumb when compact, keeping its place so the page does not jump; typing keeps it on top', () => {
  const bar = { dataset: { compact: 'false' } };
  const slot = { offsetHeight: 50, style: {} };
  const search = {};
  const doc = {
    activeElement: null,
    addEventListener() {},
    querySelector: (selector) => ({ 'section[aria-label="Buscar e filtrar"]': bar, '.filters-search-slot': slot, '#search': search })[selector] || null,
  };
  const context = loadScript('../public/script/cardapio.js', { URLSearchParams, setTimeout, clearTimeout, window: { location: { search: '' } }, document: doc });
  context.applyFiltersCompact(true);
  assert.equal(slot.style.minHeight, '50px', 'o slot guarda a altura da busca que saiu do fluxo');
  assert.equal(bar.dataset.compact, 'true');

  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 767px\) \{\s*\.filters-bar\[data-compact="true"\] \.filters-search \{\s*position: fixed;[^}]*bottom: calc\(1rem/);
  // O carrinho desce junto: some do cabeçalho, aparece redondo acima da busca; a barra do pedido se recolhe.
  const hidden = String.raw`body:has\(\.filters-bar\[data-compact="true"\]\)`;
  assert.match(css, new RegExp(`${hidden} \\.header-bag \\{[^}]*visibility: hidden`));
  assert.match(css, new RegExp(`${hidden} \\.site-header \\{[^}]*transform: translateY\\(-100%\\)`), 'o cabeçalho também sobe e some');
  assert.match(css, /body:has\(\.filters-bar\[data-compact="true"\]\) #bag-bar \{[^}]*visibility: hidden/, 'a barra do pedido ficaria por cima da busca: continua recolhida');
  assert.match(css, new RegExp(`${hidden} \\.dock-bag \\{[^}]*visibility: visible`));
  assert.doesNotMatch(css, /data-peek/, 'rolar para cima não traz o cabeçalho de volta');
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="dock-bag" data-open-bag class="dock-bag" aria-label="Abrir meu pedido">[\s\S]*?data-bag-count/);
  assert.match(html, /data-open-bag\s+class="header-bag /);

  // Voltando ao topo, a busca entra com animação própria.
  context.applyFiltersCompact(false);
  assert.equal(bar.dataset.returning, 'true');
  const script = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(script, /document\.activeElement === \$\('#search'\)/, 'digitando, a busca fica lá em cima');
});

test('history can be filtered by status (approved, cancelled, rejected) with counts, only in the history view', () => {
  const options = ['all', 'approved', 'cancelled', 'rejected'].map((value) => ({ value, textContent: '' }));
  const nodes = {
    '#order-status-filter-label': { classList: fakeClassList() },
    '#order-status-filter': { options, value: 'all' },
    'label[for="order-sort"]': { classList: fakeClassList() },
    '#orders-list': { innerHTML: '' },
  };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test' },
    document: { addEventListener() {}, querySelector: (selector) => nodes[selector] || null },
  });
  const orders = [
    { id: 'a', status: 'approved' }, { id: 'b', status: 'approved' },
    { id: 'c', status: 'cancelled' }, { id: 'd', status: 'rejected' },
  ];
  assert.deepEqual([...context.filterOrdersByStatus(orders, 'approved')].map((o) => o.id), ['a', 'b']);
  assert.deepEqual([...context.filterOrdersByStatus(orders, 'cancelled')].map((o) => o.id), ['c']);
  assert.equal(context.filterOrdersByStatus(orders, 'all').length, 4);
  assert.equal(context.filterOrdersByStatus(orders, 'qualquer').length, 4, 'valor desconhecido não esconde nada');

  vm.runInContext(`adminState.orders = ${JSON.stringify(orders)}; adminState.orderView = 'history'; adminState.orderStatusFilter = 'cancelled';`, context);
  context.updateOrderStatusFilter();
  assert.equal(nodes['#order-status-filter-label'].classList.contains('hidden'), false);
  assert.deepEqual(options.map((o) => o.textContent), ['Todos (4)', 'Aprovados (2)', 'Cancelados (1)', 'Rejeitados (1)']);
  assert.equal(nodes['#order-status-filter'].value, 'cancelled');

  vm.runInContext("adminState.orderView = 'pending'", context);
  context.updateOrderStatusFilter();
  assert.equal(nodes['#order-status-filter-label'].classList.contains('hidden'), true, 'fora do Histórico, some');

  // Filtro sem resultado mostra a mensagem própria.
  vm.runInContext(`adminState.orders = [${JSON.stringify(orders[0])}]; adminState.orderView = 'history'; adminState.orderStatusFilter = 'rejected';`, context);
  context.renderOrders();
  assert.match(nodes['#orders-list'].innerHTML, /Nenhum pedido rejeitado no histórico/);

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<select id="order-status-filter"[\s\S]*?value="approved">Aprovados[\s\S]*?value="cancelled">Cancelados[\s\S]*?value="rejected">Rejeitados/);
});

test('coupon panel: rules, usage bar and form reading', () => {
  const escapingDocument = {
    addEventListener() {},
    createElement: () => ({
      set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    }),
  };
  const context = loadAdminScripts({ document: escapingDocument });
  vm.runInContext("adminState.units = [{ id: 'store-1', nome: 'HAUER' }]", context);
  const now = Date.UTC(2026, 11, 14, 15);
  const coupon = {
    id: 'c1', code: 'BOLO10', discountType: 'percent', discountValue: 10, minSubtotalCents: 5000,
    unitId: 'store-1', expiresAt: now + 3 * 86_400_000, maxUses: 10, usedCount: 3, pendingCount: 2, status: 'active', active: true,
  };
  const rules = [...context.couponRules(coupon, undefined, now)];
  assert.equal(rules[0], '10% de desconto');
  assert.match(rules[1], /pedidos a partir de R\$\s50,00/);
  assert.equal(rules[2], 'só na loja HAUER');
  assert.match(rules[3], /^válido até 17\/12\/2026 às 12:00$/);
  assert.equal(rules[4], '10 usos no total');
  assert.deepEqual({ ...context.couponUsage(coupon) }, { used: 3, pending: 2, max: 10, remaining: 5 });
  assert.equal(context.couponRelativeExpiry(coupon.expiresAt, now), 'expira em 3 dias');
  assert.equal(context.couponRelativeExpiry(now - 1, now), 'expirou');
  const html = context.couponTicketHtml(coupon, { now });
  assert.match(html, /BOLO10/);
  assert.match(html, /data-coupon-delete="c1"|data-coupon-delete/);
  assert.equal(context.couponRules({ discountType: 'fixed', discountValue: 500 }, [], now).at(-1), 'sem prazo e sem limite de usos');

  const values = {
    code: ' natal10 ', description: ' Natal ', discountType: 'fixed', discountValue: '7,50', minSubtotal: '40',
    unitId: '', expiresByDate: false, expiresAt: '', expiresByUses: true, maxUses: '25',
  };
  const form = { elements: { namedItem: (name) => (typeof values[name] === 'boolean' ? { checked: values[name] } : { value: values[name] }) } };
  assert.deepEqual({ ...context.readCouponForm(form) }, {
    code: 'NATAL10', description: 'Natal', discountType: 'fixed', discountValue: 750, minSubtotalCents: 4000,
    unitId: null, expiresAt: null, maxUses: 25, active: true,
  });
  values.discountType = 'percent';
  values.discountValue = '120';
  assert.throws(() => context.readCouponForm(form), /porcentagem de 1 a 100/);
  values.discountValue = '15';
  values.expiresByUses = false;
  values.expiresByDate = true;
  assert.throws(() => context.readCouponForm(form), /data e a hora/);
  assert.match(context.generateCouponCode(() => 0), /^BOLARIA-[A-Z2-9]{4}$/);
});

// A conta do desconto existe no Worker (que decide o valor) e no cardápio (que mostra o valor antes do
// pedido). As duas precisam dar o mesmo resultado; senão o cliente vê um total e paga outro.
test('promotion and coupon math in the menu are the same as in the Worker', async () => {
  const { promotionUnitPrice } = await import('../cloudflare/promotions.mjs');
  const { couponDiscountCents } = await import('../cloudflare/coupons.mjs');
  const context = loadScript('../public/script/cardapio.js', { URLSearchParams, window: { location: { search: '' } } });
  const prices = [0, 1, 99, 1000, 1999, 2650, 12345, 100000];
  const discounts = [
    { discountType: 'percent', discountValue: 1 }, { discountType: 'percent', discountValue: 15 },
    { discountType: 'percent', discountValue: 33 }, { discountType: 'percent', discountValue: 100 },
    { discountType: 'fixed', discountValue: 1 }, { discountType: 'fixed', discountValue: 500 },
    { discountType: 'fixed', discountValue: 200000 },
  ];
  for (const discount of discounts) {
    for (const price of prices) {
      const label = `${discount.discountType} ${discount.discountValue} sobre ${price}`;
      assert.equal(context.promotionUnitPrice(discount, price), promotionUnitPrice(discount, price), `promoção: ${label}`);
      assert.equal(context.couponDiscountCents({ ...discount, minSubtotalCents: 0 }, price), couponDiscountCents(discount, price), `cupom: ${label}`);
    }
  }
});

test('menu coupon math matches the Worker: minimum, cap and percent rounding', () => {
  const context = loadScript('../public/script/cardapio.js', { URLSearchParams, window: { location: { search: '' } } });
  const percent = { code: 'BOLO10', discountType: 'percent', discountValue: 10, minSubtotalCents: 5000 };
  assert.equal(context.couponDiscountCents(percent, 4999), 0);
  assert.equal(context.couponMissingCents(percent, 4999), 1);
  assert.equal(context.couponDiscountCents(percent, 5555), 556);
  const fixed = { code: 'MENOS20', discountType: 'fixed', discountValue: 2000, minSubtotalCents: 0 };
  assert.equal(context.couponDiscountCents(fixed, 1500), 1500);
  assert.equal(context.couponDiscountCents(null, 1500), 0);
  assert.match(context.couponOfferLabel(fixed), /R\$\s20,00 OFF/);
  vm.runInContext("state.sacola = { 'cake-1': 2, 'cake-2|v-m': 1 }", context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.bagItemsPayload())), [
    { productId: 'cake-1', quantity: 2 }, { productId: 'cake-2', variantId: 'v-m', quantity: 1 },
  ]);
});

/* ---------- Descontos automáticos e link do cupom ---------- */
function loadMenuWithPromotions({ search = '?unidade=store-1', storage = {} } = {}) {
  const replaced = [];
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    URL,
    Intl,
    window: { location: { search, href: `https://cleia.example/pages/cardapio${search}` } },
    history: { replaceState: (_state, _title, url) => replaced.push(String(url)) },
    document: {
      addEventListener() {},
      querySelector: () => ({ value: '', disabled: false, textContent: '', innerHTML: '', focus() {}, classList: { toggle() {}, add() {}, remove() {} } }),
      querySelectorAll: () => [],
      createElement: () => ({
        set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
      }),
    },
    localStorage: {
      getItem: (key) => storage[key] ?? null,
      setItem: (key, value) => { storage[key] = value; },
      removeItem: (key) => { delete storage[key]; },
    },
  });
  vm.runInContext(`
    state.unidadeId = 'store-1';
    bolos = [
      { id: 'cake-1', nome: 'Cenoura', categoria: 'bolos', preco: 30, tamanhos: [] },
      { id: 'cake-2', nome: 'Fubá', categoria: 'bolos', preco: 20, tamanhos: [] },
      { id: 'cake-3', nome: 'Torta', categoria: 'bolos', preco: 40, tamanhos: [
        { id: 'p', nome: 'Pequena', preco: 40 }, { id: 'm', nome: 'Média', preco: 60 },
      ] },
    ];
    menuCategorias = [{ id: 'bolos', nome: 'Bolos', icone: 'cake', cor: '#688048' }];
  `, context);
  return { context, replaced, storage };
}

test('menu promotions: best price per item, store, period and weekday, and the Promoções filter', () => {
  const { context } = loadMenuWithPromotions();
  // Terça, 15/12/2026, 12:00 em Brasília.
  const now = Date.UTC(2026, 11, 15, 15);
  vm.runInContext(`promocoes = [
    { id: 'all', name: 'Loja toda', discountType: 'percent', discountValue: 10, productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [] },
    { id: 'carrot', name: 'Semana do Cenoura', discountType: 'fixed', discountValue: 800, productIds: ['cake-1'], unitId: null, startsAt: null, endsAt: ${now + 3 * 3600000}, weekdays: [] },
    { id: 'wed', name: 'Quarta', discountType: 'percent', discountValue: 90, productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [3] },
    { id: 'other', name: 'Outra loja', discountType: 'percent', discountValue: 90, productIds: [], unitId: 'store-2', startsAt: null, endsAt: null, weekdays: [] },
    { id: 'soon', name: 'Amanhã', discountType: 'percent', discountValue: 90, productIds: [], unitId: null, startsAt: ${now + 1000}, endsAt: null, weekdays: [] },
  ]`, context);
  const product = (id) => vm.runInContext(`bolos.find((b) => b.id === '${id}')`, context);
  const cenoura = context.priceInfo(product('cake-1'), null, now);
  assert.equal(cenoura.cents, 2200, 'R$ 8 de desconto vence os 10%');
  assert.equal(cenoura.promo.id, 'carrot');
  assert.equal(context.priceInfo(product('cake-2'), null, now).cents, 1800);
  const torta = product('cake-3');
  assert.equal(context.priceInfo(torta, torta.tamanhos[1], now).cents, 5400, 'o desconto vale em cada tamanho');
  assert.deepEqual([...context.livePromotions(now)].map((promo) => promo.id), ['all', 'carrot']);
  assert.deepEqual({ ...context.promoTimeLabel(cenoura.promo, now) }, { text: 'termina em 3 h', urgent: true });
  assert.equal(context.promoTimeLabel({ weekdays: [2], endsAt: null }, now).text, 'toda terça');
  assert.equal(context.promoTimeLabel({ weekdays: [5, 6], endsAt: null }, now).text, 'às sextas e sábados');
  assert.equal(context.promoTimeLabel({ weekdays: [1, 2, 3, 4, 5], endsAt: null }, now).text, 'todos os dias, exceto domingo e sábado');
  assert.match(context.promoValueLabel(cenoura.promo), /^-R\$\s8$/);
  assert.equal(context.promoValueLabel({ discountType: 'percent', discountValue: 15 }), '-15%');

  // rebuildCategorias e filteredBolos usam o relógio de verdade: sem prazo, o teste não depende da hora em que roda.
  vm.runInContext("promocoes = promocoes.filter((p) => p.id === 'carrot').map((p) => ({ ...p, endsAt: null })); rebuildCategorias()", context);
  assert.deepEqual([...vm.runInContext('categorias', context)].map((c) => c.id), ['todos', 'promocoes', 'bolos']);
  vm.runInContext("state.categoria = 'promocoes'", context);
  assert.deepEqual([...context.filteredBolos()].map((b) => b.id), ['cake-1']);
  vm.runInContext('promocoes = []; rebuildCategorias()', context);
  assert.deepEqual([...vm.runInContext('categorias', context)].map((c) => c.id), ['todos', 'bolos'], 'sem promoção, sem filtro');
});

test('the bag uses the promoted price and counts the savings', () => {
  const { context } = loadMenuWithPromotions();
  vm.runInContext(`
    promocoes = [{ id: 'all', name: 'Loja toda', discountType: 'percent', discountValue: 10, productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [] }];
    state.sacola = { 'cake-1': 2, 'cake-3|m': 1 };
  `, context);
  assert.equal(context.bagSubtotalCents(), 2 * 2700 + 5400);
  assert.equal(context.bagPromotionSavingsCents(), 2 * 300 + 600);
  const entry = context.bagEntry('cake-3|m');
  assert.equal(entry.precoTabela, 60);
  assert.equal(entry.preco, 54);
  assert.match(context.priceHtml(vm.runInContext("bolos[0]", context)), /<s class="promo-old"[^>]*>R\$\s30,00<\/s>[\s\S]*R\$\s27,00/);
});

test('a coupon link (?cupom=) is kept until the bag has items, then applied once', async () => {
  const { context, replaced, storage } = loadMenuWithPromotions({ search: '?unidade=store-1&cupom=natal10' });
  const calls = [];
  const toasts = [];
  vm.runInContext('renderCouponLinkBanner = () => {}; renderCoupon = () => {}', context);
  context.showToast = (message) => toasts.push(message);
  context.window.LABOLARIA_API_URL = 'https://cleia.example';
  context.fetch = async (url, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ coupon: { code: 'NATAL10', discountType: 'percent', discountValue: 10, minSubtotalCents: 0 } }) };
  };

  context.captureCouponLink();
  assert.equal(replaced.at(-1), 'https://cleia.example/pages/cardapio?unidade=store-1', 'o código sai do endereço');
  assert.equal(storage['labolaria-store-1:sacola:cupom-link'], 'NATAL10');
  assert.equal(calls.length, 0, 'sacola vazia: só guarda');
  assert.match(toasts[0], /NATAL10 guardado/);

  vm.runInContext("state.sacola = { 'cake-1': 1 }", context);
  context.applyPendingCoupon();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, 'NATAL10');
  assert.equal(vm.runInContext('state.cupom.code', context), 'NATAL10');
  assert.equal(storage['labolaria-store-1:sacola:cupom-link'], undefined, 'aplicado: sai da espera');
});

test('the Linktree forwards ?cupom= to the menu button', () => {
  const context = loadScript('../public/script/links.js', { location: { search: '?cupom=natal10' } });
  const [menu] = context.linksForUnit({ id: 'store-1', nome: 'Hauer', customLinks: [] });
  assert.equal(menu.url, './pages/cardapio.html?unidade=store-1&cupom=NATAL10');
  assert.match(menu.subtitle, /Cupom NATAL10/);
});

test('admin promotion form: products or whole store, weekdays and a live preview', () => {
  const escapingDocument = {
    addEventListener() {},
    createElement: () => ({
      set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    }),
    querySelectorAll: () => [],
  };
  const context = loadAdminScripts({ document: escapingDocument });
  vm.runInContext(`adminState.products = [
    { id: 'cake-1', nome: 'Cenoura', preco: 30, categoria: 'bolos' },
    { id: 'cake-2', nome: 'Fubá', preco: 20, categoria: 'bolos' },
  ]`, context);
  const values = {
    name: '  Terça  do bolo ', discountType: 'percent', discountValue: '15', scope: 'products', unitId: '',
    startsAt: '', endsByDate: false, endsAt: '',
  };
  const days = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ value: String(day), checked: day === 2 }));
  const form = {
    elements: { namedItem: (name) => (typeof values[name] === 'boolean' ? { checked: values[name] } : { value: values[name], placeholder: '15' }) },
    querySelectorAll: () => days,
  };
  assert.throws(() => context.readPromotionForm(form), /pelo menos um produto/);
  vm.runInContext("adminState.promotionProductIds = new Set(['cake-1'])", context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.readPromotionForm(form))), {
    name: 'Terça do bolo', discountType: 'percent', discountValue: 15, minSubtotalCents: 0, productIds: ['cake-1'], unitId: null,
    startsAt: null, endsAt: null, weekdays: [2], active: true,
  });
  days.forEach((day) => { day.checked = true; });
  values.scope = 'all';
  values.discountType = 'fixed';
  values.discountValue = '5';
  const everyDay = context.readPromotionForm(form);
  assert.deepEqual([...everyDay.weekdays], [], 'os 7 dias = todos os dias');
  assert.deepEqual([...everyDay.productIds], []);
  assert.equal(everyDay.discountValue, 500);
  days.forEach((day) => { day.checked = false; });
  assert.throws(() => context.readPromotionForm(form), /pelo menos um dia/);

  const preview = context.promotionPreviewHtml({ name: 'Terça do bolo', discountType: 'percent', discountValue: 15, productIds: ['cake-1'], weekdays: [2], endsAt: null });
  assert.match(preview, /Cenoura/);
  assert.match(preview, /-15%/);
  assert.match(preview, /R\$\s30,00<\/s>[\s\S]*R\$\s25,50/);
  assert.match(preview, /toda terça/);
  assert.equal(context.promotionWeekdaysText([0]), 'todo domingo');
  assert.equal(context.promotionWeekdaysText([1, 2, 3, 4, 5, 6]), 'todos os dias, exceto domingo');
  assert.match(context.couponMenuUrl('NATAL10', 'store-1', 'https://cleia.example'), /^https:\/\/cleia\.example\/pages\/cardapio\?unidade=store-1&cupom=NATAL10$/);
});

test('google card: setup hint, connect button and the connected Drive and Agenda controls', () => {
  const box = { innerHTML: '' };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#google-card' ? box : null),
      createElement: () => ({ textContent: '', get innerHTML() { return this.textContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); } }),
    },
  });
  const state = vm.runInContext('adminState', context);
  state.google = { configured: false, connected: false };
  context.renderGoogleCard();
  assert.match(box.innerHTML, /GOOGLE_CLIENT_SECRET/);
  assert.doesNotMatch(box.innerHTML, /data-google-connect/);

  state.google = { configured: true, connected: false };
  context.renderGoogleCard();
  assert.match(box.innerHTML, /data-google-connect[^>]*>🔗 Conectar Google/);

  state.google = {
    configured: true, connected: true, email: 'cleia@example.test', drive: true, calendar: false, calendarEnabled: true,
    driveWeekdays: [1, 4], driveFolderUrl: 'https://drive.google.com/drive/folders/x', lastBackupAt: Date.UTC(2026, 11, 17, 6),
    lastBackupName: 'la-bolaria-backup-2026-12-17-0300.zip', lastBackupError: null, tokenError: null,
  };
  context.renderGoogleCard();
  assert.match(box.innerHTML, /Falta a permissão do Agenda/);
  assert.match(box.innerHTML, /data-google-day="1" checked/);
  assert.doesNotMatch(box.innerHTML, /data-google-day="2" checked/);
  assert.match(box.innerHTML, /Último backup: 17\/12\/2026 às 03:00/);
  assert.match(box.innerHTML, /data-google-calendar checked disabled/);
  assert.equal(context.googleWeekdaysLabel([1, 4]), 'Backup automático às seg, qui, às 3h (2× por semana).');
  assert.equal(context.googleWeekdaysLabel([]), 'Backup automático desligado.');
});

test('the privacy policy covers orders, the browser storage and the limited use of the Google data, linked from the home page', () => {
  const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const page = read('pages/privacidade.html');
  // Nome, WhatsApp e endereço ficam no aparelho depois do pedido (cardapio.js: saveCustomer).
  assert.match(page, /Não é você\? Limpar/);
  assert.doesNotMatch(page, /Nome, telefone e endereço não ficam guardados/);
  assert.match(page, /<title>Política de privacidade · La Bolaria<\/title>/);
  for (const id of ['quem-somos', 'pedidos', 'navegador', 'google', 'guarda', 'direitos', 'contato']) {
    assert.match(page, new RegExp(`<section id="${id}">`), id);
    assert.match(page, new RegExp(`href="#${id}"`), id);
  }
  assert.match(page, /api-services-user-data-policy/);
  assert.match(page, /requisitos de uso limitado/);
  assert.match(page, /mailto:labolariahauer@gmail\.com/);
  assert.doesNotMatch(page, /<(script|link)[^>]+tailwind/i);
  assert.match(read('pages/stores.html'), /<a href="\/privacidade"[^>]*>Privacidade<\/a>/);
});

test('the help page has a searchable FAQ and tutorials, linked from the panel', () => {
  const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const page = read('pages/ajuda.html');
  const script = read('script/ajuda.js');
  assert.match(page, /<title>Central de ajuda · La Bolaria<\/title>/);
  assert.match(page, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(page, /<input id="help-search" type="search"/);
  assert.match(page, /<script src="\/script\/ajuda\.js\?v=\d+"><\/script>/);
  assert.doesNotMatch(page, /<(script|link)[^>]+tailwind/i);
  assert.doesNotMatch(script, /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML/);

  // Ids únicos, links internos válidos e todo item num assunto que tem botão.
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  for (const [, anchor] of page.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(anchor), anchor);
  const chips = new Set([...page.matchAll(/class="chip" type="button" data-topic="([^"]+)"/g)].map((match) => match[1]));
  const items = [...page.matchAll(/<details class="item" id="([^"]+)" data-topic="([^"]+)" data-keywords="([^"]+)">/g)];
  assert.ok(items.length >= 30, `só ${items.length} itens`);
  assert.equal(items.length, (page.match(/<details /g) || []).length, 'todo <details> precisa de id, data-topic e data-keywords');
  for (const [, id, topics] of items) {
    for (const topic of topics.split(' ')) assert.ok(chips.has(topic), `${id}: ${topic}`);
  }

  // A busca ignora acento e caixa, e exige todas as palavras.
  const context = { window: {}, document: { readyState: 'loading', addEventListener() {} } };
  vm.runInNewContext(script, context);
  const { normalize, queryWords, matches } = context.window.LaBolariaAjuda;
  assert.equal(normalize('  Cardápio   PROMOÇÃO '), 'cardapio promocao');
  assert.deepEqual([...queryWords('Fechar o Caixa')], ['fechar', 'caixa']);
  assert.equal(matches(normalize('Como funciona o fechamento de caixa?'), queryWords('caixa fechamento')), true);
  assert.equal(matches(normalize('Como funciona o fechamento de caixa?'), queryWords('caixa cupom')), false);

  // Pública, sem login: botão sempre visível no painel e links na página inicial.
  const admin = read('pages/admin.html');
  assert.match(admin, /<a id="help-link" href="\/ajuda" target="_blank" rel="noopener" class="[^"]*"[^>]*>❓ Ajuda<\/a>/);
  assert.doesNotMatch(admin, /data-admin-tab="ajuda"|ajuda\.(css|js)/);
  const home = read('pages/stores.html');
  assert.match(home, /<a href="\/ajuda"[^>]*>\s*<span aria-hidden="true">❓<\/span> Ajuda: como usar o sistema/);
  assert.match(home, /<a href="\/ajuda"[^>]*>Ajuda<\/a>/);
});

test('I21: Super Admin picks the store to close, and the closing goes with that store', async () => {
  const menu = { innerHTML: '', classList: fakeClassList() };
  const closeButton = { disabled: false, setAttribute() {} };
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev', prompt: () => 'Ana', confirm: (text) => { context.confirmation = text; return true; } },
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#close-register-units': menu, '#close-register': closeButton })[selector] ?? null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
    URL,
  });
  vm.runInContext("adminState.session = { role: 'admin' }; adminState.units = [{ id: 'u1', nome: 'Hauer' }, { id: 'u2', nome: 'Água <Verde>' }]", context);
  assert.equal(await context.startCloseRegister(closeButton), false);
  assert.equal(menu.classList.contains('hidden'), false);
  assert.match(menu.innerHTML, /data-close-unit=""[^>]*>🏪 Todas as lojas/);
  assert.match(menu.innerHTML, /data-close-unit="u2"[^>]*>🧁 Água &#60;Verde&#62;/);

  const requests = [];
  context.adminRequest = async (path, options) => {
    requests.push([path, options?.body]);
    return { closedAt: 1, orders: [], pendingCount: 0 };
  };
  context.loadClosingStatus = async () => {};
  context.showFeedback = () => {};
  assert.equal(await context.closeRegister(closeButton, 'u1'), true);
  assert.deepEqual(JSON.parse(requests[0][1]), { unitId: 'u1' });
  assert.match(context.confirmation, /Fechar o caixa da loja Hauer em nome de Ana/);
  await context.closeRegister(closeButton);
  assert.deepEqual(JSON.parse(requests[1][1]), {});
  assert.match(context.confirmation, /Fechar o caixa de todas as lojas/);

  // Caixa: fecha direto a própria loja, sem menu.
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'u2' }", context);
  context.closeRegister = async (button, unitId) => { context.direct = unitId ?? ''; return true; };
  await context.startCloseRegister(closeButton);
  assert.equal(context.direct, '');
});

test('I21: the panel shows the result of the automatic closing of the last 36 hours', () => {
  const box = { innerHTML: '', hidden: true };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#closing-status' ? box : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  const now = Date.UTC(2026, 11, 18, 12);
  const lines = context.closingStatusLines([
    { unitName: 'Hauer', autoAt: Date.UTC(2026, 11, 18, 6, 5), autoCount: 12, autoName: 'fechamento_caixa_hauer_18_0305.xlsx', autoPath: 'Fechamento caixa › 2026 › 12 - dezembro' },
    { unitName: 'Água Verde', autoErrorAt: Date.UTC(2026, 11, 18, 6, 15), autoError: 'O Google Drive não está conectado.' },
    { unitName: 'Antiga', autoAt: Date.UTC(2026, 11, 10, 6, 5), autoCount: 3 },
  ], now);
  assert.equal(lines.length, 2);
  assert.match(lines[0].text, /^🌙 Fechamento automático de Hauer em 18\/12,? 03:05: 12 pedido\(s\) na planilha fechamento_caixa_hauer_18_0305\.xlsx/);
  assert.equal(lines[1].error, true);
  assert.match(lines[1].text, /não aconteceu .*O Google Drive não está conectado\. Nenhum pedido foi apagado\./);

  context.renderClosingStatus([{ unitName: 'Hauer', autoErrorAt: Date.now(), autoError: '<b>x</b>' }]);
  assert.equal(box.hidden, false);
  assert.match(box.innerHTML, /&#60;b&#62;x/);
  context.renderClosingStatus([]);
  assert.equal(box.hidden, true);
});

test('I21: a cashier leaving with orders in the register chooses to close now or leave it for 3h', async () => {
  const listeners = [];
  const dialog = {
    returnValue: '',
    addEventListener(name, handler) { listeners.push(handler); },
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; listeners.splice(0).forEach((handler) => handler()); },
  };
  const count = { textContent: '' };
  const context = loadAdminScripts({
    document: { addEventListener() {}, querySelector: (selector) => ({ '#exit-dialog': dialog, '#exit-dialog-count': count })[selector] ?? null },
  });
  const today = context.brasiliaDateKey();
  let history = [
    { id: '1', status: 'approved' },
    { id: '2', status: 'rejected' },
    { id: '3', status: 'approved', scheduledDate: '2099-01-01' },
  ];
  context.adminRequest = async (path) => { assert.equal(path, '/api/admin/orders?view=history'); return { orders: history }; };
  const logouts = [];
  const switches = [];
  context.logoutAdmin = async (options) => { logouts.push(options); };
  context.startProfileSwitch = async () => { switches.push(true); };
  let closeAnswer = true;
  context.closeRegister = async () => { context.closed = (context.closed || 0) + 1; return closeAnswer; };

  // Super Admin sai direto.
  vm.runInContext("adminState.session = { role: 'admin' }", context);
  await context.exitPanel();
  assert.equal(logouts.length, 1);

  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'u1' }", context);
  let leaving = context.exitPanel({ switchProfile: true });
  await flush();
  assert.equal(dialog.open, true);
  assert.equal(count.textContent, 'Há 2 pedidos decididos no caixa desta loja.', 'a encomenda futura não conta');
  dialog.close('auto');
  await leaving;
  assert.equal(switches.length, 1, 'trocar perfil abre seleção sem deslogar');
  assert.equal(logouts.length, 1);
  assert.equal(context.closed, undefined);

  leaving = context.exitPanel();
  await flush();
  dialog.close('close');
  await leaving;
  assert.equal(context.closed, 1);
  assert.equal(logouts.length, 2);

  // Desistiu no meio do fechamento: continua no painel.
  closeAnswer = false;
  leaving = context.exitPanel();
  await flush();
  dialog.close('close');
  await leaving;
  assert.equal(logouts.length, 2);

  leaving = context.exitPanel();
  await flush();
  dialog.close('cancel');
  await leaving;
  assert.equal(logouts.length, 2);

  // Sem pedidos para fechar: sai direto.
  history = [{ id: '4', status: 'pending' }, { id: '5', status: 'approved', scheduledDate: '2099-01-01' }];
  await context.exitPanel();
  assert.equal(logouts.length, 3);
  assert.ok(today);

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="exit-dialog"[\s\S]*?value="close"[^>]*>Fechar o caixa agora e sair<\/button>[\s\S]*?value="auto"[^>]*>Deixar para o fechamento automático e sair<\/button>/);
});

test('the illustrated help steps use existing, light images with valid markers and filled messages', () => {
  const page = readFileSync(new URL('../public/pages/ajuda.html', import.meta.url), 'utf8');
  const images = [...page.matchAll(/<img src="\/ajuda\/([a-z0-9-]+)\.webp\?v=\d+" width="(\d+)" height="(\d+)" alt="([^"]+)" loading="lazy" decoding="async" \/>/g)];
  assert.ok(images.length >= 8, `só ${images.length} capturas`);
  assert.equal(images.length, (page.match(/<img src="\/ajuda\//g) || []).length, 'toda captura com width, height, alt e loading="lazy"');
  const shots = new Set();
  for (const [, name, width, height] of images) {
    const file = new URL(`../public/ajuda/${name}.webp`, import.meta.url);
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP', name);
    assert.ok(bytes.length <= 400 * 1024, `${name} passa de 400 KB`);
    assert.ok(Number(width) > 0 && Number(height) > 0, name);
    shots.add(name);
  }
  // Marcadores: de uma captura que existe, dentro da imagem, sem número repetido.
  const pins = [...page.matchAll(/<span class="pin" data-shot="([a-z0-9-]+)" data-pin="(\d+)" style="left: ([\d.]+)%; top: ([\d.]+)%" aria-hidden="true">(\d+)<\/span>/g)];
  assert.equal(pins.length, (page.match(/class="pin"/g) || []).length, 'todo marcador com posição');
  const seen = new Set();
  for (const [, shot, number, left, top, label] of pins) {
    assert.ok(shots.has(shot), shot);
    assert.equal(number, label);
    assert.ok(!seen.has(`${shot}:${number}`), `${shot}:${number} repetido`);
    seen.add(`${shot}:${number}`);
    for (const value of [Number(left), Number(top)]) assert.ok(value >= 0 && value <= 100, `${shot}:${number}`);
  }
  // Toda imagem publicada em public/ajuda/ aparece na página (nada de captura esquecida).
  for (const file of readdirSync(new URL('../public/ajuda/', import.meta.url))) {
    assert.ok(shots.has(file.replace(/\.webp$/, '')), `${file} não é usada na Ajuda`);
  }
  // Em cada passo, um item da legenda para cada marcador da captura.
  for (const step of page.split('<div class="step-text">').slice(1)) {
    const title = /<\/span>([^<]+)<\/h3>/.exec(step)?.[1];
    const legend = (step.match(/<span class="n" aria-hidden="true">/g) || []).length;
    const markers = (step.match(/class="pin"/g) || []).length;
    if (markers) assert.equal(legend, markers, `passo "${title}": ${legend} itens na legenda e ${markers} marcadores`);
  }
  // Balões preenchidos pelo `npm run ajuda:capture`, com dados fictícios e o endereço público.
  const bubbles = [...page.matchAll(/<div class="bubble-text" data-message="([a-z-]+)">([\s\S]*?)<\/div>/g)];
  assert.ok(bubbles.length >= 3);
  for (const [, name, text] of bubbles) {
    assert.ok(text.length > 40, `${name} vazio`);
    assert.doesNotMatch(text, /127\.0\.0\.1|localhost|<script/i, name);
    assert.match(text, /Exemplo/, name);
  }
});

test('the developer signature opens the developer page with LinkedIn, Instagram and e-mail', () => {
  const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  for (const page of ['linktree.html', 'pages/cardapio.html']) {
    assert.match(read(page), /<a href="\/pages\/desenvolvedor" class="dev-signature[^"]*"/, page);
  }
  const developer = read('pages/desenvolvedor.html');
  assert.match(developer, /href="https:\/\/www\.linkedin\.com\/in\/camutze" target="_blank" rel="noopener noreferrer"/);
  assert.match(developer, /href="https:\/\/instagram\.com\/camutze" target="_blank" rel="noopener noreferrer"/);
  assert.match(developer, /href="mailto:camutze@gmail\.com\?subject=/);
  assert.match(developer, /<a href="\/">← Voltar para a La Bolaria<\/a>/);
  // Identidade da loja: logo, Playfair e a paleta da marca; nada do visual escuro antigo.
  assert.match(developer, /<img class="logo" src="\/src\/logo\.webp"/);
  assert.match(developer, /Playfair\+Display/);
  assert.match(developer, /<meta name="theme-color" content="#96B08A" \/>/);
  assert.doesNotMatch(developer, /Orbitron|#0f1712/);
  assert.doesNotMatch(developer, /<(script|link)[^>]+tailwind/i);
});

// ---------- Acompanhamento do pedido: painel (TAREFAS, item 4, fase 2) ----------

function progressContext() {
  const list = { innerHTML: '' };
  const context = loadAdminScripts({
    URLSearchParams,
    URL,
    window: { LABOLARIA_API_URL: 'https://la.bolaria.workers.dev' },
    document: {
      addEventListener() {},
      querySelector: (selector) => (selector === '#orders-list' ? list : null),
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  return { context, list, adminState: vm.runInContext('adminState', context) };
}

test('order steps: labels, remaining buttons and the auto-completion countdown', () => {
  const { context } = progressContext();
  const order = scheduledOrder({ fulfillment: 'delivery', progress: null });
  assert.equal(context.orderProgressLabel(order), 'Aprovado');
  assert.deepEqual([...context.remainingProgressSteps(order)], ['preparing', 'out_for_delivery', 'delivered']);
  assert.deepEqual([...context.remainingProgressSteps({ ...order, progress: 'preparing' })], ['out_for_delivery', 'delivered']);
  assert.deepEqual([...context.remainingProgressSteps({ ...order, progress: 'delivered' })], []);
  assert.deepEqual([...context.remainingProgressSteps({ ...order, fulfillment: 'pickup', progress: 'preparing' })], ['ready_for_pickup', 'delivered']);

  assert.equal(context.orderProgressLabel({ ...order, progress: 'out_for_delivery' }), 'Saiu para entrega');
  assert.equal(context.orderProgressLabel({ ...order, fulfillment: 'pickup', progress: 'ready_for_pickup' }), 'Pronto para retirar');
  assert.equal(context.orderProgressLabel({ ...order, progress: 'delivered' }), 'Entregue');
  assert.equal(context.orderProgressLabel({ ...order, fulfillment: 'pickup', progress: 'delivered', progressAuto: true }), 'Retirado (baixa automática)');
  assert.equal(context.orderProgressLabel({ ...order, status: 'cancelled', progress: 'preparing' }), 'Cancelado');
  assert.equal(context.progressButtonLabel('delivered', 'pickup'), '✅ Retirado');

  const now = Date.UTC(2026, 11, 15, 18);
  const out = { ...order, progress: 'out_for_delivery', progressUpdatedAt: now - 80 * 60 * 1000 };
  assert.equal(context.progressTimerText(out, now), 'Saiu há 1h20 · baixa automática em 2h40');
  assert.equal(context.progressTimerText({ ...out, fulfillment: 'pickup', progress: 'ready_for_pickup', progressUpdatedAt: now - 35 * 60 * 1000 }, now),
    'Pronto há 35 min · baixa automática em 3h25');
  assert.match(context.progressTimerText({ ...out, progressUpdatedAt: now - 5 * 60 * 60 * 1000 }, now), /na próxima atualização/);
  assert.equal(context.progressTimerText({ ...out, progress: 'preparing' }, now), '');

  // Na planilha do caixa, quem saiu ou está pronto fecha como concluído.
  assert.equal(xlsxEngine.closingProgressLabel(out), 'Concluído (saiu para entrega)');
  assert.equal(xlsxEngine.closingProgressLabel({ ...out, fulfillment: 'pickup', progress: 'ready_for_pickup' }), 'Concluído (pronto para retirar)');
  assert.equal(xlsxEngine.closingProgressLabel({ ...out, progress: 'delivered', progressAuto: true }), 'Entregue (baixa automática)');
  assert.equal(xlsxEngine.closingProgressLabel({ ...out, status: 'rejected' }), '');
});

test('the approval and step messages carry the short tracking link', () => {
  const { context } = progressContext();
  const order = scheduledOrder({ publicCode: 'aB3dE5gH9k', scheduledLabel: '', scheduledDate: null, scheduledSlot: null });
  assert.equal(context.orderTrackingUrl(order), 'https://la.bolaria.workers.dev/p/aB3dE5gH9k');
  assert.match(context.buildOrderApprovalMessage(order), /📦 Acompanhe o seu pedido: https:\/\/la\.bolaria\.workers\.dev\/p\/aB3dE5gH9k\n/);
  assert.doesNotMatch(context.buildOrderApprovalMessage({ ...order, publicCode: null }), /Acompanhe/);

  const out = context.buildProgressMessage({ ...order, fulfillment: 'delivery', progress: 'out_for_delivery' });
  assert.match(out, /^Olá, Ana! 🧁\n\n🛵 Seu pedido \*1912090000\* saiu para entrega!/);
  assert.match(out, /📦 Acompanhe aqui: https:\/\/la\.bolaria\.workers\.dev\/p\/aB3dE5gH9k/);
  assert.match(out, /La Bolaria Hauer 💚$/);
  assert.match(context.buildProgressMessage({ ...order, progress: 'ready_for_pickup' }), /está pronto! Pode vir buscar na loja/);
  const done = context.buildProgressMessage({ ...order, progress: 'delivered' });
  assert.match(done, /foi retirado/);
  assert.doesNotMatch(done, /Acompanhe/, 'depois de entregue, não precisa do link');
  assert.equal(context.buildProgressMessage({ ...order, progress: null }), '');
});

test('"Em andamento" shows the step buttons and the countdown; the other lists only show the badge', () => {
  const { context, list, adminState } = progressContext();
  const now = Date.now();
  adminState.orderView = 'active';
  adminState.orders = [
    scheduledOrder({ id: 'o1', fulfillment: 'delivery', deliveryAddress: 'Rua A', progress: null, publicCode: 'aB3dE5gH9k', scheduledDate: null, scheduledSlot: null, scheduledLabel: '' }),
    scheduledOrder({ id: 'o2', progress: 'ready_for_pickup', progressUpdatedAt: now - 60 * 60 * 1000, scheduledDate: null, scheduledSlot: null, scheduledLabel: '' }),
  ];
  context.renderOrders();
  const html = list.innerHTML;
  assert.match(html, /data-order-progress="preparing" data-order-id="o1"[^>]*bg-bolaria-olive[^>]*>👩‍🍳 Iniciar preparo</);
  assert.match(html, /data-order-progress="out_for_delivery" data-order-id="o1"[^>]*>🛵 Saiu para entrega</);
  assert.match(html, /data-order-progress="delivered" data-order-id="o2"[^>]*>✅ Retirado</);
  assert.match(html, /data-progress-timer="o2"[^>]*>Pronto há 1h · baixa automática em 3h</);
  assert.match(html, /bg-bolaria-gold[^"]*"[^>]*>Pronto para retirar</);
  assert.match(html, /📲 Avisar cliente<\/a>/);
  assert.equal((html.match(/📲 Avisar cliente/g) || []).length, 1, 'sem etapa, não há o que avisar');

  adminState.orderView = 'history';
  context.renderOrders();
  assert.doesNotMatch(list.innerHTML, /data-order-progress=/);
  assert.match(list.innerHTML, /Pronto para retirar/);

  adminState.orderView = 'active';
  adminState.orders = [];
  context.renderOrders();
  assert.match(list.innerHTML, /Nenhum pedido em andamento/);
  assert.match(readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8'),
    /data-order-view="pending"[^>]*>Pendentes<\/button>\s*<!--[^>]*-->\s*<button type="button" data-order-view="active"[^>]*>Em andamento</);
});

test('a step button saves the step, and "Entregue" takes the order out of "Em andamento"', async () => {
  const { context, adminState } = progressContext();
  const requests = [];
  const feedback = [];
  context.adminRequest = async (path, options) => {
    requests.push([path, JSON.parse(options.body)]);
    return { ok: true, progress: JSON.parse(options.body).progress, progressUpdatedAt: 1234, progressAuto: false };
  };
  context.showFeedback = (message) => feedback.push(message);
  context.renderOrders = () => {};
  adminState.orderView = 'active';
  adminState.orders = [scheduledOrder({ id: 'o1', fulfillment: 'delivery', progress: null })];

  const button = (progress) => ({ dataset: { orderId: 'o1', orderProgress: progress }, disabled: false });
  await context.performOrderProgress(button('out_for_delivery'));
  assert.deepEqual(requests[0], ['/api/admin/orders/o1/progress', { progress: 'out_for_delivery' }]);
  assert.equal(adminState.orders[0].progress, 'out_for_delivery');
  assert.equal(adminState.orders[0].progressUpdatedAt, 1234);
  assert.match(feedback.at(-1), /saiu para entrega\. Use “Avisar cliente”/);

  await context.performOrderProgress(button('delivered'));
  assert.equal(adminState.orders.length, 0);
  assert.match(feedback.at(-1), /entregue\. Ele continua no Histórico/);

  adminState.orders = [scheduledOrder({ id: 'o1', status: 'cancelled' })];
  await assert.rejects(context.performOrderProgress(button('preparing')), /Atualize a lista/);
  assert.equal(requests.length, 2);
  const main = readFileSync(new URL('../public/script/admin/main.js', import.meta.url), 'utf8');
  assert.match(main, /closest\('\[data-order-progress\]'\)[\s\S]{0,80}performOrderProgress\(progressButton\)/);
});

test('the short PDF link is accepted, even for an order scheduled weeks ahead', async () => {
  const { context, adminState } = progressContext();
  context.renderOrders = () => {};
  context.showFeedback = () => {};
  const order = scheduledOrder({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', publicCode: 'aB3dE5gH9k' });
  adminState.orders = [order];
  const day = 24 * 60 * 60 * 1000;
  const shortUrl = 'https://la.bolaria.workers.dev/r/aB3dE5gH9k.0123456789abcdef';
  context.adminRequest = async () => ({ url: shortUrl, expiresAt: Date.now() + 27 * day });
  const link = await context.requestReceiptLink(order.id);
  assert.equal(link.url, shortUrl);
  for (const bad of [
    { url: 'https://la.bolaria.workers.dev/r/OUTRO12345.0123456789abcdef', expiresAt: Date.now() + day },
    { url: `${shortUrl}?x=1`, expiresAt: Date.now() + day },
    { url: shortUrl, expiresAt: Date.now() + 40 * day },
    { url: 'https://evil.example/r/aB3dE5gH9k.0123456789abcdef', expiresAt: Date.now() + day },
  ]) {
    context.adminRequest = async () => bad;
    await assert.rejects(context.requestReceiptLink(order.id), /link de PDF inválido/, bad.url);
  }
});

// ---------- Acompanhamento do pedido: cliente (página /p/ e cardápio) ----------

test('I23: the tracking page highlights the wait for approval, polls faster and shows the rejection reason', () => {
  const html = readFileSync(new URL('../public/pages/pedido.html', import.meta.url), 'utf8');
  assert.match(html, /<p id="order-waiting" class="waiting" role="status" hidden>\s*<b>⏳ Esperando aprovação da loja<\/b>/);
  const context = loadScript('../public/script/pedido.js', {
    Intl,
    window: { location: { pathname: '/p/aB3dE5gH9k' } },
    document: { readyState: 'loading', addEventListener() {} },
  });
  const page = context.window.LaBolariaPedido;
  assert.equal(page.refreshDelay({ status: 'pending' }), 20000);
  assert.equal(page.refreshDelay({ status: 'approved' }), 60000);
  assert.equal(page.refreshDelay(null), 60000);
  assert.equal(page.finalMessage({ status: 'rejected', rejectionReason: 'Esgotado' }),
    'Motivo: Esgotado. Se quiser, fale com a loja ou faça um novo pedido.');
  assert.match(page.finalMessage({ status: 'rejected', rejectionReason: null }), /entender o motivo/);
  assert.match(page.finalMessage({ status: 'cancelled', rejectionReason: 'x' }), /dúvida/);
  assert.match(page.headline({ status: 'pending' }), /esperar a loja aprovar/);
});

test('the tracking page reads the code from /p/<code> and follows the steps of each kind of order', () => {
  const html = readFileSync(new URL('../public/pages/pedido.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(html, /<script src="\/script\/pedido\.js\?v=\d+"><\/script>/);
  assert.match(html, /<img class="logo" src="\/src\/logo\.webp"/);
  assert.doesNotMatch(html, /<(script|link)[^>]+tailwind/i);
  const script = readFileSync(new URL('../public/script/pedido.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /innerHTML/, 'dados do pedido entram só como texto');

  const context = loadScript('../public/script/pedido.js', {
    Intl,
    window: { location: { pathname: '/p/aB3dE5gH9k' } },
    document: { readyState: 'loading', addEventListener() {} },
  });
  const page = context.window.LaBolariaPedido;
  assert.equal(page.codeFromPath('/p/aB3dE5gH9k'), 'aB3dE5gH9k');
  for (const bad of ['/p/curto', '/p/aB3dE5gH9k/x', '/pages/pedido', '/p/aB3dE5gH9-']) assert.equal(page.codeFromPath(bad), '');

  const order = (fields) => ({ status: 'approved', progress: null, fulfillment: 'delivery', scheduledLabel: '', ...fields });
  assert.deepEqual([...page.timelineSteps(order({})).map((step) => step.label)],
    ['Pedido recebido', 'Aprovado pela loja', 'Em preparo', 'Saiu para entrega', 'Entregue']);
  assert.deepEqual([...page.timelineSteps(order({ fulfillment: 'pickup' })).map((step) => step.label)].slice(3),
    ['Pronto para retirar', 'Retirado']);
  assert.equal(page.currentStepIndex(order({ status: 'pending' })), 0);
  assert.equal(page.currentStepIndex(order({})), 1);
  assert.equal(page.currentStepIndex(order({ progress: 'preparing' })), 2);
  assert.equal(page.currentStepIndex(order({ fulfillment: 'pickup', progress: 'ready_for_pickup' })), 3);
  assert.equal(page.currentStepIndex(order({ progress: 'delivered' })), 4);

  assert.match(page.headline(order({ status: 'pending' })), /Recebemos o seu pedido/);
  assert.match(page.headline(order({ progress: 'out_for_delivery' })), /saiu para entrega/);
  assert.match(page.headline(order({ fulfillment: 'pickup', progress: 'delivered' })), /Pedido retirado/);
  assert.match(page.headline(order({ scheduledLabel: 'sáb 19/12 · 9h–12h' })), /aprovado e está agendado/);
  assert.match(page.headline(order({ status: 'rejected' })), /não pôde aceitar/);
  assert.equal(page.isFinished(order({ progress: 'out_for_delivery' })), false);
  assert.equal(page.isFinished(order({ progress: 'delivered' })), true);
  assert.equal(page.isFinished(order({ status: 'cancelled' })), true);
  // Cartão "Gostou? Deixe sua avaliação": só depois de entregue/retirado e com o link da loja.
  const reviewUnit = { unit: { reviewUrl: 'https://g.page/r/abc/review' } };
  assert.equal(page.reviewUrl(order({ progress: 'delivered', ...reviewUnit })), 'https://g.page/r/abc/review');
  assert.equal(page.reviewUrl(order({ progress: 'out_for_delivery', ...reviewUnit })), '');
  assert.equal(page.reviewUrl(order({ status: 'cancelled', progress: 'delivered', ...reviewUnit })), '');
  assert.equal(page.reviewUrl(order({ progress: 'delivered', unit: { reviewUrl: 'javascript:alert(1)' } })), '', 'só https');
  assert.equal(page.reviewUrl(order({ progress: 'delivered' })), '');
  assert.match(html, /<section id="order-review"[^>]*hidden/);

  assert.match(page.whatsappUrl('5541999990000', '1512143210'), /^https:\/\/api\.whatsapp\.com\/send\?phone=5541999990000&text=.*1512143210/);
  assert.equal(page.whatsappUrl('<script>', '1'), '');
});

test('the device remembers the order for the tracking banner', () => {
  const stored = {};
  const elements = {
    'order-tracking-banner': { classList: fakeClassList() },
    'order-tracking-link': { href: '#' },
    'order-tracking-number': { textContent: '' },
  };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    URL,
    localStorage: {
      getItem: (key) => stored[key] ?? null,
      setItem: (key, value) => { stored[key] = String(value); },
      removeItem: (key) => { delete stored[key]; },
    },
    window: { location: { search: '?unidade=store-1', origin: 'https://la.bolaria.workers.dev' } },
    document: { addEventListener() {}, querySelector: (selector) => elements[selector.slice(1)] ?? null },
  });
  vm.runInContext("unidades = [{ id: 'store-1', nome: 'Hauer', whatsapp: '5541999990000' }]; state.unidadeId = 'store-1';", context);
  const order = {
    id: '12345678-abcd', publicCode: 'aB3dE5gH9k', number: '1512143210', customerName: 'Ana', customerPhone: '41999991234',
    items: [{ quantity: 1, name: 'Bolo', unitPriceCents: 5000 }], fulfillment: 'pickup', subtotalCents: 5000, notes: '',
    createdAt: Date.now(),
  };
  assert.equal(context.orderTrackingUrl(order), 'https://la.bolaria.workers.dev/p/aB3dE5gH9k');
  assert.equal(context.orderTrackingUrl({ ...order, publicCode: undefined }), '');

  // Faixa "Acompanhe seu pedido": o pedido mais recente desta loja, das últimas 12 h.
  context.renderTrackingBanner();
  assert.equal(elements['order-tracking-banner'].classList.contains('hidden'), true);
  context.rememberOrder(order);
  context.renderTrackingBanner();
  assert.equal(elements['order-tracking-banner'].classList.contains('hidden'), false);
  assert.equal(elements['order-tracking-link'].href, '/p/aB3dE5gH9k');
  assert.equal(elements['order-tracking-number'].textContent, ' nº 1512143210');
  const saved = JSON.parse(stored['labolaria-pedidos']);
  assert.deepEqual(Object.keys(saved[0]).sort(), ['code', 'createdAt', 'number', 'unitId', 'unitName', 'unitWhatsapp']);
  assert.equal(JSON.stringify(saved).includes('41999991234'), false, 'o telefone do cliente não vai para a lista');

  context.dismissTrackingBanner();
  assert.equal(elements['order-tracking-banner'].classList.contains('hidden'), true);
  // Pedido antigo (mais de 12 h) ou de outra loja não aparece; a lista guarda só 10.
  stored['labolaria-pedidos'] = JSON.stringify([{ code: 'aB3dE5gH9k', unitId: 'store-1', createdAt: Date.now() - 13 * 60 * 60 * 1000 }]);
  context.renderTrackingBanner();
  assert.equal(elements['order-tracking-banner'].classList.contains('hidden'), true);
  stored['labolaria-pedidos'] = '[]';
  for (let index = 0; index < 12; index += 1) {
    context.rememberOrder({ ...order, publicCode: `aB3dE5gH${String(index).padStart(2, '0')}` });
  }
  assert.equal(JSON.parse(stored['labolaria-pedidos']).length, 10);
  stored['labolaria-pedidos'] = 'não é JSON';
  assert.deepEqual([...context.loadSavedOrders()], []);
});

test('best sellers tab: periods, workbook and reset only after typing ZERAR', async () => {
  const prompts = [];
  let answer = 'zerar';
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', prompt: (text) => { prompts.push(text); return answer; } },
    document: {
      addEventListener() {},
      querySelector: () => null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  // 16/12/2026 12:00 em Brasília.
  const now = Date.parse('2026-12-16T15:00:00Z');
  assert.deepEqual({ ...context.salesPeriod({ mode: 'dia' }, now) }, { from: '2026-12-16', to: '2026-12-16', label: '16/12/2026' });
  assert.deepEqual({ ...context.salesPeriod({ mode: 'mes', month: '2027-02' }, now) }, { from: '2027-02-01', to: '2027-02-28', label: 'fevereiro de 2027' });
  assert.deepEqual({ ...context.salesPeriod({ mode: 'mes' }, now) }, { from: '2026-12-01', to: '2026-12-31', label: 'dezembro de 2026' });
  assert.deepEqual({ ...context.salesPeriod({ mode: 'ano', year: '2027' }, now) }, { from: '2027-01-01', to: '2027-12-31', label: '2027' });
  assert.deepEqual({ ...context.salesPeriod({ mode: 'periodo', from: '2027-01-16', to: '2027-01-31' }, now) },
    { from: '2027-01-16', to: '2027-01-31', label: '16/01/2027 a 31/01/2027' });
  assert.throws(() => context.salesPeriod({ mode: 'periodo', from: '2027-02-01', to: '2027-01-01' }, now), /antes da inicial/);
  assert.throws(() => context.salesPeriod({ mode: 'ano', year: '27' }, now), /quatro dígitos/);

  const report = {
    from: '2027-01-01', to: '2027-01-31', unitId: '', label: 'janeiro de 2027', totalQuantity: 9, totalRevenueCents: 18800,
    ranking: [
      { productId: 'cake', name: 'Bolo de Cenoura', quantity: 6, revenueCents: 15200, sizes: [{ size: 'Médio', quantity: 4, revenueCents: 8000 }, { size: 'Grande', quantity: 2, revenueCents: 7200 }] },
      { productId: 'broa', name: 'Broa', quantity: 3, revenueCents: 3600, sizes: [] },
    ],
    idle: [{ productId: 'pamonha', name: 'Bolo de Pamonha', category: 'Bolos', priceCents: 3500 }],
    timeline: { unit: 'day', rows: [{ key: '2027-01-04', quantity: 5, revenueCents: 9000 }, { key: '2027-01-05', quantity: 4, revenueCents: 9800 }] },
    byCategory: [{ name: 'Bolos', quantity: 6, revenueCents: 15200 }, { name: 'Broas', quantity: 3, revenueCents: 3600 }],
    byUnit: [{ name: 'Hauer', quantity: 9, revenueCents: 18800 }],
    byWeekday: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, quantity: { 1: 5, 2: 4 }[weekday] || 0, revenueCents: { 1: 9000, 2: 9800 }[weekday] || 0, days: weekday === 1 || weekday === 2 ? 1 : 0 })),
  };
  const sheets = context.salesWorkbookSheets(report);
  const rows = (name) => readXlsx(context.buildXlsx(sheets)).find((sheet) => sheet.name === name).rows.map((row) => [...row]);
  assert.deepEqual([...sheets.map((sheet) => sheet.name)],
    ['Resumo', 'Mais vendidos', 'Por dia', 'Por categoria', 'Por loja', 'Por tamanho', 'Por dia da semana', 'Parados']);
  const cover = rows('Resumo');
  const coverValue = (label) => cover.find((row) => row[0] === label)?.[1];
  assert.equal(coverValue('Período'), 'janeiro de 2027');
  assert.equal(coverValue('Loja'), 'Todas as lojas');
  assert.equal(coverValue('Receita em produtos (sem frete e sem cupons)'), 188);
  assert.equal(coverValue('Unidades vendidas'), 9);
  assert.equal(coverValue('Produto campeão'), 'Bolo de Cenoura');
  assert.equal(coverValue('Melhor dia da semana (receita)'), 'Terça');
  assert.equal(coverValue('Produtos parados (sem venda)'), 1);
  // Produto em destaque com os tamanhos embaixo; TOTAL com valores fixos (sem contar duas vezes).
  assert.deepEqual(rows('Mais vendidos'), [
    ['Posição', 'Produto', 'Categoria', 'Tamanho', 'Unidades', '% unid.', 'Receita', '% receita', 'Preço médio'],
    [1, 'Bolo de Cenoura', 'Sem categoria', 'Todos', 6, 6 / 9, 152, 15200 / 18800, 25.33],
    [1, 'Bolo de Cenoura', 'Sem categoria', 'Médio', 4, 4 / 9, 80, 8000 / 18800, 20],
    [1, 'Bolo de Cenoura', 'Sem categoria', 'Grande', 2, 2 / 9, 72, 7200 / 18800, 36],
    [2, 'Broa', 'Sem categoria', '', 3, 3 / 9, 36, 3600 / 18800, 12],
    ['TOTAL', '', '', '', 9, 1, 188, 1, 20.89],
  ]);
  const rankingXml = new TextDecoder().decode(unzipSync(context.buildXlsx(sheets))['xl/worksheets/sheet2.xml']);
  assert.match(rankingXml, /<autoFilter ref="A1:I5"\/>/, 'a linha TOTAL fica fora do filtro');
  assert.match(rankingXml, /<tabColor rgb="FF688048"\/>/);
  assert.doesNotMatch(rankingXml, /<f>/, 'TOTAL fixo, sem fórmula');
  assert.deepEqual(rows('Por dia').slice(1), [[46391, 5, 5 / 9, 90, 9000 / 18800], [46392, 4, 4 / 9, 98, 9800 / 18800], ['TOTAL', 9, '', 188, '']]);
  assert.deepEqual(rows('Por tamanho').slice(1).map((row) => [row[0], row[1], row[5]]), [['Médio', 4, 1], ['Sem tamanho', 3, 1], ['Grande', 2, 1], ['TOTAL', 9, '']]);
  assert.deepEqual(rows('Por dia da semana').slice(1, 3).map((row) => [row[0], row[1], row[5]]), [['Segunda', 5, 1], ['Terça', 4, 1]]);
  assert.equal(rows('Por dia da semana')[7][0], 'Domingo');
  assert.deepEqual(rows('Parados'), [['Produto disponível sem venda no período', 'Categoria', 'Preço (a partir de)'], ['Bolo de Pamonha', 'Bolos', 35]]);
  // Uma loja: sem a aba "Por loja".
  assert.equal(context.salesWorkbookSheets({ ...report, unitId: 'store-1' }).some((sheet) => sheet.name === 'Por loja'), false);
  const html = context.salesRankingHtml(report);
  assert.match(html, /1º[\s\S]*Bolo de Cenoura[\s\S]*6 un\.[\s\S]*Médio[\s\S]*2º[\s\S]*Broa/);

  const requests = [];
  context.adminRequest = async (...args) => { requests.push(args); return {}; };
  context.loadSalesReport = async () => {};
  context.showFeedback = () => {};
  context.salesFilterValues = () => ({ unit: '' });
  answer = 'apagar';
  await context.resetSalesCount();
  assert.equal(requests.length, 0);
  answer = ' zerar ';
  await context.resetSalesCount();
  assert.match(prompts.at(-1), /TODAS as lojas[\s\S]*backup[\s\S]*ZERAR/);
  assert.deepEqual([requests[0][0], JSON.parse(requests[0][1].body)], ['/api/admin/reports/sales/reset', { unit: null }]);
});

test('notice bar: the panel text, the free shipping first once per visit with a countdown, and the close button', () => {
  const source = readFileSync(new URL('../public/script/aviso.js', import.meta.url), 'utf8');
  const element = () => ({
    id: '', children: [], attributes: {}, listeners: {}, dataset: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, listener) { this.listeners[name] = listener; },
    append(...nodes) { this.children.push(...nodes); },
    remove() { this.removed = true; this.current = false; },
    set innerHTML(_value) { throw new Error('innerHTML não deve ser usado'); },
  });
  let prepended = [];
  const storage = {};
  const timers = [];
  const window = { sessionStorage: { getItem: (key) => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; } } };
  const document = {
    createElement: element,
    getElementById: (id) => (id === 'labolaria-aviso' ? prepended.find((node) => !node.removed) || null : null),
    head: { append() {} },
    body: { prepend: (node) => prepended.push(node) },
  };
  vm.runInNewContext(source, {
    window, document, Intl, Date, Array, String, Boolean,
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  });
  const aviso = window.labolariaAviso;
  const now = Date.parse('2026-12-16T12:00:00-03:00');
  const notice = { text: '🎉 Inauguração da Hauer!', until: '2027-01-16', unitId: 'hauer-id' };

  assert.equal(aviso.noticeFor(notice, { pagina: 'cardapio', unitId: 'hauer-id', now }), notice.text);
  assert.equal(aviso.noticeFor(notice, { pagina: 'cardapio', unitId: 'centro-id', now }), null);
  assert.equal(aviso.noticeFor(notice, { pagina: 'inicio', now }), notice.text, 'a página inicial lista as lojas');
  assert.equal(aviso.noticeFor(notice, { pagina: 'linktree', unitId: 'hauer-id', now: Date.parse('2027-01-17T00:30:00-03:00') }), null, 'vence no dia de Brasília');
  assert.equal(aviso.noticeFor(null, { pagina: 'inicio', now }), null);

  const frete = { id: 'f1', name: 'Frete grátis em tudo', discountType: 'free_shipping', unitId: null, startsAt: null, endsAt: now + 2 * 3600000 + 5000, weekdays: [], minSubtotalCents: 0 };
  const promos = [frete, { id: 'p1', name: 'Dez', discountType: 'percent', unitId: null, weekdays: [] }];
  assert.equal(aviso.freeShippingFor(promos, { pagina: 'cardapio', unitId: 'x', now }).id, 'f1');
  assert.equal(aviso.freeShippingFor([{ ...frete, unitId: 'outra' }], { pagina: 'cardapio', unitId: 'x', now }), null);
  assert.equal(aviso.freeShippingFor([{ ...frete, unitId: 'x' }], { pagina: 'inicio', now }), null, 'na página inicial, só a de todas as lojas');
  assert.equal(aviso.freeShippingFor([{ ...frete, endsAt: now - 1 }], { pagina: 'cardapio', now }), null);
  assert.equal(aviso.countdownText(now + 2 * 3600000 + 5000, now), 'termina em 02:00:05');
  assert.equal(aviso.countdownText(now + 3 * 86400000, now), 'até 19/12');
  assert.equal(aviso.countdownText(null, now), '');

  // Com o frete grátis: primeiro ele (com o cronômetro), depois de SHIPPING_MS o texto do painel.
  const bar = aviso.mostrar({ pagina: 'cardapio', unitId: 'hauer-id', notice, promotions: promos, now });
  assert.equal(bar.dataset.kind, 'frete');
  assert.equal(bar.children[0].textContent, '🚚 Frete grátis em tudo · termina em 02:00:05');
  assert.equal(timers[0].ms, aviso.SHIPPING_MS);
  timers.shift().fn();
  timers.shift().fn();
  assert.equal(bar.dataset.kind, 'aviso');
  assert.equal(bar.children[0].textContent, notice.text);
  // Numa nova página da mesma visita, o frete grátis não aparece de novo.
  bar.removed = true;
  const again = aviso.mostrar({ pagina: 'linktree', unitId: 'hauer-id', notice, promotions: promos, now });
  assert.equal(again.children[0].textContent, notice.text);
  // ✕ fecha na visita; um texto novo aparece de novo.
  again.children[1].listeners.click();
  assert.equal(aviso.mostrar({ pagina: 'cardapio', unitId: 'hauer-id', notice, promotions: promos, now }), null);
  const changed = aviso.mostrar({ pagina: 'cardapio', unitId: 'hauer-id', notice: { ...notice, text: 'Novo aviso' }, promotions: [], now });
  assert.equal(changed.children[0].textContent, 'Novo aviso');
  changed.removed = true;
  // Sem texto no painel, o frete grátis fica sozinho (sem troca).
  timers.length = 0;
  const alone = aviso.mostrar({ pagina: 'cardapio', unitId: 'centro-id', notice, promotions: [{ ...frete, id: 'f2', endsAt: null }], now });
  assert.equal(alone.children[0].textContent, '🚚 Frete grátis em tudo');
  assert.equal(timers.length, 0);
  alone.removed = true;
  assert.equal(aviso.mostrar({ pagina: 'cardapio', unitId: 'centro-id', notice, promotions: [], now }), null, 'nada para mostrar');

  // As páginas chamam a faixa com o que veio do /api/menu; nada fica escrito no aviso.js.
  assert.doesNotMatch(source, /Inauguração/);
  const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(file('../public/script/stores.js'), /labolariaAviso\?\.mostrar\(\{ pagina: 'inicio', notice: menu\.notice, promotions: menu\.promotions \}\)/);
  assert.match(file('../public/script/links.js'), /labolariaAviso\?\.mostrar\(\{ pagina: 'linktree', unitId: remoteUnit\.id, notice: menu\.notice/);
  assert.match(file('../public/script/cardapio.js'), /labolariaAviso\?\.mostrar\(\{ pagina: 'cardapio', unitId: state\.unidadeId, notice: menu\.notice/);
  for (const page of ['../public/pages/stores.html', '../public/linktree.html', '../public/pages/cardapio.html']) {
    assert.match(file(page), /script\/aviso\.js\?v=\d+"><\/script>/);
  }
});

/* ---------- Frete grátis no cardápio e lançar pedido pelo cardápio ---------- */
function fakeElement(fields = {}) {
  return {
    value: '', hidden: false, disabled: false, textContent: '', innerHTML: '', placeholder: '', href: '',
    focus() {}, reportValidity() {}, scrollIntoView() {},
    classList: { hidden: false, toggle(_name, force) { this.hidden = force === undefined ? !this.hidden : Boolean(force); }, add() { this.hidden = true; }, remove() { this.hidden = false; } },
    querySelector: () => null,
    ...fields,
  };
}

function loadMenuForCheckout({ storage = {}, fetch, fulfillment = 'delivery' } = {}) {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, fakeElement());
    return elements.get(selector);
  };
  element('#bag-fulfillment').querySelector = () => ({ value: fulfillment });
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    URL,
    Intl,
    fetch,
    setTimeout: () => 0,
    clearTimeout() {},
    console: { error() {} },
    window: { location: { search: '?unidade=store-1', origin: 'https://cleia.example', href: 'https://cleia.example/pages/cardapio?unidade=store-1' }, LABOLARIA_API_URL: 'https://cleia.example', confirm: () => true },
    document: {
      addEventListener() {},
      querySelector: element,
      querySelectorAll: () => [],
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } }),
    },
    localStorage: {
      getItem: (key) => storage[key] ?? null,
      setItem: (key, value) => { storage[key] = value; },
      removeItem: (key) => { delete storage[key]; },
    },
  });
  vm.runInContext(`
    unidades = [{ id: 'store-1', nome: 'Hauer', whatsapp: '5541999991234', deliveryFeeCents: 800 }];
    state.unidadeId = 'store-1';
    bolos = [{ id: 'cake-1', nome: 'Cenoura', categoria: 'bolos', preco: 30, disponivel: true, tamanhos: [] }];
    menuCategorias = [{ id: 'bolos', nome: 'Bolos', icone: 'cake', cor: '#688048' }];
    renderBag = () => {}; renderGrid = () => {}; updateWhenOptions = () => {};
  `, context);
  return { context, element, storage };
}

test('free shipping promotion in the menu: free fee from the minimum, the missing amount and the strip', () => {
  const { context, element } = loadMenuForCheckout();
  vm.runInContext(`promocoes = [
    { id: 'frete', name: 'Entrega grátis', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 5000, productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [] },
    { id: 'outra', name: 'Outra loja', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 0, productIds: [], unitId: 'store-2', startsAt: null, endsAt: null, weekdays: [] },
  ]`, context);
  assert.equal(context.isValidPromotion(vm.runInContext('promocoes[0]', context)), true);
  assert.deepEqual([...context.livePromotions()].map((promo) => promo.id), [], 'não muda preço de produto');
  assert.deepEqual([...context.liveAllPromotions()].map((promo) => promo.id), ['frete']);

  element('#delivery-address').value = 'Rua das Flores, 10';
  vm.runInContext("state.sacola = { 'cake-1': 1 }", context);
  assert.equal(context.freeShippingFor(3000), null);
  assert.equal(context.freeShippingMissingCents(3000), 2000);
  assert.equal(context.bagDeliveryFeeCents(), 800, 'abaixo do mínimo: o frete fixo');
  context.renderCoupon();
  assert.match(element('#delivery-fee-note').textContent, /Faltam R\$\s*20,00 em produtos para o frete grátis/);

  vm.runInContext("state.sacola = { 'cake-1': 2 }", context);
  assert.equal(context.bagDeliveryFeeCents(), 0);
  context.renderCoupon();
  assert.equal(element('#bag-fee').textContent, 'Frete grátis');
  assert.match(element('#delivery-fee-note').textContent, /Frete grátis neste pedido \(Entrega grátis\)/);
  // Loja com frete a combinar também mostra o frete grátis.
  vm.runInContext('unidades[0].deliveryFeeCents = null', context);
  assert.equal(context.bagDeliveryFeeCents(), 0);
  element('#delivery-address').value = 'Rua';
  assert.equal(context.bagDeliveryFeeCents(), null, 'sem endereço completo, ainda não');

  context.renderPromoStrip();
  assert.match(element('#promo-strip-list').innerHTML, /promo-card--shipping[\s\S]*Frete grátis na entrega, em pedidos a partir de R\$\s*50/);
});

test('I8: free shipping by product in the menu — one of the products in the bag is enough, the minimum counts the whole order', () => {
  const { context, element } = loadMenuForCheckout();
  vm.runInContext(`
    bolos.push({ id: 'cake-2', nome: 'Fubá', categoria: 'bolos', preco: 20, disponivel: true, tamanhos: [] });
    promocoes = [{ id: 'fubá', name: 'Frete grátis no fubá', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 0, productIds: ['cake-2'], unitId: null, startsAt: null, endsAt: null, weekdays: [] }];
  `, context);
  element('#delivery-address').value = 'Rua das Flores, 10';
  vm.runInContext("state.sacola = { 'cake-1': 3 }", context);
  assert.equal(context.freeShippingFor(9000), null, 'sem o fubá na sacola, não vale');
  assert.equal(context.bagDeliveryFeeCents(), 800);
  assert.equal(context.freeShippingProductHint().id, 'fubá');
  context.renderCoupon();
  assert.match(element('#delivery-fee-note').textContent, /Leve Fubá e ganhe frete grátis/);

  vm.runInContext("state.sacola = { 'cake-1': 1, 'cake-2': 1 }", context);
  assert.deepEqual([...context.bagProductIds()], ['cake-1', 'cake-2']);
  assert.equal(context.freeShippingFor(5000).id, 'fubá', 'basta um');
  assert.equal(context.bagDeliveryFeeCents(), 0);
  context.renderCoupon();
  assert.match(element('#delivery-fee-note').textContent, /Frete grátis neste pedido \(Frete grátis no fubá\)/);
  // A chave com tamanho (produto|tamanho) também conta.
  assert.equal(context.freeShippingFor(5000, ['cake-2']).id, 'fubá');

  // Com mínimo: conta o pedido inteiro, e a sacola diz quanto falta.
  vm.runInContext('promocoes[0].minSubtotalCents = 6000', context);
  assert.equal(context.freeShippingFor(5000), null);
  assert.equal(context.freeShippingMissingCents(5000), 1000);
  assert.equal(context.freeShippingMissingCents(5000, ['cake-1']), 0, 'sem o produto, não há "faltam"');
  assert.equal(context.freeShippingFor(6000).id, 'fubá');

  // Selo no card, texto da faixa e o mesmo cálculo do Worker.
  assert.equal(context.freeShippingBadge({ id: 'cake-2' }), '🚚 Frete grátis');
  assert.equal(context.freeShippingBadge({ id: 'cake-1' }), '');
  assert.match(context.cardHtml(vm.runInContext('bolos[1]', context), 0), /shipping-badge[^>]*>🚚 Frete grátis</);
  context.renderPromoStrip();
  assert.match(element('#promo-strip-list').innerHTML, /Frete grátis na entrega, levando Fubá, em pedidos a partir de R\$\s*60/);
  vm.runInContext("bolos.push({ id: 'cake-3', nome: 'Milho', categoria: 'bolos', preco: 20, disponivel: true, tamanhos: [] }); promocoes[0].productIds = ['cake-2', 'cake-3']", context);
  assert.equal(context.freeShippingProductNames(vm.runInContext('promocoes[0]', context)), 'Fubá ou Milho');
});

test('I8: free shipping by product gives the same answer in the menu and in the Worker', async () => {
  const { freeShippingPromotion, promotionFromRow } = await import('../cloudflare/promotions.mjs');
  const { context } = loadMenuForCheckout();
  const base = { name: 'Frete', discount_type: 'free_shipping', discount_value: 0, unit_id: null, starts_at: null, ends_at: null, weekdays: '[]', active: 1 };
  const rows = [
    { ...base, id: 'a', product_ids: '["cake-2"]', min_subtotal_cents: 0 },
    { ...base, id: 'b', product_ids: '[]', min_subtotal_cents: 8000 },
    { ...base, id: 'c', product_ids: '["cake-1","cake-3"]', min_subtotal_cents: 3000 },
  ];
  const promotions = rows.map(promotionFromRow);
  vm.runInContext(`promocoes = ${JSON.stringify(promotions.map(({ active, ...rest }) => rest))}`, context);
  for (const subtotal of [0, 2999, 3000, 7999, 8000, 12000]) {
    for (const ids of [[], ['cake-1'], ['cake-2'], ['cake-3'], ['cake-1', 'cake-2'], ['outro']]) {
      const worker = freeShippingPromotion(promotions, { unitId: 'store-1', subtotalCents: subtotal, productIds: ids })?.id ?? null;
      const menu = context.freeShippingFor(subtotal, ids)?.id ?? null;
      assert.equal(menu, worker, `subtotal ${subtotal}, produtos ${ids.join(',')}`);
    }
  }
});

test('o caixa só vê Lançar pedido no cardápio da própria loja', async () => {
  const session = { role: 'cashier', unitId: 'outra-loja' };
  const { context } = loadMenuForCheckout({
    storage: { 'labolaria-admin-token': 'tok' },
    fetch: async () => ({ ok: true, json: async () => session }),
  });
  assert.equal(await context.checkAdminSession(), false);
  session.unitId = 'store-1';
  assert.equal(await context.checkAdminSession(), true);
});

test('launch order from the menu: only with a valid panel session, approved through the admin route, nothing saved', async () => {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/api/admin/session')) return { ok: options.headers?.Authorization === 'Bearer tok', json: async () => ({ role: 'admin' }) };
    return {
      ok: true,
      status: 201,
      json: async () => ({
        id: 'o-1', number: '1612153012', status: 'approved', customerName: 'Bia', customerPhone: '5541988887777',
        unitName: 'Hauer', fulfillment: 'delivery', items: [{ quantity: 2, name: 'Cenoura' }], subtotalCents: 6000,
        discountCents: 0, deliveryFeeCents: 800, publicCode: 'AbCdE12345', scheduledLabel: '',
      }),
    };
  };
  // Sem a sessão do painel neste aparelho: nenhuma consulta, nenhum botão.
  const anonymous = loadMenuForCheckout({ fetch });
  assert.equal(await anonymous.context.checkAdminSession(), false);
  assert.equal(calls.length, 0);

  const storage = {
    'labolaria-admin-token': 'tok',
    'labolaria-cliente': JSON.stringify({ name: 'Cléia', phone: '41999990000', address: 'Rua da loja, 1' }),
  };
  const { context, element } = loadMenuForCheckout({ fetch, storage });
  assert.equal(await context.checkAdminSession(), true);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer tok');
  vm.runInContext('adminLaunch.active = true', context);
  context.renderAdminLaunch();
  assert.equal(element('#bag-launch').hidden, false);
  assert.equal(context.loadSavedCustomer(), null, 'os campos são de cada cliente: nada vem preenchido');

  assert.equal(context.parseAdminFee(''), undefined);
  assert.equal(context.parseAdminFee('7,50'), 750);
  assert.equal(context.parseAdminFee('R$ 0'), 0);
  assert.equal(context.parseAdminFee('abc'), null);

  vm.runInContext("state.sacola = { 'cake-1': 2 }", context);
  element('#customer-name').value = 'Bia';
  element('#customer-phone').value = '(41) 98888-7777';
  element('#delivery-address').value = 'Rua B, 20';
  await context.launchOrder();
  const post = calls.at(-1);
  assert.equal(post.url, 'https://cleia.example/api/admin/orders');
  assert.equal(post.options.headers.Authorization, 'Bearer tok');
  const body = JSON.parse(post.options.body);
  assert.equal(body.deliveryFeeCents, 800, 'vazio = o frete fixo da loja');
  assert.equal(body.customerName, 'Bia');
  assert.deepEqual(body.items, [{ productId: 'cake-1', quantity: 2 }]);
  // Nada do cliente fica no aparelho da loja, e os campos limpam para o próximo.
  assert.equal(JSON.parse(storage['labolaria-cliente']).name, 'Cléia');
  assert.equal(storage['labolaria-pedidos'], undefined);
  assert.equal(element('#customer-name').value, '');
  assert.equal(vm.runInContext('Object.keys(state.sacola).length', context), 0);
  assert.equal(element('#launch-result').classList.hidden, false);
  assert.match(element('#launch-result-text').textContent, /1612153012 de Bia lançado e aprovado/);
  const notice = new URL(element('#launch-result-whatsapp').href);
  assert.equal(notice.searchParams.get('phone'), '5541988887777');
  assert.match(notice.searchParams.get('text'), /registrado e aprovado[\s\S]*Total:\* R\$\s*68,00[\s\S]*\/p\/AbCdE12345/);

  // Loja sem frete fixo: o lançamento pede o frete.
  vm.runInContext("unidades[0].deliveryFeeCents = null; state.sacola = { 'cake-1': 1 }", context);
  element('#customer-name').value = 'Bia';
  element('#customer-phone').value = '(41) 98888-7777';
  element('#delivery-address').value = 'Rua B, 20';
  await assert.rejects(context.launchOrder(), /não tem frete fixo/);
  element('#admin-delivery-fee').value = '12';
  await context.launchOrder();
  assert.equal(JSON.parse(calls.at(-1).options.body).deliveryFeeCents, 1200);

  // Frete grátis no ar: o campo do frete some e o lançamento manda 0, mesmo com um valor digitado.
  context.renderAdminLaunch();
  assert.equal(element('#admin-fee-field').classList.hidden, false);
  vm.runInContext(`promocoes = [{ id: 'fg', name: 'Frete grátis', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 0,
    productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [] }]; state.sacola = { 'cake-1': 1 }`, context);
  context.renderAdminLaunch();
  assert.equal(element('#admin-fee-field').classList.hidden, true, 'com frete grátis não há frete para digitar');
  element('#customer-name').value = 'Bia';
  element('#customer-phone').value = '(41) 98888-7777';
  element('#delivery-address').value = 'Rua B, 20';
  element('#admin-delivery-fee').value = '12';
  await context.launchOrder();
  assert.equal(JSON.parse(calls.at(-1).options.body).deliveryFeeCents, 0);
});

test('panel: free shipping in the promotion form, and "Lançar pedido" opens the store menu', () => {
  const escapingDocument = {
    addEventListener() {},
    createElement: () => ({
      set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    }),
    querySelectorAll: () => [],
  };
  const context = loadAdminScripts({ document: escapingDocument, URL });
  const values = {
    name: 'Frete grátis', discountType: 'free_shipping', discountValue: '', minSubtotal: '0', scope: 'all', unitId: '',
    startsAt: '', endsByDate: false, endsAt: '',
  };
  const days = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ value: String(day), checked: true }));
  const form = {
    elements: { namedItem: (name) => (typeof values[name] === 'boolean' ? { checked: values[name] } : { value: values[name], placeholder: '' }) },
    querySelectorAll: () => days,
  };
  assert.deepEqual(JSON.parse(JSON.stringify(context.readPromotionForm(form))), {
    name: 'Frete grátis', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 0, productIds: [], unitId: null,
    startsAt: null, endsAt: null, weekdays: [], active: true,
  });
  values.minSubtotal = '79,90';
  assert.equal(context.readPromotionForm(form).minSubtotalCents, 7990);
  values.minSubtotal = 'abc';
  assert.throws(() => context.readPromotionForm(form), /pedido mínimo/);
  values.minSubtotal = '0';

  // I8: frete grátis com produtos escolhidos (basta um deles na sacola).
  values.scope = 'products';
  assert.throws(() => context.readPromotionForm(form), /pelo menos um produto/);
  vm.runInContext(`adminState.promotionProductIds = new Set(['cake-1', 'cake-2']);
    adminState.products = [{ id: 'cake-1', nome: 'Cenoura', preco: 30 }, { id: 'cake-2', nome: 'Fubá', preco: 25 }]`, context);
  assert.deepEqual([...context.readPromotionForm(form).productIds], ['cake-1', 'cake-2']);
  const byProduct = { id: 'p', name: 'Frete no bolo', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 0, productIds: ['cake-1', 'cake-2'], unitId: null, startsAt: null, endsAt: null, weekdays: [], active: true, status: 'live' };
  const byProductCard = context.promotionCardHtml(byProduct);
  assert.match(byProductCard, /entregas levando um destes 2 produtos/);
  assert.match(byProductCard, /promotion-product-chip">Cenoura<[\s\S]*promotion-product-chip">Fubá</);
  assert.match(context.promotionCardHtml({ ...byProduct, productIds: ['cake-1'], minSubtotalCents: 5000 }), /entregas levando o produto escolhido a partir de R\$\s*50/);
  const byProductPreview = context.promotionPreviewHtml(byProduct);
  assert.match(byProductPreview, /shipping-badge[^>]*>🚚 Frete grátis[\s\S]*Cenoura, Fubá/);
  assert.match(byProductPreview, /Basta um deles no pedido/);
  values.scope = 'all';

  const promotion = { id: 'f', name: 'Frete grátis', discountType: 'free_shipping', discountValue: 0, minSubtotalCents: 8000, productIds: [], unitId: null, startsAt: null, endsAt: null, weekdays: [], active: true, status: 'live' };
  const card = context.promotionCardHtml(promotion);
  assert.match(card, /🚚<\/span><small>GRÁTIS/);
  assert.match(card, /entregas a partir de R\$\s*80/);
  assert.match(context.promotionPreviewHtml({ ...promotion, minSubtotalCents: 0 }), /qualquer pedido de entrega[\s\S]*Frete grátis/);

  assert.equal(context.manualOrderMenuUrl('store-1', 'https://cleia.example'), 'https://cleia.example/pages/cardapio?unidade=store-1');
});

test('the menu page has the launch button beside "Enviar" and the round cart inside "Expandir"; the panel form is gone', () => {
  const menu = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(menu, /id="bag-send"[\s\S]*?<\/button>\s*<button id="bag-launch" type="button" hidden/);
  // A classe "flex" do botão venceria o atributo hidden: sem esta regra, o cliente via "Lançar pedido".
  assert.match(readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8'), /^\[hidden\] \{ display: none !important; \}/m);
  assert.match(menu, /<div id="product-detail-bag" class="product-detail__bag" hidden>\s*<button type="button" data-open-bag class="product-detail__bag-button"[\s\S]*?data-bag-count/);
  // I9: "Ver mais delícias" à direita, carrinho à esquerda.
  assert.match(menu, /<button type="button" id="product-detail-back" class="product-detail__back"[^>]*>\s*<span>Ver mais delícias<\/span>\s*<i data-lucide="arrow-right"/);
  const styles = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(styles, /\.product-detail__back \{[^}]*right: max\(1rem/);
  assert.match(styles, /\.product-detail__bag \{[^}]*left: max\(1rem/);
  assert.match(styles, /\.product-detail__back\[data-pulse="true"\] \{ animation: none; \}/);
  const admin = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.doesNotMatch(admin, /id="manual-order"/);
  assert.match(admin, /id="new-manual-order"[\s\S]*?id="manual-order-units"/);
  assert.match(admin, /name="discountType" value="free_shipping"/);
});

test('panel notice box: counter and preview, the switch saves at once and turns back on error', async () => {
  const fields = { text: { value: '' }, until: { value: '' }, unitId: { value: '', innerHTML: '' } };
  const nodes = {
    '#notice-form': { elements: { namedItem: (name) => fields[name] } },
    '#notice-enabled': { checked: false },
    '#notice-count': { textContent: '' },
    '#notice-preview': { textContent: '' },
    '#notice-enabled-label': { textContent: '' },
  };
  const requests = [];
  const feedback = [];
  const context = loadAdminScripts({ document: {
    addEventListener() {},
    querySelector: (selector) => nodes[selector] || null,
    querySelectorAll: () => [],
    createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } }),
  } });
  context.showFeedback = (message, error) => feedback.push({ message, error: Boolean(error) });
  context.adminRequest = async (path, options = {}) => {
    requests.push({ path, body: options.body && JSON.parse(options.body) });
    const body = JSON.parse(options.body);
    if (body.text === 'falha') throw new Error('Servidor fora do ar.');
    return { notice: body };
  };
  vm.runInContext("adminState.units = [{ id: 'store-1', nome: 'Hauer' }]", context);

  fields.text.value = '🎉 Inauguração  da Hauer';
  context.updateNoticeForm();
  assert.equal(nodes['#notice-count'].textContent, '24 / 120');
  assert.equal(nodes['#notice-preview'].textContent, '🎉 Inauguração  da Hauer');

  // Ligar sem texto não chama o servidor e o botão volta.
  fields.text.value = '';
  nodes['#notice-enabled'].checked = true;
  await assert.rejects(context.saveNotice({ fromSwitch: true }), /Escreva o aviso/);
  assert.equal(nodes['#notice-enabled'].checked, false);
  assert.equal(requests.length, 0);

  fields.text.value = '🎉 Inauguração  da Hauer';
  fields.unitId.value = 'store-1';
  nodes['#notice-enabled'].checked = true;
  await context.saveNotice({ fromSwitch: true });
  assert.deepEqual(requests[0], { path: '/api/admin/notice', body: { text: '🎉 Inauguração da Hauer', enabled: true, until: null, unitId: 'store-1' } });
  assert.match(feedback.at(-1).message, /Faixa ligada/);
  assert.equal(nodes['#notice-enabled-label'].textContent, 'Ligada');

  // Desligar com o servidor fora do ar: o botão volta para ligado.
  fields.text.value = 'falha';
  nodes['#notice-enabled'].checked = false;
  await assert.rejects(context.saveNotice({ fromSwitch: true }), /fora do ar/);
  assert.equal(nodes['#notice-enabled'].checked, true);

  // I16: desligada, os campos ficam fechados; ligada, abertos.
  assert.equal(nodes['#notice-form'].hidden, false, 'voltou para ligada: campos abertos');
  nodes['#notice-enabled'].checked = false;
  context.updateNoticeForm();
  assert.equal(nodes['#notice-form'].hidden, true);

  // O botão deslizante: ligar sem texto só abre os campos e pede o texto; desligar o que não foi salvo só fecha.
  const handlers = {};
  nodes['#notice-form'].addEventListener = (type, fn) => { handlers[`form:${type}`] = fn; };
  nodes['#notice-enabled'].addEventListener = (type, fn) => { handlers[`switch:${type}`] = fn; };
  fields.text.focus = () => { fields.text.focused = true; };
  context.setupNoticeForm();
  vm.runInContext('adminState.notice = { text: "", enabled: false }', context);
  fields.text.value = '';
  const count = requests.length;
  nodes['#notice-enabled'].checked = true;
  handlers['switch:change']({ currentTarget: nodes['#notice-enabled'] });
  assert.equal(nodes['#notice-form'].hidden, false);
  assert.equal(fields.text.focused, true);
  assert.match(feedback.at(-1).message, /Escreva o aviso e clique em Salvar/);
  assert.equal(nodes['#notice-enabled'].checked, true, 'fica ligado, esperando o Salvar');
  nodes['#notice-enabled'].checked = false;
  handlers['switch:change']({ currentTarget: nodes['#notice-enabled'] });
  assert.equal(nodes['#notice-form'].hidden, true);
  assert.equal(requests.length, count, 'nada foi enviado');

  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /id="notice-enabled" type="checkbox" role="switch"/);
  assert.match(html, /<textarea name="text" maxlength="120"/);
});

test('S1: public escapeHtml also escapes quotes, so a product name cannot break out of an attribute', () => {
  // Como o navegador: textContent → innerHTML escapa & < >, mas não as aspas.
  const browserLikeElement = () => ({
    set textContent(value) {
      this.innerHTML = String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    },
  });
  const document = { addEventListener() {}, createElement: browserLikeElement, querySelector: () => null };
  const evil = 'Bolo "Especial" x\' onerror="alert(1)';
  for (const file of ['../public/script/cardapio.js', '../public/script/links.js']) {
    const context = loadScript(file, { document, URLSearchParams, URL, window: { location: { search: '' } } });
    assert.equal(context.escapeHtml('a"b\'c<d>&'), 'a&quot;b&#39;c&lt;d&gt;&amp;', file);
  }
  const context = loadScript('../public/script/cardapio.js', { document, URLSearchParams, window: { location: { search: '' } } });
  const card = context.cardHtml({ id: 'b1', nome: evil, categoria: 'x', preco: 10, imagem: '/media/a.webp' }, 0);
  assert.doesNotMatch(card, /" onerror="/, 'o nome não fecha o atributo');
  assert.match(card, /alt="Bolo &quot;Especial&quot; x&#39; onerror=&quot;alert\(1\)"/);
});

/* ---------- Estoque de pronta entrega ---------- */
test('I13 in the menu: a tracked item at 0 is "Esgotado" (no order, no schedule), the stock caps the bag, untracked has no limit', () => {
  const { context } = loadMenuWithPromotions();
  const toasts = [];
  context.showToast = (message) => toasts.push(message);
  vm.runInContext(`
    unidades = [{ id: 'store-1', nome: 'Hauer', agenda: { enabled: true }, estoque: { 'cake-1': 2, 'cake-3|p': 0 } }];
    promocoes = [];
    bolos.find((b) => b.id === 'cake-1').controlaEstoque = true;
    const torta = bolos.find((b) => b.id === 'cake-3');
    torta.tamanhos[0].controlaEstoque = true;
    torta.tamanhos[1].controlaEstoque = true;
  `, context);
  const product = (id) => vm.runInContext(`bolos.find((b) => b.id === '${id}')`, context);
  assert.equal(context.stockOf('cake-1'), 2);
  assert.equal(context.stockOf('cake-2'), null, 'sem controle: sem limite');
  assert.equal(context.stockOf('cake-3|m'), 0, 'controlado sem lançamento = 0');
  assert.equal(context.stockLabel('cake-1'), 'Últimas 2');
  assert.equal(context.stockLabel('cake-3|p'), 'Esgotado');
  assert.equal(context.productStockBadge(product('cake-1')), 'Últimas 2');
  assert.equal(context.productStockBadge(product('cake-3')), 'Esgotado', 'os dois tamanhos zerados');
  assert.equal(context.isOrderable(product('cake-3')), false);
  assert.match(context.actionHtml(product('cake-3')), />Esgotado</);

  // Mesmo com a agenda ligada, passar do estoque não vira encomenda: bloqueia.
  assert.equal(context.canIncrease('cake-1', 2), true);
  assert.equal(context.canIncrease('cake-1', 3), false);
  assert.equal(toasts.at(-1), 'Só temos 2 de Cenoura.');
  assert.equal(context.canIncrease('cake-2', 50), true);
  vm.runInContext("unidades[0].estoque['cake-3|m'] = 4", context);
  assert.equal(context.isOrderable(product('cake-3')), true);
  assert.equal(context.selectedSize(product('cake-3')).id, 'm', 'a Pequena esgotada sai da escolha');
  assert.equal(context.canIncrease('cake-3|p', 1), false);
  assert.equal(toasts.at(-1), 'Torta · Pequena esgotou 😢');

  // A sacola guardada acima do estoque (o estoque baixou depois): aviso no item e o pedido não sai.
  vm.runInContext("state.sacola = { 'cake-1': 3, 'cake-2': 5 }", context);
  assert.equal(context.bagMadeToOrder().required, false, 'estoque não vira encomenda');
  assert.match(context.bagStockNote('cake-1', 3), /Só restam 2: diminua a quantidade/);
  assert.equal(context.bagStockNote('cake-1', 2), '');
  assert.equal(context.bagStockNote('cake-2', 99), '');
  assert.deepEqual(JSON.parse(JSON.stringify(context.overStockEntries().map((item) => [item.key, item.stock]))), [['cake-1', 2]]);
  assert.equal(context.stockShortageText('Cenoura', 2), 'Só restam 2 de "Cenoura". Diminua a quantidade.');
  assert.equal(context.stockShortageText('Cenoura', 0), '"Cenoura" esgotou. Tire da sacola para continuar.');

  // "Somente agendado" nunca tem estoque, mesmo com controlaEstoque.
  vm.runInContext("bolos.find((b) => b.id === 'cake-1').sobEncomenda = true", context);
  assert.equal(context.stockOf('cake-1'), null);
});

test('I10: a size marked "Somente agendado" asks for a date, shows "Sob encomenda" and brings its key to the agenda', () => {
  const { context } = loadMenuWithPromotions();
  vm.runInContext(`
    unidades = [{ id: 'store-1', nome: 'Hauer', agenda: { enabled: true } }];
    promocoes = [];
    const cake = bolos.find((b) => b.id === 'cake-3');
    cake.antecedenciaHoras = 48;
    cake.tamanhos.find((size) => size.id === 'm').sobEncomenda = true;
    cake.tamanhos.find((size) => size.id === 'm').controlaEstoque = true;
  `, context);
  const product = vm.runInContext("bolos.find((b) => b.id === 'cake-3')", context);
  assert.equal(context.stockOf('cake-3|m'), null, 'somente agendado não tem estoque');
  vm.runInContext("state.sacola = { 'cake-3|p': 1 }", context);
  assert.equal(context.bagMadeToOrder().required, false, 'o outro tamanho é pronta entrega');
  vm.runInContext("state.sacola = { 'cake-3|p': 1, 'cake-3|m': 2 }", context);
  const madeToOrder = context.bagMadeToOrder();
  assert.equal(madeToOrder.required, true);
  assert.equal(madeToOrder.leadHours, 48);
  assert.equal(context.madeToOrderMessage(madeToOrder, true), 'Este pedido tem item sob encomenda: escolha uma data. Antecedência mínima: 2 dias.');
  assert.deepEqual([...context.bagKeys()], ['cake-3|m', 'cake-3|p']);
  assert.match(context.sizePickerHtml(product), /data-size="m"[\s\S]*?Sob encomenda/);
});

test('"voltar ao topo": shows after 2 screens, scrolls smoothly to the top and, on mobile, only with the search docked', () => {
  const button = { dataset: { visible: 'false' }, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
  const header = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; }, focus(options) { this.focused = options; } };
  const scrolls = [];
  const win = {
    location: { search: '' }, scrollY: 0, innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    scrollTo: (options) => scrolls.push(options),
  };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams, setTimeout, clearTimeout,
    window: win,
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#to-top': button, '.site-header': header })[selector] || null,
    },
  });
  assert.equal(context.toTopVisible(800, 800), false);
  assert.equal(context.toTopVisible(801, 800), true, 'I26: depois de 1 tela');
  assert.equal(context.toTopVisible(500, 800, 600), true, 'I26: rodapé à vista também mostra o ↑');
  assert.equal(context.toTopVisible(300, 800, 600), false, 'página curta não mostra');
  win.scrollY = 2000;
  context.updateToTop();
  assert.equal(button.dataset.visible, 'true');
  win.scrollY = 100;
  context.updateToTop();
  assert.equal(button.dataset.visible, 'false');
  context.scrollToTop();
  assert.deepEqual(JSON.parse(JSON.stringify(scrolls)), [{ top: 0, behavior: 'smooth' }]);
  assert.deepEqual({ ...header.focused }, { preventScroll: true }, 'o foco vai para o começo da página');

  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="to-top" class="to-top" data-visible="false" aria-label="Voltar ao topo do cardápio">/);
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.to-top\[data-visible="true"\] \{[^}]*visibility: visible/);
  // Celular: carrinho redondo à esquerda e ↑ à direita, na mesma altura (como na janela do produto).
  assert.match(css, /\.dock-bag \{\s*position: fixed;\s*left: max\(1rem/);
  assert.match(css, /@media \(max-width: 767px\) \{\s*\.to-top \{\s*right: max\(1\.25rem[^}]*bottom: calc\(1rem \+ 3\.125rem \+ 0\.75rem \+ 0\.25rem/);
  assert.match(css, /body:not\(:has\(\.filters-bar\[data-compact="true"\]\)\) \.to-top\[data-visible="true"\] \{[^}]*visibility: hidden/,
    'no celular, sem a busca embaixo, a barra "itens no pedido" ocupa o rodapé');
});

test('I17: on the computer, at the end of the page the "itens no pedido" bar hides and ↑ goes to the middle', () => {
  const button = { dataset: { visible: 'false' }, addEventListener() {} };
  const body = { dataset: {} };
  const footer = { top: 2000, getBoundingClientRect() { return { top: this.top }; } };
  const win = { location: { search: '' }, scrollY: 0, innerHeight: 800, matchMedia: () => ({ matches: false }) };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams, setTimeout, clearTimeout,
    window: win,
    document: {
      body,
      addEventListener() {},
      querySelector: (selector) => ({ '#to-top': button, '.footer-brand': footer })[selector] || null,
    },
  });
  // Rodapé à vista e o ↑ já aparecendo; uma página curta (sem o ↑) nunca esconde a barra.
  assert.equal(context.pageEndReached(700, 800, true), true);
  assert.equal(context.pageEndReached(780, 800, true), false, 'só a pontinha do rodapé ainda não conta');
  assert.equal(context.pageEndReached(900, 800, true), false);
  assert.equal(context.pageEndReached(100, 800, false), false);

  win.scrollY = 2000;
  footer.top = 1200;
  context.updateToTop();
  assert.equal(body.dataset.atEnd, 'false');
  footer.top = 500;
  context.updateToTop();
  assert.equal(body.dataset.atEnd, 'true');
  assert.equal(button.dataset.visible, 'true');
  win.scrollY = 100;
  context.updateToTop();
  assert.equal(body.dataset.atEnd, 'false', 'sem o ↑, a barra volta');

  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  const desktop = css.match(/@media \(min-width: 768px\) \{\s*\/\* I17[\s\S]*?\n\}/)?.[0] || '';
  assert.match(desktop, /body\[data-at-end="true"\] #bag-bar > button \{[^}]*visibility: hidden/);
  assert.match(desktop, /body\[data-at-end="true"\] \.to-top \{[^}]*right: calc\(50% - 1\.375rem\)/);
  // I26: no celular, no fim, a busca de baixo some e o ↑ vai para o lugar dela.
  assert.match(css, /body\[data-at-end="true"\] \.filters-bar\[data-compact="true"\] \.filters-search \{[^}]*animation: none;[^}]*visibility: hidden/);
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*?body\[data-at-end="true"\] \.to-top \{\s*right: calc\(50% - 1\.375rem\);\s*bottom: calc\(1rem/);
});

test('I20: o motor .xlsx (módulo compartilhado com o Worker) usa os mesmos rótulos e totais do painel', () => {
  const context = loadAdminScripts();
  const base = { id: '12345678-aaaa', subtotalCents: 5000, discountCents: 500, deliveryFeeCents: 700 };
  const cases = [
    ...['pending', 'approved', 'rejected', 'cancelled', 'outro'].map((status) => ({ ...base, status, fulfillment: 'delivery' })),
    ...['preparing', 'out_for_delivery', 'ready_for_pickup', 'delivered', undefined].flatMap((progress) => ['delivery', 'pickup'].flatMap((fulfillment) => [
      { ...base, status: 'approved', progress, fulfillment },
      { ...base, status: 'approved', progress, fulfillment, progressAuto: true, number: '1212153045', deliveryFeeCents: null },
    ])),
  ];
  for (const order of cases) {
    assert.equal(xlsxEngine.sheetOrderStatusLabel(order.status), context.orderStatusLabel(order.status));
    assert.equal(xlsxEngine.sheetOrderProgressLabel(order), context.orderProgressLabel(order));
    assert.equal(xlsxEngine.sheetOrderNumber(order), context.orderNumberLabel(order));
    assert.equal(xlsxEngine.sheetOrderTotalCents(order), context.orderTotalCents(order));
  }
  const now = Date.UTC(2026, 11, 31, 2, 59);
  assert.deepEqual({ ...xlsxEngine.sheetDateParts(now) }, { ...context.brasiliaParts(now) });
  // O painel carrega o módulo depois dos scripts clássicos, que não podem declarar as mesmas funções.
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<script type="module" src="\.\.\/script\/xlsx\.mjs\?v=\d+"><\/script>/);
  assert.doesNotMatch(readAdminScripts(), /function (buildXlsx|closingWorkbookSheets|salesWorkbookSheets)\b/);
});

test('I24: números e gráficos da aba Vendas, com escape, vazio amigável e uma métrica por vez', () => {
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: () => null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } }),
    },
  });
  const report = {
    from: '2027-01-01', to: '2027-01-31', unitId: '', label: 'janeiro de 2027', totalQuantity: 30, totalRevenueCents: 60000,
    ranking: Array.from({ length: 12 }, (_unused, index) => ({
      productId: `p${index}`, name: index === 0 ? '<img src=x onerror=alert(1)>' : `Produto ${index}`,
      quantity: 12 - index, revenueCents: index === 11 ? 99000 : (12 - index) * 100,
      sizes: index === 0 ? [{ size: 'Médio', quantity: 8, revenueCents: 800 }, { size: 'Grande', quantity: 4, revenueCents: 400 }] : [],
    })),
    idle: [{ productId: 'z', name: 'Pudim' }],
    timeline: { unit: 'day', rows: [{ key: '2027-01-04', quantity: 10, revenueCents: 20000 }, { key: '2027-01-05', quantity: 20, revenueCents: 40000 }] },
    byCategory: [{ name: 'Bolos & "Tortas"', quantity: 20, revenueCents: 45000 }, { name: 'Broas', quantity: 10, revenueCents: 15000 }],
    byUnit: [{ name: 'Hauer', quantity: 20, revenueCents: 40000 }, { name: 'Água Verde', quantity: 10, revenueCents: 20000 }],
    byWeekday: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, quantity: weekday === 1 ? 10 : weekday === 2 ? 20 : 0, revenueCents: weekday === 1 ? 20000 : weekday === 2 ? 40000 : 0, days: weekday === 1 || weekday === 2 ? 1 : 0 })),
  };
  const charts = (metric, data = report) => context.salesChartsHtml(data, metric);
  const ids = (html) => [...html.matchAll(/data-sales-chart="([^"]+)"/g)].map((match) => match[1]);

  const html = charts('revenue');
  assert.deepEqual(ids(html), ['timeline', 'top', 'categories', 'units', 'weekdays', 'sizes']);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Bolos &amp; &quot;Tortas&quot;/);
  // Top 10 pela métrica escolhida: em receita, o "Produto 11" (o que mais rendeu) vem primeiro.
  const top = html.slice(html.indexOf('data-sales-chart="top"'), html.indexOf('data-sales-chart="categories"'));
  const topNames = [...top.matchAll(/sales-bars__label">([^<]*)</g)].map((match) => match[1]);
  assert.equal(topNames.length, 10);
  assert.equal(topNames[0], 'Produto 11');
  const byQuantity = charts('quantity');
  const topQuantity = byQuantity.slice(byQuantity.indexOf('data-sales-chart="top"'), byQuantity.indexOf('data-sales-chart="categories"'));
  assert.match(topQuantity, /sales-bars__label">&lt;img/);
  assert.match(byQuantity, /Unidades por dia/);
  // Semana começa na segunda; colunas: só a maior leva o valor.
  const week = html.slice(html.indexOf('data-sales-chart="weekdays"'), html.indexOf('data-sales-chart="sizes"'));
  assert.deepEqual([...week.matchAll(/sales-columns__label"[^>]*>([^<]*)</g)].map((match) => match[1]), ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']);
  assert.equal((week.match(/sales-columns__peak/g) || []).length, 1);
  assert.match(week, /Terça: R\$\s*400,00 · 20 unidades · 1 dia com venda/);
  // Toda figura tem a tabela.
  assert.equal((html.match(/Ver em tabela/g) || []).length, 6);
  // Sem nenhum produto com tamanhos: sem o gráfico de tamanhos.
  assert.equal(ids(charts('revenue', { ...report, ranking: report.ranking.map((entry) => ({ ...entry, sizes: [] })) })).includes('sizes'), false);
  // Uma loja escolhida: sem o comparativo entre lojas.
  assert.equal(ids(charts('revenue', { ...report, unitId: 'store-1' })).includes('units'), false);
  // Sem vendas: aviso amigável, nenhum gráfico.
  const empty = charts('revenue', { ...report, totalQuantity: 0, totalRevenueCents: 0, ranking: [] });
  assert.deepEqual(ids(empty), []);
  assert.match(empty, /Nenhuma venda aprovada neste período/);

  // Números do topo (média por dia com 2 dias decorridos).
  const kpis = context.salesKpisHtml({ ...report, from: '2027-01-04', to: '2027-01-31' }, Date.parse('2027-01-05T15:00:00Z'));
  assert.match(kpis, /Receita em produtos[\s\S]*R\$\s*600,00/);
  assert.match(kpis, /Média por dia \(2 dias\)[\s\S]*R\$\s*300,00/);
  assert.match(kpis, /Produto campeão[\s\S]*&lt;img/);
  assert.match(kpis, /Produtos parados[\s\S]*>1</);
  assert.deepEqual([...context.salesNiceTicks(37000)], [0, 10000, 20000, 30000, 40000]);
  assert.deepEqual([...context.salesNiceTicks(21600)], [0, 5000, 10000, 15000, 20000, 25000]);
  assert.equal(context.formatSalesCompact(123456, 'revenue'), 'R$ 1,2 mil');
  assert.equal(context.formatSalesCompact(12, 'quantity'), '12 un.');
  // Caixa não vê a aba Vendas (só o Super Admin).
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'loja-a', permissions: { canEditStock: true } }", context);
  assert.equal(context.canShowAdminTab('vendas'), false);
  vm.runInContext("adminState.session = { role: 'admin' }", context);
  assert.equal(context.canShowAdminTab('vendas'), true);

  // Ticket médio (0034): número no topo e gráficos próprios, sempre em R$ (não segue "Medir por").
  assert.match(kpis, /Ticket médio[\s\S]*—[\s\S]*sem pedidos contados/);
  const tickets = {
    orders: 4, revenueCents: 10000, unit: 'day',
    rows: [{ key: '2027-01-04', orders: 1, revenueCents: 1000 }, { key: '2027-01-05', orders: 3, revenueCents: 9000 }, { key: '2027-01-06', orders: 0, revenueCents: 0 }],
    days: [{ date: '2027-01-04', orders: 1, revenueCents: 1000 }, { date: '2027-01-05', orders: 3, revenueCents: 9000 }, { date: '2027-01-12', orders: 2, revenueCents: 2000 }],
    byUnit: [{ name: 'Hauer', orders: 3, revenueCents: 6000 }, { name: '<b>Água</b>', orders: 1, revenueCents: 4000 }],
  };
  const withTickets = { ...report, tickets };
  assert.match(context.salesKpisHtml(withTickets), /Ticket médio[\s\S]*R\$\s*25,00[\s\S]*por pedido · 4 pedidos/);
  const ticketHtml = charts('quantity', withTickets);
  assert.deepEqual(ids(ticketHtml), ['timeline', 'top', 'categories', 'units', 'weekdays', 'sizes', 'ticket', 'ticket-units']);
  const ticketDay = ticketHtml.slice(ticketHtml.indexOf('data-sales-chart="ticket"'), ticketHtml.indexOf('data-sales-chart="ticket-units"'));
  assert.match(ticketDay, /05\/01: ticket R\$\s*30,00 · 3 pedidos/);
  assert.match(ticketDay, /06\/01: sem pedidos/);
  assert.doesNotMatch(ticketDay, / un\./);
  const ticketUnits = ticketHtml.slice(ticketHtml.indexOf('data-sales-chart="ticket-units"'));
  assert.deepEqual([...ticketUnits.matchAll(/sales-bars__label">([^<]*)</g)].map((match) => match[1]), ['&lt;b&gt;Água&lt;/b&gt;', 'Hauer']);
  assert.equal(ids(charts('revenue', { ...withTickets, unitId: 'store-1' })).includes('ticket-units'), false);
  assert.equal(ids(charts('revenue', { ...report, tickets: { ...tickets, orders: 0 } })).includes('ticket'), false);

  // Dia / Semana / Mês: o painel agrupa os dias com pedido, sem nova consulta. Janeiro inteiro (31 dias).
  const ticketCard = (html) => html.slice(html.indexOf('data-sales-chart="ticket"'), html.indexOf('data-sales-chart="ticket-units"'));
  assert.match(ticketCard(ticketHtml), /Ticket médio por dia/);
  assert.match(ticketCard(ticketHtml), /data-ticket-period="day" aria-pressed="true"/);
  assert.equal((ticketCard(ticketHtml).match(/sales-columns__slot/g) || []).length, 31);
  vm.runInContext("adminState.salesTicketPeriod = 'week'", context);
  const weekly = ticketCard(charts('revenue', withTickets));
  assert.match(weekly, /Ticket médio por semana/);
  // Semanas começam na segunda: 28/12 (1º a 3/1), 04/01, 11/01, 18/01, 25/01.
  assert.deepEqual([...weekly.matchAll(/sales-columns__label"[^>]*>([^<]*)</g)].map((match) => match[1]), ['sem. 28/12', 'sem. 04/01', 'sem. 11/01', 'sem. 18/01', 'sem. 25/01']);
  assert.match(weekly, /sem\. 04\/01: ticket R\$\s*25,00 · 4 pedidos/);
  assert.match(weekly, /sem\. 11\/01: ticket R\$\s*10,00 · 2 pedidos/);
  vm.runInContext("adminState.salesTicketPeriod = 'month'", context);
  const monthly = ticketCard(charts('revenue', withTickets));
  assert.match(monthly, /jan\/27: ticket R\$\s*20,00 · 6 pedidos/);
  // Mais de 62 dias: "Dia" fica desligado e a escolha "dia" vira mês.
  vm.runInContext("adminState.salesTicketPeriod = 'day'", context);
  const year = ticketCard(charts('revenue', { ...withTickets, from: '2027-01-01', to: '2027-12-31' }));
  assert.match(year, /Ticket médio por mês/);
  assert.match(year, /data-ticket-period="day" aria-pressed="false" disabled/);
  vm.runInContext("adminState.salesTicketPeriod = ''", context);
});

test('confirmAction: a janela do painel abre a aba do WhatsApp dentro do clique em Confirmar', async () => {
  const handlers = {};
  const button = (kind) => ({
    textContent: '', className: '',
    addEventListener: (name, fn) => { handlers[kind] = fn; },
    removeEventListener: () => { delete handlers[kind]; },
    focus() {},
  });
  const ok = button('ok');
  const cancel = button('cancel');
  const title = { textContent: '' };
  const text = { textContent: '' };
  let onClose;
  const dialog = {
    open: false,
    querySelector: (selector) => (selector.includes('"ok"') ? ok : cancel),
    showModal() { this.open = true; },
    close() { this.open = false; onClose(); },
    addEventListener: (name, fn) => { if (name === 'close') onClose = fn; },
  };
  const context = loadAdminScripts({
    window: { confirm: () => { throw new Error('não deve usar o confirm do navegador'); } },
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#action-confirm': dialog, '#action-confirm-title': title, '#action-confirm-text': text })[selector] ?? null,
    },
  });
  let openedInClick = false;
  const pending = context.confirmAction('Aceitar <b>?', { title: 'Aceitar', okLabel: 'Abrir', onConfirm: () => { openedInClick = true; return 'aba'; } });
  assert.equal(dialog.open, true);
  assert.equal(text.textContent, 'Aceitar <b>?');
  assert.equal(ok.textContent, 'Abrir');
  handlers.ok();
  assert.equal(openedInClick, true);
  assert.deepEqual({ ...(await pending) }, { value: 'aba' });

  const back = context.confirmAction('Cancelar?', { danger: true, onConfirm: () => { throw new Error('não abre'); } });
  assert.match(ok.className, /bg-red-700/);
  handlers.cancel();
  assert.equal(await back, null);
});

test('cor do perfil: Super Admin e Caixa ganham tema e selo próprios no cabeçalho', () => {
  const badge = { hidden: true, textContent: '' };
  const root = { dataset: {} };
  const context = loadAdminScripts({
    document: {
      documentElement: root,
      addEventListener() {},
      querySelector: (selector) => (selector === '#role-badge' ? badge : null),
    },
  });
  context.applyRoleTheme('admin');
  assert.equal(root.dataset.role, 'admin');
  assert.equal(badge.textContent, '👑 Super Admin');
  assert.equal(badge.hidden, false);
  context.applyRoleTheme('cashier');
  assert.equal(root.dataset.role, 'cashier');
  assert.equal(badge.textContent, '🧾 Caixa');
  context.applyRoleTheme('');
  assert.equal(root.dataset.role, undefined);
  assert.equal(badge.hidden, true);
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /html\[data-role="admin"\] \.admin-header\.admin-header/);
  assert.match(readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8'), /id="role-badge"/);
});

test('0036: caixinhas do Caixa abrem abas, botões de produto e o cartão da loja mostra todas', () => {
  const context = loadAdminScripts({ document: {
    addEventListener() {},
    querySelector: () => null,
    createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
  } });
  const asCashier = (permissions) => vm.runInContext(`adminState.session = ${JSON.stringify({ role: 'cashier', unitId: 'loja-a', permissions })}`, context);
  asCashier({});
  assert.equal(context.canShowAdminTab('cardapio'), false);
  assert.equal(context.canShowAdminTab('vendas'), false);
  assert.equal(context.productActionsHtml({ id: 'p1', lojas: ['loja-a'] }), '');
  asCashier({ canEditProducts: true, canDeleteProducts: true, canViewSales: true });
  assert.equal(context.canShowAdminTab('cardapio'), true);
  assert.equal(context.canShowAdminTab('vendas'), true);
  assert.equal(context.canShowAdminTab('lojas'), false);
  assert.equal(context.canShowAdminTab('cupons'), false);
  assert.equal(context.cashierStockOnly(), false);
  const own = context.productActionsHtml({ id: 'p1', lojas: ['loja-a'] });
  assert.match(own, /data-edit-product="p1"/);
  assert.match(own, /data-delete-product="p1"/);
  const shared = context.productActionsHtml({ id: 'p2' });
  assert.match(shared, /data-edit-product="p2"/);
  assert.doesNotMatch(shared, /data-delete-product/, 'produto de todas as lojas só o Super Admin apaga');
  asCashier({ canEditStock: true });
  assert.equal(context.cashierStockOnly(), true);
  vm.runInContext("adminState.session = { role: 'admin' }", context);
  assert.match(context.productActionsHtml({ id: 'p3' }), /data-delete-product="p3"/);
  const html = context.cashierSettingsFields({ canViewSales: true });
  for (const name of ['canEditStock', 'canCloseToday', 'canEditProducts', 'canDeleteProducts', 'canEditCategories', 'canViewSales']) {
    assert.match(html, new RegExp(`name="${name}"`));
  }
  assert.match(html, /name="canViewSales" type="checkbox" class="mt-1" checked/);
});

test('WhatsApp do cliente: avisa DDD inexistente, fixo e falta do 9 (sem botão de conferir)', () => {
  const el = (extra = {}) => ({ hidden: true, textContent: '', value: '', ...extra });
  const elements = { 'customer-phone-check': el(), 'customer-phone-issue': el(), 'customer-phone': el() };
  const context = loadScript('../public/script/cardapio.js', {
    URLSearchParams,
    window: { location: { search: '' } },
    document: { addEventListener() {}, querySelector: (selector) => elements[selector.slice(1)] },
  });
  assert.equal(context.phoneWhatsappIssue('(41) 99999-1234'), '');
  assert.equal(context.phoneWhatsappIssue('5541999991234'), '');
  assert.equal(context.phoneWhatsappIssue('(41) 9999'), '', 'incompleto ainda não avisa');
  assert.match(context.phoneWhatsappIssue('(20) 99999-1234'), /DDD 20 não existe/);
  assert.match(context.phoneWhatsappIssue('(41) 3333-1234'), /fixo/);
  assert.match(context.phoneWhatsappIssue('(41) 8888-1234'), /Falta o 9/);
  assert.match(context.phoneWhatsappIssue('(41) 89999-1234'), /começa com 9/);

  elements['customer-phone'].value = '(41) 3333-1234';
  context.renderPhoneCheck();
  assert.equal(elements['customer-phone-check'].hidden, false);
  assert.match(elements['customer-phone-issue'].textContent, /fixo/);
  vm.runInContext('adminLaunch.active = true', context);
  elements['customer-phone'].value = '(41) 99999-1234';
  context.renderPhoneCheck();
  assert.equal(elements['customer-phone-check'].hidden, true);
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Conferir no WhatsApp/, 'botão tirado a pedido da loja');
});

test('categorias: "Só com bolo" e "Conta como bolo" gravam na hora e desfazem se falhar', async () => {
  const list = { innerHTML: '' };
  const submit = { disabled: false, classList: { toggle() {} } };
  const form = { querySelector: () => submit };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#category-list': list, '#category-form': form })[selector] || null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  vm.runInContext(`adminState.categories = [
    { id: 'bolos', nome: 'Bolos', cor: '#688048', precisaBolo: false, contaComoBolo: true },
    { id: 'pudins', nome: 'Pudins', cor: '#688048', precisaBolo: false, contaComoBolo: false },
    { id: 'coberturas', nome: 'Coberturas', cor: '#688048', precisaBolo: true, contaComoBolo: false },
  ]`, context);
  context.renderCategoryList();
  assert.match(list.innerHTML, /data-category-counts-cake="bolos" checked/);
  assert.match(list.innerHTML, /data-category-counts-cake="pudins"  class/);
  assert.match(list.innerHTML, /title="Desmarque em pudim[^"]*" hidden>\s*<input type="checkbox" data-category-counts-cake="coberturas"/, 'cobertura não tem "Conta como bolo"');

  const requests = [];
  let fail = false;
  context.adminRequest = async (path, options) => {
    requests.push([path, JSON.parse(options.body)]);
    if (fail) throw new Error('Sem conexão.');
    return {};
  };
  const box = { checked: false, disabled: false, dataset: { categoryCountsCake: 'bolos' } };
  assert.match(await context.saveCategoryCountsCake(box), /Bolos: não conta como bolo/);
  assert.deepEqual(requests.at(-1), ['/api/admin/categories/bolos', { contaComoBolo: false }]);
  assert.equal(vm.runInContext("adminState.categories[0].contaComoBolo", context), false);
  fail = true;
  const again = { checked: true, disabled: false, dataset: { categoryCountsCake: 'bolos' } };
  await assert.rejects(context.saveCategoryCountsCake(again), /Sem conexão/);
  assert.equal(again.checked, false, 'falhou: a caixa volta');
});

test('I28: product expiry field in panel (Super Admin only), list label and readProductExpiry', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /data-super-admin class="[^"]*">\s*<p[^>]*>Validade<\/p>/, 'bloco de validade só para Super Admin');
  assert.match(html, /name="semValidade" type="checkbox" checked/, '"Sem validade" marcada por padrão');
  assert.match(html, /name="validoAte" type="date"/);

  const list = { innerHTML: '' };
  const hiddenState = { expiry: true };
  const expiryField = { classList: { toggle(_cls, state) { hiddenState.expiry = state; } } };
  const semValidade = { checked: true };
  const validoAte = { value: '', disabled: true, required: false };
  const form = {
    elements: {
      namedItem: (name) => ({ semValidade, validoAte })[name] || null,
    },
  };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => ({ '#product-list': list, '#product-form': form, '#product-expiry-field': expiryField })[selector] || null,
      createElement: () => ({ set textContent(value) { this.innerHTML = String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); } }),
    },
  });
  assert.equal(context.productExpiryLabel({ validoAte: '2026-12-31' }), 'Some em 31/12');
  assert.equal(context.productExpiryLabel({}), '');

  vm.runInContext(`adminState.session = { role: 'admin' }; adminState.units = [{ id: 'u1', nome: 'Hauer', estoque: {} }]; adminState.categories = [{ id: 'bolos', nome: 'Bolos' }]; adminState.products = [
    { id: 'p1', nome: 'Bolo Natalino', categoria: 'bolos', preco: 50, controlaEstoque: false, disponivel: true, validoAte: '2026-12-31' },
    { id: 'p2', nome: 'Bolo de Cenoura', categoria: 'bolos', preco: 30, controlaEstoque: false, disponivel: true },
  ];`, context);
  context.renderProductList();
  assert.match(list.innerHTML, /Some em 31\/12/);
  assert.doesNotMatch(list.innerHTML.split('Bolo de Cenoura')[1], /Some em/);

  // Super Admin: marcada = null; desmarcada sem data = erro; desmarcada com data = data.
  assert.equal(context.readProductExpiry(form), null);
  semValidade.checked = false;
  context.updateExpiryField(form);
  assert.equal(hiddenState.expiry, false);
  assert.equal(validoAte.disabled, false);
  assert.equal(validoAte.required, true);
  assert.throws(() => context.readProductExpiry(form), /Mostrar até/);
  validoAte.value = '2026-12-31';
  assert.equal(context.readProductExpiry(form), '2026-12-31');

  // Caixa: nunca envia validoAte.
  vm.runInContext(`adminState.session = { role: 'cashier', unitId: 'u1', permissions: { canEditProducts: true } }`, context);
  assert.equal(context.readProductExpiry(form), undefined);
});

test('I29: stepListStock captures unitId on click so switching store filter within 400 ms never writes to the other store', async () => {
  const requests = [];
  let pendingTimer = null;
  const input = {
    value: '2', disabled: false,
    dataset: { stockInput: 'p1', stockProduct: 'p1' },
    parentElement: { parentElement: { querySelector: () => null, insertAdjacentHTML() {} } },
  };
  const button = {
    dataset: { stockStep: '1' },
    parentElement: { querySelector: () => input },
  };
  const context = loadAdminScripts({
    setTimeout(fn) { pendingTimer = fn; return 1; },
    clearTimeout() { pendingTimer = null; },
  });
  vm.runInContext(`adminState.session = { role: 'admin' };
    adminState.units = [
      { id: 'loja-a', nome: 'Loja A', estoque: { p1: 2 } },
      { id: 'loja-b', nome: 'Loja B', estoque: { p1: 10 } },
    ];
    adminState.products = [{ id: 'p1', nome: 'Bolo', controlaEstoque: true, disponivel: true }];
    adminState.productUnitFilter = 'loja-a';`, context);
  context.adminRequest = async (path, options) => {
    requests.push([path, JSON.parse(options.body)]);
    return {};
  };

  let feedback = '';
  context.stepListStock(button, (msg) => { feedback = msg; });
  assert.equal(input.value, 3);
  // Super Admin troca para Loja B antes dos 400 ms do debounce dispararem.
  vm.runInContext(`adminState.productUnitFilter = 'loja-b';`, context);
  assert.ok(pendingTimer);
  pendingTimer();
  await input.stockSaving;

  assert.deepEqual(requests, [['/api/admin/stock', { unitId: 'loja-a', items: [{ productId: 'p1', quantity: 3 }] }]]);
  assert.equal(vm.runInContext(`adminState.units[0].estoque.p1`, context), 3, 'atualiza Loja A');
  assert.equal(vm.runInContext(`adminState.units[1].estoque.p1`, context), 10, 'não toca na Loja B');
  assert.match(feedback, /Loja A/);
});

test('I30: Linktree escapes icon, blocks unsafe href schemes and malformed instagramUrl; cardapio validates hex category color', () => {
  const linksCtx = loadScript('../public/script/links.js', {
    document: {
      addEventListener() {},
      createElement: (tag) => ({
        tag,
        attrs: {},
        style: { setProperty() {} },
        setAttribute(k, v) { this.attrs[k] = v; },
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
    window: { location: { search: '' } },
  });
  assert.match(linksCtx.renderIcon('x" onclick="alert(1)'), /data-lucide="link"/);
  assert.equal(linksCtx.safeLinkUrl('javascript:alert(1)'), '');
  assert.equal(linksCtx.safeLinkUrl('https://instagram.com/labolaria'), 'https://instagram.com/labolaria');
  assert.equal(linksCtx.safeLinkUrl('./pages/cardapio.html?unidade=u1'), './pages/cardapio.html?unidade=u1');
  const el = linksCtx.createLinkElement({ title: 'X', url: 'javascript:alert(1)', icon: 'link' }, 0);
  assert.equal(el.tag, 'div', 'URL insegura não vira <a>');
  // instagramUrl malformada não derruba linkList.
  const list = linksCtx.linkList({ id: 'u1', instagramUrl: 'not a valid url' }, '');
  assert.ok(Array.isArray(list) && list.length > 0);

  const cardapioSrc = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(cardapioSrc, /safeHexColor/);
  const googleSrc = readFileSync(new URL('../public/script/admin/google.js', import.meta.url), 'utf8');
  assert.match(googleSrc, /accounts\\\.google\\\.com/);
});

test('I31: importBackup rejects >150 MB before calling arrayBuffer(), and revokeProductPreviewUrl releases blob URLs', async () => {
  let arrayBufferCalled = false;
  const revoked = [];
  const context = loadAdminScripts({
    URL: {
      createObjectURL: () => 'blob:preview-1',
      revokeObjectURL: (u) => revoked.push(u),
    },
  });
  const fakeEvent = {
    preventDefault() {},
    currentTarget: {
      querySelector: () => ({ disabled: false }),
      elements: {
        namedItem: () => ({
          files: [{
            size: 160 * 1024 * 1024,
            async arrayBuffer() { arrayBufferCalled = true; return new ArrayBuffer(0); },
          }],
        }),
      },
    },
  };
  await assert.rejects(context.importBackup(fakeEvent), /limite permitido/);
  assert.equal(arrayBufferCalled, false, 'não aloca arquivo gigante em memória antes de validar tamanho');

  vm.runInContext(`adminState.previewObjectUrl = 'blob:preview-1';`, context);
  context.revokeProductPreviewUrl();
  assert.deepEqual(revoked, ['blob:preview-1']);
  assert.equal(vm.runInContext(`adminState.previewObjectUrl`, context), '');
});

test('I32: aviso.js skips 1s timer when >24h or hidden and clears when expired; hidden tab skips standby and cardapio polling', async () => {
  // 1) aviso.js: promoção >24h não cria setInterval; <24h pausa com document.hidden e limpa ao vencer.
  const makeAvisoEnv = (hiddenRef) => {
    const intervals = [];
    const cleared = [];
    const head = { append() {} };
    const body = { children: [], prepend(el) { this.children.push(el); } };
    const makeEl = (tag) => ({
      tag,
      id: '',
      dataset: {},
      textContent: '',
      attrs: {},
      children: [],
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener() {},
      append(...els) { this.children.push(...els); },
      remove() {},
    });
    const document = {
      get hidden() { return hiddenRef.value; },
      head,
      body,
      getElementById: () => null,
      createElement: makeEl,
    };
    const ctx = loadScript('../public/script/aviso.js', {
      document,
      window: { sessionStorage: { getItem: () => null, setItem() {} } },
      setInterval: (fn, ms) => { const id = intervals.length + 1; intervals.push({ id, fn, ms }); return id; },
      clearInterval: (id) => { if (id != null) cleared.push(id); },
      setTimeout: () => 1,
      clearTimeout() {},
    });
    return { ctx, intervals, cleared, body };
  };

  const hiddenRef = { value: false };
  const now = Date.now();
  const far = makeAvisoEnv(hiddenRef);
  far.ctx.window.labolariaAviso.mostrar({
    pagina: 'inicio',
    promotions: [{ id: 'p-far', name: 'Frete grátis', discountType: 'free_shipping', endsAt: now + 48 * 3600 * 1000 }],
    now,
  });
  assert.equal(far.intervals.length, 0, 'mais de 24 h não precisa de setInterval de 1 s');

  const soon = makeAvisoEnv(hiddenRef);
  const endsAt = now + 5000;
  soon.ctx.window.labolariaAviso.mostrar({
    pagina: 'inicio',
    promotions: [{ id: 'p-soon', name: 'Frete grátis', discountType: 'free_shipping', endsAt }],
    now,
  });
  assert.equal(soon.intervals.length, 1);
  const label = soon.body.children[0].children[0];
  const initialText = label.textContent;
  hiddenRef.value = true;
  label.textContent = 'SENTINELA';
  soon.intervals[0].fn();
  assert.equal(label.textContent, 'SENTINELA', 'aba oculta pula atualização do cronômetro');
  assert.equal(soon.cleared.length, 0);

  // Quando o prazo vence, o cronômetro é limpo.
  hiddenRef.value = false;
  const expired = makeAvisoEnv(hiddenRef);
  expired.ctx.window.labolariaAviso.mostrar({
    pagina: 'inicio',
    promotions: [{ id: 'p-exp', name: 'Frete grátis', discountType: 'free_shipping', endsAt: now + 1000 }],
    now: now - 1000,
  });
  // Força Date.now() > endsAt dentro do tick usando endsAt já no passado na hora do tick:
  const expired2 = makeAvisoEnv(hiddenRef);
  const pastEnd = Date.now() - 100;
  expired2.ctx.window.labolariaAviso.mostrar({
    pagina: 'inicio',
    promotions: [{ id: 'p-exp2', name: 'Frete grátis', discountType: 'free_shipping', endsAt: pastEnd }],
    now: pastEnd - 5000,
  });
  assert.equal(expired2.intervals.length, 1);
  expired2.intervals[0].fn();
  assert.deepEqual(expired2.cleared, [1], 'limpa o interval quando a promoção vence');
  assert.ok(initialText.includes('termina em'));

  // 2) orders.js: aba oculta não dispara refreshStandbyBoard durante pollPendingOrders.
  let standbyRefreshed = 0;
  const adminCtx = loadAdminScripts({
    document: { visibilityState: 'hidden', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
  });
  vm.runInContext(`adminState.token = 'tok'; adminState.orderView = 'history';`, adminCtx);
  adminCtx.adminRequest = async () => ({ orders: [] });
  adminCtx.isStandbyVisible = () => true;
  adminCtx.refreshStandbyBoard = () => { standbyRefreshed += 1; };
  await adminCtx.pollPendingOrders();
  assert.equal(standbyRefreshed, 0);

  // 3) cardapio.js: intervalo de 1 min respeita document.hidden.
  const cardapioSrc = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(cardapioSrc, /setInterval\(\(\) => \{ if \(!document\.hidden\) everyMinute\(\); \}, 60 \* 1000\)/);
});

test('I33: couriers panel formats WhatsApp route message, renders deliveries with counter, and closing .xlsx adds Por motoboy', () => {
  // 1) Fechamento .xlsx: coluna Motoboy e aba "Por motoboy" com entregas e frete acumulado.
  const closing = xlsxEngine.closingWorkbookSheets([
    {
      id: 'o1', number: '2112100000', createdAt: Date.UTC(2026, 11, 21, 13, 0), status: 'approved', unitName: 'Hauer',
      customerName: 'Ana', customerPhone: '5541999990001', fulfillment: 'delivery', deliveryAddress: 'Rua A, 10',
      items: [{ quantity: 1, name: 'Bolo', unitPriceCents: 4000, lineTotalCents: 4000 }],
      subtotalCents: 4000, discountCents: 0, deliveryFeeCents: 800, courierName: 'João',
    },
    {
      id: 'o2', number: '2112103000', createdAt: Date.UTC(2026, 11, 21, 13, 30), status: 'approved', unitName: 'Hauer',
      customerName: 'Bruno', customerPhone: '5541999990002', fulfillment: 'delivery', deliveryAddress: 'Rua B, 20',
      items: [{ quantity: 1, name: 'Broa', unitPriceCents: 2000, lineTotalCents: 2000 }],
      subtotalCents: 2000, discountCents: 0, deliveryFeeCents: 1000, courierName: 'João',
    },
  ], { cashier: 'Caixa' });
  const courierTab = closing.find((sheet) => sheet.name === 'Por motoboy');
  assert.ok(courierTab, 'aba Por motoboy presente quando há entregas com motoboy');
  assert.deepEqual(courierTab.rows, [['João', 2, 1800, 7800]]);

  // 2) Mensagem de rota no WhatsApp e renderização da tela Entregas.
  const panelEl = { innerHTML: '' };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (sel) => (sel === '#deliveries-panel' ? panelEl : null),
      querySelectorAll: () => [],
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  const msg = context.buildCourierWhatsAppMessage(
    { name: 'João', phone: '5541999991111' },
    [{
      id: 'o1', number: '2112100000', customerName: 'Ana', customerPhone: '5541999990001',
      deliveryAddress: 'Rua A, 10', items: [{ quantity: 2, name: 'Bolo' }], deliveryFeeCents: 800, notes: 'Portão azul',
    }],
    'https://www.google.com/maps/dir/?api=1&destination=Rua+A',
    'Hauer',
    'https://maps.app.goo.gl/loja-hauer',
    'https://la.bolaria.workers.dev/m/c1.1234567890.abcdefghijklmnop',
  );
  assert.match(msg, /Rota de entregas · La Bolaria Hauer/);
  assert.match(msg, /Retirada na loja:\* https:\/\/maps\.app\.goo\.gl\/loja-hauer/);
  assert.match(msg, /Iniciar entrega \(baixa automática em 1h\):\* https:\/\/la\.bolaria\.workers\.dev\/m\/c1\./);
  assert.match(msg, /1º — Ana/);
  assert.match(msg, /Rua A, 10/);
  assert.match(msg, /maps\/dir/);
  assert.match(context.courierWhatsAppUrl('5541999991111', msg), /^https:\/\/api\.whatsapp\.com\/send\?phone=5541999991111/);

  // Mensagens de retirada (aprovação e pronto para retirar) também incluem o link de endereço da loja.
  vm.runInContext(`adminState.units = [{ id: 'u1', nome: 'Hauer', locationUrl: 'https://maps.app.goo.gl/loja-hauer' }];`, context);
  const pickupOrder = {
    id: 'p1', unitId: 'u1', unitName: 'Hauer', number: '2112100000', customerName: 'Ana',
    fulfillment: 'pickup', progress: 'ready_for_pickup', subtotalCents: 3000, discountCents: 0,
    items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 3000 }],
  };
  assert.match(context.buildOrderApprovalMessage(pickupOrder), /Endereço da loja: https:\/\/maps\.app\.goo\.gl\/loja-hauer/);
  assert.match(context.buildProgressMessage(pickupOrder), /Endereço da loja: https:\/\/maps\.app\.goo\.gl\/loja-hauer/);

  vm.runInContext(`
    adminState.session = { role: 'admin' };
    adminState.units = [{ id: 'u1', nome: 'Hauer' }];
    adminState.couriers = [{ id: 'c1', unitId: 'u1', name: 'João', phone: '5541999991111', active: true, deliveredCount: 3, deliveredFeeCents: 2400 }];
    adminState.orders = [
      { id: 'o1', unitId: 'u1', number: '1', status: 'approved', fulfillment: 'delivery', progress: 'preparing', customerName: 'Ana', deliveryAddress: 'Rua A, 10', items: [{ quantity: 1, name: 'Bolo' }], deliveryFeeCents: 800, courierId: null, createdAt: 1 },
      { id: 'o2', unitId: 'u1', number: '2', status: 'approved', fulfillment: 'delivery', progress: 'preparing', customerName: 'Bruno', deliveryAddress: 'Rua B, 20', items: [{ quantity: 1, name: 'Broa' }], deliveryFeeCents: 1000, courierId: 'c1', deliveryOrder: 1, createdAt: 2 },
    ];
  `, context);
  context.renderDeliveriesPanel();
  assert.match(panelEl.innerHTML, /3 entregue\(s\)/);
  assert.match(panelEl.innerHTML, /data-delivery-pick="o1"/);
  assert.match(panelEl.innerHTML, /data-courier-dispatch="c1"/);
  assert.match(panelEl.innerHTML, /data-courier-move="up"/);
  assert.doesNotMatch(panelEl.innerHTML, /data-courier-optimize="c1"/, 'com 1 pedido não mostra Ordenar melhor rota');

  // Com 2+ pedidos no motoboy, aparece o botão "✨ Ordenar melhor rota" (I34).
  vm.runInContext(`
    adminState.orders.push({ id: 'o3', unitId: 'u1', number: '3', status: 'approved', fulfillment: 'delivery', progress: 'preparing', customerName: 'Carla', deliveryAddress: 'Rua C, 30', items: [{ quantity: 1, name: 'Bolo' }], deliveryFeeCents: 900, courierId: 'c1', deliveryOrder: 2, createdAt: 3 });
  `, context);
  context.renderDeliveriesPanel();
  assert.match(panelEl.innerHTML, /data-courier-optimize="c1"/);
});

test('cardapio: floating "Acompanhar pedido" button tracks saved order and launch button stays stable', () => {
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(html, /id="floating-track"[^>]*hidden[^>]*class="floating-track"/);
  assert.match(html, /id="launch-result-track"/);
  assert.match(css, /\.floating-track\s*\{/);
  assert.match(js, /floating\.hidden = !order/);
  assert.match(js, /#launch-result'\)\?\.classList\.add\('hidden'\)/);
  assert.match(js, /response\.status === 401 \|\| response\.status === 403/);
});

test('I35: sub-tab count badges update, pending highlights from another tab, and returning to tab refreshes active view immediately', async () => {
  const buttons = ['pending', 'active', 'deliveries', 'scheduled', 'history'].map((view) => ({
    dataset: { orderView: view },
    textContent: '',
    className: '',
    setAttribute() {},
  }));
  const refreshed = [];
  let polled = 0;
  const context = loadAdminScripts({
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      querySelector: (sel) => (sel === '#order-filters' ? { querySelectorAll: () => buttons } : null),
      querySelectorAll: () => [],
    },
  });
  vm.runInContext(`adminState.token = 'tok'; adminState.orderView = 'deliveries';`, context);
  context.renderOrderViewCounts({ pending: 2, active: 5, deliveries: 3, scheduled: 1 });
  assert.equal(buttons[0].textContent, 'Pendentes (2)');
  assert.match(buttons[0].className, /ring-bolaria-gold/);
  assert.equal(buttons[1].textContent, 'Em andamento (5)');
  assert.equal(buttons[2].textContent, '🛵 Entregas (3)');
  assert.equal(buttons[3].textContent, 'Agendados (1)');
  assert.equal(buttons[4].textContent, 'Histórico');

  // Voltar para a aba atualiza pendentes + a sub-aba aberta ("deliveries") imediatamente.
  context.pollPendingOrders = async () => { polled += 1; };
  context.refreshOrders = async (view) => { refreshed.push(view); };
  context.handleOrderAlertWake();
  assert.equal(polled, 1);
  assert.deepEqual(refreshed, ['deliveries']);
  assert.equal(vm.runInContext('ORDER_ALERT_MS', context), 10000);
});

test('I36: simplified IHC for pending and active orders, highlighted notes, and Client Not Found first in reject dialog', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /data-reject-suggestion="Cliente não encontrado"[\s\S]*data-reject-suggestion="Esgotado"/);
  assert.match(html, /id="refresh-orders"[^>]*>↻ Atualizar/);

  const listEl = { innerHTML: '' };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (sel) => (sel === '#orders-list' ? listEl : null),
      querySelectorAll: () => [],
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  vm.runInContext(`
    adminState.orderView = 'pending';
    adminState.orders = [{
      id: 'p1', unitId: 'u1', unitName: 'Hauer', number: '101', customerName: 'Ana', customerPhone: '5541999990001',
      fulfillment: 'delivery', deliveryAddress: 'Rua A, 10', status: 'pending', subtotalCents: 3000, discountCents: 0,
      deliveryFeeCents: null, notes: 'Sem lactose', items: [{ quantity: 1, name: 'Bolo', lineTotalCents: 3000 }],
      createdAt: Date.now(), statusUpdatedAt: Date.now(),
    }];
  `, context);
  context.renderOrders();
  assert.match(listEl.innerHTML, /✅ Aceitar e avisar/);
  assert.match(listEl.innerHTML, /❌ Recusar/);
  assert.match(listEl.innerHTML, /⋯ Mais opções/);
  assert.match(listEl.innerHTML, /📝 Obs\.: Sem lactose/);
  assert.match(listEl.innerHTML, /🛵 Entrega/);

  // Em andamento: destaca só o próximo passo lógico e protege Cancelar dentro de "⋯ Mais".
  vm.runInContext(`
    adminState.orderView = 'active';
    adminState.orders = [{
      id: 'a1', unitId: 'u1', unitName: 'Hauer', number: '102', customerName: 'Bruno', customerPhone: '5541999990002',
      fulfillment: 'pickup', status: 'approved', progress: 'preparing', subtotalCents: 2500, discountCents: 0,
      deliveryFeeCents: null, notes: '', items: [{ quantity: 1, name: 'Broa', lineTotalCents: 2500 }],
      createdAt: Date.now(), statusUpdatedAt: Date.now(),
    }];
  `, context);
  context.renderOrders();
  assert.match(listEl.innerHTML, /🛍️ Pronto para retirar/);
  assert.match(listEl.innerHTML, /📄 PDF/);
  assert.match(listEl.innerHTML, /⋯ Mais<\/summary>/);
  assert.match(listEl.innerHTML, /🏪 Retirada/);
});

test('I37: unload guard protects active cashier/pending/saving/editing sessions, manifest exists, and exit confirms', async () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /<link rel="manifest" href="\/manifest-admin\.webmanifest" \/>/);
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest-admin.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.start_url, '/pages/admin');
  assert.equal(manifest.display, 'standalone');

  const stockInputs = [{ stockSaving: false }];
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === '[data-stock-input]' ? stockInputs : []),
    },
  });

  // Sem sessão não bloqueia.
  assert.equal(context.shouldGuardUnload(), false);

  // Com sessão Super Admin sem pendências não bloqueia.
  vm.runInContext("adminState.token = 'tok'; adminState.session = { role: 'admin' }; adminState.orderCounts = { pending: 0 };", context);
  assert.equal(context.shouldGuardUnload(), false);

  // Com pedido pendente bloqueia.
  vm.runInContext('adminState.orderCounts.pending = 1;', context);
  assert.equal(context.shouldGuardUnload(), true);
  let prevented = false;
  const ev = { preventDefault() { prevented = true; }, returnValue: undefined };
  context.handleAdminBeforeUnload(ev);
  assert.equal(prevented, true);
  assert.equal(ev.returnValue, '');

  // Estoque salvando bloqueia.
  vm.runInContext('adminState.orderCounts.pending = 0;', context);
  stockInputs[0].stockSaving = true;
  assert.equal(context.shouldGuardUnload(), true);
  stockInputs[0].stockSaving = false;

  // Caixa aberto sempre bloqueia até allowNextUnload().
  vm.runInContext("adminState.session = { role: 'cashier', unitId: 'u1' };", context);
  assert.equal(context.shouldGuardUnload(), true);
  context.allowNextUnload();
  assert.equal(context.shouldGuardUnload(), false);
});

test('I38: printable PDF menu export is Super Admin only, filters products, highlights promos, and escapes HTML without inline scripts', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /id="open-menu-print"[^>]*data-super-admin(?!=)/);
  assert.match(html, /<dialog id="menu-print-dialog"/);
  assert.match(html, /id="menu-print-photo-grid"/);
  assert.match(html, /id="product-dietary"/);
  const cardapioScript = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(cardapioScript, /function productDietaryHtml\(/);
  assert.match(cardapioScript, /data-product-dietary/);

  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });

  const categories = [
    { id: 'c1', nome: 'Bolos Caseiros', descricao: 'Assados na hora', cor: '#8B5A2B' },
    { id: 'c2', nome: 'Vazia', descricao: '' },
  ];
  const products = [
    {
      id: 'p1', nome: 'Cenoura <script>alert(1)</script>', categoria: 'c1', descricao: 'Com chocolate',
      preco: 35, disponivel: true, allUnits: true,
      tamanhos: [
        { nome: 'Médio', preco: 35, disponivel: true, controlarEstoque: true },
        { nome: 'Grande', preco: 50, disponivel: false, controlarEstoque: true },
      ],
      estoquePorLoja: { u1: { 'p1|Médio': 3 } },
    },
    { id: 'p2', nome: 'Vencido', categoria: 'c1', preco: 20, disponivel: true, allUnits: true, validoAte: '2020-01-01' },
    { id: 'p3', nome: 'Outra loja', categoria: 'c1', preco: 25, disponivel: true, allUnits: false, unitIds: ['u2'] },
    { id: 'p4', nome: 'Esgotado', categoria: 'c1', preco: 22, disponivel: true, allUnits: true, controlarEstoque: true, estoquePorLoja: { u1: { p4: 0 } } },
    { id: 'p5', nome: 'Desativado com tamanhos', categoria: 'c1', preco: 30, disponivel: false, allUnits: true, tamanhos: [{ nome: 'Médio', preco: 30, disponivel: true }] },
  ];
  const promotions = [{ id: 'pr1', name: 'Semana do Bolo', active: true, discountType: 'percent', discountValue: 10, productIds: ['p1'] }];

  const filteredWithSoldOut = context.filterProductsForMenuPrint(products, { unitId: 'u1', includeSoldOut: true, today: '2026-12-31' });
  assert.deepEqual(Array.from(filteredWithSoldOut, (p) => p.id), ['p1', 'p4']);
  assert.deepEqual(Array.from(filteredWithSoldOut[0].tamanhos, (s) => s.nome), ['Médio']);

  const filteredOnlyInStock = context.filterProductsForMenuPrint(products, { unitId: 'u1', includeSoldOut: false, today: '2026-12-31' });
  assert.deepEqual(Array.from(filteredOnlyInStock, (p) => p.id), ['p1']);

  const printable = context.buildMenuPrintHtml({
    categories,
    products,
    unit: { id: 'u1', nome: 'Hauer', slug: 'hauer', address: 'Rua Teste, 100', whatsapp: '5541999998888' },
    promotions,
    options: { includePhotos: false, includeSoldOut: false, includePromotions: true, includeQr: true, today: '2026-12-31' },
    origin: 'https://la.bolaria.workers.dev',
    qrSvg: '<svg data-qr="1"></svg>',
  });
  assert.match(printable, /repeating-linear-gradient/);
  assert.match(printable, /BOLOS CASEIROS/);
  assert.match(printable, /com amor/);
  assert.match(printable, /class="cat-pill" style="background:#8B5A2B"/);
  assert.match(printable, /class="cat-col">Médio<\/span>/);
  assert.match(printable, /class="bottom-wave"/);
  assert.match(printable, /www\.labolaria\.com\.br/);
  assert.match(printable, /Cenoura &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(printable, /<script/);
  assert.match(printable, /<svg data-qr="1"><\/svg>/);
  assert.match(printable, /price-promo/);
  assert.doesNotMatch(printable, /Vazia/);

  // Mesmo com muitas categorias, mantém tudo em 1 única página A4 Retrato (2 colunas balanceadas, máx. 3 fotos sem box-shadow).
  const manyCats = Array.from({ length: 6 }, (_, i) => ({ id: `cat-${i}`, nome: `Cat ${i}` }));
  const manyProds = manyCats.flatMap((c, ci) => Array.from({ length: 8 }, (_, pi) => ({
    id: `pr-${ci}-${pi}`, nome: `Bolo ${ci}-${pi}`, categoria: c.id, preco: 25 + pi,
    disponivel: true, allUnits: true, imagem: `/media/foto-${ci}.webp`,
    selos: ci === 0 && pi === 0 ? ['oleaginosas', 'sem_leite'] : [],
  })));
  const singlePage = context.buildMenuPrintHtml({
    categories: manyCats,
    products: manyProds,
    unit: { id: 'u1', nome: 'Hauer', slug: 'hauer' },
    options: {
      includePhotos: true,
      includeQr: true,
      today: '2026-12-31',
      selectedPhotos: [
        { url: '/media/foto-a.webp', name: 'A' },
        { url: '/media/foto-b.webp', name: 'B' },
        { url: '/media/foto-c.webp', name: 'C' },
        { url: '/media/foto-d.webp', name: 'D' },
      ],
    },
    origin: 'https://la.bolaria.workers.dev',
  });
  assert.equal((singlePage.match(/<section class="sheet"/g) || []).length, 1);
  assert.equal((singlePage.match(/<figure class="photo-circle">/g) || []).length, 3);
  assert.match(singlePage, /columns-grid/);
  assert.match(singlePage, /allergen-strip/);
  assert.match(singlePage, /COM Oleaginosas/);
  assert.match(singlePage, /class="diet-icons"/);
  assert.doesNotMatch(singlePage, /\.photo-circle[^}]*box-shadow/);
  assert.match(singlePage, /https:\/\/la\.bolaria\.workers\.dev\/media\/foto-a\.webp/);
  assert.doesNotMatch(singlePage, /foto-d\.webp/);
});

test('I39: bag suggests available toppings when a cake is in the bag without a topping', () => {
  const html = readFileSync(new URL('../public/pages/cardapio.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../public/script/cardapio.js', import.meta.url), 'utf8');
  assert.match(html, /id="bag-upsell"/);
  assert.match(script, /function toppingUpsellCandidates\(/);
  assert.match(script, /Que tal uma cobertura\? 🍫/);
  assert.match(script, /data-dismiss-upsell/);
});

test('I40: scheduled orders for today are highlighted in Pending banner and Active cards', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /id="scheduled-today-banner"/);

  const listEl = { innerHTML: '' };
  const bannerEl = { innerHTML: '', classList: fakeClassList(['hidden']) };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (sel) => ({ '#orders-list': listEl, '#scheduled-today-banner': bannerEl })[sel] ?? null,
      querySelectorAll: () => [],
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  const today = context.brasiliaDateKey();
  const sample = [
    {
      id: 's1', unitId: 'u1', unitName: 'Hauer', number: '201', customerName: 'Carla',
      fulfillment: 'pickup', status: 'approved', progress: 'preparing', scheduledDate: today, scheduledLabel: 'qui 31/12 · 15:00',
      subtotalCents: 4000, discountCents: 0, deliveryFeeCents: null, items: [{ quantity: 1, name: 'Bolo Cenoura', lineTotalCents: 4000 }],
      createdAt: Date.now(), statusUpdatedAt: Date.now(),
    },
    {
      id: 's2', unitId: 'u1', unitName: 'Hauer', number: '202', customerName: 'Davi',
      fulfillment: 'pickup', status: 'approved', progress: 'preparing', scheduledDate: '2099-01-01', scheduledLabel: '01/01 · 10:00',
      subtotalCents: 4000, discountCents: 0, deliveryFeeCents: null, items: [{ quantity: 1, name: 'Bolo Fubá', lineTotalCents: 4000 }],
      createdAt: Date.now(), statusUpdatedAt: Date.now(),
    },
  ];
  const todayOnly = context.scheduledOrdersForToday(sample, today);
  assert.deepEqual([...todayOnly.map((o) => o.id)], ['s1']);

  context.__todayOnly = todayOnly;
  context.__sample0 = sample[0];
  vm.runInContext(`adminState.orderView = 'pending'; adminState.orders = []; adminState.scheduledToday = __todayOnly;`, context);
  context.renderOrders();
  assert.equal(bannerEl.classList.contains('hidden'), false);
  assert.match(bannerEl.innerHTML, /Encomendas para fazer hoje \(1\)/);
  assert.match(bannerEl.innerHTML, /Carla/);
  assert.match(bannerEl.innerHTML, /data-open-active-orders/);

  vm.runInContext(`adminState.orderView = 'active'; adminState.orders = [__sample0];`, context);
  context.renderOrders();
  assert.equal(bannerEl.classList.contains('hidden'), true);
  assert.match(listEl.innerHTML, /📅 Fazer hoje · 15:00/);
});

test('product image cropper: computes centered and zoomed crop rectangles and exposes WhatsApp-style controls', () => {
  const html = readFileSync(new URL('../public/pages/admin.html', import.meta.url), 'utf8');
  assert.match(html, /id="image-crop-stage"/);
  assert.match(html, /id="image-crop-zoom"/);
  assert.match(html, /id="image-crop-reset"/);

  const context = loadAdminScripts();
  // Imagem retangular 1200×800 sem zoom: corta um quadrado 800×800 centralizado (sx=200, sy=0).
  const centered = context.computeCropRect(1200, 800, { zoom: 1, x: 0, y: 0, stageSize: 200 });
  assert.equal(Math.round(centered.sx), 200);
  assert.equal(Math.round(centered.sy), 0);
  assert.equal(Math.round(centered.sw), 800);
  assert.equal(Math.round(centered.sh), 800);

  // Com zoom 2×, o recorte cai pela metade (400×400) e respeita limites mesmo com arraste exagerado.
  const zoomed = context.computeCropRect(1200, 800, { zoom: 2, x: 9999, y: -9999, stageSize: 200 });
  assert.equal(Math.round(zoomed.sw), 400);
  assert.equal(Math.round(zoomed.sh), 400);
  assert.equal(Math.round(zoomed.sx), 0);
  assert.equal(Math.round(zoomed.sy), 400);
});

test('manual store close button closes indefinitely until "Abrir loja" is clicked', async () => {
  const slot = { innerHTML: '' };
  const requests = [];
  const context = loadAdminScripts({
    CSS: { escape: (v) => String(v) },
    window: { LABOLARIA_API_URL: 'https://api.example.test', confirm: () => true },
    document: {
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: (sel) => (sel.includes('data-today-slot') ? [slot] : []),
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  context.adminRequest = async (path, opts) => {
    requests.push({ path, body: JSON.parse(opts.body) });
    const closed = JSON.parse(opts.body).closed;
    return { ok: true, today: '2027-01-01', status: closed ? 'manual-closed' : 'open', agenda: { manualClosed: closed, blockedDates: [], closedWeekdays: [] } };
  };
  vm.runInContext(`
    adminState.session = { role: 'admin' };
    adminState.units = [{ id: 'u1', nome: 'Hauer', agenda: { manualClosed: false, blockedDates: [], closedWeekdays: [] } }];
  `, context);
  assert.match(context.storeTodayHtml({ id: 'u1', nome: 'Hauer', agenda: { manualClosed: false } }), /⛔ Fechar loja/);

  const msgClose = await context.setUnitManualClosed('u1', true);
  assert.match(msgClose, /só volta a abrir quando você clicar em "Abrir loja"/);
  assert.equal(requests[0].path, '/api/admin/units/u1/manual-closed');
  assert.equal(requests[0].body.closed, true);
  assert.match(slot.innerHTML, /⛔ Fechada \(só reabre manualmente\)/);
  assert.match(slot.innerHTML, /🔓 Abrir loja/);

  const msgOpen = await context.setUnitManualClosed('u1', false);
  assert.match(msgOpen, /aberta novamente/);
  assert.equal(requests[1].body.closed, false);
  assert.match(slot.innerHTML, /⛔ Fechar loja/);
});

test('switch profile opens profile selection without logging out and returns to panel on back', async () => {
  const profilePanel = {
    innerHTML: '',
    hidden: true,
    classList: { toggle(cls, force) { if (cls === 'hidden') profilePanel.hidden = Boolean(force); } },
    querySelector: () => null,
    replaceChildren() { this.innerHTML = ''; },
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
  const adminPanel = { hidden: false, classList: { toggle(cls, force) { if (cls === 'hidden') adminPanel.hidden = Boolean(force); } } };
  const loginPanel = { hidden: true, classList: { toggle(cls, force) { if (cls === 'hidden') loginPanel.hidden = Boolean(force); } } };
  const elements = { '#profile-panel': profilePanel, '#admin-panel': adminPanel, '#login-panel': loginPanel };
  const requests = [];
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', addEventListener() {} },
    document: {
      addEventListener() {},
      querySelector: (selector) => elements[selector] ?? null,
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  context.setupProfileUi();
  context.adminRequest = async (path, opts) => {
    requests.push({ path, method: opts?.method });
    return {
      token: 'stage-token',
      stage: 'profile_select',
      email: 'loja@example.test',
      units: [{ id: 'u1', nome: 'Hauer', cashierEnabled: true }],
    };
  };
  vm.runInContext(`
    adminState.token = 'active-session-token';
    adminState.session = { role: 'admin' };
  `, context);

  await context.startProfileSwitch();
  assert.deepEqual(requests, [{ path: '/api/admin/switch-profile', method: 'POST' }]);
  assert.equal(profilePanel.hidden, false);
  assert.equal(adminPanel.hidden, true);
  assert.match(profilePanel.innerHTML, /Quem está acessando\?/);
  assert.match(profilePanel.innerHTML, /Voltar ao painel/);
  assert.equal(vm.runInContext('adminState.token', context), 'active-session-token', 'não desloga ao abrir seleção');

  // Clicar em "Voltar ao painel" retorna ao painel sem perder a sessão.
  profilePanel.listeners.click({ target: { closest: (sel) => (sel === '[data-profile-back]' ? {} : null) } });
  assert.equal(profilePanel.hidden, true);
  assert.equal(adminPanel.hidden, false);
  assert.equal(vm.runInContext('adminState.token', context), 'active-session-token');

  // Trocar de fato para outro perfil usa adminUrl('/api/admin/logout') para revogar o token antigo.
  const logoutCalls = [];
  context.fetch = async (url, opts) => { logoutCalls.push({ url, opts }); return { ok: true }; };
  context.loadSessionPanel = async () => {};
  await context.enterProfile({ token: 'new-cashier-token', role: 'cashier', unitId: 'u2' });
  assert.equal(vm.runInContext('adminState.token', context), 'new-cashier-token');
  assert.equal(logoutCalls.length, 1);
  assert.equal(logoutCalls[0].url, 'https://api.example.test/api/admin/logout');
  assert.equal(logoutCalls[0].opts.headers.Authorization, 'Bearer active-session-token');
});

test('catalog disabled-only filter shows fully disabled products and products with any disabled size', () => {
  const list = { innerHTML: '', querySelectorAll: () => [] };
  const count = { textContent: '' };
  const elements = { '#product-list': list, '#product-search-count': count };
  const context = loadAdminScripts({
    document: {
      addEventListener() {},
      querySelector: (selector) => elements[selector] ?? null,
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  vm.runInContext(`
    adminState.session = { role: 'admin' };
    adminState.units = [{ id: 'u1', nome: 'Hauer', estoque: {} }];
    adminState.categories = [{ id: 'bolos', nome: 'Bolos' }];
    adminState.products = [
      { id: 'p1', nome: 'Bolo Ativo', categoria: 'bolos', preco: 20, disponivel: true, todasLojas: true, lojas: ['u1'], tamanhos: [] },
      { id: 'p2', nome: 'Bolo Desativado', categoria: 'bolos', preco: 22, disponivel: false, todasLojas: true, lojas: ['u1'], tamanhos: [] },
      { id: 'p3', nome: 'Bolo Tamanho Off', categoria: 'bolos', preco: 25, disponivel: true, todasLojas: true, lojas: ['u1'], tamanhos: [
        { id: 's1', nome: 'Baby', preco: 25, disponivel: false },
        { id: 's2', nome: 'Médio', preco: 30, disponivel: true },
      ] },
    ];
    adminState.productDisabledOnly = true;
  `, context);

  context.renderProductList();
  assert.match(list.innerHTML, /Bolo Desativado/);
  assert.match(list.innerHTML, /Bolo Tamanho Off/);
  assert.doesNotMatch(list.innerHTML, /Bolo Ativo/);
  assert.match(count.textContent, /^2 de 3 produtos/);

  // Sem nenhum desativado, mostra mensagem específica.
  vm.runInContext(`
    adminState.products = [adminState.products[0]];
  `, context);
  context.renderProductList();
  assert.match(list.innerHTML, /Nenhum produto desativado\./);
});

test('I42: menu print PDF includes export date in bottom-right corner', () => {
  const context = loadAdminScripts({
    window: { LABOLARIA_API_URL: 'https://api.example.test', location: { origin: 'https://la.bolaria.workers.dev' } },
    document: {
      addEventListener() {},
      createElement: () => ({
        set textContent(v) { this.innerHTML = String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); },
      }),
    },
  });
  const html = context.buildMenuPrintHtml({
    unit: { id: 'u1', nome: 'Hauer', slug: 'hauer' },
    categories: [{ id: 'bolos', nome: 'Bolos', cor: '#688048' }],
    products: [{ id: 'p1', nome: 'Cenoura', categoria: 'bolos', preco: 26, disponivel: true, tamanhos: [] }],
    promotions: [],
  });
  assert.match(html, /class="bottom-wave__date">Atualizado em \d{2}\/\d{2}\/\d{4}<\/span>/);
});
