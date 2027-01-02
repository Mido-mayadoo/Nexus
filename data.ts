import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '../database/connection';
import type { BackupService } from './backup';
import type { CategoryService } from './categories';
import type { ReminderService } from './reminders';
import type { TaskService } from './tasks';
import { writeFileAtomic } from '../fsutil';
import { CATEGORY_COLORS } from '../../shared/defaults';
import { isDateStr } from '../../shared/dates';
import type { ImportResult, Priority, TaskStatus } from '../../shared/types';

type Row = Record<string, any>;
/** Dependency order: parents before children. Add new tables here when a migration introduces them. */
const TABLES = ['categories', 'tags', 'projects', 'tasks', 'events', 'task_tags', 'settings'] as const;
const FORMAT = 1;

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export class DataService {
  constructor(
    private m: DatabaseManager,
    private tasks: TaskService,
    private cats: CategoryService,
    private reminders: ReminderService,
    private backup: BackupService,
    private now: () => number = Date.now,
    private appVersion = '0.0.0',
  ) {}

  integrityCheck(): { ok: boolean; message: string } {
    const rows = this.m.db.prepare('PRAGMA integrity_check').all() as Row[];
    const msgs = rows.map((r) => String(r.integrity_check));
    const fk = this.m.db.prepare('PRAGMA foreign_key_check').all() as Row[];
    if (msgs.length === 1 && msgs[0] === 'ok' && !fk.length) return { ok: true, message: 'Your data passed every integrity check.' };
    return { ok: false, message: [...msgs.filter((x) => x !== 'ok'), ...(fk.length ? [`${fk.length} broken link(s) between records`] : [])].join('; ') };
  }

  // ── JSON ────────────────────────────────────────────────────
  dump(): Row {
    const tables: Record<string, Row[]> = {};
    for (const t of TABLES) tables[t] = (this.m.db.prepare(`SELECT * FROM ${t}`).all() as Row[]).map((r) => ({ ...r }));
    return { app: 'NEXUS', format: FORMAT, appVersion: this.appVersion, schemaVersion: this.m.schemaVersion(), exportedAt: new Date(this.now()).toISOString(), tables };
  }
  exportJson(file: string): void {
    writeFileAtomic(file, JSON.stringify(this.dump(), null, 2));
  }

  /** Adds records from a NEXUS JSON export. Existing records are never overwritten or removed. */
  importJson(file: string): ImportResult {
    let data: Row;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('That file is not valid JSON.'); }
    if (data?.app !== 'NEXUS' || data.format !== FORMAT || typeof data.tables !== 'object') throw new Error('That file is not a NEXUS export.');
    if (data.schemaVersion > this.m.latestVersion) throw new Error('That export came from a newer version of NEXUS. Update NEXUS first.');
    const safety = this.backup.createBackup('pre-import');
    const inserted: Record<string, number> = {};
    let skipped = 0;
    const touched: string[] = [];
    const touchedEvents: string[] = [];
    this.m.tx(() => {
      const known = (t: string) => new Set((this.m.db.prepare(`SELECT id FROM ${t}`).all() as Row[]).map((r) => r.id));
      for (const table of TABLES) {
        if (table === 'settings') continue; // preferences stay as they are on this machine
        const rows: Row[] = Array.isArray(data.tables[table]) ? data.tables[table] : [];
        const cols = (this.m.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((c) => c.name as string);
        let list = rows.filter((r) => r && typeof r === 'object');
        const cats = known('categories');
        const projs = known('projects');
        let tasksKnown = known('tasks');
        const tagsKnown = known('tags');
        if (table === 'tasks') list = [...list].sort((a, b) => Number(!!a.parent_id) - Number(!!b.parent_id));
        let n = 0;
        for (const r of list) {
          const row: Row = { ...r };
          if (table === 'tasks') {
            if (row.category_id && !cats.has(row.category_id)) row.category_id = null;
            if (row.project_id && !projs.has(row.project_id)) row.project_id = null;
            if (row.parent_id && !tasksKnown.has(row.parent_id)) { skipped++; continue; }
          }
          if (table === 'events' && row.category_id && !cats.has(row.category_id)) row.category_id = null;
          if (table === 'task_tags' && !(tasksKnown.has(row.task_id) && tagsKnown.has(row.tag_id))) { skipped++; continue; }
          const use = cols.filter((c) => c in row);
          if (!use.length) { skipped++; continue; }
          const vals = use.map((c) => (typeof row[c] === 'boolean' ? Number(row[c]) : typeof row[c] === 'object' && row[c] !== null ? JSON.stringify(row[c]) : row[c] ?? null));
          const res = this.m.db.prepare(`INSERT OR IGNORE INTO ${table} (${use.join(',')}) VALUES (${use.map(() => '?').join(',')})`).run(...vals);
          if (Number(res.changes)) {
            n++;
            if (table === 'tasks') { tasksKnown.add(row.id); touched.push(row.id); }
            if (table === 'events') touchedEvents.push(row.id);
          } else skipped++;
        }
        inserted[table] = n;
      }
      for (const id of touched) this.reminders.syncTask(id); // fresh reminders for future times only
      for (const id of touchedEvents) this.reminders.syncEvent(id);
    }, ['*']);
    return { source: file, inserted, skipped, safetyBackup: safety.path };
  }

  // ── CSV ─────────────────────────────────────────────────────
  exportCsv(file: string): number {
    const rows = this.m.db.prepare(`SELECT t.*, c.name AS category_name, pr.name AS project_name,
      (SELECT group_concat(g.name, ', ') FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id = t.id) AS tag_names,
      p.title AS parent_title
      FROM tasks t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN projects pr ON pr.id = t.project_id LEFT JOIN tasks p ON p.id = t.parent_id
      WHERE t.deleted_at IS NULL ORDER BY t.created_at`).all() as Row[];
    const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : '');
    const out: (string | number | null)[][] = [[
      'title', 'notes', 'status', 'priority', 'progress', 'category', 'project', 'tags', 'due_date', 'start_time', 'end_time', 'estimate_min', 'repeats', 'parent_task', 'completed_at', 'created_at',
    ]];
    for (const r of rows) {
      out.push([r.title, r.notes, r.status, r.priority, r.progress, r.category_name, r.project_name, r.tag_names, r.due_date, r.start_time, r.end_time, r.estimate_min, r.recurrence, r.parent_title, iso(r.completed_at), iso(r.created_at)]);
    }
    writeFileAtomic(file, toCsv(out));
    return rows.length;
  }

  /** Creates tasks from a CSV with a header row. Only "title" is required; matching columns are used when present. */
  importCsv(file: string): ImportResult {
    const rows = parseCsv(fs.readFileSync(file, 'utf8'));
    if (rows.length < 2) throw new Error('That CSV has no rows to import.');
    const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
    const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
    const iTitle = col('title', 'name', 'task', 'subject');
    if (iTitle < 0) throw new Error('The CSV needs a “title” column.');
    const iNotes = col('notes', 'description', 'details'), iStatus = col('status', 'state', 'done', 'completed');
    const iPrio = col('priority'), iProg = col('progress', 'percent_complete', 'complete'), iCat = col('category', 'list', 'project'), iTags = col('tags', 'labels');
    const iDue = col('due_date', 'due', 'date', 'deadline'), iStart = col('start_time'), iEnd = col('end_time'), iEst = col('estimate_min', 'estimate');
    const safety = this.backup.createBackup('pre-import');
    let made = 0, skipped = 0;
    const catIds = new Map(this.cats.list().map((c) => [c.name.toLowerCase(), c.id]));
    this.m.tx(() => {
      for (const r of rows.slice(1)) {
        const get = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
        const title = get(iTitle);
        if (!title) { skipped++; continue; }
        const catName = get(iCat);
        let categoryId: string | null = null;
        if (catName) {
          categoryId = catIds.get(catName.toLowerCase()) ?? null;
          if (!categoryId) { categoryId = this.cats.create(catName, CATEGORY_COLORS[catIds.size % CATEGORY_COLORS.length]).id; catIds.set(catName.toLowerCase(), categoryId); }
        }
        const st = get(iStatus).toLowerCase();
        const status: TaskStatus = ['done', 'completed', 'complete', 'true', 'yes', 'x', '1'].includes(st) ? 'done' : st === 'doing' || st === 'in progress' ? 'doing' : 'todo';
        const pw = get(iPrio).toLowerCase();
        const priority = ({ urgent: 4, high: 3, medium: 2, med: 2, low: 1, none: 0 } as Record<string, number>)[pw] ?? (/^[0-4]$/.test(pw) ? +pw : 0);
        let due = get(iDue);
        const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(due);
        if (us) due = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
        due = due.slice(0, 10);
        const time = (s: string) => (/^\d{1,2}:\d{2}$/.test(s) ? s.padStart(5, '0') : null);
        try {
          this.tasks.create({
            title, notes: get(iNotes), status, priority: priority as Priority, progress: Number(get(iProg).replace('%', '')) || 0, categoryId,
            dueDate: isDateStr(due) ? due : null, startTime: time(get(iStart)), endTime: time(get(iEnd)),
            estimateMin: get(iEst) ? Number(get(iEst)) : null, tags: get(iTags).split(/[,;]/).map((x) => x.trim()).filter(Boolean),
          });
          made++;
        } catch { skipped++; }
      }
    }, ['tasks', 'categories', 'tags']);
    void randomUUID;
    return { source: file, inserted: { tasks: made }, skipped, safetyBackup: safety.path };
  }
}
