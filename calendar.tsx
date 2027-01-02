import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { call } from '../api';
import { addDays, addMonths, diffDays, fmtTime, MONTHS_LONG, MONTHS_SHORT, pad2, parseDateStr, relDay, startOfWeek, toDateStr, weekdayOf, WEEKDAYS_SHORT } from '../../shared/dates';
import type { CalendarMode, EventOccurrence, Task } from '../../shared/types';
import { catOf } from '../components/task';
import { clock, fail, newEvent, openEvent, openTask, settings, today, updateSettings } from '../store';
import { Icon, useData } from '../ui';

const cursor = signal(toDateStr(new Date()));
const HOUR = 52; // px per hour in the time grid
const MODES: [CalendarMode, string][] = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['agenda', 'Agenda']];
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const hhmm = (m: number) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
const colorOf = (id: string | null) => catOf(id)?.color ?? 'var(--accent)';

function rangeFor(mode: CalendarMode, a: string, fdow: number): { from: string; to: string } {
  if (mode === 'month') { const s = startOfWeek(`${a.slice(0, 7)}-01`, fdow); return { from: s, to: addDays(s, 41) }; }
  if (mode === 'week') { const s = startOfWeek(a, fdow); return { from: s, to: addDays(s, 6) }; }
  if (mode === 'year') return { from: `${a.slice(0, 4)}-01-01`, to: `${a.slice(0, 4)}-12-31` };
  if (mode === 'agenda') return { from: a, to: addDays(a, 29) };
  return { from: a, to: a };
}
function titleFor(mode: CalendarMode, a: string, from: string, to: string): string {
  const d = parseDateStr(a);
  if (mode === 'month') return `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
  if (mode === 'year') return `${d.getFullYear()}`;
  if (mode === 'day') return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (mode === 'agenda') return 'Next 30 days';
  const f = parseDateStr(from), t = parseDateStr(to);
  return f.getMonth() === t.getMonth() ? `${MONTHS_SHORT[f.getMonth()]} ${f.getDate()} – ${t.getDate()}, ${t.getFullYear()}` : `${MONTHS_SHORT[f.getMonth()]} ${f.getDate()} – ${MONTHS_SHORT[t.getMonth()]} ${t.getDate()}, ${t.getFullYear()}`;
}
function step(mode: CalendarMode, a: string, dir: 1 | -1): string {
  if (mode === 'month') return addMonths(`${a.slice(0, 7)}-01`, dir, 1);
  if (mode === 'year') return addMonths(a, 12 * dir);
  return addDays(a, dir * (mode === 'week' ? 7 : mode === 'agenda' ? 30 : 1));
}

type Drag = { kind: 'event'; id: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null; grab: number } | { kind: 'task'; id: string; startTime: string | null; endTime: string | null; grab: number };
let dragging: Drag | null = null;

export function CalendarView() {
  const mode = settings.value.appearance.calendarView;
  const fdow = settings.value.general.firstDayOfWeek;
  const a = cursor.value;
  const { from, to } = rangeFor(mode, a, fdow);
  const data = useData(() => call('calendar.range', from, to), [from, to]);
  const events = data?.events ?? [], tasks = data?.tasks ?? [];
  const setMode = (m: CalendarMode) => void updateSettings({ appearance: { calendarView: m } });
  const itemsOn = (date: string) => ({ ev: events.filter((o) => o.startDate <= date && o.endDate >= date), tk: tasks.filter((t) => t.dueDate === date) });
  const moveEvent = (id: string, patch: Record<string, unknown>) => void call('events.update', id, patch as any).catch(fail);
  return (
    <div class="page wide">
      <div class="cal-head">
        <button class="btn" onClick={() => { cursor.value = today.value; }}>Today</button>
        <button class="iconbtn" aria-label="Previous" onClick={() => { cursor.value = step(mode, a, -1); }}><Icon name="chevron-left" size={18} /></button>
        <button class="iconbtn" aria-label="Next" onClick={() => { cursor.value = step(mode, a, 1); }}><Icon name="chevron-right" size={18} /></button>
        <h2 class="cal-title">{titleFor(mode, a, from, to)}</h2>
        <span style={{ flex: 1 }} />
        <div class="seg" role="tablist" aria-label="Calendar view">{MODES.map(([m, l]) => <button key={m} class={mode === m ? 'on' : ''} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>{l}</button>)}</div>
        <button class="btn primary" onClick={() => newEvent(mode === 'month' || mode === 'year' ? (a.startsWith(today.value.slice(0, 7)) ? today.value : a) : a)}><Icon name="calendar-plus" size={15} />New event</button>
      </div>
      {mode === 'month' && <Month a={a} from={from} itemsOn={itemsOn} moveEvent={moveEvent} goDay={(d) => { cursor.value = d; setMode('day'); }} />}
      {(mode === 'week' || mode === 'day') && <TimeGrid days={mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(from, i)) : [a]} events={events} tasks={tasks} itemsOn={itemsOn} moveEvent={moveEvent} />}
      {mode === 'year' && <Year a={a} events={events} tasks={tasks} goDay={(d) => { cursor.value = d; setMode('day'); }} />}
      {mode === 'agenda' && <Agenda from={from} events={events} tasks={tasks} />}
    </div>
  );
}

function EvChip({ o, draggable }: { o: EventOccurrence; draggable: boolean }) {
  const tf = settings.value.general.timeFormat;
  return (
    <button class="chip-ev" style={{ '--c': colorOf(o.categoryId) } as any} draggable={draggable} title={`${o.title}${o.location ? ` · ${o.location}` : ''}${o.recurring ? ' · repeats' : ''}`}
      onDragStart={(e) => { dragging = { kind: 'event', id: o.eventId, startDate: o.startDate, endDate: o.endDate, startTime: o.startTime, endTime: o.endTime, grab: 0 }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', o.eventId); }}
      onDragEnd={() => { dragging = null; }} onClick={(e) => { e.stopPropagation(); openEvent(o.eventId); }}>
      {!o.allDay && o.startTime && <span class="t">{fmtTime(o.startTime, tf)}</span>}<span class="n">{o.title}</span>{o.recurring && <Icon name="repeat" size={11} />}
    </button>
  );
}
function TaskChip({ t }: { t: Task }) {
  return (
    <button class={`chip-task ${t.status === 'done' ? 'done' : ''}`} draggable title={t.title}
      onDragStart={(e) => { dragging = { kind: 'task', id: t.id, startTime: t.startTime, endTime: t.endTime, grab: 0 }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', t.id); }}
      onDragEnd={() => { dragging = null; }} onClick={(e) => { e.stopPropagation(); openTask(t.id); }}>
      <i class={`ring p${t.priority}`} /><span class="n">{t.title}</span>
    </button>
  );
}

function Month({ a, from, itemsOn, moveEvent, goDay }: { a: string; from: string; itemsOn: (d: string) => { ev: EventOccurrence[]; tk: Task[] }; moveEvent: (id: string, p: Record<string, unknown>) => void; goDay: (d: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const month = a.slice(0, 7);
  const fdow = settings.value.general.firstDayOfWeek;
  const days = Array.from({ length: 42 }, (_, i) => addDays(from, i));
  const drop = (date: string) => {
    const d = dragging; setOver(null); dragging = null;
    if (!d) return;
    if (d.kind === 'task') void call('tasks.update', d.id, { dueDate: date }).catch(fail);
    else { const delta = diffDays(date, d.startDate); if (delta) moveEvent(d.id, { startDate: addDays(d.startDate, delta), endDate: addDays(d.endDate, delta) }); }
  };
  return (
    <div class="cal-month">
      <div class="cal-dow">{Array.from({ length: 7 }, (_, i) => <div key={i}>{WEEKDAYS_SHORT[(fdow + i) % 7]}</div>)}</div>
      <div class="cal-grid">
        {days.map((d) => {
          const { ev, tk } = itemsOn(d);
          const all = [...ev.map((o) => ({ k: 'e' as const, o })), ...tk.map((t) => ({ k: 't' as const, t }))];
          return (
            <div key={d} class={`cal-cell ${d.startsWith(month) ? '' : 'other'} ${over === d ? 'over' : ''}`}
              onClick={() => newEvent(d)} onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver((c) => (c === d ? null : c))} onDrop={(e) => { e.preventDefault(); drop(d); }}>
              <div class={`cal-num ${d === today.value ? 'today' : ''}`}>{+d.slice(8)}</div>
              {all.slice(0, 3).map((x) => (x.k === 'e' ? <EvChip key={x.o.key} o={x.o} draggable={!x.o.recurring} /> : <TaskChip key={x.t.id} t={x.t} />))}
              {all.length > 3 && <button class="more" onClick={(e) => { e.stopPropagation(); goDay(d); }}>+{all.length - 3} more</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface Seg { key: string; kind: 'event' | 'task'; id: string; title: string; s: number; e: number; color: string; draggable: boolean; occ?: EventOccurrence; task?: Task; lane: number; lanes: number }
function layout(segs: Omit<Seg, 'lane' | 'lanes'>[]): Seg[] {
  const sorted = [...segs].sort((x, y) => x.s - y.s || y.e - x.e);
  const out: Seg[] = [];
  let cluster: Seg[] = [], clusterEnd = -1;
  const flush = () => { const n = Math.max(1, ...cluster.map((c) => c.lane + 1)); cluster.forEach((c) => { c.lanes = n; }); out.push(...cluster); cluster = []; };
  for (const sg of sorted) {
    if (cluster.length && sg.s >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.e > sg.s).map((c) => c.lane));
    let lane = 0; while (used.has(lane)) lane++;
    cluster.push({ ...sg, lane, lanes: 1 }); clusterEnd = Math.max(clusterEnd, sg.e);
  }
  flush();
  return out;
}

function TimeGrid({ days, events, tasks, itemsOn, moveEvent }: { days: string[]; events: EventOccurrence[]; tasks: Task[]; itemsOn: (d: string) => { ev: EventOccurrence[]; tk: Task[] }; moveEvent: (id: string, p: Record<string, unknown>) => void }) {
  const tf = settings.value.general.timeFormat;
  const body = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = Math.max(0, (new Date().getHours() - 2) * HOUR); }, [days.length]);
  const now = new Date(clock.value);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const segsFor = (date: string): Seg[] => layout([
    ...events.filter((o) => !o.allDay && o.startTime && o.endTime && o.startDate <= date && o.endDate >= date).map((o) => ({
      key: o.key, kind: 'event' as const, id: o.eventId, title: o.title, color: colorOf(o.categoryId), occ: o, draggable: !o.recurring && o.startDate === o.endDate,
      s: date === o.startDate ? mins(o.startTime!) : 0, e: date === o.endDate ? mins(o.endTime!) : 1440,
    })),
    ...tasks.filter((t) => t.dueDate === date && t.startTime).map((t) => ({
      key: t.id, kind: 'task' as const, id: t.id, title: t.title, color: colorOf(t.categoryId), task: t, draggable: true,
      s: mins(t.startTime!), e: t.endTime ? mins(t.endTime) : mins(t.startTime!) + (t.estimateMin ?? 30),
    })),
  ]);
  const yToMin = (e: DragEvent | MouseEvent, col: HTMLElement) => (e.clientY - col.getBoundingClientRect().top) / HOUR * 60;
  const snap = (m: number, to: number) => Math.round(m / to) * to;
  const drop = (e: DragEvent, date: string) => {
    e.preventDefault(); setOver(null);
    const d = dragging; dragging = null;
    if (!d) return;
    const start = Math.max(0, Math.min(1425, snap(yToMin(e, e.currentTarget as HTMLElement) - d.grab, 15)));
    if (d.kind === 'event' && d.startTime && d.endTime) { const len = mins(d.endTime) - mins(d.startTime); moveEvent(d.id, { startDate: date, endDate: date, startTime: hhmm(start), endTime: hhmm(Math.min(start + len, 1439)) }); }
    else if (d.kind === 'task') { const len = d.startTime && d.endTime ? mins(d.endTime) - mins(d.startTime) : 0; void call('tasks.update', d.id, { dueDate: date, startTime: hhmm(start), endTime: len ? hhmm(Math.min(start + len, 1439)) : null }).catch(fail); }
  };
  return (
    <div class="tg" style={{ '--n': days.length, '--h': `${HOUR}px` } as any}>
      <div class="tg-head"><div />{days.map((d) => <div key={d} class={`tg-day ${d === today.value ? 'today' : ''}`}><span>{WEEKDAYS_SHORT[weekdayOf(d)]}</span><b>{+d.slice(8)}</b></div>)}</div>
      <div class="tg-allday"><div class="tg-lbl">all-day</div>{days.map((d) => {
        const { ev, tk } = itemsOn(d);
        return <div key={d} class="tg-ad" onClick={() => newEvent(d)}>{ev.filter((o) => o.allDay).map((o) => <EvChip key={o.key} o={o} draggable={false} />)}{tk.filter((t) => !t.startTime).map((t) => <TaskChip key={t.id} t={t} />)}</div>;
      })}</div>
      <div class="tg-body" ref={body}>
        <div class="tg-hours">{Array.from({ length: 24 }, (_, h) => <div key={h}>{h === 0 ? '' : fmtTime(hhmm(h * 60), tf).replace(':00', '')}</div>)}</div>
        {days.map((d) => (
          <div key={d} class={`tg-col ${over === d ? 'over' : ''}`}
            onClick={(e) => { if (e.target === e.currentTarget) newEvent(d, hhmm(Math.max(0, Math.min(23 * 60, snap(yToMin(e, e.currentTarget as HTMLElement) - 15, 30))))); }}
            onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver((c) => (c === d ? null : c))} onDrop={(e) => drop(e, d)}>
            {segsFor(d).map((s) => (
              <button key={s.key} class={`blk ${s.kind}`} draggable={s.draggable} style={{ '--c': s.color, top: `${s.s / 60 * HOUR}px`, height: `${Math.max(22, (s.e - s.s) / 60 * HOUR - 2)}px`, left: `calc(${s.lane / s.lanes * 100}% + 2px)`, width: `calc(${100 / s.lanes}% - 4px)` } as any}
                title={`${s.title} · ${fmtTime(hhmm(s.s), tf)}–${fmtTime(hhmm(Math.min(s.e, 1439)), tf)}`}
                onDragStart={(e) => { const g = (e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top) / HOUR * 60; dragging = s.kind === 'event' ? { kind: 'event', id: s.id, startDate: s.occ!.startDate, endDate: s.occ!.endDate, startTime: s.occ!.startTime, endTime: s.occ!.endTime, grab: g } : { kind: 'task', id: s.id, startTime: s.task!.startTime, endTime: s.task!.endTime, grab: g }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', s.id); }}
                onDragEnd={() => { dragging = null; }} onClick={(e) => { e.stopPropagation(); if (s.kind === 'event') openEvent(s.id); else openTask(s.id); }}>
                <b>{s.title}</b>{s.e - s.s >= 40 && <span>{fmtTime(hhmm(s.s), tf)}{s.occ?.location ? ` · ${s.occ.location}` : ''}</span>}
              </button>
            ))}
            {d === today.value && <div class="nowline" style={{ top: `${nowMin / 60 * HOUR}px` }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Year({ a, events, tasks, goDay }: { a: string; events: EventOccurrence[]; tasks: Task[]; goDay: (d: string) => void }) {
  const fdow = settings.value.general.firstDayOfWeek;
  const busy = new Set<string>();
  for (const o of events) for (let i = 0; i <= Math.min(30, diffDays(o.endDate, o.startDate)); i++) busy.add(addDays(o.startDate, i));
  for (const t of tasks) if (t.dueDate) busy.add(t.dueDate);
  const y = +a.slice(0, 4);
  return (
    <div class="yr">{Array.from({ length: 12 }, (_, m) => {
      const first = `${y}-${pad2(m + 1)}-01`;
      const start = startOfWeek(first, fdow);
      return (
        <div key={m} class="mm"><div class="mm-title">{MONTHS_LONG[m]}</div>
          <div class="mm-grid">{Array.from({ length: 7 }, (_, i) => <span key={i} class="dow">{WEEKDAYS_SHORT[(fdow + i) % 7][0]}</span>)}
            {Array.from({ length: 42 }, (_, i) => { const d = addDays(start, i); const inM = d.startsWith(`${y}-${pad2(m + 1)}`); return inM ? <button key={d} class={`dd ${d === today.value ? 'today' : ''} ${busy.has(d) ? 'busy' : ''}`} onClick={() => goDay(d)}>{+d.slice(8)}</button> : <span key={d} />; })}</div>
        </div>
      );
    })}</div>
  );
}

function Agenda({ from, events, tasks }: { from: string; events: EventOccurrence[]; tasks: Task[] }) {
  const tf = settings.value.general.timeFormat;
  const days = Array.from({ length: 30 }, (_, i) => addDays(from, i)).map((d) => ({ d, ev: events.filter((o) => o.startDate <= d && o.endDate >= d), tk: tasks.filter((t) => t.dueDate === d) })).filter((x) => x.ev.length || x.tk.length);
  if (!days.length) return <div class="empty"><Icon name="calendar" size={30} /><div class="big">Nothing scheduled</div>Click “New event”, or press the palette shortcut and add a task with a date.</div>;
  return (
    <div class="agenda">{days.map(({ d, ev, tk }) => (
      <section key={d}><div class="group-head">{relDay(d, today.value, settings.value.general.dateFormat)}<span class="n">{parseDateStr(d).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</span></div>
        <div class="rows">
          {ev.map((o) => <div key={o.key} class="row" role="button" tabIndex={0} onClick={() => openEvent(o.eventId)} onKeyDown={(e) => { if (e.key === 'Enter') openEvent(o.eventId); }}><span class="agenda-time mono">{o.allDay ? 'All day' : `${fmtTime(o.startTime!, tf)}`}</span><i class="cat-dot" style={{ background: colorOf(o.categoryId) }} /><div class="row-main"><div class="row-title">{o.title}</div>{(o.location || o.recurring) && <div class="row-meta">{o.location && <span class="m"><Icon name="map-pin" size={12} />{o.location}</span>}{o.recurring && <span class="m"><Icon name="repeat" size={12} />Repeats</span>}</div>}</div></div>)}
          {tk.map((t) => <div key={t.id} class="row" role="button" tabIndex={0} onClick={() => openTask(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') openTask(t.id); }}><span class="agenda-time mono">{t.startTime ? fmtTime(t.startTime, tf) : 'Task'}</span><Icon name={t.status === 'done' ? 'circle-check' : 'circle'} size={16} class="faint" /><div class="row-main"><div class="row-title" style={t.status === 'done' ? { textDecoration: 'line-through', color: 'var(--text-3)' } : undefined}>{t.title}</div></div></div>)}
        </div></section>
    ))}</div>
  );
}
