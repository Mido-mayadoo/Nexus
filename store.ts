import { batch, computed, signal } from '@preact/signals';
import { call, onEvent } from './api';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { relDay, todayStr } from '../shared/dates';
import { parseQuickAdd, type QuickAddContext } from '../shared/parser';
import { chime } from '../shared/chime';
import type { BackupStatus, Category, DeepPartial, Priority, Project, ReminderView, Settings, Tag, Task, TaskCounts, TaskInput, TaskScope, ViewId } from '../shared/types';

export type Smart = 'all' | 'today' | 'week' | 'done' | 'archived' | 'trash';
export interface Route { view: ViewId; smart?: Smart; categoryId?: string; projectId?: string; tag?: string }

export const settings = signal<Settings>(DEFAULT_SETTINGS);
export const categories = signal<Category[]>([]);
export const tags = signal<Tag[]>([]);
export const projects = signal<Project[]>([]);
export const eventModal = signal<null | { id?: string; date?: string; time?: string }>(null);
export const projectModal = signal<null | { project?: Project; then?: (p: Project) => void }>(null);
export const openEvent = (id: string) => { eventModal.value = { id }; };
export const newEvent = (date?: string, time?: string) => { eventModal.value = { date, time }; };
export const counts = signal<TaskCounts>({ today: 0, overdue: 0, open: 0, week: 0, done: 0, archived: 0, trash: 0 });
export const attention = signal<ReminderView[]>([]);
export const backupStatus = signal<BackupStatus | null>(null);
export const dataVersion = signal(0);
export const ready = signal(false);
export const route = signal<Route>({ view: 'home' });
export const inspectorId = signal<string | null>(null);
export const palette = signal<null | { mode: 'all' | 'task' }>(null);
export const banners = signal<ReminderView[]>([]);
export const clock = signal(Date.now());
export const today = computed(() => todayStr(clock.value));

export const go = (r: Route) => { route.value = r; };
export const openTask = (id: string) => { inspectorId.value = id; };

// ── toasts & confirm ────────────────────────────────────────────
export interface Toast { id: number; message: string; tone?: 'info' | 'error'; action?: { label: string; run: () => void | Promise<void> } }
export const toasts = signal<Toast[]>([]);
let toastId = 0;
export function toast(message: string, opts: { tone?: 'info' | 'error'; action?: Toast['action'] } = {}) {
  const id = ++toastId;
  toasts.value = [...toasts.value.slice(-1), { id, message, ...opts }];
  setTimeout(() => { toasts.value = toasts.value.filter((t) => t.id !== id); }, opts.action ? 8000 : opts.tone === 'error' ? 7000 : 4000);
}
export const dismissToast = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };
export const fail = (e: unknown) => toast((e as Error)?.message ?? String(e), { tone: 'error' });

export interface ConfirmOpts { title: string; message: string; confirmLabel?: string; danger?: boolean }
export const confirmState = signal<null | (ConfirmOpts & { resolve: (ok: boolean) => void })>(null);
export const confirmDialog = (o: ConfirmOpts) => new Promise<boolean>((resolve) => { confirmState.value = { ...o, resolve }; });

// ── theme ───────────────────────────────────────────────────────
const inkFor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#08130f' : '#ffffff';
};
export function applyAppearance() {
  const s = settings.value.appearance;
  const dark = s.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : s.theme === 'dark';
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.setProperty('--accent', s.accent);
  root.style.setProperty('--accent-ink', inkFor(s.accent));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyAppearance);

export async function updateSettings(patch: DeepPartial<Settings>) {
  const next = structuredClone(settings.value) as any;
  for (const [k, v] of Object.entries(patch)) next[k] = { ...next[k], ...(v as object) };
  settings.value = next; // optimistic, so toggles feel instant
  applyAppearance();
  try { settings.value = await call('settings.set', patch); applyAppearance(); } catch (e) { fail(e); settings.value = await call('settings.get'); applyAppearance(); }
}

// ── loading ─────────────────────────────────────────────────────
export async function refreshMeta() {
  try {
    const [c, t, n, a, pr] = await Promise.all([call('categories.list'), call('tags.list'), call('tasks.counts'), call('reminders.list', 'attention'), call('projects.list')]);
    batch(() => { categories.value = c; tags.value = t; counts.value = n; attention.value = a; projects.value = pr; });
  } catch (e) { fail(e); }
}
let pendingBump: ReturnType<typeof setTimeout> | null = null;
const bump = () => {
  if (pendingBump) return;
  pendingBump = setTimeout(() => { pendingBump = null; dataVersion.value++; void refreshMeta(); }, 30);
};

export async function startStore() {
  settings.value = await call('settings.get');
  applyAppearance();
  const startView = settings.value.appearance.startView;
  route.value = { view: startView, smart: startView === 'tasks' ? 'all' : undefined };
  await refreshMeta();
  backupStatus.value = await call('backup.status');
  ready.value = true;
  onEvent('data:changed', (domains: string[]) => {
    if (domains.includes('settings') || domains.includes('*')) void call('settings.get').then((s) => { settings.value = s; applyAppearance(); });
    bump();
  });
  onEvent('backup:updated', (s) => { backupStatus.value = s; });
  onEvent('reminder:fired', (list: ReminderView[]) => {
    banners.value = [...banners.value, ...list].slice(-3);
    if (document.hasFocus() && settings.value.notifications.sound && settings.value.notifications.enabled) chime(); // the floating popup chimes when the window isn't focused
    bump();
  });
  onEvent('ui:command', (cmd: string) => {
    if (cmd === 'new-task') palette.value = { mode: 'task' };
    else if (cmd === 'palette') palette.value = { mode: 'all' };
    else if (cmd.startsWith('navigate:')) go({ view: cmd.slice(9) as ViewId });
    else if (cmd.startsWith('open-task:')) openTask(cmd.slice(10));
    else if (cmd.startsWith('open-event:')) openEvent(cmd.slice(11));
  });
  setInterval(() => { clock.value = Date.now(); }, 20_000);
}

// ── shared actions ──────────────────────────────────────────────
export function parseContext(): QuickAddContext {
  const g = settings.value.general;
  return { now: Date.now(), categories: categories.value, projects: projects.value, dateOrder: g.dateFormat, timeFormat: g.timeFormat };
}

/** Creates a task from free text ("Call Anna tomorrow 5pm !high #family"). Returns null for empty input. */
export async function quickAdd(text: string, extra: Partial<TaskInput> = {}): Promise<Task | null> {
  const p = parseQuickAdd(text, parseContext());
  if (!p.title.trim()) return null;
  const input: TaskInput = {
    title: p.title, dueDate: p.dueDate, startTime: p.startTime, endTime: p.endTime, priority: (p.priority ?? 0) as Priority,
    tags: p.tags, categoryId: p.categoryId, projectId: p.projectId, estimateMin: p.estimateMin, recurrence: p.recurrence,
    reminderOffsets: p.startTime && settings.value.notifications.autoRemind ? [0] : [],
    ...extra,
  };
  try {
    const t = await call('tasks.create', input);
    const when = t.dueDate ? ` · ${relDay(t.dueDate, today.value, settings.value.general.dateFormat)}` : '';
    toast(`Added “${t.title}”${when}`, { action: { label: 'Open', run: () => openTask(t.id) } });
    return t;
  } catch (e) { fail(e); return null; }
}

export async function toggleTask(t: Task) {
  const rule = t.recurrence;
  try {
    const r = await call('tasks.toggle', t.id);
    if (r.task.status === 'done') {
      const next = r.next ? ` · next ${relDay(r.next.dueDate ?? today.value, today.value, settings.value.general.dateFormat)}` : '';
      toast(`Completed “${t.title}”${next}`, {
        action: { label: 'Undo', run: async () => {
          await call('tasks.update', t.id, { status: 'todo', ...(rule ? { recurrence: rule } : {}) });
          if (r.next) { await call('tasks.trash', [r.next.id]); await call('tasks.purge', [r.next.id]); }
        } },
      });
    }
  } catch (e) { fail(e); }
}
export async function trashTasks(ids: string[]) {
  try {
    const n = await call('tasks.trash', ids);
    if (inspectorId.value && ids.includes(inspectorId.value)) inspectorId.value = null;
    toast(n === 1 ? 'Moved to trash' : `Moved ${n} tasks to trash`, { action: { label: 'Undo', run: () => call('tasks.restore', ids).then(() => undefined) } });
  } catch (e) { fail(e); }
}
export async function archiveTasks(ids: string[], archived: boolean) {
  try {
    await call('tasks.archive', ids, archived);
    toast(archived ? `Archived ${ids.length}` : `Moved ${ids.length} back`, { action: { label: 'Undo', run: () => call('tasks.archive', ids, !archived).then(() => undefined) } });
  } catch (e) { fail(e); }
}
export const scopeOf = (s: Smart | undefined): TaskScope => (s === 'done' ? 'done' : s === 'archived' ? 'archived' : s === 'trash' ? 'trash' : 'open');
