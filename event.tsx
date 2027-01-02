import { useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { REMINDER_PRESETS, reminderLabel } from '../../shared/defaults';
import { addDays, diffDays, fmtTime, localMs, pad2, WEEKDAYS_SHORT } from '../../shared/dates';
import type { Conflict, EventInput, Recurrence } from '../../shared/types';
import { eventModal, fail, settings, toast, today } from '../store';
import { CategoryPicker } from './task';
import { Icon, Modal } from '../ui';

const minsOf = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const hhmm = (m: number) => `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
const roundUp = (d: Date) => { const m = Math.ceil((d.getHours() * 60 + d.getMinutes() + 1) / 30) * 30; return Math.min(m, 23 * 60); };

export function EventModalHost() {
  const st = eventModal.value;
  if (!st) return null;
  return <EventForm key={st.id ?? `new-${st.date}-${st.time}`} id={st.id} date={st.date} time={st.time} />;
}

function EventForm({ id, date, time }: { id?: string; date?: string; time?: string }) {
  const close = () => { eventModal.value = null; };
  const [d, setD] = useState<EventInput | null>(null);
  const [err, setErr] = useState('');
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const title = useRef<HTMLInputElement>(null);
  const tf = settings.value.general.timeFormat;

  useEffect(() => {
    if (id) { void call('events.get', id).then((e) => { if (!e) close(); else setD({ ...e }); }); return; }
    const day = date ?? today.value;
    const start = time ?? hhmm(roundUp(new Date()));
    setD({ title: '', allDay: false, startDate: day, startTime: start, endDate: day, endTime: hhmm(Math.min(minsOf(start) + 60, 23 * 60 + 59)), reminderOffsets: [], recurrence: null, categoryId: null, location: '', notes: '' });
  }, []);
  useEffect(() => { if (d) title.current?.focus(); }, [d === null]);
  useEffect(() => {
    if (!d || d.allDay) { setConflicts([]); return; }
    const h = setTimeout(() => void call('events.conflicts', { startDate: d.startDate, startTime: d.startTime ?? null, endDate: d.endDate, endTime: d.endTime ?? null, excludeEventId: id }).then(setConflicts).catch(() => undefined), 250);
    return () => clearTimeout(h);
  }, [d?.startDate, d?.startTime, d?.endDate, d?.endTime, d?.allDay]);
  if (!d) return null;

  const set = (p: Partial<EventInput>) => { setD({ ...d, ...p }); setErr(''); };
  /** Changing the start moves the end with it, so the event keeps its length. */
  const setStart = (startDate: string, startTime: string | null) => {
    if (d.allDay || !startTime || !d.startTime || !d.endTime) { set({ startDate, endDate: d.endDate && d.endDate >= startDate ? d.endDate : startDate }); return; }
    const len = (localMs(d.endDate ?? d.startDate, d.endTime) - localMs(d.startDate, d.startTime)) / 60000;
    const end = new Date(localMs(startDate, startTime) + len * 60000);
    set({ startDate, startTime, endDate: `${end.getFullYear()}-${pad2(end.getMonth() + 1)}-${pad2(end.getDate())}`, endTime: `${pad2(end.getHours())}:${pad2(end.getMinutes())}` });
  };
  const rule = d.recurrence;
  const setRule = (p: Partial<Recurrence> | null) => set({ recurrence: p === null ? null : ({ interval: 1, ...rule, ...p } as Recurrence) });
  const save = async () => {
    try {
      const e = id ? await call('events.update', id, d) : await call('events.create', d);
      close();
      toast(id ? 'Event saved' : `Added “${e.title}”`);
    } catch (x) { setErr((x as Error).message); }
  };
  const remove = async () => {
    if (!id) return;
    await call('events.delete', id).catch(fail);
    close();
    toast('Event deleted', { action: { label: 'Undo', run: () => call('events.restore', id).then(() => undefined) } });
  };

  return (
    <Modal title={id ? 'Edit event' : 'New event'} onClose={close} class="event-modal"
      footer={<>
        {id && <button class="btn danger" style={{ marginRight: 'auto' }} onClick={remove}><Icon name="trash-2" size={14} />Delete</button>}
        <button class="btn" onClick={close}>Cancel</button>
        <button class="btn primary" onClick={save} disabled={!d.title.trim()}>Save</button>
      </>}>
      <input ref={title} class="input ev-title" value={d.title} placeholder="Event title" maxLength={300} aria-label="Title" onInput={(e) => set({ title: (e.target as HTMLInputElement).value })} onKeyDown={(e) => { if (e.key === 'Enter' && d.title.trim()) void save(); }} />
      <div class="ev-grid">
        <label class="ev-allday"><input type="checkbox" checked={!!d.allDay} onChange={(e) => set({ allDay: (e.target as HTMLInputElement).checked, startTime: (e.target as HTMLInputElement).checked ? null : d.startTime ?? '09:00', endTime: (e.target as HTMLInputElement).checked ? null : d.endTime ?? '10:00' })} /> All day</label>
        <div class="ev-row"><Icon name="calendar" size={15} /><input class="input" type="date" value={d.startDate} aria-label="Start date" onChange={(e) => (e.target as HTMLInputElement).value && setStart((e.target as HTMLInputElement).value, d.startTime ?? null)} />
          {!d.allDay && <input class="input" type="time" value={d.startTime ?? ''} aria-label="Start time" onChange={(e) => (e.target as HTMLInputElement).value && setStart(d.startDate, (e.target as HTMLInputElement).value)} />}
          <span class="faint">to</span>
          {!d.allDay && <input class="input" type="time" value={d.endTime ?? ''} aria-label="End time" onChange={(e) => set({ endTime: (e.target as HTMLInputElement).value || null })} />}
          <input class="input" type="date" value={d.endDate ?? d.startDate} min={d.startDate} aria-label="End date" onChange={(e) => set({ endDate: (e.target as HTMLInputElement).value || d.startDate })} /></div>
        {conflicts.length > 0 && (
          <div class="callout conflict"><Icon name="circle-alert" size={17} /><div><b>This overlaps with</b> {conflicts.map((c) => `${c.title} (${fmtTime(c.startTime, tf)}–${fmtTime(c.endTime, tf)}${c.kind === 'task' ? ', task' : ''})`).join(' · ')}<div class="hint">You can still save it. Nothing is moved or changed for you.</div></div></div>
        )}
        <div class="ev-row"><Icon name="folder" size={15} /><CategoryPicker value={d.categoryId ?? null} onChange={(c) => set({ categoryId: c })} /></div>
        <div class="ev-row"><Icon name="map-pin" size={15} /><input class="input" value={d.location ?? ''} placeholder="Location" maxLength={300} aria-label="Location" onInput={(e) => set({ location: (e.target as HTMLInputElement).value })} /></div>
        <div class="ev-row"><Icon name="repeat" size={15} />
          <select class="select auto" value={rule?.freq ?? 'none'} aria-label="Repeat" onChange={(e) => { const f = (e.target as HTMLSelectElement).value; setRule(f === 'none' ? null : { freq: f as Recurrence['freq'], byWeekday: undefined }); }}>
            <option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
          </select>
          {rule && <><span class="faint">every</span><input class="input num" type="number" min={1} max={365} value={rule.interval} aria-label="Repeat interval" onChange={(e) => setRule({ interval: Math.max(1, +(e.target as HTMLInputElement).value || 1) })} />
            <span class="faint">until</span><input class="input" type="date" value={rule.until ?? ''} aria-label="Repeat until" onChange={(e) => setRule({ until: (e.target as HTMLInputElement).value || null })} /></>}
        </div>
        {rule && <div class="hint ev-hint">Changes apply to every occurrence of a repeating event.</div>}
        <div class="ev-row"><Icon name="bell" size={15} />
          {(d.reminderOffsets ?? []).map((o) => <button key={o} class="chip removable" onClick={() => set({ reminderOffsets: (d.reminderOffsets ?? []).filter((x) => x !== o) })}>{reminderLabel(o)}<Icon name="x" size={12} /></button>)}
          <select class="select auto" value="" aria-label="Add a reminder" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v !== '') set({ reminderOffsets: [...(d.reminderOffsets ?? []), +v] }); }}>
            <option value="">{(d.reminderOffsets ?? []).length ? 'Add another…' : 'Add a reminder…'}</option>
            {REMINDER_PRESETS.filter((p) => !(d.reminderOffsets ?? []).includes(p.offset)).map((p) => <option key={p.offset} value={p.offset}>{p.label}</option>)}
          </select></div>
        <textarea class="input" rows={3} placeholder="Notes" aria-label="Notes" value={d.notes ?? ''} onInput={(e) => set({ notes: (e.target as HTMLTextAreaElement).value })} style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }} />
      </div>
      {err && <p style={{ color: 'var(--danger)', marginTop: 10 }}>{err}</p>}
      <span class="sr">{WEEKDAYS_SHORT.length}{addDays(today.value, 0)}{diffDays(today.value, today.value)}</span>
    </Modal>
  );
}
