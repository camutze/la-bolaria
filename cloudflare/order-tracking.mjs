// Acompanhamento do pedido: código curto, etapas (andamento), baixa automática, PDF curto e o que a
// página pública pode mostrar. Regras puras, sem D1; as rotas ficam em orders.mjs e worker.mjs.
import { signature } from './auth.mjs';
import { base64UrlEncode } from './http.mjs';
import { formatOrderNumber } from './order-receipt.mjs';
import { slotStartEpoch } from './schedule.mjs';

export const PUBLIC_CODE_LENGTH = 10;
const PUBLIC_CODE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const PUBLIC_CODE_PATTERN = /^[0-9A-Za-z]{10}$/;

/** Sem toque da loja, "Saiu para entrega" e "Pronto para retirar" viram entregue/retirado depois disto. */
export const DELIVERY_AUTO_COMPLETE_MS = 4 * 60 * 60 * 1000;

/** Quando o motoboy clica em "Iniciar entrega" (/m/), a baixa automática ocorre após 1 hora. */
export const COURIER_AUTO_COMPLETE_MS = 60 * 60 * 1000;

/** Intervalo mínimo entre cliques de "Pedir para acelerar" na página /p/ (I45). */
export const HURRY_COOLDOWN_MS = 15 * 60 * 1000;

/** Antecedência mínima para o cliente cancelar pedido agendado na página /p/ (I46). */
export const CUSTOMER_CANCEL_MIN_LEAD_MS = 24 * 60 * 60 * 1000;

/** O PDF curto vale até 7 dias depois da aprovação ou da data agendada, o que vier depois. */
export const SHORT_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RECEIPT_SIGNATURE_LENGTH = 16;

/** Etapas depois da aprovação, na ordem. `delivered` vale para entrega e retirada (o rótulo muda). */
export const PROGRESS_STEPS = {
  delivery: ['preparing', 'out_for_delivery', 'delivered'],
  pickup: ['preparing', 'ready_for_pickup', 'delivered'],
};
export const AWAITING_CUSTOMER_PROGRESS = ['out_for_delivery', 'ready_for_pickup'];

/**
 * 10 caracteres de [0-9A-Za-z] (cerca de 59 bits). Bytes ≥ 248 são descartados para não favorecer
 * nenhum caractere (248 = 4 × 62).
 */
export function createPublicCode() {
  let code = '';
  while (code.length < PUBLIC_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < 248 && code.length < PUBLIC_CODE_LENGTH) code += PUBLIC_CODE_ALPHABET[byte % 62];
    }
  }
  return code;
}

export function validPublicCode(value) {
  return typeof value === 'string' && PUBLIC_CODE_PATTERN.test(value);
}

export function validProgress(value, fulfillment) {
  return value === null || value === undefined || Boolean(PROGRESS_STEPS[fulfillment]?.includes(value));
}

/** '' quando a etapa pode ser gravada; senão, a mensagem para o painel. Pode pular etapas, nunca voltar. */
export function progressError(fulfillment, current, next) {
  const steps = PROGRESS_STEPS[fulfillment];
  if (!steps || !steps.includes(next)) return 'Essa etapa não vale para este pedido.';
  const currentIndex = current ? steps.indexOf(current) : -1;
  if (steps.indexOf(next) <= currentIndex) return 'O pedido já passou dessa etapa.';
  return '';
}

/**
 * Dá baixa como entregue/retirado nos pedidos que atingiram o prazo de baixa automática:
 * - 1 hora após o motoboy iniciar a entrega (`auto_deliver_at <= now`); ou
 * - 4 horas em "Saiu para entrega" / "Pronto para retirar" sem toque manual.
 * A hora gravada é o fim do prazo, não a hora desta consulta.
 */
export async function completeStaleProgress(env, now = Date.now(), unitId = '') {
  const unitFilter = unitId ? ' AND unit_id = ?' : '';
  const unitArgs = unitId ? [unitId] : [];
  await Promise.all([
    env.DB.prepare(
      `UPDATE orders SET progress = 'delivered', progress_auto = 1, progress_updated_at = auto_deliver_at
       WHERE status = 'approved' AND progress = 'out_for_delivery' AND auto_deliver_at IS NOT NULL AND auto_deliver_at <= ?${unitFilter}`,
    ).bind(now, ...unitArgs).run(),
    env.DB.prepare(
      `UPDATE orders SET progress = 'delivered', progress_auto = 1, progress_updated_at = progress_updated_at + ?
       WHERE status = 'approved' AND progress IN ('out_for_delivery', 'ready_for_pickup') AND progress_updated_at <= ?${unitFilter}`,
    ).bind(DELIVERY_AUTO_COMPLETE_MS, now - DELIVERY_AUTO_COMPLETE_MS, ...unitArgs).run(),
  ]);
}

/** Assinatura curta do PDF: HMAC-SHA256 do SESSION_SECRET sobre o id, 16 caracteres base64url. */
export async function receiptSignature(orderId, secret) {
  return base64UrlEncode(await signature(`order-receipt:${orderId}`, secret)).slice(0, RECEIPT_SIGNATURE_LENGTH);
}

/** Comparação em tempo constante para strings de mesmo alfabeto. */
function sameText(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export async function validReceiptSignature(orderId, secret, value) {
  if (!secret) return false;
  return sameText(await receiptSignature(orderId, secret), value);
}

/** Fim da validade do PDF curto (em ms). A data agendada conta até o fim do dia em Brasília (UTC−3). */
export function shortReceiptExpiresAt(order) {
  const approvedAt = Number(order.status_updated_at) || Number(order.created_at) || 0;
  const scheduledEnd = order.scheduled_date ? Date.parse(`${order.scheduled_date}T23:59:59.999-03:00`) : 0;
  return Math.max(approvedAt, Number.isFinite(scheduledEnd) ? scheduledEnd : 0) + SHORT_RECEIPT_TTL_MS;
}

export function shortReceiptPath(publicCode, signatureText) {
  return `/r/${publicCode}.${signatureText}`;
}

/** Só o primeiro nome: a página pública nunca mostra o nome completo. */
function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0].slice(0, 40);
}

/** Cliente pode confirmar recebimento (I45): pedido aprovado e ainda não entregue. */
export function canCustomerConfirmReceived(order) {
  return order?.status === 'approved' && order.progress !== 'delivered';
}

/** Cliente pode pedir para acelerar (I45): pendente ou aprovado ainda em preparo, respeitando cooldown de 15 min. */
export function customerHurryState(order, now = Date.now()) {
  const eligible = order?.status === 'pending'
    || (order?.status === 'approved' && (!order.progress || order.progress === 'preparing'));
  if (!eligible) return { eligible: false, allowed: false, cooldownMs: 0 };
  const last = Number(order.hurry_requested_at) || 0;
  const elapsed = last ? now - last : HURRY_COOLDOWN_MS;
  if (last && elapsed >= 0 && elapsed < HURRY_COOLDOWN_MS) {
    return { eligible: true, allowed: false, cooldownMs: HURRY_COOLDOWN_MS - elapsed };
  }
  return { eligible: true, allowed: true, cooldownMs: 0 };
}

/**
 * Cliente pode cancelar na página /p/ (I46):
 * somente pedidos agendados, com pelo menos 24h de antecedência antes do início da faixa,
 * e enquanto não tiver saído para entrega / pronto para retirada / entregue.
 */
export function canCustomerCancel(order, now = Date.now()) {
  if (!order || !order.scheduled_date || !order.scheduled_slot) return false;
  if (!['pending', 'approved'].includes(order.status)) return false;
  if (order.status === 'approved' && ['out_for_delivery', 'ready_for_pickup', 'delivered'].includes(order.progress)) {
    return false;
  }
  const start = slotStartEpoch(order.scheduled_date, order.scheduled_slot);
  return Number.isFinite(start) && (start - now) >= CUSTOMER_CANCEL_MIN_LEAD_MS;
}

/**
 * O que a página /p/<código> recebe. Nunca endereço, telefone, observações nem nome completo:
 * quem tem o link é o cliente, mas o link pode ser repassado.
 */
export function publicOrderView(order, { scheduledLabel = '', now = Date.now() } = {}) {
  let items = [];
  try {
    items = JSON.parse(order.items);
  } catch {
    items = [];
  }
  const hurry = customerHurryState(order, now);
  return {
    code: order.public_code,
    number: formatOrderNumber(order.created_at),
    status: order.status,
    progress: order.status === 'approved' ? order.progress ?? null : null,
    progressAuto: order.status === 'approved' && Boolean(order.progress_auto),
    progressUpdatedAt: order.status === 'approved' ? order.progress_updated_at ?? null : null,
    statusUpdatedAt: order.status_updated_at,
    rejectionReason: order.status === 'rejected' ? order.rejection_reason ?? null : null,
    cancelledBy: order.status === 'cancelled' ? order.cancelled_by ?? null : null,
    hurryRequestedAt: order.hurry_requested_at ?? null,
    hurryCount: order.hurry_count || 0,
    customerConfirmedAt: order.customer_confirmed_at ?? null,
    canConfirmReceived: canCustomerConfirmReceived(order),
    canHurryEligible: hurry.eligible,
    canHurry: hurry.allowed,
    hurryCooldownMs: hurry.cooldownMs,
    canCancel: canCustomerCancel(order, now),
    createdAt: order.created_at,
    fulfillment: order.fulfillment,
    scheduledLabel,
    customerFirstName: firstName(order.customer_name),
    items: Array.isArray(items)
      ? items.map((item) => ({ quantity: item.quantity, name: item.name, lineTotalCents: item.lineTotalCents }))
      : [],
    subtotalCents: order.subtotal_cents,
    discountCents: order.discount_cents || 0,
    couponCode: order.coupon_code ?? null,
    deliveryFeeCents: order.fulfillment === 'delivery' ? order.delivery_fee_cents ?? null : null,
    autoCompleteMs: DELIVERY_AUTO_COMPLETE_MS,
    unit: {
      name: order.unit_name, whatsapp: order.unit_whatsapp || '', slug: order.unit_slug || '', reviewUrl: order.unit_review_url || '',
    },
  };
}
