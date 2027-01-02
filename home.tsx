import { call } from '../api';
import { addDays, relDay } from '../../shared/dates';
import { fmtTime, weekdayOf, WEEKDAYS_SHORT, parseDateStr } from '../../shared/dates';
import { TaskRow } from '../components/task';
import { QuickAdd } from './tasks';
import { attention, go, openEvent, settings, today, clock } from '../store';
import { Icon, Kbd, Ring, plural, useData } from '../ui';

const greeting = (h: number) => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

export function Home() {
  const name = settings.value.profile.name;
  const now = new Date(clock.value);
  const g = settings.value.general;
  const ov = useData(() => call('tasks.overview'));
  const dueNow = useData(() => call('tasks.list', { scope: 'open', due: 'now', sort: 'due' })) ?? [];
  const priority = useData(() => call('tasks.list', { scope: 'open', priority: [3, 4], sort: 'priority', limit: 6 })) ?? [];
  const cal = useData(() => call('calendar.range', today.value, addDays(today.value, 14)));
  const nowHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const upEvents = (cal?.events ?? []).filter((o) => o.allDay || o.startDate > today.value || (o.endTime ?? '23:59') > nowHM).slice(0, 5);
  const upcomingAll = useData(() => call('tasks.list', { scope: 'open', due: 'upcoming', sort: 'due', limit: 10 })) ?? [];
  const recent = useData(() => call('tasks.list', { scope: 'done', sort: 'completed', limit: 5 })) ?? [];
  const upcoming = upcomingAll.filter((t) => !priority.some((p) => p.id === t.id)).slice(0, 6);
  const overdue = dueNow.filter((t) => t.dueDate! < today.value);
  const dueToday = dueNow.filter((t) => t.dueDate === today.value);
  const high = dueToday.filter((t) => t.priority >= 3).length;
  const week = ov?.completedByDay ?? [];
  const weekTotal = week.reduce((a, b) => a + b.count, 0);
  const max = Math.max(1, ...week.map((d) => d.count));

  const lead = !ov ? ' ' : ov.dueToday === 0 && ov.overdue === 0 ? 'Nothing is due today.' : ov.dueToday > 0 && ov.doneToday === ov.dueToday ? 'Everything due today is done.' : `${plural(dueToday.length, 'task')} left today${high ? `, ${high} high priority` : ''}.`;
  const dateText = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const timeText = fmtTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, g.timeFormat);

  return (
    <div class="page">
      <header class="home-head">
        <div>
          <h1 class="greet">{greeting(now.getHours())}{name ? <>, <span class="name">{name}</span></> : ''}</h1>
          <p class="sub">{dateText}<span class="mono">{timeText}</span></p>
        </div>
      </header>

      {attention.value.length > 0 && (
        <button class="callout" style={{ width: '100%', textAlign: 'left', marginBottom: 22 }} onClick={() => go({ view: 'reminders' })}>
          <Icon name="bell-ring" size={18} /><span><b>{plural(attention.value.length, 'reminder')}</b> waiting for you — {attention.value[0].taskTitle}{attention.value.length > 1 ? ` and ${attention.value.length - 1} more` : ''}</span>
        </button>
      )}

      <div class="home-grid">
        <div>
          <QuickAdd extra={() => ({ dueDate: today.value })} placeholder="Add to today — or say when: “Call Anna tomorrow 5pm !high”" />
          {overdue.length > 0 && (
            <section class="sec" style={{ marginTop: 18 }}>
              <div class="sec-head"><span class="sec-title" style={{ color: 'var(--danger)' }}>Overdue</span><span class="sec-count">{overdue.length}</span><span class="spacer" />
                <button class="btn ghost sm" onClick={() => go({ view: 'tasks', smart: 'today' })}>Review<Icon name="arrow-right" size={13} /></button></div>
              <div class="rows" role="list">{overdue.map((t) => <TaskRow key={t.id} t={t} />)}</div>
            </section>
          )}
          <section class="sec" style={{ marginTop: overdue.length ? 0 : 18 }}>
            <div class="sec-head"><span class="sec-title">Today</span><span class="sec-count">{dueToday.length}</span></div>
            {dueToday.length ? <div class="rows" role="list">{dueToday.map((t) => <TaskRow key={t.id} t={t} />)}</div> : (
              <div class="empty" style={{ padding: '28px 10px' }}><Icon name="circle-check" size={26} /><div class="big">{ov && ov.doneToday > 0 ? 'All clear for today' : 'Nothing planned for today'}</div>
                Type above to add something, or press <Kbd keys={settings.value.shortcuts.palette} /> to search everything.</div>
            )}
          </section>
        </div>

        <aside>
          <div class="day">
            <Ring value={ov?.doneToday ?? 0} total={ov?.dueToday ?? 0} />
            <div class="day-text">
              <div class="lead">{lead}</div>
              <div class="meta">
                {ov && ov.overdue > 0 && <span style={{ color: 'var(--danger)' }}>{ov.overdue} overdue</span>}
                {ov && ov.streakDays >= 2 && <span class="streak"><Icon name="flame" size={14} />{ov.streakDays}-day streak</span>}
                {ov && ov.overdue === 0 && ov.streakDays < 2 && <span>Small steps count.</span>}
              </div>
            </div>
          </div>

          <section class="sec week">
            <div class="week-head"><b>This week</b><span>{weekTotal === 0 ? 'No completions yet' : `${weekTotal} completed`}</span></div>
            <div class="bars" role="img" aria-label={`Tasks completed per day this week: ${week.map((d) => `${WEEKDAYS_SHORT[weekdayOf(d.date)]} ${d.count}`).join(', ')}`}>
              {week.map((d) => (
                <div key={d.date} class={`bar ${d.date === today.value ? 'today' : ''}`} title={`${parseDateStr(d.date).toLocaleDateString(undefined, { weekday: 'long' })}: ${plural(d.count, 'task')} completed`}>
                  <i style={{ height: `${Math.max(4, (d.count / max) * 52)}px` }} />{WEEKDAYS_SHORT[weekdayOf(d.date)][0]}
                </div>
              ))}
            </div>
          </section>

          {upEvents.length > 0 && (
            <section class="sec">
              <div class="sec-head"><span class="sec-title">Upcoming events</span><span class="spacer" /><button class="btn ghost sm" onClick={() => go({ view: 'calendar' })}>Calendar</button></div>
              <div class="rows" role="list">{upEvents.map((o) => (
                <div key={o.key} class="row" role="button" tabIndex={0} onClick={() => openEvent(o.eventId)} onKeyDown={(e) => { if (e.key === 'Enter') openEvent(o.eventId); }}>
                  <i class="cat-dot" style={{ background: 'var(--accent)', margin: 0 }} />
                  <div class="row-main"><div class="row-title">{o.title}</div><div class="row-meta"><span class="m"><Icon name="calendar" size={13} />{relDay(o.startDate, today.value, g.dateFormat)}</span>{!o.allDay && o.startTime && <span class="m"><Icon name="clock" size={13} /><span class="t">{fmtTime(o.startTime, g.timeFormat)}</span></span>}{o.location && <span class="m"><Icon name="map-pin" size={12} />{o.location}</span>}</div></div>
                </div>
              ))}</div>
            </section>
          )}
          {priority.length > 0 && (
            <section class="sec">
              <div class="sec-head"><span class="sec-title">Priority</span><span class="sec-count">{priority.length}</span></div>
              <div class="rows" role="list">{priority.map((t) => <TaskRow key={t.id} t={t} showCategory={false} />)}</div>
            </section>
          )}
          {upcoming.length > 0 && (
            <section class="sec">
              <div class="sec-head"><span class="sec-title">Coming up</span><span class="spacer" /><button class="btn ghost sm" onClick={() => go({ view: 'tasks', smart: 'week' })}>See all</button></div>
              <div class="rows" role="list">{upcoming.map((t) => <TaskRow key={t.id} t={t} showCategory={false} />)}</div>
            </section>
          )}
          {recent.length > 0 && (
            <section class="sec">
              <div class="sec-head"><span class="sec-title">Recently completed</span><span class="spacer" /><button class="btn ghost sm" onClick={() => go({ view: 'tasks', smart: 'done' })}>See all</button></div>
              <div class="rows" role="list">{recent.map((t) => <TaskRow key={t.id} t={t} showCategory={false} />)}</div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
