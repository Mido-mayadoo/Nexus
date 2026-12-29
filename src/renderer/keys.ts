/** Keyboard accelerators as text ("Ctrl+Shift+K"), shared by the app-wide handler and the shortcut editor. */
const NAMES: Record<string, string> = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', Delete: 'Delete', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace' };
export function eventToAccel(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead'].includes(e.key)) return null;
  const key = NAMES[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}
/** A shortcut must include Ctrl or Alt (or be a function key) so it can never swallow ordinary typing. */
export const isValidAccel = (a: string) => /^(Ctrl|Alt)\+/.test(a) || /^(Shift\+)?F\d{1,2}$/.test(a);
