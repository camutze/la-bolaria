// Arquivos gerados no build (Tailwind compilado e ícones do Lucide) precisam estar em dia com o código.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildIconsFile, usedIconNames } from '../scripts/build-icons.mjs';

const TAILWIND_PAGES = ['public/linktree.html', 'public/pages/admin.html', 'public/pages/cardapio.html', 'public/pages/stores.html'];

test('tailwind.css está em dia (rode npm run css:build depois de usar uma classe nova)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailwind-'));
  try {
    const out = join(dir, 'tailwind.css');
    execFileSync('node_modules/.bin/tailwindcss', ['-c', 'tailwind.config.cjs', '-o', out, '--minify'], { stdio: 'pipe' });
    assert.equal(readFileSync('public/css/tailwind.css', 'utf8'), readFileSync(out, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('as páginas usam o Tailwind compilado, depois do style.css, sem o compilador no navegador', () => {
  assert.equal(existsSync('public/script/vendor/tailwind-3.4.17.js'), false);
  for (const path of TAILWIND_PAGES) {
    const html = readFileSync(path, 'utf8');
    assert.doesNotMatch(html, /tailwind\.config|tailwind-3\.4\.17/, path);
    const style = html.indexOf('css/style.css?v=');
    const tailwind = html.indexOf('css/tailwind.css?v=');
    assert.ok(style > 0 && tailwind > style, `${path}: tailwind.css vem depois do style.css (como o Tailwind do navegador fazia)`);
  }
});

test('icons.js está em dia (rode npm run icons:build depois de usar um ícone novo)', () => {
  assert.equal(readFileSync('public/script/icons.js', 'utf8'), buildIconsFile());
  const names = usedIconNames();
  for (const name of ['shopping-bag', 'trash-2', 'minus', 'plus', 'cake', 'link', 'utensils']) assert.ok(names.includes(name), name);
});

test('cardápio e Linktree carregam só os ícones usados; a biblioteca inteira fica para nomes desconhecidos', () => {
  for (const path of ['public/linktree.html', 'public/pages/cardapio.html']) {
    const html = readFileSync(path, 'utf8');
    assert.match(html, /<script src="\/script\/icons\.js\?v=\d+"><\/script>/, path);
    assert.doesNotMatch(html, /lucide-0\.468\.0\.min\.js/, path);
  }
  assert.match(readFileSync('public/script/icons.js', 'utf8'), /"\/script\/vendor\/lucide-0\.468\.0\.min\.js"/);
  assert.ok(existsSync('public/script/vendor/lucide-0.468.0.min.js'));
});

test('CSS e JS locais são chamados com ?v=N (ficam 30 dias no cache do navegador; ver security-headers.mjs)', async () => {
  const { STATIC_CACHE_PATHS } = await import('../cloudflare/security-headers.mjs');
  assert.ok(STATIC_CACHE_PATHS.includes('/css/*') && STATIC_CACHE_PATHS.includes('/script/*'));
  const pages = ['public/linktree.html', ...readdirSync('public/pages').map((name) => `public/pages/${name}`)];
  for (const path of pages) {
    const html = readFileSync(path, 'utf8');
    for (const [, address] of html.matchAll(/(?:src|href)="([^"]+\.(?:m?js|css)(?:\?[^"]*)?)"/g)) {
      if (/^https:/.test(address)) continue;
      assert.match(address, /\?v=\d+$/, `${path}: ${address} sem ?v=N`);
    }
  }
});
