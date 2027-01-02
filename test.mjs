// Bundles the TypeScript tests and runs them twice: on system Node and inside Electron's own Node runtime
// (the one NEXUS ships with), so what passes here is what passes in the app.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';

rmSync('dist-test', { recursive: true, force: true });
const files = readdirSync('tests').filter((f) => f.endsWith('.test.ts')).map((f) => `tests/${f}`);
await build({ entryPoints: files, outdir: 'dist-test', bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', sourcemap: 'inline' });
const require = createRequire(import.meta.url);
const electron = require('electron');
let failed = false;
for (const [label, cmd, env] of [['Node ' + process.version, process.execPath, {}], ['Electron runtime', electron, { ELECTRON_RUN_AS_NODE: '1' }]]) {
  console.log(`\n══ ${label} ══`);
  const built = readdirSync('dist-test').filter((f) => f.endsWith('.js')).map((f) => `dist-test/${f}`);
  const r = spawnSync(cmd, ['--no-warnings', '--test', '--test-reporter=spec', ...built], { stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
