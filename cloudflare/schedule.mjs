// Regras dos pedidos agendados (encomendas). Funções puras, sem D1: o Worker, o PDF e os
// testes importam daqui. Visão geral no AGENTS.md (Pedidos › Agendamento).
//
// Datas são strings 'AAAA-MM-DD' no horário de Brasília. Faixas têm id 'HH-HH' (ex.: '09-12').

const BRASILIA_TIME_ZONE = 'America/Sao_Paulo';
// O Brasil não tem horário de verão desde 2019. O offset fixo é usado só em slotStartEpoch.
const BRASILIA_OFFSET = '-03:00';
const WEEKDAY_LABELS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SLOT_ID_PATTERN = /^(\d{2})-(\d{2})$/;
const HOUR_MS = 60 * 60 * 1000;

export const MAX_LEAD_TIME_HOURS = 720;
export const MAX_DAYS_AHEAD = 90;
export const MAX_SLOTS = 8;
export const MAX_SLOT_CAPACITY = 100;
export const MAX_BLOCKED_DATES = 100;

export const DEFAULT_SCHEDULE = Object.freeze({
  enabled: false,
  manualClosed: false,
  openTime: '',
  closeTime: '',
  leadTimeHours: 24,
  maxDaysAhead: 30,
  // Dias da semana em que a loja não funciona (0 = domingo). Valem para pedidos imediatos e
  // agendados, mesmo com a agenda desligada. Loja sem configuração funciona todos os dias.
  closedWeekdays: [],
  blockedDates: [],
  slots: [
    { id: '09-12', label: '9h–12h', capacity: 5 },
    { id: '12-15', label: '12h–15h', capacity: 5 },
    { id: '15-18', label: '15h–18h', capacity: 5 },
  ],
});

function cloneDefault() {
  return structuredClone({ ...DEFAULT_SCHEDULE });
}

export function isValidDate(value) {
  const match = typeof value === 'string' ? DATE_PATTERN.exec(value) : null;
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** Hora de início e de fim de um id de faixa ('09-12' → { start: 9, end: 12 }), ou null. */
export function parseSlotId(slotId) {
  const match = typeof slotId === 'string' ? SLOT_ID_PATTERN.exec(slotId) : null;
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start < 0 || end > 23 || start >= end) return null;
  return { start, end };
}

/** Rótulo padrão de uma faixa a partir do id ('09-12' → '9h–12h'). */
export function slotLabelFromId(slotId) {
  const hours = parseSlotId(slotId);
  return hours ? `${hours.start}h–${hours.end}h` : String(slotId || '');
}

/** Soma dias a uma data 'AAAA-MM-DD'. */
export function addDays(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Dia da semana de uma data (0 = domingo). */
export function weekdayOf(date) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/** "sáb 19/12". */
export function dayLabel(date) {
  const [, month, day] = date.split('-');
  return `${WEEKDAY_LABELS[weekdayOf(date)]} ${day}/${month}`;
}

const BRASILIA_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: BRASILIA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Data de hoje e hora atual em Brasília: { date: 'AAAA-MM-DD', hour, minute }. */
export function brasiliaToday(now = Date.now()) {
  const parts = Object.fromEntries(BRASILIA_PARTS.formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

/** Início da faixa em epoch ms (horário de Brasília). */
export function slotStartEpoch(date, slotId) {
  const hours = parseSlotId(slotId);
  if (!hours || !isValidDate(date)) return NaN;
  return Date.parse(`${date}T${String(hours.start).padStart(2, '0')}:00:00${BRASILIA_OFFSET}`);
}

function isInteger(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

/**
 * Valida a agenda enviada pelo painel. Campos ausentes recebem o padrão.
 * Devolve { config } normalizada ou { error } com a mensagem para a loja.
 */
export function validateScheduleConfig(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Agenda inválida.' };
  const input = { ...cloneDefault(), ...body };

  if (typeof input.enabled !== 'boolean') return { error: 'Informe se o agendamento está ativo.' };
  if (typeof input.manualClosed !== 'boolean') return { error: 'Informe se a loja está fechada manualmente.' };
  const openTime = typeof input.openTime === 'string' ? input.openTime.trim() : '';
  const closeTime = typeof input.closeTime === 'string' ? input.closeTime.trim() : '';
  if ((openTime || closeTime) && (!TIME_PATTERN.test(openTime) || !TIME_PATTERN.test(closeTime) || openTime >= closeTime)) {
    return { error: 'Informe horário de abertura e fechamento válidos (ex.: 09:00 e 18:00), com abertura antes do fechamento.' };
  }
  if (!isInteger(input.leadTimeHours, 0, MAX_LEAD_TIME_HOURS)) {
    return { error: `A antecedência deve ser um número inteiro de 0 a ${MAX_LEAD_TIME_HOURS} horas.` };
  }
  if (!isInteger(input.maxDaysAhead, 1, MAX_DAYS_AHEAD)) {
    return { error: `O agendamento pode ir de 1 a ${MAX_DAYS_AHEAD} dias à frente.` };
  }

  if (!Array.isArray(input.closedWeekdays)
    || !input.closedWeekdays.every((day) => isInteger(day, 0, 6))
    || new Set(input.closedWeekdays).size !== input.closedWeekdays.length) {
    return { error: 'Dias fechados inválidos.' };
  }
  if (input.closedWeekdays.length === 7) return { error: 'Deixe pelo menos um dia da semana aberto.' };

  if (!Array.isArray(input.blockedDates) || input.blockedDates.length > MAX_BLOCKED_DATES
    || !input.blockedDates.every(isValidDate)
    || new Set(input.blockedDates).size !== input.blockedDates.length) {
    return { error: `Datas bloqueadas inválidas (até ${MAX_BLOCKED_DATES}, no formato AAAA-MM-DD, sem repetir).` };
  }

  if (!Array.isArray(input.slots) || !input.slots.length || input.slots.length > MAX_SLOTS) {
    return { error: `Cadastre de 1 a ${MAX_SLOTS} faixas de horário.` };
  }
  const slots = [];
  const slotIds = new Set();
  for (const slot of input.slots) {
    if (!slot || typeof slot !== 'object' || !parseSlotId(slot.id)) {
      return { error: 'Cada faixa precisa de início e fim (ex.: 09-12), com o início antes do fim.' };
    }
    if (slotIds.has(slot.id)) return { error: `A faixa ${slotLabelFromId(slot.id)} está repetida.` };
    const label = slot.label === undefined || slot.label === '' ? slotLabelFromId(slot.id) : slot.label;
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 20) {
      return { error: 'O nome da faixa deve ter até 20 caracteres.' };
    }
    if (!isInteger(slot.capacity, 1, MAX_SLOT_CAPACITY)) {
      return { error: `O limite de pedidos por faixa vai de 1 a ${MAX_SLOT_CAPACITY}.` };
    }
    slotIds.add(slot.id);
    slots.push({ id: slot.id, label: label.trim(), capacity: slot.capacity });
  }
  slots.sort((a, b) => a.id.localeCompare(b.id));

  return {
    config: {
      enabled: input.enabled,
      manualClosed: input.manualClosed,
      openTime,
      closeTime,
      leadTimeHours: input.leadTimeHours,
      maxDaysAhead: input.maxDaysAhead,
      closedWeekdays: [...input.closedWeekdays].sort((a, b) => a - b),
      blockedDates: [...input.blockedDates].sort(),
      slots,
    },
  };
}

/** Lê `units.schedule_config` (texto JSON). Vazio, quebrado ou inválido = padrão (desligado). */
export function normalizeScheduleConfig(text) {
  let parsed;
  try {
    parsed = JSON.parse(typeof text === 'string' && text.trim() ? text : '{}');
  } catch {
    return cloneDefault();
  }
  const { config } = validateScheduleConfig(parsed);
  return config || cloneDefault();
}

/** Config que o cardápio pode ver (sem os limites de cada faixa). */
export function publicScheduleConfig(config) {
  return {
    enabled: config.enabled,
    manualClosed: Boolean(config.manualClosed),
    openTime: config.openTime || '',
    closeTime: config.closeTime || '',
    leadTimeHours: config.leadTimeHours,
    maxDaysAhead: config.maxDaysAhead,
    closedWeekdays: [...config.closedWeekdays],
    blockedDates: [...config.blockedDates],
    slots: config.slots.map(({ id, label }) => ({ id, label })),
  };
}

/**
 * Antecedência do pedido: a maior entre a da loja e a de cada item.
 * `itemLeadTimes` são as antecedências dos produtos (null = usa a da loja).
 */
export function requiredLeadHours(config, itemLeadTimes = []) {
  return Math.max(config.leadTimeHours, ...itemLeadTimes.filter((hours) => Number.isSafeInteger(hours) && hours >= 0));
}

/**
 * "Fechar a loja hoje" (I15): hoje entra nas datas bloqueadas (closed = true) ou sai delas. As datas
 * que já passaram saem junto, para não gastar o limite de MAX_BLOCKED_DATES. O resto não muda.
 */
export function withClosedToday(config, today, closed) {
  const future = config.blockedDates.filter((date) => date > today);
  return { ...config, blockedDates: (closed ? [today, ...future] : future).sort() };
}

/** "Fechar loja" (fechamento manual permanente): só volta a abrir ao clicar em "Abrir loja". */
export function withManualClosed(config, closed) {
  return { ...config, manualClosed: Boolean(closed) };
}

/** Situação de hoje para o painel: 'manual-closed', 'day-off', 'closed' ou 'open'. */
export function todayStatus(config, today) {
  if (config.manualClosed) return 'manual-closed';
  if (config.closedWeekdays.includes(weekdayOf(today))) return 'day-off';
  return config.blockedDates.includes(today) ? 'closed' : 'open';
}

/** A loja funciona nessa data? Não fechada manualmente, dia da semana aberto e data não bloqueada. */
export function isOpenDay(config, date) {
  if (config.manualClosed) return false;
  return !config.closedWeekdays.includes(weekdayOf(date)) && !config.blockedDates.includes(date);
}

/** Dentro do horário de atendimento em Brasília? Sem openTime/closeTime = sem restrição de horário. */
export function isWithinBusinessHours(config, now = Date.now()) {
  if (!config?.openTime || !config?.closeTime) return true;
  const openMatch = TIME_PATTERN.exec(config.openTime);
  const closeMatch = TIME_PATTERN.exec(config.closeTime);
  if (!openMatch || !closeMatch) return true;
  const { hour, minute } = brasiliaToday(now);
  const current = hour * 60 + minute;
  const open = Number(openMatch[1]) * 60 + Number(openMatch[2]);
  const close = Number(closeMatch[1]) * 60 + Number(closeMatch[2]);
  return current >= open && current < close;
}

function countFor(counts, date, slotId) {
  const key = `${date}|${slotId}`;
  const value = counts instanceof Map ? counts.get(key) : counts?.[key];
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * Dias que o cliente pode escolher, de hoje até `maxDaysAhead`, sem dias fechados ou bloqueados.
 * Dias em que nenhuma faixa cumpre a antecedência ficam de fora; faixas cheias aparecem com
 * `vagas: 0` e `disponivel: false` (o cardápio mostra "esgotado").
 * `counts`: pedidos pendentes/aprovados por `${data}|${faixa}` (Map ou objeto).
 */
export function availableDays(config, { now = Date.now(), leadHours = config.leadTimeHours, counts = {} } = {}) {
  if (!config.enabled) return [];
  const today = brasiliaToday(now).date;
  const earliest = now + leadHours * HOUR_MS;
  const days = [];
  for (let offset = 0; offset <= config.maxDaysAhead; offset += 1) {
    const date = addDays(today, offset);
    if (!isOpenDay(config, date)) continue;
    const slots = config.slots
      .filter((slot) => slotStartEpoch(date, slot.id) >= earliest)
      .map((slot) => {
        const vagas = Math.max(0, slot.capacity - countFor(counts, date, slot.id));
        return { id: slot.id, label: slot.label, vagas, disponivel: vagas > 0 };
      });
    if (slots.length) days.push({ date, label: dayLabel(date), slots });
  }
  return days;
}

/**
 * Confere a data e a faixa escolhidas pelo cliente (sem as vagas: quem garante a vaga é o
 * INSERT condicional no D1). Devolve { ok: true, slot } ou { error, status: 400 }.
 */
export function validateScheduleChoice(config, { date, slotId, now = Date.now(), leadHours = config.leadTimeHours } = {}) {
  const invalid = (error) => ({ error, status: 400 });
  if (config.manualClosed) return invalid('Esta loja está fechada no momento.');
  if (!config.enabled) return invalid('Esta loja não está aceitando pedidos agendados.');
  if (!isValidDate(date)) return invalid('Escolha uma data válida para o agendamento.');
  const slot = config.slots.find((item) => item.id === slotId);
  if (!slot) return invalid('Escolha uma faixa de horário válida.');
  const today = brasiliaToday(now).date;
  if (date < today || date > addDays(today, config.maxDaysAhead)) {
    return invalid(`Escolha uma data entre hoje e os próximos ${config.maxDaysAhead} dias.`);
  }
  if (!isOpenDay(config, date)) return invalid('A loja não atende nessa data. Escolha outro dia.');
  if (slotStartEpoch(date, slotId) < now + leadHours * HOUR_MS) {
    return invalid(`Esse horário precisa de pelo menos ${leadHours} h de antecedência. Escolha outro horário.`);
  }
  return { ok: true, slot };
}

/** "sáb 19/12 · 9h–12h". Faixa que não existe mais na config usa o próprio id. */
export function scheduledLabel(config, date, slotId) {
  if (!isValidDate(date)) return '';
  const slot = config?.slots?.find((item) => item.id === slotId);
  const label = slot?.label || slotLabelFromId(slotId);
  return label ? `${dayLabel(date)} · ${label}` : dayLabel(date);
}
