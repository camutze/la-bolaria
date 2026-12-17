// Respostas JSON, CORS e leitura de corpo das requisições.

export function responseJson(data, status, origin, extraHeaders = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  addCorsHeaders(headers, origin);
  return new Response(JSON.stringify(data), { status, headers });
}

export function addCorsHeaders(headers, origin) {
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'false');
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  headers.set('Access-Control-Max-Age', '86400');
}

/** localhost ou 127.0.0.1: o `wrangler dev`. Em produção a Cloudflare nunca entrega esse host ao Worker. */
export function isLocalHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

/**
 * Origem aceita: as do ALLOWED_ORIGINS e, só quando o próprio Worker roda em localhost
 * (`wrangler dev`), qualquer http://localhost:<porta> ou http://127.0.0.1:<porta>. Assim a
 * produção não precisa listar endereços locais (docs/SEGURANCA.md, S9).
 */
export function allowedOrigin(origin, env, url) {
  if (!origin) return true;
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowed.includes(origin)) return true;
  if (!url || !isLocalHostname(url.hostname)) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && isLocalHostname(parsed.hostname) && parsed.origin === origin;
  } catch {
    return false;
  }
}

export function base64UrlEncode(value) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function base64UrlDecode(value) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function readLimitedBody(request, limit) {
  const declaredBytes = Number(request.headers.get('Content-Length') || 0);
  if (declaredBytes > limit) return { error: 'O bloco enviado excede o limite permitido.' };
  if (!request.body) return { error: 'O bloco enviado está vazio.' };

  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return { error: 'O bloco enviado excede o limite permitido.' };
    }
    chunks.push(value);
  }
  if (!size) return { error: 'O bloco enviado está vazio.' };
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

const ascii = (bytes, start, end) => String.fromCharCode(...bytes.subarray(start, end));
// Assinatura dos primeiros bytes: só aceita foto de verdade com a extensão certa.
export const IMAGE_SIGNATURES = {
  webp: (bytes) => bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP',
  png: (bytes) => bytes.length >= 4 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG',
  jpg: (bytes) => bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8,
};

export function isHttpsUrl(value) {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

export const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

export const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
