import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCHEDULE,
  addDays,
  availableDays,
  brasiliaToday,
  dayLabel,
  isValidDate,
  isOpenDay,
  isWithinBusinessHours,
  normalizeScheduleConfig,
  publicScheduleConfig,
  todayStatus,
  withClosedToday,
  withManualClosed,
  requiredLeadHours,
  scheduledLabel,
  slotLabelFromId,
  slotStartEpoch,
  validateScheduleChoice,
  validateScheduleConfig,
} from '../cloudflare/schedule.mjs';

// 12/12/2026 é sábado; 13/12 é domingo (fechado nestes testes); 25/12 é sexta.
const enabled = (overrides = {}) => validateScheduleConfig({ ...DEFAULT_SCHEDULE, enabled: true, closedWeekdays: [0], ...overrides }).config;
const at = (iso) => Date.parse(iso); // sempre com offset explícito

test('dates and labels are computed in Brasília time, not in the server time zone', () => {
  // 02:59 UTC de 12/12 = 23:59 de 11/12 em Brasília; 03:01 UTC = 00:01 de 12/12.
  assert.deepEqual(brasiliaToday(Date.UTC(2026, 11, 12, 2, 59)), { date: '2026-12-11', hour: 23, minute: 59 });
  assert.deepEqual(brasiliaToday(Date.UTC(2026, 11, 12, 3, 1)), { date: '2026-12-12', hour: 0, minute: 1 });
  assert.equal(slotStartEpoch('2026-12-19', '09-12'), Date.UTC(2026, 11, 19, 12));
  assert.ok(Number.isNaN(slotStartEpoch('2026-02-30', '09-12')));
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dayLabel('2026-12-19'), 'sáb 19/12');
  assert.equal(slotLabelFromId('09-12'), '9h–12h');
  assert.equal(isValidDate('2026-02-29'), false);
  assert.equal(isValidDate('2028-02-29'), true);
});

test('schedule config is validated and normalized, with safe defaults', () => {
  const { config } = validateScheduleConfig({
    enabled: true,
    closedWeekdays: [1, 0],
    blockedDates: ['2026-12-25', '2026-12-24'],
    slots: [{ id: '14-17', capacity: 3 }, { id: '08-11', label: ' Manhã ', capacity: 2 }],
  });
  assert.deepEqual(config, {
    enabled: true,
    manualClosed: false,
    openTime: '',
    closeTime: '',
    leadTimeHours: 24,
    maxDaysAhead: 30,
    closedWeekdays: [0, 1],
    blockedDates: ['2026-12-24', '2026-12-25'],
    slots: [{ id: '08-11', label: 'Manhã', capacity: 2 }, { id: '14-17', label: '14h–17h', capacity: 3 }],
  });

  const errors = [
    [null, /Agenda inválida/],
    [{ enabled: 'sim' }, /ativo/],
    [{ leadTimeHours: -1 }, /antecedência/],
    [{ leadTimeHours: 1.5 }, /antecedência/],
    [{ maxDaysAhead: 0 }, /dias à frente/],
    [{ closedWeekdays: [7] }, /Dias fechados/],
    [{ closedWeekdays: [0, 0] }, /Dias fechados/],
    [{ closedWeekdays: [0, 1, 2, 3, 4, 5, 6] }, /pelo menos um dia/],
    [{ blockedDates: ['2026-13-01'] }, /Datas bloqueadas/],
    [{ blockedDates: ['2026-12-25', '2026-12-25'] }, /Datas bloqueadas/],
    [{ slots: [] }, /de 1 a 8 faixas/],
    [{ slots: [{ id: '12-09', capacity: 1 }] }, /início antes do fim/],
    [{ slots: [{ id: '9-12', capacity: 1 }] }, /início antes do fim/],
    [{ slots: [{ id: '09-12', capacity: 1 }, { id: '09-12', capacity: 2 }] }, /repetida/],
    [{ slots: [{ id: '09-12', capacity: 0 }] }, /limite/],
    [{ slots: [{ id: '09-12', label: 'x'.repeat(21), capacity: 1 }] }, /20 caracteres/],
  ];
  for (const [body, message] of errors) {
    assert.match(validateScheduleConfig(body).error, message, JSON.stringify(body));
  }

  // Banco: vazio, quebrado ou inválido vira o padrão, que começa desligado.
  assert.deepEqual(normalizeScheduleConfig(''), structuredClone(DEFAULT_SCHEDULE));
  assert.deepEqual(normalizeScheduleConfig('{quebrado'), structuredClone(DEFAULT_SCHEDULE));
  assert.deepEqual(normalizeScheduleConfig('{"enabled":true,"slots":[]}'), structuredClone(DEFAULT_SCHEDULE));
  assert.equal(normalizeScheduleConfig('{"enabled":true}').enabled, true);
  assert.equal(normalizeScheduleConfig('{}').enabled, false);
  // Loja que nunca salvou a agenda funciona todos os dias (pedidos imediatos não são bloqueados).
  assert.deepEqual(normalizeScheduleConfig('{}').closedWeekdays, []);

  // O cardápio não vê os limites de cada faixa.
  assert.deepEqual(publicScheduleConfig(enabled()).slots[0], { id: '09-12', label: '9h–12h' });
});

test('available days skip closed and blocked days, respect lead time and show full slots', () => {
  const config = enabled({ maxDaysAhead: 3, blockedDates: ['2026-12-14'] });
  // Sábado 12/12, 10:00 em Brasília, antecedência de 24 h: o resto do sábado não cumpre o prazo,
  // domingo 13 é fechado e segunda 14 está bloqueada; terça 15 tem todas as faixas.
  const now = at('2026-12-12T10:00:00-03:00');
  const days = availableDays(config, { now, counts: { '2026-12-15|09-12': 5, '2026-12-15|12-15': 4 } });
  assert.deepEqual(days.map((day) => day.date), ['2026-12-15']);
  assert.equal(days[0].label, 'ter 15/12');
  assert.deepEqual(days[0].slots, [
    { id: '09-12', label: '9h–12h', vagas: 0, disponivel: false },
    { id: '12-15', label: '12h–15h', vagas: 1, disponivel: true },
    { id: '15-18', label: '15h–18h', vagas: 5, disponivel: true },
  ]);

  // Antecedência que atravessa o dia: com 0 h, sábado às 10:00 ainda oferece 12h–15h e 15h–18h de hoje
  // (domingo, o único outro dia no alcance, é fechado).
  const sameDay = availableDays(enabled({ leadTimeHours: 0, maxDaysAhead: 1 }), { now });
  assert.deepEqual(sameDay.map((day) => [day.date, day.slots.map((slot) => slot.id)]), [['2026-12-12', ['12-15', '15-18']]]);

  // Item com antecedência maior que a da loja (48 h) empurra a primeira data.
  const lead = requiredLeadHours(config, [null, 48, 12]);
  assert.equal(lead, 48);
  const withItem = availableDays(enabled({ maxDaysAhead: 5 }), { now, leadHours: lead });
  assert.equal(withItem[0].date, '2026-12-14');
  assert.deepEqual(withItem[0].slots.map((slot) => slot.id), ['12-15', '15-18']);

  // Contagens também podem vir num Map; agenda desligada não oferece nada.
  const fromMap = availableDays(config, { now, counts: new Map([['2026-12-15|15-18', 2]]) });
  assert.equal(fromMap[0].slots[2].vagas, 3);
  assert.deepEqual(availableDays(DEFAULT_SCHEDULE, { now }), []);
});

test('open-day rules are shared by immediate orders and scheduled dates', () => {
  const config = enabled({ closedWeekdays: [0], blockedDates: ['2026-12-25'] });
  assert.equal(isOpenDay(config, '2026-12-12'), true);
  assert.equal(isOpenDay(config, '2026-12-13'), false);
  assert.equal(isOpenDay(config, '2026-12-25'), false);
});

test('the customer choice is checked again in the Worker', () => {
  const config = enabled({ blockedDates: ['2026-12-25'] });
  const now = at('2026-12-12T10:00:00-03:00');
  const choose = (date, slotId, leadHours) => validateScheduleChoice(config, { date, slotId, now, leadHours });

  assert.deepEqual(choose('2026-12-15', '09-12'), { ok: true, slot: { id: '09-12', label: '9h–12h', capacity: 5 } });
  assert.match(validateScheduleChoice(DEFAULT_SCHEDULE, { date: '2026-12-15', slotId: '09-12', now }).error, /não está aceitando/);
  assert.match(choose('15/12/2026', '09-12').error, /data válida/);
  assert.match(choose('2026-12-15', '08-09').error, /faixa de horário válida/);
  assert.match(choose('2026-12-11', '09-12').error, /entre hoje e os próximos 30 dias/);
  assert.match(choose('2027-01-12', '09-12').error, /entre hoje e os próximos 30 dias/);
  assert.match(choose('2026-12-13', '09-12').error, /não atende nessa data/); // domingo
  assert.match(choose('2026-12-25', '09-12').error, /não atende nessa data/); // bloqueada
  assert.match(choose('2026-12-12', '15-18').error, /24 h de antecedência/);
  assert.match(choose('2026-12-14', '09-12', 48).error, /48 h de antecedência/);
  assert.equal(choose('2026-12-14', '12-15', 48).ok, true);
  assert.equal(choose('2026-12-15', '09-12').status, undefined);
  assert.equal(choose('2026-12-13', '09-12').status, 400);
});

test('scheduled label keeps working when the slot is removed from the config', () => {
  const config = enabled({ slots: [{ id: '09-12', label: 'Manhã', capacity: 5 }] });
  assert.equal(scheduledLabel(config, '2026-12-19', '09-12'), 'sáb 19/12 · Manhã');
  assert.equal(scheduledLabel(config, '2026-12-19', '15-18'), 'sáb 19/12 · 15h–18h');
  assert.equal(scheduledLabel(null, '2026-12-19', '15-18'), 'sáb 19/12 · 15h–18h');
  assert.equal(scheduledLabel(config, '', '09-12'), '');
});

test('I15: closing today blocks only today, drops past dates and keeps the future ones', () => {
  const config = { ...DEFAULT_SCHEDULE, closedWeekdays: [0], blockedDates: ['2026-12-10', '2026-12-25'] };
  const closed = withClosedToday(config, '2026-12-17', true);
  assert.deepEqual(closed.blockedDates, ['2026-12-17', '2026-12-25']);
  assert.equal(isOpenDay(closed, '2026-12-17'), false);
  assert.equal(isOpenDay(closed, '2026-12-18'), true, 'amanhã abre sozinha');
  assert.equal(todayStatus(closed, '2026-12-17'), 'closed');
  assert.deepEqual(withClosedToday(closed, '2026-12-17', false).blockedDates, ['2026-12-25']);
  assert.equal(todayStatus(withClosedToday(closed, '2026-12-17', false), '2026-12-17'), 'open');
  assert.equal(todayStatus(config, '2026-12-20'), 'day-off', 'domingo fechado');
  assert.deepEqual(config.blockedDates, ['2026-12-10', '2026-12-25'], 'não muda a config recebida');
});

test('manualClosed blocks today and future days indefinitely until reopened manually', () => {
  const config = enabled({ closedWeekdays: [0], blockedDates: ['2026-12-25'] });
  const now = at('2026-12-12T10:00:00-03:00');
  const closed = withManualClosed(config, true);

  assert.equal(closed.manualClosed, true);
  assert.equal(config.manualClosed, false, 'não muda a config recebida');
  assert.equal(todayStatus(closed, '2026-12-12'), 'manual-closed');
  assert.equal(todayStatus(closed, '2026-12-13'), 'manual-closed', 'prevalece sobre dia de folga');
  assert.equal(isOpenDay(closed, '2026-12-12'), false);
  assert.equal(isOpenDay(closed, '2026-12-15'), false, 'não reabre sozinha nos dias seguintes');
  assert.deepEqual(availableDays(closed, { now }), []);
  assert.match(validateScheduleChoice(closed, { date: '2026-12-15', slotId: '09-12', now }).error, /fechada no momento/);
  assert.equal(publicScheduleConfig(closed).manualClosed, true);

  const reopened = withManualClosed(closed, false);
  assert.equal(reopened.manualClosed, false);
  assert.equal(todayStatus(reopened, '2026-12-12'), 'open');
  assert.equal(isOpenDay(reopened, '2026-12-15'), true);
  assert.equal(availableDays(reopened, { now }).length > 0, true);
});

test('I43: business hours validate openTime/closeTime and check Brasília time', () => {
  assert.match(validateScheduleConfig({ openTime: '18:00', closeTime: '09:00' }).error, /abertura antes do fechamento/);
  assert.match(validateScheduleConfig({ openTime: '09:00', closeTime: '' }).error, /horário de abertura e fechamento/);
  const { config } = validateScheduleConfig({ openTime: '09:00', closeTime: '18:00' });
  assert.equal(config.openTime, '09:00');
  assert.equal(config.closeTime, '18:00');
  assert.equal(isWithinBusinessHours(config, at('2026-12-12T08:59:00-03:00')), false);
  assert.equal(isWithinBusinessHours(config, at('2026-12-12T09:00:00-03:00')), true);
  assert.equal(isWithinBusinessHours(config, at('2026-12-12T17:59:00-03:00')), true);
  assert.equal(isWithinBusinessHours(config, at('2026-12-12T18:00:00-03:00')), false);
  assert.equal(isWithinBusinessHours(DEFAULT_SCHEDULE, at('2026-12-12T03:00:00-03:00')), true);
});
