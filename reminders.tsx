import { call } from '../api';
import { fmtTime, relDay } from '../../shared/dates';
import type { ReminderView } from '../../shared/types';
import { fail, openEvent, openTask, settings, toast, today } from '../store';
import { Icon, MenuItem, Popover, ago, plural, useData } from '../ui';

function when(r: ReminderView): string {
  const g = settings.value.general;
  const d = new Date(r.fireAt);
  const day = relDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, today.value, g.dateFormat);
  return `${day} at ${fmtTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, g.timeFormat)}`;
}
export function snoozeOptions(): { label: string; minutes: number }[] {
  const n = new Date();
  const tomorrow9 = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 9, 0).getTime();
  return [
    { label: '10 minutes', minutes: 10 }, { label: '30 minutes', minutes: 30 }, { label: '1 hour', minutes: 60 }, { label: '3 hours', minutes: 180 },
    { label: 'Tomorrow morning', minutes: Math.round((tomorrow9 - n.getTime()) / 60000) },
  ];
}
export function SnoozeMenu({ id, small }: { id: string; small?: boolean }) {
  return (
    <Popover trigger={({ toggle }) => <button class={`btn ${small ? 'sm' : ''}`} onClick={toggle}><Icon name="clock" size={14} />Snooze</button>}>
      {(close) => snoozeOptions().map((o) => <MenuItem key={o.label} close={close} onClick={() => void call('reminders.snooze', id, o.minutes).then(() => toast(`Snoozed for ${o.label.toLowerCase()}`)).catch(fail)}>{o.label}</MenuItem>)}
    </Popover>
  );
}

export function RemindersView() {
  const attention = useData(() => call('reminders.list', 'attention')) ?? [];
  const upcoming = useData(() => call('reminders.list', 'upcoming')) ?? [];
  const history = useData(() => call('reminders.list', 'history')) ?? [];
  const past = history.filter((h) => h.acknowledgedAt);
  return (
    <div class="page narrow">
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Needs your attention</span><span class="sec-count">{attention.length}</span><span class="spacer" />
          {attention.length > 1 && <button class="btn ghost sm" onClick={() => void call('reminders.ackAll').catch(fail)}>Mark all as done</button>}</div>
        {attention.length === 0 ? <div class="sec-empty">You’re all caught up.</div> : (
          <div class="rows" role="list">{attention.map((r) => (
            <div key={r.id} class="row" role="listitem" style={{ cursor: 'pointer' }} onClick={() => (r.eventId ? openEvent(r.eventId) : openTask(r.taskId!))}>
              <Icon name="bell-ring" size={18} class="flag p3" />
              <div class="row-main"><div class="row-title">{r.taskTitle}</div><div class="row-meta"><span>Fired {ago(r.firedAt ?? r.fireAt)}</span>{r.snoozeCount > 0 && <span>snoozed {plural(r.snoozeCount, 'time')}</span>}</div></div>
              <div style={{ display: 'flex', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                <SnoozeMenu id={r.id} small />
                <button class="btn sm" onClick={() => void call('reminders.ack', r.id).catch(fail)}><Icon name="check" size={14} />Dismiss</button>
              </div>
            </div>
          ))}</div>
        )}
      </section>
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Upcoming</span><span class="sec-count">{upcoming.length}</span></div>
        {upcoming.length === 0 ? <div class="sec-empty">No reminders scheduled. Open a task, set a due date, and add one.</div> : (
          <div class="rows" role="list">{upcoming.map((r) => (
            <div key={r.id} class="row" role="listitem" style={{ cursor: 'pointer' }} onClick={() => (r.eventId ? openEvent(r.eventId) : openTask(r.taskId!))}>
              <Icon name="bell" size={18} class="faint" />
              <div class="row-main"><div class="row-title">{r.taskTitle}</div><div class="row-meta"><span>{when(r)}</span>{r.snoozeCount > 0 && <span>snoozed</span>}</div></div>
            </div>
          ))}</div>
        )}
      </section>
      <section class="sec">
        <div class="sec-head"><span class="sec-title">History</span><span class="sec-count">{past.length}</span></div>
        {past.length === 0 ? <div class="sec-empty">Reminders you’ve dealt with will be listed here.</div> : (
          <div class="rows" role="list">{past.slice(0, 40).map((r) => (
            <div key={r.id} class="row" role="listitem" style={{ cursor: 'pointer' }} onClick={() => (r.eventId ? openEvent(r.eventId) : openTask(r.taskId!))}>
              <Icon name="circle-check" size={18} class="faint" />
              <div class="row-main"><div class="row-title" style={{ color: 'var(--text-2)' }}>{r.taskTitle}</div><div class="row-meta"><span>{when({ ...r, fireAt: r.firedAt ?? r.fireAt })}</span></div></div>
            </div>
          ))}</div>
        )}
      </section>
    </div>
  );
}
