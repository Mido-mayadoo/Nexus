import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, diffDays, fmtTime, relDay, startOfWeek, toDateStr } from '../src/shared/dates';
import { describeRecurrence, nextOccurrence } from '../src/shared/recurrence';
import { parseQuickAdd } from '../src/shared/parser';
import { parseCsv, toCsv } from '../src/main/modules/data';
import { T0 } from './helpers';

const cats = [{ id: 'c-work', name: 'Work' }, { id: 'c-home', name: 'Home Office' }];
const parse = (s: string, extra: Record<string, unknown> = {}) => parseQuickAdd(s, { now: T0, categories: cats, ...extra });

test('date helpers are calendar-safe', () => {
  assert.equal(toDateStr(new Date(T0)), '2026-12-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-02-28', 1, 31), '2026-03-31');
  assert.equal(diffDays('2027-01-01', '2026-12-21'), 11);
  assert.equal(startOfWeek('2026-12-23', 1), '2026-12-21');
  assert.equal(fmtTime('17:05', '12h'), '5:05 PM');
  assert.equal(fmtTime('00:30', '12h'), '12:30 AM');
  assert.equal(relDay('2026-12-22', '2026-12-21'), 'Tomorrow');
  assert.equal(relDay('2026-12-25', '2026-12-21'), 'Fri');
});

test('recurrence: daily, weekly, monthly, yearly, until, after-completion', () => {
  assert.equal(nextOccurrence({ freq: 'daily', interval: 2 }, '2026-12-21'), '2026-12-23');
  assert.equal(nextOccurrence({ freq: 'weekly', interval: 1 }, '2026-12-21'), '2026-12-28');
  assert.equal(nextOccurrence({ freq: 'weekly', interval: 1, byWeekday: [1, 3] }, '2026-12-21'), '2026-12-23');
  assert.equal(nextOccurrence({ freq: 'weekly', interval: 1, byWeekday: [1, 3] }, '2026-12-23'), '2026-12-28');
  assert.equal(nextOccurrence({ freq: 'weekly', interval: 2, byWeekday: [1, 3] }, '2026-12-23'), '2027-01-04');
  assert.equal(nextOccurrence({ freq: 'monthly', interval: 1, anchorDay: 31 }, '2026-01-31'), '2026-02-28');
  assert.equal(nextOccurrence({ freq: 'monthly', interval: 1, anchorDay: 31 }, '2026-02-28'), '2026-03-31');
  assert.equal(nextOccurrence({ freq: 'yearly', interval: 1, anchorDay: 29 }, '2028-02-29'), '2029-02-28');
  assert.equal(nextOccurrence({ freq: 'daily', interval: 1, until: '2026-12-22' }, '2026-12-21'), '2026-12-22');
  assert.equal(nextOccurrence({ freq: 'daily', interval: 1, until: '2026-12-22' }, '2026-12-22'), null);
  assert.equal(nextOccurrence({ freq: 'daily', interval: 3, fromCompletion: true }, '2026-12-01', '2026-12-21'), '2026-12-24');
});

test('recurrence descriptions read naturally', () => {
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, byWeekday: [3, 1] }), 'Every week on Mon, Wed');
  assert.equal(describeRecurrence({ freq: 'weekly', interval: 1, byWeekday: [1, 2, 3, 4, 5] }), 'Every weekday');
  assert.equal(describeRecurrence({ freq: 'monthly', interval: 2 }), 'Every 2 months');
  assert.equal(describeRecurrence({ freq: 'daily', interval: 1, fromCompletion: true }), 'Every day after completion');
});

test('quick add: priority, tags, estimate, time and relative date', () => {
  const r = parse('Call Anna tomorrow 5pm !high #family ~30m');
  assert.equal(r.title, 'Call Anna');
  assert.equal(r.dueDate, '2026-12-22');
  assert.equal(r.startTime, '17:00');
  assert.equal(r.priority, 3);
  assert.deepEqual(r.tags, ['family']);
  assert.equal(r.estimateMin, 30);
  assert.deepEqual(r.chips.map((c) => c.label), ['Tomorrow', '5:00 PM', 'High', '30 min', '#family']);
});

test('quick add: weekdays, "by", next, and prepositions are consumed', () => {
  assert.deepEqual([parse('Dentist on Friday at 3:30pm').title, parse('Dentist on Friday at 3:30pm').dueDate, parse('Dentist on Friday at 3:30pm').startTime], ['Dentist', '2026-12-25', '15:30']);
  assert.equal(parse('Submit report by friday').title, 'Submit report');
  assert.equal(parse('Review tuesday').dueDate, '2026-12-22'); // strictly after today
  assert.equal(parse('Call mom next friday').dueDate, '2027-01-01');
  assert.equal(parse('Buy milk in 3 days').dueDate, '2026-12-24');
  assert.equal(parse('Plan trip dec 28').dueDate, '2026-12-28');
  assert.equal(parse('Birthday party jan 5').dueDate, '2027-01-05'); // already passed this year → next year
  assert.equal(parse('File taxes 2027-04-15').dueDate, '2027-04-15');
  assert.equal(parse('Send forms by 12/31').dueDate, '2026-12-31');
  assert.equal(parse('Send forms by 31/12', { dateOrder: 'DMY' }).dueDate, '2026-12-31');
});

test('quick add: time ranges and sensible am/pm inference', () => {
  const a = parse('Lunch with Sam 12-1pm tomorrow');
  assert.deepEqual([a.startTime, a.endTime, a.title], ['12:00', '13:00', 'Lunch with Sam']);
  assert.deepEqual([parse('Read 2-3pm').startTime, parse('Read 2-3pm').endTime], ['14:00', '15:00']);
  assert.deepEqual([parse('Standup 9-9:30am').startTime, parse('Standup 9-9:30am').endTime], ['09:00', '09:30']);
  assert.deepEqual([parse('Workshop 11-1pm').startTime, parse('Workshop 11-1pm').endTime], ['11:00', '13:00']);
  assert.deepEqual([parse('Block 13:00-14:30').startTime, parse('Block 13:00-14:30').endTime], ['13:00', '14:30']);
});

test('quick add: a time that already passed today rolls to tomorrow', () => {
  assert.equal(parse('Dinner at 7:30pm').dueDate, '2026-12-21');
  assert.equal(parse('Call dad 8am').dueDate, '2026-12-22');
});

test('quick add: repeats', () => {
  const m = parse('Pay rent every month');
  assert.deepEqual([m.title, m.recurrence?.freq, m.recurrence?.interval, m.recurrence?.anchorDay, m.dueDate], ['Pay rent', 'monthly', 1, 21, '2026-12-21']);
  const g = parse('Gym every mon, wed 7am');
  assert.deepEqual(g.recurrence?.byWeekday?.sort(), [1, 3]);
  assert.equal(g.dueDate, '2026-12-23'); // today's 7am has passed
  assert.deepEqual(parse('Weekly report every weekday 9am').recurrence?.byWeekday, [1, 2, 3, 4, 5]);
  assert.equal(parse('Team sync every other week').recurrence?.interval, 2);
  assert.equal(parse('Water plants daily').recurrence?.freq, 'daily');
});

test('quick add: categories only match existing ones; stray text is left alone', () => {
  assert.equal(parse('Email boss @Work').categoryId, 'c-work');
  assert.equal(parse('Set up desk @home-office').categoryId, 'c-home');
  const unknown = parse('Ping @nobody');
  assert.equal(unknown.categoryId, null);
  assert.equal(unknown.title, 'Ping @nobody');
  assert.equal(parse('Buy 1/2 lb flour').title, 'Buy 1/2 lb flour');
  assert.equal(parse('Buy 1/2 lb flour').dueDate, null);
  assert.equal(parse('tomorrow').title, 'tomorrow'); // never an empty title
  assert.equal(parse('Fix bug !1').priority, 4);
});

test('quick add: +project matches existing projects only', () => {
  const ctx = { now: T0, categories: [], projects: [{ id: 'p1', name: 'Kitchen Reno' }] };
  const r = parseQuickAdd('Order tiles +kitchen-reno tomorrow', ctx);
  assert.deepEqual([r.projectId, r.title, r.dueDate], ['p1', 'Order tiles', '2026-12-22']);
  assert.equal(parseQuickAdd('Learn C++ basics', ctx).title, 'Learn C++ basics');
  assert.equal(parseQuickAdd('Ping +nobody', ctx).projectId, null);
});

test('CSV round-trips awkward text', () => {
  const rows = [['title', 'notes'], ['He said "hi", then left', 'line one\nline two'], ['plain', '']];
  assert.deepEqual(parseCsv(toCsv(rows)), [['title', 'notes'], ['He said "hi", then left', 'line one\nline two'], ['plain', '']]);
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n\r\n'), [['a', 'b'], ['1', '2']]);
});
