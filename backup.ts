import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseManager } from '../database/connection';
import { DatabaseTooNewError, probeDatabase, readSchemaVersion } from '../database/connection';
import { rmQuiet } from '../fsutil';
import { stamp, stampToMs } from '../../shared/dates';
import type { BackupConfig, BackupInfo, BackupKind, BackupStatus, RestoreResult, VerifyResult } from '../../shared/types';
import { log } from '../logger';

const NAME_RE = /^nexus-(\d{8}-\d{6})-(auto|manual|on-exit|pre-migration|pre-restore|pre-import)(?:-(\d+))?\.db$/;
const DEBOUNCE_MS = 60_000;
const RETRY_MS = 5 * 60_000;
const KEEP_SAFETY = 10; // pre-migration / pre-restore / pre-import snapshots

export interface ConfigSource { get(): BackupConfig; set(patch: Partial<BackupConfig>): BackupConfig }

export class BackupService {
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;
  private lastError: string | null = null;
  private mirrorError: string | null = null;
  private nextAt: number | null = null;
  onStatus: (s: BackupStatus) => void = () => {};

  constructor(private m: DatabaseManager, private cfg: ConfigSource, private now: () => number = Date.now) {
    m.listBackups = () => this.list().map((b) => b.path);
    m.beforeMigrate = () => { this.createBackup('pre-migration'); };
  }

  get config() { return this.cfg.get(); }

  // ── creating ────────────────────────────────────────────────
  createBackup(kind: BackupKind): BackupInfo {
    const cfg = this.config;
    if (!cfg.folder) throw new Error('No backup folder is set.');
    if (this.m.inTransaction) throw new Error('A backup cannot run in the middle of a save.');
    fs.mkdirSync(cfg.folder, { recursive: true });
    const base = `nexus-${stamp(this.now())}-${kind}`;
    let name = `${base}.db`;
    for (let i = 2; fs.existsSync(path.join(cfg.folder, name)); i++) name = `${base}-${i}.db`;
    const final = path.join(cfg.folder, name);
    const tmp = `${final}.partial`;
    rmQuiet(tmp);
    try {
      this.m.db.prepare('VACUUM INTO ?').run(tmp); // a consistent, compact snapshot even while the app is writing
      const problem = probeDatabase(tmp, true);
      if (problem) throw new Error(`the new backup failed its integrity check (${problem})`);
      fs.renameSync(tmp, final);
    } catch (e) {
      rmQuiet(tmp);
      this.lastError = `Backup failed: ${(e as Error).message}`;
      log.error('backup failed', e);
      this.publish();
      throw new Error(this.lastError);
    }
    this.lastError = null;
    this.mirror(final, name);
    if (kind === 'auto' || kind === 'manual' || kind === 'on-exit') this.dirty = false;
    this.prune();
    log.info(`backup created: ${name}`);
    this.publish();
    return { file: name, path: final, kind, createdAt: this.now(), sizeBytes: fs.statSync(final).size, location: 'primary' };
  }

  private mirror(src: string, name: string) {
    const dir = this.config.mirrorFolder;
    this.mirrorError = null;
    if (!dir || path.resolve(dir) === path.resolve(this.config.folder)) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, name);
      fs.copyFileSync(src, `${dest}.partial`);
      fs.renameSync(`${dest}.partial`, dest);
    } catch (e) {
      this.mirrorError = `Couldn't copy to the second location: ${(e as Error).message}`;
      log.warn('mirror copy failed', e);
    }
  }

  // ── reading ─────────────────────────────────────────────────
  list(): BackupInfo[] {
    const cfg = this.config;
    const out: BackupInfo[] = [];
    const seen = new Set<string>();
    for (const [location, dir] of [['primary', cfg.folder], ['mirror', cfg.mirrorFolder]] as const) {
      if (!dir || !fs.existsSync(dir)) continue;
      let files: string[] = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const file of files) {
        const m = NAME_RE.exec(file);
        if (!m || seen.has(file)) continue;
        seen.add(file);
        const p = path.join(dir, file);
        let size = 0;
        try { size = fs.statSync(p).size; } catch { continue; }
        out.push({ file, path: p, kind: m[2] as BackupKind, createdAt: stampToMs(m[1]), sizeBytes: size, location });
      }
    }
    const seq = (f: string) => Number(NAME_RE.exec(f)?.[3] ?? 1);
    return out.sort((a, b) => b.createdAt - a.createdAt || seq(b.file) - seq(a.file));
  }

  verify(file: string): VerifyResult {
    const sizeBytes = (() => { try { return fs.statSync(file).size; } catch { return 0; } })();
    const problem = probeDatabase(file, true);
    if (problem) return { ok: false, problem, schemaVersion: 0, tooNew: false, counts: {}, sizeBytes };
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const schemaVersion = readSchemaVersion(db);
      if (schemaVersion === 0) return { ok: false, problem: 'this file is not a NEXUS database', schemaVersion, tooNew: false, counts: {}, sizeBytes };
      const counts: Record<string, number> = {};
      for (const [k, sql] of Object.entries({
        tasks: 'SELECT COUNT(*) c FROM tasks WHERE parent_id IS NULL AND deleted_at IS NULL',
        categories: 'SELECT COUNT(*) c FROM categories',
        tags: 'SELECT COUNT(*) c FROM tags',
        events: 'SELECT COUNT(*) c FROM events WHERE deleted_at IS NULL',
        projects: 'SELECT COUNT(*) c FROM projects',
      })) {
        try { counts[k] = (db.prepare(sql).get() as { c: number }).c; } catch { /* table not in older versions */ }
      }
      return { ok: true, problem: null, schemaVersion, tooNew: schemaVersion > this.m.latestVersion, counts, sizeBytes };
    } finally {
      db.close();
    }
  }

  // ── restoring ───────────────────────────────────────────────
  /** Replaces the live data with a verified backup. A safety copy of the current data is always taken first. */
  restore(file: string): RestoreResult {
    const v = this.verify(file);
    if (!v.ok) throw new Error(`That file can't be restored: ${v.problem}.`);
    if (v.tooNew) throw new DatabaseTooNewError(v.schemaVersion, this.m.latestVersion);
    const safety = this.createBackup('pre-restore');
    this.m.replaceFile(file);
    this.dirty = true;
    this.schedule();
    log.info(`restored from ${file} (safety copy ${safety.path})`);
    return { restoredFrom: file, safetyBackup: safety.path, counts: v.counts };
  }

  // ── automatic schedule ──────────────────────────────────────
  start() {
    const last = this.lastBackupAt();
    let dbTouched = 0;
    for (const ext of ['', '-wal']) { try { dbTouched = Math.max(dbTouched, fs.statSync(this.m.file + ext).mtimeMs); } catch { /* none */ } }
    this.dirty = last === null || dbTouched > last;
    this.m.onChange(() => { this.dirty = true; this.schedule(); });
    this.schedule();
  }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private schedule() {
    const cfg = this.config;
    if (this.timer || !cfg.enabled || !this.dirty) return;
    const at = Math.max(this.now() + DEBOUNCE_MS, (this.lastBackupAt() ?? 0) + cfg.minIntervalMin * 60_000);
    this.nextAt = at;
    this.timer = setTimeout(() => this.runAuto(), Math.max(0, at - this.now()));
    this.timer.unref?.();
    this.publish();
  }
  /** Runs a scheduled backup now (also used by tests). */
  runAuto() {
    this.timer = null;
    this.nextAt = null;
    if (!this.config.enabled || !this.dirty) return;
    try { this.createBackup('auto'); } catch {
      this.timer = setTimeout(() => this.runAuto(), RETRY_MS);
      this.timer.unref?.();
      this.nextAt = this.now() + RETRY_MS;
    }
  }
  /** Final snapshot when the app quits. Never throws. */
  flushOnExit() {
    this.stop();
    const cfg = this.config;
    if (!cfg.enabled || !cfg.onExit || !this.dirty || !this.m.isOpen) return;
    try { this.createBackup('on-exit'); } catch { /* already logged */ }
  }

  private lastBackup(): BackupInfo | null {
    return this.list().find((b) => b.kind === 'auto' || b.kind === 'manual' || b.kind === 'on-exit') ?? null;
  }
  private lastBackupAt(): number | null { return this.lastBackup()?.createdAt ?? null; }

  private prune() {
    const cfg = this.config;
    const all = this.list();
    const doomed: BackupInfo[] = [
      ...all.filter((b) => b.kind === 'auto' || b.kind === 'on-exit').slice(Math.max(1, cfg.keep)),
      ...all.filter((b) => b.kind.startsWith('pre-')).slice(KEEP_SAFETY),
    ];
    for (const b of doomed) rmQuiet(b.path);
    // the mirror holds copies with the same names; remove those too
    if (cfg.mirrorFolder) for (const b of doomed) rmQuiet(path.join(cfg.mirrorFolder, b.file));
  }

  status(): BackupStatus {
    const last = this.lastBackup();
    return {
      config: this.config,
      lastBackupAt: last?.createdAt ?? null,
      lastBackupKind: last?.kind ?? null,
      lastError: this.lastError,
      mirrorError: this.mirrorError,
      nextBackupAt: this.nextAt,
      backupCount: this.list().length,
      unsavedChanges: this.dirty,
    };
  }
  setConfig(patch: Partial<BackupConfig>): BackupStatus {
    const clean: Partial<BackupConfig> = {};
    if (typeof patch.enabled === 'boolean') clean.enabled = patch.enabled;
    if (typeof patch.onExit === 'boolean') clean.onExit = patch.onExit;
    if (typeof patch.folder === 'string' && patch.folder.trim()) clean.folder = patch.folder.trim();
    if (typeof patch.mirrorFolder === 'string') clean.mirrorFolder = patch.mirrorFolder.trim();
    if (typeof patch.minIntervalMin === 'number') clean.minIntervalMin = Math.min(1440, Math.max(5, Math.round(patch.minIntervalMin)));
    if (typeof patch.keep === 'number') clean.keep = Math.min(365, Math.max(3, Math.round(patch.keep)));
    this.cfg.set(clean);
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.schedule();
    return this.status();
  }
  private publish() { try { this.onStatus(this.status()); } catch { /* UI gone */ } }
}
