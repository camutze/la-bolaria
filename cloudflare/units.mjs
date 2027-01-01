// Lojas: slugs, links personalizados e origem de entrega.
import { invalidateMenuCache } from './catalog.mjs';
import { isHttpsUrl, readJson, responseJson } from './http.mjs';
import { loadClosingState, REGISTER_CLOSING_KEY } from './register-closing-state.mjs';
import { loadSalesReset, SALES_RESET_KEY } from './sales.mjs';
import {
  brasiliaToday, normalizeScheduleConfig, todayStatus, validateScheduleConfig, withClosedToday, withManualClosed,
} from './schedule.mjs';

export const RESERVED_UNIT_SLUGS = new Set([
  'api', 'assets', 'cardapio', 'css', 'favicon', 'index', 'linktree', 'media', 'pages', 'privacidade', 'ajuda', 'script', 'src',
  // Links curtos do pedido: /p/ acompanhar, /a/ aprovar, /r/ PDF, /m/ motoboy iniciar entrega.
  'p', 'a', 'r', 'm',
]);

export function validUnitSlug(value) {
  return typeof value === 'string'
    && value.length <= 50
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    && !RESERVED_UNIT_SLUGS.has(value);
}

/** Frete fixo da loja: até R$ 500,00. */
export const MAX_DELIVERY_FEE_CENTS = 50000;

export function validDeliveryFee(value) {
  return value === null || (Number.isSafeInteger(value) && value >= 0 && value <= MAX_DELIVERY_FEE_CENTS);
}

export function validateCustomLinks(value) {
  if (!Array.isArray(value) || value.length > 20) {
    return 'Cada loja pode ter até 20 botões personalizados.';
  }
  for (const link of value) {
    if (!link || typeof link.title !== 'string' || !link.title.trim() || link.title.trim().length > 60
      || typeof link.url !== 'string' || link.url.length > 500 || !isHttpsUrl(link.url.trim())
      || typeof link.icon !== 'string' || !/^[a-z0-9-]{1,40}$/i.test(link.icon)) {
      return 'Informe um nome, link HTTPS e ícone válido para cada botão personalizado.';
    }
  }
  return null;
}

// Chaves de units.link_order (ordem dos botões do Linktree); os personalizados são custom-0 a custom-19.
const LINK_ORDER_KEY = /^(?:menu|location|99|ifood|yooga|instagram|facebook|review|custom-(?:1?\d))$/;
export const MAX_LINK_ORDER = 28;

/** Ordem dos botões do Linktree: lista de chaves conhecidas, sem repetir. */
export function validLinkOrder(value) {
  return Array.isArray(value) && value.length <= MAX_LINK_ORDER
    && value.every((key) => typeof key === 'string' && LINK_ORDER_KEY.test(key))
    && new Set(value).size === value.length;
}

/** Lê o JSON gravado; inválido (ou antigo) = ordem padrão. */
export function parseLinkOrder(text) {
  try {
    const value = JSON.parse(text || '[]');
    return validLinkOrder(value) ? value : [];
  } catch {
    return [];
  }
}

/** Rotas administrativas de lojas. Retorna null quando a rota não é deste módulo. */
export async function handleUnitsAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/units' && request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT id, delivery_origin_address, delivery_fee_cents FROM units ORDER BY position, name',
    ).all();
    return responseJson({ units: result.results || [] }, 200, origin);
  }

  if (url.pathname === '/api/admin/units' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body || typeof body.nome !== 'string' || !body.nome.trim() || body.nome.length > 80) {
      return responseJson({ error: 'Informe o nome da loja com até 80 caracteres.' }, 400, origin);
    }
    if (!validUnitSlug(body.slug)) {
      return responseJson({ error: 'O link da loja deve usar letras minúsculas, números e hífens, sem espaços.' }, 400, origin);
    }
    const id = crypto.randomUUID();
    const created = await env.DB.prepare(
      'INSERT INTO units (id, name, position, slug) VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM units), ?) ON CONFLICT(slug) DO NOTHING RETURNING id, slug',
    ).bind(id, body.nome.trim(), body.slug).first();
    if (!created) return responseJson({ error: 'Esse endereço já está sendo usado por outra loja.' }, 409, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ id: created.id, slug: created.slug }, 201, origin);
  }

  // Agenda de encomendas da loja. O GET devolve a config completa,
  // com as vagas de cada faixa, que o /api/menu público não mostra.
  const unitAgendaMatch = url.pathname.match(/^\/api\/admin\/units\/([a-z0-9-]+)\/agenda$/i);
  if (unitAgendaMatch && request.method === 'GET') {
    const unit = await env.DB.prepare('SELECT id, schedule_config FROM units WHERE id = ?').bind(unitAgendaMatch[1]).first();
    if (!unit) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    return responseJson({ agenda: normalizeScheduleConfig(unit.schedule_config) }, 200, origin);
  }
  if (unitAgendaMatch && request.method === 'PUT') {
    const body = await readJson(request);
    const existing = await env.DB.prepare('SELECT id, schedule_config FROM units WHERE id = ?').bind(unitAgendaMatch[1]).first();
    if (!existing) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    const current = normalizeScheduleConfig(existing.schedule_config);
    const merged = body && typeof body === 'object' && !Array.isArray(body) && body.manualClosed === undefined
      ? { ...body, manualClosed: current.manualClosed }
      : body;
    const { config, error } = validateScheduleConfig(merged);
    if (error) return responseJson({ error }, 400, origin);
    const result = await env.DB.prepare('UPDATE units SET schedule_config = ? WHERE id = ?')
      .bind(JSON.stringify(config), unitAgendaMatch[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, agenda: config }, 200, origin);
  }

  // "Fechar a loja hoje" (I15): bloqueia hoje (Brasília) nas datas da agenda; amanhã a loja abre
  // sozinha. Pedidos já feitos continuam; encomendas para outros dias também. { closed: false } reabre.
  // O UPDATE só vale se a agenda não mudou desde a leitura (sem perder um "Salvar agenda" ao mesmo tempo).
  const closedTodayMatch = url.pathname.match(/^\/api\/admin\/units\/([a-z0-9-]+)\/closed-today$/i);
  if (closedTodayMatch && request.method === 'POST') {
    const body = await readJson(request);
    if (typeof body?.closed !== 'boolean') {
      return responseJson({ error: 'Diga se a loja fecha (true) ou reabre (false) hoje.' }, 400, origin);
    }
    const unit = await env.DB.prepare('SELECT id, schedule_config FROM units WHERE id = ?').bind(closedTodayMatch[1]).first();
    if (!unit) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    const today = brasiliaToday().date;
    const current = normalizeScheduleConfig(unit.schedule_config);
    if (todayStatus(current, today) === 'day-off') {
      return responseJson({ error: 'Hoje já é dia de folga desta loja: ela não abre hoje.' }, 409, origin);
    }
    const { config, error } = validateScheduleConfig(withClosedToday(current, today, body.closed));
    if (error) return responseJson({ error: 'A agenda desta loja tem datas bloqueadas demais. Tire algumas em "Funcionamento e agenda".' }, 409, origin);
    const before = typeof unit.schedule_config === 'string' ? unit.schedule_config : '';
    const result = await env.DB.prepare("UPDATE units SET schedule_config = ? WHERE id = ? AND COALESCE(schedule_config, '') = ?")
      .bind(JSON.stringify(config), unit.id, before).run();
    if (!result.meta?.changes) {
      return responseJson({ error: 'A agenda desta loja mudou agora há pouco. Atualize a página e tente de novo.' }, 409, origin);
    }
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, today, status: todayStatus(config, today), agenda: config }, 200, origin);
  }

  // "Fechar loja" (fechamento manual permanente): não abre sozinha amanhã; só reabre com { closed: false }.
  const manualClosedMatch = url.pathname.match(/^\/api\/admin\/units\/([a-z0-9-]+)\/manual-closed$/i);
  if (manualClosedMatch && request.method === 'POST') {
    const body = await readJson(request);
    if (typeof body?.closed !== 'boolean') {
      return responseJson({ error: 'Diga se a loja fecha (true) ou abre (false).' }, 400, origin);
    }
    const unit = await env.DB.prepare('SELECT id, schedule_config FROM units WHERE id = ?').bind(manualClosedMatch[1]).first();
    if (!unit) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    const today = brasiliaToday().date;
    const current = normalizeScheduleConfig(unit.schedule_config);
    const { config, error } = validateScheduleConfig(withManualClosed(current, body.closed));
    if (error) return responseJson({ error }, 400, origin);
    const before = typeof unit.schedule_config === 'string' ? unit.schedule_config : '';
    const result = await env.DB.prepare("UPDATE units SET schedule_config = ? WHERE id = ? AND COALESCE(schedule_config, '') = ?")
      .bind(JSON.stringify(config), unit.id, before).run();
    if (!result.meta?.changes) {
      return responseJson({ error: 'A agenda desta loja mudou agora há pouco. Atualize a página e tente de novo.' }, 409, origin);
    }
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, today, status: todayStatus(config, today), agenda: config }, 200, origin);
  }

  const unitMatch = url.pathname.match(/^\/api\/admin\/units\/([a-z0-9-]+)$/i);
  if (unitMatch && request.method === 'PUT') {
    const body = await readJson(request);
    if (!body || typeof body.whatsapp !== 'string') {
      return responseJson({ error: 'Informe um número de WhatsApp válido.' }, 400, origin);
    }
    const submittedNumber = body.whatsapp.trim();
    let whatsapp = submittedNumber.replace(/\D/g, '');
    if (submittedNumber && !whatsapp) {
      return responseJson({ error: 'Informe um número de WhatsApp válido.' }, 400, origin);
    }
    if (whatsapp.length === 10 || whatsapp.length === 11) whatsapp = `55${whatsapp}`;
    if (whatsapp && !/^[1-9]\d{9,14}$/.test(whatsapp)) {
      return responseJson({ error: 'O número deve ter de 10 a 15 dígitos, incluindo o código do país.' }, 400, origin);
    }
    const urlFields = ['locationUrl', 'instagramUrl', 'delivery99Url', 'ifoodUrl', 'yoogaUrl', 'facebookUrl', 'reviewUrl'];
    const urlValues = [];
    for (const field of urlFields) {
      const value = body[field];
      if (value === undefined) {
        urlValues.push(null);
        continue;
      }
      if (typeof value !== 'string' || value.length > 500 || (value.trim() && !isHttpsUrl(value.trim()))) {
        return responseJson({ error: 'Os links da unidade devem ser URLs HTTPS válidas.' }, 400, origin);
      }
      urlValues.push(value.trim());
    }
    let customLinksJson = null;
    if (body.customLinks !== undefined) {
      const customLinksError = validateCustomLinks(body.customLinks);
      if (customLinksError) return responseJson({ error: customLinksError }, 400, origin);
      customLinksJson = JSON.stringify(body.customLinks.map((link) => ({
        title: link.title.trim(),
        url: link.url.trim(),
        icon: link.icon.trim(),
      })));
    }
    let deliveryOriginAddress = null;
    if (body.deliveryOriginAddress !== undefined) {
      if (typeof body.deliveryOriginAddress !== 'string' || body.deliveryOriginAddress.length > 300) {
        return responseJson({ error: 'O endereço de origem deve ter até 300 caracteres.' }, 400, origin);
      }
      deliveryOriginAddress = body.deliveryOriginAddress.trim();
    }
    // Frete fixo: ausente = não muda; null = "a combinar"; centavos de 0 a R$ 500,00.
    const changeDeliveryFee = body.deliveryFeeCents !== undefined;
    if (changeDeliveryFee && !validDeliveryFee(body.deliveryFeeCents)) {
      return responseJson({ error: 'O frete fixo deve ficar entre R$ 0,00 e R$ 500,00 (vazio = a combinar).' }, 400, origin);
    }
    // Ordem dos botões do Linktree: ausente = não muda.
    if (body.linkOrder !== undefined && !validLinkOrder(body.linkOrder)) {
      return responseJson({ error: 'A ordem dos botões do Linktree é inválida.' }, 400, origin);
    }
    const result = await env.DB.prepare(
      'UPDATE units SET whatsapp = ?, location_url = COALESCE(?, location_url), instagram_url = COALESCE(?, instagram_url), delivery99_url = COALESCE(?, delivery99_url), ifood_url = COALESCE(?, ifood_url), yooga_url = COALESCE(?, yooga_url), facebook_url = COALESCE(?, facebook_url), review_url = COALESCE(?, review_url), custom_links = COALESCE(?, custom_links), delivery_origin_address = COALESCE(?, delivery_origin_address), delivery_fee_cents = CASE WHEN ? = 1 THEN ? ELSE delivery_fee_cents END, link_order = COALESCE(?, link_order) WHERE id = ?',
    )
      .bind(
        whatsapp,
        ...urlValues,
        customLinksJson,
        deliveryOriginAddress,
        changeDeliveryFee ? 1 : 0,
        changeDeliveryFee ? body.deliveryFeeCents : null,
        body.linkOrder === undefined ? null : JSON.stringify(body.linkOrder),
        unitMatch[1],
      )
      .run();
    if (!result.meta?.changes) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  if (unitMatch && request.method === 'DELETE') {
    const unitId = unitMatch[1];
    const unit = await env.DB.prepare('SELECT id FROM units WHERE id = ?').bind(unitId).first();
    if (!unit) return responseJson({ error: 'Unidade não encontrada.' }, 404, origin);
    const existingOrders = await env.DB.prepare(
      'SELECT COUNT(*) AS total, COALESCE(SUM(closed_at IS NOT NULL), 0) AS closed FROM orders WHERE unit_id = ?',
    ).bind(unitId).first();
    const totalOrders = Number(existingOrders?.total || 0);
    // Loja com pedidos só é apagada com `?pedidos=apagar`, enviado pelo painel depois de uma
    // segunda confirmação que mostra quantos pedidos (inclusive de caixa fechado) somem junto.
    const deleteOrders = url.searchParams.get('pedidos') === 'apagar';
    if (totalOrders > 0 && !deleteOrders) {
      const closedOrders = Number(existingOrders?.closed || 0);
      const closedNote = closedOrders
        ? ` (${closedOrders === totalOrders ? (totalOrders === 1 ? 'já fechado' : 'todos já fechados') : `${closedOrders} já fechado(s)`} no caixa)`
        : '';
      return responseJson({
        error: `Esta loja tem ${totalOrders} pedido(s)${closedNote}. Para apagá-la, confirme que os pedidos também serão apagados.`,
        orderCount: totalOrders,
        closedOrderCount: closedOrders,
      }, 409, origin);
    }
    const [closingState, salesReset] = await Promise.all([
      loadClosingState(env),
      loadSalesReset(env),
    ]);
    const cleanSettings = [];
    if (Object.hasOwn(closingState.units, unitId)) {
      delete closingState.units[unitId];
      cleanSettings.push(
        env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(REGISTER_CLOSING_KEY, JSON.stringify(closingState)),
      );
    }
    if (Object.hasOwn(salesReset.units, unitId)) {
      delete salesReset.units[unitId];
      cleanSettings.push(
        env.DB.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(SALES_RESET_KEY, JSON.stringify(salesReset)),
      );
    }
    try {
      await env.DB.batch([
        ...(totalOrders > 0 ? [env.DB.prepare('DELETE FROM orders WHERE unit_id = ?').bind(unitId)] : []),
        // Cupons, descontos e motoboys só desta loja não valem mais em lugar nenhum (e quebrariam o backup).
        env.DB.prepare('DELETE FROM couriers WHERE unit_id = ?').bind(unitId),
        env.DB.prepare('DELETE FROM coupons WHERE unit_id = ?').bind(unitId),
        env.DB.prepare('DELETE FROM promotions WHERE unit_id = ?').bind(unitId),
        // Cardápio por loja: a loja sai da lista dos produtos (a chave estrangeira também apagaria).
        env.DB.prepare('DELETE FROM product_units WHERE unit_id = ?').bind(unitId),
        // Mais vendidos: a contagem da loja sai com ela.
        env.DB.prepare('DELETE FROM product_sales WHERE unit_id = ?').bind(unitId),
        env.DB.prepare('DELETE FROM sales_orders WHERE unit_id = ?').bind(unitId),
        env.DB.prepare('DELETE FROM product_stock WHERE unit_id = ?').bind(unitId),
        ...cleanSettings,
        env.DB.prepare('DELETE FROM units WHERE id = ?').bind(unitId),
      ]);
    } catch (error) {
      if (/foreign key|constraint/i.test(String(error?.message || error))) {
        return responseJson({ error: 'Esta loja tem pedidos e não pode ser apagada.' }, 409, origin);
      }
      throw error;
    }
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, deletedOrders: totalOrders }, 200, origin);
  }

  return null;
}
