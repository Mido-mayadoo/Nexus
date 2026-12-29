import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ICONS } from './icons.generated';
import { confirmState, dismissToast, toasts } from './store';

export function Icon({ name, size = 16, class: cls = '' }: { name: string; size?: number; class?: string }) {
  return (
    <svg class={`icon ${cls}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] ?? '' }} />
  );
}

export function Check({ done, priority = 0, onToggle, small, label }: { done: boolean; priority?: number; onToggle: () => void; small?: boolean; label?: string }) {
  return (
    <button class={`check p${priority} ${done ? 'on' : ''} ${small ? 'sm' : ''}`} role="checkbox" aria-checked={done} aria-label={label ?? (done ? 'Mark as not done' : 'Mark as done')}
      onClick={(e) => { e.stopPropagation(); onToggle(); }} onDblClick={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 12 12"><path d="M2.4 6.4 4.9 8.9 9.6 3.4" /></svg>
    </button>
  );
}

export function Kbd({ keys }: { keys: string }) {
  return <>{keys.split('+').map((k, i) => <span key={i} class="kbd">{k === 'Ctrl' ? 'Ctrl' : k}</span>)}</>;
}

export function Ring({ value, total, size = 92 }: { value: number; total: number; size?: number }) {
  const r = (size - 10) / 2, c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <div class="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}><circle class="bg" cx={size / 2} cy={size / 2} r={r} /><circle class="fg" cx={size / 2} cy={size / 2} r={r} stroke-dasharray={c} stroke-dashoffset={c * (1 - frac)} /></svg>
      <div class="c"><div><b>{total > 0 ? `${value}/${total}` : '—'}</b><br /><small>{total > 0 ? 'done today' : 'nothing due'}</small></div></div>
    </div>
  );
}

/** A trigger plus a floating menu that closes on outside click or Escape. */
export function Popover({ trigger, children, align = 'left', class: cls = '' }: {
  trigger: (o: { open: boolean; toggle: () => void }) => ComponentChildren;
  children: (close: () => void) => ComponentChildren;
  align?: 'left' | 'right';
  class?: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !root.current) return;
    const r = root.current.getBoundingClientRect();
    setUp(window.innerHeight - r.bottom < 280 && r.top > 300);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div class={`pop ${cls}`} ref={root}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && <div class={`menu ${align === 'right' ? 'right' : ''} ${up ? 'up' : ''}`} role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}
export function MenuItem({ icon, children, onClick, on, danger, close, hint }: { icon?: string; children: ComponentChildren; onClick: () => void; on?: boolean; danger?: boolean; close: () => void; hint?: string }) {
  return (
    <button class={`menu-item ${on ? 'on' : ''} ${danger ? 'danger' : ''}`} role="menuitem" onClick={() => { close(); onClick(); }}>
      {icon && <Icon name={icon} />}<span>{children}</span>{hint && <span class="faint" style={{ marginLeft: 'auto' }}>{hint}</span>}{on && <Icon name="check" size={14} class="check-mark" />}
    </button>
  );
}

export function Modal({ title, onClose, children, footer, class: cls = '' }: { title?: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; class?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);
  return (
    <div class="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class={`modal ${cls}`} role="dialog" aria-modal="true" aria-label={title}>
        {title && <div class="modal-head">{title}</div>}
        <div class="modal-body">{children}</div>
        {footer && <div class="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function GlobalHosts() {
  const c = confirmState.value;
  return (
    <>
      {c && (
        <Modal title={c.title} onClose={() => { c.resolve(false); confirmState.value = null; }}
          footer={<>
            <button class="btn" onClick={() => { c.resolve(false); confirmState.value = null; }}>Cancel</button>
            <button class={`btn ${c.danger ? 'danger' : 'primary'}`} onClick={() => { c.resolve(true); confirmState.value = null; }} ref={(el) => el?.focus()}>{c.confirmLabel ?? 'Confirm'}</button>
          </>}>
          <p>{c.message}</p>
        </Modal>
      )}
      <div class="toast-host" aria-live="polite">
        {toasts.value.map((t) => (
          <div key={t.id} class={`toast ${t.tone === 'error' ? 'error' : ''}`} role="status">
            <span>{t.message}</span>
            {t.action && <button onClick={() => { void t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </>
  );
}

/** Re-runs `fn` when deps change *or* any data changes anywhere in the app. */
import { dataVersion } from './store';
export function useData<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const [v, set] = useState<T>();
  const version = dataVersion.value;
  useEffect(() => {
    let alive = true;
    fn().then((r) => { if (alive) set(r); }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  return v;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return plural(Math.round(s / 60), 'minute') + ' ago';
  if (s < 86400) return plural(Math.round(s / 3600), 'hour') + ' ago';
  return plural(Math.round(s / 86400), 'day') + ' ago';
}
