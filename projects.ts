import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import { isDateStr, todayStr } from '../../shared/dates';
import type { Project, ProjectInput } from '../../shared/types';

type Row = Record<string, any>;
const LIVE = "t.parent_id IS NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL";
const toProject = (r: Row): Project => ({
  id: r.id, name: r.name, notes: r.notes, color: r.color, status: r.status, deadline: r.deadline, createdAt: r.created_at,
  taskTotal: r.total ?? 0, taskDone: r.done ?? 0, overdue: r.overdue ?? 0, progress: Math.round(r.avg_progress ?? 0),
});

export class ProjectService {
  constructor(private m: DatabaseManager, private now: () => number = Date.now) {}
  private select(where = '') {
    return `SELECT p.*,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND ${LIVE}) AS total,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND ${LIVE} AND t.status = 'done') AS done,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND ${LIVE} AND t.status != 'done' AND t.due_date < ?) AS overdue,
      (SELECT AVG(t.progress) FROM tasks t WHERE t.project_id = p.id AND ${LIVE}) AS avg_progress
      FROM projects p ${where}`;
  }
  list(): Project[] {
    return (this.m.db.prepare(`${this.select()} ORDER BY (p.status = 'active') DESC, p.name COLLATE NOCASE`).all(todayStr(this.now())) as Row[]).map(toProject);
  }
  private get(id: string): Project {
    const r = this.m.db.prepare(this.select('WHERE p.id = ?')).get(todayStr(this.now()), id) as Row | undefined;
    if (!r) throw new Error('That project no longer exists.');
    return toProject(r);
  }
  private clean(i: ProjectInput) {
    const name = String(i.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) throw new Error('A project needs a name.');
    if (!/^#[0-9a-fA-F]{6}$/.test(i.color)) throw new Error('Pick a valid colour.');
    if (i.deadline && !isDateStr(i.deadline)) throw new Error('Choose a valid deadline.');
    return { name, color: i.color.toLowerCase(), notes: String(i.notes ?? '').slice(0, 20_000), deadline: i.deadline || null, status: i.status ?? 'active' };
  }
  create(input: ProjectInput): Project {
    const c = this.clean(input);
    return this.m.tx(() => {
      if (this.m.db.prepare('SELECT 1 FROM projects WHERE name = ? COLLATE NOCASE').get(c.name)) throw new Error(`A project called “${c.name}” already exists.`);
      const id = randomUUID(), now = this.now();
      this.m.db.prepare('INSERT INTO projects (id, name, notes, color, status, deadline, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id, c.name, c.notes, c.color, c.status, c.deadline, now, now);
      return this.get(id);
    }, ['projects']);
  }
  update(id: string, patch: Partial<ProjectInput>): Project {
    return this.m.tx(() => {
      const cur = this.get(id);
      const c = this.clean({ name: cur.name, color: cur.color, notes: cur.notes, deadline: cur.deadline, status: cur.status, ...patch });
      if (this.m.db.prepare('SELECT 1 FROM projects WHERE name = ? COLLATE NOCASE AND id != ?').get(c.name, id)) throw new Error(`A project called “${c.name}” already exists.`);
      this.m.db.prepare('UPDATE projects SET name=?, notes=?, color=?, status=?, deadline=?, updated_at=? WHERE id=?').run(c.name, c.notes, c.color, c.status, c.deadline, this.now(), id);
      return this.get(id);
    }, ['projects', 'tasks']);
  }
  /** Tasks stay; they just leave the project. Returns how many were affected. */
  delete(id: string): number {
    return this.m.tx(() => {
      const n = (this.m.db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE project_id = ? AND deleted_at IS NULL').get(id) as Row).c as number;
      this.m.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      return n;
    }, ['projects', 'tasks']);
  }
}
