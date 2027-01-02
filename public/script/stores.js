// Página inicial: o cliente escolhe a loja no topo (cartões com "Fazer pedido" e "Links da loja");
// a apresentação das lojas franqueadas fica embaixo. O login do painel fica em /pages/admin.
const storesContainer = document.getElementById('store-list');

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** A loja abre hoje? Dias fechados e datas bloqueadas da agenda, no dia de Brasília (como o cardápio). */
function storeOpenToday(unit, now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const agenda = unit?.agenda || {};
  if (agenda.manualClosed === true) return false;
  const closed = Array.isArray(agenda.closedWeekdays) ? agenda.closedWeekdays : [];
  const blocked = Array.isArray(agenda.blockedDates) ? agenda.blockedDates : [];
  return !closed.includes(WEEKDAYS[parts.weekday]) && !blocked.includes(`${parts.year}-${parts.month}-${parts.day}`);
}

/** A loja está dentro do horário de atendimento em Brasília? */
function storeWithinHours(unit, now = Date.now()) {
  const openTime = unit?.agenda?.openTime || '';
  const closeTime = unit?.agenda?.closeTime || '';
  if (!/^\d{2}:\d{2}$/.test(openTime) || !/^\d{2}:\d{2}$/.test(closeTime)) return true;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  const current = Number(parts.hour) * 60 + Number(parts.minute);
  const [oh, om] = openTime.split(':').map(Number);
  const [ch, cm] = closeTime.split(':').map(Number);
  return current >= oh * 60 + om && current < ch * 60 + cm;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function storeCard(unit, now) {
  const card = element('article', 'store-card w-full max-w-md rounded-[1.75rem] bg-white p-6 shadow-xl shadow-bolaria-forest/15 ring-1 ring-white/70 sm:p-7');
  const head = element('div', 'flex items-center gap-4');
  const logo = element('img', 'h-14 w-14 shrink-0 rounded-full bg-white p-0.5 shadow-md ring-2 ring-bolaria-sage/30');
  logo.src = '../src/logo.webp';
  logo.alt = '';
  logo.width = 56;
  logo.height = 56;
  const title = element('div', 'min-w-0');
  title.append(
    element('p', 'text-[11px] font-bold uppercase tracking-[0.18em] text-bolaria-olive', 'La Bolaria'),
    element('h2', 'truncate font-serif text-2xl font-semibold text-bolaria-oliveDark sm:text-3xl', unit.nome),
  );
  head.append(logo, title);

  const openToday = storeOpenToday(unit, now);
  const withinHours = storeWithinHours(unit, now);
  const open = openToday && withinHours;
  const manualClosed = unit.agenda?.manualClosed === true;
  const statusText = open
    ? (unit.agenda?.closeTime ? `Aberta agora · até ${unit.agenda.closeTime}` : 'Aberta hoje')
    : manualClosed
      ? 'Loja fechada'
      : openToday && !withinHours
        ? `Loja fechada · Abre às ${unit.agenda.openTime}${unit.agenda?.enabled ? ' · aceita encomendas' : ''}`
        : unit.agenda?.enabled
          ? 'Loja fechada hoje · aceita encomendas'
          : 'Loja fechada hoje';
  const status = element('p', `store-status mt-4 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold ${open ? 'store-status--open' : 'store-status--closed'}`);
  status.append(element('span', 'h-2 w-2 rounded-full bg-current'), document.createTextNode(statusText));

  const actions = element('div', 'mt-5 grid gap-2 sm:grid-cols-2');
  const order = element('a', 'inline-flex items-center justify-center gap-2 rounded-full bg-bolaria-gold px-5 py-3 text-sm font-bold text-bolaria-oliveDark shadow-md shadow-bolaria-gold/40 transition hover:-translate-y-0.5 hover:bg-[#EBC377] focus:outline-none focus-visible:ring-4 focus-visible:ring-bolaria-sage/50', '🛒 Fazer pedido');
  order.href = `/pages/cardapio?unidade=${encodeURIComponent(unit.id)}`;
  order.setAttribute('aria-label', `Fazer pedido na loja ${unit.nome}`);
  const links = element('a', 'inline-flex items-center justify-center gap-2 rounded-full border border-bolaria-sage/60 bg-white px-5 py-3 text-sm font-bold text-bolaria-oliveDark transition hover:bg-bolaria-sageLight focus:outline-none focus-visible:ring-4 focus-visible:ring-bolaria-sage/50', 'Links da loja ↗');
  links.href = `/${encodeURIComponent(unit.slug)}`;
  links.setAttribute('aria-label', `Links e contatos da loja ${unit.nome}`);
  actions.append(order, links);

  card.append(head, status, actions);
  return card;
}

function renderStores(units, now = Date.now()) {
  storesContainer.replaceChildren();
  const stores = units.filter((unit) => typeof unit.nome === 'string' && typeof unit.slug === 'string' && typeof unit.id === 'string');
  if (!stores.length) {
    const empty = element('div', 'w-full max-w-md rounded-[1.75rem] bg-white/95 px-6 py-9 text-center shadow-xl shadow-bolaria-forest/15');
    empty.append(
      element('p', 'font-serif text-xl font-semibold text-bolaria-oliveDark', 'Em breve, uma loja pertinho de você'),
      element('p', 'mt-2 text-sm text-bolaria-forest/65', 'As lojas cadastradas aparecerão aqui para você escolher.'),
    );
    storesContainer.appendChild(empty);
    return;
  }
  for (const unit of stores) storesContainer.appendChild(storeCard(unit, now));
}

async function loadStores() {
  const apiUrl = (window.LABOLARIA_API_URL?.trim() || window.location.origin).replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  storesContainer.setAttribute?.('aria-busy', 'true');
  try {
    const response = await fetch(`${apiUrl}/api/menu`, { signal: controller.signal });
    if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`);
    const menu = await response.json();
    renderStores(Array.isArray(menu.units) ? menu.units : []);
    // Faixa de aviso do painel (e o frete grátis que vale em todas as lojas): public/script/aviso.js.
    window.labolariaAviso?.mostrar({ pagina: 'inicio', notice: menu.notice, promotions: menu.promotions });
  } catch (error) {
    console.error('Não foi possível carregar as lojas.', error);
    const box = element('div', 'w-full max-w-md rounded-[1.75rem] bg-white/95 px-6 py-7 text-center shadow-xl shadow-bolaria-forest/15 ring-1 ring-red-200');
    box.append(
      element('p', 'text-sm font-semibold text-red-800', 'Não foi possível carregar as lojas agora.'),
      element('p', 'mt-1 text-xs text-bolaria-forest/70', 'Confira sua internet e tente novamente.'),
    );
    const retry = element('button', 'mt-4 inline-flex items-center justify-center rounded-full bg-bolaria-olive px-5 py-2.5 text-sm font-bold text-white hover:bg-bolaria-oliveDark', 'Tentar novamente');
    retry.type = 'button';
    retry.addEventListener?.('click', () => {
      box.textContent = 'Tentando novamente…';
      loadStores();
    });
    box.append(retry);
    storesContainer.replaceChildren(box);
  } finally {
    clearTimeout(timeout);
    storesContainer.removeAttribute?.('aria-busy');
  }
}

document.getElementById('year').textContent = new Date().getFullYear();
loadStores();
