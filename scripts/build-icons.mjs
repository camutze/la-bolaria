// Gera public/script/icons.js: só os ícones do Lucide que o site usa (no lugar dos 357 KB
// da biblioteca inteira). Rode `npm run icons:build` depois de usar um ícone novo; o teste
// "icons.js está em dia" acusa quando falta. Ícones de cadastros antigos que não
// estão aqui continuam funcionando: o icons.js baixa a biblioteca inteira só quando encontra um.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LUCIDE_FULL = '/script/vendor/lucide-0.468.0.min.js';

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const pascal = (name) => name.replace(/(\w)(\w*)(_|-|\s*)/g, (_, first, rest) => first.toUpperCase() + rest.toLowerCase());
const choices = vm.runInNewContext(`${read('public/script/admin/icon-choices.js')}\nObject.keys(ICON_CHOICES)`);

/** Nomes de ícone que aparecem no código das páginas que usam o Lucide (cardápio e Linktree). */
export function usedIconNames() {
  const names = new Set();
  const sources = ['public/linktree.html', 'public/pages/cardapio.html', 'public/script/links.js', 'public/script/cardapio.js'];
  for (const path of sources) {
    const text = read(path);
    for (const [, name] of text.matchAll(/data-lucide="([a-z0-9-]+)"/g)) names.add(name);
    // data-lucide="${qtd === 1 ? 'trash-2' : 'minus'}" e semelhantes: os textos fixos da expressão.
    for (const [, expression] of text.matchAll(/data-lucide="\$\{([^}]*)\}"/g)) {
      for (const [, name] of expression.matchAll(/'([a-z0-9-]+)'/g)) names.add(name);
    }
    for (const [, name] of text.matchAll(/\bicone?: '([a-z0-9-]+)'/g)) names.add(name);
  }
  // Seletor do painel e ícones das categorias do cardápio padrão.
  for (const name of choices) names.add(name);
  for (const category of JSON.parse(read('docs/cardapio.json')).tables.categories) names.add(category.icon);
  return [...names].sort();
}

function lucideIcons() {
  const context = {};
  context.window = context;
  context.self = context;
  vm.createContext(context);
  vm.runInContext(read(`public${LUCIDE_FULL}`), context);
  return context.lucide.icons;
}

export function buildIconsFile() {
  const all = lucideIcons();
  for (const name of choices) {
    if (!Object.hasOwn(all, pascal(name))) throw new Error(`Ícone do seletor não encontrado no Lucide: ${name}`);
  }
  const icons = {};
  for (const name of usedIconNames()) {
    const node = all[pascal(name)];
    if (node) icons[name] = node[2];
  }
  const [, defaults] = all.Cake;
  return `// Gerado por scripts/build-icons.mjs (npm run icons:build). Não edite à mão.
// Ícones do Lucide 0.468.0 (ISC) que o site usa, com o mesmo createIcons() da biblioteca.
// Um ícone antigo que não está aqui pode carregar a biblioteca inteira nas páginas públicas.
(() => {
  const ICONS = ${JSON.stringify(icons)};
  const DEFAULTS = ${JSON.stringify(defaults)};
  const FULL = ${JSON.stringify(LUCIDE_FULL)};
  const SVG = 'http://www.w3.org/2000/svg';
  let loadingFull = false;

  function build(tag, attrs, children = []) {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
    for (const [childTag, childAttrs] of children) element.appendChild(build(childTag, childAttrs));
    return element;
  }

  function replace(element) {
    const name = element.getAttribute('data-lucide');
    const children = ICONS[name];
    if (!children) return false;
    const own = {};
    for (const attribute of element.attributes) own[attribute.name] = attribute.value;
    const classes = ['lucide', \`lucide-\${name}\`, ...(own.class || '').split(' ')]
      .map((item) => item.trim()).filter((item, index, list) => item && list.indexOf(item) === index);
    element.parentNode?.replaceChild(build('svg', { ...DEFAULTS, 'data-lucide': name, ...own, class: classes.join(' ') }, children), element);
    return true;
  }

  function loadFull() {
    if (loadingFull) return;
    loadingFull = true;
    const script = document.createElement('script');
    script.src = FULL;
    script.onload = () => window.lucide.createIcons();
    document.head.appendChild(script);
  }

  const api = {
    createIcons() {
      let missing = false;
      for (const element of document.querySelectorAll('[data-lucide]')) {
        if (element.namespaceURI === SVG) continue;
        if (!replace(element)) missing = true;
      }
      if (missing) loadFull();
    },
  };
  window.lucide = api;
})();
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(ROOT, 'public/script/icons.js'), buildIconsFile());
  console.log(`public/script/icons.js: ${usedIconNames().length} ícones.`);
}
