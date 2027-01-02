import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseManager, DatabaseTooNewError, MigrationError, probeDatabase } from '../src/main/database/connection';
import { migrations as allMigrations } from '../src/main/database/migrations';

const v1 = allMigrations.slice(0, 1); // what an installation from before percent-complete looked like
import { BackupService } from '../src/main/modules/backup';
import { DAY, HOUR, MIN, T0, makeApp, makeDir } from './helpers';

const v3 = { version: 99, name: 'add flag', up: (db: any) => db.exec('ALTER TABLE tasks ADD COLUMN flag INTEGER NOT NULL DEFAULT 0') };

test('a fresh database is migrated once, in WAL mode with foreign keys enforced', () => {
  const a = makeApp();
  assert.equal(a.report.created, true);
  assert.equal(a.m.schemaVersion(), allMigrations.length);
  assert.equal((a.m.db.prepare('PRAGMA journal_mode').get() as any).journal_mode, 'wal');
  assert.equal((a.m.db.prepare('PRAGMA foreign_keys').get() as any).foreign_keys, 1);
  assert.throws(() => a.m.db.prepare("INSERT INTO task_tags (task_id, tag_id) VALUES ('nope','nope')").run());
  a.m.checkpointAndClose();
  const again = new DatabaseManager(path.join(a.dir, 'nexus.db'));
  assert.equal(again.open().migratedFrom, null, 'reopening applies nothing');
  again.checkpointAndClose();
});

test('upgrading takes a verified pre-migration backup first, keeps every record, and fills in the new column', () => {
  const first = makeApp({ migrations: v1 });
  const ins = first.m.db.prepare("INSERT INTO tasks (id,title,status,priority,sort_order,created_at,updated_at) VALUES (?,?,?,0,1,1,1)");
  ins.run('t-open', 'Survives upgrade', 'todo'); ins.run('t-done', 'Already finished', 'done');
  first.m.checkpointAndClose();
  const up = makeApp({ dir: first.dir });
  assert.deepEqual([up.report.migratedFrom, up.report.schemaVersion], [1, allMigrations.length]);
  const byTitle = Object.fromEntries(up.tasks.list({ scope: 'all' }).map((t) => [t.title, t]));
  assert.equal(byTitle['Survives upgrade'].progress, 0);
  assert.equal(byTitle['Already finished'].progress, 100, 'finished tasks are backfilled to 100%');
  const pre = up.backup.list().filter((b) => b.kind === 'pre-migration');
  assert.equal(pre.length, 1);
  const v = up.backup.verify(pre[0].path);
  assert.deepEqual([v.ok, v.schemaVersion, v.counts.tasks], [true, 1, 2]);
  up.m.checkpointAndClose();
});

test('a failing migration rolls back completely and the data is untouched', () => {
  const first = makeApp();
  first.tasks.create({ title: 'Safe' });
  first.m.checkpointAndClose();
  const bad = { version: 99, name: 'broken', up: (db: any) => { db.exec('ALTER TABLE tasks ADD COLUMN ok INTEGER'); db.exec('THIS IS NOT SQL'); } };
  assert.throws(() => makeApp({ dir: first.dir, migrations: [...allMigrations, bad] }), MigrationError);
  const after = makeApp({ dir: first.dir });
  assert.equal(after.m.schemaVersion(), allMigrations.length);
  assert.equal(after.tasks.list()[0].title, 'Safe');
  assert.equal((after.m.db.prepare("SELECT COUNT(*) c FROM pragma_table_info('tasks') WHERE name = 'ok'").get() as any).c, 0, 'partial ALTER was rolled back');
  after.m.checkpointAndClose();
});

test('data from a newer version is refused rather than damaged', () => {
  const newer = makeApp({ migrations: [...allMigrations, v3] });
  newer.m.checkpointAndClose();
  const old = new DatabaseManager(path.join(newer.dir, 'nexus.db'));
  assert.throws(() => old.open(), DatabaseTooNewError);
});

test('transactions are all-or-nothing', () => {
  const a = makeApp();
  const t1 = a.tasks.create({ title: 'one' });
  const t2 = a.tasks.create({ title: 'two' });
  assert.throws(() => a.m.tx(() => { a.tasks.create({ title: 'ghost' }); throw new Error('boom'); }));
  assert.equal(a.tasks.list().length, 2);
  // second item is invalid → the first item's change must not stick either
  assert.throws(() => a.tasks.bulkUpdate([t1.id, t2.id], { dueDate: 'not-a-date' }));
  assert.equal(a.tasks.get(t1.id)!.dueDate, null);
});

test('a hard kill mid-write loses only the unfinished write, never the database', () => {
  const a = makeApp();
  a.tasks.create({ title: 'Committed before crash' });
  a.m.checkpointAndClose();
  const file = path.join(a.dir, 'nexus.db');
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
    const ins = db.prepare("INSERT INTO tasks (id,title,status,priority,sort_order,created_at,updated_at) VALUES (?,?,'todo',0,1,1,1)");
    ins.run('c1', 'Committed second');
    db.exec('BEGIN IMMEDIATE'); ins.run('u1', 'Uncommitted'); ins.run('u2', 'Uncommitted too');
    process.kill(process.pid, 'SIGKILL');`;
  const r = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  assert.ok(r.signal === 'SIGKILL' || r.status !== 0, 'child was killed');
  const b = makeApp({ dir: a.dir });
  assert.equal(b.report.recovery, null, 'no corruption, nothing to recover');
  assert.deepEqual(b.tasks.list({ sort: 'created' }).map((t) => t.title).sort(), ['Committed before crash', 'Committed second']);
  assert.equal(b.data.integrityCheck().ok, true);
  b.m.checkpointAndClose();
});

test('backups are verified, listed, and old automatic ones are pruned (manual ones never)', () => {
  const a = makeApp({ backupCfg: { keep: 3 } });
  a.tasks.create({ title: 'x' });
  const manual = a.backup.createBackup('manual');
  assert.equal(a.backup.verify(manual.path).ok, true);
  for (let i = 0; i < 6; i++) { a.clock.t += 10 * MIN; a.backup.createBackup('auto'); }
  const list = a.backup.list();
  assert.equal(list.filter((b) => b.kind === 'auto').length, 3);
  assert.equal(list.filter((b) => b.kind === 'manual').length, 1);
  assert.ok(list[0].createdAt >= list[1].createdAt, 'newest first');
  assert.equal(fs.readdirSync(a.cfg().folder).filter((f) => f.endsWith('.partial')).length, 0);
  a.m.checkpointAndClose();
});

test('restore brings data back, takes a safety copy first, and refuses bad files', () => {
  const a = makeApp();
  const keep = a.tasks.create({ title: 'Keep me', tags: ['t'] });
  a.cats.create('Home', '#4f7cff');
  const snap = a.backup.createBackup('manual');
  a.tasks.trash([keep.id]); a.tasks.purge([keep.id]);
  a.tasks.create({ title: 'Made after backup' });
  assert.deepEqual(a.tasks.list().map((t) => t.title), ['Made after backup']);
  a.clock.t += MIN;
  const res = a.backup.restore(snap.path);
  assert.deepEqual(a.tasks.list().map((t) => t.title), ['Keep me']);
  assert.equal(a.cats.list().length, 1);
  assert.equal(res.counts.tasks, 1);
  const safety = a.backup.verify(res.safetyBackup);
  assert.deepEqual([safety.ok, safety.counts.tasks], [true, 1], 'the state before restoring was saved');
  a.tasks.create({ title: 'Works after restore' });
  const junk = path.join(a.dir, 'junk.db');
  fs.writeFileSync(junk, 'this is definitely not a database');
  assert.throws(() => a.backup.restore(junk), /can't be restored/);
  assert.equal(a.tasks.list().length, 2, 'a refused restore changes nothing');
  a.m.checkpointAndClose();
});

test('a damaged database is set aside and the newest healthy backup is restored automatically', () => {
  const a = makeApp();
  ['a', 'b', 'c'].forEach((t) => a.tasks.create({ title: t }));
  a.backup.createBackup('manual');
  a.m.checkpointAndClose();
  const file = path.join(a.dir, 'nexus.db');
  fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 300)); // truncated → corrupt
  for (const ext of ['-wal', '-shm']) fs.rmSync(file + ext, { force: true });
  assert.notEqual(probeDatabase(file, false), null);
  const b = makeApp({ dir: a.dir });
  assert.ok(b.report.recovery?.restoredFrom, 'restored from a backup');
  assert.equal(b.tasks.list().length, 3);
  assert.ok(fs.existsSync(b.report.recovery!.corruptFile!), 'the damaged file is kept, not deleted');
  assert.equal(b.data.integrityCheck().ok, true);
  b.m.checkpointAndClose();
});

test('with no backup available, a damaged database is kept aside and a fresh one starts', () => {
  const dir = makeDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'nexus.db'), Buffer.from('garbage'.repeat(500)));
  const a = makeApp({ dir });
  assert.equal(a.report.recovery?.restoredFrom, null);
  assert.ok(fs.existsSync(a.report.recovery!.corruptFile!));
  assert.equal(a.tasks.list().length, 0);
  a.tasks.create({ title: 'works' });
  a.m.checkpointAndClose();
});

test('automatic backups: scheduled after changes, mirrored, final one on exit', () => {
  const mirror = makeDir('nexus-mirror-');
  const a = makeApp({ backupCfg: { mirrorFolder: mirror } });
  a.backup.start();
  assert.equal(a.backup.status().unsavedChanges, true, 'a brand-new database has nothing backed up yet');
  a.tasks.create({ title: 'change' });
  assert.ok(a.backup.status().nextBackupAt, 'a backup is scheduled');
  a.backup.runAuto();
  let s = a.backup.status();
  assert.deepEqual([s.lastBackupKind, s.unsavedChanges, s.lastError], ['auto', false, null]);
  assert.equal(fs.readdirSync(mirror).filter((f) => f.endsWith('.db')).length, 1, 'copy in the second location');
  a.clock.t += HOUR;
  a.tasks.create({ title: 'another change' });
  a.backup.flushOnExit();
  s = a.backup.status();
  assert.equal(s.lastBackupKind, 'on-exit');
  assert.equal(fs.readdirSync(mirror).filter((f) => f.endsWith('.db')).length, 2);
  a.backup.stop();
  a.m.checkpointAndClose();
});

test('an unavailable second location never blocks the main backup', () => {
  const dir = makeDir();
  const blocker = path.join(dir, 'a-file');
  fs.writeFileSync(blocker, 'x');
  const a = makeApp({ dir, backupCfg: { mirrorFolder: path.join(blocker, 'sub') } });
  a.tasks.create({ title: 'x' });
  const b = a.backup.createBackup('manual');
  assert.ok(fs.existsSync(b.path));
  assert.match(a.backup.status().mirrorError ?? '', /second location/);
  a.m.checkpointAndClose();
});

test('JSON export imports into a fresh install without duplicating, and keeps relationships', () => {
  const a = makeApp();
  const cat = a.cats.create('Work', '#4f7cff');
  const p = a.tasks.create({ title: 'Parent', categoryId: cat.id, tags: ['x', 'y'], dueDate: '2026-12-30', startTime: '09:00', reminderOffsets: [0] });
  a.tasks.create({ title: 'Child', parentId: p.id });
  const file = path.join(a.dir, 'export.json');
  a.data.exportJson(file);
  const b = makeApp();
  b.tasks.create({ title: 'Already here' });
  const r1 = b.data.importJson(file);
  assert.deepEqual([r1.inserted.tasks, r1.inserted.categories, r1.inserted.tags, r1.inserted.task_tags], [2, 1, 2, 2]);
  assert.equal(b.tasks.list().length, 2);
  const imported = b.tasks.list().find((t) => t.title === 'Parent')!;
  assert.deepEqual([imported.tags, imported.categoryId, imported.subtaskTotal], [['x', 'y'], cat.id, 1]);
  assert.equal(b.reminders.list('upcoming').length, 1, 'reminders are rebuilt for future times');
  const r2 = b.data.importJson(file);
  assert.equal(r2.inserted.tasks, 0, 'importing twice adds nothing');
  assert.equal(b.tasks.list().length, 2);
  assert.ok(r1.safetyBackup && fs.existsSync(r1.safetyBackup));
  assert.throws(() => b.data.importJson(path.join(a.dir, 'junk.json')));
  fs.writeFileSync(path.join(a.dir, 'bad.json'), JSON.stringify({ hello: 1 }));
  assert.throws(() => b.data.importJson(path.join(a.dir, 'bad.json')), /not a NEXUS export/);
});

test('CSV export and import round-trip', () => {
  const a = makeApp();
  const c = a.cats.create('Home', '#4f7cff');
  a.tasks.create({ title: 'Fix "squeaky" door, hinge', notes: 'line1\nline2', priority: 3, categoryId: c.id, tags: ['diy', 'weekend'], dueDate: '2026-12-26', estimateMin: 45 });
  a.tasks.create({ title: 'Done already', status: 'done' });
  const f = path.join(a.dir, 'tasks.csv');
  assert.equal(a.data.exportCsv(f), 2);
  const b = makeApp();
  const r = b.data.importCsv(f);
  assert.equal(r.inserted.tasks, 2);
  const t = b.tasks.list({ scope: 'all' }).find((x) => x.title.startsWith('Fix'))!;
  assert.deepEqual([t.title, t.notes, t.priority, t.tags, t.dueDate, t.estimateMin], ['Fix "squeaky" door, hinge', 'line1\nline2', 3, ['diy', 'weekend'], '2026-12-26', 45]);
  assert.equal(b.cats.list()[0].name, 'Home');
  assert.equal(b.tasks.list({ scope: 'done' })[0].title, 'Done already');
  fs.writeFileSync(path.join(a.dir, 'nohead.csv'), 'foo,bar\n1,2\n');
  assert.throws(() => b.data.importCsv(path.join(a.dir, 'nohead.csv')), /title/);
});

test('settings: defaults, partial updates, and rejection of invalid values', () => {
  const a = makeApp();
  assert.equal(a.settings.get().appearance.theme, 'system');
  a.settings.set({ appearance: { theme: 'dark', accent: '#4f7cff' }, profile: { name: '  Sam  ' } });
  const s = a.settings.get();
  assert.deepEqual([s.appearance.theme, s.appearance.accent, s.profile.name, s.appearance.startView], ['dark', '#4f7cff', 'Sam', 'home']);
  a.settings.set({ appearance: { theme: 'neon' as any, accent: 'red' }, general: { firstDayOfWeek: 3 as any }, notifications: { snoozeMinutes: -5 } });
  const t = a.settings.get();
  assert.deepEqual([t.appearance.theme, t.appearance.accent, t.general.firstDayOfWeek, t.notifications.snoozeMinutes], ['dark', '#4f7cff', 1, 1]);
  a.settings.set({ shortcuts: { palette: 'Ctrl+P' } as any });
  assert.equal(a.settings.get().shortcuts.palette, 'Ctrl+P');
  assert.equal(a.settings.get().shortcuts.newTask, 'Ctrl+N');
  void [DAY, T0];
});
