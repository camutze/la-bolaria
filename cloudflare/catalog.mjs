// Cardápio público, categorias, produtos, tamanhos e fotos no R2.
import { readSession, sessionSecret } from './auth.mjs';
import { addCorsHeaders, IMAGE_SIGNATURES, readJson, responseJson, UUID_PATTERN } from './http.mjs';
import { publicNotice, readNotice } from './notice.mjs';
import { loadCurrentPromotions, publicPromotion } from './promotions.mjs';
import { MAX_LEAD_TIME_HOURS, normalizeScheduleConfig, publicScheduleConfig } from './schedule.mjs';
import { parseLinkOrder } from './units.mjs';
import { groupStockByUnit, keepStockStatement, trackedKeys } from './stock.mjs';
import { productExpired, validateExpiry } from './product-expiry.mjs';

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

/** Responde `/api/menu` usando o cache de borda para visitantes e leitura direta para o painel autenticado. */
export async function menuResponse(request, env, apiOrigin, origin, ctx) {
  if (request.headers.has('Authorization')) {
    // Valida a assinatura HMAC (0 queries no D1) antes de furar o cache de borda (I30).
    const secret = sessionSecret(env, new URL(request.url));
    if (await readSession(request, secret)) {
      return responseJson(await getMenu(env, apiOrigin), 200, origin, { 'Cache-Control': 'no-store' });
    }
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
    // "Somente agendado" do tamanho (migration 0029): pede data mesmo com o produto de pronta entrega.
    ...(row.made_to_order === 1 ? { sobEncomenda: true } : {}),
    // Estoque controlado (migration 0030): sem a chave no estoque da loja, vale 0 ("Esgotado").
    ...(row.track_stock === 1 ? { controlaEstoque: true } : {}),
  };
}

function productForClient(row, apiOrigin, variants = [], unitIds = [], comboItems = []) {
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
    // Produto sem tamanhos com estoque controlado (com tamanhos, vale o de cada tamanho).
    controlaEstoque: row.track_stock === 1,
    antecedenciaHoras: row.lead_time_hours ?? null,
    // Validade (0038): último dia no cardápio; sem o campo, não vence.
    ...(row.expires_on ? { validoAte: row.expires_on } : {}),
    // Selos alimentares/alérgenos (0042): exibidos no "Expandir" e no cardápio PDF.
    ...(parseDietaryFlags(row.dietary_flags).length ? { selos: parseDietaryFlags(row.dietary_flags) } : {}),
    // Só nos produtos restritos a algumas lojas; sem o campo, o produto aparece em todas.
    ...(row.all_units === 0 ? { lojas: unitIds } : {}),
    // Itens do combo (0045, F4): quando preenchido, o produto é um combo.
    ...(comboItems.length ? { comboItens: comboItems } : {}),
  };
}

const MAX_COMBO_ITEMS = 12;

function groupComboItems(rows) {
  const byCombo = new Map();
  for (const row of rows || []) {
    if (!byCombo.has(row.combo_product_id)) byCombo.set(row.combo_product_id, []);
    byCombo.get(row.combo_product_id).push({
      productId: row.item_product_id,
      variantId: row.item_variant_id || '',
      quantity: Number(row.quantity) || 1,
    });
  }
  return byCombo;
}

function validateComboItems(value, selfProductId = '') {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return 'Itens do combo inválidos.';
  if (value.length > MAX_COMBO_ITEMS) return `Um combo pode ter no máximo ${MAX_COMBO_ITEMS} itens.`;
  const seen = new Set();
  for (const item of value) {
    if (!item || typeof item !== 'object') return 'Item do combo inválido.';
    if (typeof item.productId !== 'string' || !UUID_PATTERN.test(item.productId)) return 'Escolha um produto válido para cada item do combo.';
    if (selfProductId && item.productId === selfProductId) return 'Um combo não pode incluir a si mesmo.';
    const variantId = item.variantId ? String(item.variantId) : '';
    if (variantId && !UUID_PATTERN.test(variantId)) return 'Tamanho inválido no item do combo.';
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      return 'A quantidade de cada item do combo deve ser um número inteiro entre 1 e 20.';
    }
    const key = `${item.productId}|${variantId}`;
    if (seen.has(key)) return 'Não repita o mesmo produto e tamanho no combo; aumente a quantidade.';
    seen.add(key);
  }
  return null;
}

function comboItemStatements(env, productId, items) {
  if (items === undefined) return [];
  const list = Array.isArray(items) ? items : [];
  return [
    env.DB.prepare('DELETE FROM product_combo_items WHERE combo_product_id = ?').bind(productId),
    ...list.map((item, position) => env.DB.prepare(
      'INSERT INTO product_combo_items (combo_product_id, item_product_id, item_variant_id, quantity, position) VALUES (?, ?, ?, ?, ?)',
    ).bind(productId, item.productId, item.variantId || '', item.quantity, position)),
  ];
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

const DIETARY_FLAGS_ORDER = ['oleaginosas', 'sem_leite', 'sem_acucar', 'sem_gluten'];
const DIETARY_FLAGS_SET = new Set(DIETARY_FLAGS_ORDER);

/** Selos alimentares/alérgenos válidos (0042), na ordem oficial da legenda do cardápio. */
export function parseDietaryFlags(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const found = new Set(list.filter((item) => typeof item === 'string' && DIETARY_FLAGS_SET.has(item)));
  return DIETARY_FLAGS_ORDER.filter((code) => found.has(code));
}

function validateDietaryFlags(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > DIETARY_FLAGS_ORDER.length
    || value.some((item) => typeof item !== 'string' || !DIETARY_FLAGS_SET.has(item))) {
    return 'Selos alimentares inválidos.';
  }
  return null;
}

function dietaryFlagsStatement(env, productId, value) {
  return env.DB.prepare('UPDATE products SET dietary_flags = ? WHERE id = ?')
    .bind(JSON.stringify(parseDietaryFlags(value)), productId);
}

/** Validade (0038): null = sem validade. */
function expiryStatement(env, productId, value) {
  return env.DB.prepare('UPDATE products SET expires_on = ? WHERE id = ?').bind(value || null, productId);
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
  const [categoryResult, productResult, unitResult, variantResult, promotions, productUnitResult, notice, stockResult, comboResult] = await Promise.all([
    env.DB.prepare('SELECT id, name, icon, color, description, position, requires_cake, counts_as_cake FROM categories ORDER BY position, name').all(),
    env.DB.prepare('SELECT * FROM products ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, name, slug, whatsapp, location_url, instagram_url, delivery99_url, ifood_url, yooga_url, facebook_url, review_url, link_order, custom_links, delivery_origin_address, delivery_fee_cents, schedule_config FROM units ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, product_id, name, price_cents, available, made_to_order, track_stock, position FROM product_variants ORDER BY position, name').all(),
    loadCurrentPromotions(env),
    env.DB.prepare('SELECT product_id, unit_id FROM product_units ORDER BY product_id, unit_id').all(),
    readNotice(env),
    env.DB.prepare('SELECT unit_id, product_id, variant_id, quantity FROM product_stock').all(),
    Promise.resolve().then(() => env.DB.prepare('SELECT combo_product_id, item_product_id, item_variant_id, quantity, position FROM product_combo_items ORDER BY combo_product_id, position').all()).catch(() => ({ results: [] })),
  ]);
  const stockByUnit = groupStockByUnit(stockResult.results);
  const variantsByProduct = groupVariants(variantResult.results);
  const unitsByProduct = groupProductUnits(productUnitResult.results);
  const combosByProduct = groupComboItems(comboResult.results);
  return {
    categories: (categoryResult.results || []).map((row) => ({
      id: row.id,
      nome: row.name,
      icone: row.icon,
      cor: row.color,
      descricao: row.description,
      // Complemento (0035): só pode ser pedido junto com um bolo (produto de categoria sem a marca).
      precisaBolo: row.requires_cake === 1,
      // 0037: sem "Só com bolo", a categoria vale como bolo para os complementos, salvo se desmarcada.
      contaComoBolo: row.requires_cake !== 1 && row.counts_as_cake !== 0,
    })),
    // Vencido (0038) some na hora, mesmo antes do Cron da madrugada apagá-lo.
    products: (productResult.results || []).filter((row) => !productExpired(row)).map((row) =>
      productForClient(row, apiOrigin, variantsByProduct.get(row.id), unitsByProduct.get(row.id), combosByProduct.get(row.id))),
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
        // Estoque ("produto" ou "produto|tamanho" → quantidade); item controlado sem a chave = 0.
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
      if (variant.sobEncomenda !== undefined && typeof variant.sobEncomenda !== 'boolean') return '"Somente agendado" do tamanho inválido.';
      if (variant.controlaEstoque !== undefined && typeof variant.controlaEstoque !== 'boolean') return '"Sem controle" do tamanho inválido.';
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
  if (body.controlaEstoque !== undefined && typeof body.controlaEstoque !== 'boolean') {
    return 'Informe se o produto controla o estoque usando true ou false.';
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

/**
 * Linhas de tamanho prontas para gravar e o preço "a partir de" do produto. `existing`: os tamanhos
 * atuais (id → linha). Sem `controlaEstoque`, o tamanho mantém o que tinha; tamanho novo é controlado.
 */
function productVariantRows(body, existing = new Map()) {
  const variants = (body.tamanhos || []).map((variant, position) => {
    const current = variant.id ? existing.get(variant.id) : undefined;
    const madeToOrder = body.sobEncomenda === true || variant.sobEncomenda === true;
    return {
      id: current ? variant.id : crypto.randomUUID(),
      name: variant.nome.trim(),
      priceCents: Math.round(variant.preco * 100),
      available: variant.disponivel === false ? 0 : 1,
      madeToOrder: variant.sobEncomenda === true ? 1 : 0,
      trackStock: madeToOrder ? 0 : (typeof variant.controlaEstoque === 'boolean' ? (variant.controlaEstoque ? 1 : 0) : (current?.track_stock ?? 1)),
      position,
    };
  });
  const priceCents = variants.length
    ? Math.min(...variants.map((variant) => variant.priceCents))
    : Math.round(body.preco * 100);
  return { variants, priceCents };
}

function insertVariantStatements(env, productId, variants) {
  return variants.map((variant) => env.DB.prepare(
    'INSERT INTO product_variants (id, product_id, name, price_cents, available, made_to_order, track_stock, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(variant.id, productId, variant.name, variant.priceCents, variant.available, variant.madeToOrder, variant.trackStock, variant.position));
}

/** Itens controlados do produto como vai ficar (para apagar o estoque dos que deixaram de ser). */
function productStockKeys(productId, madeToOrder, trackStock, variants) {
  return trackedKeys(
    { id: productId, made_to_order: madeToOrder, track_stock: trackStock },
    variants.map((variant) => ({ id: variant.id, made_to_order: variant.madeToOrder, track_stock: variant.trackStock })),
  );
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

/**
 * Produto visto pelo Caixa (0036): `mine` = aparece na loja dele; `shared` = aparece em outra loja também.
 * Null quando o produto não existe.
 */
async function cashierProductScope(env, productId, unitId) {
  const row = await env.DB.prepare(
    `SELECT p.all_units AS allUnits,
       EXISTS (SELECT 1 FROM product_units pu WHERE pu.product_id = p.id AND pu.unit_id = ?) AS mine,
       EXISTS (SELECT 1 FROM product_units pu WHERE pu.product_id = p.id AND pu.unit_id <> ?) AS others
     FROM products p WHERE p.id = ?`,
  ).bind(unitId, unitId, productId).first();
  if (!row) return null;
  return { mine: row.allUnits === 1 || row.mine === 1, shared: row.allUnits === 1 || row.others === 1 };
}

/** Só apaga a foto no R2 se nenhum outro produto ainda apontar para ela (I30). */
async function deleteImageIfUnused(env, key) {
  if (!key || !env.IMAGES) return;
  const used = await env.DB.prepare('SELECT 1 AS used FROM products WHERE image_key = ? LIMIT 1').bind(key).first();
  if (!used) await env.IMAGES.delete(key);
}

/**
 * Rotas administrativas de categorias, produtos e fotos. Retorna null quando a rota não é deste módulo.
 * `cashierUnitId` (Caixa com as caixinhas de 0036): produto novo nasce só na loja dele, editar não muda
 * as lojas do produto, e só mexe/apaga produto que aparece na loja dele (apagar: só se for exclusivo dela).
 */
export async function handleCatalogAdmin(request, env, url, origin, { cashierUnitId = '' } = {}) {
  const cashierProductId = cashierUnitId
    && /^\/api\/admin\/products\/([a-f0-9-]+)(?:\/stock-flags)?$/i.exec(url.pathname)?.[1];
  if (cashierProductId) {
    const scope = await cashierProductScope(env, cashierProductId, cashierUnitId);
    if (!scope) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    if (!scope.mine) return responseJson({ error: 'Este produto não aparece na sua loja.' }, 403, origin);
    if (request.method === 'DELETE' && scope.shared) {
      return responseJson({ error: 'Este produto aparece em outras lojas: só o Super Admin pode apagá-lo.' }, 409, origin);
    }
  }
  if (url.pathname === '/api/admin/categories' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body || typeof body.nome !== 'string' || !body.nome.trim() || body.nome.length > 80) {
      return responseJson({ error: 'Informe o nome da categoria (até 80 caracteres).' }, 400, origin);
    }
    const id = crypto.randomUUID();
    await env.DB.prepare(
      'INSERT INTO categories (id, name, icon, color, description, position, requires_cake, counts_as_cake) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM categories), ?, ?)',
    ).bind(
      id,
      body.nome.trim(),
      categoryIcon(body.icone),
      /^#[0-9a-f]{6}$/i.test(body.cor) ? body.cor : '#688048',
      String(body.descricao || '').slice(0, 300),
      body.precisaBolo === true ? 1 : 0,
      body.contaComoBolo === false ? 0 : 1,
    ).run();
    await invalidateMenuCache(url.origin);
    return responseJson({ id }, 201, origin);
  }

  if (url.pathname === '/api/admin/products' && request.method === 'POST') {
    const body = await readJson(request);
    if (cashierUnitId && body && typeof body === 'object') {
      body.lojas = [cashierUnitId];
      delete body.validoAte; // validade: só o Super Admin
    }
    const error = validateProduct(body) || validateExpiry(body?.validoAte) || validateDietaryFlags(body?.selos) || validateComboItems(body?.comboItens);
    if (error) return responseJson({ error }, 400, origin);
    const isCombo = Array.isArray(body.comboItens) && body.comboItens.length > 0;
    if (isCombo && body.tamanhos?.length) {
      return responseJson({ error: 'Um combo não pode ter tamanhos próprios; escolha o tamanho em cada item do combo.' }, 400, origin);
    }
    const id = crypto.randomUUID();
    const { variants, priceCents } = productVariantRows(body);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO products (id, category_id, name, description, tags, price_cents, image_key, available, made_to_order, track_stock, lead_time_hours, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM products WHERE category_id = ?))',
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
        // Produto novo nasce controlado: "Esgotado" até alguém lançar o estoque (I13). "Somente agendado" (I41) e combo (F4) gravam 0.
        isCombo || body.sobEncomenda || body.controlaEstoque === false ? 0 : 1,
        body.antecedenciaHoras ?? null,
        body.categoria,
      ),
      ...insertVariantStatements(env, id, variants),
      ...(body.lojas !== undefined ? productUnitStatements(env, id, body.lojas) : []),
      ...(body.validoAte ? [expiryStatement(env, id, body.validoAte)] : []),
      ...(body.selos !== undefined ? [dietaryFlagsStatement(env, id, body.selos)] : []),
      ...(isCombo ? comboItemStatements(env, id, body.comboItens) : []),
    ]);
    await invalidateMenuCache(url.origin);
    return responseJson({ id }, 201, origin);
  }

  // Caixas "Sem controle", "Somente agendado" (I13) e "Desativado" (I14) da lista de produtos, do produto
  // ou de um tamanho. Body: { variantId?, todosTamanhos?, controlaEstoque?, sobEncomenda?, desativado? }.
  // `todosTamanhos: true` muda "Sem controle" ou "Desativado" em todos os tamanhos de uma vez.
  // Deixar de controlar apaga o estoque do item; desativar não (reativar volta com a mesma quantidade).
  const stockFlagsMatch = url.pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)\/stock-flags$/i);
  if (stockFlagsMatch && request.method === 'PATCH') {
    const body = await readJson(request);
    const flags = ['controlaEstoque', 'sobEncomenda', 'desativado'];
    const given = flags.filter((flag) => body?.[flag] !== undefined);
    const allSizes = body?.todosTamanhos === true;
    if (!body || !given.length || given.some((flag) => typeof body[flag] !== 'boolean')
      || (body.todosTamanhos !== undefined && !allSizes)
      || (allSizes && (body.variantId !== undefined || body.sobEncomenda !== undefined))
      || (body.variantId !== undefined && (typeof body.variantId !== 'string' || !UUID_PATTERN.test(body.variantId)))) {
      return responseJson({ error: 'Marque ou desmarque "Sem controle", "Somente agendado" ou "Desativado".' }, 400, origin);
    }
    const productId = stockFlagsMatch[1];
    const [product, variantResult] = await Promise.all([
      env.DB.prepare('SELECT id, made_to_order, track_stock, available FROM products WHERE id = ?').bind(productId).first(),
      env.DB.prepare('SELECT id, made_to_order, track_stock, available FROM product_variants WHERE product_id = ? ORDER BY position, name').bind(productId).all(),
    ]);
    if (!product) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    const variants = (variantResult.results || []).map((variant) => ({ ...variant }));
    let targets;
    if (allSizes) {
      if (!variants.length) return responseJson({ error: 'Este produto não tem tamanhos. Atualize a página.' }, 409, origin);
      targets = variants;
    } else {
      const target = body.variantId === undefined ? product : variants.find((variant) => variant.id === body.variantId);
      if (!target) return responseJson({ error: 'Este tamanho não existe mais. Atualize a página.' }, 409, origin);
      targets = [target];
    }
    for (const target of targets) {
      if (body.controlaEstoque !== undefined) target.track_stock = body.controlaEstoque ? 1 : 0;
      if (body.sobEncomenda !== undefined) {
        target.made_to_order = body.sobEncomenda ? 1 : 0;
        if (body.sobEncomenda) target.track_stock = 0; // I41: somente agendado marca sem controle automaticamente.
      }
      if (body.desativado !== undefined) target.available = body.desativado ? 0 : 1;
    }
    if (body.sobEncomenda === true && targets.includes(product) && variants.length) {
      for (const variant of variants) variant.track_stock = 0;
      targets = [product, ...variants];
    }
    const updates = targets.map((target) => (target === product
      ? env.DB.prepare('UPDATE products SET track_stock = ?, made_to_order = ?, available = ? WHERE id = ?')
        .bind(target.track_stock, target.made_to_order, target.available, productId)
      : env.DB.prepare('UPDATE product_variants SET track_stock = ?, made_to_order = ?, available = ? WHERE id = ? AND product_id = ?')
        .bind(target.track_stock, target.made_to_order, target.available, target.id, productId)));
    await env.DB.batch([...updates, keepStockStatement(env, productId, trackedKeys(product, variants))]);
    await invalidateMenuCache(url.origin);
    const flagsOf = (row) => ({ controlaEstoque: row.track_stock === 1, sobEncomenda: row.made_to_order === 1, desativado: row.available === 0 });
    return responseJson({
      ok: true,
      ...flagsOf(allSizes ? product : targets[0]),
      ...(variants.length ? { tamanhos: variants.map((variant) => ({ id: variant.id, ...flagsOf(variant) })) } : {}),
    }, 200, origin);
  }

  const productMatch = url.pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)$/i);
  if (productMatch && request.method === 'PUT') {
    const body = await readJson(request);
    if (cashierUnitId && body && typeof body === 'object') {
      delete body.lojas;
      delete body.validoAte; // validade: só o Super Admin
    }
    const error = validateProduct(body) || validateExpiry(body?.validoAte) || validateDietaryFlags(body?.selos) || validateComboItems(body?.comboItens, productMatch[1]);
    if (error) return responseJson({ error }, 400, origin);
    const isCombo = Array.isArray(body.comboItens) && body.comboItens.length > 0;
    if (isCombo && body.tamanhos?.length) {
      return responseJson({ error: 'Um combo não pode ter tamanhos próprios; escolha o tamanho em cada item do combo.' }, 400, origin);
    }
    const current = await env.DB.prepare('SELECT image_key, track_stock FROM products WHERE id = ?').bind(productMatch[1]).first();
    if (!current) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    const existing = await env.DB.prepare('SELECT id, track_stock FROM product_variants WHERE product_id = ?')
      .bind(productMatch[1]).all();
    const { variants, priceCents } = productVariantRows(
      body,
      new Map((existing.results || []).map((variant) => [variant.id, variant])),
    );
    const trackStock = isCombo || body.sobEncomenda
      ? 0
      : (typeof body.controlaEstoque === 'boolean' ? (body.controlaEstoque ? 1 : 0) : (current.track_stock ?? 0));
    // Manter os ids dos tamanhos preserva sacolas já abertas no cardápio.
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE products SET category_id = ?, name = ?, description = ?, tags = ?, price_cents = ?, image_key = ?, available = ?, made_to_order = ?, track_stock = ?, lead_time_hours = ? WHERE id = ?',
      ).bind(
        body.categoria,
        body.nome.trim(),
        body.descricao.trim(),
        JSON.stringify(parseTags(body.tags)),
        priceCents,
        body.imageKey || null,
        body.disponivel === false ? 0 : 1,
        body.sobEncomenda ? 1 : 0,
        trackStock,
        body.antecedenciaHoras ?? null,
        productMatch[1],
      ),
      env.DB.prepare('DELETE FROM product_variants WHERE product_id = ?').bind(productMatch[1]),
      ...insertVariantStatements(env, productMatch[1], variants),
      // Estoque só de itens controlados: tamanho removido, "Sem controle" ou "Somente agendado" perdem o dele.
      keepStockStatement(env, productMatch[1], productStockKeys(productMatch[1], body.sobEncomenda ? 1 : 0, trackStock, variants)),
      ...(body.lojas !== undefined ? productUnitStatements(env, productMatch[1], body.lojas) : []),
      ...(body.validoAte !== undefined ? [expiryStatement(env, productMatch[1], body.validoAte)] : []),
      ...(body.selos !== undefined ? [dietaryFlagsStatement(env, productMatch[1], body.selos)] : []),
      ...(body.comboItens !== undefined ? comboItemStatements(env, productMatch[1], body.comboItens) : []),
    ]);
    if (current.image_key && current.image_key !== body.imageKey) await deleteImageIfUnused(env, current.image_key);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true }, 200, origin);
  }

  if (productMatch && request.method === 'DELETE') {
    const current = await env.DB.prepare('SELECT image_key FROM products WHERE id = ?').bind(productMatch[1]).first();
    if (!current) return responseJson({ error: 'Produto não encontrado.' }, 404, origin);
    await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(productMatch[1]).run();
    if (current.image_key) await deleteImageIfUnused(env, current.image_key);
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
  // "Só com um bolo na sacola" (0035) ou "Conta como bolo" (0037): liga ou desliga uma das duas, sem
  // mexer no resto da categoria. Body: { precisaBolo } ou { contaComoBolo }.
  if (categoryMatch && request.method === 'PATCH') {
    const body = await readJson(request);
    const field = typeof body?.precisaBolo === 'boolean' ? 'precisaBolo' : typeof body?.contaComoBolo === 'boolean' ? 'contaComoBolo' : '';
    if (!field) return responseJson({ error: 'Informe se a categoria precisa de um bolo ou se conta como bolo.' }, 400, origin);
    const sql = field === 'precisaBolo'
      ? 'UPDATE categories SET requires_cake = ? WHERE id = ?'
      : 'UPDATE categories SET counts_as_cake = ? WHERE id = ?';
    const result = await env.DB.prepare(sql).bind(body[field] ? 1 : 0, categoryMatch[1]).run();
    if (!result.meta?.changes) return responseJson({ error: 'Categoria não encontrada.' }, 404, origin);
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, [field]: body[field] }, 200, origin);
  }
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
