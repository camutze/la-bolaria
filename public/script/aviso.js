// Aviso temporário no topo das páginas públicas (inauguração da Hauer, 16/01/2027).
// Para mudar: edite AVISO abaixo. Para apagar de vez: remova este arquivo e as linhas que o usam
// (grep -rn "aviso.js\|labolariaAviso" public/). Mesmo esquecido, ele some sozinho depois de `ate`.
(function () {
  const AVISO = {
    texto: '🎉 Inauguração da La Bolaria Hauer em 16 de janeiro! Venha nos visitar.',
    ate: '2027-01-16', // último dia em que aparece (horário de Brasília)
    lojas: ['hauer'], // slugs das lojas em que aparece no Linktree e no cardápio; null = todas
    paginas: ['inicio', 'linktree', 'cardapio'],
  };
  const CLOSED_KEY = 'labolaria-aviso-fechado';

  function hojeBrasilia(now = Date.now()) {
    // en-CA formata como AAAA-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(now));
  }

  /** O aviso vale nesta página e nesta loja, hoje? A página inicial lista as lojas: mostra sempre. */
  function deveMostrar(aviso, { pagina, slug, now = Date.now() } = {}) {
    if (!aviso || !aviso.texto || !aviso.ate || hojeBrasilia(now) > aviso.ate) return false;
    if (!Array.isArray(aviso.paginas) || !aviso.paginas.includes(pagina)) return false;
    if (pagina === 'inicio' || !Array.isArray(aviso.lojas)) return true;
    return Boolean(slug) && aviso.lojas.includes(String(slug).toLowerCase());
  }

  function fechadoNestaVisita() {
    try { return window.sessionStorage?.getItem(CLOSED_KEY) === AVISO.texto; } catch { return false; }
  }

  function mostrar(pagina, slug, { now = Date.now() } = {}) {
    if (!deveMostrar(AVISO, { pagina, slug, now }) || fechadoNestaVisita()) return null;
    if (document.getElementById('labolaria-aviso')) return null;
    const style = document.createElement('style');
    style.textContent = `
      #labolaria-aviso { position: relative; z-index: 60; display: flex; align-items: center; justify-content: center; gap: .75rem;
        padding: .6rem 2.75rem .6rem 1rem; background: #F3D9A4; color: #2F3C1E; font: 600 .9rem/1.35 system-ui, sans-serif; text-align: center; }
      #labolaria-aviso button { position: absolute; right: .5rem; top: 50%; transform: translateY(-50%); width: 2rem; height: 2rem;
        border: 0; border-radius: 999px; background: transparent; color: inherit; font-size: 1rem; cursor: pointer; }
      #labolaria-aviso button:hover, #labolaria-aviso button:focus-visible { background: rgba(47, 60, 30, .12); }`;
    const bar = document.createElement('div');
    bar.id = 'labolaria-aviso';
    bar.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = AVISO.texto; // nunca innerHTML
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar aviso');
    close.textContent = '✕';
    close.addEventListener('click', () => {
      bar.remove();
      try { window.sessionStorage?.setItem(CLOSED_KEY, AVISO.texto); } catch { /* sem armazenamento */ }
    });
    bar.append(text, close);
    document.head.append(style);
    document.body.prepend(bar);
    return bar;
  }

  window.labolariaAviso = { AVISO, deveMostrar, hojeBrasilia, mostrar };

  // Página inicial e Linktree se mostram sozinhos; o cardápio chama mostrar('cardapio', slug)
  // depois de saber a loja (cardapio.js).
  const pagina = document.currentScript?.dataset.pagina;
  if (pagina === 'inicio') mostrar('inicio');
  if (pagina === 'linktree') mostrar('linktree', window.location.pathname.split('/').filter(Boolean).pop());
}());
