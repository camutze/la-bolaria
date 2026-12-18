// Cliente mínimo do Chrome DevTools Protocol (WebSocket nativo do Node 24, sem dependências).
// Abre o Chromium sem janela, controla uma aba e tira capturas. Usado só por scripts/ajuda/.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Caminho do Chromium: CHROMIUM=/caminho, ou o primeiro que existir no PATH. */
function chromiumCommand() {
  return process.env.CHROMIUM || 'chromium';
}

export async function launchBrowser({ port = 9333 } = {}) {
  // O Chromium do snap só grava dentro de ~/snap/chromium; o perfil temporário fica lá.
  const base = join(homedir(), 'snap', 'chromium', 'common');
  let profile;
  try {
    profile = mkdtempSync(join(base, 'ajuda-capture-'));
  } catch {
    profile = mkdtempSync(join(homedir(), '.ajuda-capture-'));
  }
  const child = spawn(chromiumCommand(), [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    '--lang=pt-BR',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    'about:blank',
  ], {
    stdio: 'ignore',
    // Textos do próprio navegador (por exemplo, "Escolher arquivo") em português.
    env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR:pt' },
  });

  let version;
  for (let attempt = 0; attempt < 60 && !version; attempt += 1) {
    await sleep(250);
    version = await fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.json()).catch(() => null);
  }
  if (!version) {
    child.kill();
    throw new Error('O Chromium não abriu a porta de depuração. Defina CHROMIUM=/caminho/do/chromium.');
  }
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
  const pageTarget = targets.find((target) => target.type === 'page');
  const page = await connectPage(pageTarget.webSocketDebuggerUrl);

  return {
    page,
    async close() {
      page.socket.close();
      child.kill();
      await sleep(300);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

async function connectPage(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message} (${message.error.data || ''})`));
      else resolve(message.result);
    } else if (message.method && listeners.has(message.method)) {
      for (const listener of listeners.get(message.method)) listener(message.params);
    }
  });

  // Tempo limite em todo comando: uma janela de confirmação esquecida não trava o script.
  const send = (method, params = {}, timeout = 30000) => new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Tempo esgotado no comando ${method}`));
    }, timeout);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const once = (method, timeout = 20000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tempo esgotado esperando ${method}`)), timeout);
    const list = listeners.get(method) || [];
    const listener = (params) => {
      clearTimeout(timer);
      listeners.set(method, (listeners.get(method) || []).filter((item) => item !== listener));
      resolve(params);
    };
    list.push(listener);
    listeners.set(method, list);
  });

  // Confirmações e perguntas do painel (confirm/prompt): responde "OK" e o texto de `page.promptText`.
  listeners.set('Page.javascriptDialogOpening', [(params) => {
    send('Page.handleJavaScriptDialog', { accept: true, promptText: params.type === 'prompt' ? page.promptText : undefined }).catch(() => {});
  }]);

  await send('Page.enable');
  await send('Runtime.enable');
  // A página age como se estivesse sempre com o foco: sem isso, focus() não dispara focusin
  // quando a janela do Chromium perde o foco (o painel abre a edição dos links no focusin).
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // Datas e números do navegador no formato brasileiro (campos de data em dd/mm/aaaa).
  await send('Emulation.setLocaleOverride', { locale: 'pt-BR' }).catch(() => {});

  const page = {
    promptText: '',
    socket,
    send,
    /** Tamanho da tela; mobile ativa toque e o viewport do celular. */
    async viewport({ width, height, scale = 1, mobile = false }) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    },
    async goto(address, { settle = 900 } = {}) {
      const loaded = once('Page.loadEventFired');
      await send('Page.navigate', { url: address });
      await loaded;
      await page.waitFonts();
      await sleep(settle);
    },
    /** Roda uma expressão na página e devolve o valor (await incluso). */
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) {
        throw new Error(`Erro na página: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
      }
      return result.result.value;
    },
    async waitFor(selector, timeout = 10000) {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
        await sleep(150);
      }
      throw new Error(`Elemento não apareceu: ${selector}`);
    },
    /** Espera uma expressão da página ficar verdadeira. */
    async waitUntil(expression, timeout = 10000) {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (await page.evaluate(`Boolean(${expression})`)) return;
        await sleep(150);
      }
      throw new Error(`Condição não aconteceu: ${expression}`);
    },
    async waitFonts() {
      await page.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true');
    },
    /** Retângulo de um elemento em pixels CSS do documento (não só da tela). */
    async rect(selector) {
      return page.evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return { x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height };
      })()`);
    },
    /** Captura em WebP; clip em pixels CSS do documento. */
    async screenshot({ clip, quality = 82 } = {}) {
      const params = { format: 'webp', quality, captureBeyondViewport: Boolean(clip) };
      if (clip) params.clip = { ...clip, scale: 1 };
      const result = await send('Page.captureScreenshot', params);
      return Buffer.from(result.data, 'base64');
    },
    sleep,
  };
  return page;
}
