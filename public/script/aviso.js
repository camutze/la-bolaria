// Faixa de aviso no topo da página inicial, do Linktree e do cardápio. O texto vem do painel
// (aba "Lojas e backup", caixa "Faixa de aviso"), pelo /api/menu (`notice`); nada fica escrito aqui.
// Com uma promoção de frete grátis no ar, a faixa mostra primeiro o nome dela (com o cronômetro, se
// a promoção tiver fim), uma vez por visita, por SHIPPING_MS, e depois volta ao texto do painel. Sem
// texto no painel, o frete grátis fica sozinho. A faixa não é fixa: ao rolar a página, ela sobe junto
// e sai da tela. O ✕ fecha até o fim da visita (sessionStorage). Texto só por textContent.
// Quem chama: stores.js, links.js e cardapio.js, com o que veio do /api/menu.
(function () {
  const CLOSED_KEY = 'labolaria-aviso-fechado';
  const SHIPPING_SEEN_KEY = 'labolaria-aviso-frete-visto';
  const SHIPPING_MS = 6000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  function hojeBrasilia(now = Date.now()) {
    // en-CA formata como AAAA-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(now));
  }

  function weekdayBrasilia(now = Date.now()) {
    const short = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(new Date(now));
    return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[short];
  }

  /** Texto do painel que vale nesta página e loja, ou null. A página inicial lista as lojas: mostra sempre. */
  function noticeFor(notice, { pagina, unitId, now = Date.now() } = {}) {
    if (!notice || typeof notice.text !== 'string' || !notice.text.trim()) return null;
    if (notice.until && hojeBrasilia(now) > notice.until) return null;
    if (pagina !== 'inicio' && notice.unitId && notice.unitId !== unitId) return null;
    return notice.text;
  }

  /**
   * Promoção de frete grátis no ar para esta página (as mesmas regras de promotionLive no cardápio).
   * Na página inicial, só as que valem em todas as lojas. Entre várias, a de menor pedido mínimo.
   */
  function freeShippingFor(promotions, { pagina, unitId, now = Date.now() } = {}) {
    if (!Array.isArray(promotions)) return null;
    const live = promotions.filter((promo) => promo && promo.discountType === 'free_shipping' && typeof promo.name === 'string'
      && (pagina === 'inicio' ? !promo.unitId : !promo.unitId || promo.unitId === unitId)
      && (promo.startsAt == null || promo.startsAt <= now)
      && (promo.endsAt == null || promo.endsAt > now)
      && (!Array.isArray(promo.weekdays) || !promo.weekdays.length || promo.weekdays.includes(weekdayBrasilia(now))));
    return live.sort((left, right) => (left.minSubtotalCents || 0) - (right.minSubtotalCents || 0))[0] || null;
  }

  const two = (value) => String(value).padStart(2, '0');

  /** "termina em 02:14:37" no último dia; antes, "até 20/12"; sem fim, vazio. */
  function countdownText(endsAt, now = Date.now()) {
    if (endsAt == null) return '';
    const left = endsAt - now;
    if (left <= 0) return '';
    if (left < DAY_MS) {
      const seconds = Math.floor(left / 1000);
      return `termina em ${two(Math.floor(seconds / 3600))}:${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
    }
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(new Date(endsAt));
    return `até ${date}`;
  }

  function shippingText(promo, now = Date.now()) {
    const time = countdownText(promo.endsAt, now);
    return `🚚 ${promo.name}${time ? ` · ${time}` : ''}`;
  }

  function session(method, key, value) {
    try {
      return method === 'get' ? window.sessionStorage?.getItem(key) : window.sessionStorage?.setItem(key, value);
    } catch {
      return null; // sem armazenamento: só não lembra
    }
  }

  function addStyle() {
    if (document.getElementById('labolaria-aviso-style')) return;
    const style = document.createElement('style');
    style.id = 'labolaria-aviso-style';
    style.textContent = `
      #labolaria-aviso { position: relative; z-index: 60; display: flex; align-items: center; justify-content: center;
        min-height: 2.6rem; padding: .6rem 2.75rem .6rem 1rem; background: #F3D9A4; color: #2F3C1E;
        font: 600 .9rem/1.35 system-ui, sans-serif; text-align: center; transition: background-color .4s ease, color .4s ease; }
      #labolaria-aviso[data-kind="frete"] { background: #2F3C1E; color: #fff; }
      #labolaria-aviso span { transition: opacity .35s ease; font-variant-numeric: tabular-nums; }
      #labolaria-aviso span[data-fading="true"] { opacity: 0; }
      #labolaria-aviso button { position: absolute; right: .5rem; top: 50%; transform: translateY(-50%); width: 2rem; height: 2rem;
        border: 0; border-radius: 999px; background: transparent; color: inherit; font-size: 1rem; cursor: pointer; }
      #labolaria-aviso button:hover, #labolaria-aviso button:focus-visible { background: rgba(127, 127, 127, .2); }
      @media (prefers-reduced-motion: reduce) { #labolaria-aviso, #labolaria-aviso span { transition: none; } }`;
    document.head.append(style);
  }

  /**
   * Desenha a faixa. `notice` e `promotions` vêm do /api/menu; `unitId` é a loja aberta (nenhuma na
   * página inicial). Devolve a faixa ou null.
   */
  function mostrar({ pagina, unitId = null, notice = null, promotions = [], now = Date.now() } = {}) {
    if (document.getElementById('labolaria-aviso')) return null;
    const text = noticeFor(notice, { pagina, unitId, now });
    const promo = freeShippingFor(promotions, { pagina, unitId, now });
    // Fechar vale para o que estava no ar: um texto novo ou outra promoção aparecem de novo.
    const signature = `${text || ''}|${promo?.id || ''}`;
    if (session('get', CLOSED_KEY) === signature) return null;
    const showShipping = Boolean(promo) && (!text || session('get', SHIPPING_SEEN_KEY) !== promo.id);
    if (!showShipping && !text) return null;

    addStyle();
    const bar = document.createElement('div');
    bar.id = 'labolaria-aviso';
    bar.setAttribute('role', 'status');
    const label = document.createElement('span');
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar aviso');
    close.textContent = '✕';
    let ticker = null;
    let switcher = null;
    const stop = () => {
      clearInterval(ticker);
      clearTimeout(switcher);
    };
    const showText = () => {
      stop();
      bar.dataset.kind = 'aviso';
      label.textContent = text; // nunca innerHTML
    };
    close.addEventListener('click', () => {
      stop();
      bar.remove();
      session('set', CLOSED_KEY, signature);
    });

    if (showShipping) {
      bar.dataset.kind = 'frete';
      label.textContent = shippingText(promo, now);
      // O cronômetro só muda a cada segundo nas últimas 24 h (antes mostra "até dd/mm", I32).
      if (promo.endsAt != null && promo.endsAt - now < DAY_MS) {
        ticker = setInterval(() => {
          if (document.hidden) return;
          const current = Date.now();
          label.textContent = shippingText(promo, current);
          if (promo.endsAt <= current) {
            clearInterval(ticker);
            ticker = null;
          }
        }, 1000);
      }
      if (text) {
        session('set', SHIPPING_SEEN_KEY, promo.id); // uma vez por visita
        switcher = setTimeout(() => {
          label.dataset.fading = 'true';
          switcher = setTimeout(() => {
            showText();
            label.dataset.fading = 'false';
          }, 350);
        }, SHIPPING_MS);
      }
    } else {
      showText();
    }
    bar.append(label, close);
    document.body.prepend(bar);
    return bar;
  }

  window.labolariaAviso = { SHIPPING_MS, countdownText, freeShippingFor, hojeBrasilia, mostrar, noticeFor };
}());
