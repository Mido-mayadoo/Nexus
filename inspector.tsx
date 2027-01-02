import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { REMINDER_PRESETS, reminderLabel } from '../../shared/defaults';
import { addDays, WEEKDAYS_SHORT } from '../../shared/dates';
import { describeRecurrence } from '../../shared/recurrence';
import { STATUS_LABEL, type Recurrence, type Task, type TaskDetail, type TaskPatch } from '../../shared/types';
import { CategoryPicker, PriorityPicker } from '../components/task';
import { ProjectPicker } from './projects';
import { archiveTasks, fail, inspectorId, openTask, settings, tags, toast, today, toggleTask, trashTasks } from '../store';
import { Check, Icon, useData } from '../ui';

export function Inspector() {
  const id = inspectorId.value;
  if (!id) return null;
  return <Body key={id} id={id} />;
}

function Prop({ icon, label, children }: { icon: string; label: string; children: any }) {
  return <div class="prop"><div class="prop-label"><Icon name={icon} size={15} />{label}</div><div class="prop-value">{children}</div></div>;
}
function autosize(el: HTMLTextAreaElement | null) { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }

function Body({ id }: { id: string }) {
  const detail = useData(() => call('tasks.get', id), [id]) as TaskDetail | null | undefined;
  const [draft, setDraft] = useState<{ title: string; notes: string } | null>(null);
  const pending = useRef<TaskPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const titleEl = useRef<HTMLTextAreaElement>(null);
  const notesEl = useRef<HTMLTextAreaElement>(null);
  const [subText, setSubText] = useState('');
  const [tagText, setTagText] = useState('');
  const close = () => { inspectorId.value = null; };

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const p = pending.current;
    if (!Object.keys(p).length) return;
    pending.current = {};
    try { await call('tasks.update', id, p); } catch (e) { fail(e); }
  }, [id]);
  const queue = (p: TaskPatch) => { Object.assign(pending.current, p); clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 500); };
  const commit = async (p: TaskPatch) => { Object.assign(pending.current, p); await flush(); };
  useEffect(() => () => { void flush(); }, [flush]);

  useEffect(() => {
    if (detail === null) { close(); return; }
    if (detail && (!draft || !Object.keys(pending.current).length)) {
      if (!draft || draft.title !== detail.title || draft.notes !== detail.notes) setDraft({ title: detail.title, notes: detail.notes });
    }
  }, [detail]);
  useEffect(() => { autosize(titleEl.current); autosize(notesEl.current); }, [draft]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { void flush(); close(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [flush]);
  useEffect(() => { if (detail && !detail.title.trim()) titleEl.current?.focus(); }, [detail === undefined]);

  if (!detail || !draft) return <aside class="inspector" aria-label="Task details"><div class="insp-head"><button class="iconbtn" onClick={close} aria-label="Close"><Icon name="x" /></button></div></aside>;
  const t = detail;
  const rule = t.recurrence;
  const setRule = (patch: Partial<Recurrence> | null) => void commit({ recurrence: patch === null ? null : ({ interval: 1, ...rule, ...patch } as Recurrence) });
  const dayName = (n: number) => WEEKDAYS_SHORT[n].slice(0, 2);
  const weekOrder = settings.value.general.firstDayOfWeek === 0 ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
  const addTag = (raw: string) => {
    const name = raw.trim().replace(/^#/, '').replace(/\s+/g, '-');
    if (!name || t.tags.some((x) => x.toLowerCase() === name.toLowerCase())) { setTagText(''); return; }
    setTagText('');
    void commit({ tags: [...t.tags, name] });
  };
  const addSub = async () => {
    const title = subText.trim();
    if (!title) return;
    setSubText('');
    try { await call('tasks.create', { title, parentId: id }); } catch (e) { fail(e); }
  };

  return (
    <aside class="inspector" aria-label="Task details">
      <div class="insp-head">
        <button class="iconbtn" onClick={() => { void flush(); close(); }} aria-label="Close details" title="Close (Esc)"><Icon name="x" /></button>
        <div class="crumb">{t.parentId ? 'Subtask' : 'Task'}{t.deletedAt ? ' · in trash' : ''}{t.archivedAt ? ' · archived' : ''}</div>
        {t.parentId && <button class="btn ghost sm" onClick={() => openTask(t.parentId!)}><Icon name="arrow-up" size={14} />Parent</button>}
      </div>
      <div class="insp-body">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ paddingTop: 5 }}><Check done={t.status === 'done'} priority={t.priority} onToggle={() => void flush().then(() => toggleTask(t as Task))} /></div>
          <textarea ref={titleEl} class="insp-title" rows={1} value={draft.title} placeholder="Task title" aria-label="Title" maxLength={500}
            onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value.replace(/\n/g, ' '); setDraft({ ...draft, title: v }); if (v.trim()) queue({ title: v }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur(); } }}
            onBlur={() => { if (!draft.title.trim()) setDraft({ ...draft, title: t.title }); else void flush(); }} />
        </div>
        <textarea ref={notesEl} class="insp-notes" rows={2} value={draft.notes} placeholder="Add notes…" aria-label="Notes"
          onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; setDraft({ ...draft, notes: v }); queue({ notes: v }); }} onBlur={() => void flush()} />

        <div class="props">
          <Prop icon="circle-dot" label="Status">
            <select class="select" value={t.status} onChange={(e) => void commit({ status: (e.target as HTMLSelectElement).value as any })}>
              {(['todo', 'doing', 'done'] as const).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </Prop>
          <Prop icon="flag" label="Priority"><PriorityPicker value={t.priority} onChange={(p) => void commit({ priority: p as any })} /></Prop>
          <Prop icon="percent" label="Progress">
            <ProgressSlider value={t.progress} onCommit={(v) => void commit({ progress: v })} />
            {t.subtaskTotal > 0 && t.progress !== Math.round((t.subtaskDone / t.subtaskTotal) * 100) && (
              <button class="btn ghost sm" title="Set progress from finished subtasks" onClick={() => void commit({ progress: Math.round((t.subtaskDone / t.subtaskTotal) * 100) })}>Use subtasks ({t.subtaskDone}/{t.subtaskTotal})</button>
            )}
          </Prop>
          <Prop icon="folder" label="Category"><CategoryPicker value={t.categoryId} onChange={(c) => void commit({ categoryId: c })} /></Prop>
          <Prop icon="layers" label="Project"><ProjectPicker value={t.projectId} onChange={(p) => void commit({ projectId: p })} /></Prop>
          <Prop icon="calendar" label="Due">
            <input class="input" type="date" value={t.dueDate ?? ''} aria-label="Due date" onChange={(e) => void commit({ dueDate: (e.target as HTMLInputElement).value || null })} />
            <button class="btn ghost sm" onClick={() => void commit({ dueDate: today.value })}>Today</button>
            <button class="btn ghost sm" onClick={() => void commit({ dueDate: addDays(today.value, 1) })}>Tomorrow</button>
            {t.dueDate && <button class="iconbtn" aria-label="Clear due date" onClick={() => void commit({ dueDate: null })}><Icon name="x" size={14} /></button>}
          </Prop>
          <Prop icon="clock" label="Time">
            <input class="input" type="time" value={t.startTime ?? ''} aria-label="Start time" onChange={(e) => void commit({ startTime: (e.target as HTMLInputElement).value || null })} />
            {t.startTime && <><span class="faint">to</span><input class="input" type="time" value={t.endTime ?? ''} aria-label="End time" onChange={(e) => void commit({ endTime: (e.target as HTMLInputElement).value || null })} />
              <button class="iconbtn" aria-label="Clear time" onClick={() => void commit({ startTime: null, endTime: null })}><Icon name="x" size={14} /></button></>}
          </Prop>
          <Prop icon="calendar-days" label="Start on">
            <input class="input" type="date" value={t.startDate ?? ''} aria-label="Start date" onChange={(e) => void commit({ startDate: (e.target as HTMLInputElement).value || null })} />
            {t.startDate && <button class="iconbtn" aria-label="Clear start date" onClick={() => void commit({ startDate: null })}><Icon name="x" size={14} /></button>}
          </Prop>
          <Prop icon="repeat" label="Repeat">
            <select class="select" value={rule?.freq ?? 'none'} aria-label="Repeat" onChange={(e) => { const f = (e.target as HTMLSelectElement).value; setRule(f === 'none' ? null : { freq: f as Recurrence['freq'], byWeekday: f === 'weekly' ? rule?.byWeekday : undefined }); }}>
              <option value="none">Never</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
            </select>
            {rule && <>
              <span class="faint">every</span>
              <input class="input num" type="number" min={1} max={365} value={rule.interval} aria-label="Repeat interval" onChange={(e) => setRule({ interval: Math.max(1, +(e.target as HTMLInputElement).value || 1) })} />
              <span class="faint">{{ daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' }[rule.freq]}</span>
              {rule.freq === 'weekly' && <div class="days" style={{ width: '100%', marginTop: 6 }}>{weekOrder.map((d) => (
                <button key={d} class={rule.byWeekday?.includes(d) ? 'on' : ''} aria-pressed={!!rule.byWeekday?.includes(d)} title={WEEKDAYS_SHORT[d]}
                  onClick={() => { const cur = rule.byWeekday ?? []; const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]; setRule({ byWeekday: next.length ? next : undefined }); }}>{dayName(d)}</button>
              ))}</div>}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', marginTop: 6 }}>
                <input type="checkbox" checked={!!rule.fromCompletion} onChange={(e) => setRule({ fromCompletion: (e.target as HTMLInputElement).checked })} />
                <span class="muted">Count from the day I finish it</span>
              </label>
              <span class="hint" style={{ width: '100%' }}>{describeRecurrence(rule, today.value, settings.value.general.dateFormat)}. Finishing it creates the next one.</span>
            </>}
          </Prop>
          <Prop icon="bell" label="Reminders">
            {t.reminderOffsets.map((o) => (
              <button key={o} class="chip removable" title="Remove reminder" onClick={() => void commit({ reminderOffsets: t.reminderOffsets.filter((x) => x !== o) })}>{reminderLabel(o)}<Icon name="x" size={12} /></button>
            ))}
            {t.dueDate ? (
              <select class="select" value="" aria-label="Add a reminder" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v !== '') void commit({ reminderOffsets: [...t.reminderOffsets, +v] }); }}>
                <option value="">{t.reminderOffsets.length ? 'Add another…' : 'Add a reminder…'}</option>
                {REMINDER_PRESETS.filter((p) => !t.reminderOffsets.includes(p.offset)).map((p) => <option key={p.offset} value={p.offset}>{p.label}</option>)}
              </select>
            ) : <span class="hint">Set a due date to add reminders.</span>}
            {t.dueDate && !t.startTime && t.reminderOffsets.length > 0 && <span class="hint" style={{ width: '100%' }}>No time is set, so reminders are measured from {settings.value.general.allDayReminderTime}.</span>}
          </Prop>
          <Prop icon="hourglass" label="Estimate">
            <input class="input num" type="number" min={1} placeholder="min" value={t.estimateMin ?? ''} aria-label="Estimated minutes" onChange={(e) => void commit({ estimateMin: +(e.target as HTMLInputElement).value || null })} />
            {[15, 30, 60, 120].map((m) => <button key={m} class="btn ghost sm" onClick={() => void commit({ estimateMin: m })}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>)}
          </Prop>
          <Prop icon="tag" label="Tags">
            <div class="tag-input">
              {t.tags.map((g) => <button key={g} class="chip removable" title="Remove tag" onClick={() => void commit({ tags: t.tags.filter((x) => x !== g) })}>#{g}<Icon name="x" size={12} /></button>)}
              <input list="tag-list" value={tagText} placeholder={t.tags.length ? '' : 'Add a tag…'} aria-label="Add a tag" onInput={(e) => setTagText((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagText); } else if (e.key === 'Backspace' && !tagText && t.tags.length) void commit({ tags: t.tags.slice(0, -1) }); }}
                onBlur={() => tagText && addTag(tagText)} />
              <datalist id="tag-list">{tags.value.map((g) => <option key={g.id} value={g.name} />)}</datalist>
            </div>
          </Prop>
        </div>

        {!t.parentId && (
          <>
            <div class="sec-label">Subtasks {t.subtasks.length > 0 && <span class="n">{t.subtaskDone}/{t.subtaskTotal}</span>}</div>
            {t.subtasks.map((s) => <SubRow key={s.id} s={s} />)}
            <div class="sub-row"><Icon name="plus" size={16} class="faint" /><input value={subText} placeholder="Add a subtask" aria-label="Add a subtask" onInput={(e) => setSubText((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') void addSub(); }} /></div>
          </>
        )}
        <p class="hint" style={{ marginTop: 28 }}>Created {new Date(t.createdAt).toLocaleDateString()} · changes are saved as you type</p>
      </div>
      <div class="insp-foot">
        <button class="btn ghost sm" onClick={() => void call('tasks.duplicate', t.id).then((n) => { openTask(n.id); toast('Duplicated'); }).catch(fail)}><Icon name="copy" size={14} />Duplicate</button>
        {t.status === 'done' && !t.parentId && <button class="btn ghost sm" onClick={() => void archiveTasks([t.id], !t.archivedAt)}><Icon name={t.archivedAt ? 'archive-restore' : 'archive'} size={14} />{t.archivedAt ? 'Move back' : 'Archive'}</button>}
        <span style={{ flex: 1 }} />
        {t.deletedAt
          ? <button class="btn sm" onClick={() => void call('tasks.restore', [t.id]).then(() => toast('Restored')).catch(fail)}><Icon name="rotate-ccw" size={14} />Restore</button>
          : <button class="btn ghost sm danger" onClick={() => void trashTasks([t.id])}><Icon name="trash-2" size={14} />Move to trash</button>}
      </div>
    </aside>
  );
}

function ProgressSlider({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div class="progress-ctl">
      <input type="range" min={0} max={100} step={5} value={v} style={{ '--v': `${v}%` } as any} aria-label="Percent complete" aria-valuetext={`${v} percent`}
        onInput={(e) => setV(+(e.target as HTMLInputElement).value)} onChange={(e) => onCommit(+(e.target as HTMLInputElement).value)} />
      <span class="pct mono">{v}%</span>
    </div>
  );
}

function SubRow({ s }: { s: Task }) {
  const [v, setV] = useState(s.title);
  useEffect(() => setV(s.title), [s.title]);
  const save = () => { const n = v.trim(); if (!n) { setV(s.title); return; } if (n !== s.title) void call('tasks.update', s.id, { title: n }).catch(fail); };
  return (
    <div class={`sub-row ${s.status === 'done' ? 'done' : ''}`}>
      <Check small done={s.status === 'done'} priority={s.priority} onToggle={() => void call('tasks.toggle', s.id).catch(fail)} />
      <input value={v} aria-label="Subtask title" onInput={(e) => setV((e.target as HTMLInputElement).value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
      <button class="iconbtn" aria-label="Delete subtask" onClick={() => void trashTasks([s.id])}><Icon name="x" size={14} /></button>
    </div>
  );
}
