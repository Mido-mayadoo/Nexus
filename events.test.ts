import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrations as allMigrations } from '../src/main/database/migrations';
import { DAY, HOUR, MIN, T0, makeApp } from './helpers';

test('events are validated and given sensible defaults', () => {
  const a = makeApp();
  const e = a.events.create({ title: '  Team   lunch ', startDate: '2026-12-22', startTime: '12:00' });
  assert.deepEqual([e.title, e.endDate, e.endTime, e.allDay], ['Team lunch', '2026-12-22', '13:00', false], 'one hour by default');
  const d = a.events.create({ title: 'Holiday', allDay: true, startDate: '2026-12-24', endDate: '2026-12-26', startTime: '10:00' });
  assert.deepEqual([d.startTime, d.endTime, d.endDate], [null, null, '2026-12-26'], 'all-day events carry no times');
  assert.throws(() => a.events.create({ title: 'x', startDate: '2026-12-22', endDate: '2026-12-21' }), /can’t end before/);
  assert.throws(() => a.events.create({ title: 'x', startDate: '2026-12-22', startTime: '15:00', endTime: '14:00' }), /must end after/);
  assert.throws(() => a.events.create({ title: ' ', startDate: '2026-12-22' }), /needs a title/);
  const moved = a.events.update(e.id, { startDate: '2026-12-23' });
  assert.deepEqual([moved.startDate, moved.endDate, moved.startTime, moved.endTime], ['2026-12-23', '2026-12-23', '12:00', '13:00'], 'moving keeps the length');
});

test('repeating and multi-day events expand across a date range', () => {
  const a = makeApp();
  a.events.create({ title: 'Gym', startDate: '2026-12-21', startTime: '07:00', recurrence: { freq: 'weekly', interval: 1, byWeekday: [1, 3] } });
  a.events.create({ title: 'Conference', allDay: true, startDate: '2026-12-29', endDate: '2027-01-01' });
  a.events.create({ title: 'Standup', startDate: '2026-12-21', startTime: '09:00', recurrence: { freq: 'daily', interval: 1, until: '2026-12-23' } });
  const occ = a.events.occurrences('2026-12-21', '2027-01-03');
  assert.deepEqual(occ.filter((o) => o.title === 'Gym').map((o) => o.startDate), ['2026-12-21', '2026-12-23', '2026-12-28', '2026-12-30', '2027-01-04'.replace('04', '04')].slice(0, 4));
  assert.equal(occ.filter((o) => o.title === 'Standup').length, 3, 'until is honoured');
  const conf = a.events.occurrences('2027-01-01', '2027-01-01');
  assert.equal(conf.length, 1, 'a multi-day event shows on its last day');
  assert.equal(a.events.occurrences('2026-12-28', '2026-12-28').filter((o) => o.title === 'Conference').length, 0);
});

test('conflict detection flags overlaps with events and timed tasks, and nothing else', () => {
  const a = makeApp();
  const e = a.events.create({ title: 'Design review', startDate: '2026-12-22', startTime: '10:00', endTime: '11:00' });
  a.tasks.create({ title: 'Write spec', dueDate: '2026-12-22', startTime: '10:30', endTime: '11:30' });
  a.events.create({ title: 'Birthday', allDay: true, startDate: '2026-12-22' });
  const c = a.events.conflicts({ startDate: '2026-12-22', startTime: '10:45', endTime: '11:15' });
  assert.deepEqual(c.map((x) => `${x.kind}:${x.title}`).sort(), ['event:Design review', 'task:Write spec']);
  assert.equal(a.events.conflicts({ startDate: '2026-12-22', startTime: '11:00', endTime: '11:30' }).filter((x) => x.kind === 'event').length, 0, 'back-to-back is not a clash');
  assert.equal(a.events.conflicts({ startDate: '2026-12-22', startTime: '10:00', endTime: '10:30', excludeEventId: e.id }).filter((x) => x.kind === 'event').length, 0, 'an event never clashes with itself');
  assert.equal(a.events.conflicts({ startDate: '2026-12-22', startTime: null, allDay: true }).length, 0);
});

test('event reminders: scheduled for the next occurrence, re-armed after each one fires', () => {
  const a = makeApp();
  const e = a.events.create({ title: 'Daily sync', startDate: '2026-12-21', startTime: '11:00', recurrence: { freq: 'daily', interval: 1 }, reminderOffsets: [15] });
  let up = a.reminders.list('upcoming');
  assert.deepEqual([up.length, up[0].taskTitle, up[0].eventId, up[0].taskId], [1, 'Daily sync', e.id, null]);
  assert.equal(new Date(up[0].fireAt).toTimeString().slice(0, 5), '10:45');
  a.clock.t = T0 + 50 * MIN;
  const fired = a.reminders.tick();
  assert.equal(fired.length, 1);
  up = a.reminders.list('upcoming');
  assert.equal(up.length, 1, 'tomorrow’s reminder is already lined up');
  assert.equal(new Date(up[0].fireAt).getDate(), 22);
  a.events.delete(e.id);
  assert.equal(a.reminders.list('upcoming').length, 0);
  assert.equal(a.reminders.list('attention').length, 0, 'a deleted event stops nagging');
  a.events.restore(e.id);
  assert.equal(a.reminders.list('upcoming').length, 1);
});

test('events are searchable, deletable with undo, and old deletions expire', () => {
  const a = makeApp();
  a.events.create({ title: 'Dentist 100% sure', startDate: '2026-12-22', location: 'Main St' });
  assert.equal(a.events.search('dentist').length, 1);
  assert.equal(a.events.search('main st').length, 1);
  assert.equal(a.events.search('100%').length, 1);
  assert.equal(a.events.search('50%').length, 0, 'wildcards are escaped');
  assert.equal(a.search.query('dentist').events.length, 1);
  const e = a.events.search('dentist')[0];
  a.events.delete(e.id);
  assert.equal(a.events.search('dentist').length, 0);
  a.events.restore(e.id);
  assert.equal(a.events.get(e.id)?.title, 'Dentist 100% sure');
  a.events.delete(e.id);
  a.clock.t += 31 * DAY;
  assert.equal(a.events.purgeOld(30), 1);
});

test('upgrading from before events keeps existing task reminders working', () => {
  const old = makeApp({ migrations: allMigrations.slice(0, 2) });
  old.m.db.prepare("INSERT INTO tasks (id,title,status,priority,sort_order,created_at,updated_at,due_date,start_time) VALUES ('t1','Pay bill','todo',0,1,1,1,'2026-12-22','10:00')").run();
  old.m.db.prepare("INSERT INTO reminders (id,task_id,offset_min,fire_at,status,created_at) VALUES ('r1','t1',0,?, 'pending',1)").run(T0 + DAY);
  old.m.checkpointAndClose();
  const up = makeApp({ dir: old.dir });
  const r = up.reminders.list('upcoming');
  assert.deepEqual([r.length, r[0].taskTitle, r[0].taskId, r[0].eventId], [1, 'Pay bill', 't1', null]);
  void HOUR;
});

test('projects group tasks, report progress from the tasks, and never delete them', () => {
  const a = makeApp();
  const p = a.projects.create({ name: 'Kitchen renovation', color: '#4f7cff', deadline: '2027-03-01' });
  assert.throws(() => a.projects.create({ name: 'kitchen RENOVATION', color: '#4f7cff' }), /already exists/);
  const t1 = a.tasks.create({ title: 'Choose tiles', projectId: p.id });
  a.tasks.create({ title: 'Order cabinets', projectId: p.id, progress: 50 });
  a.tasks.create({ title: 'Unrelated' });
  a.tasks.toggle(t1.id);
  const s = a.projects.list()[0];
  assert.deepEqual([s.taskTotal, s.taskDone, s.progress], [2, 1, 75], 'progress averages the tasks: (100 + 50) / 2');
  assert.deepEqual(a.tasks.list({ projectId: p.id, scope: 'all' }).map((t) => t.title).sort(), ['Choose tiles', 'Order cabinets']);
  assert.throws(() => a.tasks.create({ title: 'x', projectId: 'nope' }), /no longer exists/);
  assert.equal(a.projects.update(p.id, { status: 'archived' }).status, 'archived');
  assert.equal(a.projects.delete(p.id), 2);
  assert.equal(a.tasks.list({ scope: 'all' }).length, 3, 'tasks survive their project');
});

test('JSON export keeps events and projects', () => {
  const a = makeApp();
  const p = a.projects.create({ name: 'Trip', color: '#14b8a6' });
  a.tasks.create({ title: 'Book flights', projectId: p.id });
  a.events.create({ title: 'Flight', startDate: '2026-12-30', startTime: '08:00', reminderOffsets: [60] });
  const file = `${a.dir}/x.json`;
  a.data.exportJson(file);
  const b = makeApp();
  const r = b.data.importJson(file);
  assert.deepEqual([r.inserted.projects, r.inserted.events, r.inserted.tasks], [1, 1, 1]);
  assert.equal(b.tasks.list()[0].projectId, p.id);
  assert.equal(b.reminders.list('upcoming').length, 1, 'event reminders are rebuilt after import');
});
