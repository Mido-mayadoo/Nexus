import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrations as builtIn, type Migration } from './migrations';
import { moveFile, rmQuiet } from '../fsutil';
import { stamp } from '../../shared/dates';
import type { RecoveryNotice } from '../../shared/types';

export class DatabaseTooNewError extends Error {
  constructor(public found: number, public supported: number) {
    super(`This data was created by a newer version of NEXUS (schema ${found}; this version understands up to ${supported}). Update NEXUS to open it.`);
  }
}
export class MigrationError extends Error {
  constructor(public migration: Migration, cause: unknown) {
    super(`Upgrading your data (step ${migration.version}: ${migration.name}) failed: ${(cause as Error)?.message ?? cause}`);
  }
}
export interface OpenReport { created: boolean; migratedFrom: number | null; schemaVersion: number; recovery: RecoveryNotice | null }

/** null = healthy, otherwise a short description of the problem. */
export function probeDatabase(file: string, readOnly: boolean): string | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly });
    const row = db.prepare('PRAGMA quick_check').get() as { quick_check: string };
    return row.quick_check === 'ok' ? null : `integrity check reported: ${row.quick_check}`;
  } catch (e) {
    return (e as Error).message;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}
export function readSchemaVersion(db: DatabaseSync): number {
  try { return ((db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null }).v) ?? 0; } catch { return 0; }
}

export class DatabaseManager {
  private _db: DatabaseSync | null = null;
  private depth = 0;
  private pending = new Set<string>();
  private listeners = new Set<(domains: string[]) => void>();
  readonly migrations: Migration[];
  readonly now: () => number;
  /** Called (connection open) before pending migrations run on an existing database. */
  beforeMigrate: ((from: number, to: number) => void) | null = null;
  /** Backup files, newest first, used when the live database is unreadable. */
  listBackups: () => string[] = () => [];

  constructor(readonly file: string, opts: { migrations?: Migration[]; now?: () => number } = {}) {
    this.migrations = opts.migrations ?? builtIn;
    this.now = opts.now ?? Date.now;
  }

  get db(): DatabaseSync {
    if (!this._db) throw new Error('The database is closed.');
    return this._db;
  }
  get isOpen() { return this._db !== null; }
  get inTransaction() { return this.depth > 0; }
  get latestVersion() { return this.migrations[this.migrations.length - 1].version; }
  schemaVersion() { return readSchemaVersion(this.db); }

  onChange(cb: (domains: string[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  emit(domains: string[]) {
    if (!domains.length) return;
    for (const l of this.listeners) { try { l(domains); } catch { /* a listener must never break a write */ } }
  }

  open(): OpenReport {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const existed = fs.existsSync(this.file) && fs.statSync(this.file).size > 0;
    let recovery: RecoveryNotice | null = null;
    if (existed) {
      const problem = probeDatabase(this.file, false);
      if (problem) recovery = this.recover(problem);
    }
    this._db = this.openRaw();
    try {
      const { from, to } = this.migrate();
      return { created: !existed, migratedFrom: from, schemaVersion: to, recovery };
    } catch (e) {
      this.closeQuietly();
      throw e;
    }
  }

  private openRaw(): DatabaseSync {
    const db = new DatabaseSync(this.file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    return db;
  }

  /** The live file is damaged: set it aside (never delete) and fall back to the newest healthy backup. */
  private recover(problem: string): RecoveryNotice {
    const dir = path.join(path.dirname(this.file), 'damaged');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `nexus-${stamp(this.now())}.db`);
    moveFile(this.file, dest);
    for (const ext of ['-wal', '-shm']) if (fs.existsSync(this.file + ext)) moveFile(this.file + ext, dest + ext);
    for (const candidate of this.listBackups()) {
      if (probeDatabase(candidate, true) === null) {
        fs.copyFileSync(candidate, this.file);
        return { at: this.now(), reason: problem, corruptFile: dest, restoredFrom: candidate };
      }
    }
    return { at: this.now(), reason: problem, corruptFile: dest, restoredFrom: null };
  }

  private migrate(): { from: number | null; to: number } {
    const db = this.db;
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)');
    const current = readSchemaVersion(db);
    if (current > this.latestVersion) throw new DatabaseTooNewError(current, this.latestVersion);
    const pending = this.migrations.filter((m) => m.version > current);
    if (!pending.length) return { from: null, to: current };
    if (current > 0) this.beforeMigrate?.(current, this.latestVersion);
    for (const m of pending) {
      db.exec('BEGIN IMMEDIATE');
      try {
        m.up(db);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, this.now());
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw new MigrationError(m, e);
      }
    }
    return { from: current, to: this.latestVersion };
  }

  /** Runs `fn` atomically. Nested calls become savepoints. Listeners are told which domains changed after COMMIT. */
  tx<T>(fn: () => T, domains: string[] = []): T {
    const db = this.db;
    if (this.depth === 0) {
      db.exec('BEGIN IMMEDIATE');
      this.depth = 1;
      this.pending = new Set(domains);
      try {
        const r = fn();
        db.exec('COMMIT');
        this.depth = 0;
        const d = [...this.pending];
        this.pending.clear();
        this.emit(d);
        return r;
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        this.depth = 0;
        this.pending.clear();
        throw e;
      }
    }
    const name = `sp${this.depth++}`;
    domains.forEach((d) => this.pending.add(d));
    db.exec(`SAVEPOINT ${name}`);
    try {
      const r = fn();
      db.exec(`RELEASE ${name}`);
      this.depth--;
      return r;
    } catch (e) {
      db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      this.depth--;
      throw e;
    }
  }

  /** Swaps the live file for `source` (already verified by the caller). The old connection is closed first. */
  replaceFile(source: string): void {
    const tmp = `${this.file}.restoring`;
    fs.copyFileSync(source, tmp);
    this.closeQuietly();
    try {
      for (const ext of ['-wal', '-shm']) rmQuiet(this.file + ext);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      rmQuiet(tmp);
      this._db = this.openRaw();
      throw e;
    }
    this._db = this.openRaw();
    this.migrate();
    this.emit(['*']);
  }

  checkpointAndClose(): void {
    if (!this._db) return;
    try { this._db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* best effort */ }
    this.closeQuietly();
  }
  private closeQuietly() {
    try { this._db?.close(); } catch { /* ignore */ }
    this._db = null;
    this.depth = 0;
  }
}
