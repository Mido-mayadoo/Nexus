import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import type { ReminderService } from './reminders';
import { addDays, diffDays, isDateStr, isTimeStr, localMs, pad2 } from '../../shared/dates';
import { nextOccurrence, normalizeRecurrence, withAnchor } from '../../shared/recurrence';
import type { CalendarEvent, Conflict, ConflictQuery, EventInput, EventOccurrence, EventPatch, Recurrence } from '../../shared/types';

type Row = Record<string, any>;
const jparse = <T,>(s: string | null): T | null => { if (!s) return null; try { return JSON.parse(s) as T; } catch { return null; } };
const toEvent = (r: Row): CalendarEvent => ({
  id: r.id, title: r.title, notes: r.notes, location: r.location, allDay: !!r.all_day,
  startDate: r.start_date, startTime: r.start_time, endDate: r.end_date, endTime: r.end_time,
  categoryId: r.category_id, recurrence: jparse<Recurrence>(r.recurrence), reminderOffsets: jparse<number[]>(r.reminder_offsets) ?? [],
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const offsetsOf = (v: unknown): number[] => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 60 * 24 * 60).map(Math.round))].sort((a, b) => a - b);
const plusMinutes = (t: string, add: number) => { const [h, m] = t.split(':').map(Number); const total = Math.min(23 * 60 + 59, h * 60 + m + add); return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`; };

export class EventService {
  constructor(private m: DatabaseManager, private reminders: ReminderService, private now: () => number = Date.now) {}
  private get db() { return this.m.db; }

  private row(id: string): Row | undefined { return this.db.prepare('SELECT * FROM events WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined; }
  get(id: string): CalendarEvent | null { const r = this.row(id); return r ? toEvent(r) : null; }

  /** Validates a complete event and fills in sensible defaults (e.g. a one-hour length). */
  private normalize(e: EventInput): Required<Omit<EventInput, 'recurrence'>> & { recurrence: Recurrence | null } {
    const title = String(e.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!title) throw new Error('An event needs a title.');
    if (!isDateStr(e.startDate)) throw new Error('Choose a valid start date.');
    const endDate = e.endDate ?? e.startDate;
    if (!isDateStr(endDate)) throw new Error('Choose a valid end date.');
    if (endDate < e.startDate) throw new Error('The event can’t end before it starts.');
    const allDay = !!e.allDay;
    let startTime: string | null = null, endTime: string | null = null;
    if (!allDay) {
      startTime = e.startTime ?? '09:00';
      if (!isTimeStr(startTime)) throw new Error('Choose a valid start time.');
      endTime = e.endTime ?? plusMinutes(startTime, 60);
      if (!isTimeStr(endTime)) throw new Error('Choose a valid end time.');
      if (endDate === e.startDate && endTime <= startTime) throw new Error('The event must end after it starts.');
    }
    if (e.categoryId && !this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(e.categoryId)) throw new Error('That category no longer exists.');
    const rule = normalizeRecurrence(e.recurrence);
    return {
      title, notes: String(e.notes ?? '').slice(0, 100_000), location: String(e.location ?? '').slice(0, 300), allDay,
      startDate: e.startDate, startTime, endDate, endTime, categoryId: e.categoryId ?? null,
      recurrence: rule ? withAnchor(rule, e.startDate) : null, reminderOffsets: offsetsOf(e.reminderOffsets),
    };
  }
  private write(id: string, n: ReturnType<EventService['normalize']>, create: boolean) {
    const now = this.now();
    const cols = [n.title, n.notes, n.location, n.allDay ? 1 : 0, n.startDate, n.startTime, n.endDate, n.endTime, n.categoryId, n.recurrence ? JSON.stringify(n.recurrence) : null, JSON.stringify(n.reminderOffsets)];
    if (create) this.db.prepare('INSERT INTO events (title, notes, location, all_day, start_date, start_time, end_date, end_time, category_id, recurrence, reminder_offsets, id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...cols, id, now, now);
    else this.db.prepare('UPDATE events SET title=?, notes=?, location=?, all_day=?, start_date=?, start_time=?, end_date=?, end_time=?, category_id=?, recurrence=?, reminder_offsets=?, updated_at=? WHERE id=?').run(...cols, now, id);
    this.reminders.syncEvent(id);
  }

  create(input: EventInput): CalendarEvent {
    return this.m.tx(() => { const id = randomUUID(); this.write(id, this.normalize(input), true); return toEvent(this.row(id)!); }, ['events', 'reminders']);
  }
  update(id: string, patch: EventPatch): CalendarEvent {
    return this.m.tx(() => {
      const cur = this.get(id);
      if (!cur) throw new Error('That event no longer exists.');
      const merged: EventInput = { ...cur, ...patch };
      if (patch.allDay === false && patch.startTime === undefined) merged.startTime = cur.startTime ?? '09:00';
      // moving the start without saying where the end goes keeps the event's length
      if (patch.startDate && patch.endDate === undefined) merged.endDate = addDays(patch.startDate, diffDays(cur.endDate, cur.startDate));
      this.write(id, this.normalize(merged), false);
      return toEvent(this.row(id)!);
    }, ['events', 'reminders']);
  }
  delete(id: string): void {
    this.m.tx(() => { this.db.prepare('UPDATE events SET deleted_at = ?, updated_at = ? WHERE id = ?').run(this.now(), this.now(), id); this.reminders.cancelForEvent(id); }, ['events', 'reminders']);
  }
  restore(id: string): void {
    this.m.tx(() => { this.db.prepare('UPDATE events SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(this.now(), id); this.reminders.syncEvent(id); }, ['events', 'reminders']);
  }
  purgeOld(days = 30): number {
    return Number(this.db.prepare('DELETE FROM events WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(this.now() - days * 86_400_000).changes);
  }
  search(q: string): CalendarEvent[] {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return (this.db.prepare("SELECT * FROM events WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\') ORDER BY start_date DESC LIMIT 6").all(like, like) as Row[]).map(toEvent);
  }

  /** Every occurrence that touches [from, to], repeating events expanded. */
  occurrences(from: string, to: string): EventOccurrence[] {
    const out: EventOccurrence[] = [];
    const rows = this.db.prepare('SELECT * FROM events WHERE deleted_at IS NULL AND start_date <= ? AND (recurrence IS NOT NULL OR end_date >= ?)').all(to, from) as Row[];
    for (const r of rows) {
      const e = toEvent(r);
      const span = diffDays(e.endDate, e.startDate);
      const push = (d: string) => out.push({
        key: `${e.id}@${d}`, eventId: e.id, title: e.title, allDay: e.allDay, startDate: d, startTime: e.startTime, endDate: addDays(d, span), endTime: e.endTime,
        categoryId: e.categoryId, location: e.location, recurring: !!e.recurrence,
      });
      if (!e.recurrence) { push(e.startDate); continue; }
      let d: string | null = e.startDate;
      for (let guard = 0; d && d <= to && guard < 6000; guard++) {
        if (addDays(d, span) >= from) push(d);
        d = nextOccurrence(e.recurrence, d);
      }
    }
    return out.sort((a, b) => a.startDate.localeCompare(b.startDate) || Number(b.allDay) - Number(a.allDay) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
  }

  /** Timed events and timed tasks that overlap the proposed slot. Advisory only: nothing is ever blocked or moved. */
  conflicts(q: ConflictQuery): Conflict[] {
    if (q.allDay || !q.startTime) return [];
    const endDate = q.endDate ?? q.startDate;
    const s = localMs(q.startDate, q.startTime), en = localMs(endDate, q.endTime ?? q.startTime);
    if (en <= s) return [];
    const out: Conflict[] = [];
    for (const o of this.occurrences(addDays(q.startDate, -1), endDate)) {
      if (o.allDay || o.eventId === q.excludeEventId || !o.startTime || !o.endTime) continue;
      if (localMs(o.startDate, o.startTime) < en && localMs(o.endDate, o.endTime) > s) out.push({ kind: 'event', id: o.eventId, title: o.title, startTime: o.startTime, endTime: o.endTime });
    }
    const tasks = this.db.prepare("SELECT id, title, due_date, start_time, end_time, estimate_min FROM tasks WHERE start_time IS NOT NULL AND status != 'done' AND deleted_at IS NULL AND archived_at IS NULL AND due_date BETWEEN ? AND ?").all(q.startDate, endDate) as Row[];
    for (const t of tasks) {
      const ts = localMs(t.due_date, t.start_time);
      const te = t.end_time ? localMs(t.due_date, t.end_time) : ts + (t.estimate_min ?? 30) * 60_000;
      if (ts < en && te > s) out.push({ kind: 'task', id: t.id, title: t.title, startTime: t.start_time, endTime: t.end_time ?? plusMinutes(t.start_time, t.estimate_min ?? 30) });
    }
    return out;
  }
}
