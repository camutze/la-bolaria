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
// folga), 'viewport' ou um retângulo; pins são os marcadores, na borda esquerda do elemento indicado.
function scenes({ base, token, info }) {
  const { orders, unitId } = info;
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
      name: 'tela-de-espera',
      device: PHONE,
      async setup(page) {
        await page.goto(`${base}/pages/privacidade`, { settle: 100 });
        await page.evaluate(`localStorage.setItem('labolaria-admin-token', ${JSON.stringify(token)}); true`);
        await page.goto(`${base}/pages/admin`);
        await page.waitFor('#standby:not(.hidden)');
        await page.sleep(600);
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
        { n: 2, selector: `${row(orders.pendingDelivery)} [data-order-action="approve"]:not([data-free-delivery])` },
        { n: 3, selector: `${row(orders.pendingDelivery)} [data-free-delivery]` },
        { n: 4, selector: `${row(orders.pendingDelivery)} [data-order-action="reject"]` },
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
          card.querySelector('[data-order-action="approve"]:not([data-free-delivery])').click();
          return true;
        })()`);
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
    {
      // Não é captura: gera o texto real da mensagem do cliente com a função do cardápio.
      name: null,
      device: PHONE,
      async setup(page, ctx) {
        await page.goto(`${base}/pages/cardapio?unidade=${unitId}`, { settle: 800 });
        const url = await page.evaluate(`buildWhatsAppUrl(${JSON.stringify(ctx.customerOrder)})`);
        ctx.messages['pedido-cliente'] = new URL(url).searchParams.get('text');
      },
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
  const ctx = { messages: {}, customerOrder: info.customerOrder };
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
      if (!scene.name || skip) continue;

      let clip;
      if (scene.clip === 'viewport') {
        const scroll = await page.evaluate('({ x: scrollX, y: scrollY })');
        clip = { x: scroll.x, y: scroll.y, width: scene.device.width, height: scene.device.height };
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
