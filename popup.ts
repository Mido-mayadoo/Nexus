import { chime } from '../shared/chime';

interface Item { id: string; title: string; body: string }
interface Payload { items: Item[]; dark: boolean; accent: string; seconds: number; sound: boolean; snoozeMinutes: number }
declare global { interface Window { popup: { onUpdate(cb: (p: Payload) => void): void; act(a: string, id: string): void; resize(h: number): void } } }

const root = document.getElementById('root')!;
const seen = new Set<string>();
const BELL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
const X = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

window.popup.onUpdate((p) => {
  document.documentElement.classList.toggle('light', !p.dark);
  document.documentElement.style.setProperty('--accent', p.accent);
  const fresh = p.items.filter((i) => !seen.has(i.id));
  fresh.forEach((i) => seen.add(i.id));
  // Cards that are already showing keep their countdown; only new ones are built.
  const have = new Map([...root.children].map((c) => [(c as HTMLElement).dataset.id!, c as HTMLElement]));
  for (const [id, el] of have) if (!p.items.some((i) => i.id === id)) el.remove();
  for (const item of p.items) {
    if (have.has(item.id)) continue;
    const card = document.createElement('div');
    card.className = 'card'; card.dataset.id = item.id;
    card.innerHTML = `<div class="top"><span class="bell">${BELL}</span><div class="titles"><div class="t">${esc(item.title)}</div><div class="b">${esc(item.body)}</div></div><button class="x" aria-label="Close">${X}</button></div>
      <div class="actions"><button class="a p" data-a="dismiss">Dismiss</button><button class="a" data-a="snooze">Snooze ${p.snoozeMinutes} min</button><button class="a" data-a="open">Open</button></div>
      ${p.seconds > 0 ? `<i class="bar" style="animation-duration:${p.seconds}s"></i>` : ''}`;
    card.querySelector('.x')!.addEventListener('click', () => window.popup.act('close', item.id));
    card.querySelectorAll<HTMLElement>('.a').forEach((b) => b.addEventListener('click', () => window.popup.act(b.dataset.a!, item.id)));
    const bar = card.querySelector<HTMLElement>('.bar');
    if (bar) {
      bar.addEventListener('animationend', () => window.popup.act('expire', item.id));
      card.addEventListener('mouseenter', () => { bar.style.animationPlayState = 'paused'; }); // hovering pauses the countdown
      card.addEventListener('mouseleave', () => { bar.style.animationPlayState = 'running'; });
    }
    root.appendChild(card);
  }
  if (fresh.length && p.sound) chime();
  window.popup.resize(document.documentElement.scrollHeight); // synchronous: a hidden window gets no animation frames
});
