import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import { localMs } from '../../shared/dates';
import { nextOccurrence } from '../../shared/recurrence';
import type { Recurrence, ReminderView } from '../../shared/types';

export interface ReminderConfig { allDayTime: string; nagEveryMin: number; enabled: boolean }
type Row = Record<string, any>;

// A reminder belongs to a task or to a calendar event. Both are joined so either kind reads the same.
const FROM = `FROM reminders r LEFT JOIN tasks t ON t.id = r.task_id LEFT JOIN events e ON e.id = r.event_id`;
const LIVE = `(t.id IS NULL OR t.deleted_at IS NULL) AND (e.id IS NULL OR e.deleted_at IS NULL)`;
const SELECT = `SELECT r.*, COALESCE(t.title, e.title) AS task_title, COALESCE(t.due_date, r.occurrence) AS task_due_date, COALESCE(t.start_time, e.start_time) AS task_start_time ${FROM}`;

const toView = (r: Row): ReminderView => ({
  id: r.id, taskId: r.task_id ?? null, eventId: r.event_id ?? null, taskTitle: r.task_title, taskDueDate: r.task_due_date, taskStartTime: r.task_start_time,
  offsetMin: r.offset_min, fireAt: r.fire_at, status: r.status, firedAt: r.fired_at, acknowledgedAt: r.acknowledged_at, snoozeCount: r.snooze_count,
});

/**
 * Reminders are rows in the database, so they survive restarts, crashes and reboots.
 * One timer is armed for the *next* due reminder only — nothing polls in the background.
 */
export class ReminderService {
  private timer: NodeJS.Timeout | null = null;
  onFire: (fired: ReminderView[], meta: { nag: boolean }) => void = () => {};

  constructor(private m: DatabaseManager, private cfg: () => ReminderConfig, private now: () => number = Date.now) {}

  /** Fires anything that came due while the app was closed, then arms the timer. */
  start() {
    this.m.onChange((d) => { if (d.includes('reminders') || d.includes('*')) this.arm(); });
    this.tick();
  }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  // ── schedule maintenance (called by the task / event services inside their transactions) ──
  syncTask(taskId: string): void {
    const db = this.m.db;
    db.prepare("DELETE FROM reminders WHERE task_id = ? AND status = 'pending'").run(taskId);
    const t = db.prepare('SELECT due_date, start_time, status, reminder_offsets, deleted_at, archived_at FROM tasks WHERE id = ?').get(taskId) as Row | undefined;
    if (!t || t.status === 'done' || t.deleted_at || t.archived_at || !t.due_date || !t.reminder_offsets) return;
    let offsets: number[] = [];
    try { offsets = JSON.parse(t.reminder_offsets); } catch { return; }
    const base = localMs(t.due_date, t.start_time ?? this.cfg().allDayTime);
    const now = this.now();
    const ins = db.prepare('INSERT INTO reminders (id, task_id, offset_min, fire_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const off of new Set(offsets)) {
      const fireAt = base - off * 60_000;
      if (fireAt > now) ins.run(randomUUID(), taskId, off, fireAt, 'pending', now);
    }
  }
  /** Schedules reminders for the next upcoming occurrence of an event (for repeating events, the following one is scheduled after each fires). */
  syncEvent(eventId: string): void {
    const db = this.m.db;
    db.prepare("DELETE FROM reminders WHERE event_id = ? AND status = 'pending'").run(eventId);
    const e = db.prepare('SELECT start_date, start_time, all_day, recurrence, reminder_offsets FROM events WHERE id = ? AND deleted_at IS NULL').get(eventId) as Row | undefined;
    if (!e || !e.reminder_offsets) return;
    let offsets: number[] = [];
    let rule: Recurrence | null = null;
    try { offsets = JSON.parse(e.reminder_offsets); rule = e.recurrence ? JSON.parse(e.recurrence) : null; } catch { return; }
    if (!offsets.length) return;
    const base = (d: string) => localMs(d, e.all_day ? this.cfg().allDayTime : e.start_time);
    const now = this.now();
    const latest = Math.min(...offsets) * 60_000; // the last reminder for an occurrence fires this long before it starts
    let d: string | null = e.start_date;
    for (let guard = 0; d && base(d) - latest <= now && guard < 6000; guard++) d = rule ? nextOccurrence(rule, d) : null;
    if (!d) return;
    const ins = db.prepare('INSERT INTO reminders (id, event_id, occurrence, offset_min, fire_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const off of new Set(offsets)) {
      const fireAt = base(d) - off * 60_000;
      if (fireAt > now) ins.run(randomUUID(), eventId, d, off, fireAt, 'pending', now);
    }
  }
  /** The task was completed: drop what hasn't fired, acknowledge what has. */
  resolveForTask(taskId: string): void {
    const db = this.m.db;
    db.prepare("DELETE FROM reminders WHERE task_id = ? AND status = 'pending'").run(taskId);
    db.prepare("UPDATE reminders SET status = 'done', acknowledged_at = ? WHERE task_id = ? AND status = 'fired'").run(this.now(), taskId);
  }
  cancelForTasks(ids: string[]): void {
    const del = this.m.db.prepare("DELETE FROM reminders WHERE task_id = ? AND status = 'pending'");
    for (const id of ids) del.run(id);
  }
  cancelForEvent(id: string): void {
    this.m.db.prepare("DELETE FROM reminders WHERE event_id = ? AND status = 'pending'").run(id);
  }

  // ── firing ──────────────────────────────────────────────────
  private query(where: string, params: any[]): Row[] {
    return this.m.db.prepare(`${SELECT} ${where}`).all(...params) as Row[];
  }

  /** Processes everything due right now. Public so the app can call it after sleep/resume and tests can drive it. */
  tick(): ReminderView[] {
    if (!this.m.isOpen) return [];
    const now = this.now();
    const cfg = this.cfg();
    const due = this.query(`WHERE ${LIVE} AND r.status = 'pending' AND r.fire_at <= ? ORDER BY r.fire_at`, [now]);
    const nag = cfg.nagEveryMin > 0
      ? this.query(`WHERE ${LIVE} AND r.status = 'fired' AND r.acknowledged_at IS NULL AND COALESCE(r.last_notified_at, r.fired_at, 0) <= ? ORDER BY r.fire_at`, [now - cfg.nagEveryMin * 60_000])
      : [];
    if (due.length || nag.length) {
      this.m.tx(() => {
        const fire = this.m.db.prepare("UPDATE reminders SET status = 'fired', fired_at = ?, last_notified_at = ? WHERE id = ?");
        for (const r of due) fire.run(now, now, r.id);
        const again = this.m.db.prepare('UPDATE reminders SET last_notified_at = ?, nag_count = nag_count + 1 WHERE id = ?');
        for (const r of nag) again.run(now, r.id);
        for (const id of new Set(due.filter((r) => r.event_id).map((r) => r.event_id as string))) this.syncEvent(id); // line up the next occurrence
      }, ['reminders']);
    }
    this.arm();
    const fired = due.map((r) => toView({ ...r, status: 'fired', fired_at: now }));
    const nagged = nag.map(toView);
    if (cfg.enabled) {
      if (fired.length) this.onFire(fired, { nag: false });
      if (nagged.length) this.onFire(nagged, { nag: true });
    }
    return [...fired, ...nagged];
  }

  private arm() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.m.isOpen) return;
    const db = this.m.db;
    const cfg = this.cfg();
    let next: number | null = null;
    const p = db.prepare(`SELECT MIN(r.fire_at) AS v ${FROM} WHERE ${LIVE} AND r.status = 'pending'`).get() as Row;
    if (p?.v != null) next = p.v;
    if (cfg.nagEveryMin > 0) {
      const n = db.prepare(`SELECT MIN(COALESCE(r.last_notified_at, r.fired_at)) AS v ${FROM} WHERE ${LIVE} AND r.status = 'fired' AND r.acknowledged_at IS NULL`).get() as Row;
      if (n?.v != null) { const at = n.v + cfg.nagEveryMin * 60_000; next = next === null ? at : Math.min(next, at); }
    }
    if (next === null) return; // nothing scheduled → no timer at all
    const delay = Math.min(Math.max(next - this.now(), 250), 6 * 3_600_000); // re-check at least every 6 h (clock changes, sleep)
    this.timer = setTimeout(() => this.tick(), delay);
    this.timer.unref?.();
  }

  // ── reading & acting ────────────────────────────────────────
  list(scope: 'attention' | 'upcoming' | 'history'): ReminderView[] {
    const where = {
      attention: `WHERE ${LIVE} AND r.status = 'fired' AND r.acknowledged_at IS NULL ORDER BY r.fired_at DESC`,
      upcoming: `WHERE ${LIVE} AND r.status = 'pending' ORDER BY r.fire_at ASC LIMIT 200`,
      history: `WHERE ${LIVE} AND r.status IN ('fired','done') ORDER BY r.fired_at DESC LIMIT 200`,
    }[scope];
    return this.query(where, []).map(toView);
  }
  ack(id: string) {
    this.m.tx(() => { this.m.db.prepare("UPDATE reminders SET status = 'done', acknowledged_at = ? WHERE id = ? AND status = 'fired'").run(this.now(), id); }, ['reminders']);
  }
  ackAll() {
    this.m.tx(() => { this.m.db.prepare("UPDATE reminders SET status = 'done', acknowledged_at = ? WHERE status = 'fired' AND acknowledged_at IS NULL").run(this.now()); }, ['reminders']);
  }
  snooze(id: string, minutes: number) {
    const mins = Math.max(1, Math.min(10_080, Math.round(minutes)));
    this.m.tx(() => {
      this.m.db.prepare("UPDATE reminders SET status = 'pending', fire_at = ?, acknowledged_at = NULL, last_notified_at = NULL, snooze_count = snooze_count + 1 WHERE id = ? AND status IN ('fired','pending')")
        .run(this.now() + mins * 60_000, id);
    }, ['reminders']);
  }
}
