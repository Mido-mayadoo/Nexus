import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseManager } from '../src/main/database/connection';
import type { Migration } from '../src/main/database/migrations';
import { BackupService } from '../src/main/modules/backup';
import { CategoryService } from '../src/main/modules/categories';
import { DataService } from '../src/main/modules/data';
import { EventService } from '../src/main/modules/events';
import { ProjectService } from '../src/main/modules/projects';
import { ReminderService } from '../src/main/modules/reminders';
import { SearchService } from '../src/main/modules/search';
import { SettingsService } from '../src/main/modules/settings';
import { TaskService } from '../src/main/modules/tasks';
import type { BackupConfig } from '../src/shared/types';

/** Monday 21 December 2026, 10:00 local time. */
export const T0 = new Date(2026, 11, 21, 10, 0, 0).getTime();
export const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

export function makeDir(prefix = 'nexus-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/** A complete wired-up app on a throw-away folder, with a clock the test controls. */
export function makeApp(opts: { dir?: string; migrations?: Migration[]; backupCfg?: Partial<BackupConfig>; clock?: { t: number }; nagEveryMin?: number } = {}) {
  const dir = opts.dir ?? makeDir();
  const clock = opts.clock ?? { t: T0 };
  const now = () => clock.t;
  let cfg: BackupConfig = { enabled: true, folder: path.join(dir, 'backups'), mirrorFolder: '', minIntervalMin: 30, keep: 5, onExit: true, ...opts.backupCfg };
  const m = new DatabaseManager(path.join(dir, 'nexus.db'), { migrations: opts.migrations, now });
  const backup = new BackupService(m, { get: () => cfg, set: (p) => (cfg = { ...cfg, ...p }) }, now);
  const report = m.open();
  const settings = new SettingsService(m);
  const reminders = new ReminderService(m, () => ({ allDayTime: '09:00', nagEveryMin: opts.nagEveryMin ?? 0, enabled: true }), now);
  const tasks = new TaskService(m, reminders, now);
  const cats = new CategoryService(m, now);
  const events = new EventService(m, reminders, now);
  const projects = new ProjectService(m, now);
  const search = new SearchService(tasks, cats, events);
  const data = new DataService(m, tasks, cats, reminders, backup, now, 'test');
  return { dir, clock, now, m, backup, settings, reminders, tasks, cats, events, projects, search, data, report, cfg: () => cfg };
}
export type App = ReturnType<typeof makeApp>;
