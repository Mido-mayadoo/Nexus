# Third-party software

NEXUS bundles these open-source components. All run offline; none phone home.

| Component | Licence | Used for |
| --- | --- | --- |
| [Electron](https://www.electronjs.org) | MIT | Desktop shell (Chromium + Node.js, including the built-in SQLite engine) |
| [Preact](https://preactjs.com) and [@preact/signals](https://preactjs.com/guide/v10/signals/) | MIT | User interface |
| [Lucide](https://lucide.dev) icons | ISC | Interface icons (only the ones used are included) |
| [Geist](https://vercel.com/font) and Geist Mono (via Fontsource) | SIL OFL 1.1 | Typefaces, bundled so no font is ever downloaded |
| [SQLite](https://sqlite.org) | Public domain | Local database |

Build-time only: esbuild, TypeScript, electron-builder, ResEdit.
