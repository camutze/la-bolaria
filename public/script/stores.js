// Página inicial: apresenta as lojas franqueadas de Curitiba e lista as lojas cadastradas.
// O login do painel fica em /pages/admin (botão "Área do franqueado").
const storesContainer = document.getElementById('store-list');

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
    // Faixa de aviso do painel (e o frete grátis que vale em todas as lojas): public/script/aviso.js.
    window.labolariaAviso?.mostrar({ pagina: 'inicio', notice: menu.notice, promotions: menu.promotions });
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
loadStores();
