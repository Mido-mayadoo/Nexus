import type { CategoryService } from './categories';
import type { EventService } from './events';
import type { TaskService } from './tasks';
import type { SearchResults, Task } from '../../shared/types';

function score(t: Task, q: string): number {
  const title = t.title.toLowerCase();
  let s = 0;
  if (title === q) s += 120;
  else if (title.startsWith(q)) s += 100;
  else if (title.split(/[\s\-_/]+/).some((w) => w.startsWith(q))) s += 60;
  else if (title.includes(q)) s += 40;
  else if (t.tags.some((g) => g.toLowerCase().includes(q))) s += 20;
  else s += 10; // matched in notes
  if (t.status !== 'done') s += 8;
  if (t.parentId) s -= 3;
  return s;
}

export class SearchService {
  constructor(private tasks: TaskService, private cats: CategoryService, private events?: EventService) {}

  query(raw: string): SearchResults {
    const q = raw.trim();
    if (!q) return { tasks: [], events: [], categories: [], tags: [] };
    const lower = q.toLowerCase();
    const hits = this.tasks.list({ scope: 'all', q, includeSubtasks: true, limit: 200 })
      .map((t) => ({ t, s: score(t, lower) }))
      .sort((a, b) => b.s - a.s || b.t.updatedAt - a.t.updatedAt)
      .slice(0, 12)
      .map((x) => x.t);
    return {
      tasks: hits,
      events: this.events?.search(q) ?? [],
      categories: this.cats.list().filter((c) => c.name.toLowerCase().includes(lower)).slice(0, 4),
      tags: this.cats.tags().filter((g) => g.name.toLowerCase().includes(lower.replace(/^#/, ''))).slice(0, 4),
    };
  }
}
