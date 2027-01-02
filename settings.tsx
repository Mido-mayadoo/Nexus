import { useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { ACCENTS, DEFAULT_SETTINGS, SHORTCUT_LABELS } from '../../shared/defaults';
import { fmtTime } from '../../shared/dates';
import type { BackupInfo, ImportResult, ShortcutAction } from '../../shared/types';
import { eventToAccel, isValidAccel } from '../keys';
import { backupStatus, confirmDialog, counts, fail, settings, toast, updateSettings } from '../store';
import { Icon, Kbd, Modal, ago, plural, useData } from '../ui';
import { settingsSection } from './settings-state';

declare const __APP_VERSION__: string;
const SECTIONS: [string, string][] = [['appearance', 'Appearance'], ['general', 'General'], ['notifications', 'Notifications'], ['startup', 'Startup & tray'], ['shortcuts', 'Shortcuts'], ['data', 'Data & backups'], ['about', 'About']];

function Row({ label, desc, children }: { label: string; desc?: string; children: any }) {
  return <div class="set-row"><div><div class="set-label">{label}</div>{desc && <div class="set-desc">{desc}</div>}</div><div class="ctl">{children}</div></div>;
}
function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button class="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}
const sel = (e: Event) => (e.target as HTMLSelectElement).value;

export function SettingsView() {
  const [active, setActive] = useState('appearance');
  const root = useRef<HTMLDivElement>(null);
  const jump = (id: string) => { setActive(id); document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  useEffect(() => {
    const el = document.getElementById('content');
    if (!el) return;
    const onScroll = () => {
      const top = el.getBoundingClientRect().top + 90;
      let cur = SECTIONS[0][0];
      for (const [id] of SECTIONS) { const sec = document.getElementById(`set-${id}`); if (sec && sec.getBoundingClientRect().top <= top) cur = id; }
      setActive(cur);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => { if (settingsSection.value) { const id = settingsSection.value; settingsSection.value = null; setTimeout(() => jump(id), 30); } }, []);
  return (
    <div class="page" ref={root}>
      <div class="settings">
        <nav class="set-nav" aria-label="Settings sections">{SECTIONS.map(([id, label]) => <a key={id} class={active === id ? 'on' : ''} onClick={() => jump(id)}>{label}</a>)}</nav>
        <div>
          <Appearance /><General /><Notifications /><Startup /><Shortcuts /><DataSection /><About />
        </div>
      </div>
    </div>
  );
}

function Appearance() {
  const a = settings.value.appearance;
  const custom = !ACCENTS.some((x) => x.value === a.accent);
  return (
    <section class="set-sec" id="set-appearance">
      <h2>Appearance</h2><p class="lede">Make it yours. Changes apply instantly.</p>
      <Row label="Theme">
        <div class="seg" role="radiogroup" aria-label="Theme">
          {([['system', 'monitor', 'System'], ['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']] as const).map(([v, ic, l]) => (
            <button key={v} class={a.theme === v ? 'on' : ''} role="radio" aria-checked={a.theme === v} onClick={() => void updateSettings({ appearance: { theme: v } })}><Icon name={ic} size={14} />{l}</button>
          ))}
        </div>
      </Row>
      <Row label="Accent colour" desc="Used for highlights, checkmarks and focus.">
        <div class="swatches">
          {ACCENTS.map((c) => <button key={c.value} class={`swatch ${a.accent === c.value ? 'on' : ''}`} style={{ '--c': c.value } as any} title={c.name} aria-label={c.name} onClick={() => void updateSettings({ appearance: { accent: c.value } })} />)}
          <label class={`swatch-custom ${custom ? 'on' : ''}`} title="Custom colour" style={custom ? { background: a.accent, border: '2px solid var(--bg)', outline: `2px solid ${a.accent}` } : undefined}>
            {!custom && <Icon name="plus" size={13} />}
            <input type="color" value={a.accent} aria-label="Custom accent colour" onInput={(e) => void updateSettings({ appearance: { accent: (e.target as HTMLInputElement).value } })} />
          </label>
        </div>
      </Row>
      <Row label="Open to" desc="The page NEXUS shows when it starts.">
        <select class="select" value={a.startView} onChange={(e) => void updateSettings({ appearance: { startView: sel(e) as any } })}>
          <option value="home">Home</option><option value="tasks">Tasks</option><option value="reminders">Reminders</option>
        </select>
      </Row>
      <Row label="Task layout" desc="How task lists are shown by default.">
        <select class="select" value={a.taskLayout} onChange={(e) => void updateSettings({ appearance: { taskLayout: sel(e) as any } })}><option value="list">List</option><option value="board">Board</option></select>
      </Row>
      <Row label="Collapse the sidebar"><Toggle on={a.sidebarCollapsed} label="Collapse the sidebar" onChange={(v) => void updateSettings({ appearance: { sidebarCollapsed: v } })} /></Row>
    </section>
  );
}

function General() {
  const g = settings.value.general;
  const set = (p: Partial<typeof g>) => void updateSettings({ general: p });
  const [name, setName] = useState(settings.value.profile.name);
  return (
    <section class="set-sec" id="set-general">
      <h2>General</h2><p class="lede">How dates and times are shown and entered.</p>
      <Row label="Your name" desc="Used in the greeting on Home. It never leaves this computer.">
        <input class="input" value={name} maxLength={60} placeholder="Name" aria-label="Your name" onInput={(e) => setName((e.target as HTMLInputElement).value)} onBlur={() => void updateSettings({ profile: { name } })} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
      </Row>
      <Row label="Date format" desc="Also used when you type dates like 12/31 in quick add.">
        <select class="select" value={g.dateFormat} onChange={(e) => set({ dateFormat: sel(e) as any })}><option value="MDY">Month / Day (Dec 31)</option><option value="DMY">Day / Month (31 Dec)</option><option value="YMD">Year first (2026-12-31)</option></select>
      </Row>
      <Row label="Time format"><select class="select" value={g.timeFormat} onChange={(e) => set({ timeFormat: sel(e) as any })}><option value="12h">12-hour (5:30 PM)</option><option value="24h">24-hour (17:30)</option></select></Row>
      <Row label="First day of the week"><select class="select" value={g.firstDayOfWeek} onChange={(e) => set({ firstDayOfWeek: +sel(e) as any })}><option value={1}>Monday</option><option value={0}>Sunday</option><option value={6}>Saturday</option></select></Row>
      <Row label="All-day reminders at" desc="Tasks with a date but no time are reminded at this time of day.">
        <input class="input" type="time" value={g.allDayReminderTime} onChange={(e) => (e.target as HTMLInputElement).value && set({ allDayReminderTime: (e.target as HTMLInputElement).value })} />
      </Row>
    </section>
  );
}

function Notifications() {
  const n = settings.value.notifications;
  const set = (p: Partial<typeof n>) => void updateSettings({ notifications: p });
  return (
    <section class="set-sec" id="set-notifications">
      <h2>Notifications</h2><p class="lede">Reminders are saved with your data, so they survive restarts and reach you even while NEXUS is minimized.</p>
      <Row label="Show reminder notifications"><Toggle on={n.enabled} label="Show reminder notifications" onChange={(v) => set({ enabled: v })} /></Row>
      <Row label="Floating reminder popup" desc="A small card in the corner of your screen, even when NEXUS is only in the tray. It never steals focus from what you're typing."><Toggle on={n.popup} label="Floating reminder popup" onChange={(v) => set({ popup: v })} /></Row>
      <Row label="Hide the popup after" desc="Hover over it to keep it open. The reminder stays in Reminders until you dismiss it."><select class="select" value={n.popupSeconds} disabled={!n.popup} onChange={(e) => set({ popupSeconds: +sel(e) })}>{[[0, 'Never (until I close it)'], [5, '5 seconds'], [8, '8 seconds'], [12, '12 seconds'], [20, '20 seconds'], [30, '30 seconds'], [60, '1 minute']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
      <Row label="Play a soft chime" desc="A quiet two-note sound, about half a second."><Toggle on={n.sound} label="Play a soft chime" onChange={(v) => set({ sound: v })} /></Row>
      <Row label="Try it" desc="Shows a sample reminder with your current sound and timing."><button class="btn" onClick={() => void call('app.testReminder').catch(fail)}><Icon name="bell-ring" size={15} />Send a test reminder</button></Row>
      <Row label="Remind me at the start time" desc="Tasks created with a time (like “call Sam 3pm”) get a reminder automatically."><Toggle on={n.autoRemind} label="Remind at start time" onChange={(v) => set({ autoRemind: v })} /></Row>
      <Row label="Keep reminding until I respond" desc="Repeat a reminder you haven’t dismissed or snoozed.">
        <select class="select" value={n.persistentEveryMin} onChange={(e) => set({ persistentEveryMin: +sel(e) })}><option value={0}>Off</option><option value={5}>Every 5 minutes</option><option value={10}>Every 10 minutes</option><option value={15}>Every 15 minutes</option><option value={30}>Every 30 minutes</option></select>
      </Row>
      <Row label="Default snooze"><select class="select" value={n.snoozeMinutes} onChange={(e) => set({ snoozeMinutes: +sel(e) })}>{[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></Row>
    </section>
  );
}

function Startup() {
  const s = settings.value.startup, c = settings.value.capture;
  const win = window.nexus.platform === 'win32';
  return (
    <section class="set-sec" id="set-startup">
      <h2>Startup &amp; tray</h2><p class="lede">NEXUS only runs when you want it to, and does nothing in the background except wait for your next reminder.</p>
      <Row label="Keep running in the tray when I close the window" desc="Needed for reminders to reach you after the window is closed. Quit completely from the tray menu."><Toggle on={s.runInBackground} label="Keep running in the tray" onChange={(v) => void updateSettings({ startup: { runInBackground: v } })} /></Row>
      <Row label="Start NEXUS when I sign in to Windows" desc={win ? undefined : 'Available on Windows.'}><Toggle on={s.launchAtLogin && win} label="Start when I sign in" onChange={(v) => win && void updateSettings({ startup: { launchAtLogin: v } })} /></Row>
      <Row label="Start hidden in the tray" desc="When starting at sign-in, don’t open the window."><Toggle on={s.startMinimized} label="Start hidden in the tray" onChange={(v) => void updateSettings({ startup: { startMinimized: v } })} /></Row>
      <Row label="Global quick-capture shortcut" desc="Press it anywhere to jump straight to adding a task.">
        <Toggle on={c.globalEnabled} label="Enable the global shortcut" onChange={(v) => void updateSettings({ capture: { globalEnabled: v } })} />
        <ShortcutCapture value={c.globalShortcut} onChange={(a) => void updateSettings({ capture: { globalShortcut: a } })} />
      </Row>
    </section>
  );
}

function ShortcutCapture({ value, onChange, onReset }: { value: string; onChange: (a: string) => void; onReset?: () => void }) {
  const [rec, setRec] = useState(false);
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setRec(false); return; }
      const a = eventToAccel(e);
      if (!a) return;
      if (!isValidAccel(a)) { toast('Include Ctrl or Alt so the shortcut never gets in the way of typing.', { tone: 'error' }); return; }
      setRec(false); onChange(a);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [rec]);
  return (
    <>
      <button class={`kbd-btn ${rec ? 'rec' : ''}`} onClick={() => setRec(true)} onBlur={() => setRec(false)} aria-label={`Shortcut ${value}. Click to change`}>{rec ? 'Press keys…' : value}</button>
      {onReset && <button class="iconbtn" title="Reset to default" aria-label="Reset to default" onClick={onReset}><Icon name="rotate-ccw" size={14} /></button>}
    </>
  );
}

function Shortcuts() {
  const sc = settings.value.shortcuts;
  const change = (action: ShortcutAction, accel: string) => {
    const clash = (Object.keys(sc) as ShortcutAction[]).find((a) => a !== action && sc[a].toLowerCase() === accel.toLowerCase());
    if (clash) { toast(`${accel} is already used for “${SHORTCUT_LABELS[clash]}”.`, { tone: 'error' }); return; }
    void updateSettings({ shortcuts: { [action]: accel } as any });
  };
  return (
    <section class="set-sec" id="set-shortcuts">
      <h2>Shortcuts</h2><p class="lede">Click a shortcut, then press the keys you’d like.</p>
      {(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map((a) => (
        <Row key={a} label={SHORTCUT_LABELS[a]}><ShortcutCapture value={sc[a]} onChange={(x) => change(a, x)} onReset={sc[a] !== DEFAULT_SETTINGS.shortcuts[a] ? () => change(a, DEFAULT_SETTINGS.shortcuts[a]) : undefined} /></Row>
      ))}
      <p class="hint" style={{ marginTop: 12 }}>Inside lists: <Kbd keys="↑" /> <Kbd keys="↓" /> move, <Kbd keys="Space" /> completes, <Kbd keys="Enter" /> opens, <Kbd keys="Delete" /> moves to trash.</p>
    </section>
  );
}

// ── data & backups ──────────────────────────────────────────────
const KIND: Record<string, string> = { auto: 'Automatic', manual: 'Manual', 'on-exit': 'On exit', 'pre-migration': 'Before upgrade', 'pre-restore': 'Before restore', 'pre-import': 'Before import' };
const size = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const stamp = (ms: number) => { const g = settings.value.general; const d = new Date(ms); return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${fmtTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, g.timeFormat)}`; };

export async function restoreFlow(file: string) {
  try {
    const v = await call('backup.verify', file);
    if (!v.ok) { toast(`That file can’t be used: ${v.problem}.`, { tone: 'error' }); return; }
    if (v.tooNew) { toast('That backup was made by a newer version of NEXUS. Update NEXUS first.', { tone: 'error' }); return; }
    const now = counts.value.open + counts.value.done;
    const ok = await confirmDialog({
      title: 'Replace your data with this backup?',
      message: `The backup holds ${plural(v.counts.tasks ?? 0, 'task')}${v.counts.categories ? ` and ${plural(v.counts.categories, 'category', 'categories')}` : ''}. You currently have ${plural(now, 'task')}. A safety copy of what you have now is saved first, so you can come back to it from this list.`,
      confirmLabel: 'Restore this backup',
    });
    if (!ok) return;
    await call('backup.restore', file);
    toast('Restored. Your previous data was saved as a safety backup.');
  } catch (e) { fail(e); }
}

function DataSection() {
  const st = backupStatus.value;
  const list = (useData(() => call('backup.list')) ?? []) as BackupInfo[];
  const info = useData(() => call('app.info'));
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportResult | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (!st) return null;
  const c = st.config;
  const never = st.lastBackupAt === null;
  const stale = !never && st.unsavedChanges && Date.now() - st.lastBackupAt! > 3 * 86_400_000;
  const tone = st.lastError ? 'bad' : !c.enabled || never || stale ? 'warn' : '';
  const lead = st.lastError ? 'The last backup failed' : !c.enabled ? 'Automatic backups are off' : never ? 'No backup yet' : st.unsavedChanges ? 'Backups are running' : 'Everything is backed up';
  const meta = st.lastError ?? (never ? 'The first one is created shortly after your next change.' : `Last backup ${ago(st.lastBackupAt!)} · ${plural(st.backupCount, 'copy', 'copies')} kept`);
  const set = (p: Parameters<typeof call<'backup.setConfig'>>[1]) => void call('backup.setConfig', p).catch(fail);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const show = showAll ? list : list.slice(0, 6);
  const importResult = (r: ImportResult | null) => { if (r) setReport(r); };

  return (
    <section class="set-sec" id="set-data">
      <h2>Data &amp; backups</h2>
      <p class="lede">Everything lives in one file on this computer. Nothing is uploaded anywhere, ever.</p>
      <div class="bk-card">
        <div class={`bk-top ${tone}`}>
          <div class="shield"><Icon name={tone === 'bad' ? 'circle-alert' : tone === 'warn' ? 'shield-check' : 'shield-check'} size={22} /></div>
          <div style={{ flex: 1 }}><div class="lead">{lead}</div><div class="meta">{meta}</div></div>
          <button class="btn primary" disabled={busy} onClick={() => void run(async () => { const b = await call('backup.create'); toast(`Backup saved · ${size(b.sizeBytes)}`); })}><Icon name="hard-drive" size={15} />Back up now</button>
        </div>
        <div class="bk-path" title={c.folder}>{`\u200E${c.folder}`}</div>
        <div class="bk-actions">
          <button class="btn sm" onClick={() => void call('backup.chooseFolder').then((f) => { if (f) set({ folder: f }); }).catch(fail)}><Icon name="folder" size={14} />Change folder…</button>
          <button class="btn sm" onClick={() => void call('app.reveal', 'backups')}><Icon name="folder-open" size={14} />Open folder</button>
          <button class="btn sm" onClick={() => void call('backup.chooseFile').then((f) => { if (f) void restoreFlow(f); }).catch(fail)}><Icon name="rotate-ccw" size={14} />Restore from file…</button>
          <button class="btn sm" onClick={() => void call('data.integrityCheck').then((r) => toast(r.message, { tone: r.ok ? 'info' : 'error' })).catch(fail)}><Icon name="shield-check" size={14} />Check data health</button>
        </div>
        {c.mirrorFolder ? (
          <div class="callout good"><Icon name="shield-check" size={18} /><div style={{ flex: 1 }}><b>Second copy</b> is saved to <span class="mono">{c.mirrorFolder}</span>
            {st.mirrorError && <div style={{ color: 'var(--danger)', marginTop: 4 }}>{st.mirrorError}</div>}</div>
            <button class="btn ghost sm" onClick={() => void call('backup.chooseFolder').then((f) => { if (f) set({ mirrorFolder: f }); }).catch(fail)}>Change</button>
            <button class="btn ghost sm" onClick={() => set({ mirrorFolder: '' })}>Remove</button></div>
        ) : (
          <div class="callout"><Icon name="hard-drive" size={18} /><div style={{ flex: 1 }}><b>Protect against a Windows reinstall or a failed drive.</b> Backups in the folder above live on this computer. Add a second location on another drive, a USB stick, or a synced folder such as OneDrive.</div>
            <button class="btn sm" onClick={() => void call('backup.chooseFolder').then((f) => { if (f) set({ mirrorFolder: f }); }).catch(fail)}>Add second location…</button></div>
        )}
      </div>

      <Row label="Automatic backups" desc="Taken in the background after you make changes."><Toggle on={c.enabled} label="Automatic backups" onChange={(v) => set({ enabled: v })} /></Row>
      <Row label="At most every" desc="Backups wait until something has changed."><select class="select" value={c.minIntervalMin} onChange={(e) => set({ minIntervalMin: +sel(e) })}>{[5, 15, 30, 60, 240, 1440].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? 'hour' : m < 1440 ? `${m / 60} hours` : 'day'}</option>)}</select></Row>
      <Row label="Copies to keep" desc="Older automatic backups are removed. Manual backups are never deleted."><select class="select" value={c.keep} onChange={(e) => set({ keep: +sel(e) })}>{[10, 30, 60, 120].map((m) => <option key={m} value={m}>{m}</option>)}</select></Row>
      <Row label="Back up when NEXUS closes"><Toggle on={c.onExit} label="Back up when NEXUS closes" onChange={(v) => set({ onExit: v })} /></Row>

      <div class="sec-label" style={{ marginTop: 26 }}>Your backups <span class="n">{list.length}</span></div>
      {list.length === 0 ? <p class="muted">None yet.</p> : (
        <div class="bk-list">{show.map((b) => (
          <div class="bk-row" key={b.path}>
            <div class="when">{stamp(b.createdAt)}</div><span class="bk-kind">{KIND[b.kind]}</span>{b.location === 'mirror' && <span class="bk-kind">second location</span>}<span class="size">{size(b.sizeBytes)}</span>
            <button class="btn sm" onClick={() => void restoreFlow(b.path)}>Restore</button>
          </div>
        ))}</div>
      )}
      {list.length > 6 && <button class="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${list.length}`}</button>}

      <div class="sec-label" style={{ marginTop: 26 }}>Export &amp; import</div>
      <p class="muted" style={{ marginBottom: 6 }}>Open formats you can keep, edit or move to another computer. Importing only adds — it never overwrites or removes what you have.</p>
      <div class="bk-actions">
        <button class="btn" onClick={() => void call('data.exportJson').then((p) => { if (p) toast('Exported everything'); }).catch(fail)}><Icon name="file-json" size={15} />Export everything (JSON)</button>
        <button class="btn" onClick={() => void call('data.exportCsv').then((p) => { if (p) toast('Exported tasks'); }).catch(fail)}><Icon name="file-spreadsheet" size={15} />Export tasks (CSV)</button>
        <button class="btn" disabled={busy} onClick={() => void run(async () => importResult(await call('data.importJson')))}><Icon name="upload" size={15} />Import JSON…</button>
        <button class="btn" disabled={busy} onClick={() => void run(async () => importResult(await call('data.importCsv')))}><Icon name="upload" size={15} />Import CSV…</button>
      </div>
      <p class="hint" style={{ marginTop: 10 }}>Data file: <span class="mono">{info?.dbFile}</span></p>
      {report && (
        <Modal title="Import finished" onClose={() => setReport(null)} footer={<button class="btn primary" onClick={() => setReport(null)}>Done</button>}>
          <p>{Object.entries(report.inserted).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'Nothing new to add'}{report.skipped ? ` · ${report.skipped} already here or skipped` : ''}.</p>
          {report.safetyBackup && <p style={{ marginTop: 8 }}>A safety backup was taken first.</p>}
        </Modal>
      )}
    </section>
  );
}

function About() {
  const info = useData(() => call('app.info'));
  return (
    <section class="set-sec" id="set-about">
      <h2>About</h2>
      <Row label="NEXUS" desc={`Version ${__APP_VERSION__}${info ? ` · Electron ${info.electron} · data format ${info.schemaVersion}` : ''}`}><span /></Row>
      <Row label="Privacy" desc="No accounts, no analytics, no network access. The app blocks every web request, so your tasks cannot leave this computer."><span class="chip"><Icon name="lock" size={12} />Local only</span></Row>
      <Row label="Data folder" desc={info?.dataDir}><button class="btn sm" onClick={() => void call('app.reveal', 'data')}><Icon name="folder-open" size={14} />Show</button></Row>
      <Row label="Diagnostics log" desc="Useful if something ever misbehaves. It never contains your task text."><button class="btn sm" onClick={() => void call('app.reveal', 'logs')}><Icon name="folder-open" size={14} />Show</button></Row>
      <Row label="Quit NEXUS completely" desc="Stops reminders until you start it again."><button class="btn sm danger" onClick={() => void call('app.quit')}><Icon name="power" size={14} />Quit</button></Row>
    </section>
  );
}
