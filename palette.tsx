import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { call } from './api';
import { fmtTime } from '../shared/dates';
import { parseQuickAdd } from '../shared/parser';
import type { CalendarEvent, Category, SearchResults, Tag, Task } from '../shared/types';
import { dueInfo } from './components/task';
import { go, newEvent, openEvent, palette, parseContext, openTask, projectModal, quickAdd, settings, toast, fail, updateSettings } from './store';
import { settingsSection } from './views/settings-state';
import { Icon, Kbd } from './ui';

type Item =
  | { kind: 'action'; id: string; label: string; icon: string; hint?: string; run: () => void; idx?: number[] }
  | { kind: 'task'; task: Task }
  | { kind: 'event'; ev: CalendarEvent }
  | { kind: 'category'; cat: Category }
  | { kind: 'tag'; tag: Tag }
  | { kind: 'create' };

const goTasks = (smart: 'all' | 'today' | 'week' | 'done' | 'archived' | 'trash') => () => go({ view: 'tasks', smart });
function actions(): Omit<Extract<Item, { kind: 'action' }>, 'kind' | 'idx'>[] {
  const sc = settings.value.shortcuts;
  const dark = document.documentElement.dataset.theme === 'dark';
  return [
    { id: 'new-task', label: 'New task', icon: 'plus', hint: sc.newTask, run: () => { palette.value = { mode: 'task' }; } },
    { id: 'new-event', label: 'New event', icon: 'calendar-plus', run: () => newEvent() },
    { id: 'new-project', label: 'New project', icon: 'layers', run: () => { projectModal.value = {}; } },
    { id: 'calendar', label: 'Go to Calendar', icon: 'calendar-days', hint: sc.goCalendar, run: () => go({ view: 'calendar' }) },
    { id: 'projects', label: 'Go to Projects', icon: 'layers', run: () => go({ view: 'projects' }) },
    { id: 'home', label: 'Go to Home', icon: 'house', hint: sc.goHome, run: () => go({ view: 'home' }) },
    { id: 'today', label: 'Go to Today', icon: 'calendar', run: goTasks('today') },
    { id: 'week', label: 'Go to Next 7 days', icon: 'calendar-days', run: goTasks('week') },
    { id: 'all', label: 'Go to All tasks', icon: 'list-todo', hint: sc.goTasks, run: goTasks('all') },
    { id: 'done', label: 'Go to Completed', icon: 'circle-check', run: goTasks('done') },
    { id: 'reminders', label: 'Go to Reminders', icon: 'bell', hint: sc.goReminders, run: () => go({ view: 'reminders' }) },
    { id: 'trash', label: 'Go to Trash', icon: 'trash-2', run: goTasks('trash') },
    { id: 'archive', label: 'Go to Archive', icon: 'archive', run: goTasks('archived') },
    { id: 'settings', label: 'Open Settings', icon: 'settings', hint: sc.goSettings, run: () => go({ view: 'settings' }) },
    { id: 'theme', label: dark ? 'Switch to light theme' : 'Switch to dark theme', icon: dark ? 'sun' : 'moon', hint: sc.toggleTheme, run: () => void updateSettings({ appearance: { theme: dark ? 'light' : 'dark' } }) },
    { id: 'sidebar', label: 'Collapse or expand sidebar', icon: 'panel-left', hint: sc.toggleSidebar, run: () => void updateSettings({ appearance: { sidebarCollapsed: !settings.value.appearance.sidebarCollapsed } }) },
    { id: 'backup', label: 'Back up now', icon: 'shield-check', run: () => void call('backup.create').then(() => toast('Backup saved')).catch(fail) },
    { id: 'restore', label: 'Restore from a backup…', icon: 'rotate-ccw', run: () => { settingsSection.value = 'data'; go({ view: 'settings' }); } },
    { id: 'export', label: 'Export everything…', icon: 'download', run: () => void call('data.exportJson').then((p) => { if (p) toast('Exported'); }).catch(fail) },
    { id: 'backups-folder', label: 'Open backups folder', icon: 'folder-open', run: () => void call('app.reveal', 'backups') },
  ];
}

function fuzzy(text: string, q: string): { score: number; idx: number[] } | null {
  const t = text.toLowerCase(), s = q.toLowerCase();
  let at = 0, prev = -2, score = 0;
  const idx: number[] = [];
  for (const ch of s) {
    const f = t.indexOf(ch, at);
    if (f < 0) return null;
    idx.push(f);
    score += (f === prev + 1 ? 3 : 1) + (f === 0 || ' -_/'.includes(t[f - 1]) ? 4 : 0);
    prev = f; at = f + 1;
  }
  return { score: score - (t.length - s.length) * 0.05, idx };
}
function Hl({ text, q, idx }: { text: string; q?: string; idx?: number[] }) {
  if (idx?.length) {
    const set = new Set(idx);
    return <>{[...text].map((c, i) => (set.has(i) ? <mark key={i}>{c}</mark> : c))}</>;
  }
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0 || !q) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}
const KIND_ICON: Record<string, string> = { project: 'layers', date: 'calendar', time: 'clock', priority: 'flag', tag: 'tag', category: 'folder', estimate: 'hourglass', repeat: 'repeat' };

export function Palette() {
  const mode = palette.value!.mode;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [hits, setHits] = useState<SearchResults | null>(null);
  const [due, setDue] = useState<Task[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = () => { palette.value = null; };
  useLayoutEffect(() => { input.current?.focus(); }, [mode]); // synchronous, so typing right after opening is never lost
  useEffect(() => { void call('tasks.list', { scope: 'open', due: 'now', sort: 'due', limit: 5 }).then(setDue).catch(() => undefined); }, []);

  const isCmd = q.startsWith('>');
  const query = (isCmd ? q.slice(1) : q).trim();
  useEffect(() => {
    if (mode === 'task' || isCmd || !query) { setHits(null); return; }
    const h = setTimeout(() => { void call('search.query', query).then(setHits).catch(() => undefined); }, 60);
    return () => clearTimeout(h);
  }, [query, mode, isCmd]);

  const parsed = useMemo(() => (q.trim() && !isCmd ? parseQuickAdd(q, parseContext()) : null), [q, isCmd]);

  const groups = useMemo(() => {
    const out: { label: string; items: Item[] }[] = [];
    if (mode === 'task') return out;
    const acts = actions();
    const matched = query
      ? acts.map((a) => ({ a, f: fuzzy(a.label, query) })).filter((x) => x.f).sort((x, y) => y.f!.score - x.f!.score).map((x): Item => ({ kind: 'action', ...x.a, idx: x.f!.idx }))
      : acts.slice(0, 7).map((a): Item => ({ kind: 'action', ...a }));
    const strong = query && acts.some((a) => a.label.toLowerCase().startsWith(query.toLowerCase()));
    if (!query) {
      if (due.length) out.push({ label: 'Due today and overdue', items: due.map((task): Item => ({ kind: 'task', task })) });
      out.push({ label: 'Actions', items: matched });
      return out;
    }
    const actionGroup = { label: isCmd ? 'Commands' : 'Actions', items: matched.slice(0, isCmd ? 12 : 4) };
    const taskGroup = { label: 'Tasks', items: (hits?.tasks ?? []).map((task): Item => ({ kind: 'task', task })) };
    const evGroup = { label: 'Events', items: (hits?.events ?? []).map((ev): Item => ({ kind: 'event', ev })) };
    const other = { label: 'Jump to', items: [...(hits?.categories ?? []).map((cat): Item => ({ kind: 'category', cat })), ...(hits?.tags ?? []).map((tag): Item => ({ kind: 'tag', tag }))] };
    const ordered = isCmd ? [actionGroup] : strong ? [actionGroup, taskGroup, evGroup, other] : [taskGroup, evGroup, actionGroup, other];
    for (const g of ordered) if (g.items.length) out.push(g);
    if (!isCmd) out.push({ label: 'Create', items: [{ kind: 'create' }] });
    return out;
  }, [mode, query, isCmd, hits, due, settings.value.shortcuts]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  useEffect(() => { setSel(0); }, [query, mode, hits]);
  useEffect(() => { list.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }, [sel, flat]);

  const create = async (keepOpen: boolean) => {
    if (!q.trim() || isCmd) return;
    const t = await quickAdd(q);
    if (!t) return;
    if (keepOpen) { setQ(''); input.current?.focus(); } else close();
  };
  const run = (it: Item | undefined) => {
    if (!it) return;
    if (it.kind === 'create') { void create(false); return; }
    close();
    if (it.kind === 'action') it.run();
    else if (it.kind === 'task') openTask(it.task.id);
    else if (it.kind === 'event') openEvent(it.ev.id);
    else if (it.kind === 'category') go({ view: 'tasks', smart: 'all', categoryId: it.cat.id });
    else go({ view: 'tasks', smart: 'all', tag: it.tag.name });
  };
  const onKey = (e: KeyboardEvent) => {
    const n = flat.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (n ? (s + 1) % n : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (n ? (s - 1 + n) % n : 0)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (mode === 'task' || e.ctrlKey || e.metaKey) void create(mode === 'task' && e.shiftKey);
      else run(flat[sel]);
    } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Backspace' && !q && mode === 'task') palette.value = { mode: 'all' };
  };

  const chips = parsed?.chips ?? [];
  const CreateChips = () => (chips.length ? <div class="parse-chips">{chips.map((c, i) => <span key={i} class={`pchip k-${c.kind}`}><Icon name={KIND_ICON[c.kind]} size={12} />{c.label}</span>)}</div> : null);
  let n = -1;
  return (
    <div class="scrim palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <div class="pal-input">
          <Icon name={mode === 'task' ? 'plus' : 'search'} size={18} />
          {mode === 'task' && <span class="pal-mode">New task</span>}
          <input ref={input} value={q} spellcheck={false} autocomplete="off" aria-label="Search or type a command"
            placeholder={mode === 'task' ? 'Call Anna tomorrow 5pm !high #family ~30m' : 'Search tasks, jump anywhere, or type to add a task'}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
          <Kbd keys="Esc" />
        </div>
        <div class="pal-list" ref={list}>
          {mode === 'task' && (
            <div class="pal-item pal-create sel" style={{ marginTop: 4 }}>
              <span class="pal-ico"><Icon name="corner-down-left" /></span>
              <div class="col-l">
                <span class="pal-label" style={{ whiteSpace: 'normal' }}>{parsed ? <>Add <b>{parsed.title}</b></> : <span class="faint">Describe the task in your own words. Dates, times, priority and tags are picked up as you type.</span>}</span>
                <CreateChips />
              </div>
            </div>
          )}
          {mode === 'task' && !q && (
            <div class="pal-group" style={{ lineHeight: 1.7 }}>
              <div><span class="pchip" style={{ marginRight: 6 }}>tomorrow 5pm</span>date and time</div>
              <div><span class="pchip k-priority" style={{ marginRight: 6 }}>!high</span><span class="pchip k-priority" style={{ marginRight: 6 }}>!urgent</span>priority</div>
              <div><span class="pchip k-tag" style={{ marginRight: 6 }}>#family</span><span class="pchip k-tag" style={{ marginRight: 6 }}>@Work</span><span class="pchip k-tag" style={{ marginRight: 6 }}>~30m</span>tag, category, estimate</div>
              <div><span class="pchip k-repeat" style={{ marginRight: 6 }}>every mon, wed</span>repeats</div>
            </div>
          )}
          {groups.map((g) => (
            <div key={g.label}>
              <div class="pal-group">{g.label}</div>
              {g.items.map((it) => {
                n++;
                const i = n;
                const on = i === sel;
                const common = { class: `pal-item ${on ? 'sel' : ''}`, onMouseMove: () => on || setSel(i), onClick: () => run(it) };
                if (it.kind === 'action') return (
                  <button key={it.id} {...common}><span class="pal-ico"><Icon name={it.icon} /></span><span class="pal-label"><Hl text={it.label} idx={it.idx} /></span>{it.hint && <span class="pal-hint"><Kbd keys={it.hint} /></span>}</button>
                );
                if (it.kind === 'task') {
                  const d = dueInfo(it.task);
                  return (
                    <button key={it.task.id} {...common}>
                      <span class="pal-ico"><Icon name={it.task.status === 'done' ? 'circle-check' : 'circle'} /></span>
                      <span class="pal-label" style={it.task.status === 'done' ? { opacity: 0.6 } : undefined}><Hl text={it.task.title} q={query} /></span>
                      <span class="pal-hint">{d && <span class={`m due ${d.tone}`}>{d.text}{it.task.startTime ? `, ${fmtTime(it.task.startTime, settings.value.general.timeFormat)}` : ''}</span>}{on && <Kbd keys="↵" />}</span>
                    </button>
                  );
                }
                if (it.kind === 'event') return (
                  <button key={it.ev.id} {...common}><span class="pal-ico"><Icon name="calendar" /></span><span class="pal-label"><Hl text={it.ev.title} q={query} /></span><span class="pal-hint">{it.ev.startDate}{it.ev.startTime ? ` · ${fmtTime(it.ev.startTime, settings.value.general.timeFormat)}` : ''}</span></button>
                );
                if (it.kind === 'category') return (
                  <button key={it.cat.id} {...common}><span class="pal-ico"><i class="cat-dot" style={{ background: it.cat.color, margin: 0 }} /></span><span class="pal-label"><Hl text={it.cat.name} q={query} /></span><span class="pal-hint">Category · {it.cat.taskCount} open</span></button>
                );
                if (it.kind === 'tag') return (
                  <button key={it.tag.id} {...common}><span class="pal-ico"><Icon name="tag" /></span><span class="pal-label"><Hl text={`#${it.tag.name}`} q={query} /></span><span class="pal-hint">Tag · {it.tag.taskCount} open</span></button>
                );
                return (
                  <button key="create" {...common} class={`pal-item pal-create ${on ? 'sel' : ''}`}>
                    <span class="pal-ico"><Icon name="plus" /></span>
                    <div class="col-l"><span class="pal-label" style={{ whiteSpace: 'normal' }}>Create task <b>“{parsed?.title}”</b></span><CreateChips /></div>
                    <span class="pal-hint"><Kbd keys="Ctrl" /><Kbd keys="↵" /></span>
                  </button>
                );
              })}
            </div>
          ))}
          {mode === 'all' && query && !flat.length && <div class="pal-empty">Nothing found.</div>}
        </div>
        <div class="pal-foot">
          {mode === 'task'
            ? <><span><Kbd keys="↵" /> add task</span><span><Kbd keys="Shift" /><Kbd keys="↵" /> add and keep going</span><span><Kbd keys="Esc" /> cancel</span></>
            : <><span><Kbd keys="↑" /><Kbd keys="↓" /> move</span><span><Kbd keys="↵" /> open</span><span><Kbd keys="Ctrl" /><Kbd keys="↵" /> create task</span><span><Kbd keys=">" /> commands</span></>}
        </div>
      </div>
    </div>
  );
}
