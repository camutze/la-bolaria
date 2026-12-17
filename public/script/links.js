// Linktree: monta os botões da loja (`/<slug>`) a partir de /api/menu e esconde os que não têm URL.
function currentUnitSlug() {
  const page = window.location.pathname.split('/').pop()?.toLowerCase() || '';
  if (!page || page === 'linktree' || page === 'linktree.html') return '';
  if (!page.includes('.')) return page;
  return new URLSearchParams(window.location.search).get('loja') || '';
}

function formatPhone(number) {
  const digits = number.replace(/\D/g, '');
  const local = digits.startsWith('55') ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return number;
}

// O WhatsApp da loja fica no botão flutuante (#whatsapp-float), não na lista de links.
function whatsappOrderUrl(unit) {
  const whatsapp = (unit.whatsapp || '').replace(/\D/g, '');
  return whatsapp
    ? `https://api.whatsapp.com/send?phone=${whatsapp}&text=${encodeURIComponent(`Olá! Vim pelo Linktree da La Bolaria ${unit.nome} e gostaria de fazer um pedido. 🧁`)}`
    : '';
}

function renderWhatsAppFloat(unit) {
  const button = document.getElementById('whatsapp-float');
  if (!button) return;
  const url = whatsappOrderUrl(unit);
  button.classList.toggle('hidden', !url);
  button.classList.toggle('flex', Boolean(url));
  if (url) {
    button.href = url;
    button.setAttribute('aria-label', `Fale com a La Bolaria ${unit.nome} pelo WhatsApp`);
  }
}

/** Cupom vindo do link do Linktree (/<slug>?cupom=CODIGO): segue para o cardápio, que o aplica. */
function linkCouponCode() {
  const match = /[?&]cupom=([^&#]*)/i.exec(globalThis.location?.search || '');
  let code = '';
  try {
    code = match ? decodeURIComponent(match[1].replace(/\+/g, ' ')).trim().toUpperCase() : '';
  } catch {
    return '';
  }
  return /^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(code) ? code : '';
}

function linksForUnit(unit) {
  const coupon = linkCouponCode();
  const links = linkList(unit, coupon);
  return orderLinks(links, unit.linkOrder);
}

function linkList(unit, coupon) {
  const instagramName = unit.instagramUrl ? new URL(unit.instagramUrl).pathname.split('/').filter(Boolean)[0] : '';
  return [
    {
      key: 'menu',
      title: 'Cardápio La Bolaria',
      subtitle: coupon ? `🎟️ Cupom ${coupon} · monte seu pedido` : 'Nossos bolos mineiros · monte seu pedido',
      url: unit.id
        ? `./pages/cardapio.html?unidade=${encodeURIComponent(unit.id)}${coupon ? `&cupom=${encodeURIComponent(coupon)}` : ''}`
        : '',
      icon: 'cake-slice',
      cor: '#C9852C',
      highlight: true,
    },
    {
      key: 'location', title: 'Localização',
      subtitle: `${unit.nome} · Curitiba/PR`,
      url: unit.locationUrl || '',
      icon: 'google-maps',
      cor: '#4285F4',
    },
    { key: '99', title: 'Peça pela 99', subtitle: 'Delivery da unidade', url: unit.delivery99Url || '', icon: '99', cor: '#FFDD00' },
    { key: 'ifood', title: 'Peça pelo iFood', subtitle: 'Delivery da unidade', url: unit.ifoodUrl || '', icon: 'ifood', cor: '#EA1D2C' },
    { key: 'yooga', title: 'Yooga', subtitle: 'Faça seu pedido', url: unit.yoogaUrl || '', icon: 'shopping-bag', cor: '#6953A6' },
    {
      key: 'instagram', title: 'Instagram',
      subtitle: instagramName ? `@${instagramName}` : `Instagram · ${unit.nome}`,
      url: unit.instagramUrl || '',
      icon: 'instagram',
      cor: '#916E2A',
    },
    {
      key: 'facebook', title: 'Facebook',
      subtitle: `La Bolaria · ${unit.nome}`,
      url: unit.facebookUrl || '',
      icon: 'facebook',
      cor: '#1877F2',
    },
    {
      key: 'review', title: 'Avalie a gente no Google',
      subtitle: 'No Google Maps · leva 1 minutinho ⭐',
      url: unit.reviewUrl || '',
      icon: 'star',
      cor: '#E3B45A',
    },
    ...(Array.isArray(unit.customLinks) ? unit.customLinks.map((link, index) => ({
      key: `custom-${index}`,
      title: link.title,
      subtitle: '',
      url: link.url,
      icon: link.icon,
      cor: '#688048',
    })) : []),
  ];
}

/**
 * Ordem escolhida no painel (units.link_order, lista de chaves): primeiro as chaves salvas, na ordem
 * delas; depois o que não estiver na lista (botão novo), na ordem padrão. Chave desconhecida é ignorada.
 * A mesma regra está em initialLinkOrder (painel, core.js).
 */
function orderLinks(links, savedOrder) {
  const order = Array.isArray(savedOrder) ? savedOrder : [];
  const rank = new Map();
  order.forEach((key, index) => { if (!rank.has(key)) rank.set(key, index); });
  return links
    .map((link, index) => ({ link, index }))
    .sort((a, b) => (rank.get(a.link.key) ?? order.length + a.index) - (rank.get(b.link.key) ?? order.length + b.index))
    .map(({ link }) => link);
}

/* ------------------------------------------------------------------ */
/* Daqui para baixo não é preciso editar para manutenção do conteúdo. */
/* ------------------------------------------------------------------ */

// Ícones de marca em SVG (o Lucide não garante ícones de marcas).
const BRAND_ICONS = Object.assign({
  whatsapp:
    '<svg viewBox="0 0 24 24" fill="currentColor" class="h-6 w-6 md:h-7 md:w-7" aria-hidden="true"><path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.04 21.5h-.01a9.45 9.45 0 0 1-4.82-1.32l-.35-.21-3.58.94.96-3.49-.23-.36a9.43 9.43 0 0 1-1.45-5.03c0-5.22 4.25-9.47 9.48-9.47 2.53 0 4.91.99 6.7 2.78a9.41 9.41 0 0 1 2.77 6.7c0 5.22-4.25 9.47-9.47 9.47zm8.06-17.53A11.33 11.33 0 0 0 12.04.63C5.76.63.65 5.74.65 12.02c0 2.01.52 3.97 1.52 5.69L.55 23.6l6.04-1.58a11.37 11.37 0 0 0 5.44 1.39h.01c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.05z"/></svg>',
  instagram:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="h-6 w-6 md:h-7 md:w-7" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" fill="currentColor" class="h-6 w-6 md:h-7 md:w-7" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5h1.7V3.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3V10H7.3v3h2.8v8h3.4z"/></svg>',
}, {
  whatsapp: '<svg viewBox="0 0 24 24" class="h-6 w-6 md:h-7 md:w-7" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#25D366"/><path d="M7.2 5.4 9 5.2c.4 0 .7.2.8.6l.5 1.8c.1.3 0 .6-.2.9L9 9.6a9 9 0 0 0 5.4 5.4l1.1-1.1c.2-.2.6-.3.9-.2l1.8.5c.4.1.6.4.6.8l-.2 1.8c0 .5-.4.8-.9.8A12 12 0 0 1 6.4 6.3c0-.5.3-.9.8-.9Z" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"/></svg>',
  // Ícone oficial do Google Maps (2020, Wikimedia Commons).
  'google-maps': '<svg viewBox="0 0 92.3 132.3" class="h-7 w-auto md:h-8" aria-hidden="true"><path fill="#1a73e8" d="M60.2 2.2C55.8.8 51 0 46.1 0 32 0 19.3 6.4 10.8 16.5l21.8 18.3L60.2 2.2z"/><path fill="#ea4335" d="M10.8 16.5C4.1 24.5 0 34.9 0 46.1c0 8.7 1.7 15.7 4.6 22l28-33.3-21.8-18.3z"/><path fill="#4285f4" d="M46.2 28.5c9.8 0 17.7 7.9 17.7 17.7 0 4.3-1.6 8.3-4.2 11.4 0 0 13.9-16.6 27.5-32.7-5.6-10.8-15.3-19-27-22.7L32.6 34.8c3.3-3.8 8.1-6.3 13.6-6.3"/><path fill="#fbbc04" d="M46.2 63.8c-9.8 0-17.7-7.9-17.7-17.7 0-4.3 1.5-8.3 4.1-11.3l-28 33.3c4.8 10.6 12.8 19.2 21 29.9l34.1-40.5c-3.3 3.9-8.1 6.3-13.5 6.3"/><path fill="#34a853" d="M59.1 109.2c15.4-24.1 33.3-35 33.3-63 0-7.7-1.9-14.9-5.2-21.3L25.6 98c2.6 3.4 5.3 7.3 7.9 11.3 9.4 14.5 6.8 23.1 12.8 23.1s3.4-8.7 12.8-23.2"/></svg>',
  // 99: símbolo do app ("99" preto no amarelo); não há SVG oficial aberto.
  '99': '<svg viewBox="0 0 24 24" class="h-full w-full" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FFDD00"/><text x="12" y="16.1" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="11.5" letter-spacing="-.6" fill="#1A1A1A">99</text></svg>',
  // iFood: símbolo do Simple Icons (CC0) em branco sobre o vermelho da marca.
  ifood: '<svg viewBox="0 0 24 24" class="h-full w-full" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#EA1D2C"/><path transform="translate(5 5.2) scale(.5833)" fill="#fff" d="M8.428 1.67c-4.65 0-7.184 4.149-7.184 6.998 0 2.294 2.2 3.299 4.25 3.299l-.006-.006c4.244 0 7.184-3.854 7.184-6.998 0-2.29-2.175-3.293-4.244-3.293zm11.328 0c-4.65 0-7.184 4.149-7.184 6.998 0 2.294 2.2 3.299 4.25 3.299l-.006-.006C21.061 11.96 24 8.107 24 4.963c0-2.29-2.18-3.293-4.244-3.293zM14.172 14.52l2.435 1.834c-2.17 2.07-6.124 3.525-9.353 3.17A8.913 8.913 0 01.23 14.541H0a9.598 9.598 0 008.828 7.758c3.814.24 7.323-.905 9.947-3.13l-.004.007 1.08 2.988 1.555-7.623-7.234-.02Z"/></svg>',
});

function renderIcon(name) {
  if (BRAND_ICONS[name]) return BRAND_ICONS[name];
  return `<i data-lucide="${name}" class="h-6 w-6 md:h-7 md:w-7" aria-hidden="true"></i>`;
}

/** Texto seguro para HTML, inclusive dentro de atributos (aspas também; ver docs/SEGURANCA.md, S1). */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function createLinkElement(link, index) {
  const isAvailable = Boolean(link.url && link.url.trim());
  const el = document.createElement(isAvailable ? 'a' : 'div');

  if (isAvailable) {
    el.href = link.url;
    if (!link.url.startsWith('.')) {
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }
  } else {
    el.setAttribute('aria-disabled', 'true');
  }

  const base =
    'fade-in-up group flex items-center gap-4 rounded-full p-2 pr-6 md:p-3 md:pr-8 md:gap-5 transition duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-bolaria-gold focus-visible:ring-offset-2 focus-visible:ring-offset-bolaria-cream';

  const variant = link.highlight
    ? 'bg-gradient-to-r from-bolaria-olive via-[#5A7340] to-bolaria-oliveDark text-white shadow-lg shadow-bolaria-olive/40 ring-2 ring-bolaria-gold/70 hover:-translate-y-0.5 hover:shadow-xl hover:brightness-110'
    : isAvailable
      ? 'link-colored bg-white text-bolaria-oliveDark ring-1 ring-black/5 shadow-sm hover:-translate-y-0.5 hover:shadow-md'
      : 'cursor-not-allowed bg-white/60 text-bolaria-oliveDark/60 ring-1 ring-black/5';

  const iconWrap = link.highlight
    ? 'bg-bolaria-creamWarm text-bolaria-oliveDark shadow-sm'
    : 'link-icon';

  const trailing = isAvailable
    ? `<i data-lucide="chevron-right" class="h-5 w-5 opacity-60 transition group-hover:translate-x-1 group-hover:opacity-100" aria-hidden="true"></i>`
    : `<span class="rounded-full bg-bolaria-creamWarm px-3 py-1 text-[11px] md:text-xs font-semibold uppercase tracking-wide text-bolaria-goldDark">Em breve</span>`;

  el.className = `${base} ${variant}`;
  el.style.setProperty('--link', link.cor || '#688048');
  el.style.animationDelay = `${0.3 + index * 0.08}s`;
  el.innerHTML = `
    <span class="flex h-14 w-14 md:h-16 md:w-16 shrink-0 items-center justify-center rounded-full ${iconWrap}">
      ${renderIcon(link.icon)}
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="font-serif text-lg md:text-2xl leading-tight">${escapeHtml(link.title)}</span>
      ${link.subtitle ? `<span class="truncate text-xs md:text-sm md:mt-0.5 opacity-70">${escapeHtml(link.subtitle)}</span>` : ''}
    </span>
    ${trailing}
  `;

  return el;
}

function renderLinks(linksData) {
  const container = document.getElementById('links');
  const fragment = document.createDocumentFragment();
  linksData
    .filter((link) => typeof link.url === 'string' && link.url.trim())
    .forEach((link, i) => fragment.appendChild(createLinkElement(link, i)));
  container.replaceChildren(fragment);
  if (window.lucide) window.lucide.createIcons();
}

function renderOtherStores(units, currentSlug) {
  const section = document.getElementById('other-stores');
  const list = document.getElementById('store-links');
  if (!section || !list) return;
  const otherStores = units.filter((unit) => unit.slug !== currentSlug);
  section.classList.toggle('hidden', otherStores.length === 0);
  list.innerHTML = otherStores.map((unit) => `
    <a href="/${encodeURIComponent(unit.slug)}" class="rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/20 hover:text-white">
      ${escapeHtml(unit.nome)}
    </a>
  `).join('');
}

/* ---------- Toast ---------- */
let toastTimer;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.remove('opacity-0', 'translate-y-4');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('opacity-0', 'translate-y-4'), 2500);
}

/* ---------- Compartilhar (Web Share API + fallback) ---------- */
async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback para navegadores antigos / contexto sem HTTPS
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  textarea.remove();
  if (!ok) throw new Error('copy failed');
}

async function sharePage(unitName) {
  const shareData = {
    title: `La Bolaria ${unitName} · Curitiba`,
    text: 'Bolo mineiro com amor e tradição! 🍰',
    url: window.location.href,
  };

  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // usuário cancelou
    }
  }

  try {
    await copyToClipboard(shareData.url);
    showToast('Link copiado! ✨');
  } catch {
    showToast('Não foi possível copiar o link.');
  }
}

/* ---------- Inicialização ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const unitSlug = currentUnitSlug();
  let unit = {
    id: '',
    slug: unitSlug,
    nome: 'La Bolaria',
    whatsapp: '',
    locationUrl: '',
    instagramUrl: '',
    delivery99Url: '',
    ifoodUrl: '',
    yoogaUrl: '',
    facebookUrl: '',
  };
  document.getElementById('year').textContent = new Date().getFullYear();
  document.getElementById('share-btn').addEventListener('click', () => sharePage(unit.nome));
  const apiUrl = window.LABOLARIA_API_URL?.trim().replace(/\/+$/, '');
  const renderUnit = () => {
    const displayName = unitSlug ? unit.nome : 'Linktree';
    document.querySelector('[data-unit-label]').textContent = unitSlug
      ? `${unit.nome.toUpperCase()} · CURITIBA`
      : 'LINKTREE · CURITIBA';
    document.querySelectorAll('[data-unit-name]').forEach((element) => { element.textContent = displayName; });
    document.title = unitSlug ? `La Bolaria ${unit.nome} · Curitiba` : 'La Bolaria · Curitiba';
    renderLinks(linksForUnit(unit));
    renderWhatsAppFloat(unit);
  };
  renderUnit();
  const loadUnit = async () => {
    if (!apiUrl) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(`${apiUrl}/api/menu`, { signal: controller.signal });
      if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`);
      const menu = await response.json();
      if (!unitSlug) {
        renderOtherStores(Array.isArray(menu.units) ? menu.units : [], '');
        return;
      }
      const remoteUnit = Array.isArray(menu.units) && menu.units.find((item) => item.slug === unitSlug);
      if (!remoteUnit) throw new Error(`A loja "${unitSlug}" não está cadastrada.`);
      // Faixa de aviso do painel e o frete grátis desta loja: public/script/aviso.js.
      window.labolariaAviso?.mostrar({ pagina: 'linktree', unitId: remoteUnit.id, notice: menu.notice, promotions: menu.promotions });
      unit = { ...unit, ...remoteUnit };
      renderUnit();
      renderOtherStores(menu.units, unitSlug);
    } finally {
      clearTimeout(timeout);
    }
  };
  loadUnit().catch((error) => {
    console.error('Não foi possível carregar os links da unidade.', error);
    const status = document.getElementById('links-status');
    status.textContent = unitSlug
      ? 'Não foi possível carregar os links desta loja.'
      : 'Não foi possível carregar a lista de lojas.';
    status.classList.remove('hidden');
    renderLinks(linksForUnit(unit));
  });
});
