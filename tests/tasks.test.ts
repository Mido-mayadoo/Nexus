import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, makeApp, T0 } from './helpers';

test('create, read and update a task with every field', () => {
  const a = makeApp();
  const cat = a.cats.create('Work', '#4f7cff');
  const t = a.tasks.create({
    title: '  Draft   proposal ', notes: 'Outline first', priority: 3, categoryId: cat.id, dueDate: '2026-12-24', startDate: '2026-12-22',
    startTime: '09:00', endTime: '10:30', estimateMin: 90, tags: ['#writing', 'Client-A', 'writing'], reminderOffsets: [15, 0, 15],
  });
  assert.equal(t.title, 'Draft proposal');
  assert.deepEqual(t.tags, ['Client-A', 'writing']);
  assert.deepEqual(t.reminderOffsets, [0, 15]);
  assert.equal(t.endTime, '10:30');
  const u = a.tasks.update(t.id, { priority: 4, endTime: '08:00', tags: ['writing'], notes: '' }); // end before start is discarded
  assert.equal(u.priority, 4);
  assert.equal(u.endTime, null);
  assert.deepEqual(u.tags, ['writing']);
  assert.equal(a.cats.tags().length, 1, 'orphaned tags are cleaned up');
  assert.throws(() => a.tasks.create({ title: '   ' }), /needs a title/);
  assert.throws(() => a.tasks.create({ title: 'x', dueDate: '2026-13-40' }), /not a valid date/);
});

test('filters, sorting and search', () => {
  const a = makeApp();
  const work = a.cats.create('Work', '#4f7cff');
  a.tasks.create({ title: 'Overdue thing', dueDate: '2026-12-19', priority: 2 });
  a.tasks.create({ title: 'Today thing', dueDate: '2026-12-21', priority: 4, categoryId: work.id, tags: ['urgent-ish'] });
  a.tasks.create({ title: 'Later thing', dueDate: '2026-12-30' });
  a.tasks.create({ title: 'Someday', notes: 'contains the word banana' });
  const done = a.tasks.create({ title: 'Finished thing', dueDate: '2026-12-21' });
  a.tasks.toggle(done.id);
  const titles = (f: any) => a.tasks.list(f).map((t) => t.title);
  assert.deepEqual(titles({ due: 'overdue' }), ['Overdue thing']);
  assert.deepEqual(titles({ due: 'today' }), ['Today thing']);
  assert.deepEqual(titles({ due: 'now', sort: 'due' }), ['Overdue thing', 'Today thing']);
  assert.deepEqual(titles({ due: 'week' }), ['Today thing']);
  assert.deepEqual(titles({ due: 'none' }), ['Someday']);
  assert.deepEqual(titles({ scope: 'done' }), ['Finished thing']);
  assert.deepEqual(titles({ categoryId: work.id }), ['Today thing']);
  assert.deepEqual(titles({ categoryId: 'none' }).length, 3);
  assert.deepEqual(titles({ tag: 'URGENT-ISH' }), ['Today thing']);
  assert.deepEqual(titles({ priority: [4] }), ['Today thing']);
  assert.deepEqual(titles({ sort: 'due' }), ['Overdue thing', 'Today thing', 'Later thing', 'Someday']);
  assert.deepEqual(titles({ sort: 'priority' })[0], 'Today thing');
  assert.deepEqual(titles({ q: 'banana' }), ['Someday']);
  assert.deepEqual(titles({ q: '100%' }), []); // LIKE wildcards are escaped
  const r = a.search.query('thing');
  assert.ok(r.tasks.length >= 4);
  assert.equal(a.search.query('wor').categories[0].name, 'Work');
  assert.equal(a.search.query('urgent').tags[0].name, 'urgent-ish');
});

test('subtasks nest one level, count, and travel with the parent to the trash', () => {
  const a = makeApp();
  const p = a.tasks.create({ title: 'Move house' });
  const s1 = a.tasks.create({ title: 'Pack books', parentId: p.id });
  a.tasks.create({ title: 'Book van', parentId: p.id });
  assert.throws(() => a.tasks.create({ title: 'too deep', parentId: s1.id }), /one level/);
  a.tasks.toggle(s1.id);
  const d = a.tasks.get(p.id)!;
  assert.deepEqual([d.subtaskTotal, d.subtaskDone, d.subtasks.length], [2, 1, 2]);
  assert.equal(a.tasks.list().length, 1, 'subtasks are hidden from top-level lists');
  a.tasks.trash([p.id]);
  assert.equal(a.tasks.list({ includeSubtasks: true }).length, 0);
  assert.equal(a.tasks.list({ scope: 'trash' }).length, 1);
  a.tasks.restore([p.id]);
  assert.equal(a.tasks.get(p.id)!.subtasks.length, 2);
});

test('completing a repeating task creates the next one; completing late skips missed days', () => {
  const a = makeApp();
  const w = a.tasks.create({ title: 'Water plants', dueDate: '2026-12-21', startTime: '08:00', recurrence: { freq: 'daily', interval: 1 }, tags: ['home'], reminderOffsets: [0] });
  a.tasks.create({ title: 'Fill can', parentId: w.id });
  const { task, next } = a.tasks.toggle(w.id);
  assert.equal(task.status, 'done');
  assert.equal(task.recurrence, null, 'the finished instance stops repeating');
  assert.equal(next!.dueDate, '2026-12-22');
  assert.deepEqual(next!.tags, ['home']);
  assert.equal(a.tasks.get(next!.id)!.subtasks[0].status, 'todo');
  // a task that was due 3 days ago, completed today, repeats from tomorrow — not into the past
  const late = a.tasks.create({ title: 'Take out bins', dueDate: '2026-12-18', recurrence: { freq: 'daily', interval: 1 } });
  assert.equal(a.tasks.toggle(late.id).next!.dueDate, '2026-12-22');
  // un-completing a non-repeating task restores it
  const one = a.tasks.create({ title: 'Once' });
  a.tasks.toggle(one.id);
  assert.equal(a.tasks.toggle(one.id).task.status, 'todo');
  // a series with an end date finishes
  const end = a.tasks.create({ title: 'Course', dueDate: '2026-12-21', recurrence: { freq: 'daily', interval: 1, until: '2026-12-21' } });
  assert.equal(a.tasks.toggle(end.id).next, null);
});

test('duplicate keeps tags and subtasks but starts fresh', () => {
  const a = makeApp();
  const t = a.tasks.create({ title: 'Template', tags: ['x'], priority: 2, dueDate: '2026-12-25' });
  a.tasks.create({ title: 'step', parentId: t.id });
  a.tasks.toggle(t.id);
  const c = a.tasks.duplicate(t.id);
  assert.equal(c.title, 'Template (copy)');
  assert.deepEqual([c.status, c.tags, c.priority], ['todo', ['x'], 2]);
  assert.equal(a.tasks.get(c.id)!.subtasks.length, 1);
});

test('bulk update, archive and the move/reorder logic', () => {
  const a = makeApp();
  const [t1, t2, t3] = ['one', 'two', 'three'].map((title) => a.tasks.create({ title }));
  assert.equal(a.tasks.bulkUpdate([t1.id, t2.id], { priority: 3, addTags: ['batch'], dueDate: '2026-12-23' }), 2);
  assert.deepEqual(a.tasks.list({ tag: 'batch' }).map((t) => t.priority), [3, 3]);
  a.tasks.move(t3.id, { beforeId: t1.id });
  assert.deepEqual(a.tasks.list().map((t) => t.title), ['three', 'one', 'two']);
  a.tasks.move(t1.id, { afterId: t2.id });
  assert.deepEqual(a.tasks.list().map((t) => t.title), ['three', 'two', 'one']);
  for (let i = 0; i < 40; i++) a.tasks.move(t3.id, { afterId: t2.id }), a.tasks.move(t2.id, { beforeId: t3.id }); // squeeze the gaps
  assert.deepEqual(a.tasks.list().map((t) => t.title).sort(), ['one', 'three', 'two']);
  a.tasks.move(t2.id, { status: 'done' });
  assert.equal(a.tasks.list({ scope: 'done' })[0].title, 'two');
  assert.equal(a.tasks.archive([t2.id], true), 1);
  assert.equal(a.tasks.list({ scope: 'done' }).length, 0);
  assert.equal(a.tasks.list({ scope: 'archived' }).length, 1);
});

test('trash is recoverable; purge only touches trashed tasks; old trash expires', () => {
  const a = makeApp();
  const t = a.tasks.create({ title: 'Precious', tags: ['keep'] });
  assert.equal(a.tasks.purge([t.id]), 0, 'a live task cannot be purged');
  a.tasks.trash([t.id]);
  assert.equal(a.tasks.list().length, 0);
  a.tasks.restore([t.id]);
  assert.equal(a.tasks.list()[0].title, 'Precious');
  a.tasks.trash([t.id]);
  a.clock.t += 31 * DAY;
  assert.equal(a.tasks.purgeOldTrash(30), 1);
  assert.equal(a.tasks.counts().trash, 0);
  assert.equal(a.cats.tags().length, 0);
});

test('categories: unique names, deleting keeps tasks', () => {
  const a = makeApp();
  const c = a.cats.create('Health', '#5fae5b');
  assert.throws(() => a.cats.create('health', '#5fae5b'), /already exists/);
  const t = a.tasks.create({ title: 'Run', categoryId: c.id });
  assert.equal(a.cats.list()[0].taskCount, 1);
  assert.equal(a.cats.delete(c.id), 1);
  assert.equal(a.tasks.get(t.id)!.categoryId, null);
});

test('counts and overview are computed from stored tasks', () => {
  const a = makeApp();
  a.tasks.create({ title: 'a', dueDate: '2026-12-21' });
  const b = a.tasks.create({ title: 'b', dueDate: '2026-12-21' });
  a.tasks.create({ title: 'c', dueDate: '2026-12-20' });
  a.tasks.create({ title: 'd', dueDate: '2026-12-25' });
  a.tasks.toggle(b.id);
  const c = a.tasks.counts();
  assert.deepEqual([c.today, c.overdue, c.open, c.week, c.done], [1, 1, 3, 2, 1]);
  const o = a.tasks.overview();
  assert.deepEqual([o.dueToday, o.doneToday, o.overdue, o.streakDays], [2, 1, 1, 1]);
  assert.equal(o.completedByDay.length, 7);
  assert.deepEqual(o.completedByDay[6], { date: '2026-12-21', count: 1 });
  void T0;
});

test('percent complete is linked to status in both directions', () => {
  const a = makeApp();
  const t = a.tasks.create({ title: 'Write report' });
  assert.deepEqual([t.progress, t.status], [0, 'todo']);
  let u = a.tasks.update(t.id, { progress: 40 });
  assert.deepEqual([u.progress, u.status], [40, 'doing'], 'starting work moves it to In progress');
  u = a.tasks.update(t.id, { progress: 100 });
  assert.deepEqual([u.progress, u.status, u.completedAt !== null], [100, 'done', true], '100% means done');
  u = a.tasks.update(t.id, { progress: 60 });
  assert.deepEqual([u.progress, u.status, u.completedAt], [60, 'doing', null], 'dragging back re-opens it');
  assert.equal(a.tasks.toggle(t.id).task.progress, 100, 'completing sets 100%');
  assert.deepEqual([a.tasks.toggle(t.id).task.progress, a.tasks.get(t.id)!.status], [0, 'todo'], 're-opening a finished task clears the 100%');
  assert.equal(a.tasks.update(t.id, { progress: 250 }).progress, 100, 'values are clamped');
  assert.deepEqual([a.tasks.create({ title: 'x', status: 'done' }).progress, a.tasks.create({ title: 'y', progress: 100 }).status], [100, 'done']);
});

test('repeats, duplicates and subtasks start at 0%', () => {
  const a = makeApp();
  const r = a.tasks.create({ title: 'Weekly review', dueDate: '2026-12-21', recurrence: { freq: 'weekly', interval: 1 }, progress: 50 });
  a.tasks.create({ title: 'part', parentId: r.id, progress: 80 });
  const { next } = a.tasks.toggle(r.id);
  assert.equal(next!.progress, 0);
  assert.equal(a.tasks.get(next!.id)!.subtasks[0].progress, 0);
  assert.equal(a.tasks.duplicate(next!.id).progress, 0);
});
