import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { CATEGORY_COLORS } from '../../shared/defaults';
import { diffDays, fmtTime, relDay } from '../../shared/dates';
import { describeRecurrence } from '../../shared/recurrence';
import { PRIORITY_LABEL, type Category, type Task } from '../../shared/types';
import { archiveTasks, categories, confirmDialog, fail, openTask, settings, toast, toggleTask, today, trashTasks } from '../store';
import { Check, Icon, MenuItem, Modal, Popover } from '../ui';

export function dueInfo(t: Task): { text: string; tone: 'overdue' | 'today' | 'future' } | null {
  if (!t.dueDate) return null;
  const g = settings.value.general;
  const diff = diffDays(t.dueDate, today.value);
  const tone = t.status === 'done' ? 'future' : diff < 0 ? 'overdue' : diff === 0 ? 'today' : 'future';
  return { text: relDay(t.dueDate, today.value, g.dateFormat), tone };
}
export const timeText = (t: Task) => {
  const f = settings.value.general.timeFormat;
  return t.startTime ? (t.endTime ? `${fmtTime(t.startTime, f)} – ${fmtTime(t.endTime, f)}` : fmtTime(t.startTime, f)) : '';
};
export const catOf = (id: string | null): Category | undefined => (id ? categories.value.find((c) => c.id === id) : undefined);

export function TaskMeta({ t, showCategory = true }: { t: Task; showCategory?: boolean }) {
  const due = dueInfo(t);
  const cat = showCategory ? catOf(t.categoryId) : undefined;
  const time = timeText(t);
  return (
    <div class="row-meta">
      {due && <span class={`m due ${due.tone}`}><Icon name="calendar" size={13} />{due.text}</span>}
      {time && <span class="m"><Icon name="clock" size={13} /><span class="t">{time}</span></span>}
      {t.progress > 0 && t.progress < 100 && t.status !== 'done' && <span class="m prog" title={`${t.progress}% complete`}><i style={{ '--v': `${t.progress}%` } as any} /><span class="t">{t.progress}%</span></span>}
      {t.recurrence && <span class="m" title={describeRecurrence(t.recurrence)}><Icon name="repeat" size={13} /></span>}
      {t.reminderOffsets.length > 0 && t.status !== 'done' && <span class="m" title="Has a reminder"><Icon name="bell" size={13} /></span>}
      {t.subtaskTotal > 0 && <span class="m"><Icon name="list-todo" size={13} /><span class="t">{t.subtaskDone}/{t.subtaskTotal}</span></span>}
      {t.estimateMin && <span class="m"><Icon name="hourglass" size={13} /><span class="t">{t.estimateMin >= 60 ? `${Math.floor(t.estimateMin / 60)}h${t.estimateMin % 60 ? ` ${t.estimateMin % 60}m` : ''}` : `${t.estimateMin}m`}</span></span>}
      {cat && <span class="m"><i class="cat-dot" style={{ background: cat.color, margin: 0, width: 8, height: 8 }} />{cat.name}</span>}
      {t.tags.slice(0, 2).map((g) => <span key={g} class="m tag"><Icon name="tag" size={12} />{g}</span>)}
      {t.tags.length > 2 && <span class="m faint">+{t.tags.length - 2}</span>}
      {t.priority > 0 && <span class={`m flag p${t.priority}`} title={PRIORITY_LABEL[t.priority]}><Icon name="flag" size={13} /></span>}
    </div>
  );
}

export interface DndApi {
  over: { id: string; pos: 'before' | 'after' } | null;
  start: (e: DragEvent, t: Task) => void;
  hover: (e: DragEvent, t: Task) => void;
  drop: (e: DragEvent, t: Task) => void;
  end: () => void;
}

export function TaskRow({ t, selecting, selected, onSelect, dnd, mode = 'normal', showCategory = true }: {
  t: Task; selecting?: boolean; selected?: boolean; onSelect?: (id: string, additive: boolean) => void; dnd?: DndApi | null;
  mode?: 'normal' | 'trash' | 'archived'; showCategory?: boolean;
}) {
  const [completing, setCompleting] = useState(false);
  useEffect(() => { setCompleting(false); }, [t.status, t.id]);
  const done = t.status === 'done' || completing;
  const click = (e: MouseEvent) => {
    if (onSelect && (selecting || e.ctrlKey || e.metaKey)) { onSelect(t.id, e.ctrlKey || e.metaKey || e.shiftKey); return; }
    openTask(t.id);
  };
  const complete = () => {
    if (t.status === 'done') { void toggleTask(t); return; }
    setCompleting(true);
    setTimeout(() => void toggleTask(t), 300); // a beat of feedback before the row leaves the list
  };
  const dragClass = dnd?.over?.id === t.id ? `drag-${dnd.over.pos}` : '';
  return (
    <div class={`row ${done ? 'done' : ''} ${completing ? 'completing' : ''} ${selected ? 'selected' : ''} ${dragClass}`} role="listitem" tabIndex={0} data-id={t.id}
      draggable={!!dnd} onDragStart={dnd ? (e) => dnd.start(e, t) : undefined} onDragOver={dnd ? (e) => dnd.hover(e, t) : undefined} onDrop={dnd ? (e) => dnd.drop(e, t) : undefined} onDragEnd={dnd?.end}
      onClick={click}>
      {selecting && <span class={`sel-box ${selected ? 'on' : ''}`}><Icon name="check" size={12} /></span>}
      {mode === 'normal' && <Check done={done} priority={t.priority} onToggle={complete} />}
      <div class="row-main">
        <div class="row-title">{t.title}</div>
        <TaskMeta t={t} showCategory={showCategory} />
      </div>
      <div class="row-actions" onClick={(e) => e.stopPropagation()}>
        {mode === 'trash' && <>
          <button class="btn sm" onClick={() => void call('tasks.restore', [t.id]).then(() => toast('Restored')).catch(fail)}><Icon name="rotate-ccw" size={14} />Restore</button>
          <button class="btn sm danger" onClick={async () => { if (await confirmDialog({ title: 'Delete permanently?', message: `“${t.title}” will be gone for good. This can’t be undone.`, confirmLabel: 'Delete forever', danger: true })) void call('tasks.purge', [t.id]).catch(fail); }}>Delete forever</button>
        </>}
        {mode === 'archived' && <button class="btn sm" onClick={() => void archiveTasks([t.id], false)}><Icon name="archive-restore" size={14} />Move back</button>}
        {mode === 'normal' && <RowMenu t={t} />}
      </div>
    </div>
  );
}

function RowMenu({ t }: { t: Task }) {
  return (
    <Popover align="right" trigger={({ toggle }) => <button class="iconbtn" aria-label="More actions" onClick={toggle}><Icon name="ellipsis" /></button>}>
      {(close) => <>
        <MenuItem close={close} icon="panel-left" onClick={() => openTask(t.id)}>Open details</MenuItem>
        <MenuItem close={close} icon="copy" onClick={() => void call('tasks.duplicate', t.id).then((n) => toast(`Duplicated as “${n.title}”`, { action: { label: 'Open', run: () => openTask(n.id) } })).catch(fail)}>Duplicate</MenuItem>
        {t.status === 'done' && <MenuItem close={close} icon="archive" onClick={() => void archiveTasks([t.id], true)}>Archive</MenuItem>}
        <div class="menu-sep" />
        <MenuItem close={close} icon="trash-2" danger onClick={() => void trashTasks([t.id])}>Move to trash</MenuItem>
      </>}
    </Popover>
  );
}

// ── pickers ──────────────────────────────────────────────────────
export function PriorityPicker({ value, onChange }: { value: number; onChange: (p: number) => void }) {
  return (
    <Popover trigger={({ toggle }) => (
      <button class="pick" onClick={toggle}><Icon name="flag" size={14} class={value ? `flag p${value}` : ''} />{PRIORITY_LABEL[value]}</button>
    )}>
      {(close) => [4, 3, 2, 1, 0].map((p) => (
        <MenuItem key={p} close={close} on={value === p} onClick={() => onChange(p)}><span class={`flag p${p}`} style={{ marginRight: 8 }}><Icon name="flag" size={14} /></span>{PRIORITY_LABEL[p]}</MenuItem>
      ))}
    </Popover>
  );
}
export const categoryModal = signal<null | { category?: Category; then?: (c: Category) => void }>(null);
export function CategoryPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const cur = catOf(value);
  return (
    <Popover trigger={({ toggle }) => (
      <button class="pick" onClick={toggle}>{cur ? <><i class="cat-dot" style={{ background: cur.color, margin: 0 }} />{cur.name}</> : <><Icon name="folder" size={14} />No category</>}</button>
    )}>
      {(close) => <>
        <MenuItem close={close} on={!value} icon="minus" onClick={() => onChange(null)}>No category</MenuItem>
        {categories.value.map((c) => (
          <MenuItem close={close} key={c.id} on={value === c.id} onClick={() => onChange(c.id)}><i class="cat-dot" style={{ background: c.color, margin: '0 8px 0 0', display: 'inline-block' }} />{c.name}</MenuItem>
        ))}
        <div class="menu-sep" />
        <MenuItem close={close} icon="plus" onClick={() => { categoryModal.value = { then: (c) => onChange(c.id) }; }}>New category…</MenuItem>
      </>}
    </Popover>
  );
}

export function CategoryModalHost() {
  const st = categoryModal.value;
  if (!st) return null;
  return <CategoryForm key={st.category?.id ?? 'new'} category={st.category} then={st.then} />;
}
function CategoryForm({ category, then }: { category?: Category; then?: (c: Category) => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [color, setColor] = useState(category?.color ?? CATEGORY_COLORS[categories.value.length % CATEGORY_COLORS.length]);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const close = () => { categoryModal.value = null; };
  const save = async () => {
    try {
      const c = category ? await call('categories.update', category.id, { name, color }) : await call('categories.create', name, color);
      close();
      then?.(c);
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async () => {
    if (!category) return;
    const ok = await confirmDialog({ title: `Delete “${category.name}”?`, message: `${category.taskCount ? `${category.taskCount} open task${category.taskCount === 1 ? '' : 's'} will become uncategorised. ` : ''}No tasks are deleted.`, confirmLabel: 'Delete category', danger: true });
    if (ok) { await call('categories.delete', category.id).catch(fail); close(); }
  };
  return (
    <Modal title={category ? 'Edit category' : 'New category'} onClose={close}
      footer={<>
        {category && <button class="btn danger" style={{ marginRight: 'auto' }} onClick={remove}>Delete</button>}
        <button class="btn" onClick={close}>Cancel</button>
        <button class="btn primary" onClick={save} disabled={!name.trim()}>{category ? 'Save' : 'Create'}</button>
      </>}>
      <div class="field"><label for="cat-name">Name</label><input id="cat-name" ref={input} class="input" value={name} maxLength={40} onInput={(e) => { setName((e.target as HTMLInputElement).value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void save(); }} /></div>
      <div class="field"><label>Colour</label>
        <div class="swatches">{CATEGORY_COLORS.map((c) => <button key={c} class={`swatch ${c === color ? 'on' : ''}`} style={{ '--c': c } as any} aria-label={c} onClick={() => setColor(c)} />)}</div>
      </div>
      {err && <p style={{ color: 'var(--danger)', marginTop: 12 }}>{err}</p>}
    </Modal>
  );
}
