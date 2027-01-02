import { BrowserWindow, ipcMain, screen } from 'electron';
import path from 'node:path';

export interface PopupItem { id: string; title: string; body: string; ref: { kind: 'task' | 'event'; id: string } | null }
export interface PopupOptions { dark: boolean; accent: string; seconds: number; sound: boolean; snoozeMinutes: number }
export type PopupAction = 'dismiss' | 'snooze' | 'open' | 'expire' | 'close';

/**
 * A small always-on-top card in the corner of the screen. It never takes focus (so it can't interrupt typing),
 * works while the main window is hidden in the tray, and removes itself after a set time.
 */
export class PopupManager {
  private win: BrowserWindow | null = null;
  private items: PopupItem[] = [];
  private opts: PopupOptions = { dark: true, accent: '#14b8a6', seconds: 12, sound: true, snoozeMinutes: 10 };
  private loaded = false;
  private height = 120;

  constructor(private onAction: (action: PopupAction, item: PopupItem) => void) {
    ipcMain.on('popup:action', (e, action: PopupAction, id: string) => {
      if (!this.fromPopup(e.senderFrame?.url)) return;
      const item = this.items.find((i) => i.id === id);
      if (item) { this.remove(id); this.onAction(action, item); }
    });
    ipcMain.on('popup:resize', (e, h: number) => {
      if (!this.fromPopup(e.senderFrame?.url) || !Number.isFinite(h)) return;
      this.height = Math.max(60, Math.min(700, h));
      this.place();
    });
  }
  private fromPopup = (url?: string) => !!url && url.startsWith('file://') && url.includes('/popup/');

  show(items: PopupItem[], opts: PopupOptions) {
    this.opts = opts;
    const known = new Set(this.items.map((i) => i.id));
    this.items = [...this.items, ...items.filter((i) => !known.has(i.id))].slice(-4); // newest four; older ones stay in Reminders
    this.ensure();
    this.push();
  }
  /** Drop cards for reminders that were handled elsewhere (e.g. dismissed in the main window). */
  prune(stillActive: (id: string) => boolean) {
    const keep = this.items.filter((i) => stillActive(i.id));
    if (keep.length !== this.items.length) { this.items = keep; this.push(); if (!keep.length) this.win?.hide(); }
  }
  private remove(id: string) {
    this.items = this.items.filter((i) => i.id !== id);
    this.push(); // tell the page first, so its cards match, then hide when nothing is left
    if (!this.items.length) this.win?.hide();
  }
  private ensure() {
    if (this.win && !this.win.isDestroyed()) return;
    this.loaded = false;
    this.win = new BrowserWindow({
      width: 392, height: this.height, show: false, frame: false, transparent: true, resizable: false, movable: false, hasShadow: false,
      skipTaskbar: true, focusable: false, alwaysOnTop: true, fullscreenable: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, '..', 'preload', 'popup-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
    });
    this.win.setAlwaysOnTop(true, 'screen-saver'); // above full-screen apps too
    this.win.webContents.once('did-finish-load', () => { this.loaded = true; this.push(); });
    this.win.on('closed', () => { this.win = null; this.loaded = false; });
    void this.win.loadFile(path.join(__dirname, '..', 'popup', 'popup.html'));
  }
  private push() {
    if (!this.win || this.win.isDestroyed() || !this.loaded) return;
    this.win.webContents.send('popup:update', { items: this.items.map(({ id, title, body }) => ({ id, title, body })), ...this.opts });
    this.place(); // show immediately at the last known height; the page then reports its exact height
  }
  private place() {
    if (!this.win || this.win.isDestroyed() || !this.items.length) return;
    const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea; // appears where you're working
    const w = 392, h = this.height;
    this.win.setBounds({ x: wa.x + wa.width - w - 8, y: wa.y + wa.height - h - 8, width: w, height: h });
    if (!this.win.isVisible()) this.win.showInactive();
  }
  destroy() { try { this.win?.destroy(); } catch { /* already gone */ } this.win = null; }
}
