import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import type { Category, Tag } from '../../shared/types';

type Row = Record<string, any>;
const OPEN = "t.status != 'done' AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.parent_id IS NULL";
const toCategory = (r: Row): Category => ({ id: r.id, name: r.name, color: r.color, sortOrder: r.sort_order, taskCount: r.task_count ?? 0 });

export class CategoryService {
  constructor(private m: DatabaseManager, private now: () => number = Date.now) {}

  list(): Category[] {
    return (this.m.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM tasks t WHERE t.category_id = c.id AND ${OPEN}) AS task_count FROM categories c ORDER BY c.sort_order, c.name COLLATE NOCASE`).all() as Row[]).map(toCategory);
  }
  private get(id: string): Category {
    const r = this.m.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM tasks t WHERE t.category_id = c.id AND ${OPEN}) AS task_count FROM categories c WHERE c.id = ?`).get(id) as Row | undefined;
    if (!r) throw new Error('Category not found.');
    return toCategory(r);
  }
  private clean(name: string, color: string) {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!n) throw new Error('A category needs a name.');
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Pick a valid colour.');
    return { n, color: color.toLowerCase() };
  }
  create(name: string, color: string): Category {
    const { n, color: c } = this.clean(name, color);
    const id = randomUUID();
    return this.m.tx(() => {
      if (this.m.db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE').get(n)) throw new Error(`A category called “${n}” already exists.`);
      const order = ((this.m.db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1024 AS v FROM categories').get() as Row).v) as number;
      this.m.db.prepare('INSERT INTO categories (id, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?)').run(id, n, c, order, this.now());
      return this.get(id);
    }, ['categories']);
  }
  update(id: string, patch: { name?: string; color?: string }): Category {
    return this.m.tx(() => {
      const cur = this.get(id);
      const { n, color } = this.clean(patch.name ?? cur.name, patch.color ?? cur.color);
      const clash = this.m.db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id != ?').get(n, id);
      if (clash) throw new Error(`A category called “${n}” already exists.`);
      this.m.db.prepare('UPDATE categories SET name = ?, color = ? WHERE id = ?').run(n, color, id);
      return this.get(id);
    }, ['categories', 'tasks']);
  }
  /** Tasks keep existing; they just become uncategorised. Returns how many were affected. */
  delete(id: string): number {
    return this.m.tx(() => {
      const n = (this.m.db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE category_id = ? AND deleted_at IS NULL').get(id) as Row).c as number;
      this.m.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      return n;
    }, ['categories', 'tasks']);
  }
  tags(): Tag[] {
    return (this.m.db.prepare(`SELECT g.*, (SELECT COUNT(*) FROM task_tags tt JOIN tasks t ON t.id = tt.task_id WHERE tt.tag_id = g.id AND ${OPEN}) AS task_count FROM tags g ORDER BY g.name COLLATE NOCASE`).all() as Row[])
      .map((r) => ({ id: r.id, name: r.name, color: r.color, taskCount: r.task_count }));
  }
}
