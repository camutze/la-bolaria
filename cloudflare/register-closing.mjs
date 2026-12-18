// Fechamento de caixa automático (I21), no Cron das 3h05 às 3h55 (AUTO_CLOSING_CRON, a cada 10 min).
//
// Só roda na loja que NINGUÉM fechou: se alguém fechou o caixa dela nas últimas 24 h (manualAt), pula.
// Cada execução fecha UMA loja (no máximo MAX_AUTO_ORDERS pedidos; o resto, na execução seguinte), para caber nos limites do plano
// grátis (10 ms de CPU e 50 subrequisições; o backup das 3h já usa até ~45 numa execução própria).
//
// Passos: lê os pedidos decididos da loja (aprovados, rejeitados e cancelados), monta o .xlsx no
// Worker com o mesmo motor do painel (public/script/xlsx.mjs, ZIP sem compressão), envia ao Drive em
// "Fechamento caixa / ano / mês" e SÓ ENTÃO apaga esses pedidos. Se o Drive falhar ou não estiver
// conectado, não apaga nada e grava o erro, que o painel mostra perto de "Fechar caixa".
//
// Às 3h já é o dia seguinte em Brasília: encomendas aprovadas para hoje em diante ficam de fora
// (ainda vão ser entregues). Pendentes nunca entram.
import { zipSync } from 'fflate';
import { buildXlsx, closingWorkbookSheets } from '../public/script/xlsx.mjs';
import { saveClosingToDrive } from './drive-closing.mjs';
import { NO_STORE, responseJson } from './http.mjs';
import { orderForAdmin } from './orders.mjs';
import { loadClosingState, updateUnitClosing } from './register-closing-state.mjs';
import { brasiliaToday } from './schedule.mjs';

export const AUTO_CLOSING_CRON = '5,15,25,35,45,55 6 * * *';
// ~3 ms para montar 40 pedidos no Node (o 1º cálculo, a frio, chega a ~9 ms): o resto fica para a
// execução seguinte, 10 min depois.
export const MAX_AUTO_ORDERS = 40;
const INTERRUPTED = 'O fechamento automático foi interrompido antes de terminar. Feche o caixa manualmente.';
const MANUAL_SKIP_MS = 24 * 60 * 60 * 1000;
// Uma loja que falhou nesta madrugada não é tentada de novo antes da próxima (não trava as outras).
const FAILED_RETRY_MS = 12 * 60 * 60 * 1000;

const DECIDED = "status IN ('approved', 'rejected', 'cancelled')";
const NOT_UPCOMING = "NOT (status = 'approved' AND scheduled_date IS NOT NULL AND scheduled_date >= ?)";

/** Próxima loja a fechar: tem pedidos para fechar, ninguém fechou em 24 h e não falhou nesta madrugada. */
export function nextAutoClosingUnit(candidates, state, now) {
  return candidates.find(({ unit_id: unitId }) => {
    const info = state.units[unitId] || {};
    if (Number.isFinite(info.manualAt) && now - info.manualAt < MANUAL_SKIP_MS) return false;
    if (Number.isFinite(info.autoErrorAt) && now - info.autoErrorAt < FAILED_RETRY_MS
      && !(Number.isFinite(info.autoAt) && info.autoAt > info.autoErrorAt)) return false;
    return true;
  })?.unit_id || '';
}

export async function runAutoClosing(env, now = Date.now()) {
  const today = brasiliaToday(now).date;
  const candidates = (await env.DB.prepare(
    `SELECT unit_id, COUNT(*) AS n FROM orders WHERE ${DECIDED} AND ${NOT_UPCOMING} GROUP BY unit_id ORDER BY unit_id`,
  ).bind(today).all()).results || [];
  if (!candidates.length) return { skipped: 'nothing-to-close' };
  const state = await loadClosingState(env);
  const unitId = nextAutoClosingUnit(candidates, state, now);
  if (!unitId) return { skipped: 'not-eligible' };

  const rows = (await env.DB.prepare(
    `SELECT orders.*, units.name AS unit_name, units.slug AS unit_slug, units.schedule_config AS unit_schedule_config
       FROM orders JOIN units ON units.id = orders.unit_id
      WHERE orders.unit_id = ? AND orders.${DECIDED} AND ${NOT_UPCOMING.replace(/(status|scheduled_date)/g, 'orders.$1')}
      ORDER BY orders.created_at, orders.id LIMIT ${MAX_AUTO_ORDERS}`,
  ).bind(unitId, today).all()).results || [];
  if (!rows.length) return { skipped: 'nothing-to-close' };

  // Marca a tentativa antes do trabalho pesado: se a execução for cortada (limite de CPU), a loja
  // conta como falha e não é repetida nesta madrugada (evita planilhas repetidas no Drive).
  await updateUnitClosing(env, unitId, { autoError: INTERRUPTED, autoErrorAt: now });
  try {
    const orders = rows.map(orderForAdmin);
    const bytes = buildXlsx(closingWorkbookSheets(orders, { cashier: '', closedAt: now }), { zip: zipSync, level: 0 });
    const drive = await saveClosingToDrive(env, { closedAt: now, bytes, slug: rows[0].unit_slug || '' });
    if (!drive.saved) {
      await updateUnitClosing(env, unitId, { autoError: 'O Google Drive não está conectado.', autoErrorAt: now });
      return { unitId, saved: false };
    }
    // Só depois de a planilha estar no Drive: apaga exatamente os pedidos que foram nela.
    const deleted = await env.DB.prepare(
      `DELETE FROM orders WHERE unit_id = ? AND ${DECIDED} AND id IN (SELECT value FROM json_each(?))`,
    ).bind(unitId, JSON.stringify(rows.map((row) => row.id))).run();
    await updateUnitClosing(env, unitId, {
      autoAt: now, autoName: drive.name, autoPath: drive.path, autoCount: rows.length, autoError: null, autoErrorAt: null,
    });
    return { unitId, saved: true, deleted: deleted.meta?.changes ?? rows.length };
  } catch (error) {
    console.error('Automatic register closing failed', error);
    await updateUnitClosing(env, unitId, {
      autoError: String(error?.message || 'Erro desconhecido.').slice(0, 200), autoErrorAt: now,
    }).catch(() => {});
    return { unitId, error: error?.message };
  }
}

/** GET /api/admin/orders/closing-status: o último fechamento (manual e automático) de cada loja. */
export async function handleClosingStatusAdmin(request, env, url, origin, cashierUnitId = '') {
  if (url.pathname !== '/api/admin/orders/closing-status' || request.method !== 'GET') return null;
  const state = await loadClosingState(env);
  const units = ((await env.DB.prepare('SELECT id, name FROM units ORDER BY name').all()).results || [])
    .filter((unit) => !cashierUnitId || unit.id === cashierUnitId)
    .map((unit) => {
      const info = state.units[unit.id] || {};
      const number = (value) => (Number.isFinite(value) ? value : null);
      return {
        unitId: unit.id,
        unitName: unit.name,
        manualAt: number(info.manualAt),
        autoAt: number(info.autoAt),
        autoName: typeof info.autoName === 'string' ? info.autoName : '',
        autoPath: typeof info.autoPath === 'string' ? info.autoPath : '',
        autoCount: number(info.autoCount),
        autoError: typeof info.autoError === 'string' ? info.autoError : '',
        autoErrorAt: number(info.autoErrorAt),
      };
    });
  return responseJson({ units }, 200, origin, NO_STORE);
}
