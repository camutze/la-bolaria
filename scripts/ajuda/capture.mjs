// Capturas da Ajuda: cada cena abre o site local, faz o que precisa e grava public/ajuda/<cena>.webp.
// Depois, atualiza em public/pages/ajuda.html:
//   - width/height de cada <img src="/ajuda/<cena>.webp"> (a página não pula ao carregar);
//   - a posição (em %) dos marcadores <span class="pin" data-shot="<cena>" data-pin="N" style="…">;
//   - o texto dos balões <div class="bubble" data-message="<nome>">…</div> com as mensagens reais.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { launchBrowser } from './cdp.mjs';

const OUTPUT = new URL('../../public/ajuda/', import.meta.url);
// Rascunho fora de public/: o wrangler dev reinicia a cada arquivo novo em public/, no meio das cenas.
const DRAFT = new URL('../../.wrangler/ajuda-state/shots/', import.meta.url);
const HELP_PAGE = new URL('../../public/pages/ajuda.html', import.meta.url);
const PHONE = { width: 390, height: 844, scale: 2, mobile: true };
const DESKTOP = { width: 1280, height: 800, scale: 1.5, mobile: false };

// Cenas. setup(page, ctx) prepara a tela; clip é um seletor (o recorte é o elemento, com `pad` de
// folga), 'viewport', um retângulo ou uma função (page) => retângulo; pins são os marcadores, na
// borda esquerda do elemento indicado. teardown(page, ctx), opcional, desfaz o que a cena mudou.
export function scenes({ base, token, info }) {
  const { orders, unitId } = info;
  // API do painel, direto do Node (para preparar uma cena sem clicar em tudo).
  const api = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(new URL(path, base), {
      method,
      headers: { Authorization: `Bearer ${token}`, Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data.error || ''}`);
    return data;
  };
  // Retângulo que vai do topo de um elemento ao fim de outro (largura do primeiro).
  const span = (fromSelector, toSelector, pad = 0) => async (page) => {
    const from = await page.rect(fromSelector);
    const to = await page.rect(toSelector);
    if (!from || !to) throw new Error(`recorte não encontrado (${from ? toSelector : fromSelector})`);
    return { x: from.x - pad, y: from.y - pad, width: from.width + pad * 2, height: to.y + to.height - from.y + pad * 2 };
  };
  const openTab = async (page, tab) => {
    await page.goto(`${base}/pages/privacidade`, { settle: 100 });
    await page.evaluate(`localStorage.setItem('labolaria-admin-token', ${JSON.stringify(token)}); true`);
    await page.goto(`${base}/pages/admin#${tab}`);
    await page.waitFor('#admin-panel:not(.hidden)');
    await page.evaluate('typeof hideStandby === "function" && hideStandby(); true');
    await page.sleep(1200);
  };
  const scrollTo = (page, selector, offset = 80) => page.evaluate(`(() => {
    document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' });
    scrollBy(0, -${offset});
    return true;
  })()`);
  // Na tela, o endereço local vira o de produção (como no texto das mensagens).
  const showPublicOrigin = (page) => page.evaluate(`(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeValue.includes(location.origin)) node.nodeValue = node.nodeValue.split(location.origin).join('https://la.bolaria.workers.dev');
    }
    return true;
  })()`);
  const menuUrl = `${base}/pages/cardapio?unidade=${unitId}`;
  // Sacola de exemplo no cardápio: um bolo em promoção e uma broa, já com o nome e o WhatsApp.
  const fillBag = (page) => page.evaluate(`(() => {
    const find = (name) => bolos.find((bolo) => bolo.nome === name);
    const key = (bolo) => bolo.tamanhos?.length ? bolo.id + '|' + (bolo.tamanhos.find((size) => size.nome === 'Médio') || bolo.tamanhos[0]).id : bolo.id;
    state.sacola = { [key(find('Bolo de Cenoura'))]: 1, [key(find('Broa Mineira (Milho, Coco e Queijo)'))]: 2 };
    saveBag();
    renderBag();
    openBag();
    document.querySelector('#customer-name').value = 'Ana Exemplo';
    document.querySelector('#customer-phone').value = '(41) 90000-0001';
    return true;
  })()`);
  const row = (order) => `[data-order-row="${order.id}"]`;
  const openPanel = async (page, view = 'pending', { aprovar } = {}) => {
    // Outra página do mesmo site para gravar o login: ir de /pages/admin para /pages/admin#pedidos
    // não recarrega a página (só muda o #), e o evento de carregamento não viria.
    await page.goto(`${base}/pages/privacidade`, { settle: 100 });
    await page.evaluate(`localStorage.setItem('labolaria-admin-token', ${JSON.stringify(token)}); localStorage.setItem('labolaria-order-sort', 'newest'); true`);
    await page.goto(`${base}/pages/admin${aprovar ? `?aprovar=${aprovar}` : ''}#pedidos`);
    await page.waitFor('#admin-panel:not(.hidden)');
    await page.evaluate('typeof hideStandby === "function" && hideStandby(); true');
    // Espera a primeira lista carregar antes de trocar de lista (senão ela volta para Pendentes).
    await page.waitUntil("document.querySelector('#orders-list [data-order-row], #orders-list p')");
    if (view !== 'pending') {
      // Direto, sem clique: o painel ignora o primeiro clique depois de fechar a tela de espera.
      await page.evaluate(`refreshOrders('${view}').then(() => true)`);
      await page.waitUntil(`adminState.orderView === '${view}' && document.querySelector('[data-order-view="${view}"]').getAttribute('aria-pressed') === 'true'`);
    }
    await page.sleep(900);
  };

  return [
    // ── Primeiros passos ─────────────────────────────────────────────
    {
      name: 'login',
      device: PHONE,
      async setup(page) {
        await page.goto(`${base}/pages/privacidade`, { settle: 100 });
        await page.evaluate("localStorage.clear(); true");
        await page.goto(`${base}/pages/admin`, { settle: 2500 });
        await page.waitFor('#login-panel:not(.hidden)');
      },
      clip: { x: 0, y: 0, width: 390, height: 470 },
      pins: [{ n: 1, selector: '#google-signin-button' }],
    },
    {
      name: 'perfis-do-painel',
      device: PHONE,
      async setup(page) {
        await page.goto(`${base}/pages/privacidade`, { settle: 100 });
        await page.evaluate('localStorage.clear(); true');
        await page.goto(`${base}/pages/admin`);
        await page.waitFor('#login-panel:not(.hidden)');
        // Mostra somente a tela; este marcador não é uma credencial e não é enviado a nenhuma API.
        await page.evaluate(`renderProfileChallenge({
          token: 'ilustracao-local', stage: 'profile_select',
          units: [{ nome: 'Exemplo', cashierEnabled: true }],
        }); true`);
        await page.waitFor('#profile-panel:not(.hidden) [data-cashier-profile]');
      },
      clip: '#profile-panel',
      pad: 6,
      pins: [],
    },
    {
      // No monitor da loja: os pedidos em letra grande (I22).
      name: 'tela-de-espera',
      device: DESKTOP,
      async setup(page) {
        await page.goto(`${base}/pages/privacidade`, { settle: 100 });
        await page.evaluate(`localStorage.setItem('labolaria-admin-token', ${JSON.stringify(token)}); true`);
        await page.goto(`${base}/pages/admin`);
        await page.waitFor('#standby:not(.hidden)');
        await page.waitFor('#standby-board:not([hidden])');
        await page.sleep(800);
      },
      clip: 'viewport',
      pins: [],
    },
    {
      name: 'painel-abas',
      device: DESKTOP,
      async setup(page) { await openPanel(page); },
      clip: { x: 0, y: 0, width: 1280, height: 520 },
      pins: [
        { n: 1, selector: 'nav[aria-label="Seções do painel"]' },
        { n: 2, selector: '#order-filters' },
        { n: 3, selector: '#refresh-orders' },
        { n: 4, selector: '#help-link' },
      ],
    },

    // ── Do pedido à entrega ──────────────────────────────────────────
    {
      name: 'pedido-pendente',
      device: PHONE,
      async setup(page) {
        await openPanel(page);
        await page.evaluate(`document.querySelector('${row(orders.pendingDelivery)}').scrollIntoView({ block: 'start' }); scrollBy(0, -80); true`);
        await page.sleep(400);
      },
      clip: row(orders.pendingDelivery),
      pad: 10,
      pins: [
        { n: 1, selector: `${row(orders.pendingDelivery)} [data-delivery-fee]` },
        { n: 2, selector: `${row(orders.pendingDelivery)} [data-notify]:not([data-free-delivery])` },
        { n: 3, selector: `${row(orders.pendingDelivery)} [data-order-action="approve"]:not([data-notify])` },
        { n: 4, selector: `${row(orders.pendingDelivery)} [data-free-delivery]` },
        { n: 5, selector: `${row(orders.pendingDelivery)} [data-reject-reason]` },
        { n: 6, selector: `${row(orders.pendingDelivery)} [data-order-action="reject"]:not([data-reject-reason])` },
      ],
    },
    {
      // Aprova o pedido de verdade (no banco local) e mostra a mensagem de aprovação.
      name: 'mensagem-aprovacao',
      device: PHONE,
      async setup(page, ctx) {
        await openPanel(page);
        await page.evaluate(`(() => {
          const card = document.querySelector('${row(orders.pendingDelivery)}');
          card.querySelector('[data-delivery-fee]').value = '8.00';
          // "Só aprovar": a captura não abre a aba do WhatsApp.
          card.querySelector('[data-order-action="approve"]:not([data-notify])').click();
          return true;
        })()`);
        // A confirmação é a janela do painel (#action-confirm), não o confirm() do navegador.
        await page.waitFor('#action-confirm[open]');
        await page.evaluate(`document.querySelector('[data-action-confirm="ok"]').click(); true`);
        await page.waitFor(`[data-order-details="${orders.pendingDelivery.id}"]`);
        await page.evaluate(`(() => {
          const details = document.querySelector('[data-order-details="${orders.pendingDelivery.id}"]');
          details.open = true;
          details.scrollIntoView({ block: 'start' });
          scrollBy(0, -80);
          return true;
        })()`);
        await page.sleep(500);
        ctx.messages.aprovacao = await page.evaluate(`document.querySelector('[data-order-details="${orders.pendingDelivery.id}"] [data-order-message]').value`);
        // Exemplo da mensagem de recusa com o mesmo pedido (só o texto; o pedido continua aprovado).
        ctx.messages.recusa = await page.evaluate(`buildOrderRejectionMessage({ ...adminState.orders.find((order) => order.id === '${orders.pendingDelivery.id}'), rejectionReason: 'Fora da área de entrega' })`);
      },
      clip: `[data-order-details="${orders.pendingDelivery.id}"]`,
      pad: 8,
      pins: [
        { n: 1, selector: `[data-order-details="${orders.pendingDelivery.id}"] a[href*="api.whatsapp.com"]` },
        { n: 2, selector: `[data-order-details="${orders.pendingDelivery.id}"] [data-copy-order-message]` },
        { n: 3, selector: `[data-order-details="${orders.pendingDelivery.id}"] a[href*="/r/"]` },
      ],
    },
    {
      name: 'em-andamento',
      device: PHONE,
      async setup(page) {
        await openPanel(page, 'active');
        await page.waitFor(`${row(orders.pendingDelivery)} [data-progress-panel]`);
        await page.evaluate(`document.querySelector('${row(orders.pendingDelivery)} [data-progress-panel]').scrollIntoView({ block: 'center' }); true`);
        await page.sleep(400);
      },
      clip: `${row(orders.pendingDelivery)} [data-progress-panel]`,
      pad: 10,
      pins: [
        { n: 1, selector: `${row(orders.pendingDelivery)} [data-order-progress="preparing"]` },
        { n: 2, selector: `${row(orders.pendingDelivery)} [data-order-progress="out_for_delivery"]` },
      ],
    },
    {
      name: 'saiu-para-entrega',
      device: PHONE,
      async setup(page, ctx) {
        await openPanel(page, 'active');
        await page.waitFor(`${row(orders.outForDelivery)} [data-progress-panel]`);
        await page.evaluate(`document.querySelector('${row(orders.outForDelivery)}').scrollIntoView({ block: 'start' }); scrollBy(0, -80); true`);
        await page.sleep(400);
        const href = await page.evaluate(`document.querySelector('${row(orders.outForDelivery)} [data-progress-panel] a[href*="api.whatsapp.com"]').href`);
        ctx.messages.etapa = new URL(href).searchParams.get('text');
      },
      clip: `${row(orders.outForDelivery)} [data-progress-panel]`,
      pad: 10,
      pins: [
        { n: 1, selector: `${row(orders.outForDelivery)} [data-order-progress="delivered"]` },
        { n: 2, selector: `${row(orders.outForDelivery)} [data-progress-timer]` },
        { n: 3, selector: `${row(orders.outForDelivery)} [data-progress-panel] a[href*="api.whatsapp.com"]` },
      ],
    },
    {
      name: 'cliente-acompanha',
      device: PHONE,
      async setup(page) {
        await page.goto(`${base}/p/${orders.outForDelivery.publicCode}`, { settle: 1500 });
        await page.waitFor('#state-order:not([hidden])');
      },
      clip: 'viewport',
      pins: [{ n: 1, selector: '.step--current .dot' }],
    },
    // ── O que o cliente vê ───────────────────────────────────────────
    {
      name: 'cliente-linktree',
      device: PHONE,
      async setup(page) {
        await page.goto(`${base}/exemplo`, { settle: 1500 });
        await page.waitFor('#links a');
      },
      clip: 'viewport',
      pins: [{ n: 1, selector: '#links a[href*="cardapio"]' }],
    },
    {
      name: 'cliente-cardapio',
      device: PHONE,
      async setup(page) {
        await page.goto(menuUrl, { settle: 1500 });
        await page.waitFor('#grid article');
        await page.sleep(800);
      },
      clip: 'viewport',
      pins: [
        { n: 1, selector: '#promo-strip' },
        { n: 2, selector: '#search' },
        { n: 3, selector: '#chips' },
      ],
    },
    {
      name: 'cliente-sacola',
      device: PHONE,
      async setup(page) {
        await page.goto(menuUrl, { settle: 1000 });
        await page.waitFor('#grid article');
        await fillBag(page);
        await page.sleep(900);
      },
      clip: 'viewport',
      pins: [
        { n: 1, selector: '#bag-list > :first-child' },
        { n: 2, selector: '#bag-fulfillment' },
        { n: 3, selector: '#bag-when' },
      ],
    },
    {
      name: 'cliente-enviar',
      device: PHONE,
      async setup(page) {
        await page.goto(menuUrl, { settle: 1000 });
        await page.waitFor('#grid article');
        await fillBag(page);
        await page.sleep(700);
        await page.evaluate(`document.querySelector('#bag-send').scrollIntoView({ block: 'end' }); true`);
        await page.sleep(300);
      },
      clip: 'viewport',
      pins: [
        { n: 1, selector: '#customer-phone' },
        { n: 2, selector: '#coupon-entry' },
        { n: 3, selector: '#bag-send' },
      ],
    },
    {
      // Fecha a loja hoje (só no banco local), mostra o aviso do cardápio e volta a agenda ao normal.
      name: 'cliente-fechado',
      device: PHONE,
      async setup(page, ctx) {
        const { agenda } = await api(`/api/admin/units/${unitId}/agenda`);
        ctx.savedAgenda = agenda;
        const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
        await api(`/api/admin/units/${unitId}/agenda`, { method: 'PUT', body: { ...agenda, closedWeekdays: [today] } });
        // Sacola vazia: a barra "itens no pedido" cobriria o aviso.
        await page.goto(`${base}/pages/privacidade`, { settle: 100 });
        await page.evaluate('localStorage.clear(); true');
        await page.goto(menuUrl, { settle: 1500 });
        await page.waitFor('#unit-closed-banner:not(.hidden)');
        await page.evaluate(`document.querySelector('#unit-closed-banner').scrollIntoView({ block: 'end' }); scrollBy(0, 24); true`);
        await page.sleep(800);
      },
      async teardown(page, ctx) {
        await api(`/api/admin/units/${unitId}/agenda`, { method: 'PUT', body: ctx.savedAgenda });
      },
      clip: 'viewport',
      pins: [
        { n: 1, selector: '#unit-closed-badge' },
        { n: 2, selector: '#unit-closed-banner' },
        { n: 3, selector: '#unit-closed-action' },
      ],
    },

    // ── Encomendas ───────────────────────────────────────────────────
    {
      name: 'cliente-agendar',
      device: PHONE,
      async setup(page) {
        // Torta sob encomenda? Não precisa: o cliente escolhe "Agendar" e a agenda abre.
        await page.goto(menuUrl, { settle: 1000 });
        await page.waitFor('#grid article');
        await fillBag(page);
        await page.evaluate(`(() => {
          const radio = document.querySelector('#bag-when input[value="scheduled"]');
          radio.checked = true;
          radio.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
        await page.waitFor('[data-schedule-day]');
        await page.evaluate(`document.querySelectorAll('[data-schedule-day]')[1].click(); true`);
        await page.waitFor('[data-schedule-slot]:not([disabled])');
        await page.evaluate(`document.querySelector('[data-schedule-slot]:not([disabled])').click(); true`);
        await page.sleep(500);
        await page.evaluate(`document.querySelector('#bag-when').scrollIntoView({ block: 'center' }); true`);
        await page.sleep(300);
      },
      clip: span('#bag-when', '#bag-schedule', 12),
      pins: [
        { n: 1, selector: '#bag-when label:nth-of-type(2)' },
        { n: 2, selector: '[data-schedule-day][aria-checked="true"]' },
        { n: 3, selector: '[data-schedule-slot][aria-checked="true"]' },
      ],
    },
    {
      name: 'agendados',
      device: PHONE,
      async setup(page) {
        await openPanel(page, 'scheduled');
        await page.waitFor(row(orders.scheduled));
        await scrollTo(page, row(orders.scheduled));
        await page.sleep(400);
      },
      clip: row(orders.scheduled),
      pad: 10,
      pins: [
        { n: 1, selector: `${row(orders.scheduled)} .bg-bolaria-creamWarm` },
        { n: 2, selector: `${row(orders.scheduled)} a[href*="calendar.google.com"]` },
      ],
    },

    // ── Fechar o caixa ───────────────────────────────────────────────
    {
      name: 'fechar-caixa',
      device: DESKTOP,
      async setup(page) { await openPanel(page); },
      clip: span('section[aria-labelledby="orders-heading"]', '#order-filters', 12),
      pins: [{ n: 1, selector: '#close-register' }],
    },

    // "Fechar a loja hoje" (I15), na aba Pedidos.
    {
      name: 'loja-fechar-hoje',
      device: DESKTOP,
      async setup(page) {
        await openPanel(page);
        await page.waitFor('#store-today [data-close-today]');
      },
      clip: '#store-today > div',
      pad: 8,
      pins: [],
    },

    // ── Cardápio ─────────────────────────────────────────────────────
    {
      name: 'produto-lista',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cardapio');
        await page.waitFor('[data-product-row]');
        // Exemplo da Ajuda (só no banco local): o Médio do primeiro produto com 4 e o Grande esgotado.
        await page.evaluate(`(async () => {
          const product = adminState.products.find((item) => (item.tamanhos || []).length >= 3);
          const [, medio, grande] = product.tamanhos;
          for (const size of [medio, grande]) {
            await adminRequest('/api/admin/products/' + product.id + '/stock-flags', { method: 'PATCH', body: JSON.stringify({ variantId: size.id, controlaEstoque: true }) });
          }
          await adminRequest('/api/admin/stock', { method: 'PUT', body: JSON.stringify({ unitId: adminState.units[0].id, items: [
            { productId: product.id, variantId: medio.id, quantity: 4 }, { productId: product.id, variantId: grande.id, quantity: 0 },
          ] }) });
          adminState.productQuery = product.nome;
          await refreshMenu();
          return true;
        })()`);
        await page.waitFor('#product-list [data-stock-input]');
        await scrollTo(page, '#product-list', 140);
        await page.sleep(400);
      },
      clip: span('#product-list [data-product-row]:nth-child(1)', '#product-list [data-product-row]:nth-child(1)', 6),
      pins: [
        { n: 1, selector: '#product-list [data-product-row]:nth-child(1) [data-edit-product]' },
        { n: 2, selector: '#product-list [data-product-row]:nth-child(1) [data-stock-input]' },
        { n: 3, selector: '#product-list [data-product-row]:nth-child(1) .stock-out' },
        { n: 4, selector: '#product-list [data-product-row]:nth-child(1) .stock-line:not(.stock-line--whole) [data-stock-flag="untracked"]' },
        { n: 5, selector: '#product-list [data-product-row]:nth-child(1) .stock-line--whole [data-stock-flag="scheduled"]' },
        { n: 6, selector: '#product-list [data-product-row]:nth-child(1) .stock-line--whole [data-stock-flag="off"]' },
      ],
    },
    {
      name: 'produto-form',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cardapio');
        await page.waitFor('[data-product-row]');
        await page.evaluate(`(() => {
          const product = adminState.products.find((item) => item.nome === 'Bolo de Cenoura');
          document.querySelector('[data-edit-product="' + product.id + '"]').click();
          // Exemplo da Ajuda: o Grande somente agendado (nada é salvo).
          const grande = [...document.querySelectorAll('#size-rows [data-size-row]')]
            .find((row) => row.querySelector('[data-size-name]').value === 'Grande');
          const box = grande?.querySelector('[data-size-scheduled]');
          if (box) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
          return true;
        })()`);
        await page.sleep(600);
        // Abaixo da barra de abas, que fica presa no topo.
        await scrollTo(page, '#product-form-title', 140);
        await page.sleep(300);
      },
      clip: async (page) => {
        const box = await page.rect('#product-form');
        const title = await page.rect('#product-form-title');
        return { x: box.x - 24, y: title.y - 20, width: box.width + 48, height: box.y + box.height - title.y + 44 };
      },
      pins: [
        { n: 1, selector: '#product-form [name="nome"]' },
        { n: 2, selector: '#size-rows' },
        { n: 3, selector: '#product-form [name="image"]' },
        { n: 4, selector: '#product-form [name="sobEncomenda"]' },
        { n: 5, selector: '#product-form button:not([type])' },
      ],
    },
    {
      name: 'escolher-icone',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cardapio');
        await page.evaluate("document.querySelector('#category-icon').click(); true");
        await page.waitFor('#icon-picker[open] [data-pick-icon="cake"] svg');
      },
      clip: '#icon-picker',
      pins: [],
    },
    // ── Cupons e promoções ───────────────────────────────────────────
    {
      name: 'cupom-form',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cupons');
        await page.evaluate(`(() => {
          const form = document.querySelector('#coupon-form');
          form.querySelector('[name="code"]').value = 'PRIMEIRA';
          form.querySelector('[name="description"]').value = 'Clientes do Instagram';
          form.querySelector('[name="discountValue"]').value = '15';
          form.querySelector('[name="expiresByUses"]').checked = true;
          form.querySelector('[name="maxUses"]').disabled = false;
          form.querySelector('[name="maxUses"]').value = '50';
          form.dispatchEvent(new Event('input', { bubbles: true }));
          updateCouponForm(form);
          return true;
        })()`);
        await scrollTo(page, '#coupon-form-heading', 30);
        await page.sleep(400);
      },
      clip: 'section[aria-labelledby="coupon-form-heading"]',
      pad: 4,
      pins: [
        { n: 1, selector: '#coupon-form [name="code"]' },
        { n: 2, selector: '#coupon-form [name="discountType"][value="percent"] + span, #coupon-form label:has([name="discountType"])' },
        { n: 3, selector: '#coupon-form [name="unitId"]' },
        { n: 4, selector: '#coupon-form [name="expiresByDate"]' },
        { n: 5, selector: '#coupon-submit' },
        { n: 6, selector: '#coupon-preview' },
      ],
    },
    {
      name: 'cupom-lista',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cupons');
        await page.waitFor('#coupon-list [data-coupon]');
        await scrollTo(page, '#coupon-list', 40);
        await page.sleep(400);
      },
      clip: '#coupon-list [data-coupon]',
      pad: 6,
      pins: [
        { n: 1, selector: '#coupon-list [data-coupon-copy]' },
        { n: 2, selector: '#coupon-list [data-coupon-link]' },
        { n: 3, selector: '#coupon-list [data-coupon-toggle]' },
      ],
    },
    {
      name: 'promocao-form',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'cupons');
        await page.evaluate(`(() => {
          document.querySelector('[data-discount-view="descontos"]').click();
          const form = document.querySelector('#promotion-form');
          form.querySelector('[name="name"]').value = 'Terça do Pudim';
          form.querySelector('[name="discountValue"]').value = '20';
          const scope = form.querySelector('[name="scope"][value="products"]');
          scope.checked = true;
          scope.dispatchEvent(new Event('change', { bubbles: true }));
          for (const day of form.querySelectorAll('[name="weekdays"]')) day.checked = day.value === '2';
          const search = document.querySelector('#promotion-product-search');
          search.value = 'pudim';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        await page.sleep(300);
        await page.evaluate(`(() => {
          const box = document.querySelector('#promotion-product-list input[type="checkbox"]');
          box.checked = true;
          box.dispatchEvent(new Event('change', { bubbles: true }));
          const form = document.querySelector('#promotion-form');
          form.dispatchEvent(new Event('input', { bubbles: true }));
          updatePromotionForm(form);
          return true;
        })()`);
        await scrollTo(page, '#promotion-form-heading', 30);
        await page.sleep(400);
      },
      clip: 'section[aria-labelledby="promotion-form-heading"]',
      pad: 4,
      pins: [
        { n: 1, selector: '#promotion-form [name="discountValue"]' },
        { n: 2, selector: '#promotion-form [name="scope"][value="products"] + span' },
        { n: 3, selector: '#promotion-product-list' },
        { n: 4, selector: '#promotion-form [name="weekdays"][value="0"] + span, #promotion-form label:has([name="weekdays"])' },
        { n: 5, selector: '#promotion-preview' },
        { n: 6, selector: '#promotion-submit' },
      ],
    },

    // ── Lojas ────────────────────────────────────────────────────────
    {
      name: 'loja-criar',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'lojas');
        await page.evaluate(`(() => {
          document.querySelector('#new-unit').click();
          const form = document.querySelector('#create-unit-form');
          form.querySelector('[name="nome"]').value = 'São José';
          const slug = form.querySelector('[name="slug"]');
          slug.value = 'sao-jose';
          slug.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        await showPublicOrigin(page);
        await scrollTo(page, '#create-unit-form', 120);
        await page.sleep(300);
      },
      clip: '#create-unit-form',
      pad: 8,
      pins: [
        { n: 1, selector: '#create-unit-form [name="nome"]' },
        { n: 2, selector: '#create-unit-form [name="slug"]' },
        { n: 3, selector: '#create-unit-form [type="submit"]' },
      ],
    },
    {
      name: 'loja-links',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'lojas');
        await page.waitFor('[data-unit-form]');
        await showPublicOrigin(page);
        await scrollTo(page, '[data-unit-form]', 120);
        // O botão do iFood aberto para editar, com Salvar e Cancelar. O recorte passa da
        // altura da janela: as abas presas no topo apareceriam no meio dele.
        await page.evaluate(`(() => {
          document.querySelector('nav[aria-label="Seções do painel"]').style.visibility = 'hidden';
          const input = document.querySelector('[data-unit-form] [name="ifoodUrl"]');
          input.focus();
          input.value = 'https://www.ifood.com.br/delivery/curitiba-pr/la-bolaria-exemplo';
          input.blur();
          return true;
        })()`);
        await page.sleep(300);
      },
      clip: async (page) => {
        const form = await page.rect('[data-unit-form]');
        const row = await page.rect('[data-unit-form] [data-link-key="ifood"]');
        return { x: form.x - 10, y: form.y - 10, width: form.width + 20, height: row.y + row.height - form.y + 20 };
      },
      pins: [
        { n: 1, selector: '[data-unit-form] [type="submit"]' },
        { n: 2, selector: '[data-unit-form] [name="whatsapp"]' },
        { n: 3, selector: '[data-unit-form] [data-link-save]' },
        { n: 4, selector: '[data-unit-form] [data-link-key="ifood"] [data-move-link="up"]' },
      ],
    },
    {
      name: 'loja-agenda',
      device: PHONE,
      async setup(page) {
        await openTab(page, 'lojas');
        await page.waitFor('[data-unit-agenda]');
        await page.evaluate(`(() => {
          const details = document.querySelector('[data-unit-agenda]');
          details.open = true;
          details.dispatchEvent(new Event('toggle'));
          return true;
        })()`);
        await page.waitFor('[data-unit-agenda-form] [name="enabled"]');
        await scrollTo(page, '[data-unit-agenda]', 20);
        await page.sleep(400);
      },
      clip: '[data-unit-agenda]',
      pad: 8,
      pins: [
        { n: 1, selector: '[data-unit-agenda-form] [name="enabled"]' },
        { n: 2, selector: '[data-unit-agenda-form] [data-open-weekday="0"]' },
        { n: 3, selector: '[data-unit-agenda-form] [data-agenda-slots]' },
        { n: 4, selector: '[data-unit-agenda-form] [data-blocked-date-input]' },
        { n: 5, selector: '[data-unit-agenda-form] [type="submit"]' },
      ],
    },
    {
      // O Google não é conectado no ambiente local: o cartão é desenhado com um estado de exemplo.
      name: 'google-conectar',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'lojas');
        await page.evaluate(`adminState.google = { configured: true, connected: false }; renderGoogleCard(); true`);
        await scrollTo(page, '#google-heading', 40);
        await page.sleep(300);
      },
      clip: 'section[aria-labelledby="google-heading"]',
      pad: 4,
      pins: [{ n: 1, selector: '#google-card [data-google-connect]' }],
    },
    {
      name: 'google-conectado',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'lojas');
        await page.evaluate(`(() => {
          adminState.google = {
            configured: true, connected: true, email: 'loja.exemplo@gmail.com', drive: true, calendar: true,
            calendarEnabled: true, driveWeekdays: [1, 4], driveFolderUrl: 'https://drive.google.com/',
            lastBackupAt: Date.now() - 26 * 3600000, lastBackupName: 'la-bolaria-dados-exemplo.json',
          };
          renderGoogleCard();
          return true;
        })()`);
        await scrollTo(page, '#google-heading', 40);
        await page.sleep(300);
      },
      clip: 'section[aria-labelledby="google-heading"]',
      pad: 4,
      pins: [
        { n: 1, selector: '#google-card [data-google-calendar]' },
        { n: 2, selector: '#google-card [data-google-day="1"] + span' },
        { n: 3, selector: '#google-card [data-google-backup-now]' },
      ],
    },
    {
      // Aba Vendas com o Google Planilhas: o Google não conecta no ambiente local, então a conexão
      // e as duas planilhas são um estado de exemplo (nada é enviado).
      name: 'vendas-google',
      device: DESKTOP,
      async setup(page) {
        await openTab(page, 'vendas');
        await page.waitFor('#sales-ranking li');
        await page.sleep(800); // o painel busca o estado das planilhas depois do relatório
        await page.evaluate(`(() => {
          const now = Date.now();
          adminState.google = { configured: true, connected: true, drive: true, calendar: true, tokenError: null };
          adminState.salesSheets = {
            current: { url: 'https://docs.google.com/', label: adminState.salesReport.label, unitName: 'Todas as lojas', syncedAt: now - 5 * 60000 },
            previous: { url: 'https://docs.google.com/', label: 'novembro de 2026', unitName: 'Exemplo', syncedAt: now - 3 * 86400000 },
          };
          renderSalesSheets();
          return true;
        })()`);
        await scrollTo(page, '#sales-download', 260);
        await page.sleep(300);
      },
      clip: async (page) => {
        const buttons = await page.rect('#sales-download');
        const box = await page.rect('#sales-sheets');
        return { x: box.x - 10, y: buttons.y - 10, width: box.width + 20, height: box.y + box.height - buttons.y + 20 };
      },
      pins: [
        { n: 1, selector: '#sales-sheets-sync' },
        { n: 2, selector: '#sales-sheets-open' },
        { n: 3, selector: '#sales-sheets-swap' },
      ],
    },
  ];
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Texto do WhatsApp em HTML: *negrito*, ~riscado~ e links visíveis; linhas viram <br>. */
export function whatsappToHtml(text) {
  return escapeHtml(text)
    .split('\n')
    .map((line) => line
      .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
      .replace(/~([^~\n]+)~/g, '<s>$1</s>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<u>$1</u>'))
    .join('<br>');
}

/** Troca o endereço local pelo de produção no texto das mensagens (os links são de exemplo). */
function publicText(text, base) {
  return text.split(base).join('https://la.bolaria.workers.dev');
}

export async function capture({ base, token, info, only = [] }) {
  rmSync(DRAFT, { recursive: true, force: true });
  mkdirSync(DRAFT, { recursive: true });
  const ctx = { messages: {} };
  const results = {};
  const browser = await launchBrowser();
  const { page } = browser;
  try {
    for (const scene of scenes({ base, token, info })) {
      // As cenas dependem umas das outras (uma aprova o pedido que a seguinte mostra): com --only,
      // todas rodam, e só as escolhidas são gravadas.
      const skip = Boolean(scene.name && only.length && !only.includes(scene.name));
      await page.viewport(scene.device);
      try {
        await scene.setup(page, ctx);
      } catch (error) {
        // Para investigar: a tela e o estado do painel no momento da falha.
        writeFileSync(new URL(`erro-${scene.name || 'texto'}.webp`, DRAFT), await page.screenshot().catch(() => Buffer.alloc(0)));
        const state = await page.evaluate(`typeof adminState === 'object' ? JSON.stringify({ view: adminState.orderView, orders: adminState.orders.map((order) => [order.id.slice(0, 8), order.status, order.progress]) }) : location.href`).catch(() => '');
        throw new Error(`Cena ${scene.name}: ${error.message}\n${state}\nTela: .wrangler/ajuda-state/shots/erro-${scene.name || 'texto'}.webp`);
      }
      if (!scene.name || skip) {
        if (scene.teardown) await scene.teardown(page, ctx);
        continue;
      }

      let clip;
      if (scene.clip === 'viewport') {
        const scroll = await page.evaluate('({ x: scrollX, y: scrollY })');
        clip = { x: scroll.x, y: scroll.y, width: scene.device.width, height: scene.device.height };
      } else if (typeof scene.clip === 'function') {
        clip = await scene.clip(page);
      } else if (typeof scene.clip === 'string') {
        const box = await page.rect(scene.clip);
        if (!box) throw new Error(`Cena ${scene.name}: recorte não encontrado (${scene.clip})`);
        const pad = scene.pad ?? 0;
        clip = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2 };
      } else {
        clip = scene.clip;
      }
      clip = { x: Math.round(clip.x), y: Math.round(clip.y), width: Math.round(clip.width), height: Math.round(clip.height) };

      const pins = [];
      for (const pin of scene.pins) {
        const box = await page.rect(pin.selector);
        if (!box) throw new Error(`Cena ${scene.name}: marcador ${pin.n} não encontrado (${pin.selector})`);
        // Na borda esquerda do elemento, sobre o espaço interno do botão (no meio, cobriria o texto).
        const left = ((box.x - 2 - clip.x) / clip.width) * 100;
        const top = ((box.y + box.height / 2 - clip.y) / clip.height) * 100;
        pins.push({ n: pin.n, left: Math.min(97, Math.max(3, left)), top: Math.min(97, Math.max(3, top)) });
      }

      const image = await page.screenshot({ clip });
      writeFileSync(new URL(`${scene.name}.webp`, DRAFT), image);
      results[scene.name] = { width: clip.width, height: clip.height, pins };
      console.log(`  ✓ ${scene.name} (${clip.width}×${clip.height}, ${Math.round(image.length / 1024)} KB)`);
      if (scene.teardown) await scene.teardown(page, ctx);
    }
  } finally {
    await browser.close();
  }

  // Só agora, com o navegador fechado, as imagens vão para public/ajuda/.
  mkdirSync(OUTPUT, { recursive: true });
  for (const name of Object.keys(results)) copyFileSync(new URL(`${name}.webp`, DRAFT), new URL(`${name}.webp`, OUTPUT));
  updateHelpPage(results, Object.fromEntries(Object.entries(ctx.messages).map(([name, text]) => [name, publicText(text, base)])));
  return results;
}

function updateHelpPage(results, messages) {
  let html = readFileSync(HELP_PAGE, 'utf8');
  for (const [name, { width, height, pins }] of Object.entries(results)) {
    html = html.replace(
      new RegExp(`(<img src="/ajuda/${name}\\.webp\\?v=\\d+") width="\\d+" height="\\d+"`, 'g'),
      `$1 width="${width}" height="${height}"`,
    );
    for (const pin of pins) {
      html = html.replace(
        new RegExp(`(<span class="pin" data-shot="${name}" data-pin="${pin.n}") style="[^"]*"`, 'g'),
        `$1 style="left: ${pin.left.toFixed(1)}%; top: ${pin.top.toFixed(1)}%"`,
      );
    }
  }
  for (const [name, text] of Object.entries(messages)) {
    html = html.replace(
      new RegExp(`(<div class="bubble-text" data-message="${name}">)[\\s\\S]*?(</div>)`),
      (match, open, close) => `${open}${whatsappToHtml(text)}${close}`,
    );
  }
  writeFileSync(HELP_PAGE, html);
}
