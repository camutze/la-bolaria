// Central de ajuda (/ajuda): busca e filtro por assunto sobre o conteúdo fixo de pages/ajuda.html.
// Nada vem da rede; os destaques são montados com nós de texto (sem innerHTML).
(function () {
  'use strict';

  /** Minúsculas e sem acento, para "Cardápio" casar com "cardapio". */
  function normalize(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Palavras da busca, sem acento; ignora as de 1 letra ("a", "o", "e"). */
  function queryWords(query) {
    return normalize(query).split(' ').filter((word) => word.length > 1);
  }

  /** Todas as palavras precisam aparecer no texto (já normalizado). */
  function matches(haystack, words) {
    return words.every((word) => haystack.includes(word));
  }

  function itemTopics(item) {
    return (item.dataset.topic || '').split(/\s+/).filter(Boolean);
  }

  function clearMarks(root) {
    root.querySelectorAll('mark').forEach((mark) => {
      mark.replaceWith(document.createTextNode(mark.textContent));
    });
    root.normalize();
  }

  /** Destaca as palavras encontradas nos textos de `root` (só no título da pergunta). */
  function highlight(root, words) {
    if (!words.length) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const original = node.textContent;
      // O texto normalizado tem o mesmo comprimento do original quando só se tiram os acentos
      // combinantes; letras já compostas (á) viram uma letra só, então o índice bate.
      const plain = original.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      if (plain.length !== original.length) return;
      const ranges = [];
      words.forEach((word) => {
        let from = plain.indexOf(word);
        while (from !== -1) {
          ranges.push([from, from + word.length]);
          from = plain.indexOf(word, from + word.length);
        }
      });
      if (!ranges.length) return;
      ranges.sort((a, b) => a[0] - b[0]);
      const merged = [];
      ranges.forEach(([start, end]) => {
        const last = merged[merged.length - 1];
        if (last && start <= last[1]) last[1] = Math.max(last[1], end);
        else merged.push([start, end]);
      });
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      merged.forEach(([start, end]) => {
        if (start > cursor) fragment.append(original.slice(cursor, start));
        const mark = document.createElement('mark');
        mark.textContent = original.slice(start, end);
        fragment.append(mark);
        cursor = end;
      });
      if (cursor < original.length) fragment.append(original.slice(cursor));
      node.replaceWith(fragment);
    });
  }

  function init() {
    const input = document.getElementById('help-search');
    const clear = document.getElementById('help-clear');
    const status = document.getElementById('help-status');
    const empty = document.getElementById('help-empty');
    const chips = [...document.querySelectorAll('.chip[data-topic]')];
    const sections = [...document.querySelectorAll('main section')];
    const items = [...document.querySelectorAll('details.item')];
    if (!input || !items.length) return;

    // Texto de busca de cada item: pergunta, resposta e sinônimos.
    const haystacks = new Map(items.map((item) => [
      item,
      normalize(`${item.textContent} ${item.dataset.keywords || ''}`),
    ]));
    const chipLabels = new Map(chips.map((chip) => [chip.dataset.topic, chip.textContent.replace(/^\S+\s/, '')]));
    let topic = '';

    function apply({ updateUrl = true } = {}) {
      const query = input.value;
      const words = queryWords(query);
      const filtering = words.length > 0 || Boolean(topic);
      let visible = 0;
      items.forEach((item) => {
        const show = (!topic || itemTopics(item).includes(topic)) && matches(haystacks.get(item), words);
        item.hidden = !show;
        const summary = item.querySelector('summary .q') || item.querySelector('summary');
        clearMarks(summary);
        if (show) {
          visible += 1;
          highlight(summary, words);
        }
      });
      // Com poucos resultados de uma busca, já abre as respostas.
      if (words.length) {
        const shown = items.filter((item) => !item.hidden);
        shown.forEach((item) => { item.open = shown.length <= 3; });
      }
      sections.forEach((section) => {
        section.hidden = !section.querySelector('details.item:not([hidden])');
      });
      empty.hidden = visible > 0;
      clear.hidden = !query;
      chips.forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.topic === topic)));

      if (!filtering) status.textContent = '';
      else {
        const parts = [];
        if (words.length) parts.push(`para “${query.trim()}”`);
        if (topic) parts.push(`em ${chipLabels.get(topic)}`);
        status.textContent = `${visible} ${visible === 1 ? 'resultado' : 'resultados'} ${parts.join(' ')}`;
      }

      if (updateUrl) {
        const url = new URL(window.location.href);
        if (query.trim()) url.searchParams.set('q', query.trim());
        else url.searchParams.delete('q');
        if (topic) url.searchParams.set('assunto', topic);
        else url.searchParams.delete('assunto');
        window.history.replaceState(null, '', url);
      }
    }

    function reset() {
      input.value = '';
      topic = '';
      apply();
    }

    /** Abre o item do endereço (#id), mesmo que a busca o esteja escondendo. */
    function openFromHash() {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      const target = document.getElementById(id);
      if (!target || !target.matches('details.item')) return;
      if (target.hidden) {
        input.value = '';
        topic = '';
        apply({ updateUrl: false });
      }
      target.open = true;
      target.scrollIntoView({ block: 'start' });
    }

    input.addEventListener('input', () => apply());
    document.getElementById('help-search-form').addEventListener('submit', (event) => {
      event.preventDefault();
      input.blur();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && input.value) {
        event.preventDefault();
        input.value = '';
        apply();
      }
    });
    clear.addEventListener('click', () => {
      input.value = '';
      apply();
      input.focus();
    });
    document.querySelectorAll('[data-help-reset]').forEach((button) => button.addEventListener('click', reset));
    chips.forEach((chip) => chip.addEventListener('click', () => {
      topic = topic === chip.dataset.topic ? '' : chip.dataset.topic;
      apply();
    }));
    window.addEventListener('hashchange', openFromHash);

    const params = new URLSearchParams(window.location.search);
    input.value = params.get('q') || '';
    const initialTopic = params.get('assunto') || '';
    topic = chips.some((chip) => chip.dataset.topic === initialTopic) ? initialTopic : '';
    apply({ updateUrl: false });
    openFromHash();

    // Sombra e vidro na busca só quando ela está presa no topo.
    const sentinel = document.getElementById('help-sentinel');
    const bar = document.getElementById('help-search-bar');
    if (sentinel && bar && 'IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        bar.toggleAttribute('data-stuck', !entry.isIntersecting);
      }).observe(sentinel);
    }

    const year = document.getElementById('year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  window.LaBolariaAjuda = { normalize, queryWords, matches };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
