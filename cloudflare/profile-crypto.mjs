import { base64UrlDecode, base64UrlEncode } from './http.mjs';

const encoder = new TextEncoder();
const base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_INFO = encoder.encode('super-admin-totp');
const PASSWORD_ITERATIONS = 10_000;
const RECOVERY_ITERATIONS = 1_000; // O código de reserva já tem 112 bits aleatórios.

function encodeBase32(bytes) {
  let buffer = 0;
  let bits = 0;
  let output = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += base32[(buffer >>> bits) & 31];
    }
  }
  if (bits) output += base32[(buffer << (5 - bits)) & 31];
  return output;
}

export function randomSessionVersion() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return bytes.reduce((value, byte) => value * 256 + byte, 0) || 1;
}

async function totpEncryptionKey(secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('la-bolaria-admin-profiles'), info: TOTP_INFO,
  }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function prepareTotpSetup(email, sessionSecret) {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await totpEncryptionKey(sessionSecret);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const secret = encodeBase32(bytes);
  const issuer = 'La Bolaria';
  const query = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return {
    secret,
    uri: `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?${query}`,
    encrypted: `v1.${base64UrlEncode(iv)}.${base64UrlEncode(ciphertext)}`,
  };
}

function equalBytes(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export async function matchTotpStep(code, encrypted, secret, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const [version, iv, ciphertext] = encrypted.split('.');
  if (version !== 'v1' || !iv || !ciphertext) return null;
  const key = await totpEncryptionKey(secret);
  let bytes;
  try {
    bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64UrlDecode(iv) }, key, base64UrlDecode(ciphertext));
  } catch {
    return null;
  }
  const hmac = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const current = Math.floor(now / 30_000);
  const candidate = encoder.encode(code);
  const matches = await Promise.all([current - 1, current, current + 1].map(async (step) => {
    const counter = new DataView(new ArrayBuffer(8));
    counter.setBigUint64(0, BigInt(step));
    const digest = new DataView(await crypto.subtle.sign('HMAC', hmac, counter));
    const offset = digest.getUint8(digest.byteLength - 1) & 15;
    const value = String((digest.getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
    return equalBytes(candidate, encoder.encode(value)) ? step : null;
  }));
  return matches[2] ?? matches[1] ?? matches[0];
}

async function deriveCredential(value, salt, secret, kind) {
  // Pepper do Worker antes do PBKDF2: uma cópia isolada do D1 não permite verificar senhas.
  const pepper = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const material = await crypto.subtle.sign('HMAC', pepper, encoder.encode(`la-bolaria-${kind}:\0${value}`));
  const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: base64UrlDecode(salt),
    iterations: kind === 'cashier' ? PASSWORD_ITERATIONS : RECOVERY_ITERATIONS,
  }, key, 256));
}

export async function hashCredential(value, secret, kind) {
  const salt = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: base64UrlEncode(await deriveCredential(value, salt, secret, kind)) };
}

export async function verifyCredential(value, { salt, hash }, secret, kind) {
  return equalBytes(await deriveCredential(value, salt, secret, kind), base64UrlDecode(hash));
}

export async function generateRecoveryCodes(secret) {
  const codes = Array.from({ length: 8 }, (_, index) =>
    `${index + 1}${base64UrlEncode(crypto.getRandomValues(new Uint8Array(14)))}`);
  const hashes = await Promise.all(codes.map((code) => hashCredential(code, secret, 'recovery')));
  return { codes, hashes: JSON.stringify(hashes) };
}
