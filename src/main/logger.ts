import fs from 'node:fs';
import path from 'node:path';

let file: string | null = null;
export function initLogger(dir: string) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'nexus.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 1_000_000) fs.renameSync(file, path.join(dir, 'nexus.old.log'));
  } catch { file = null; }
}
function write(level: string, msg: string, extra?: unknown) {
  const line = `${new Date().toISOString()} ${level} ${msg}${extra instanceof Error ? ` — ${extra.stack ?? extra.message}` : extra !== undefined ? ` ${JSON.stringify(extra)}` : ''}\n`;
  if (file) { try { fs.appendFileSync(file, line); } catch { /* logging must never throw */ } }
  if (process.env.NEXUS_VERBOSE) process.stderr.write(line);
}
export const log = {
  info: (m: string, e?: unknown) => write('INFO ', m, e),
  warn: (m: string, e?: unknown) => write('WARN ', m, e),
  error: (m: string, e?: unknown) => write('ERROR', m, e),
};
