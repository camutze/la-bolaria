// Dados fictícios para as capturas da Ajuda: o cardápio de verdade (docs/cardapio-com-fotos.zip),
// uma loja de exemplo, um cupom, uma promoção e pedidos em todos os estados, com clientes
// inventados. Roda só contra o `wrangler dev` local (scripts/ajuda/run.mjs); nunca contra a produção.
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';

/** Mesmo formato da sessão de cloudflare/auth.mjs (createSession), assinada com o segredo local. */
export async function localSessionToken(sub, secret) {
  const encode = (bytes) => Buffer.from(bytes).toString('base64url');
  // Mesmo formato do createSession (cloudflare/auth.mjs): sem o jti, a sessão é recusada.
  const payload = encode(JSON.stringify({
    sub, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60, jti: encode(crypto.getRandomValues(new Uint8Array(16))),
  }));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  return `${payload}.${encode(signature)}`;
}

export function client(base, token) {
  return async function api(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
    const response = await fetch(new URL(path, base), {
      method,
      headers: {
        Origin: base,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : (body instanceof Uint8Array ? body : JSON.stringify(body)),
    });
    if (raw) return response;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data.error || ''}`);
    return data;
  };
}

/** Escolhe um produto pelo nome e, se tiver, o tamanho (Médio por padrão). */
function pick(menu, name, size = 'Médio') {
  const product = menu.products.find((item) => item.nome === name);
  if (!product) throw new Error(`Produto não encontrado no cardápio: ${name}`);
  if (!product.tamanhos?.length) return { productId: product.id };
  const variant = product.tamanhos.find((item) => item.nome === size) || product.tamanhos[0];
  return { productId: product.id, variantId: variant.id };
}

function dateAhead(days) {
  const now = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
}

export async function seed(base, token) {
  const admin = client(base, token);
  const publicApi = client(base, '');

  // 1. Cardápio com fotos, do mesmo jeito que o painel importa (public/script/admin/backup.js):
  // abre o ZIP aqui, envia cada foto e depois os dados.
  const files = unzipSync(new Uint8Array(readFileSync(new URL('../../docs/cardapio-com-fotos.zip', import.meta.url))));
  const backup = JSON.parse(new TextDecoder().decode(files['backup.json']));
  const images = {};
  for (const key of new Set(backup.tables.products.map((product) => product.image_key).filter(Boolean))) {
    const extension = /\.(webp|jpg|png)$/.exec(key)?.[1];
    const stored = await admin(`/api/admin/backup/import/image?ext=${extension}`, {
      method: 'PUT', body: files[`images/${key}`], headers: { 'Content-Type': 'application/octet-stream' },
    });
    images[key] = stored.key;
  }
  await admin('/api/admin/backup/import/apply', { method: 'POST', body: { backup, images } });

  // 2. Loja de exemplo.
  const created = await admin('/api/admin/units', { method: 'POST', body: { nome: 'Exemplo', slug: 'exemplo' } });
  const unitId = created.id || created.unit?.id;
  if (!unitId) throw new Error(`Resposta inesperada ao criar a loja: ${JSON.stringify(created)}`);
  await admin(`/api/admin/units/${unitId}`, {
    method: 'PUT',
    body: {
      whatsapp: '5541900000000',
      instagramUrl: 'https://www.instagram.com/labolaria/',
      ifoodUrl: 'https://www.ifood.com.br/',
      locationUrl: 'https://maps.google.com/?q=Curitiba',
      deliveryOriginAddress: 'Rua Exemplo, 100 - Curitiba/PR',
    },
  });
  await admin(`/api/admin/units/${unitId}/agenda`, {
    method: 'PUT',
    body: {
      enabled: true,
      leadTimeHours: 24,
      maxDaysAhead: 30,
      closedWeekdays: [],
      blockedDates: [],
      slots: [
        { id: '09-12', label: '9h–12h', capacity: 5 },
        { id: '14-18', label: '14h–18h', capacity: 5 },
      ],
    },
  });

  // 3. Cupom e promoção.
  await admin('/api/admin/coupons', {
    method: 'POST',
    body: { code: 'BOLO10', description: 'Exemplo da Ajuda', discountType: 'percent', discountValue: 10, unitId: null, active: true },
  });
  const menu = await publicApi(`/api/menu?unidade=${unitId}`);
  const promoProduct = pick(menu, 'Bolo de Cenoura');
  await admin('/api/admin/promotions', {
    method: 'POST',
    body: { name: 'Quarta do Bolo', discountType: 'percent', discountValue: 15, productIds: [promoProduct.productId], unitId: null, weekdays: [], active: true },
  });

  // 4. Pedidos fictícios, feitos pelo mesmo caminho do cardápio.
  const order = (body) => publicApi('/api/orders', { method: 'POST', body: { unitId, notes: '', ...body } }).then((result) => result.order || result);
  const item = (name, quantity = 1, size) => ({ ...pick(menu, name, size), quantity });

  const delivered = await order({ customerName: 'Gabriel Exemplo', customerPhone: '41900000007', fulfillment: 'delivery', address: 'Rua das Flores, 70 - Curitiba', items: [item('Torta Banoffee')] });
  const cancelled = await order({ customerName: 'Fernanda Exemplo', customerPhone: '41900000006', fulfillment: 'pickup', items: [item('Pudim')] });
  const preparing = await order({ customerName: 'Carla Exemplo', customerPhone: '41900000003', fulfillment: 'pickup', items: [item('Broa de Fubá com Goiabada'), item('Bolo no Pote Banoffee', 2)] });
  const outForDelivery = await order({ customerName: 'Daniela Exemplo', customerPhone: '41900000004', fulfillment: 'delivery', address: 'Av. Exemplo, 400, ap. 12 - Curitiba', items: [item('Bolo de Cenoura'), item('Cobertura de Brigadeiro de Chocolate')] });
  const scheduled = await order({ customerName: 'Eduardo Exemplo', customerPhone: '41900000005', fulfillment: 'pickup', items: [item('Torta Red Velvet')], agendamento: { data: dateAhead(3), faixa: '14-18' } });
  const pendingPickup = await order({ customerName: 'Bruno Exemplo', customerPhone: '41900000002', fulfillment: 'pickup', items: [item('Bolo de Café com Brigadeiro de Chocolate')] });
  const pendingDelivery = await order({
    customerName: 'Ana Exemplo',
    customerPhone: '41900000001',
    fulfillment: 'delivery',
    address: 'Rua das Palmeiras, 123 - Hauer, Curitiba',
    notes: 'Tocar o interfone 12',
    couponCode: 'BOLO10',
    items: [item('Bolo de Cenoura'), item('Broa Mineira (Milho, Coco e Queijo)', 2)],
  });

  const decide = (id, action, body = {}) => admin(`/api/admin/orders/${id}/${action}`, { method: 'POST', body });
  const progress = (id, step) => admin(`/api/admin/orders/${id}/progress`, { method: 'POST', body: { progress: step } });

  await decide(delivered.id, 'approve', { deliveryFeeCents: 800 });
  await progress(delivered.id, 'delivered');
  await decide(cancelled.id, 'reject');
  await decide(preparing.id, 'approve');
  await progress(preparing.id, 'preparing');
  await decide(outForDelivery.id, 'approve', { deliveryFeeCents: 800 });
  await progress(outForDelivery.id, 'out_for_delivery');
  await decide(scheduled.id, 'approve');

  return {
    unitId,
    orders: { pendingDelivery, pendingPickup, preparing, outForDelivery, scheduled, delivered, cancelled },
  };
}
