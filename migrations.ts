import type { DatabaseSync } from 'node:sqlite';

export interface Migration { version: number; name: string; up: (db: DatabaseSync) => void }

/**
 * Append-only. Never edit a migration that has shipped — add a new one.
 * Each runs inside its own transaction, after an automatic pre-migration backup.
 */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'core schema: settings, categories, tags, tasks, reminders',
    up: (db) =>
      db.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

      CREATE TABLE categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        color TEXT NOT NULL,
        sort_order REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        color TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
        priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
        start_date TEXT,
        due_date TEXT,
        start_time TEXT,
        end_time TEXT,
        estimate_min INTEGER,
        recurrence TEXT,
        reminder_offsets TEXT,
        completed_at INTEGER,
        archived_at INTEGER,
        deleted_at INTEGER,
        sort_order REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_tasks_due ON tasks(due_date);
      CREATE INDEX idx_tasks_parent ON tasks(parent_id);
      CREATE INDEX idx_tasks_state ON tasks(status, archived_at, deleted_at);
      CREATE INDEX idx_tasks_completed ON tasks(completed_at);
      CREATE TABLE task_tags (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (task_id, tag_id)
      );
      CREATE TABLE reminders (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        offset_min INTEGER NOT NULL DEFAULT 0,
        fire_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','fired','done')),
        fired_at INTEGER,
        last_notified_at INTEGER,
        acknowledged_at INTEGER,
        snooze_count INTEGER NOT NULL DEFAULT 0,
        nag_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_reminders_due ON reminders(status, fire_at);
      CREATE INDEX idx_reminders_task ON reminders(task_id);
    `),
  },
  {
    version: 2,
    name: 'per-task percent complete',
    up: (db) =>
      db.exec(`
      ALTER TABLE tasks ADD COLUMN progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100);
      UPDATE tasks SET progress = 100 WHERE status = 'done';
    `),
  },
  {
    version: 3,
    name: 'calendar events, and reminders that can belong to an event',
    up: (db) =>
      db.exec(`
      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0,1)),
        start_date TEXT NOT NULL,
        start_time TEXT,
        end_date TEXT NOT NULL,
        end_time TEXT,
        category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
        recurrence TEXT,
        reminder_offsets TEXT,
        deleted_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_events_start ON events(start_date);
      CREATE TABLE reminders_new (
        id TEXT PRIMARY KEY,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
        occurrence TEXT,
        offset_min INTEGER NOT NULL DEFAULT 0,
        fire_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','fired','done')),
        fired_at INTEGER,
        last_notified_at INTEGER,
        acknowledged_at INTEGER,
        snooze_count INTEGER NOT NULL DEFAULT 0,
        nag_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        CHECK (task_id IS NOT NULL OR event_id IS NOT NULL)
      );
      INSERT INTO reminders_new (id, task_id, offset_min, fire_at, status, fired_at, last_notified_at, acknowledged_at, snooze_count, nag_count, created_at)
        SELECT id, task_id, offset_min, fire_at, status, fired_at, last_notified_at, acknowledged_at, snooze_count, nag_count, created_at FROM reminders;
      DROP TABLE reminders;
      ALTER TABLE reminders_new RENAME TO reminders;
      CREATE INDEX idx_reminders_due ON reminders(status, fire_at);
      CREATE INDEX idx_reminders_task ON reminders(task_id);
      CREATE INDEX idx_reminders_event ON reminders(event_id);
    `),
  },
  {
    version: 4,
    name: 'projects',
    up: (db) =>
      db.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        notes TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','archived')),
        deadline TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
      CREATE INDEX idx_tasks_project ON tasks(project_id);
    `),
  },
];
