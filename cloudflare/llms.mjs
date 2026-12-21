// /llms.txt (e alias /llm.txt): resumo estruturado em Markdown para mecanismos de busca e IAs (llmstxt.org).
// Gerado dinamicamente a partir das tabelas públicas (lojas e catálogo), com cache de borda de 5 min.
// Nunca inclui dados privados (pedidos, clientes, motoboys, credenciais ou configurações internas).
import { brasiliaToday, normalizeScheduleConfig } from './schedule.mjs';

const LLMS_CACHE_SECONDS = 300;
const WEEKDAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function formatCurrency(cents) {
  return `R$ ${(Number(cents || 0) / 100).toFixed(2).replace('.', ',')}`;
}

function formatWhatsapp(phone) {
  const digits = String(phone || '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return String(phone || '').trim();
}

function openDaysSummary(scheduleConfigRaw) {
  const cfg = normalizeScheduleConfig(scheduleConfigRaw);
  const closed = new Set(cfg.closedWeekdays || []);
  if (!closed.size) return 'Todos os dias';
  const open = WEEKDAY_NAMES.filter((_, idx) => !closed.has(idx));
  const closedNames = WEEKDAY_NAMES.filter((_, idx) => closed.has(idx));
  if (!open.length) return 'Consulte os horários no cardápio';
  return `${open.join(', ')} (fecha: ${closedNames.join(', ')})`;
}

/** Gera o texto Markdown no padrão llms.txt a partir dos dados públicos da loja e do cardápio. */
export function buildLlmsTxt({
  origin,
  units = [],
  categories = [],
  products = [],
  variants = [],
  productUnits = [],
  today = brasiliaToday(),
}) {
  const base = String(origin || '').replace(/\/+$/, '');
  const lines = [
    '# La Bolaria',
    '',
    '> Confeitaria artesanal de bolos caseiros mineiros com sabor de casa de vó em Curitiba/PR. Pedidos online pelo cardápio digital para retirada na loja ou entrega.',
    '',
    `- Site principal: ${base}/`,
    '',
  ];

  // Lojas
  lines.push('## Lojas');
  lines.push('');
  if (!units.length) {
    lines.push('Nenhuma loja cadastrada no momento.');
    lines.push('');
  } else {
    for (const unit of units) {
      lines.push(`### La Bolaria — ${unit.name}`);
      if (unit.delivery_origin_address) {
        lines.push(`- Endereço: ${unit.delivery_origin_address.trim()}`);
      }
      if (unit.whatsapp) {
        const digits = String(unit.whatsapp).replace(/\D/g, '');
        lines.push(`- WhatsApp: ${formatWhatsapp(digits)} (https://api.whatsapp.com/send?phone=${digits})`);
      }
      lines.push(`- Cardápio online: ${base}/pages/cardapio?unidade=${encodeURIComponent(unit.id)}`);
      if (unit.slug) lines.push(`- Página de links: ${base}/${encodeURIComponent(unit.slug)}`);
      if (unit.location_url) lines.push(`- Google Maps: ${unit.location_url.trim()}`);
      lines.push(`- Dias de funcionamento: ${openDaysSummary(unit.schedule_config)}`);
      if (Number.isSafeInteger(unit.delivery_fee_cents)) {
        lines.push(`- Frete de entrega: ${unit.delivery_fee_cents === 0 ? 'Grátis' : `${formatCurrency(unit.delivery_fee_cents)} (fixo)`}`);
      } else {
        lines.push('- Frete de entrega: A combinar com a loja');
      }
      const extras = [
        unit.instagram_url ? `Instagram (${unit.instagram_url.trim()})` : '',
        unit.facebook_url ? `Facebook (${unit.facebook_url.trim()})` : '',
        unit.ifood_url ? `iFood (${unit.ifood_url.trim()})` : '',
        unit.delivery99_url ? `99Food (${unit.delivery99_url.trim()})` : '',
        unit.yooga_url ? `Yooga (${unit.yooga_url.trim()})` : '',
        unit.review_url ? `Avaliações no Google (${unit.review_url.trim()})` : '',
      ].filter(Boolean);
      if (extras.length) lines.push(`- Canais e redes: ${extras.join(' · ')}`);
      lines.push('');
    }
  }

  // Cardápio (apenas itens ativos e não vencidos)
  const variantsByProduct = new Map();
  for (const v of variants) {
    if (v.available === 0) continue;
    if (!variantsByProduct.has(v.product_id)) variantsByProduct.set(v.product_id, []);
    variantsByProduct.get(v.product_id).push(v);
  }
  const unitNameById = new Map(units.map((u) => [u.id, u.name]));
  const unitsByProduct = new Map();
  for (const pu of productUnits) {
    if (!unitsByProduct.has(pu.product_id)) unitsByProduct.set(pu.product_id, []);
    unitsByProduct.get(pu.product_id).push(pu.unit_id);
  }

  const activeProducts = products.filter((p) => p.available !== 0
    && (!p.expires_on || String(p.expires_on) >= today));

  if (activeProducts.length) {
    lines.push('## Cardápio');
    lines.push('');
    const catList = [...categories, { id: '', name: 'Outros' }];
    for (const cat of catList) {
      const items = activeProducts.filter((p) => (p.category_id || '') === cat.id);
      if (!items.length) continue;
      lines.push(`### ${cat.name}`);
      if (cat.description) lines.push(cat.description.trim());
      for (const p of items) {
        const pVariants = variantsByProduct.get(p.id) || [];
        const pricePart = pVariants.length
          ? pVariants.map((v) => `${v.name}: ${formatCurrency(v.price_cents)}`).join(' / ')
          : formatCurrency(p.price_cents);
        const storePart = p.all_units === 0
          ? (() => {
            const names = (unitsByProduct.get(p.id) || []).map((id) => unitNameById.get(id)).filter(Boolean);
            return names.length ? ` [Lojas: ${names.join(', ')}]` : '';
          })()
          : '';
        const desc = p.description ? ` — ${p.description.trim().replace(/\s+/g, ' ')}` : '';
        lines.push(`- **${p.name}** (${pricePart})${storePart}${desc}`);
      }
      lines.push('');
    }
  }

  lines.push('## Informações adicionais');
  lines.push(`- Política de privacidade: ${base}/pages/privacidade`);
  lines.push('');
  return lines.join('\n');
}

export async function llmsTxtResponse(request, env, siteOrigin, ctx) {
  const cache = globalThis.caches?.default;
  const cacheKey = new Request(`${siteOrigin}/llms.txt`, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const [units, categories, products, variants, productUnits] = await Promise.all([
    env.DB.prepare('SELECT id, name, slug, whatsapp, delivery_origin_address, delivery_fee_cents, location_url, instagram_url, facebook_url, ifood_url, delivery99_url, yooga_url, review_url, schedule_config FROM units ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, name, description FROM categories ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, category_id, name, description, price_cents, available, all_units, expires_on FROM products ORDER BY position, name').all(),
    env.DB.prepare('SELECT id, product_id, name, price_cents, available FROM product_variants ORDER BY product_id, position').all(),
    env.DB.prepare('SELECT product_id, unit_id FROM product_units').all(),
  ]);

  const body = buildLlmsTxt({
    origin: siteOrigin,
    units: units.results || [],
    categories: categories.results || [],
    products: products.results || [],
    variants: variants.results || [],
    productUnits: productUnits.results || [],
  });

  const response = new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': `public, max-age=${LLMS_CACHE_SECONDS}`,
    },
  });
  if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
