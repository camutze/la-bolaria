// Registro dos fechamentos de caixa por loja (I21), em admin_settings.register_closing:
//   { units: { <unitId>: { manualAt, autoAt, autoName, autoPath, autoCount, autoError, autoErrorAt } } }
// O fechamento manual grava `manualAt`; o automático (register-closing.mjs) pula a loja que alguém
// fechou nas últimas 24 h e grava o resultado, que o painel mostra perto de "Fechar caixa".
export const REGISTER_CLOSING_KEY = 'register_closing';

export async function loadClosingState(env) {
  const row = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?').bind(REGISTER_CLOSING_KEY).first();
  try {
    const value = JSON.parse(row?.value || '{}');
    return { units: value && typeof value.units === 'object' && value.units ? value.units : {} };
  } catch {
    return { units: {} };
  }
}

export async function saveClosingState(env, state) {
  await env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(REGISTER_CLOSING_KEY, JSON.stringify(state)).run();
}

/** Atualiza só os campos de uma loja (lê de novo para não perder o que outra loja gravou). */
export async function updateUnitClosing(env, unitId, fields) {
  const state = await loadClosingState(env);
  state.units[unitId] = { ...(state.units[unitId] || {}), ...fields };
  await saveClosingState(env, state);
}

/** Fechamento manual: `unitIds` null = todas as lojas cadastradas. */
export async function recordManualClosing(env, unitIds, at = Date.now()) {
  const ids = unitIds || ((await env.DB.prepare('SELECT id FROM units').all()).results || []).map((unit) => unit.id);
  if (!ids.length) return;
  const state = await loadClosingState(env);
  for (const id of ids) state.units[id] = { ...(state.units[id] || {}), manualAt: at };
  await saveClosingState(env, state);
}
