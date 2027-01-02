import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, copyFileSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/assets', { recursive: true });
const common = { bundle: true, logLevel: 'warning', legalComments: 'none' };

await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.js', platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], sourcemap: true }),
  build({ ...common, entryPoints: ['src/preload/popup-preload.ts'], outfile: 'dist/preload/popup-preload.js', platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/popup/popup.ts'], outfile: 'dist/popup/popup.js', platform: 'browser', format: 'iife', target: 'chrome140', minify: true }),
  build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload/preload.js', platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] }),
  build({
    ...common, entryPoints: ['src/renderer/main.tsx'], outfile: 'dist/renderer/app.js', platform: 'browser', format: 'iife', target: 'chrome140', minify: true,
    loader: { '.woff2': 'file' }, assetNames: 'fonts/[name]-[hash]', define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(pkg.version) },
  }),
]);
copyFileSync('src/renderer/index.html', 'dist/renderer/index.html');
copyFileSync('src/popup/popup.html', 'dist/popup/popup.html');
copyFileSync('build/icon.png', 'dist/assets/icon.png');
copyFileSync('build/icon.png', 'dist/renderer/icon.png');
copyFileSync('build/tray.png', 'dist/assets/tray.png');
copyFileSync('build/tray@2x.png', 'dist/assets/tray@2x.png');
console.log('built → dist/');
