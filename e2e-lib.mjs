// Launches the real NEXUS app (under a virtual display on Linux) and drives it through the Chrome DevTools Protocol.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

export async function launch({ userData, docs, port = 9333, extraEnv = {} }) {
  const electron = require('electron');
  const linux = process.platform === 'linux';
  const appArgs = [process.env.NEXUS_APP ?? '.', ...(linux ? ['--no-sandbox', '--disable-gpu'] : []), `--remote-debugging-port=${port}`];
  // On Linux the app runs under a virtual display (Xvfb); on Windows/macOS it simply opens a window.
  const proc = spawn(linux ? 'xvfb-run' : electron, linux ? ['-a', '-s', '-screen 0 1440x900x24', electron, ...appArgs] : appArgs, {
    env: { ...process.env, NEXUS_USER_DATA: userData, NEXUS_DOCS_DIR: docs, NEXUS_VERBOSE: '1', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: linux,
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  let target;
  for (let i = 0; i < 120 && !target; i++) {
    await sleep(500);
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); target = list.find((t) => t.type === 'page' && t.url.includes('index.html')); } catch { /* not up yet */ }
  }
  if (!target) { kill(proc); throw new Error(`App did not start:\n${log.slice(-2000)}`); }
  const page = await connect(target.webSocketDebuggerUrl);
  // Other windows of the app (e.g. the floating reminder popup) are separate DevTools targets.
  const attach = async (urlPart, timeout = 10000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page' && x.url.includes(urlPart)); if (t) return await connect(t.webSocketDebuggerUrl); } catch { /* retry */ }
      await sleep(150);
    }
    throw new Error(`No window matching ${urlPart}`);
  };
  return { proc, page, attach, log: () => log, kill: (sig) => kill(proc, sig) };
}
export function kill(proc, sig = 'SIGTERM') {
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F']);
    else process.kill(-proc.pid, sig);
  } catch { /* already gone */ }
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const waiting = new Map();
  const events = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { const { res, rej } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
    else if (msg.method) events.push(msg);
  };
  ws.onclose = () => { for (const { rej } of waiting.values()) rej(new Error('connection closed')); waiting.clear(); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; waiting.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  const VK = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ' ': 32, Delete: 46, Backspace: 8, Tab: 9 };
  const api = {
    send, events,
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expr, timeout = 8000, what = expr) {
      const end = Date.now() + timeout;
      while (Date.now() < end) { try { const v = await api.eval(expr); if (v) return v; } catch { /* retry */ } await sleep(100); }
      throw new Error(`Timed out waiting for: ${what}`);
    },
    async key(key, { ctrl, shift, alt } = {}) {
      const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
      const code = key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key === ' ' ? 'Space' : key;
      const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
      const base = { modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async type(text) { await send('Input.insertText', { text }); },
    async click(sel) { const ok = await api.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`); if (!ok) throw new Error(`No element: ${sel}`); },
    async clickText(sel, text) { const ok = await api.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true; })()`); if (!ok) throw new Error(`No ${sel} containing "${text}"`); },
    async setField(sel, value, evt = 'change') { await api.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event(${JSON.stringify(evt)}, { bubbles: true })); })()`); },
    async setValue(sel, value) { await api.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); },
    async shot(file) { mkdirSync(file.replace(/\/[^/]+$/, ''), { recursive: true }); const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(data, 'base64')); },
    async resize(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); },
    close() { try { ws.close(); } catch { /* ignore */ } },
  };
  return api;
}
