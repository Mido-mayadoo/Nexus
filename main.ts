import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, session, shell, Tray } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseManager, DatabaseTooNewError, MigrationError, type OpenReport } from './database/connection';
import { JsonStore } from './fsutil';
import { initLogger, log } from './logger';
import { BackupService } from './modules/backup';
import { CategoryService } from './modules/categories';
import { DataService } from './modules/data';
import { EventService } from './modules/events';
import { ProjectService } from './modules/projects';
import { PopupManager, type PopupOptions } from './popup';
import { ReminderService } from './modules/reminders';
import { SearchService } from './modules/search';
import { SettingsService } from './modules/settings';
import { TaskService } from './modules/tasks';
import { API_CHANNELS, type ApiChannel, type ApiHandlers, type BackupConfig, type PushEvent, type ReminderView, type Settings } from '../shared/types';
import { fmtTime, relDay, stamp, todayStr } from '../shared/dates';

// ── environment ─────────────────────────────────────────────────
// NEXUS_USER_DATA / NEXUS_DOCS_DIR let tests and screenshots run against a throw-away folder.
if (process.env.NEXUS_USER_DATA) app.setPath('userData', process.env.NEXUS_USER_DATA);
app.setAppUserModelId('com.nexus.planner');
const isDev = !app.isPackaged;
const DARK_BG = '#12161c', LIGHT_BG = '#f6f7f9';

interface LocalConfig { backup: Partial<BackupConfig>; window?: { x?: number; y?: number; width: number; height: number; maximized: boolean }; trayHintShown?: boolean }

let local: JsonStore<LocalConfig>;
let keepRunning: () => boolean = () => false;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let shutdownDone = false;
let errorShown = false;
let recovery: OpenReport['recovery'] = null;
const liveNotifications = new Set<Notification>();

function send(event: PushEvent, payload?: unknown) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(event, payload);
}
function showWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function fatal(title: string, message: string): never {
  dialog.showErrorBox(title, message);
  app.exit(1);
  throw new Error(message);
}

async function boot() {
  const dataDir = app.getPath('userData');
  initLogger(path.join(dataDir, 'logs'));
  log.info(`NEXUS ${app.getVersion()} starting (electron ${process.versions.electron}, ${process.platform})`);

  let docs = process.env.NEXUS_DOCS_DIR ?? '';
  if (!docs) { try { docs = app.getPath('documents'); } catch { docs = path.join(os.homedir(), 'Documents'); } }
  const defaultBackup: BackupConfig = { enabled: true, folder: path.join(docs, 'NEXUS Backups'), mirrorFolder: '', minIntervalMin: 30, keep: 30, onExit: true };
  local = new JsonStore<LocalConfig>(path.join(dataDir, 'local-config.json'), { backup: {} });
  const backupSource = {
    get: (): BackupConfig => ({ ...defaultBackup, ...local.get().backup }),
    set: (patch: Partial<BackupConfig>): BackupConfig => { local.set({ backup: { ...local.get().backup, ...patch } }); return backupSource.get(); },
  };

  const dbFile = path.join(dataDir, 'nexus.db');
  const mgr = new DatabaseManager(dbFile);
  const backup = new BackupService(mgr, backupSource);
  try {
    recovery = mgr.open().recovery;
    if (recovery) log.warn('database was damaged; recovery performed', recovery);
  } catch (e) {
    log.error('could not open the database', e);
    if (e instanceof DatabaseTooNewError || e instanceof MigrationError) fatal('NEXUS can’t open your data', `${e.message}\n\nNothing has been changed. Your data is in:\n${dataDir}`);
    fatal('NEXUS can’t open your data', `${(e as Error).message}\n\nNothing has been deleted. Your data folder:\n${dataDir}\nYour backups folder:\n${backupSource.get().folder}`);
  }

  const settings = new SettingsService(mgr);
  const reminders = new ReminderService(mgr, () => {
    const s = settings.get();
    return { allDayTime: s.general.allDayReminderTime, nagEveryMin: s.notifications.persistentEveryMin, enabled: s.notifications.enabled };
  });
  const tasks = new TaskService(mgr, reminders);
  const cats = new CategoryService(mgr);
  const events = new EventService(mgr, reminders);
  const projects = new ProjectService(mgr);
  const search = new SearchService(tasks, cats, events);
  const data = new DataService(mgr, tasks, cats, reminders, backup, Date.now, app.getVersion());

  mgr.onChange((domains) => send('data:changed', domains));
  backup.onStatus = (s) => send('backup:updated', s);

  // ── notifications ─────────────────────────────────────────────
  function reminderBody(r: ReminderView, nag: boolean): string {
    const s = settings.get();
    const when = r.taskDueDate
      ? `${relDay(r.taskDueDate, todayStr(), s.general.dateFormat)}${r.taskStartTime ? ` at ${fmtTime(r.taskStartTime, s.general.timeFormat)}` : ''}`
      : '';
    const lead = r.offsetMin === 0 ? (r.taskStartTime ? 'Starting now' : 'Due today') : r.offsetMin >= 1440 ? `Due ${when}` : `Due in ${r.offsetMin} minutes`;
    return `${nag ? 'Still waiting · ' : ''}${lead}`;
  }
  const popup = new PopupManager((action, item) => {
    if (action === 'dismiss') reminders.ack(item.id);
    else if (action === 'snooze') reminders.snooze(item.id, settings.get().notifications.snoozeMinutes);
    else if (action === 'open') { showWindow(); if (item.ref) send('ui:command', `open-${item.ref.kind}:${item.ref.id}`); }
    // 'close' and 'expire' only hide the card: the reminder stays in Reminders → Needs your attention
  });
  const popupOptions = (): PopupOptions => {
    const s = settings.get();
    return { dark: nativeTheme.shouldUseDarkColors, accent: s.appearance.accent, seconds: s.notifications.popupSeconds, sound: s.notifications.sound, snoozeMinutes: s.notifications.snoozeMinutes };
  };
  mgr.onChange((d) => { // a reminder handled in the main window should vanish from the popup too
    if (d.includes('reminders') || d.includes('*')) { const live = new Set(reminders.list('attention').map((r) => r.id)); popup.prune((id) => id.startsWith('test-') || live.has(id)); }
  });
  reminders.onFire = (fired, meta) => {
    send('reminder:fired', fired);
    const s = settings.get();
    if (!s.notifications.enabled) return;
    if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) return; // the app shows its own banner
    if (s.notifications.popup) {
      popup.show(fired.map((r) => ({ id: r.id, title: r.taskTitle, body: reminderBody(r, meta.nag), ref: r.taskId ? { kind: 'task' as const, id: r.taskId } : r.eventId ? { kind: 'event' as const, id: r.eventId } : null })), popupOptions());
      return;
    }
    if (!Notification.isSupported()) return;
    const show = (title: string, body: string) => {
      const n = new Notification({ title, body, silent: !s.notifications.sound });
      liveNotifications.add(n);
      n.on('click', () => { showWindow(); send('ui:command', 'navigate:reminders'); });
      n.on('close', () => liveNotifications.delete(n));
      n.show();
    };
    if (fired.length > 3) show(`${fired.length} reminders`, fired.slice(0, 3).map((r) => r.taskTitle).join(' · ') + ' …');
    else for (const r of fired) show(r.taskTitle, reminderBody(r, meta.nag));
  };

  // ── settings side effects ─────────────────────────────────────
  let shortcutRegistered = '';
  function applySettings(s: Settings) {
    nativeTheme.themeSource = s.appearance.theme;
    try {
      if (process.platform === 'win32' || process.platform === 'darwin') app.setLoginItemSettings({ openAtLogin: s.startup.launchAtLogin, args: s.startup.launchAtLogin && s.startup.startMinimized ? ['--hidden'] : [] });
    } catch (e) { log.warn('login item', e); }
    try {
      if (shortcutRegistered) { globalShortcut.unregister(shortcutRegistered); shortcutRegistered = ''; }
      if (s.capture.globalEnabled && s.capture.globalShortcut) {
        const ok = globalShortcut.register(s.capture.globalShortcut, () => { showWindow(); send('ui:command', 'new-task'); });
        if (ok) shortcutRegistered = s.capture.globalShortcut; else log.warn(`global shortcut ${s.capture.globalShortcut} is taken by another app`);
      }
    } catch (e) { log.warn('global shortcut', e); }
    updateTitleBar();
  }
  function updateTitleBar() {
    if (!win || win.isDestroyed() || process.platform !== 'win32') return;
    const dark = nativeTheme.shouldUseDarkColors;
    try { win.setTitleBarOverlay({ color: dark ? DARK_BG : LIGHT_BG, symbolColor: dark ? '#e6e9ee' : '#14181f', height: 44 }); } catch { /* older Windows */ }
  }
  nativeTheme.on('updated', updateTitleBar);

  // ── IPC ───────────────────────────────────────────────────────
  const pick = (opts: Electron.OpenDialogOptions) => (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
  const save = (opts: Electron.SaveDialogOptions) => (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
  const day = () => stamp(Date.now()).slice(0, 8);

  const handlers: ApiHandlers = {
    'app.info': () => ({ version: app.getVersion(), platform: process.platform, dataDir, dbFile, electron: process.versions.electron, schemaVersion: mgr.schemaVersion() }),
    'app.takeRecoveryNotice': () => { const r = recovery; recovery = null; return r; },
    'app.reveal': (what) => {
      const dir = what === 'data' ? dataDir : what === 'logs' ? path.join(dataDir, 'logs') : backupSource.get().folder;
      fs.mkdirSync(dir, { recursive: true });
      void shell.openPath(dir);
    },
    'app.quit': () => { isQuitting = true; app.quit(); },
    'app.testReminder': () => popup.show([{ id: `test-${Date.now()}`, title: 'Test reminder', body: 'This is how reminders will look and sound.', ref: null }], popupOptions()),
    'calendar.range': (from, to) => ({ events: events.occurrences(from, to), tasks: tasks.list({ scope: 'all', dueFrom: from, dueTo: to, includeSubtasks: false }) }),
    'events.get': (id) => events.get(id),
    'events.create': (i) => events.create(i),
    'events.update': (id, p) => events.update(id, p),
    'events.delete': (id) => events.delete(id),
    'events.restore': (id) => events.restore(id),
    'events.conflicts': (q) => events.conflicts(q),
    'projects.list': () => projects.list(),
    'projects.create': (i) => projects.create(i),
    'projects.update': (id, p) => projects.update(id, p),
    'projects.delete': (id) => projects.delete(id),
    'settings.get': () => settings.get(),
    'settings.set': (patch) => { const s = settings.set(patch); applySettings(s); return s; },
    'tasks.list': (f) => tasks.list(f),
    'tasks.get': (id) => tasks.get(id),
    'tasks.create': (i) => tasks.create(i),
    'tasks.update': (id, p) => tasks.update(id, p),
    'tasks.toggle': (id) => tasks.toggle(id),
    'tasks.duplicate': (id) => tasks.duplicate(id),
    'tasks.bulkUpdate': (ids, p) => tasks.bulkUpdate(ids, p),
    'tasks.move': (id, to) => tasks.move(id, to),
    'tasks.archive': (ids, a) => tasks.archive(ids, a),
    'tasks.trash': (ids) => tasks.trash(ids),
    'tasks.restore': (ids) => tasks.restore(ids),
    'tasks.purge': (ids) => tasks.purge(ids),
    'tasks.emptyTrash': () => tasks.emptyTrash(),
    'tasks.counts': () => tasks.counts(),
    'tasks.overview': () => tasks.overview(),
    'categories.list': () => cats.list(),
    'categories.create': (n, c) => cats.create(n, c),
    'categories.update': (id, p) => cats.update(id, p),
    'categories.delete': (id) => cats.delete(id),
    'tags.list': () => cats.tags(),
    'search.query': (q) => search.query(q),
    'reminders.list': (scope) => reminders.list(scope),
    'reminders.ack': (id) => reminders.ack(id),
    'reminders.ackAll': () => reminders.ackAll(),
    'reminders.snooze': (id, m) => reminders.snooze(id, m),
    'backup.status': () => backup.status(),
    'backup.setConfig': (p) => backup.setConfig(p),
    'backup.create': () => backup.createBackup('manual'),
    'backup.list': () => backup.list(),
    'backup.verify': (f) => backup.verify(f),
    'backup.restore': (f) => { const r = backup.restore(f); applySettings(settings.get()); reminders.tick(); return r; },
    'backup.chooseFile': async () => {
      const r = await pick({ title: 'Choose a NEXUS backup', defaultPath: backupSource.get().folder, filters: [{ name: 'NEXUS backup', extensions: ['db'] }], properties: ['openFile'] });
      return r.canceled ? null : r.filePaths[0];
    },
    'backup.chooseFolder': async () => {
      const r = await pick({ title: 'Choose a folder for backups', properties: ['openDirectory', 'createDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    },
    'data.exportJson': async () => {
      const r = await save({ title: 'Export everything (JSON)', defaultPath: `nexus-export-${day()}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      data.exportJson(r.filePath);
      return r.filePath;
    },
    'data.exportCsv': async () => {
      const r = await save({ title: 'Export tasks (CSV)', defaultPath: `nexus-tasks-${day()}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (r.canceled || !r.filePath) return null;
      data.exportCsv(r.filePath);
      return r.filePath;
    },
    'data.importJson': async () => {
      const r = await pick({ title: 'Import a NEXUS export', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
      return r.canceled ? null : data.importJson(r.filePaths[0]);
    },
    'data.importCsv': async () => {
      const r = await pick({ title: 'Import tasks from CSV', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] });
      return r.canceled ? null : data.importCsv(r.filePaths[0]);
    },
    'data.integrityCheck': () => data.integrityCheck(),
  };
  for (const channel of API_CHANNELS) {
    ipcMain.handle(channel, async (e, ...args) => {
      const url = e.senderFrame?.url ?? '';
      if (!url.startsWith('file://') || !url.includes('/renderer/')) throw new Error('Blocked: unexpected sender');
      try {
        return await (handlers[channel as ApiChannel] as (...a: unknown[]) => unknown)(...args);
      } catch (err) {
        log.error(`${channel} failed`, err);
        throw err instanceof Error ? err : new Error(String(err));
      }
    });
  }

  // ── start services ────────────────────────────────────────────
  tasks.purgeOldTrash(30);
  events.purgeOld(30);
  backup.start();
  const s0 = settings.get();
  applySettings(s0);
  createTray(backup);
  keepRunning = () => { try { return settings.get().startup.runInBackground; } catch { return false; } };
  reminders.start();
  powerMonitor.on('resume', () => reminders.tick());
  powerMonitor.on('unlock-screen', () => reminders.tick());

  app.on('before-quit', () => {
    isQuitting = true;
    if (shutdownDone) return;
    shutdownDone = true;
    reminders.stop();
    popup.destroy();
    backup.flushOnExit();
    mgr.checkpointAndClose();
    globalShortcut.unregisterAll();
    log.info('shut down cleanly');
  });
  app.on('second-instance', () => showWindow());

  hardenSession();
  const hidden = process.argv.includes('--hidden') && !!tray;
  createWindow({ hidden });
  if (hidden) log.info('started hidden in the tray');
}

function hardenSession() {
  const ses = session.defaultSession;
  // NEXUS never talks to the network. Anything that isn't a local file is refused.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_d, cb) => cb({ cancel: true }));
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'notifications'));
}

function createWindow(opts: { hidden?: boolean } = {}) {
  const saved = local.get().window;
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: saved?.width ?? 1280, height: saved?.height ?? 820, x: saved?.x, y: saved?.y, minWidth: 920, minHeight: 600,
    show: false, title: 'NEXUS', backgroundColor: dark ? DARK_BG : LIGHT_BG, autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32' ? { titleBarOverlay: { color: dark ? DARK_BG : LIGHT_BG, symbolColor: dark ? '#e6e9ee' : '#14181f', height: 44 } } : {}),
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  Menu.setApplicationMenu(null);
  const w = win;
  if (saved?.maximized) w.maximize();
  void w.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  w.once('ready-to-show', () => { if (!opts.hidden) w.show(); });

  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) void shell.openExternal(url); } });
  w.webContents.on('render-process-gone', (_e, d) => { log.error('renderer gone', d); if (d.reason !== 'clean-exit' && !w.isDestroyed()) w.reload(); });

  let timer: NodeJS.Timeout | null = null;
  const remember = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (w.isDestroyed()) return;
      const max = w.isMaximized();
      const b = max ? local.get().window ?? w.getNormalBounds() : w.getBounds();
      local.set({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: max } });
    }, 400);
  };
  w.on('resize', remember); w.on('move', remember); w.on('maximize', remember); w.on('unmaximize', remember);
  w.on('close', (e) => {
    if (isQuitting) return;
    if (keepRunning() && tray) {
      e.preventDefault();
      w.hide();
      if (!local.get().trayHintShown && Notification.isSupported()) {
        local.set({ trayHintShown: true });
        new Notification({ title: 'NEXUS is still running', body: 'It stays in the system tray so your reminders can reach you. Turn this off in Settings → Startup.' }).show();
      }
    }
  });
  w.on('closed', () => { win = null; });
  if (isDev && process.env.NEXUS_DEVTOOLS) w.webContents.openDevTools({ mode: 'detach' });
}

function createTray(backup: BackupService) {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
    if (img.isEmpty()) return;
    tray = new Tray(img);
    tray.setToolTip('NEXUS');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open NEXUS', click: () => showWindow() },
      { label: 'New task…', click: () => { showWindow(); send('ui:command', 'new-task'); } },
      { type: 'separator' },
      { label: 'Back up now', click: () => { try { backup.createBackup('manual'); } catch (e) { log.error('tray backup', e); } } },
      { type: 'separator' },
      { label: 'Quit NEXUS', click: () => { isQuitting = true; app.quit(); } },
    ]));
    tray.on('click', () => showWindow());
  } catch (e) { log.warn('tray unavailable', e); tray = null; }
}

process.on('uncaughtException', (e) => {
  log.error('uncaught exception', e);
  if (!errorShown) { errorShown = true; dialog.showErrorBox('NEXUS ran into a problem', `Your data is safe — every change is saved as you make it.\n\n${e.message}\n\nIf this keeps happening, the log is in Settings → Data & backups.`); }
});
process.on('unhandledRejection', (e) => log.error('unhandled rejection', e));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(boot).catch((e) => { log.error('boot failed', e); fatal('NEXUS could not start', String(e?.message ?? e)); });
  app.on('window-all-closed', () => { /* with "keep running in the tray" on, the close handler hides the window instead, so this only fires when quitting is intended */ if (isQuitting || !tray || !keepRunning()) app.quit(); });
  app.on('activate', () => showWindow());
}
