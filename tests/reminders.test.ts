import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseManager } from '../src/main/database/connection';
import { ReminderService } from '../src/main/modules/reminders';
import { TaskService } from '../src/main/modules/tasks';
import { HOUR, MIN, makeApp, T0 } from './helpers';
import path from 'node:path';

test('reminders are scheduled only for the future and fire when due', () => {
  const a = makeApp();
  const fired: string[][] = [];
  a.reminders.onFire = (rs) => fired.push(rs.map((r) => r.taskTitle));
  a.tasks.create({ title: 'Standup', dueDate: '2026-12-21', startTime: '11:00', reminderOffsets: [0, 15, 60, 120] }); // 120 min before is already past
  assert.deepEqual(a.reminders.list('upcoming').map((r) => r.offsetMin), [15, 0], 'a reminder due exactly now, or already past, is not scheduled');
  a.clock.t = T0 + 46 * MIN; // 10:46
  assert.equal(a.reminders.tick().length, 1);
  a.clock.t = T0 + 61 * MIN; // 11:01
  assert.equal(a.reminders.tick().length, 1);
  assert.deepEqual(fired, [['Standup'], ['Standup']]);
  assert.equal(a.reminders.list('attention').length, 2);
  assert.equal(a.reminders.list('upcoming').length, 0);
});

test('all-day tasks remind at the configured time of day', () => {
  const a = makeApp();
  a.tasks.create({ title: 'Birthday card', dueDate: '2026-12-23', reminderOffsets: [0, 1440] });
  const ups = a.reminders.list('upcoming');
  assert.deepEqual(ups.map((r) => new Date(r.fireAt).toTimeString().slice(0, 5)), ['09:00', '09:00']);
  assert.deepEqual(ups.map((r) => new Date(r.fireAt).getDate()), [22, 23]);
  a.tasks.create({ title: 'Too late for a day-before reminder', dueDate: '2026-12-22', reminderOffsets: [1440] });
  assert.equal(a.reminders.list('upcoming').length, 2, 'a reminder time that has already passed is not scheduled');
});

test('snooze, acknowledge, and completing the task clears reminders', () => {
  const a = makeApp();
  const t = a.tasks.create({ title: 'Call bank', dueDate: '2026-12-21', startTime: '10:30', reminderOffsets: [0] });
  a.clock.t = T0 + 31 * MIN;
  const [r] = a.reminders.tick();
  a.reminders.snooze(r.id, 10);
  assert.equal(a.reminders.list('attention').length, 0);
  assert.equal(a.reminders.list('upcoming')[0].snoozeCount, 1);
  a.clock.t += 11 * MIN;
  assert.equal(a.reminders.tick().length, 1);
  a.reminders.ack(r.id);
  assert.equal(a.reminders.list('attention').length, 0);
  assert.equal(a.reminders.list('history').length, 1);
  // completing resolves anything still pending or unacknowledged
  const t2 = a.tasks.create({ title: 'Pay invoice', dueDate: '2026-12-21', startTime: '15:00', reminderOffsets: [0, 30] });
  a.tasks.toggle(t2.id);
  assert.equal(a.reminders.list('upcoming').length, 0);
  void t;
});

test('editing a task reschedules its reminders; trashing removes them', () => {
  const a = makeApp();
  const t = a.tasks.create({ title: 'Report', dueDate: '2026-12-22', startTime: '14:00', reminderOffsets: [30] });
  a.tasks.update(t.id, { startTime: '16:00' });
  const [r] = a.reminders.list('upcoming');
  assert.equal(new Date(r.fireAt).toTimeString().slice(0, 5), '15:30');
  a.tasks.update(t.id, { dueDate: null });
  assert.equal(a.reminders.list('upcoming').length, 0);
  a.tasks.update(t.id, { dueDate: '2026-12-22' });
  assert.equal(a.reminders.list('upcoming').length, 1);
  a.tasks.trash([t.id]);
  assert.equal(a.reminders.list('upcoming').length, 0);
});

test('persistent reminders re-notify until acknowledged', () => {
  const a = makeApp({ nagEveryMin: 5 });
  const seen: { n: number; nag: boolean }[] = [];
  a.reminders.onFire = (rs, meta) => seen.push({ n: rs.length, nag: meta.nag });
  a.tasks.create({ title: 'Take medicine', dueDate: '2026-12-21', startTime: '10:10', reminderOffsets: [0] });
  a.clock.t = T0 + 11 * MIN; a.reminders.tick();
  a.clock.t += 3 * MIN; a.reminders.tick(); // too soon to nag
  a.clock.t += 3 * MIN; a.reminders.tick(); // 6 min after first → nag
  assert.deepEqual(seen, [{ n: 1, nag: false }, { n: 1, nag: true }]);
  a.reminders.ackAll();
  a.clock.t += 30 * MIN; a.reminders.tick();
  assert.equal(seen.length, 2);
});

test('reminders survive a restart, and ones missed while closed fire on launch', () => {
  const a = makeApp();
  a.tasks.create({ title: 'Missed while closed', dueDate: '2026-12-21', startTime: '12:00', reminderOffsets: [0] });
  a.tasks.create({ title: 'Still to come', dueDate: '2026-12-23', startTime: '12:00', reminderOffsets: [0] });
  a.m.checkpointAndClose(); // app quits
  // …three hours later the app starts again against the same file
  const now = () => T0 + 3 * HOUR;
  const m = new DatabaseManager(path.join(a.dir, 'nexus.db'), { now });
  m.open();
  const rs = new ReminderService(m, () => ({ allDayTime: '09:00', nagEveryMin: 0, enabled: true }), now);
  const fired: string[] = [];
  rs.onFire = (list) => fired.push(...list.map((r) => r.taskTitle));
  rs.start();
  assert.deepEqual(fired, ['Missed while closed']);
  assert.equal(rs.list('upcoming').length, 1);
  void TaskService;
  rs.stop();
  m.checkpointAndClose();
});
