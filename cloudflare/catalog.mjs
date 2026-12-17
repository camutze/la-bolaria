// Cardápio público, categorias, produtos, tamanhos e fotos no R2.
import { addCorsHeaders, IMAGE_SIGNATURES, readJson, responseJson, UUID_PATTERN } from './http.mjs';
import { publicNotice, readNotice } from './notice.mjs';
import { loadCurrentPromotions, publicPromotion } from './promotions.mjs';
import { MAX_LEAD_TIME_HOURS, normalizeScheduleConfig, publicScheduleConfig } from './schedule.mjs';
import { parseLinkOrder } from './units.mjs';
import { groupStockByUnit, MAX_STOCK_QUANTITY } from './stock.mjs';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const MAX_PRODUCT_VARIANTS = 10;

// Cópia no cache de borda (Cache API) por 60 s. O navegador recebe `no-cache`: a zona tem
// "Browser Cache TTL" de 4 h, que sobrescreve `max-age=0`, mas respeita `no-cache`.
const MENU_EDGE_CACHE_CONTROL = 'public, s-maxage=60';
const MENU_BROWSER_CACHE_CONTROL = 'no-cache';

function defaultCache() {
  return typeof caches === 'undefined' ? null : caches.default || null;
}

function menuCacheKey(apiOrigin) {
  return new Request(new URL('/api/menu', apiOrigin).toString(), { method: 'GET' });
}

/** Remove o cardápio em cache no POP atual após alterações de catálogo ou lojas. */
export async function invalidateMenuCache(apiOrigin) {
  const cache = defaultCache();
  if (!cache) return;
  try {
    await cache.delete(menuCacheKey(apiOrigin));
  } catch (error) {
    console.warn('Cloudflare menu cache invalidation failed.', error);
  }
}

/** Responde `/api/menu` usando o cache de borda para visitantes e leitura direta para o painel. */
export async function menuResponse(request, env, apiOrigin, origin, ctx) {
  if (request.headers.has('Authorization')) {
    return responseJson(await getMenu(env, apiOrigin), 200, origin, { 'Cache-Control': 'no-store' });
  }

  const cache = defaultCache();
  const cacheKey = menuCacheKey(apiOrigin);
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('Cache-Control', MENU_BROWSER_CACHE_CONTROL);
        addCorsHeaders(headers, origin);
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch (error) {
      console.warn('Cloudflare menu cache read failed; reading from D1.', error);
    }
  }

  const payload = JSON.stringify(await getMenu(env, apiOrigin));
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': MENU_EDGE_CACHE_CONTROL,
  });
  if (cache) {
    const cachePut = cache.put(cacheKey, new Response(payload, { status: 200, headers: new Headers(headers) }))
      .catch((error) => {
        console.warn('Cloudflare menu cache write failed; menu was served from D1.', error);
      });
    if (ctx?.waitUntil) ctx.waitUntil(cachePut);
    else await cachePut;
  }
  headers.set('Cache-Control', MENU_BROWSER_CACHE_CONTROL);
  addCorsHeaders(headers, origin);
  return new Response(payload, { status: 200, headers });
}

function parseTags(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((tag) => typeof tag === 'string')
    .map((tag) => tag.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 10);
}

function variantForClient(row) {
  return {
    id: row.id,
    nome: row.name,
    preco: row.price_cents / 100,
    disponivel: row.available === 1,
    // "Só agendado" do tamanho (migration 0029): pede data mesmo com o produto de pronta entrega.
    ...(row.made_to_order === 1 ? { sobEncomenda: true } : {}),
  };
}

/** Venda de um produto ou tamanho: 'ready' (pronta entrega), 'scheduled' (só agendado) ou 'off'. */
export const SALE_MODES = Object.freeze(['ready', 'scheduled', 'off']);
export function saleColumns(sale) {
  return { available: sale === 'off' ? 0 : 1, madeToOrder: sale === 'scheduled' ? 1 : 0 };
}

function productForClient(row, apiOrigin, variants = [], unitIds = []) {
  let tags = [];
  try { tags = JSON.parse(row.tags || '[]'); } catch { console.error('Invalid product tags JSON', row.id); }
  const imageName = typeof row.image_key === 'string' && row.image_key.startsWith('products/')
    ? row.image_key.slice('products/'.length)
    : '';
  return {
    id: row.id,
    nome: row.name,
    categoria: row.category_id,
    descricao: row.description,
    tags,
    preco: row.price_cents == null ? null : row.price_cents / 100,
    imagem: imageName ? `${apiOrigin}/media/${encodeURIComponent(imageName)}` : '',
    imageKey: row.image_key || '',
    disponivel: row.available === 1,
    tamanhos: variants.map(variantForClient),
    sobEncomenda: row.made_to_order === 1,
    antecedenciaHoras: row.lead_time_hours ?? null,
    // Só nos produtos restritos a algumas lojas; sem o campo, o produto aparece em todas.
    ...(row.all_units === 0 ? { lojas: unitIds } : {}),
  };
}

/** Lojas de cada produto restrito: Map(product_id → [unit_id]). */
export function groupProductUnits(rows) {
  const byProduct = new Map();
  for (const row of rows || []) {
    if (!byProduct.has(row.product_id)) byProduct.set(row.product_id, []);
    byProduct.get(row.product_id).push(row.unit_id);
  }
  return byProduct;
}

const MAX_PRODUCT_UNITS = 100;

/** body.lojas: undefined (não muda; produto novo = todas), null (todas) ou lista de ids de loja. */
function validateProductUnits(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_PRODUCT_UNITS
    || value.some((id) => typeof id !== 'string' || !id || id.length > 100)) {
    return 'Escolha as lojas em que o produto aparece.';
  }
  return null;
}

/** Grava "Aparece em": all_units e a lista de lojas (só lojas que existem). */
function productUnitStatements(env, productId, value) {
  const restricted = Array.isArray(value);
  return [
    env.DB.prepare('UPDATE products SET all_units = ? WHERE id = ?').bind(restricted ? 0 : 1, productId),
    env.DB.prepare('DELETE FROM product_units WHERE product_id = ?').bind(productId),
    ...(restricted && value.length ? [env.DB.prepare(
      'INSERT INTO product_units (product_id, unit_id) SELECT ?, id FROM units WHERE id IN (SELECT value FROM json_each(?))',
    ).bind(productId, JSON.stringify([...new Set(value)]))] : []),
  ];
}

export function groupVariants(rows) {
  const byProduct = new Map();
  for (const row of rows || []) {
    if (!byProduct.has(row.product_id)) byProduct.set(row.product_id, []);
    byProduct.get(row.product_id).push(row);
  }
  return byProduct;
}

export async function getMenu(env, apiOrigin) {
  const [categoryResult, productResult, unitResult, variantResult, promotions, productUnitResult, notice, stockResult] = await Promise.all([
    env.DB.prepare('SELECT id, name, icon, color, description, position FROM categories ORDER BY position, name').all(),
    env.DB.prepare('SELECT * FROM products ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, name, slug, whatsapp, location_url, instagram_url, delivery99_url, ifood_url, yooga_url, facebook_url, review_url, link_order, custom_links, delivery_origin_address, delivery_fee_cents, schedule_config FROM units ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, product_id, name, price_cents, available, made_to_order, position FROM product_variants ORDER BY position, name').all(),
    loadCurrentPromotions(env),
    env.DB.prepare('SELECT product_id, unit_id FROM product_units ORDER BY product_id, unit_id').all(),
    readNotice(env),
    env.DB.prepare('SELECT unit_id, product_id, variant_id, quantity FROM product_stock').all(),
  ]);
  const stockByUnit = groupStockByUnit(stockResult.results);
  const variantsByProduct = groupVariants(variantResult.results);
  const unitsByProduct = groupProductUnits(productUnitResult.results);
  return {
    categories: (categoryResult.results || []).map((row) => ({
      id: row.id,
      nome: row.name,
      icone: row.icon,
      cor: row.color,
      descricao: row.description,
    })),
    products: (productResult.results || []).map((row) =>
      productForClient(row, apiOrigin, variantsByProduct.get(row.id), unitsByProduct.get(row.id))),
    units: (unitResult.results || []).map((row) => {
      let customLinks = [];
      try { customLinks = JSON.parse(row.custom_links || '[]'); } catch { console.error('Invalid custom store links JSON', row.id); }
      if (!Array.isArray(customLinks)) {
        console.error('Custom store links must be an array', row.id);
        customLinks = [];
      }
      return {
        id: row.id,
        nome: row.name,
        slug: row.slug,
        whatsapp: row.whatsapp,
        locationUrl: row.location_url,
        instagramUrl: row.instagram_url,
        delivery99Url: row.delivery99_url,
        ifoodUrl: row.ifood_url,
        yoogaUrl: row.yooga_url,
        facebookUrl: row.facebook_url,
        // Link de avaliação no Google (botão do Linktree); vazio = oculto.
        reviewUrl: row.review_url || '',
        // Ordem dos botões do Linktree escolhida no painel ([] = padrão).
        linkOrder: parseLinkOrder(row.link_order),
        customLinks,
        deliveryEnabled: Boolean(row.delivery_origin_address?.trim()),
        // Frete fixo em centavos; null = a combinar com a loja.
        deliveryFeeCents: row.delivery_fee_cents ?? null,
        // Agenda de encomendas sem os limites de vagas.
        agenda: publicScheduleConfig(normalizeScheduleConfig(row.schedule_config)),
        // Estoque de pronta entrega ("produto" ou "produto|tamanho" → quantidade); sem a chave = sem controle.
        estoque: stockByUnit.get(row.id) || {},
      };
    }),
    // Descontos automáticos ativos e não encerrados. O cardápio decide, pelo relógio de Brasília,
    // quais estão no ar agora (começo, dias da semana); o cache de 60 s não atrasa o pedido,
    // que é recalculado no Worker.
    promotions: promotions.map(publicPromotion),
    // Faixa de aviso do topo (aviso.js); null = nada no ar.
    notice: publicNotice(notice, (unitResult.results || []).map((row) => row.id)),
  };
}

function validateProduct(body) {
  if (!body || typeof body !== 'object') return 'Dados inválidos.';
  if (typeof body.nome !== 'string' || !body.nome.trim() || body.nome.length > 120) return 'Informe um nome com até 120 caracteres.';
  if (typeof body.categoria !== 'string' || !body.categoria) return 'Selecione uma categoria.';
  if (typeof body.descricao !== 'string' || body.descricao.length > 500) return 'A descrição deve ter até 500 caracteres.';
  if (body.tamanhos !== undefined) {
    if (!Array.isArray(body.tamanhos) || body.tamanhos.length > MAX_PRODUCT_VARIANTS) {
      return `Cadastre no máximo ${MAX_PRODUCT_VARIANTS} tamanhos.`;
    }
    const names = new Set();
    for (const variant of body.tamanhos) {
      const name = typeof variant?.nome === 'string' ? variant.nome.trim() : '';
      if (!name || name.length > 40 || names.has(name.toLowerCase())) {
        return 'Cada tamanho precisa de um nome único com até 40 caracteres.';
      }
      if (!validPrice(variant.preco)) return `Informe um preço válido para o tamanho "${name}".`;
      if (variant.disponivel !== undefined && typeof variant.disponivel !== 'boolean') return 'Disponibilidade do tamanho inválida.';
      if (variant.sobEncomenda !== undefined && typeof variant.sobEncomenda !== 'boolean') return 'Venda do tamanho inválida.';
      if (variant.id !== undefined && (typeof variant.id !== 'string' || !UUID_PATTERN.test(variant.id))) return 'Tamanho inválido.';
      names.add(name.toLowerCase());
    }
  }
  if (!body.tamanhos?.length && !validPrice(body.preco)) {
    return 'Informe um preço válido. Use 0 se o produto for gratuito.';
  }
  if (body.imageKey && !/^products\/[a-f0-9-]+\.(jpg|png|webp)$/.test(body.imageKey)) return 'Imagem inválida.';
  if (body.sobEncomenda !== undefined && typeof body.sobEncomenda !== 'boolean') {
    return 'Informe se o produto é sob encomenda usando true ou false.';
  }
  if (body.antecedenciaHoras !== undefined && body.antecedenciaHoras !== null
    && !(Number.isSafeInteger(body.antecedenciaHoras) && body.antecedenciaHoras >= 0
      && body.antecedenciaHoras <= MAX_LEAD_TIME_HOURS)) {
    return `A antecedência do produto deve ser um número inteiro de 0 a ${MAX_LEAD_TIME_HOURS} horas, ou vazia para usar a da loja.`;
  }
  return validateProductUnits(body.lojas);
}

function validPrice(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100000;
}

/** Linhas de tamanho prontas para gravar e o preço "a partir de" do produto. */
function productVariantRows(body, existingIds = new Set()) {
  const variants = (body.tamanhos || []).map((variant, position) => ({
    id: variant.id && existingIds.has(variant.id) ? variant.id : crypto.randomUUID(),
    name: variant.nome.trim(),
    priceCents: Math.round(variant.preco * 100),
    available: variant.disponivel === false ? 0 : 1,
    madeToOrder: variant.sobEncomenda === true ? 1 : 0,
    position,
  }));
  const priceCents = variants.length
    ? Math.min(...variants.map((variant) => variant.priceCents))
    : Math.round(body.preco * 100);
  return { variants, priceCents };
}

function insertVariantStatements(env, productId, variants) {
  return variants.map((variant) => env.DB.prepare(
    'INSERT INTO product_variants (id, product_id, name, price_cents, available, made_to_order, position) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(variant.id, productId, variant.name, variant.priceCents, variant.available, variant.madeToOrder, variant.position));
}

const MAX_BULK_CHANGES = 2000;

/**
 * Importação da planilha do cardápio: preço, venda e estoque, num único batch (tudo ou nada).
 * Corpo: {
 *   changes: [{ productId, variantId?, priceCents?, available?, madeToOrder? }],
 *   stock: [{ unitId, productId, variantId?, quantity: número | null }],
 * }
 * Venda: Pronta entrega = available true + madeToOrder false; Só agendado = available true +
 * madeToOrder true; Fora do cardápio = available false. Produto com tamanhos só muda de preço pelos
 * tamanhos; o "a partir de" (products.price_cents) é recalculado. Estoque: número grava a contagem
 * (counted_at = agora), null tira o controle; produto com tamanhos é contado por tamanho, e só nas
 * lojas onde o produto aparece.
 */
async function applyCatalogChanges(env, body, url, origin) {
  const changes = body?.changes ?? [];
  const stock = body?.stock ?? [];
  if (!Array.isArray(changes) || !Array.isArray(stock) || (!changes.length && !stock.length)
    || changes.length > MAX_BULK_CHANGES || stock.length > MAX_BULK_CHANGES) {
    return responseJson({ error: 'Nenhuma alteração para aplicar.' }, 400, origin);
  }
  const [productResult, variantResult, unitResult, productUnitResult] = await Promise.all([
    env.DB.prepare('SELECT id, name, all_units FROM products').all(),
    env.DB.prepare('SELECT id, product_id FROM product_variants').all(),
    stock.length ? env.DB.prepare('SELECT id FROM units').all() : { results: [] },
    stock.length ? env.DB.prepare('SELECT product_id, unit_id FROM product_units').all() : { results: [] },
  ]);
  const products = new Map((productResult.results || []).map((row) => [row.id, row]));
  const variants = new Map((variantResult.results || []).map((row) => [row.id, row]));
  const productsWithVariants = new Set([...variants.values()].map((row) => row.product_id));
  const stale = () => responseJson({ error: 'Um ou mais produtos mudaram desde que a planilha foi lida. Importe de novo.' }, 409, origin);
  const seen = new Set();
  const statements = [];
  const repriced = new Set();
  for (const change of changes) {
    const key = `${change?.productId}|${change?.variantId ?? ''}`;
    const hasPrice = change?.priceCents !== undefined;
    const hasAvailability = change?.available !== undefined;
    const hasMadeToOrder = change?.madeToOrder !== undefined;
    if (!change || typeof change.productId !== 'string' || seen.has(key) || (!hasPrice && !hasAvailability && !hasMadeToOrder)
      || (hasPrice && !(Number.isSafeInteger(change.priceCents) && change.priceCents >= 0 && change.priceCents <= 10_000_000))
      || (hasAvailability && typeof change.available !== 'boolean')
      || (hasMadeToOrder && typeof change.madeToOrder !== 'boolean')
      || (change.variantId !== undefined && typeof change.variantId !== 'string')) {
      return responseJson({ error: 'A lista de alterações é inválida.' }, 400, origin);
    }
    seen.add(key);
    if (!products.has(change.productId)
      || (change.variantId !== undefined && variants.get(change.variantId)?.product_id !== change.productId)) {
      return stale();
    }
    const price = hasPrice ? change.priceCents : null;
    const available = hasAvailability ? (change.available ? 1 : 0) : null;
    const madeToOrder = hasMadeToOrder ? (change.madeToOrder ? 1 : 0) : null;
    if (change.variantId !== undefined) {
      statements.push(env.DB.prepare(
        'UPDATE product_variants SET price_cents = COALESCE(?, price_cents), available = COALESCE(?, available), made_to_order = COALESCE(?, made_to_order) WHERE id = ? AND product_id = ?',
      ).bind(price, available, madeToOrder, change.variantId, change.productId));
      if (hasPrice) repriced.add(change.productId);
    } else {
      if (hasPrice && productsWithVariants.has(change.productId)) {
        return responseJson({ error: `"${products.get(change.productId).name}" tem tamanhos: mude o preço de cada tamanho.` }, 400, origin);
      }
      statements.push(env.DB.prepare(
        'UPDATE products SET price_cents = COALESCE(?, price_cents), available = COALESCE(?, available), made_to_order = COALESCE(?, made_to_order) WHERE id = ?',
      ).bind(price, available, madeToOrder, change.productId));
    }
  }
  // O preço "a partir de" do produto acompanha o menor preço dos tamanhos (como ao salvar o produto).
  for (const productId of repriced) {
    statements.push(env.DB.prepare(
      'UPDATE products SET price_cents = (SELECT MIN(price_cents) FROM product_variants WHERE product_id = ?) WHERE id = ?',
    ).bind(productId, productId));
  }

  const units = new Set((unitResult.results || []).map((row) => row.id));
  const restricted = new Set((productUnitResult.results || []).map((row) => `${row.product_id}|${row.unit_id}`));
  const stockSeen = new Set();
  const now = Date.now();
  for (const item of stock) {
    const key = `${item?.unitId}|${item?.productId}|${item?.variantId ?? ''}`;
    if (!item || typeof item.unitId !== 'string' || typeof item.productId !== 'string'
      || (item.variantId !== undefined && typeof item.variantId !== 'string')
      || (item.quantity !== null && (!Number.isSafeInteger(item.quantity) || item.quantity < 0 || item.quantity > MAX_STOCK_QUANTITY))
      || stockSeen.has(key)) {
      return responseJson({ error: `Confira o estoque: use números inteiros de 0 a ${MAX_STOCK_QUANTITY}, ou deixe vazio para não controlar.` }, 400, origin);
    }
    stockSeen.add(key);
    const product = products.get(item.productId);
    const hasSizes = productsWithVariants.has(item.productId);
    if (!units.has(item.unitId) || !product
      || (hasSizes ? variants.get(item.variantId)?.product_id !== item.productId : item.variantId !== undefined)) {
      return stale();
    }
    if (product.all_units === 0 && !restricted.has(`${item.productId}|${item.unitId}`)) {
      return responseJson({ error: `"${product.name}" não aparece numa das lojas da planilha: o estoque dela fica vazio.` }, 400, origin);
    }
    statements.push(item.quantity === null
      ? env.DB.prepare('DELETE FROM product_stock WHERE unit_id = ? AND product_id = ? AND variant_id = ?')
        .bind(item.unitId, item.productId, item.variantId || '')
      : env.DB.prepare(
        `INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (unit_id, product_id, variant_id) DO UPDATE SET quantity = excluded.quantity, counted_at = excluded.counted_at`,
      ).bind(item.unitId, item.productId, item.variantId || '', item.quantity, now));
  }
  await env.DB.batch(statements);
  await invalidateMenuCache(url.origin);
  return responseJson({ updated: changes.length, stock: stock.length }, 200, origin);
}

export function validCategoryId(value) {
  return typeof value === 'string' && /^[a-z0-9-]{1,40}$/i.test(value);
}

function categoryIcon(value) {
  return typeof value === 'string' && /^[a-z0-9-]{1,40}$/i.test(value) ? value : 'cake';
}

export async function imageResponse(request, env, key, origin, ctx) {
  if (!/^[a-f0-9-]+\.(jpg|png|webp)$/.test(key)) {
    return responseJson({ error: 'Imagem não encontrada.' }, 404, origin);
  }
  const objectKey = `products/${key}`;
  const cache = typeof caches === 'undefined' ? null : caches.default;
  // O cache guarda a foto sem CORS; o cabeçalho vai a cada resposta, para quem pediu (SEGURANCA.md, S8).
  const cacheKey = new Request(new URL(request.url).toString());
  const withCors = (response) => {
    const headers = new Headers(response.headers);
    addCorsHeaders(headers, origin);
    return new Response(response.body, { status: response.status, headers });
  };
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return withCors(cached);
    } catch (error) {
      console.warn('Cloudflare cache read failed; serving image from R2.', error);
    }
  }

  const object = await env.IMAGES.get(objectKey);
  if (!object) return responseJson({ error: 'Imagem não encontrada.' }, 404, origin);

  const headers = new Headers({
    'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  const response = new Response(object.body, { headers });
  if (cache) {
    try {
      ctx.waitUntil(cache.put(cacheKey, response.clone()).catch((error) => {
        console.warn('Cloudflare cache write failed; image was served from R2.', error);
      }));
    } catch (error) {
      console.warn('Cloudflare cache write failed; image was served from R2.', error);
    }
  }
  return withCors(response);
}

/** Rotas administrativas de categorias, produtos e fotos. Retorna null quando a rota não é deste módulo. */
export async function handleCatalogAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/categories' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body || typeof body.nome !== 'string' || !body.nome.trim() || body.nome.length > 80) {
      return responseJson({ error: 'Informe o nome da categoria (até 80 caracteres).' }, 400, origin);
    }
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO categories (id, name, icon, color, description, position) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM categories))',
    ).bind(
      id,
      body.nome.trim(),
      categoryIcon(body.icone),
      /^#[0-9a-f]{6}$/i.test(body.cor) ? body.cor : '#688048',
      String(body.descricao || '').slice(0, 300),
    ).run();
    await invalidateMenuCache(url.origin);
    return responseJson({ id }, 201, origin);
  }

  if (url.pathname === '/api/admin/products' && request.method === 'POST') {
    const body = await readJson(request);
    const error = validateProduct(body);
    if (error) return responseJson({ error }, 400, origin);
    const id = crypto.randomUUID();
    const { variants, priceCents } = productVariantRows(body);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO products (id, category_id, name, description, tags, price_cents, image_key, available, made_to_order, lead_time_hours, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM products WHERE category_id = ?))',
      ).bind(
        id,
        body.categoria,
        body.nome.trim(),
        body.descricao.trim(),
        JSON.stringify(parseTags(body.tags)),
        priceCents,
        body.imageKey || null,
        body.disponivel === false ? 0 : 1,
        body.sobEncomenda ? 1 : 0,
        body.antecedenciaHoras ?? null,
        body.categoria,
      ),
      ...insertVariantStatements(env, id, variants),
      ...(body.lojas !== undefined ? productUnitStatements(env, id, body.lojas) : []),
    ]);
    await invalidateMenuCache(url.origin);
    return responseJson({ id }, 201, origin);
  }

  if (url.pathname === '/api/admin/catalog/prices' && request.method === 'POST') {
    return applyCatalogChanges(env, await readJson(request), url, origin);
  }

  const productAvailabilityMatch = url.pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)\/availability$/i);
  if (productAvailabilityMatch && request.method === 'PATCH') {
    // { sale: 'ready' | 'scheduled' | 'off' } (seletor "Venda" do painel) ou o antigo { available }.
    const body = await readJson(request);
    if (body && SALE_MODES.includes(body.sale)) {
      const { available, madeToOrder } = saleColumns(body.sale);
      const result = await env.DB.prepare(
        'UPDATE products SET available = ?, made_to_order = ? WHERE id = ?',
      ).bind(available, madeToOrder, productAvailabilityMatch[1]).run();
      if (!result.meta?.changes) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
      await invalidateMenuCache(url.origin);
      return responseJson({ ok: true, sale: body.sale }, 200, origin);
    }
    if (!body || typeof body.available !== 'boolean') {
      return responseJson({ error: 'Escolha a venda do produto: pronta entrega, só agendado ou fora do cardápio.' }, 400, origin);
    }
    const result = await env.DB.prepare(
      'UPDATE products SET available = ? WHERE id = ?',
    ).bind(body.available ? 1 : 0, productAvailabilityMatch[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, available: body.available }, 200, origin);
  }

  const productMatch = url.pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)$/i);
  if (productMatch && request.method === 'PUT') {
    const body = await readJson(request);
    const error = validateProduct(body);
    if (error) return responseJson({ error }, 400, origin);
    const current = await env.DB.prepare('SELECT image_key FROM products WHERE id = ?').bind(productMatch[1]).first();
    if (!current) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    const existing = await env.DB.prepare('SELECT id FROM product_variants WHERE product_id = ?')
      .bind(productMatch[1]).all();
    const { variants, priceCents } = productVariantRows(
      body,
      new Set((existing.results || []).map((variant) => variant.id)),
    );
    // Manter os ids dos tamanhos preserva sacolas já abertas no cardápio.
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE products SET category_id = ?, name = ?, description = ?, tags = ?, price_cents = ?, image_key = ?, available = ?, made_to_order = ?, lead_time_hours = ? WHERE id = ?',
      ).bind(
        body.categoria,
        body.nome.trim(),
        body.descricao.trim(),
        JSON.stringify(parseTags(body.tags)),
        priceCents,
        body.imageKey || null,
        body.disponivel === false ? 0 : 1,
        body.sobEncomenda ? 1 : 0,
        body.antecedenciaHoras ?? null,
        productMatch[1],
      ),
      env.DB.prepare('DELETE FROM product_variants WHERE product_id = ?').bind(productMatch[1]),
      ...insertVariantStatements(env, productMatch[1], variants),
      ...(body.lojas !== undefined ? productUnitStatements(env, productMatch[1], body.lojas) : []),
    ]);
    if (current.image_key && current.image_key !== body.imageKey) await env.IMAGES.delete(current.image_key);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  if (productMatch && request.method === 'DELETE') {
    const current = await env.DB.prepare('SELECT image_key FROM products WHERE id = ?').bind(productMatch[1]).first();
    if (!current) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(productMatch[1]).run();
    if (current.image_key) await env.IMAGES.delete(current.image_key);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  if (url.pathname === '/api/admin/upload' && request.method === 'POST') {
    const form = await request.formData();
    const file = form.get('image');
    if (!(file instanceof File) || file.type !== 'image/webp' || file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return responseJson({ error: 'Envie uma imagem convertida para WebP de até 5 MB.' }, 400, origin);
    }
    // O tipo vem do navegador: confere os bytes (docs/SEGURANCA.md, S7).
    if (!IMAGE_SIGNATURES.webp(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) {
      return responseJson({ error: 'O arquivo enviado não é uma imagem WebP válida.' }, 400, origin);
    }
    const key = `products/${crypto.randomUUID()}.webp`;
    await env.IMAGES.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
    return responseJson({ imageKey: key, imageUrl: `${url.origin}/media/${key.slice('products/'.length)}` }, 201, origin);
  }

  const categoryMatch = url.pathname.match(/^\/api\/admin\/categories\/([a-z0-9-]+)$/i);
  if (categoryMatch && request.method === 'PUT') {
    const body = await readJson(request);
    if (!body || typeof body.nome !== 'string' || !body.nome.trim() || body.nome.length > 80) {
      return responseJson({ error: 'Informe o nome da categoria (até 80 caracteres).' }, 400, origin);
    }
    const result = await env.DB.prepare(
      'UPDATE categories SET name = ?, icon = ?, color = ?, description = ? WHERE id = ?',
    ).bind(
      body.nome.trim(),
      categoryIcon(body.icone),
      /^#[0-9a-f]{6}$/i.test(body.cor) ? body.cor : '#688048',
      String(body.descricao || '').slice(0, 300),
      categoryMatch[1],
    ).run();
    if (!result.meta?.changes) return responseJson({ error: 'Categoria não encontrada.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  if (categoryMatch && request.method === 'DELETE') {
    const used = await env.DB.prepare('SELECT COUNT(*) AS count FROM products WHERE category_id = ?').bind(categoryMatch[1]).first();
    if (used?.count) return responseJson({ error: 'Mova ou remova os produtos desta categoria antes de excluí-la.' }, 409, origin);
    const result = await env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(categoryMatch[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Categoria não encontrada.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  return null;
}
