// Boas-vindas do painel: saudação e nome de quem administra, guardados em `admin_settings`
// (tabela chave/valor da migration 0002, que o backup já leva e traz). Sem as chaves, vale o padrão.
import { readJson, responseJson } from './http.mjs';

export const DEFAULT_WELCOME = Object.freeze({
  managerGreeting: 'Seja bem-vinda,',
  managerName: 'Cléia Kochem',
});

const WELCOME_KEYS = { managerGreeting: 'manager_greeting', managerName: 'manager_name' };
const MAX_LENGTH = 60;

/** Saudação e nome para o cartão de login do painel (públicos: aparecem antes do login). */
export async function readWelcome(env) {
  const welcome = { ...DEFAULT_WELCOME };
  try {
    const { results = [] } = await env.DB.prepare(
      "SELECT key, value FROM admin_settings WHERE key IN ('manager_greeting', 'manager_name')",
    ).all();
    for (const [field, key] of Object.entries(WELCOME_KEYS)) {
      const row = results.find((item) => item.key === key);
      if (typeof row?.value === 'string' && row.value.trim()) welcome[field] = row.value;
    }
  } catch (error) {
    // Sem banco, a tela de login continua com o padrão.
    console.error('Não foi possível ler as boas-vindas do painel.', error);
  }
  return welcome;
}

/** PUT /api/admin/settings { managerGreeting, managerName }. Já passou pela sessão em handleAdmin. */
export async function handleSettingsAdmin(request, env, url, origin) {
  if (url.pathname !== '/api/admin/settings') return null;
  if (request.method === 'GET') return responseJson({ settings: await readWelcome(env) }, 200, origin);
  if (request.method !== 'PUT') return null;

  const body = await readJson(request);
  const values = {};
  for (const [field, label] of [['managerGreeting', 'a saudação'], ['managerName', 'o nome']]) {
    const value = typeof body?.[field] === 'string' ? body[field].trim().replace(/\s+/g, ' ') : '';
    if (!value || value.length > MAX_LENGTH) {
      return responseJson({ error: `Informe ${label} com até ${MAX_LENGTH} caracteres.` }, 400, origin);
    }
    values[field] = value;
  }
  await env.DB.batch(Object.entries(WELCOME_KEYS).map(([field, key]) => env.DB.prepare(
    'INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).bind(key, values[field])));
  return responseJson({ ok: true, settings: values }, 200, origin);
}
