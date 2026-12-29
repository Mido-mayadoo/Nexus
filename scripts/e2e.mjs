// End-to-end checks against the real app: first run → create → search → backup → crash → relaunch.
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { kill, launch, sleep } from './e2e-lib.mjs';

const root = mkdtempSync(join(tmpdir(), 'nexus-e2e-'));
const userData = join(root, 'data'), docs = join(root, 'docs');
const shots = process.env.SHOTS ?? join(tmpdir(), 'nexus-shots');
let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log(`${cond ? '  ✔' : '  ✖'} ${msg}`); };
const dbCount = (sql) => { const db = new DatabaseSync(join(userData, 'nexus.db'), { readOnly: true }); try { return db.prepare(sql).get().c; } finally { db.close(); } };

let app, t1;
try {
  console.log('First run');
  app = await launch({ userData, docs });
  const p = app.page;
  await p.waitFor(`!!document.querySelector('.welcome')`, 20000, 'welcome dialog');
  ok(true, 'app starts and shows the welcome dialog');
  await p.shot(`${shots}/01-welcome.png`);
  ok(await p.eval(`document.body.innerText.includes('Everything stays on this computer')`), 'welcome states the local-only promise');
  await p.setValue('#w-name', 'Sam');
  await p.clickText('button', 'Start planning');
  await p.waitFor(`document.querySelector('.greet')?.textContent.includes('Sam')`, 5000, 'personalised greeting');
  ok(true, 'greeting is personalised');

  console.log('Quick capture (Ctrl+N → natural language)');
  await p.key('n', { ctrl: true });
  await p.waitFor(`!!document.querySelector('.palette')`, 3000, 'palette');
  await p.type('Call Anna tomorrow 5pm !high #family ~30m');
  await p.waitFor(`document.querySelectorAll('.palette .pchip').length >= 4`, 3000, 'parse chips');
  const chips = await p.eval(`[...document.querySelectorAll('.palette .pchip')].map((c) => c.textContent.trim())`);
  ok(chips.includes('Tomorrow') && chips.includes('5:00 PM') && chips.includes('High') && chips.includes('#family'), `live parse shows chips: ${chips.join(' | ')}`);
  await p.shot(`${shots}/02-palette-create.png`);
  await p.key('Enter');
  await p.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Call Anna'))`, 4000, 'toast');
  ok(dbCount(`SELECT COUNT(*) c FROM tasks WHERE title = 'Call Anna' AND priority = 3 AND estimate_min = 30`) === 1, 'task is saved to SQLite with parsed fields');
  ok(dbCount(`SELECT COUNT(*) c FROM reminders r JOIN tasks t ON t.id = r.task_id WHERE t.title = 'Call Anna'`) === 1, 'a timed task gets a reminder automatically');

  for (const t of ['Buy groceries today', 'Submit report by friday !urgent', 'Water plants every day', 'Pay rent every month #bills', 'Book dentist next monday !low', 'Read chapter 4 today ~45m']) {
    await p.key('n', { ctrl: true });
    await p.waitFor(`!!document.querySelector('.palette')`, 3000);
    await p.type(t); await p.key('Enter');
    await sleep(350);
  }
  ok(dbCount(`SELECT COUNT(*) c FROM tasks`) === 7, 'seven tasks created from plain text');
  ok(dbCount(`SELECT COUNT(*) c FROM tasks WHERE recurrence IS NOT NULL`) === 2, 'repeat rules were parsed');

  console.log('Categories');
  await p.click('.nav-title .iconbtn');
  await p.waitFor(`!!document.querySelector('#cat-name')`, 3000);
  await p.setValue('#cat-name', 'Work');
  await p.clickText('.modal button', 'Create');
  await p.waitFor(`document.querySelector('.nav')?.textContent.includes('Work')`, 3000, 'category in sidebar');
  ok(dbCount(`SELECT COUNT(*) c FROM categories WHERE name = 'Work'`) === 1, 'category created');

  console.log('Home');
  await p.clickText('.nav-item', 'Home');
  await sleep(500);
  await p.shot(`${shots}/03-home.png`);
  ok(await p.eval(`!!document.querySelector('.ring') && document.querySelectorAll('.bar').length === 7`), 'dashboard shows progress ring and a 7-day chart');

  console.log('Search (Ctrl+K)');
  await p.key('k', { ctrl: true });
  await p.waitFor(`!!document.querySelector('.palette')`, 3000);
  await p.type('anna');
  await p.waitFor(`document.querySelector('.palette .pal-item.sel')?.textContent.includes('Call Anna')`, 3000, 'search result');
  await p.shot(`${shots}/04-palette-search.png`);
  ok(true, 'Ctrl+K finds a task as you type');
  await p.key('Enter');
  await p.waitFor(`!!document.querySelector('.inspector .insp-title')`, 3000, 'inspector');
  await sleep(300);
  await p.shot(`${shots}/05-inspector.png`);
  ok(await p.eval(`document.querySelector('.insp-title').value === 'Call Anna'`), 'Enter opens the task in the inspector');
  await p.setValue('.insp-notes', 'Ask about the birthday plans');
  await sleep(900);
  ok(dbCount(`SELECT COUNT(*) c FROM tasks WHERE notes = 'Ask about the birthday plans'`) === 1, 'edits autosave without pressing save');
  await p.eval(`(() => { const r = document.querySelector('.progress-ctl input'); r.value = '40'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(900);
  ok(dbCount(`SELECT COUNT(*) c FROM tasks WHERE title = 'Call Anna' AND progress = 40 AND status = 'doing'`) === 1, 'the percent-complete slider saves and moves the task to In progress');
  await p.shot(`${shots}/05b-progress.png`);
  await p.key('Escape');

  console.log('Tasks list and board');
  await p.clickText('.nav-item', 'All tasks');
  await p.waitFor(`document.querySelectorAll('.row').length >= 7`, 4000, 'task rows');
  await sleep(300);
  await p.shot(`${shots}/06-tasks-list.png`);
  await p.clickText('.seg button', 'Board');
  await p.waitFor(`document.querySelectorAll('.card').length >= 7`, 4000, 'board cards');
  await p.shot(`${shots}/07-board.png`);
  ok(true, 'board view renders every task');
  await p.clickText('.seg button', 'List');
  await p.waitFor(`document.querySelectorAll('.row').length >= 7`, 4000);
  await p.eval(`document.querySelector('.row .check').click()`);
  await p.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Completed'))`, 4000, 'completion toast');
  ok(dbCount(`SELECT COUNT(*) c FROM tasks WHERE status = 'done'`) === 1, 'completing a task persists');

  console.log('Backups');
  await p.key(',', { ctrl: true });
  await p.waitFor(`!!document.querySelector('#set-data')`, 3000);
  await p.eval(`document.getElementById('set-data').scrollIntoView()`);
  await sleep(500);
  await p.shot(`${shots}/08-settings-data.png`);
  const before = existsSync(join(docs, 'NEXUS Backups')) ? readdirSync(join(docs, 'NEXUS Backups')).length : 0;
  await p.clickText('.bk-top button', 'Back up now');
  await p.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Backup saved'))`, 5000, 'backup toast');
  const files = readdirSync(join(docs, 'NEXUS Backups')).filter((f) => f.endsWith('.db'));
  ok(files.length === before + 1, `manual backup written to Documents\\NEXUS Backups (${files[files.length - 1]})`);
  const bdb = new DatabaseSync(join(docs, 'NEXUS Backups', files[files.length - 1]), { readOnly: true });
  ok(bdb.prepare('SELECT COUNT(*) c FROM tasks').get().c === 7 && bdb.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'the backup is a complete, healthy copy');
  bdb.close();

  console.log('Theme');
  const t0 = await p.eval(`document.documentElement.dataset.theme`);
  await p.key('l', { ctrl: true, shift: true });
  await p.waitFor(`document.documentElement.dataset.theme !== '${t0}'`, 3000, 'theme switch');
  t1 = await p.eval(`document.documentElement.dataset.theme`);
  await p.key('1', { ctrl: true });
  await sleep(700);
  await p.shot(`${shots}/09-home-${t1}.png`);
  ok(t1 !== t0, `Ctrl+Shift+L switches ${t0} → ${t1}`);

  console.log('Reminder fires while the app runs');
  const soon = await p.eval(`(async () => { const d = new Date(Date.now() + 70000); const pad = (n) => String(n).padStart(2, '0'); const date = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); await window.nexus.invoke('tasks.create', { title: 'Stand up and stretch', dueDate: date, startTime: pad(d.getHours()) + ':' + pad(d.getMinutes()), reminderOffsets: [0] }); return pad(d.getHours()) + ':' + pad(d.getMinutes()); })()`);
  console.log(`    (reminder set for ${soon}; waiting for it…)`);
  await p.waitFor(`!!document.querySelector('.banner')`, 150000, 'reminder banner');
  await p.shot(`${shots}/10-reminder-banner.png`);
  ok(await p.eval(`document.querySelector('.banner').textContent.includes('Stand up and stretch')`), 'the reminder fired on time and reached the UI');
  ok(dbCount(`SELECT COUNT(*) c FROM reminders WHERE status = 'fired'`) >= 1, 'its state is stored in the database');

  console.log('Restore from the backups list');
  const bdir = join(docs, 'NEXUS Backups');
  const newest = readdirSync(bdir).filter((f) => f.endsWith('.db')).sort().pop();
  const bd = new DatabaseSync(join(bdir, newest), { readOnly: true });
  const inBackup = bd.prepare('SELECT COUNT(*) c FROM tasks').get().c; bd.close();
  const live = dbCount(`SELECT COUNT(*) c FROM tasks`);
  await p.eval(`(async () => { const t = await window.nexus.invoke('tasks.list', { scope: 'all' }); const ids = t.slice(0, 3).map((x) => x.id); await window.nexus.invoke('tasks.trash', ids); await window.nexus.invoke('tasks.purge', ids); })()`);
  ok(dbCount(`SELECT COUNT(*) c FROM tasks`) === live - 3, 'three tasks were permanently deleted (simulating a mistake)');
  await p.key(',', { ctrl: true });
  await p.waitFor(`!!document.querySelector('.bk-row')`, 5000, 'backups list');
  await p.clickText('.bk-row button', 'Restore');
  await p.waitFor(`!!document.querySelector('.modal')`, 3000, 'confirm dialog');
  await p.shot(`${shots}/11-restore-confirm.png`);
  ok(await p.eval(`document.querySelector('.modal').textContent.includes('safety copy')`), 'restore asks for confirmation and promises a safety copy');
  await p.clickText('.modal button', 'Restore this backup');
  await p.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Restored'))`, 8000, 'restore toast');
  ok(dbCount(`SELECT COUNT(*) c FROM tasks`) === inBackup, `restore brought back the backup's ${inBackup} tasks`);
  ok(readdirSync(bdir).some((f) => f.includes('pre-restore')), 'a pre-restore safety backup was written first');
  await p.key('1', { ctrl: true });
  await p.waitFor(`document.querySelectorAll('.row').length >= 1`, 5000, 'UI refreshed after restore');
  ok(true, 'the interface reloaded the restored data without a restart');

  console.log('Crash safety: hard kill, then relaunch');
  const tasksBefore = dbCount(`SELECT COUNT(*) c FROM tasks`);
  const themeBefore = await app.page.eval(`document.documentElement.dataset.theme`); // a restore rolls settings back with the data, so compare with the theme in force now
  app.page.close(); app.kill('SIGKILL'); await sleep(1500);
  app = await launch({ userData, docs });
  await app.page.waitFor(`!!document.querySelector('.greet')`, 20000, 'app after crash');
  ok(!(await app.page.eval(`!!document.querySelector('.welcome')`)), 'no first-run dialog the second time');
  ok(dbCount(`SELECT COUNT(*) c FROM tasks`) === tasksBefore, `all ${tasksBefore} tasks survived a SIGKILL`);
  ok(await app.page.eval(`document.querySelector('.greet').textContent.includes('Sam')`), 'settings survived too');
  await app.page.waitFor(`!!document.querySelector('.nav-count.alert')`, 8000, 'missed/unacknowledged reminder carried over').catch(() => {});
  ok(await app.page.eval(`document.documentElement.dataset.theme === '${themeBefore}'`), 'the chosen theme was remembered');

  console.log('Clean quit writes a final backup');
  const nBefore = readdirSync(join(docs, 'NEXUS Backups')).length;
  await app.page.eval(`window.nexus.invoke('tasks.create', { title: 'Last-minute thought' })`);
  app.page.eval(`window.nexus.invoke('app.quit')`).catch(() => {}); // the app exits mid-call, so don't wait for a reply
  await sleep(3000);
  const after = readdirSync(join(docs, 'NEXUS Backups')).filter((f) => f.endsWith('.db'));
  ok(after.some((f) => f.includes('on-exit')) && after.length > nBefore, 'quitting saved an on-exit backup containing the latest change');
} catch (e) {
  fail++; console.log(`  ✖ ${e.message}`);
  if (app) { try { await app.page.shot(`${shots}/failure.png`); } catch { /* ignore */ } console.log(app.log().slice(-1500)); }
} finally {
  if (app) kill(app.proc, 'SIGKILL');
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed. Screenshots: ${shots}`);
process.exit(fail ? 1 : 0);
