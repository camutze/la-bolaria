// Motoboys: cadastro por loja (Super Admin), vínculo/ordenação/despacho de entregas e contador (I33).
import { sessionSecret, signature } from './auth.mjs';
import { base64UrlEncode, NO_STORE, readJson, responseJson } from './http.mjs';
import { COURIER_AUTO_COMPLETE_MS, completeStaleProgress } from './order-tracking.mjs';

const COURIER_ID = /^[a-f0-9-]{8,64}$/i;
const UNIT_ID = /^[a-z0-9-]{1,100}$/i;
const COURIER_START_TTL_SECONDS = 24 * 60 * 60;
const COURIER_SIG_LENGTH = 16;
const MAX_BATCH_ORDERS = 30;
const MAX_MAPS_STOPS = 9;
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_USER_AGENT = 'LaBolaria/1.0 (https://la.bolaria.workers.dev)';
const geocodeCache = new Map();

export function normalizeCourierPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : '';
}

/** Distância aproximada em km entre duas coordenadas (fórmula de Haversine). */
export function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Ordena paradas pela menor distância saindo de `originCoords` (Vizinho Mais Próximo + 2-opt).
 * Paradas sem coordenadas (`coords == null`) ficam no final na ordem original.
 */
export function optimizeDeliveryOrder(originCoords, stops) {
  const matched = stops.filter((stop) => stop.coords && Number.isFinite(stop.coords.lat) && Number.isFinite(stop.coords.lon));
  const unmatched = stops.filter((stop) => !stop.coords || !Number.isFinite(stop.coords.lat) || !Number.isFinite(stop.coords.lon));
  if (matched.length <= 1) return { ordered: [...matched, ...unmatched], unmatched };

  const start = originCoords && Number.isFinite(originCoords.lat) && Number.isFinite(originCoords.lon)
    ? originCoords
    : matched[0].coords;
  const remaining = [...matched];
  const route = [];
  let cursor = start;
  while (remaining.length) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const dist = haversineKm(cursor, remaining[i].coords);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    route.push(picked);
    cursor = picked.coords;
  }

  // Refinamento 2-opt para eliminar cruzamentos na rota aberta (saindo de `start`).
  const routeDistance = (list) => {
    let total = haversineKm(start, list[0].coords);
    for (let i = 1; i < list.length; i += 1) total += haversineKm(list[i - 1].coords, list[i].coords);
    return total;
  };
  if (route.length >= 3) {
    let improved = true;
    let bestDist = routeDistance(route);
    while (improved) {
      improved = false;
      for (let i = 0; i < route.length - 1; i += 1) {
        for (let k = i + 1; k < route.length; k += 1) {
          const candidate = [
            ...route.slice(0, i),
            ...route.slice(i, k + 1).reverse(),
            ...route.slice(k + 1),
          ];
          const dist = routeDistance(candidate);
          if (dist + 1e-6 < bestDist) {
            route.splice(0, route.length, ...candidate);
            bestDist = dist;
            improved = true;
          }
        }
      }
    }
  }
  return { ordered: [...route, ...unmatched], unmatched };
}

/** Geocodifica um endereço via OpenStreetMap/Nominatim (gratuito, com cache em memória). */
async function geocodeAddress(address, fetcher = fetch) {
  const clean = String(address || '').trim();
  if (!clean) return null;
  const key = clean.toLowerCase();
  if (geocodeCache.has(key)) return geocodeCache.get(key);

  const queryOnce = async (q) => {
    const params = new URLSearchParams({
      q,
      format: 'json',
      limit: '1',
      countrycodes: 'br',
    });
    const res = await fetcher(`${NOMINATIM_URL}?${params}`, {
      headers: {
        'User-Agent': NOMINATIM_USER_AGENT,
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    const first = Array.isArray(rows) ? rows[0] : null;
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  };

  let coords = null;
  try {
    coords = await queryOnce(clean);
    if (!coords && !/curitiba/i.test(clean)) {
      coords = await queryOnce(`${clean}, Curitiba, PR, Brasil`);
    }
  } catch {
    coords = null;
  }
  if (geocodeCache.size > 300) geocodeCache.clear();
  if (coords) geocodeCache.set(key, coords);
  return coords;
}

/**
 * Rota gratuita do Google Maps com várias paradas na ordem escolhida (até 9 paradas:
 * 8 waypoints + destination). Sem `origin`, o Google Maps parte automaticamente de
 * "Seu local" (GPS atual do motoboy): Seu local → Endereço 1 → … → Endereço N (I34).
 */
export function buildCourierRouteUrl(addresses) {
  const stops = (addresses || [])
    .map((addr) => String(addr || '').trim())
    .filter(Boolean)
    .slice(0, MAX_MAPS_STOPS);
  if (!stops.length) return '';
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (stops.length > 1) {
    url.searchParams.set('waypoints', stops.slice(0, -1).join('|'));
  }
  url.searchParams.set('destination', stops[stops.length - 1]);
  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}

function sameText(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Token assinado para o link /m/<token> ("Iniciar entrega" do motoboy, válido por 24 h). */
export async function createCourierStartToken(courierId, secret, nowMs = Date.now()) {
  if (!secret || !COURIER_ID.test(courierId)) return '';
  const issuedAt = Math.floor(nowMs / 1000);
  const sig = base64UrlEncode(await signature(`courier-start:${courierId}:${issuedAt}`, secret)).slice(0, COURIER_SIG_LENGTH);
  return `${courierId}.${issuedAt}.${sig}`;
}

export async function verifyCourierStartToken(token, secret, nowMs = Date.now()) {
  if (!secret || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [courierId, rawTs, sig] = parts;
  if (!COURIER_ID.test(courierId) || !/^\d{9,12}$/.test(rawTs) || !/^[A-Za-z0-9_-]{16}$/.test(sig)) return null;
  const issuedAt = Number(rawTs);
  const nowSec = Math.floor(nowMs / 1000);
  if (issuedAt > nowSec + 300 || nowSec - issuedAt > COURIER_START_TTL_SECONDS) return null;
  const expected = base64UrlEncode(await signature(`courier-start:${courierId}:${issuedAt}`, secret)).slice(0, COURIER_SIG_LENGTH);
  if (!sameText(expected, sig)) return null;
  return { courierId, issuedAt };
}

function brasiliaTime(ms) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}

function renderCourierStartHtml({ title, body }) {
  return new Response(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(title)} · La Bolaria</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAF6EE; color: #2F3C1E; padding: 1.25rem; }
    .card { max-width: 28rem; margin: 1.5rem auto; background: #fff; border-radius: 1.5rem; padding: 1.5rem; box-shadow: 0 12px 30px -12px rgba(47,60,30,.22); border: 1px solid rgba(150,176,138,.35); }
    h1 { margin: 0 0 .5rem; font-size: 1.4rem; }
    p { margin: .5rem 0; line-height: 1.45; }
    .btn { display: block; width: 100%; box-sizing: border-box; text-align: center; text-decoration: none; border: 0; border-radius: 999px; padding: .95rem 1.25rem; font-size: 1rem; font-weight: 700; cursor: pointer; margin-top: 1rem; }
    .btn-primary { background: #688048; color: #fff; }
    .btn-gold { background: #E3B45A; color: #2F3C1E; }
    .badge { display: inline-block; background: #E8F5EA; color: #2F3C1E; font-weight: 700; padding: .35rem .8rem; border-radius: 999px; font-size: .85rem; margin-bottom: .75rem; }
    ol { padding-left: 1.25rem; margin: .75rem 0; }
    li { margin: .45rem 0; font-size: .95rem; }
    .muted { font-size: .85rem; color: #546244; }
  </style>
</head>
<body>
  <main class="card">${body}</main>
</body>
</html>`, {
    status: 200,
    headers: {
      ...NO_STORE,
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

/**
 * Rota pública assinada `/m/<token>` (GET exibe botão; POST inicia entrega e ativa timer de 1h).
 * Usar POST evita que a prévia automática do WhatsApp dispare o timer antes do motoboy tocar.
 */
export async function handleCourierStartPage(request, env, url, token) {
  const secret = sessionSecret(env, url);
  const verified = await verifyCourierStartToken(token, secret);
  if (!verified) {
    return renderCourierStartHtml({
      title: 'Link expirado',
      body: '<h1>Link inválido ou expirado</h1><p>Peça à loja para despachar a rota novamente no painel.</p>',
    });
  }

  const now = Date.now();
  await completeStaleProgress(env, now);

  const courier = await env.DB.prepare(
    `SELECT couriers.*, units.name AS unit_name
     FROM couriers JOIN units ON units.id = couriers.unit_id
     WHERE couriers.id = ?`,
  ).bind(verified.courierId).first();
  if (!courier) {
    return renderCourierStartHtml({
      title: 'Motoboy não encontrado',
      body: '<h1>Motoboy não encontrado</h1><p>Confirme com a loja antes de sair.</p>',
    });
  }

  if (request.method === 'POST') {
    const autoDeliverAt = now + COURIER_AUTO_COMPLETE_MS;
    await env.DB.prepare(
      `UPDATE orders
       SET progress = 'out_for_delivery', progress_updated_at = ?, progress_auto = 0, auto_deliver_at = ?
       WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
         AND COALESCE(progress, 'preparing') != 'delivered'`,
    ).bind(now, autoDeliverAt, courier.id).run();
    return Response.redirect(new URL(url.pathname, url.origin), 303);
  }

  const activeOrders = (await env.DB.prepare(
    `SELECT id, customer_name, delivery_address, delivery_order, progress, auto_deliver_at
     FROM orders
     WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
       AND COALESCE(progress, 'preparing') != 'delivered'
     ORDER BY COALESCE(delivery_order, 999999) ASC, created_at ASC`,
  ).bind(courier.id).all()).results || [];

  if (!activeOrders.length) {
    return renderCourierStartHtml({
      title: 'Entregas concluídas',
      body: `<span class="badge">La Bolaria ${escapeHtml(courier.unit_name)}</span>
        <h1>✅ Todas as entregas foram concluídas!</h1>
        <p>Olá, <strong>${escapeHtml(courier.name)}</strong>. Não há entregas pendentes nesta rota.</p>`,
    });
  }

  const routeUrl = buildCourierRouteUrl(activeOrders.map((order) => order.delivery_address));
  const startedAtList = activeOrders.map((o) => Number(o.auto_deliver_at || 0)).filter((v) => v > 0);
  const allStarted = startedAtList.length === activeOrders.length;
  const stopsList = `<ol>${activeOrders.map((o) => `<li><strong>${escapeHtml(o.customer_name)}</strong> — ${escapeHtml(o.delivery_address)}</li>`).join('')}</ol>`;

  if (allStarted) {
    const endMs = Math.max(...startedAtList);
    const leftMin = Math.max(1, Math.ceil((endMs - now) / 60000));
    return renderCourierStartHtml({
      title: 'Entrega iniciada',
      body: `<span class="badge">🛵 Entrega iniciada · La Bolaria ${escapeHtml(courier.unit_name)}</span>
        <h1>Boa entrega, ${escapeHtml(courier.name)}!</h1>
        <p>⏱️ Os <strong>${activeOrders.length}</strong> pedido(s) serão marcados como <strong>entregues automaticamente em ~${leftMin} min</strong> (às ${escapeHtml(brasiliaTime(endMs))}).</p>
        ${stopsList}
        ${routeUrl ? `<a class="btn btn-gold" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Abrir rota no Google Maps</a>` : ''}`,
    });
  }

  return renderCourierStartHtml({
    title: 'Iniciar entrega',
    body: `<span class="badge">La Bolaria ${escapeHtml(courier.unit_name)}</span>
      <h1>Olá, ${escapeHtml(courier.name)}!</h1>
      <p>Você tem <strong>${activeOrders.length}</strong> ${activeOrders.length === 1 ? 'entrega' : 'entregas'} nesta rota:</p>
      ${stopsList}
      <form method="POST" action="${escapeHtml(url.pathname)}">
        <button type="submit" class="btn btn-primary">🛵 Iniciar entrega agora</button>
      </form>
      <p class="muted">Ao iniciar, o sistema conta <strong>1 hora</strong> e marca como entregue automaticamente.</p>
      ${routeUrl ? `<a class="btn btn-gold" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener noreferrer">🗺️ Ver rota no Google Maps</a>` : ''}`,
  });
}

function courierView(row, stats = null) {
  return {
    id: row.id,
    unitId: row.unit_id,
    name: row.name,
    phone: row.phone,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deliveredCount: Number(stats?.delivered_count || 0),
    deliveredFeeCents: Number(stats?.delivered_fee_cents || 0),
    assignedCount: Number(stats?.assigned_count || 0),
  };
}

/**
 * Rotas de motoboys:
 * - GET /api/admin/couriers[?unit=<id>]: Super Admin ou Caixa (escopado na loja do Caixa).
 * - POST /api/admin/couriers, PUT|DELETE /api/admin/couriers/<id>: somente Super Admin.
 * - POST /api/admin/couriers/<id>/(assign|unassign|reorder|dispatch|deliver): Super Admin ou Caixa da loja.
 */
export async function handleCouriersAdmin(request, env, url, origin, cashierUnitId = '') {
  const { pathname } = url;
  const { method } = request;
  if (!pathname.startsWith('/api/admin/couriers')) return null;

  const onlySuperAdmin = () => responseJson({ error: 'Somente o Super Admin pode cadastrar ou editar motoboys.' }, 403, origin);
  const outsideStore = () => responseJson({ error: 'O Caixa só pode operar entregas da própria loja.' }, 403, origin);

  // Listagem com contadores de entregas feitas e frete acumulado (pedidos ainda abertos no caixa).
  if (pathname === '/api/admin/couriers' && method === 'GET') {
    const requestedUnit = cashierUnitId || (url.searchParams.get('unit') || '').trim();
    if (requestedUnit && !UNIT_ID.test(requestedUnit)) {
      return responseJson({ error: 'Loja inválida.' }, 400, origin);
    }
    await completeStaleProgress(env, Date.now(), requestedUnit);
    const where = requestedUnit ? 'WHERE unit_id = ?' : '';
    const binds = requestedUnit ? [requestedUnit] : [];
    const [couriersResult, statsResult] = await Promise.all([
      env.DB.prepare(`SELECT * FROM couriers ${where} ORDER BY active DESC, name ASC`).bind(...binds).all(),
      env.DB.prepare(
        `SELECT courier_id,
                SUM(CASE WHEN progress = 'delivered' THEN 1 ELSE 0 END) AS delivered_count,
                SUM(CASE WHEN progress = 'delivered' THEN COALESCE(delivery_fee_cents, 0) ELSE 0 END) AS delivered_fee_cents,
                SUM(CASE WHEN COALESCE(progress, 'preparing') != 'delivered' THEN 1 ELSE 0 END) AS assigned_count
         FROM orders
         WHERE status = 'approved' AND closed_at IS NULL AND courier_id IS NOT NULL ${requestedUnit ? 'AND unit_id = ?' : ''}
         GROUP BY courier_id`,
      ).bind(...binds).all(),
    ]);
    const statsById = new Map((statsResult.results || []).map((row) => [row.courier_id, row]));
    const couriers = (couriersResult.results || []).map((row) => courierView(row, statsById.get(row.id)));
    return responseJson({ couriers }, 200, origin, NO_STORE);
  }

  // Criar motoboy (somente Super Admin).
  if (pathname === '/api/admin/couriers' && method === 'POST') {
    if (cashierUnitId) return onlySuperAdmin();
    const body = await readJson(request);
    const unitId = typeof body?.unitId === 'string' ? body.unitId.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const phone = normalizeCourierPhone(body?.phone);
    if (!UNIT_ID.test(unitId)) return responseJson({ error: 'Escolha a loja do motoboy.' }, 400, origin);
    if (!name || name.length > 80) return responseJson({ error: 'Informe o nome do motoboy (até 80 caracteres).' }, 400, origin);
    if (!phone) return responseJson({ error: 'Informe um WhatsApp válido com DDD.' }, 400, origin);
    const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
    if (!unit) return responseJson({ error: 'Loja não encontrada.' }, 404, origin);

    const now = Date.now();
    const id = crypto.randomUUID();
    const active = body?.active === false ? 0 : 1;
    await env.DB.prepare(
      'INSERT INTO couriers (id, unit_id, name, phone, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(id, unitId, name, phone, active, now, now).run();
    return responseJson({
      courier: courierView({ id, unit_id: unitId, name, phone, active, created_at: now, updated_at: now }),
    }, 201, origin, NO_STORE);
  }

  // Editar ou excluir motoboy (somente Super Admin).
  const itemMatch = /^\/api\/admin\/couriers\/([^/]+)$/.exec(pathname);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]);
    if (!COURIER_ID.test(id)) return responseJson({ error: 'Motoboy inválido.' }, 400, origin);

    if (method === 'PUT') {
      if (cashierUnitId) return onlySuperAdmin();
      const existing = await env.DB.prepare('SELECT * FROM couriers WHERE id = ?').bind(id).first();
      if (!existing) return responseJson({ error: 'Motoboy não encontrado.' }, 404, origin);
      const body = await readJson(request);
      const name = typeof body?.name === 'string' ? body.name.trim() : existing.name;
      const phone = body?.phone !== undefined ? normalizeCourierPhone(body.phone) : existing.phone;
      const active = body?.active === undefined ? existing.active : (body.active ? 1 : 0);
      if (!name || name.length > 80) return responseJson({ error: 'Informe o nome do motoboy (até 80 caracteres).' }, 400, origin);
      if (!phone) return responseJson({ error: 'Informe um WhatsApp válido com DDD.' }, 400, origin);
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('UPDATE couriers SET name = ?, phone = ?, active = ?, updated_at = ? WHERE id = ?')
          .bind(name, phone, active, now, id),
        // Mantém o nome atualizado nos pedidos ainda não entregues/fechados.
        env.DB.prepare("UPDATE orders SET courier_name = ? WHERE courier_id = ? AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'")
          .bind(name, id),
      ]);
      return responseJson({
        courier: courierView({ ...existing, name, phone, active, updated_at: now }),
      }, 200, origin, NO_STORE);
    }

    if (method === 'DELETE') {
      if (cashierUnitId) return onlySuperAdmin();
      const existing = await env.DB.prepare('SELECT id FROM couriers WHERE id = ?').bind(id).first();
      if (!existing) return responseJson({ error: 'Motoboy não encontrado.' }, 404, origin);
      await env.DB.batch([
        // Preserva courier_name nos pedidos já entregues/histórico; limpa vínculo nos não entregues.
        env.DB.prepare("UPDATE orders SET courier_id = NULL, courier_name = NULL, delivery_order = NULL WHERE courier_id = ? AND COALESCE(progress, 'preparing') != 'delivered'")
          .bind(id),
        env.DB.prepare('UPDATE orders SET courier_id = NULL WHERE courier_id = ?').bind(id),
        env.DB.prepare('DELETE FROM couriers WHERE id = ?').bind(id),
      ]);
      return responseJson({ ok: true }, 200, origin, NO_STORE);
    }
  }

  // Ações operacionais de entrega: assign, unassign, reorder, optimize, dispatch, deliver.
  const actionMatch = /^\/api\/admin\/couriers\/([^/]+)\/(assign|unassign|reorder|optimize|dispatch|deliver)$/.exec(pathname);
  if (!actionMatch || method !== 'POST') return null;

  const courierId = decodeURIComponent(actionMatch[1]);
  const action = actionMatch[2];
  if (!COURIER_ID.test(courierId)) return responseJson({ error: 'Motoboy inválido.' }, 400, origin);

  const courier = await env.DB.prepare(
    `SELECT couriers.*, units.name AS unit_name, units.delivery_origin_address AS unit_delivery_origin
     FROM couriers JOIN units ON units.id = couriers.unit_id
     WHERE couriers.id = ?`,
  ).bind(courierId).first();
  if (!courier) return responseJson({ error: 'Motoboy não encontrado.' }, 404, origin);
  if (cashierUnitId && courier.unit_id !== cashierUnitId) return outsideStore();

  const body = (await readJson(request)) || {};

  if (action === 'assign') {
    if (courier.active !== 1) return responseJson({ error: 'Este motoboy está inativo.' }, 409, origin);
    const orderIds = Array.isArray(body.orderIds)
      ? [...new Set(body.orderIds.filter((value) => typeof value === 'string' && value.trim()))]
      : [];
    if (!orderIds.length || orderIds.length > MAX_BATCH_ORDERS) {
      return responseJson({ error: 'Selecione entre 1 e 30 pedidos para vincular.' }, 400, origin);
    }
    const found = (await env.DB.prepare(
      `SELECT id, unit_id, fulfillment, status, closed_at, progress
       FROM orders WHERE id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(orderIds)).all()).results || [];
    if (found.length !== orderIds.length) {
      return responseJson({ error: 'Um ou mais pedidos não foram encontrados.' }, 404, origin);
    }
    for (const order of found) {
      if (order.unit_id !== courier.unit_id) {
        return responseJson({ error: 'Só é possível vincular pedidos da mesma loja do motoboy.' }, 409, origin);
      }
      if (order.status !== 'approved' || order.closed_at !== null || order.fulfillment !== 'delivery') {
        return responseJson({ error: 'Apenas pedidos aprovados de entrega podem ir para o motoboy.' }, 409, origin);
      }
      if (order.progress === 'delivered') {
        return responseJson({ error: 'Não é possível vincular um pedido que já foi entregue.' }, 409, origin);
      }
    }
    const maxRow = await env.DB.prepare(
      "SELECT COALESCE(MAX(delivery_order), 0) AS max_order FROM orders WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'",
    ).bind(courierId).first();
    let nextOrder = Number(maxRow?.max_order || 0);
    await env.DB.batch(orderIds.map((orderId) => {
      nextOrder += 1;
      return env.DB.prepare('UPDATE orders SET courier_id = ?, courier_name = ?, delivery_order = ? WHERE id = ?')
        .bind(courierId, courier.name, nextOrder, orderId);
    }));
    return responseJson({ ok: true, assigned: orderIds.length }, 200, origin, NO_STORE);
  }

  if (action === 'unassign') {
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId) return responseJson({ error: 'Informe o pedido para desvincular.' }, 400, origin);
    const result = await env.DB.prepare(
      "UPDATE orders SET courier_id = NULL, courier_name = NULL, delivery_order = NULL WHERE id = ? AND courier_id = ? AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'",
    ).bind(orderId, courierId).run();
    if (!result.meta?.changes) return responseJson({ error: 'Pedido não está vinculado a este motoboy.' }, 404, origin);
    return responseJson({ ok: true }, 200, origin, NO_STORE);
  }

  if (action === 'reorder') {
    const orderIds = Array.isArray(body.orderIds)
      ? [...new Set(body.orderIds.filter((value) => typeof value === 'string' && value.trim()))]
      : [];
    if (!orderIds.length || orderIds.length > MAX_BATCH_ORDERS) {
      return responseJson({ error: 'Informe a ordem dos pedidos.' }, 400, origin);
    }
    await env.DB.batch(orderIds.map((orderId, index) => env.DB.prepare(
      "UPDATE orders SET delivery_order = ? WHERE id = ? AND courier_id = ? AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'",
    ).bind(index + 1, orderId, courierId)));
    return responseJson({ ok: true }, 200, origin, NO_STORE);
  }

  if (action === 'optimize') {
    const activeOrders = (await env.DB.prepare(
      `SELECT id, customer_name, delivery_address, created_at, delivery_order
       FROM orders
       WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
         AND COALESCE(progress, 'preparing') != 'delivered'
       ORDER BY COALESCE(delivery_order, 999999) ASC, created_at ASC`,
    ).bind(courierId).all()).results || [];
    if (activeOrders.length < 2) {
      return responseJson({
        ok: true,
        orderedIds: activeOrders.map((order) => order.id),
        matchedCount: activeOrders.length,
        unmatchedCount: 0,
        unmatchedNames: [],
      }, 200, origin, NO_STORE);
    }
    const originCoords = await geocodeAddress(courier.unit_delivery_origin || '');
    const stops = [];
    for (const order of activeOrders) {
      const coords = await geocodeAddress(order.delivery_address);
      stops.push({ ...order, coords });
    }
    const { ordered, unmatched } = optimizeDeliveryOrder(originCoords, stops);
    await env.DB.batch(ordered.map((order, index) => env.DB.prepare(
      "UPDATE orders SET delivery_order = ? WHERE id = ? AND courier_id = ? AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'",
    ).bind(index + 1, order.id, courierId)));
    return responseJson({
      ok: true,
      orderedIds: ordered.map((order) => order.id),
      matchedCount: ordered.length - unmatched.length,
      unmatchedCount: unmatched.length,
      unmatchedNames: unmatched.map((order) => order.customer_name),
    }, 200, origin, NO_STORE);
  }

  if (action === 'dispatch') {
    const orderIds = Array.isArray(body.orderIds)
      ? [...new Set(body.orderIds.filter((value) => typeof value === 'string' && value.trim()))]
      : [];
    const now = Date.now();
    const updates = [];
    if (orderIds.length && orderIds.length <= MAX_BATCH_ORDERS) {
      orderIds.forEach((orderId, index) => {
        updates.push(env.DB.prepare(
          "UPDATE orders SET delivery_order = ? WHERE id = ? AND courier_id = ? AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'",
        ).bind(index + 1, orderId, courierId));
      });
    }
    updates.push(env.DB.prepare(
      `UPDATE orders
       SET progress = 'out_for_delivery', progress_updated_at = ?, progress_auto = 0
       WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
         AND COALESCE(progress, 'preparing') = 'preparing'`,
    ).bind(now, courierId));
    await env.DB.batch(updates);

    const activeOrders = (await env.DB.prepare(
      `SELECT id, customer_name, customer_phone, delivery_address, items, notes, delivery_fee_cents, subtotal_cents, discount_cents, created_at, progress, delivery_order
       FROM orders
       WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND fulfillment = 'delivery'
         AND COALESCE(progress, 'preparing') != 'delivered'
       ORDER BY COALESCE(delivery_order, 999999) ASC, created_at ASC`,
    ).bind(courierId).all()).results || [];

    const routeUrl = buildCourierRouteUrl(activeOrders.map((order) => order.delivery_address));
    const secret = sessionSecret(env, url);
    const startToken = await createCourierStartToken(courierId, secret, now);
    const startUrl = startToken ? `${url.origin}/m/${startToken}` : '';
    return responseJson({
      ok: true,
      dispatched: activeOrders.length,
      routeUrl,
      startUrl,
      courier: courierView(courier),
    }, 200, origin, NO_STORE);
  }

  if (action === 'deliver') {
    const now = Date.now();
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const result = orderId
      ? await env.DB.prepare(
        `UPDATE orders SET progress = 'delivered', progress_updated_at = ?, progress_auto = 0
         WHERE id = ? AND courier_id = ? AND status = 'approved' AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'`,
      ).bind(now, orderId, courierId).run()
      : await env.DB.prepare(
        `UPDATE orders SET progress = 'delivered', progress_updated_at = ?, progress_auto = 0
         WHERE courier_id = ? AND status = 'approved' AND closed_at IS NULL AND COALESCE(progress, 'preparing') != 'delivered'`,
      ).bind(now, courierId).run();
    return responseJson({ ok: true, delivered: Number(result.meta?.changes || 0) }, 200, origin, NO_STORE);
  }

  return null;
}
