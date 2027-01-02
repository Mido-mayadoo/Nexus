import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import type { ReminderService } from './reminders';
import { addDays, diffDays, isDateStr, isTimeStr, localMs, todayStr } from '../../shared/dates';
import { nextOccurrence, normalizeRecurrence, withAnchor } from '../../shared/recurrence';
import type { MoveTarget, Overview, Priority, Recurrence, Task, TaskCounts, TaskDetail, TaskFilter, TaskInput, TaskPatch, TaskStatus } from '../../shared/types';

type Row = Record<string, any>;
const SEP = '\u001f';

const SELECT = `SELECT t.*,
  (SELECT COUNT(*) FROM tasks s WHERE s.parent_id = t.id AND s.deleted_at IS NULL) AS sub_total,
  (SELECT COUNT(*) FROM tasks s WHERE s.parent_id = t.id AND s.deleted_at IS NULL AND s.status = 'done') AS sub_done,
  (SELECT group_concat(g.name, char(31)) FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id = t.id) AS tag_names
  FROM tasks t`;

function jparse<T>(s: string | null): T | null {
  if (!s) return null;
  try { return JSON.parse(s) as T; } catch { return null; }
}
export function rowToTask(r: Row): Task {
  return {
    id: r.id, parentId: r.parent_id, categoryId: r.category_id, projectId: r.project_id ?? null, title: r.title, notes: r.notes,
    status: r.status, priority: r.priority as Priority, progress: r.progress ?? 0,
    startDate: r.start_date, dueDate: r.due_date, startTime: r.start_time, endTime: r.end_time,
    estimateMin: r.estimate_min, recurrence: jparse<Recurrence>(r.recurrence), reminderOffsets: jparse<number[]>(r.reminder_offsets) ?? [],
    completedAt: r.completed_at, archivedAt: r.archived_at, deletedAt: r.deleted_at,
    sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at,
    tags: r.tag_names ? String(r.tag_names).split(SEP).sort((a, b) => a.localeCompare(b)) : [],
    subtaskTotal: r.sub_total ?? 0, subtaskDone: r.sub_done ?? 0,
  };
}

const cleanTitle = (s: unknown): string => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!t) throw new Error('A task needs a title.');
  return t;
};
const cleanTag = (s: string) => String(s).replace(/^#/, '').trim().replace(/\s+/g, '-').slice(0, 40);
const dateOrNull = (v: unknown) => (v == null || v === '' ? null : isDateStr(v) ? v : (() => { throw new Error(`“${v}” is not a valid date.`); })());
const timeOrNull = (v: unknown) => (v == null || v === '' ? null : isTimeStr(v) ? v : (() => { throw new Error(`“${v}” is not a valid time.`); })());
const priorityOf = (v: unknown): Priority => { const n = Math.round(Number(v) || 0); return (n < 0 ? 0 : n > 4 ? 4 : n) as Priority; };
const pctOf = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
const estimateOf = (v: unknown) => { if (v == null || v === '') return null; const n = Math.round(Number(v)); return n >= 1 ? Math.min(n, 60 * 24 * 7) : null; };
const offsetsOf = (v: unknown): number[] => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 60 * 24 * 60).map(Math.round))].sort((a, b) => a - b);
const marks = (n: number) => Array(n).fill('?').join(',');
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export class TaskService {
  constructor(private m: DatabaseManager, private reminders: ReminderService, private now: () => number = Date.now) {}
  private get db() { return this.m.db; }
  private today() { return todayStr(this.now()); }
  private row(id: string): Row | undefined { return this.db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as Row | undefined; }
  private mustRow(id: string): Row { const r = this.row(id); if (!r) throw new Error('That task no longer exists.'); return r; }

  // ── reading ─────────────────────────────────────────────────
  list(f: TaskFilter = {}): Task[] {
    const where: string[] = [];
    const p: any[] = [];
    const today = this.today();
    switch (f.scope ?? 'open') {
      case 'open': where.push("t.status != 'done' AND t.archived_at IS NULL AND t.deleted_at IS NULL"); break;
      case 'done': where.push("t.status = 'done' AND t.archived_at IS NULL AND t.deleted_at IS NULL"); break;
      case 'all': where.push('t.archived_at IS NULL AND t.deleted_at IS NULL'); break;
      case 'archived': where.push('t.archived_at IS NOT NULL AND t.deleted_at IS NULL'); break;
      case 'trash': where.push('t.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tasks pp WHERE pp.id = t.parent_id AND pp.deleted_at IS NOT NULL)'); break;
    }
    if (f.scope !== 'trash' && !f.includeSubtasks) where.push('t.parent_id IS NULL');
    if (f.categoryId === 'none') where.push('t.category_id IS NULL');
    else if (f.categoryId) { where.push('t.category_id = ?'); p.push(f.categoryId); }
    if (f.projectId) { where.push('t.project_id = ?'); p.push(f.projectId); }
    if (f.dueFrom) { where.push('t.due_date >= ?'); p.push(f.dueFrom); }
    if (f.dueTo) { where.push('t.due_date <= ?'); p.push(f.dueTo); }
    if (f.tag) { where.push('EXISTS (SELECT 1 FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id = t.id AND g.name = ? COLLATE NOCASE)'); p.push(f.tag); }
    if (f.priority?.length) { where.push(`t.priority IN (${marks(f.priority.length)})`); p.push(...f.priority); }
    switch (f.due) {
      case 'overdue': where.push('t.due_date IS NOT NULL AND t.due_date < ?'); p.push(today); break;
      case 'today': where.push('t.due_date = ?'); p.push(today); break;
      case 'now': where.push('t.due_date IS NOT NULL AND t.due_date <= ?'); p.push(today); break;
      case 'week': where.push('t.due_date BETWEEN ? AND ?'); p.push(today, addDays(today, 6)); break;
      case 'upcoming': where.push('t.due_date > ?'); p.push(today); break;
      case 'none': where.push('t.due_date IS NULL'); break;
    }
    for (const tok of (f.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      where.push("(t.title LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id = t.id AND g.name LIKE ? ESCAPE '\\'))");
      p.push(like(tok), like(tok), like(tok));
    }
    const dir = (def: 'ASC' | 'DESC') => (f.dir ? (f.dir === 'desc' ? 'DESC' : 'ASC') : def);
    const order = {
      manual: `t.sort_order ${dir('ASC')}, t.created_at`,
      due: `(t.due_date IS NULL), t.due_date ${dir('ASC')}, (t.start_time IS NULL), t.start_time ${dir('ASC')}, t.priority DESC, t.sort_order`,
      priority: `t.priority ${dir('DESC')}, (t.due_date IS NULL), t.due_date, t.sort_order`,
      created: `t.created_at ${dir('DESC')}`,
      updated: `t.updated_at ${dir('DESC')}`,
      completed: `t.completed_at ${dir('DESC')}`,
      title: `t.title COLLATE NOCASE ${dir('ASC')}`,
    }[f.sort ?? 'manual'];
    const limit = f.limit ? ` LIMIT ${Math.max(1, Math.min(5000, Math.floor(f.limit)))}` : '';
    const sql = `${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order}${limit}`;
    return (this.db.prepare(sql).all(...p) as Row[]).map(rowToTask);
  }

  get(id: string): TaskDetail | null {
    const r = this.row(id);
    if (!r) return null;
    const subs = this.db.prepare(`${SELECT} WHERE t.parent_id = ? AND t.deleted_at IS NULL ORDER BY t.sort_order, t.created_at`).all(id) as Row[];
    return { ...rowToTask(r), subtasks: subs.map(rowToTask) };
  }

  // ── writing ─────────────────────────────────────────────────
  private categoryOrNull(id: string | null | undefined): string | null {
    if (!id) return null;
    if (!this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new Error('That category no longer exists.');
    return id;
  }
  private projectOrNull(id: string | null | undefined): string | null {
    if (!id) return null;
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) throw new Error('That project no longer exists.');
    return id;
  }
  private nextOrder(): number { return (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1024 AS v FROM tasks').get() as Row).v; }

  private insertRow(r: Row) {
    this.db.prepare(`INSERT INTO tasks (id, parent_id, category_id, project_id, title, notes, status, priority, progress, start_date, due_date, start_time, end_time,
      estimate_min, recurrence, reminder_offsets, completed_at, archived_at, deleted_at, sort_order, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(r.id, r.parent_id ?? null, r.category_id ?? null, r.project_id ?? null, r.title, r.notes ?? '', r.status, r.priority, r.progress ?? 0, r.start_date ?? null, r.due_date ?? null,
        r.start_time ?? null, r.end_time ?? null, r.estimate_min ?? null, r.recurrence ?? null, r.reminder_offsets ?? null, r.completed_at ?? null,
        r.archived_at ?? null, r.deleted_at ?? null, r.sort_order, r.created_at, r.updated_at);
  }

  create(input: TaskInput): Task {
    return this.m.tx(() => {
      const title = cleanTitle(input.title);
      const now = this.now();
      const id = randomUUID();
      const parentId = input.parentId ?? null;
      if (parentId) {
        const p = this.row(parentId);
        if (!p || p.deleted_at) throw new Error('The parent task no longer exists.');
        if (p.parent_id) throw new Error('Subtasks can only go one level deep.');
      }
      let dueDate = dateOrNull(input.dueDate);
      const recurrence = normalizeRecurrence(input.recurrence);
      if (recurrence && !dueDate) dueDate = this.today();
      const startTime = timeOrNull(input.startTime);
      let endTime = timeOrNull(input.endTime);
      if (endTime && (!startTime || endTime <= startTime)) endTime = null;
      let status: TaskStatus = input.status ?? 'todo';
      let progress = pctOf(input.progress);
      if (progress === 100) status = 'done';
      if (status === 'done') progress = 100; else if (progress > 0 && status === 'todo') status = 'doing';
      this.insertRow({
        id, parent_id: parentId, category_id: this.categoryOrNull(input.categoryId), project_id: this.projectOrNull(input.projectId), title, notes: String(input.notes ?? '').slice(0, 200_000),
        status, priority: priorityOf(input.priority), progress, start_date: dateOrNull(input.startDate), due_date: dueDate, start_time: startTime, end_time: endTime,
        estimate_min: estimateOf(input.estimateMin), recurrence: recurrence ? JSON.stringify(withAnchor(recurrence, dueDate)) : null,
        reminder_offsets: JSON.stringify(offsetsOf(input.reminderOffsets)), completed_at: status === 'done' ? now : null,
        sort_order: this.nextOrder(), created_at: now, updated_at: now,
      });
      if (input.tags?.length) this.setTags(id, input.tags);
      this.reminders.syncTask(id);
      return rowToTask(this.mustRow(id));
    }, ['tasks', 'tags', 'reminders']);
  }

  update(id: string, patch: TaskPatch): Task {
    return this.m.tx(() => {
      const cur = this.mustRow(id);
      const sets: string[] = [];
      const vals: any[] = [];
      const set = (col: string, v: any) => { sets.push(`${col} = ?`); vals.push(v); };
      let dueDate: string | null = cur.due_date;
      let startTime: string | null = cur.start_time;
      let endTime: string | null = cur.end_time;
      if ('title' in patch) set('title', cleanTitle(patch.title));
      if ('notes' in patch) set('notes', String(patch.notes ?? '').slice(0, 200_000));
      if ('priority' in patch) set('priority', priorityOf(patch.priority));
      let wantStatus = patch.status;
      if ('progress' in patch) {
        const pc = pctOf(patch.progress);
        set('progress', pc);
        if (pc === 100) wantStatus = 'done'; // 100% means finished
        else if (!patch.status && cur.status === 'done') wantStatus = pc > 0 ? 'doing' : 'todo'; // dragging a finished task back re-opens it
        else if (!patch.status && cur.status === 'todo' && pc > 0) wantStatus = 'doing'; // starting work moves it to In progress
      }
      if ('categoryId' in patch) set('category_id', this.categoryOrNull(patch.categoryId));
      if ('projectId' in patch) set('project_id', this.projectOrNull(patch.projectId));
      if ('startDate' in patch) set('start_date', dateOrNull(patch.startDate));
      if ('dueDate' in patch) { dueDate = dateOrNull(patch.dueDate); set('due_date', dueDate); }
      if ('startTime' in patch) { startTime = timeOrNull(patch.startTime); set('start_time', startTime); }
      if ('endTime' in patch) endTime = timeOrNull(patch.endTime);
      if (endTime && (!startTime || endTime <= startTime)) endTime = null;
      if (endTime !== cur.end_time) set('end_time', endTime);
      if ('estimateMin' in patch) set('estimate_min', estimateOf(patch.estimateMin));
      if ('recurrence' in patch) {
        const r = normalizeRecurrence(patch.recurrence);
        if (r && !dueDate) { dueDate = this.today(); set('due_date', dueDate); }
        set('recurrence', r ? JSON.stringify(withAnchor(r, dueDate)) : null);
      }
      if ('reminderOffsets' in patch) set('reminder_offsets', JSON.stringify(offsetsOf(patch.reminderOffsets)));
      set('updated_at', this.now());
      this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
      if ('tags' in patch) this.setTags(id, patch.tags ?? []);
      if (patch.addTags?.length) this.addTags(id, patch.addTags);
      if (wantStatus && wantStatus !== cur.status) this.applyStatus(id, wantStatus);
      else if ('dueDate' in patch || 'startTime' in patch || 'reminderOffsets' in patch) this.reminders.syncTask(id);
      return rowToTask(this.mustRow(id));
    }, ['tasks', 'tags', 'reminders']);
  }

  /** Completes or re-opens. Completing a repeating task creates its next occurrence. */
  toggle(id: string): { task: Task; next: Task | null } {
    return this.m.tx(() => {
      const cur = this.mustRow(id);
      const next = this.applyStatus(id, cur.status === 'done' ? 'todo' : 'done');
      return { task: rowToTask(this.mustRow(id)), next: next ? rowToTask(this.mustRow(next.id)) : null };
    }, ['tasks', 'reminders']);
  }

  private applyStatus(id: string, status: TaskStatus): Row | null {
    const cur = this.mustRow(id);
    const now = this.now();
    if (status === 'done') {
      this.db.prepare("UPDATE tasks SET status = 'done', completed_at = ?, progress = 100, updated_at = ? WHERE id = ?").run(now, now, id);
      this.reminders.resolveForTask(id);
      return cur.recurrence && !cur.parent_id ? this.spawnNext(cur) : null;
    }
    this.db.prepare('UPDATE tasks SET status = ?, completed_at = NULL, progress = CASE WHEN progress = 100 THEN 0 ELSE progress END, updated_at = ? WHERE id = ?').run(status, now, id);
    this.reminders.syncTask(id);
    return null;
  }

  private spawnNext(cur: Row): Row | null {
    const rule = jparse<Recurrence>(cur.recurrence);
    if (!rule) return null;
    const today = this.today();
    let nextDue = nextOccurrence(rule, cur.due_date ?? today, today);
    for (let guard = 0; nextDue && nextDue <= today && guard < 2000; guard++) nextDue = nextOccurrence(rule, nextDue, today); // completed late → skip past occurrences
    if (!nextDue) return null;
    const delta = cur.start_date && cur.due_date ? diffDays(cur.due_date, cur.start_date) : null;
    const now = this.now();
    const id = randomUUID();
    this.insertRow({ ...cur, id, status: 'todo', progress: 0, completed_at: null, archived_at: null, deleted_at: null, due_date: nextDue, start_date: delta !== null ? addDays(nextDue, -delta) : null, created_at: now, updated_at: now });
    this.copyTags(cur.id, id);
    this.copySubtasks(cur.id, id);
    this.db.prepare('UPDATE tasks SET recurrence = NULL WHERE id = ?').run(cur.id); // the finished instance no longer repeats
    this.reminders.syncTask(id);
    return { id };
  }

  duplicate(id: string): Task {
    return this.m.tx(() => {
      const cur = this.mustRow(id);
      const now = this.now();
      const nid = randomUUID();
      this.insertRow({ ...cur, id: nid, title: `${cur.title} (copy)`.slice(0, 500), status: 'todo', progress: 0, completed_at: null, archived_at: null, deleted_at: null, sort_order: this.slot({ afterId: id, exclude: nid, status: 'todo' }), created_at: now, updated_at: now });
      this.copyTags(id, nid);
      this.copySubtasks(id, nid);
      this.reminders.syncTask(nid);
      return rowToTask(this.mustRow(nid));
    }, ['tasks', 'tags', 'reminders']);
  }
  private copyTags(from: string, to: string) {
    this.db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) SELECT ?, tag_id FROM task_tags WHERE task_id = ?').run(to, from);
  }
  private copySubtasks(from: string, to: string) {
    const subs = this.db.prepare('SELECT * FROM tasks WHERE parent_id = ? AND deleted_at IS NULL ORDER BY sort_order').all(from) as Row[];
    const now = this.now();
    for (const s of subs) {
      const sid = randomUUID();
      this.insertRow({ ...s, id: sid, parent_id: to, status: 'todo', progress: 0, completed_at: null, recurrence: null, created_at: now, updated_at: now });
      this.copyTags(s.id, sid);
    }
  }

  // ── tags ────────────────────────────────────────────────────
  private tagId(name: string): string {
    const f = this.db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(name) as Row | undefined;
    if (f) return f.id;
    const id = randomUUID();
    this.db.prepare('INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, NULL, ?)').run(id, name, this.now());
    return id;
  }
  private setTags(taskId: string, names: string[]) {
    const clean = [...new Map(names.map(cleanTag).filter(Boolean).map((n) => [n.toLowerCase(), n] as const)).values()];
    this.db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(taskId);
    for (const n of clean) this.db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)').run(taskId, this.tagId(n));
    this.dropOrphanTags();
  }
  private addTags(taskId: string, names: string[]) {
    for (const n of names.map(cleanTag).filter(Boolean)) this.db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)').run(taskId, this.tagId(n));
  }
  private dropOrphanTags() { this.db.exec('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM task_tags)'); }

  // ── ordering (drag and drop) ────────────────────────────────
  private slot(o: { beforeId?: string | null; afterId?: string | null; exclude: string; status?: string }, retried = false): number {
    const col = o.status ? ' AND status = ?' : '';
    const base = `FROM tasks WHERE parent_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND id != ?${col}`;
    const args = (...extra: any[]) => [o.exclude, ...(o.status ? [o.status] : []), ...extra];
    const orderOf = (id: string) => (this.db.prepare('SELECT sort_order AS v FROM tasks WHERE id = ?').get(id) as Row | undefined)?.v as number | undefined;
    let a: number | null = null, b: number | null = null;
    if (o.afterId && orderOf(o.afterId) !== undefined) {
      a = orderOf(o.afterId)!;
      b = ((this.db.prepare(`SELECT MIN(sort_order) AS v ${base} AND sort_order > ?`).get(...args(a)) as Row).v ?? null) as number | null;
      if (b === null) return a + 1024;
    } else if (o.beforeId && orderOf(o.beforeId) !== undefined) {
      b = orderOf(o.beforeId)!;
      a = ((this.db.prepare(`SELECT MAX(sort_order) AS v ${base} AND sort_order < ?`).get(...args(b)) as Row).v ?? null) as number | null;
      if (a === null) return b - 1024;
    } else {
      return (((this.db.prepare(`SELECT MAX(sort_order) AS v ${base}`).get(...args()) as Row).v ?? 0) as number) + 1024;
    }
    if (b! - a! < 1e-6 && !retried) { this.renumber(); return this.slot(o, true); }
    return (a! + b!) / 2;
  }
  private renumber() {
    const ids = this.db.prepare('SELECT id FROM tasks ORDER BY sort_order, created_at').all() as Row[];
    const up = this.db.prepare('UPDATE tasks SET sort_order = ? WHERE id = ?');
    ids.forEach((r, i) => up.run((i + 1) * 1024, r.id));
  }
  move(id: string, to: MoveTarget): void {
    this.m.tx(() => {
      const cur = this.mustRow(id);
      if (to.status && to.status !== cur.status) this.applyStatus(id, to.status);
      const order = this.slot({ beforeId: to.beforeId, afterId: to.afterId, exclude: id, status: to.status ?? cur.status });
      this.db.prepare('UPDATE tasks SET sort_order = ?, updated_at = ? WHERE id = ?').run(order, this.now(), id);
    }, ['tasks', 'reminders']);
  }

  // ── bulk, archive, trash ────────────────────────────────────
  bulkUpdate(ids: string[], patch: TaskPatch): number {
    return this.m.tx(() => {
      let n = 0;
      for (const id of ids) if (this.row(id)) { this.update(id, patch); n++; }
      return n;
    }, ['tasks', 'tags', 'reminders']);
  }
  archive(ids: string[], archived: boolean): number {
    if (!ids.length) return 0;
    return this.m.tx(() => {
      const now = this.now();
      const r = this.db.prepare(`UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id IN (${marks(ids.length)}) AND deleted_at IS NULL`).run(archived ? now : null, now, ...ids);
      this.db.prepare(`UPDATE tasks SET archived_at = ? WHERE parent_id IN (${marks(ids.length)}) AND deleted_at IS NULL`).run(archived ? now : null, ...ids);
      if (archived) this.reminders.cancelForTasks(ids); else ids.forEach((id) => this.reminders.syncTask(id));
      return Number(r.changes);
    }, ['tasks', 'reminders']);
  }
  trash(ids: string[]): number {
    if (!ids.length) return 0;
    return this.m.tx(() => {
      const now = this.now();
      const r = this.db.prepare(`UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id IN (${marks(ids.length)}) AND deleted_at IS NULL`).run(now, now, ...ids);
      this.db.prepare(`UPDATE tasks SET deleted_at = ? WHERE parent_id IN (${marks(ids.length)}) AND deleted_at IS NULL`).run(now, ...ids);
      this.reminders.cancelForTasks(ids);
      return Number(r.changes);
    }, ['tasks', 'tags', 'reminders']);
  }
  restore(ids: string[]): number {
    if (!ids.length) return 0;
    return this.m.tx(() => {
      let n = 0;
      const now = this.now();
      for (const id of ids) {
        const r = this.db.prepare('SELECT parent_id, deleted_at FROM tasks WHERE id = ? AND deleted_at IS NOT NULL').get(id) as Row | undefined;
        if (!r) continue;
        const targets = [id];
        if (r.parent_id) { // restoring a subtask also brings back a trashed parent
          const pp = this.db.prepare('SELECT deleted_at FROM tasks WHERE id = ? AND deleted_at IS NOT NULL').get(r.parent_id) as Row | undefined;
          if (pp) targets.push(r.parent_id);
        }
        for (const t of targets) {
          const d = (this.db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(t) as Row).deleted_at;
          this.db.prepare('UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ? OR (parent_id = ? AND deleted_at = ?)').run(now, t, t, d);
          this.reminders.syncTask(t);
        }
        n++;
      }
      return n;
    }, ['tasks', 'tags', 'reminders']);
  }
  /** Permanent deletion — only ever applies to tasks already in the trash. */
  purge(ids: string[]): number {
    if (!ids.length) return 0;
    return this.m.tx(() => {
      const r = this.db.prepare(`DELETE FROM tasks WHERE id IN (${marks(ids.length)}) AND deleted_at IS NOT NULL`).run(...ids);
      this.dropOrphanTags();
      return Number(r.changes);
    }, ['tasks', 'tags', 'reminders']);
  }
  emptyTrash(): number {
    return this.m.tx(() => {
      const n = (this.db.prepare('SELECT COUNT(*) AS c FROM tasks t WHERE t.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tasks pp WHERE pp.id = t.parent_id AND pp.deleted_at IS NOT NULL)').get() as Row).c as number;
      this.db.prepare('DELETE FROM tasks WHERE deleted_at IS NOT NULL').run();
      this.dropOrphanTags();
      return n;
    }, ['tasks', 'tags', 'reminders']);
  }
  /** Trash older than `days` is removed for good (run once at startup). */
  purgeOldTrash(days = 30): number {
    return this.m.tx(() => {
      const r = this.db.prepare('DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(this.now() - days * 86_400_000);
      if (Number(r.changes)) this.dropOrphanTags();
      return Number(r.changes);
    }, []);
  }

  // ── numbers for the sidebar and dashboard ───────────────────
  counts(): TaskCounts {
    const today = this.today();
    const n = (where: string, ...p: any[]) => (this.db.prepare(`SELECT COUNT(*) AS c FROM tasks t WHERE t.parent_id IS NULL AND ${where}`).get(...p) as Row).c as number;
    const live = 't.archived_at IS NULL AND t.deleted_at IS NULL';
    return {
      today: n(`t.status != 'done' AND ${live} AND t.due_date = ?`, today),
      overdue: n(`t.status != 'done' AND ${live} AND t.due_date < ?`, today),
      open: n(`t.status != 'done' AND ${live}`),
      week: n(`t.status != 'done' AND ${live} AND t.due_date BETWEEN ? AND ?`, today, addDays(today, 6)),
      done: n(`t.status = 'done' AND ${live}`),
      archived: n('t.archived_at IS NOT NULL AND t.deleted_at IS NULL'),
      trash: (this.db.prepare('SELECT COUNT(*) AS c FROM tasks t WHERE t.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tasks pp WHERE pp.id = t.parent_id AND pp.deleted_at IS NOT NULL)').get() as Row).c as number,
    };
  }

  overview(): Overview {
    const today = this.today();
    const one = (sql: string, ...p: any[]) => (this.db.prepare(sql).get(...p) as Row).c as number;
    const base = 'FROM tasks t WHERE t.parent_id IS NULL AND t.deleted_at IS NULL';
    const from = addDays(today, -60);
    const perDay = new Map<string, number>(
      (this.db.prepare(`SELECT date(t.completed_at / 1000, 'unixepoch', 'localtime') AS d, COUNT(*) AS c ${base} AND t.status = 'done' AND t.completed_at >= ? GROUP BY d`).all(localMs(from)) as Row[]).map((r) => [r.d, r.c]),
    );
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    let streak = 0;
    for (let i = perDay.get(today) ? 0 : 1; i < 60; i++) { if (perDay.get(addDays(today, -i))) streak++; else break; }
    return {
      today,
      dueToday: one(`SELECT COUNT(*) AS c ${base} AND t.archived_at IS NULL AND t.due_date = ?`, today),
      doneToday: one(`SELECT COUNT(*) AS c ${base} AND t.archived_at IS NULL AND t.due_date = ? AND t.status = 'done'`, today),
      overdue: one(`SELECT COUNT(*) AS c ${base} AND t.archived_at IS NULL AND t.status != 'done' AND t.due_date < ?`, today),
      completedByDay: days.map((date) => ({ date, count: perDay.get(date) ?? 0 })),
      streakDays: streak,
    };
  }
}
