import { signal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { addDays, diffDays, relDay, weekdayOf, WEEKDAYS_SHORT } from '../../shared/dates';
import { parseQuickAdd } from '../../shared/parser';
import { PRIORITY_LABEL, STATUS_LABEL, type Task, type TaskFilter, type TaskSort, type TaskStatus } from '../../shared/types';
import { catOf, TaskMeta, TaskRow, type DndApi } from '../components/task';
import { ProjectBar, DeadlineText } from './projects';
import { archiveTasks, categories, confirmDialog, projectModal, projects, counts, fail, openTask, parseContext, quickAdd, route, scopeOf, settings, tags, toast, today, toggleTask, trashTasks, updateSettings, type Route } from '../store';
import { Check, Icon, MenuItem, Modal, Popover, plural, useData } from '../ui';

type Group = 'none' | 'due' | 'priority' | 'category';
const sortBy = signal<TaskSort>('manual');
const groupBy = signal<Group>('due');
const query = signal('');
const filterPrio = signal<number[]>([]);

const SORTS: [TaskSort, string][] = [['manual', 'Manual order'], ['due', 'Due date'], ['priority', 'Priority'], ['created', 'Newest first'], ['title', 'Title A–Z']];
const GROUPS: [Group, string][] = [['none', 'No grouping'], ['due', 'Due date'], ['priority', 'Priority'], ['category', 'Category']];
const SMART_TITLE: Record<string, string> = { all: 'All tasks', today: 'Today', week: 'Next 7 days', done: 'Completed', archived: 'Archive', trash: 'Trash' };

export function routeTitle(r: Route): string {
  if (r.projectId) return projects.value.find((p) => p.id === r.projectId)?.name ?? 'Project';
  if (r.categoryId) return catOf(r.categoryId)?.name ?? 'Category';
  if (r.tag) return `#${r.tag}`;
  return SMART_TITLE[r.smart ?? 'all'];
}
function baseFilter(r: Route): TaskFilter {
  const f: TaskFilter = { scope: scopeOf(r.smart) };
  if (r.smart === 'today') f.due = 'now';
  if (r.smart === 'week') f.due = 'week';
  if (r.categoryId) f.categoryId = r.categoryId;
  if (r.projectId) f.projectId = r.projectId;
  if (r.tag) f.tag = r.tag;
  return f;
}

interface Section { key: string; label: string; tone?: 'overdue'; tasks: Task[] }
function groupTasks(list: Task[], by: Group): Section[] {
  if (by === 'none') return [{ key: 'all', label: '', tasks: list }];
  const td = today.value;
  const map = new Map<string, { order: number; label: string; tone?: 'overdue'; tasks: Task[] }>();
  const put = (key: string, order: number, label: string, t: Task, tone?: 'overdue') => { if (!map.has(key)) map.set(key, { order, label, tone, tasks: [] }); map.get(key)!.tasks.push(t); };
  for (const t of list) {
    if (by === 'due') {
      if (!t.dueDate) put('none', 100, 'No date', t);
      else {
        const d = diffDays(t.dueDate, td);
        if (d < 0) put('overdue', 0, 'Overdue', t, 'overdue');
        else if (d === 0) put('today', 1, 'Today', t);
        else if (d === 1) put('tomorrow', 2, 'Tomorrow', t);
        else if (d < 7) put(t.dueDate, 2 + d, `${WEEKDAYS_SHORT[weekdayOf(t.dueDate)]}, ${relDay(t.dueDate, '1900-01-01', settings.value.general.dateFormat).replace(/, \d{4}$/, '')}`, t);
        else put('later', 50, 'Later', t);
      }
    } else if (by === 'priority') put(`p${t.priority}`, 4 - t.priority, t.priority ? PRIORITY_LABEL[t.priority] : 'No priority', t);
    else { const c = catOf(t.categoryId); put(c?.id ?? 'none', c ? categories.value.indexOf(c) : 999, c?.name ?? 'No category', t); }
  }
  return [...map.entries()].sort((a, b) => a[1].order - b[1].order).map(([key, g]) => ({ key, label: g.label, tone: g.tone, tasks: g.tasks }));
}

// ── drag and drop (shared by list and board) ─────────────────────
function useDnd(onDrop: (id: string, target: Task, pos: 'before' | 'after') => void): DndApi {
  const [over, setOver] = useState<DndApi['over']>(null);
  const dragging = useRef<string | null>(null);
  return {
    over,
    start: (e, t) => { dragging.current = t.id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', t.id); },
    hover: (e, t) => {
      if (!dragging.current || dragging.current === t.id) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const pos = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
      if (over?.id !== t.id || over.pos !== pos) setOver({ id: t.id, pos });
    },
    drop: (e, t) => { e.preventDefault(); const id = dragging.current; setOver(null); dragging.current = null; if (id && id !== t.id) onDrop(id, t, over?.id === t.id ? over.pos : 'after'); },
    end: () => { dragging.current = null; setOver(null); },
  };
}

export function QuickAdd({ extra, placeholder, status }: { extra?: () => Partial<Parameters<typeof quickAdd>[1]>; placeholder?: string; status?: TaskStatus }) {
  const [v, setV] = useState('');
  const parsed = v.trim() ? parseQuickAdd(v, parseContext()) : null;
  const submit = async () => {
    const text = v;
    if (!text.trim()) return;
    setV('');
    const t = await quickAdd(text, { ...(extra?.() ?? {}), ...(status ? { status } : {}) });
    if (!t) setV(text);
  };
  return (
    <div class="qa">
      <div class="qa-box">
        <Icon name="plus" size={17} />
        <input value={v} aria-label="Add a task" placeholder={placeholder ?? 'Add a task — try “Call Anna tomorrow 5pm !high #family”'} onInput={(e) => setV((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }} />
        {v && <span class="kbd">↵</span>}
      </div>
      {parsed && parsed.chips.length > 0 && <div class="parse-chips">{parsed.chips.map((c, i) => <span key={i} class={`pchip k-${c.kind}`}>{c.label}</span>)}</div>}
    </div>
  );
}

export function TasksView() {
  const r = route.value;
  const layout = settings.value.appearance.taskLayout;
  const smart = r.smart ?? 'all';
  const isTrash = smart === 'trash', isArchive = smart === 'archived';
  const q = query.value;
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const routeKey = `${smart}|${r.categoryId ?? ''}|${r.projectId ?? ''}|${r.tag ?? ''}`;
  const project = r.projectId ? projects.value.find((p) => p.id === r.projectId) : undefined;
  useEffect(() => { query.value = ''; setSelected(new Set()); setSelecting(false); filterPrio.value = []; }, [routeKey]);

  const filter: TaskFilter = { ...baseFilter(r), q: q || undefined, priority: filterPrio.value.length ? filterPrio.value : undefined, sort: sortBy.value };
  if (layout === 'board' && !isTrash && !isArchive) { filter.scope = 'all'; filter.due = undefined; filter.sort = 'manual'; if (smart === 'today') filter.due = 'now'; if (smart === 'week') filter.due = 'week'; }
  const tasks = useData(() => call('tasks.list', filter), [JSON.stringify(filter), layout]) ?? [];
  const sections = useMemo(() => groupTasks(tasks, layout === 'board' ? 'none' : smart === 'done' || isArchive || isTrash ? 'none' : groupBy.value), [tasks, groupBy.value, smart, layout, today.value]);
  const canReorder = layout === 'list' && sortBy.value === 'manual' && groupBy.value === 'none' && !q && !isTrash && !isArchive && smart !== 'done';
  const dnd = useDnd((id, target, pos) => void call('tasks.move', id, pos === 'before' ? { beforeId: target.id } : { afterId: target.id }).catch(fail));

  const toggleSel = (id: string, additive: boolean) => setSelected((s) => { const n = new Set(additive || selecting ? s : []); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = [...selected];
  const clearSel = () => { setSelected(new Set()); setSelecting(false); };
  const bulk = async (patch: Parameters<typeof call<'tasks.bulkUpdate'>>[2]) => { try { await call('tasks.bulkUpdate', ids, patch); clearSel(); } catch (e) { fail(e); } };

  const listRef = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (!t.classList?.contains('row')) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('.row') ?? [])];
    const i = rows.indexOf(t);
    const task = tasks.find((x) => x.id === t.dataset.id);
    if (e.key === 'ArrowDown') { e.preventDefault(); rows[Math.min(rows.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); rows[Math.max(0, i - 1)]?.focus(); }
    else if (e.key === 'Enter' && task) { e.preventDefault(); openTask(task.id); }
    else if (e.key === ' ' && task && !isTrash && !isArchive) { e.preventDefault(); void toggleTask(task); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && task && !isTrash) { e.preventDefault(); rows[Math.min(rows.length - 1, i + 1)]?.focus(); void trashTasks([task.id]); }
  };

  const overdue = tasks.filter((t) => t.dueDate && t.dueDate < today.value && t.status !== 'done');
  const rescheduleOverdue = async () => {
    const ok = await confirmDialog({ title: 'Move overdue tasks to today?', message: `${plural(overdue.length, 'task')} that ${overdue.length === 1 ? 'is' : 'are'} past due will be given today’s date. Nothing else changes, and you can undo it.`, confirmLabel: 'Move to today' });
    if (!ok) return;
    const before = overdue.map((t) => ({ id: t.id, due: t.dueDate }));
    await call('tasks.bulkUpdate', before.map((b) => b.id), { dueDate: today.value }).catch(fail);
    toast(`Moved ${overdue.length} to today`, { action: { label: 'Undo', run: async () => { for (const b of before) await call('tasks.update', b.id, { dueDate: b.due }); } } });
  };

  const empty = !tasks.length;
  const emptyText = isTrash ? ['Trash is empty', 'Deleted tasks wait here for 30 days, so nothing is lost by accident.'] : isArchive ? ['Nothing archived', 'Archive finished tasks to keep your lists tidy without deleting them.'] : q ? ['No matches', 'Try a different word.'] : smart === 'done' ? ['Nothing completed yet', 'Finished tasks will appear here.'] : smart === 'today' ? ['Nothing due today', 'Enjoy the space, or press Ctrl N to plan something.'] : ['No tasks here', 'Type above to add your first one.'];

  return (
    <div class="page">
      {project && (
        <div class="proj-head">
          <div class="proj-top"><i class="cat-dot" style={{ background: project.color, margin: 0 }} /><h2>{project.name}</h2>{project.status !== 'active' && <span class="chip">{project.status === 'done' ? 'Finished' : 'Archived'}</span>}<span style={{ flex: 1 }} /><button class="btn sm" onClick={() => { projectModal.value = { project }; }}><Icon name="settings" size={14} />Edit project</button></div>
          <ProjectBar p={project} />
          <div class="proj-meta"><span class="mono">{project.progress}%</span><span>{project.taskTotal ? `${project.taskDone} of ${plural(project.taskTotal, 'task')} done` : 'No tasks yet'}</span>{project.overdue > 0 && <span class="m due overdue">{project.overdue} overdue</span>}<DeadlineText p={project} /></div>
          {project.notes && <p class="muted" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{project.notes}</p>}
        </div>
      )}
      <div class="toolbar">
        {!isTrash && !isArchive && smart !== 'done' && (
          <div class="seg" role="tablist" aria-label="Layout">
            <button class={layout === 'list' ? 'on' : ''} role="tab" aria-selected={layout === 'list'} onClick={() => void updateSettings({ appearance: { taskLayout: 'list' } })}><Icon name="list" size={14} />List</button>
            <button class={layout === 'board' ? 'on' : ''} role="tab" aria-selected={layout === 'board'} onClick={() => void updateSettings({ appearance: { taskLayout: 'board' } })}><Icon name="columns-3" size={14} />Board</button>
          </div>
        )}
        <div class="search"><Icon name="search" size={15} /><input class="input" value={q} placeholder="Filter this list" aria-label="Filter this list" onInput={(e) => { query.value = (e.target as HTMLInputElement).value; }} /></div>
        {layout === 'list' && !isTrash && !isArchive && (
          <>
            <Popover trigger={({ toggle }) => <button class="btn" onClick={toggle}><Icon name="arrow-down" size={14} />{SORTS.find((s) => s[0] === sortBy.value)![1]}</button>}>
              {(close) => SORTS.map(([k, l]) => <MenuItem key={k} close={close} on={sortBy.value === k} onClick={() => { sortBy.value = k; }}>{l}</MenuItem>)}
            </Popover>
            {smart !== 'done' && <Popover trigger={({ toggle }) => <button class="btn" onClick={toggle}><Icon name="layers" size={14} />{GROUPS.find((g) => g[0] === groupBy.value)![1]}</button>}>
              {(close) => GROUPS.map(([k, l]) => <MenuItem key={k} close={close} on={groupBy.value === k} onClick={() => { groupBy.value = k; }}>{l}</MenuItem>)}
            </Popover>}
          </>
        )}
        {!isTrash && !isArchive && (
          <Popover trigger={({ toggle }) => <button class={`btn ${filterPrio.value.length ? 'primary' : ''}`} onClick={toggle}><Icon name="flag" size={14} />{filterPrio.value.length ? `Priority · ${filterPrio.value.length}` : 'Priority'}</button>}>
            {() => [4, 3, 2, 1].map((p) => (
              <button key={p} class={`menu-item ${filterPrio.value.includes(p) ? 'on' : ''}`} onClick={() => { filterPrio.value = filterPrio.value.includes(p) ? filterPrio.value.filter((x) => x !== p) : [...filterPrio.value, p]; }}>
                <span class={`flag p${p}`}><Icon name="flag" size={14} /></span><span>{PRIORITY_LABEL[p]}</span>{filterPrio.value.includes(p) && <Icon name="check" size={14} class="check-mark" />}
              </button>
            ))}
          </Popover>
        )}
        <span style={{ flex: 1 }} />
        {!isTrash && !isArchive && layout === 'list' && <button class={`btn ${selecting ? 'primary' : ''}`} onClick={() => { setSelecting(!selecting); if (selecting) setSelected(new Set()); }}><Icon name="check" size={14} />Select</button>}
        {isTrash && counts.value.trash > 0 && <button class="btn danger" onClick={async () => { if (await confirmDialog({ title: 'Empty the trash?', message: `${plural(counts.value.trash, 'task')} will be deleted permanently. This can’t be undone.`, confirmLabel: 'Delete forever', danger: true })) void call('tasks.emptyTrash').then((n) => toast(`Deleted ${n} permanently`)).catch(fail); }}><Icon name="trash-2" size={14} />Empty trash</button>}
        {smart === 'done' && tasks.length > 0 && <button class="btn" onClick={() => void archiveTasks(tasks.map((t) => t.id), true)}><Icon name="archive" size={14} />Archive all completed</button>}
        {overdue.length > 0 && !isTrash && !isArchive && layout === 'list' && <button class="btn" onClick={rescheduleOverdue}><Icon name="calendar-clock" size={14} />Reschedule {overdue.length} overdue</button>}
      </div>

      {!isTrash && !isArchive && smart !== 'done' && layout === 'list' && (
        <QuickAdd extra={() => ({ ...(r.categoryId ? { categoryId: r.categoryId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.tag ? { tags: [r.tag] } : {}), ...(smart === 'today' ? { dueDate: today.value } : {}) } as any)} />
      )}

      {layout === 'board' && !isTrash && !isArchive ? (
        <Board tasks={tasks} r={r} />
      ) : empty ? (
        <div class="empty"><Icon name={isTrash ? 'trash-2' : isArchive ? 'archive' : 'inbox'} size={30} /><div class="big">{emptyText[0]}</div>{emptyText[1]}</div>
      ) : (
        <div class="rows-wrap" ref={listRef} onKeyDown={onKey}>
          {sections.map((s) => (
            <section key={s.key} aria-label={s.label || 'Tasks'}>
              {s.label && <div class={`group-head ${s.tone ?? ''}`}>{s.label}<span class="n">{s.tasks.length}</span></div>}
              <div class="rows" role="list">
                {s.tasks.map((t) => <TaskRow key={t.id} t={t} selecting={selecting || selected.size > 0} selected={selected.has(t.id)} onSelect={toggleSel} dnd={canReorder ? dnd : null} mode={isTrash ? 'trash' : isArchive ? 'archived' : 'normal'} />)}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected.size > 0 && (
        <div class="bulkbar" role="toolbar" aria-label="Bulk actions">
          <span class="n">{selected.size} selected</span>
          <button class="btn ghost sm" onClick={() => void bulk({ status: 'done' })}><Icon name="circle-check" size={14} />Complete</button>
          <Popover class="up" trigger={({ toggle }) => <button class="btn ghost sm" onClick={toggle}><Icon name="flag" size={14} />Priority</button>}>
            {(close) => [4, 3, 2, 1, 0].map((p) => <MenuItem key={p} close={close} onClick={() => void bulk({ priority: p as any })}><span class={`flag p${p}`} style={{ marginRight: 8 }}><Icon name="flag" size={14} /></span>{PRIORITY_LABEL[p]}</MenuItem>)}
          </Popover>
          <Popover trigger={({ toggle }) => <button class="btn ghost sm" onClick={toggle}><Icon name="folder" size={14} />Category</button>}>
            {(close) => <><MenuItem close={close} icon="minus" onClick={() => void bulk({ categoryId: null })}>No category</MenuItem>{categories.value.map((c) => <MenuItem key={c.id} close={close} onClick={() => void bulk({ categoryId: c.id })}><i class="cat-dot" style={{ background: c.color, margin: '0 8px 0 0', display: 'inline-block' }} />{c.name}</MenuItem>)}</>}
          </Popover>
          <Popover trigger={({ toggle }) => <button class="btn ghost sm" onClick={toggle}><Icon name="calendar" size={14} />Date</button>}>
            {(close) => <>
              <MenuItem close={close} onClick={() => void bulk({ dueDate: today.value })}>Today</MenuItem>
              <MenuItem close={close} onClick={() => void bulk({ dueDate: addDays(today.value, 1) })}>Tomorrow</MenuItem>
              <MenuItem close={close} onClick={() => void bulk({ dueDate: addDays(today.value, 7) })}>In a week</MenuItem>
              <MenuItem close={close} onClick={() => void bulk({ dueDate: null })}>No date</MenuItem>
            </>}
          </Popover>
          <button class="btn ghost sm" onClick={() => addTagDialog(ids, clearSel)}><Icon name="tag" size={14} />Tag</button>
          <button class="btn ghost sm" onClick={() => { void archiveTasks(ids, true); clearSel(); }}><Icon name="archive" size={14} />Archive</button>
          <button class="btn ghost sm danger" onClick={() => { void trashTasks(ids); clearSel(); }}><Icon name="trash-2" size={14} />Delete</button>
          <button class="iconbtn" aria-label="Clear selection" onClick={clearSel}><Icon name="x" size={15} /></button>
        </div>
      )}
    </div>
  );
}

// A tiny inline tag prompt (window.prompt is unavailable in Electron renderers).
export const tagDialog = signal<null | { ids: string[]; done: () => void }>(null);
function addTagDialog(ids: string[], done: () => void) { tagDialog.value = { ids, done }; }

function Board({ tasks, r }: { tasks: Task[]; r: Route }) {
  const [overCol, setOverCol] = useState<TaskStatus | null>(null);
  const dragId = useRef<string | null>(null);
  const [cardOver, setCardOver] = useState<{ id: string; pos: 'before' | 'after' } | null>(null);
  const cutoff = Date.now() - 14 * 86_400_000;
  const cols: TaskStatus[] = ['todo', 'doing', 'done'];
  const by = (s: TaskStatus) => tasks.filter((t) => t.status === s && (s !== 'done' || (t.completedAt ?? 0) >= cutoff));
  const drop = (status: TaskStatus, target?: { id: string; pos: 'before' | 'after' } | null) => {
    const id = dragId.current;
    dragId.current = null; setOverCol(null); setCardOver(null);
    if (!id) return;
    const move = target && target.id !== id ? (target.pos === 'before' ? { status, beforeId: target.id } : { status, afterId: target.id }) : { status };
    void call('tasks.move', id, move).catch(fail);
  };
  return (
    <div class="board">
      {cols.map((s) => {
        const list = by(s);
        return (
          <div key={s} class={`col ${overCol === s ? 'over' : ''}`} onDragOver={(e) => { if (dragId.current) { e.preventDefault(); setOverCol(s); } }} onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOverCol(null); }} onDrop={(e) => { e.preventDefault(); drop(s, cardOver); }}>
            <div class="col-head">{STATUS_LABEL[s]}<span class="n">{list.length}</span><span class="spacer" />
              {s === 'done' && list.length > 0 && <button class="btn ghost sm" onClick={() => void archiveTasks(list.map((t) => t.id), true)}>Archive all</button>}</div>
            {list.map((t) => (
              <div key={t.id} class={`card ${dragId.current === t.id ? 'dragging' : ''} ${cardOver?.id === t.id ? cardOver.pos : ''}`} draggable tabIndex={0} role="button" aria-label={t.title} data-id={t.id}
                onDragStart={(e) => { dragId.current = t.id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', t.id); }}
                onDragEnd={() => { dragId.current = null; setCardOver(null); setOverCol(null); }}
                onDragOver={(e) => { if (!dragId.current || dragId.current === t.id) return; e.preventDefault(); e.stopPropagation(); setOverCol(s); const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'; if (cardOver?.id !== t.id || cardOver.pos !== pos) setCardOver({ id: t.id, pos }); }}
                onClick={() => openTask(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') openTask(t.id); }}>
                <div class="card-top"><Check small done={t.status === 'done'} priority={t.priority} onToggle={() => void toggleTask(t)} /><div class="row-title">{t.title}</div></div>
                <TaskMeta t={t} />
                {t.progress > 0 && t.progress < 100 && <div class="card-bar" aria-hidden="true"><i style={{ width: `${t.progress}%` }} /></div>}
              </div>
            ))}
            {!list.length && s !== 'todo' && <div class="col-empty">{s === 'doing' ? 'Drag a task here while you work on it' : 'Finished tasks land here'}</div>}
            {s !== 'done' && <BoardAdd status={s} r={r} />}
          </div>
        );
      })}
    </div>
  );
}
function BoardAdd({ status, r }: { status: TaskStatus; r: Route }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button class="col-add" onClick={() => setOpen(true)}><Icon name="plus" size={14} />Add task</button>;
  return (
    <div onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
      <QuickAdd status={status} placeholder="Task title" extra={() => ({ ...(r.categoryId ? { categoryId: r.categoryId } : {}) } as any)} />
    </div>
  );
}


export function TagDialogHost() {
  const st = tagDialog.value;
  const [v, setV] = useState('');
  useEffect(() => { if (st) setV(''); }, [st]);
  if (!st) return null;
  const close = () => { tagDialog.value = null; };
  const apply = async () => {
    const names = v.split(/[,\s]+/).map((x) => x.replace(/^#/, '').trim()).filter(Boolean);
    if (!names.length) return;
    try { await call('tasks.bulkUpdate', st.ids, { addTags: names }); st.done(); toast(`Tagged ${plural(st.ids.length, 'task')}`); close(); } catch (e) { fail(e); }
  };
  return (
    <Modal title="Add a tag" onClose={close} footer={<><button class="btn" onClick={close}>Cancel</button><button class="btn primary" disabled={!v.trim()} onClick={apply}>Add tag</button></>}>
      <div class="field"><label for="bulk-tag">Tag name for {plural(st.ids.length, 'selected task')}</label>
        <input id="bulk-tag" class="input" value={v} placeholder="e.g. errands" ref={(el) => el?.focus()} list="tag-list-bulk" onInput={(e) => setV((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') void apply(); }} />
        <datalist id="tag-list-bulk">{tags.value.map((g) => <option key={g.id} value={g.name} />)}</datalist></div>
    </Modal>
  );
}
