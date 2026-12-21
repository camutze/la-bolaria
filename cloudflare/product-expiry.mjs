// Validade do produto (0038): `products.expires_on` é o último dia (Brasília) em que ele aparece.
// Depois disso some do cardápio e dos pedidos na hora (productExpired) e o Cron das 3h05–3h55 apaga o
// produto e a foto, poucos por execução para caber no limite de subrequisições do plano grátis.
import { brasiliaToday } from './schedule.mjs';

export const MAX_EXPIRED_PER_RUN = 5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "AAAA-MM-DD" válido (dia que existe no calendário). */
export function isExpiryDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Produto vencido: tem validade e ela já passou (o último dia ainda vale). */
export function productExpired(row, now = Date.now()) {
  return typeof row?.expires_on === 'string' && row.expires_on < brasiliaToday(now).date;
}

/**
 * body.validoAte: undefined (não muda), null (sem validade) ou "AAAA-MM-DD" de hoje em diante.
 * Devolve a mensagem de erro, ou ''.
 */
export function validateExpiry(value, now = Date.now()) {
  if (value === undefined || value === null) return '';
  if (!isExpiryDate(value)) return 'Validade inválida: escolha uma data ou marque "Sem validade".';
  if (value < brasiliaToday(now).date) return 'A validade não pode ser uma data que já passou.';
  return '';
}

/** Apaga os produtos vencidos (e as fotos no R2). Devolve quantos apagou. */
export async function deleteExpiredProducts(env, now = Date.now()) {
  const { results = [] } = await env.DB.prepare(
    'SELECT id, image_key FROM products WHERE expires_on IS NOT NULL AND expires_on < ? ORDER BY expires_on, id LIMIT ?',
  ).bind(brasiliaToday(now).date, MAX_EXPIRED_PER_RUN).all();
  if (!results.length) return 0;
  await env.DB.prepare('DELETE FROM products WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(results.map((row) => row.id))).run();
  const candidateKeys = [...new Set(results.map((row) => row.image_key).filter((key) => typeof key === 'string' && key.startsWith('products/')))];
  if (candidateKeys.length && env.IMAGES) {
    // Só apaga no R2 se nenhum outro produto ainda usar a mesma chave (I30).
    const used = await env.DB.prepare(
      'SELECT image_key FROM products WHERE image_key IN (SELECT value FROM json_each(?))',
    ).bind(JSON.stringify(candidateKeys)).all();
    const stillUsed = new Set((used.results || []).map((row) => row.image_key));
    const keys = candidateKeys.filter((key) => !stillUsed.has(key));
    if (keys.length) await env.IMAGES.delete(keys);
  }
  return results.length;
}
