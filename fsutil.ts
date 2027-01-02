import fs from 'node:fs';
import path from 'node:path';

/** Writes via a temp file + fsync + rename so a crash never leaves a half-written file. */
export function writeFileAtomic(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}
export function moveFile(from: string, to: string): void {
  try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); fs.unlinkSync(from); }
}
export const rmQuiet = (f: string) => { try { fs.unlinkSync(f); } catch { /* already gone */ } };

/** Small JSON file for machine-local settings that must be readable before the database opens. */
export class JsonStore<T extends object> {
  private data: T;
  constructor(private file: string, private defaults: T) {
    this.data = this.load();
  }
  private load(): T {
    try { return { ...this.defaults, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { return structuredClone(this.defaults); }
  }
  get(): T { return this.data; }
  set(patch: Partial<T>): T {
    this.data = { ...this.data, ...patch };
    writeFileAtomic(this.file, JSON.stringify(this.data, null, 2));
    return this.data;
  }
}
