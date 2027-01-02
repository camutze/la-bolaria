// Backup: exportação, validação e restauração.
// O painel monta e lê o ZIP no navegador: no plano grátis, o Worker tem só 10 ms de CPU por requisição,
// e montar ou abrir um ZIP com ~100 fotos gasta de 40 a 100 ms. Por isso o Worker só entrega os dados
// (/backup/data; as fotos vêm de /media, com cache) e recebe cada foto separada (/import/image) antes
// dos dados (/import/apply). As antigas /export e /import (ZIP inteiro no Worker) foram removidas em
// 17/12/2026: não cabiam no plano grátis.
import { isExpiryDate } from './product-expiry.mjs';
import { groupVariants, invalidateMenuCache, validCategoryId } from './catalog.mjs';
import {
  IMAGE_SIGNATURES, isHttpsUrl, NO_STORE, readJson, readLimitedBody, responseJson,
} from './http.mjs';
import { MAX_ORDER_ITEM_NAME, MAX_ORDER_ITEMS, normalizeRejectionReason } from './orders.mjs';
import { isValidDate, MAX_LEAD_TIME_HOURS, parseSlotId } from './schedule.mjs';
import { validateCustomLinks, validLinkOrder, validUnitSlug } from './units.mjs';
import { normalizeCouponCode } from './coupons.mjs';
import { MAX_STOCK_QUANTITY, stockKey, trackedKeys } from './stock.mjs';
import { validProgress, validPublicCode } from './order-tracking.mjs';

const MAX_BACKUP_JSON_BYTES = 20 * 1024 * 1024;
export const MAX_BACKUP_ARCHIVE_BYTES = 150 * 1024 * 1024;

/** Erro do backup com o status HTTP (tamanho, foto ausente): vira resposta JSON no painel e no Drive. */
export class BackupArchiveError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BackupArchiveError';
    this.status = status;
  }
}

const MAX_BACKUP_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DISCARD_KEYS = 1000;
const MAX_SETTING_VALUE_LENGTH = 50000;
const STAGED_IMAGE_KEY = /^products\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(webp|jpg|png)$/;
const IMAGE_CONTENT_TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };

// Versão 2 (desde a migration 0012) não traz `categories.shape`, `products.art` nem `products.ifood_url`.
// Backups da versão 1 continuam aceitos: esses campos são ignorados na restauração.
// Versão 3 (desde a migration 0014) traz agenda das lojas, produtos sob encomenda e pedidos agendados.
// Em backups v1 e v2 esses campos faltam e a restauração usa os padrões do schema.
// Versão 4 (desde a migration 0015) traz a tabela `coupons` e o cupom e o desconto dos pedidos.
// Em backups v1 a v3 não há cupons: a restauração deixa a tabela vazia e os pedidos sem desconto.
// Versão 5 (desde a migration 0016) traz a tabela `promotions` (descontos automáticos). Antes dela,
// a restauração deixa a tabela vazia.
// Versão 8 (desde a migration 0023) traz a promoção de frete grátis (`free_shipping`) e o pedido
// mínimo dela (`min_subtotal_cents`); antes, o mínimo fica 0.
// Versão 9 (desde a migration 0025) traz o link de avaliação do Google das lojas (`units.review_url`);
// antes, fica vazio.
// Versão 10 (desde a migration 0026) traz a ordem dos botões do Linktree (`units.link_order`, JSON);
// antes, a ordem padrão ('[]').
// Versão 11 (desde a migration 0028) traz o estoque de pronta entrega (`product_stock`); antes, sem controle.
// Versão 12 (desde a migration 0029) traz o "Só agendado" de cada tamanho (`product_variants.made_to_order`); antes, 0.
// Versão 13 (desde a migration 0030) traz o "Sem controle" do estoque (`track_stock` em produtos e
// tamanhos); antes, controlado só o item que tinha estoque. Em qualquer versão, o que estava indisponível (`available = 0`)
// volta controlado e sem estoque ("Esgotado"), como na migration, e o estoque de item sem controle
// ou somente agendado é descartado.
const BACKUP_VERSION = 22;
const SUPPORTED_BACKUP_VERSIONS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
const LEGACY_CATEGORY_FIELDS = ['shape'];
const LEGACY_PRODUCT_FIELDS = ['art', 'ifood_url'];

function withoutFields(row, fields) {
  const copy = { ...row };
  for (const field of fields) delete copy[field];
  return copy;
}

function validBackupRows(backup) {
  if (!backup || backup.format !== 'la-bolaria-d1-backup' || !SUPPORTED_BACKUP_VERSIONS.has(backup.version)
    || !backup.tables || typeof backup.tables !== 'object') {
    return 'Formato de backup inválido ou não compatível.';
  }

  const {
    units,
    categories,
    products,
    admin_settings: settings,
    orders = [],
    product_variants: variants = [],
    product_units: productUnits = [],
    product_combo_items: productComboItems = [],
    product_sales: productSales = [],
    sales_orders: salesOrders = [],
    product_stock: productStock = [],
    coupons = [],
    promotions = [],
    couriers = [],
  } = backup.tables;
  if (!Array.isArray(couriers)) return 'Os motoboys do backup são inválidos.';
  if (!Array.isArray(productStock)) return 'O estoque do backup é inválido.';
  if (!Array.isArray(productUnits)) return 'As lojas dos produtos do backup são inválidas.';
  if (!Array.isArray(productSales)) return 'A contagem dos mais vendidos do backup é inválida.';
  if (!Array.isArray(salesOrders)) return 'A contagem do ticket médio do backup é inválida.';
  if (!Array.isArray(variants)) return 'Os tamanhos dos produtos do backup são inválidos.';
  if (!Array.isArray(coupons)) return 'Os cupons do backup são inválidos.';
  if (!Array.isArray(promotions)) return 'Os descontos do backup são inválidos.';
  if (!Array.isArray(units) || !Array.isArray(categories) || !Array.isArray(products) || !Array.isArray(settings)) {
    return 'O backup contém tabelas inválidas.';
  }
  if (!Array.isArray(orders)) return 'Os pedidos do backup são inválidos.';

  const unitIds = new Set();
  const unitSlugs = new Set();
  for (const unit of units) {
    if (!unit || typeof unit.id !== 'string' || !unit.id || unit.id.length > 100
      || unitIds.has(unit.id) || typeof unit.name !== 'string' || !unit.name.trim() || unit.name.length > 80
      || !validUnitSlug(unit.slug) || unitSlugs.has(unit.slug)
      || typeof unit.whatsapp !== 'string' || (unit.whatsapp && !/^[1-9]\d{9,14}$/.test(unit.whatsapp))
      || !Number.isSafeInteger(unit.position) || unit.position < 0) {
      return 'Uma ou mais lojas do backup são inválidas.';
    }
    if (unit.delivery_origin_address !== undefined
      && (typeof unit.delivery_origin_address !== 'string' || unit.delivery_origin_address.length > 300)) {
      return 'A configuração de entrega de uma loja do backup é inválida.';
    }
    if (unit.delivery_fee_cents !== undefined && unit.delivery_fee_cents !== null
      && (!Number.isSafeInteger(unit.delivery_fee_cents) || unit.delivery_fee_cents < 0 || unit.delivery_fee_cents > 50000)) {
      return 'O frete fixo de uma loja do backup é inválido.';
    }
    if (unit.custom_links !== undefined && typeof unit.custom_links !== 'string') {
      return 'Os botões personalizados de uma loja do backup são inválidos.';
    }
    if (unit.schedule_config !== undefined
      && (typeof unit.schedule_config !== 'string' || unit.schedule_config.length > 10000)) {
      return 'A agenda de uma loja do backup é inválida.';
    }
    let customLinks;
    try { customLinks = JSON.parse(unit.custom_links ?? '[]'); } catch {
      return 'Os botões personalizados de uma loja do backup são inválidos.';
    }
    const customLinksError = validateCustomLinks(customLinks);
    if (customLinksError) return customLinksError;
    unitIds.add(unit.id);
    unitSlugs.add(unit.slug);
    for (const field of ['location_url', 'instagram_url', 'delivery99_url', 'ifood_url', 'yooga_url', 'facebook_url']) {
      if (typeof unit[field] !== 'string' || unit[field].length > 500
        || (unit[field] && !isHttpsUrl(unit[field]))) {
        return 'Um ou mais links das lojas do backup são inválidos.';
      }
    }
    if (unit.review_url !== undefined && (typeof unit.review_url !== 'string' || unit.review_url.length > 500
      || (unit.review_url && !isHttpsUrl(unit.review_url)))) {
      return 'Um ou mais links das lojas do backup são inválidos.';
    }
    if (unit.link_order !== undefined) {
      let linkOrder;
      try { linkOrder = typeof unit.link_order === 'string' ? JSON.parse(unit.link_order) : null; } catch { linkOrder = null; }
      if (!validLinkOrder(linkOrder)) return 'A ordem dos botões de uma loja do backup é inválida.';
    }
  }

  const categoryIds = new Set();
  for (const category of categories) {
    if (!category || !validCategoryId(category.id) || categoryIds.has(category.id)
      || typeof category.name !== 'string' || !category.name.trim() || category.name.length > 80
      || typeof category.icon !== 'string' || !/^[a-z0-9-]{1,40}$/i.test(category.icon)
      || typeof category.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(category.color)
      || typeof category.description !== 'string' || category.description.length > 300
      || !Number.isSafeInteger(category.position) || category.position < 0
      || (category.requires_cake !== undefined && category.requires_cake !== 0 && category.requires_cake !== 1)
      || (category.counts_as_cake !== undefined && category.counts_as_cake !== 0 && category.counts_as_cake !== 1)) {
      return 'Uma ou mais categorias do backup são inválidas.';
    }
    categoryIds.add(category.id);
  }

  const productIds = new Set();
  for (const product of products) {
    if (!product || typeof product.tags !== 'string') {
      return 'Os dados de um ou mais produtos do backup são inválidos.';
    }
    let tags;
    try {
      tags = JSON.parse(product?.tags);
    } catch {
      return 'Os dados de um ou mais produtos do backup são inválidos.';
    }
    if (!product || typeof product.id !== 'string' || !product.id || product.id.length > 100
      || productIds.has(product.id) || !categoryIds.has(product.category_id)
      || typeof product.name !== 'string' || !product.name.trim() || product.name.length > 120
      || typeof product.description !== 'string' || product.description.length > 500
      || !Array.isArray(tags) || tags.length > 10 || tags.some((tag) => typeof tag !== 'string' || tag.length > 40)
      || (product.price_cents !== null && (!Number.isSafeInteger(product.price_cents)
        || product.price_cents < 0 || product.price_cents > 10000000))
      || (product.image_key !== null && product.image_key !== ''
        && !/^products\/[a-f0-9-]+\.(jpg|png|webp)$/.test(product.image_key))
      || ![0, 1].includes(product.available)
      || !Number.isSafeInteger(product.position) || product.position < 0) {
      return 'Um ou mais produtos do backup são inválidos.';
    }
    if ((product.made_to_order !== undefined && ![0, 1].includes(product.made_to_order))
      || (product.expires_on !== undefined && product.expires_on !== null && !isExpiryDate(product.expires_on))
      || (product.lead_time_hours !== undefined && product.lead_time_hours !== null
        && (!Number.isSafeInteger(product.lead_time_hours) || product.lead_time_hours < 0
          || product.lead_time_hours > MAX_LEAD_TIME_HOURS))) {
      return 'A encomenda de um ou mais produtos do backup é inválida.';
    }
    if (product.all_units !== undefined && ![0, 1].includes(product.all_units)) {
      return 'As lojas de um ou mais produtos do backup são inválidas.';
    }
    if (product.track_stock !== undefined && ![0, 1].includes(product.track_stock)) {
      return 'O controle de estoque de um ou mais produtos do backup é inválido.';
    }
    productIds.add(product.id);
  }

  const productUnitKeys = new Set();
  for (const row of productUnits) {
    const key = `${row?.product_id}|${row?.unit_id}`;
    if (!row || !productIds.has(row.product_id) || !unitIds.has(row.unit_id) || productUnitKeys.has(key)) {
      return 'As lojas de um ou mais produtos do backup são inválidas.';
    }
    productUnitKeys.add(key);
  }

  // Mais vendidos: o produto pode ter sido apagado (o nome fica guardado), a loja não.
  const saleKeys = new Set();
  for (const row of productSales) {
    const key = `${row?.sale_date}|${row?.unit_id}|${row?.product_id}|${row?.size}`;
    if (!row || !isValidDate(row.sale_date) || !unitIds.has(row.unit_id)
      || typeof row.product_id !== 'string' || !row.product_id || row.product_id.length > 100
      || typeof row.product_name !== 'string' || row.product_name.length > 160
      || typeof row.size !== 'string' || row.size.length > 40
      || !Number.isSafeInteger(row.quantity) || row.quantity < 0
      || !Number.isSafeInteger(row.revenue_cents) || row.revenue_cents < 0
      || saleKeys.has(key)) {
      return 'A contagem dos mais vendidos do backup é inválida.';
    }
    saleKeys.add(key);
  }

  // Ticket médio (versão 15): pedidos e receita por dia e loja.
  const orderKeys = new Set();
  for (const row of salesOrders) {
    const key = `${row?.sale_date}|${row?.unit_id}`;
    if (!row || !isValidDate(row.sale_date) || !unitIds.has(row.unit_id)
      || !Number.isSafeInteger(row.orders) || row.orders < 0
      || !Number.isSafeInteger(row.revenue_cents) || row.revenue_cents < 0
      || orderKeys.has(key)) {
      return 'A contagem do ticket médio do backup é inválida.';
    }
    orderKeys.add(key);
  }

  // Estoque (versão 11): loja e produto precisam existir; o tamanho é '' ou um id do produto.
  const variantOwner = new Map(variants.map((variant) => [variant?.id, variant?.product_id]));
  const stockKeys = new Set();
  for (const row of productStock) {
    const key = `${row?.unit_id}|${row?.product_id}|${row?.variant_id}`;
    if (!row || !unitIds.has(row.unit_id) || !productIds.has(row.product_id)
      || typeof row.variant_id !== 'string' || (row.variant_id && variantOwner.get(row.variant_id) !== row.product_id)
      || !Number.isSafeInteger(row.quantity) || row.quantity < 0 || row.quantity > MAX_STOCK_QUANTITY
      || !Number.isSafeInteger(row.counted_at) || row.counted_at < 0 || stockKeys.has(key)) {
      return 'O estoque do backup é inválido.';
    }
    stockKeys.add(key);
  }

  const variantIds = new Set();
  const variantNames = new Set();
  for (const variant of variants) {
    const nameKey = `${variant?.product_id}:${variant?.name}`;
    if (!variant || typeof variant.id !== 'string' || !variant.id || variant.id.length > 100
      || variantIds.has(variant.id) || !productIds.has(variant.product_id)
      || typeof variant.name !== 'string' || !variant.name.trim() || variant.name.length > 40
      || variantNames.has(nameKey)
      || !Number.isSafeInteger(variant.price_cents) || variant.price_cents < 0 || variant.price_cents > 10000000
      || ![0, 1].includes(variant.available)
      || (variant.made_to_order !== undefined && ![0, 1].includes(variant.made_to_order))
      || (variant.track_stock !== undefined && ![0, 1].includes(variant.track_stock))
      || !Number.isSafeInteger(variant.position) || variant.position < 0) {
      return 'Um ou mais tamanhos de produtos do backup são inválidos.';
    }
    variantIds.add(variant.id);
    variantNames.add(nameKey);
  }

  const courierIds = new Set();
  for (const courier of couriers) {
    if (!courier || typeof courier.id !== 'string' || !courier.id || courier.id.length > 100
      || courierIds.has(courier.id) || !unitIds.has(courier.unit_id)
      || typeof courier.name !== 'string' || !courier.name.trim() || courier.name.length > 80
      || typeof courier.phone !== 'string' || !/^[1-9]\d{9,14}$/.test(courier.phone)
      || ![0, 1].includes(courier.active)
      || !Number.isSafeInteger(courier.created_at) || courier.created_at < 0
      || (courier.updated_at !== undefined && (!Number.isSafeInteger(courier.updated_at) || courier.updated_at < 0))) {
      return 'Um ou mais motoboys do backup são inválidos.';
    }
    courierIds.add(courier.id);
  }

  const orderIds = new Set();
  const publicCodes = new Set();
  for (const order of orders) {
    let items;
    try { items = JSON.parse(order?.items); } catch {
      return 'Um ou mais pedidos do backup contêm itens inválidos.';
    }
    if (!order || typeof order.id !== 'string' || !order.id || order.id.length > 100
      || orderIds.has(order.id) || !unitIds.has(order.unit_id)
      || typeof order.customer_name !== 'string' || !order.customer_name.trim() || order.customer_name.length > 100
      || typeof order.customer_phone !== 'string'
      || (order.customer_phone !== '' && !/^[1-9]\d{9,14}$/.test(order.customer_phone))
      || !Array.isArray(items) || items.length < 1 || items.length > MAX_ORDER_ITEMS
      || typeof order.notes !== 'string' || order.notes.length > 1000
      || !['pickup', 'delivery'].includes(order.fulfillment)
      || typeof order.delivery_address !== 'string' || order.delivery_address.length > 500
      || !Number.isSafeInteger(order.subtotal_cents) || order.subtotal_cents < 0
      || (order.delivery_fee_cents !== undefined && order.delivery_fee_cents !== null
        && (!Number.isSafeInteger(order.delivery_fee_cents) || order.delivery_fee_cents < 0
          || order.fulfillment !== 'delivery'
          || !Number.isSafeInteger(order.subtotal_cents + order.delivery_fee_cents)))
      || (order.status_updated_at !== undefined
        && (!Number.isSafeInteger(order.status_updated_at) || order.status_updated_at < 0))
      || (order.closed_at !== undefined && order.closed_at !== null
        && (!Number.isSafeInteger(order.closed_at) || order.closed_at < 0))
      || !['pending', 'approved', 'rejected', 'cancelled'].includes(order.status)
      || !['pending', 'paid', 'failed', 'refunded'].includes(order.payment_status)
      || !Number.isSafeInteger(order.created_at) || order.created_at < 0
      || (order.coupon_code !== undefined && order.coupon_code !== null
        && (typeof order.coupon_code !== 'string' || !normalizeCouponCode(order.coupon_code)))
      || (order.discount_cents !== undefined && order.discount_cents !== null
        && (!Number.isSafeInteger(order.discount_cents) || order.discount_cents < 0
          || order.discount_cents > order.subtotal_cents))) {
      return 'Um ou mais pedidos do backup são inválidos.';
    }
    const hasDate = order.scheduled_date !== undefined && order.scheduled_date !== null;
    const hasSlot = order.scheduled_slot !== undefined && order.scheduled_slot !== null;
    const optionalText = (value) => value === undefined || value === null
      || (typeof value === 'string' && value.length <= 1000);
    if (hasDate !== hasSlot
      || (hasDate && (typeof order.scheduled_date !== 'string' || !isValidDate(order.scheduled_date)))
      || (hasSlot && (typeof order.scheduled_slot !== 'string' || !parseSlotId(order.scheduled_slot)))
      || !optionalText(order.calendar_event_id) || !optionalText(order.calendar_sync_error)
      || normalizeRejectionReason(order.rejection_reason) === undefined) {
      return 'O agendamento de um ou mais pedidos do backup é inválido.';
    }
    if (items.some((item) => !item || typeof item.productId !== 'string'
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > MAX_ORDER_ITEM_NAME
      || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99
      || !Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0
      || !Number.isSafeInteger(item.lineTotalCents)
      || item.lineTotalCents !== item.quantity * item.unitPriceCents)) {
      return 'Os itens de um ou mais pedidos do backup são inválidos.';
    }
    const itemsSubtotal = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
    if (!Number.isSafeInteger(itemsSubtotal) || itemsSubtotal !== order.subtotal_cents
      || (order.fulfillment === 'delivery'
        && !order.delivery_address.trim())
      || (order.fulfillment === 'pickup'
        && order.delivery_address)) {
      return 'O subtotal ou a modalidade de um pedido do backup é inconsistente.';
    }
    // Versão 6: etapa do pedido e código curto (os dois opcionais; códigos não se repetem).
    const hasCode = order.public_code !== undefined && order.public_code !== null;
    if ((hasCode && (!validPublicCode(order.public_code) || publicCodes.has(order.public_code)))
      || !validProgress(order.progress, order.fulfillment)
      || (order.progress != null && order.status !== 'approved')
      || (order.progress_updated_at != null
        && (!Number.isSafeInteger(order.progress_updated_at) || order.progress_updated_at < 0))
      || (order.progress_auto != null && ![0, 1].includes(order.progress_auto))) {
      return 'A etapa ou o código de um ou mais pedidos do backup é inválido.';
    }
    // Versão 7: origem do pedido (opcional; sem ela, "site").
    if (order.source !== undefined && order.source !== null && !['site', 'painel'].includes(order.source)) {
      return 'A origem de um ou mais pedidos do backup é inválida.';
    }
    if (hasCode) publicCodes.add(order.public_code);
    orderIds.add(order.id);
  }

  const couponIds = new Set();
  const couponCodes = new Set();
  const optionalCount = (value) => value === undefined || value === null || (Number.isSafeInteger(value) && value >= 0);
  for (const coupon of coupons) {
    if (!coupon || typeof coupon.id !== 'string' || !coupon.id || coupon.id.length > 100 || couponIds.has(coupon.id)
      || typeof coupon.code !== 'string' || normalizeCouponCode(coupon.code) !== coupon.code || couponCodes.has(coupon.code)
      || (coupon.description !== undefined && (typeof coupon.description !== 'string' || coupon.description.length > 80))
      || !['percent', 'fixed'].includes(coupon.discount_type)
      || !Number.isSafeInteger(coupon.discount_value) || coupon.discount_value < 1
      || (coupon.discount_type === 'percent' && coupon.discount_value > 100)
      || !optionalCount(coupon.min_subtotal_cents) || !optionalCount(coupon.max_uses) || !optionalCount(coupon.expires_at)
      || (coupon.unit_id !== undefined && coupon.unit_id !== null && !unitIds.has(coupon.unit_id))
      || ![0, 1].includes(coupon.active) || !optionalCount(coupon.used_count)
      || !Number.isSafeInteger(coupon.created_at) || coupon.created_at < 0) {
      return 'Um ou mais cupons do backup são inválidos.';
    }
    couponIds.add(coupon.id);
    couponCodes.add(coupon.code);
  }

  const promotionIds = new Set();
  const jsonArray = (text, check) => {
    if (typeof text !== 'string' || text.length > 40_000) return false;
    try {
      const value = JSON.parse(text);
      return Array.isArray(value) && value.every(check);
    } catch {
      return false;
    }
  };
  for (const promotion of promotions) {
    // Produtos apagados podem continuar na lista (o desconto só deixa de valer para eles).
    if (!promotion || typeof promotion.id !== 'string' || !promotion.id || promotion.id.length > 100
      || promotionIds.has(promotion.id)
      || typeof promotion.name !== 'string' || !promotion.name.trim() || promotion.name.length > 40
      || !['percent', 'fixed', 'free_shipping'].includes(promotion.discount_type)
      || !Number.isSafeInteger(promotion.discount_value)
      || (promotion.discount_type === 'free_shipping' ? promotion.discount_value !== 0 : promotion.discount_value < 1)
      || (promotion.discount_type === 'percent' && promotion.discount_value > 100)
      || !optionalCount(promotion.min_subtotal_cents)
      || !jsonArray(promotion.product_ids, (id) => typeof id === 'string' && id.length <= 100)
      || !jsonArray(promotion.weekdays, (day) => Number.isInteger(day) && day >= 0 && day <= 6)
      || (promotion.unit_id !== undefined && promotion.unit_id !== null && !unitIds.has(promotion.unit_id))
      || !optionalCount(promotion.starts_at) || !optionalCount(promotion.ends_at)
      || ![0, 1].includes(promotion.active)
      || !Number.isSafeInteger(promotion.created_at) || promotion.created_at < 0) {
      return 'Um ou mais descontos do backup são inválidos.';
    }
    promotionIds.add(promotion.id);
  }

  const settingKeys = new Set();
  for (const setting of settings) {
    if (!setting || typeof setting.key !== 'string' || !setting.key || setting.key.length > 100
      || settingKeys.has(setting.key) || typeof setting.value !== 'string' || setting.value.length > MAX_SETTING_VALUE_LENGTH) {
      return 'As configurações do backup são inválidas.';
    }
    settingKeys.add(setting.key);
  }
  return null;
}

async function readBackup(request) {
  const declaredSize = Number(request.headers.get('Content-Length') || 0);
  if (declaredSize > MAX_BACKUP_JSON_BYTES) return { error: 'O arquivo JSON excede 20 MB.' };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_JSON_BYTES) {
    return { error: 'O arquivo JSON excede 20 MB.' };
  }
  try {
    return { backup: JSON.parse(text) };
  } catch {
    return { error: 'O arquivo não contém JSON válido.' };
  }
}

async function replaceBackup(env, backup, stagedImages = new Map()) {
  const {
    units,
    categories,
    products,
    admin_settings: settings,
    orders = [],
    product_variants: variants = [],
    product_units: productUnits = [],
    product_combo_items: productComboItems = [],
    product_sales: productSales = [],
    sales_orders: salesOrders = [],
    product_stock: productStock = [],
    coupons = [],
    promotions = [],
    couriers = [],
  } = backup.tables;
  const imageKeyMap = new Map(stagedImages);
  // Backups antigos (v1 a v12, antes do I13/I14): sem track_stock, ter estoque era ser controlado,
  // e available = 0 virava controlado com 0 ("Esgotado"). Desde v13/I14, available = 0 é "Desativado"
  // e preserva o estoque guardado.
  const legacyOffToSoldOut = backup.version < 13;
  const stockedKeys = new Set(productStock.map((row) => stockKey(row.product_id, row.variant_id)));
  const withStockControl = (row, key) => (legacyOffToSoldOut && row.available === 0
    ? { ...row, available: 1, track_stock: 1 }
    : { ...row, track_stock: row.track_stock ?? (stockedKeys.has(key) ? 1 : 0) });
  const restoredProducts = products.map((product) => withStockControl({
    ...product,
    image_key: imageKeyMap.get(product.image_key) || product.image_key,
  }, stockKey(product.id)));
  const restoredVariants = variants.map((variant) => withStockControl(variant, stockKey(variant.product_id, variant.id)));
  // Estoque só de item controlado e não somente agendado (stock.mjs); em backups < 13, descarta de indisponíveis.
  const variantsOf = groupVariants(restoredVariants);
  const allowed = new Set(restoredProducts.flatMap((product) => trackedKeys(product, variantsOf.get(product.id) || [])));
  const wasOff = legacyOffToSoldOut ? new Set([
    ...products.filter((product) => product.available === 0).map((product) => stockKey(product.id)),
    ...variants.filter((variant) => variant.available === 0).map((variant) => stockKey(variant.product_id, variant.id)),
  ]) : new Set();
  const restoredStock = productStock.filter((row) => {
    const key = stockKey(row.product_id, row.variant_id);
    return allowed.has(key) && !wasOff.has(key);
  });
  const unitsJson = JSON.stringify(units);
  const statements = [
    env.DB.prepare('DELETE FROM orders'),
    env.DB.prepare('DELETE FROM couriers'),
    env.DB.prepare('DELETE FROM coupons'),
    env.DB.prepare('DELETE FROM promotions'),
    env.DB.prepare('DELETE FROM product_sales'),
    env.DB.prepare('DELETE FROM sales_orders'),
    env.DB.prepare('DELETE FROM product_stock'),
    env.DB.prepare('DELETE FROM product_units'),
    env.DB.prepare('DELETE FROM product_variants'),
    env.DB.prepare('DELETE FROM products'),
    env.DB.prepare('DELETE FROM categories'),
    // Manter o ID preserva o acesso do caixa nas lojas que continuam no backup.
    // Soltar os slugs dentro do mesmo batch permite trocar slugs entre duas lojas.
    env.DB.prepare("DELETE FROM units WHERE id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))").bind(unitsJson),
    env.DB.prepare("UPDATE units SET slug = ':' || id"),
    env.DB.prepare('DELETE FROM admin_settings'),
    env.DB.prepare('DELETE FROM login_attempts'),
    env.DB.prepare(
      `INSERT INTO units (id, name, whatsapp, position, location_url, instagram_url, delivery99_url, ifood_url, yooga_url, facebook_url, slug, custom_links, delivery_origin_address, schedule_config, delivery_fee_cents, review_url, link_order) SELECT json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.whatsapp'), json_extract(value, '$.position'), json_extract(value, '$.location_url'), json_extract(value, '$.instagram_url'), json_extract(value, '$.delivery99_url'), json_extract(value, '$.ifood_url'), json_extract(value, '$.yooga_url'), json_extract(value, '$.facebook_url'), json_extract(value, '$.slug'), COALESCE(json_extract(value, '$.custom_links'), '[]'), COALESCE(json_extract(value, '$.delivery_origin_address'), ''), COALESCE(json_extract(value, '$.schedule_config'), '{}'), json_extract(value, '$.delivery_fee_cents'), COALESCE(json_extract(value, '$.review_url'), ''), COALESCE(json_extract(value, '$.link_order'), '[]') FROM json_each(?) WHERE 1
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, whatsapp = excluded.whatsapp, position = excluded.position,
         location_url = excluded.location_url, instagram_url = excluded.instagram_url,
         delivery99_url = excluded.delivery99_url, ifood_url = excluded.ifood_url,
         yooga_url = excluded.yooga_url, facebook_url = excluded.facebook_url, slug = excluded.slug,
         custom_links = excluded.custom_links, delivery_origin_address = excluded.delivery_origin_address,
         schedule_config = excluded.schedule_config, delivery_fee_cents = excluded.delivery_fee_cents,
         review_url = excluded.review_url, link_order = excluded.link_order`,
    ).bind(unitsJson),
    env.DB.prepare(
      'INSERT INTO categories (id, name, icon, color, description, position, requires_cake, counts_as_cake) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.name\'), json_extract(value, \'$.icon\'), json_extract(value, \'$.color\'), json_extract(value, \'$.description\'), json_extract(value, \'$.position\'), COALESCE(json_extract(value, \'$.requires_cake\'), 0), COALESCE(json_extract(value, \'$.counts_as_cake\'), 1) FROM json_each(?)',
    ).bind(JSON.stringify(categories)),
    env.DB.prepare(
      'INSERT INTO products (id, category_id, name, description, tags, price_cents, image_key, available, made_to_order, lead_time_hours, position, all_units, track_stock, expires_on, dietary_flags) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.category_id\'), json_extract(value, \'$.name\'), json_extract(value, \'$.description\'), json_extract(value, \'$.tags\'), json_extract(value, \'$.price_cents\'), json_extract(value, \'$.image_key\'), json_extract(value, \'$.available\'), COALESCE(json_extract(value, \'$.made_to_order\'), 0), json_extract(value, \'$.lead_time_hours\'), json_extract(value, \'$.position\'), COALESCE(json_extract(value, \'$.all_units\'), 1), COALESCE(json_extract(value, \'$.track_stock\'), 0), json_extract(value, \'$.expires_on\'), COALESCE(json_extract(value, \'$.dietary_flags\'), \'[]\') FROM json_each(?)',
    ).bind(JSON.stringify(restoredProducts)),
    env.DB.prepare(
      'INSERT INTO product_variants (id, product_id, name, price_cents, available, made_to_order, position, track_stock) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.product_id\'), json_extract(value, \'$.name\'), json_extract(value, \'$.price_cents\'), json_extract(value, \'$.available\'), COALESCE(json_extract(value, \'$.made_to_order\'), 0), json_extract(value, \'$.position\'), COALESCE(json_extract(value, \'$.track_stock\'), 0) FROM json_each(?)',
    ).bind(JSON.stringify(restoredVariants)),
    env.DB.prepare('INSERT INTO product_units (product_id, unit_id) SELECT json_extract(value, \'$.product_id\'), json_extract(value, \'$.unit_id\') FROM json_each(?)').bind(JSON.stringify(productUnits)),
    ...(productComboItems.length ? [env.DB.prepare(
      'INSERT INTO product_combo_items (combo_product_id, item_product_id, item_variant_id, quantity, position) SELECT json_extract(value, \'$.combo_product_id\'), json_extract(value, \'$.item_product_id\'), COALESCE(json_extract(value, \'$.item_variant_id\'), \'\'), COALESCE(json_extract(value, \'$.quantity\'), 1), COALESCE(json_extract(value, \'$.position\'), 0) FROM json_each(?)',
    ).bind(JSON.stringify(productComboItems))] : []),
    env.DB.prepare(
      'INSERT INTO product_sales (sale_date, unit_id, product_id, product_name, size, quantity, revenue_cents) SELECT json_extract(value, \'$.sale_date\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.product_id\'), json_extract(value, \'$.product_name\'), json_extract(value, \'$.size\'), json_extract(value, \'$.quantity\'), json_extract(value, \'$.revenue_cents\') FROM json_each(?)',
    ).bind(JSON.stringify(productSales)),
    env.DB.prepare(
      'INSERT INTO sales_orders (sale_date, unit_id, orders, revenue_cents) SELECT json_extract(value, \'$.sale_date\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.orders\'), json_extract(value, \'$.revenue_cents\') FROM json_each(?)',
    ).bind(JSON.stringify(salesOrders)),
    env.DB.prepare(
      'INSERT INTO product_stock (unit_id, product_id, variant_id, quantity, counted_at) SELECT json_extract(value, \'$.unit_id\'), json_extract(value, \'$.product_id\'), json_extract(value, \'$.variant_id\'), json_extract(value, \'$.quantity\'), json_extract(value, \'$.counted_at\') FROM json_each(?)',
    ).bind(JSON.stringify(restoredStock)),
    env.DB.prepare(
      'INSERT INTO admin_settings (key, value) SELECT json_extract(value, \'$.key\'), json_extract(value, \'$.value\') FROM json_each(?)',
    ).bind(JSON.stringify(settings)),
    env.DB.prepare(
      'INSERT INTO couriers (id, unit_id, name, phone, active, created_at, updated_at) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.name\'), json_extract(value, \'$.phone\'), COALESCE(json_extract(value, \'$.active\'), 1), json_extract(value, \'$.created_at\'), COALESCE(json_extract(value, \'$.updated_at\'), json_extract(value, \'$.created_at\')) FROM json_each(?)',
    ).bind(JSON.stringify(couriers)),
    env.DB.prepare(
      'INSERT INTO orders (id, unit_id, customer_name, customer_phone, items, notes, fulfillment, delivery_address, subtotal_cents, status, payment_status, created_at, delivery_fee_cents, status_updated_at, closed_at, scheduled_date, scheduled_slot, calendar_event_id, calendar_sync_error, coupon_code, discount_cents, progress, progress_updated_at, progress_auto, public_code, source, rejection_reason, courier_id, courier_name, delivery_order, hurry_requested_at, hurry_count, customer_confirmed_at, cancelled_by) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.customer_name\'), COALESCE(json_extract(value, \'$.customer_phone\'), \'\'), json_extract(value, \'$.items\'), json_extract(value, \'$.notes\'), json_extract(value, \'$.fulfillment\'), json_extract(value, \'$.delivery_address\'), json_extract(value, \'$.subtotal_cents\'), json_extract(value, \'$.status\'), json_extract(value, \'$.payment_status\'), json_extract(value, \'$.created_at\'), json_extract(value, \'$.delivery_fee_cents\'), COALESCE(json_extract(value, \'$.status_updated_at\'), json_extract(value, \'$.created_at\')), json_extract(value, \'$.closed_at\'), json_extract(value, \'$.scheduled_date\'), json_extract(value, \'$.scheduled_slot\'), json_extract(value, \'$.calendar_event_id\'), json_extract(value, \'$.calendar_sync_error\'), json_extract(value, \'$.coupon_code\'), COALESCE(json_extract(value, \'$.discount_cents\'), 0), json_extract(value, \'$.progress\'), json_extract(value, \'$.progress_updated_at\'), COALESCE(json_extract(value, \'$.progress_auto\'), 0), json_extract(value, \'$.public_code\'), COALESCE(json_extract(value, \'$.source\'), \'site\'), json_extract(value, \'$.rejection_reason\'), json_extract(value, \'$.courier_id\'), json_extract(value, \'$.courier_name\'), json_extract(value, \'$.delivery_order\'), json_extract(value, \'$.hurry_requested_at\'), COALESCE(json_extract(value, \'$.hurry_count\'), 0), json_extract(value, \'$.customer_confirmed_at\'), json_extract(value, \'$.cancelled_by\') FROM json_each(?)',
    ).bind(JSON.stringify(orders)),
    env.DB.prepare(
      'INSERT INTO coupons (id, code, description, discount_type, discount_value, min_subtotal_cents, max_uses, expires_at, unit_id, active, used_count, created_at, updated_at) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.code\'), COALESCE(json_extract(value, \'$.description\'), \'\'), json_extract(value, \'$.discount_type\'), json_extract(value, \'$.discount_value\'), COALESCE(json_extract(value, \'$.min_subtotal_cents\'), 0), json_extract(value, \'$.max_uses\'), json_extract(value, \'$.expires_at\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.active\'), COALESCE(json_extract(value, \'$.used_count\'), 0), json_extract(value, \'$.created_at\'), COALESCE(json_extract(value, \'$.updated_at\'), json_extract(value, \'$.created_at\')) FROM json_each(?)',
    ).bind(JSON.stringify(coupons)),
    env.DB.prepare(
      'INSERT INTO promotions (id, name, discount_type, discount_value, product_ids, unit_id, starts_at, ends_at, weekdays, active, created_at, updated_at, min_subtotal_cents) SELECT json_extract(value, \'$.id\'), json_extract(value, \'$.name\'), json_extract(value, \'$.discount_type\'), json_extract(value, \'$.discount_value\'), json_extract(value, \'$.product_ids\'), json_extract(value, \'$.unit_id\'), json_extract(value, \'$.starts_at\'), json_extract(value, \'$.ends_at\'), json_extract(value, \'$.weekdays\'), json_extract(value, \'$.active\'), json_extract(value, \'$.created_at\'), COALESCE(json_extract(value, \'$.updated_at\'), json_extract(value, \'$.created_at\')), COALESCE(json_extract(value, \'$.min_subtotal_cents\'), 0) FROM json_each(?)',
    ).bind(JSON.stringify(promotions)),
  ];
  await env.DB.batch(statements);
  return {
    units: units.length,
    categories: categories.length,
    products: products.length,
    variants: variants.length,
    orders: orders.length,
    coupons: coupons.length,
    promotions: promotions.length,
    couriers: couriers.length,
    images: stagedImages.size,
  };
}

/**
 * Dados e fotos do backup atual: { backup, backupJson, imageKeys }. Usado pelo backup do painel e pelo
 * backup no Google Drive. Erros de tamanho ou de foto ausente vêm como BackupArchiveError.
 * `checkImages` confere no R2 se cada foto existe (o painel confere sozinho ao baixar pelo /media).
 */
export async function collectBackup(env, { checkImages = true } = {}) {
  const [units, categories, products, settings, orders, variants, coupons, promotions, productUnits, productSales, productStock, salesOrders, couriers, productComboItems] = await Promise.all([
    env.DB.prepare('SELECT * FROM units ORDER BY position, name').all(),
    env.DB.prepare('SELECT * FROM categories ORDER BY position, name').all(),
    env.DB.prepare('SELECT * FROM products ORDER BY position, name').all(),
    env.DB.prepare('SELECT * FROM admin_settings ORDER BY key').all(),
    env.DB.prepare('SELECT * FROM orders ORDER BY created_at').all(),
    env.DB.prepare('SELECT * FROM product_variants ORDER BY product_id, position').all(),
    env.DB.prepare('SELECT * FROM coupons ORDER BY created_at').all(),
    env.DB.prepare('SELECT * FROM promotions ORDER BY created_at').all(),
    env.DB.prepare('SELECT * FROM product_units ORDER BY product_id, unit_id').all(),
    env.DB.prepare('SELECT * FROM product_sales ORDER BY sale_date, unit_id, product_id, size').all(),
    env.DB.prepare('SELECT * FROM product_stock ORDER BY unit_id, product_id, variant_id').all(),
    env.DB.prepare('SELECT * FROM sales_orders ORDER BY sale_date, unit_id').all(),
    env.DB.prepare('SELECT * FROM couriers ORDER BY unit_id, name').all(),
    Promise.resolve().then(() => env.DB.prepare('SELECT * FROM product_combo_items ORDER BY combo_product_id, position').all()).catch(() => ({ results: [] })),
  ]);
  const backup = {
    format: 'la-bolaria-d1-backup',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    tables: {
      units: units.results || [],
      categories: (categories.results || []).map((row) => withoutFields(row, LEGACY_CATEGORY_FIELDS)),
      products: (products.results || []).map((row) => withoutFields(row, LEGACY_PRODUCT_FIELDS)),
      admin_settings: settings.results || [],
      orders: orders.results || [],
      product_variants: variants.results || [],
      product_units: productUnits.results || [],
      product_combo_items: productComboItems.results || [],
      product_sales: productSales.results || [],
      sales_orders: salesOrders.results || [],
      product_stock: productStock.results || [],
      coupons: coupons.results || [],
      promotions: promotions.results || [],
      couriers: couriers.results || [],
    },
  };
  const backupJson = JSON.stringify(backup);
  const backupBytes = new TextEncoder().encode(backupJson).byteLength;
  if (backupBytes > MAX_BACKUP_JSON_BYTES) {
    throw new BackupArchiveError('Os dados JSON do backup excedem o limite de 20 MB.', 413);
  }
  const validationError = validBackupRows(backup);
  if (validationError) throw new BackupArchiveError(`Não foi possível exportar: ${validationError}`, 500);

  const imageKeys = [...new Set((products.results || [])
    .map((product) => product.image_key)
    .filter((key) => typeof key === 'string' && key))];
  let estimatedBytes = backupBytes + 120;
  for (const imageKey of checkImages ? imageKeys : []) {
    const image = await env.IMAGES.head(imageKey);
    if (!image) throw new BackupArchiveError(`A foto ${imageKey} não foi encontrada no armazenamento.`, 409);
    estimatedBytes += image.size + 120 + 2 * `images/${imageKey}`.length;
    if (estimatedBytes > MAX_BACKUP_ARCHIVE_BYTES) {
      throw new BackupArchiveError('O backup ZIP excederia o limite de 150 MB.', 413);
    }
  }
  return { backup, backupJson, imageKeys };
}

/** Rotas administrativas de backup. Retorna null quando a rota não é deste módulo. */
export async function handleBackupAdmin(request, env, url, origin) {
  // Dados do backup, sem as fotos: o painel baixa as fotos pelo /media e monta o ZIP.
  if (url.pathname === '/api/admin/backup/data' && request.method === 'GET') {
    try {
      const { backup, imageKeys } = await collectBackup(env, { checkImages: false });
      return responseJson({ backup, imageKeys }, 200, origin, NO_STORE);
    } catch (error) {
      if (error instanceof BackupArchiveError) return responseJson({ error: error.message }, error.status, origin);
      throw error;
    }
  }

  // Uma foto do ZIP que o painel abriu: guarda com uma chave nova e devolve a chave.
  if (url.pathname === '/api/admin/backup/import/image' && request.method === 'PUT') {
    const extension = url.searchParams.get('ext');
    if (!IMAGE_CONTENT_TYPES[extension]) return responseJson({ error: 'Formato de foto não aceito.' }, 400, origin);
    const result = await readLimitedBody(request, MAX_BACKUP_IMAGE_BYTES);
    if (result.error) return responseJson({ error: 'Uma foto do backup passa de 5 MB ou está vazia.' }, 413, origin);
    if (!IMAGE_SIGNATURES[extension](result.bytes)) {
      return responseJson({ error: 'Uma foto do backup não é uma imagem válida.' }, 400, origin);
    }
    const key = `products/${crypto.randomUUID()}.${extension}`;
    await env.IMAGES.put(key, result.bytes, {
      httpMetadata: { contentType: IMAGE_CONTENT_TYPES[extension], cacheControl: 'public, max-age=31536000, immutable' },
    });
    return responseJson({ key }, 201, origin);
  }

  // Dados do backup e o mapa "foto do backup → foto enviada": substitui tudo de uma vez.
  if (url.pathname === '/api/admin/backup/import/apply' && request.method === 'POST') {
    const result = await readBackup(request);
    if (result.error) return responseJson({ error: result.error }, 400, origin);
    const { backup, images = {} } = result.backup || {};
    if (!backup || !images || typeof images !== 'object' || Array.isArray(images)) {
      return responseJson({ error: 'Dados de importação inválidos.' }, 400, origin);
    }
    const validationError = validBackupRows(backup);
    if (validationError) return responseJson({ error: validationError }, 400, origin);
    const referenced = new Set(backup.tables.products.map((product) => product.image_key).filter(Boolean));
    const entries = Object.entries(images);
    for (const [oldKey, newKey] of entries) {
      if (!referenced.has(oldKey) || typeof newKey !== 'string' || !STAGED_IMAGE_KEY.test(newKey)) {
        return responseJson({ error: 'O backup contém uma foto inesperada.' }, 400, origin);
      }
    }
    if (entries.length) {
      // Lista o prefixo products/ em lotes (1 chamada por 1.000 objetos) em vez de 1 head() por foto,
      // evitando estourar o limite de 50 subrequisições do plano grátis em backups com muitas fotos.
      const existing = new Set();
      let cursor;
      do {
        const listed = await env.IMAGES.list({ prefix: 'products/', ...(cursor ? { cursor } : {}) });
        for (const object of listed?.objects || []) existing.add(object.key);
        cursor = listed?.truncated ? listed.cursor : undefined;
      } while (cursor);
      for (const [, newKey] of entries) {
        if (!existing.has(newKey)) {
          return responseJson({ error: 'Uma foto enviada não foi encontrada. Importe de novo.' }, 409, origin);
        }
      }
    }
    const previousKeys = new Set(
      ((await env.DB.prepare('SELECT DISTINCT image_key FROM products WHERE image_key IS NOT NULL').all()).results || [])
        .map((row) => row.image_key)
        .filter((key) => typeof key === 'string' && key),
    );
    const imageMap = new Map(entries);
    const imported = await replaceBackup(env, backup, imageMap);
    const restoredKeys = new Set(
      backup.tables.products
        .map((product) => imageMap.get(product.image_key) || product.image_key)
        .filter((key) => typeof key === 'string' && key),
    );
    const orphanKeys = [...previousKeys].filter((key) => !restoredKeys.has(key));
    if (orphanKeys.length) {
      try {
        for (let start = 0; start < orphanKeys.length; start += 1000) {
          await env.IMAGES.delete(orphanKeys.slice(start, start + 1000));
        }
      } catch (error) {
        console.error('Failed to delete orphan R2 images after backup restore', error);
      }
    }
    await invalidateMenuCache(url.origin);
    return responseJson({ ok: true, imported }, 200, origin);
  }

  // Importação que falhou: apaga as fotos enviadas, menos as que algum produto já usa.
  if (url.pathname === '/api/admin/backup/import/discard' && request.method === 'POST') {
    const body = await readJson(request);
    const keys = body?.keys;
    if (!Array.isArray(keys) || keys.length > MAX_DISCARD_KEYS || keys.some((key) => typeof key !== 'string' || !STAGED_IMAGE_KEY.test(key))) {
      return responseJson({ error: 'Lista de fotos inválida.' }, 400, origin);
    }
    const inUse = new Set(((await env.DB.prepare('SELECT image_key FROM products WHERE image_key IS NOT NULL').all()).results || [])
      .map((row) => row.image_key));
    const removable = keys.filter((key) => !inUse.has(key));
    await Promise.allSettled(removable.map((key) => env.IMAGES.delete(key)));
    return responseJson({ deleted: removable.length }, 200, origin);
  }

  return null;
}
