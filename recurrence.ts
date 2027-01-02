import { addDays, addMonths, diffDays, startOfWeek, weekdayOf, parseDateStr, WEEKDAYS_SHORT, fmtDay } from './dates';
import type { Recurrence } from './types';

/** Mon-first ordering index for a 0=Sun weekday. */
const monIdx = (d: number) => (d + 6) % 7;

/** The next due date after `from` (or after `completedOn` for "after completion" rules). null = series has ended. */
export function nextOccurrence(rule: Recurrence, from: string, completedOn?: string): string | null {
  const base = rule.fromCompletion && completedOn ? completedOn : from;
  const n = Math.max(1, Math.floor(rule.interval || 1));
  let next: string;
  switch (rule.freq) {
    case 'daily':
      next = addDays(base, n);
      break;
    case 'weekly': {
      const days = rule.byWeekday?.length ? [...new Set(rule.byWeekday)] : null;
      if (!days) { next = addDays(base, 7 * n); break; }
      const weekStart = startOfWeek(base, 1);
      let found: string | null = null;
      for (let i = 1; i <= 7 && !found; i++) {
        const c = addDays(base, i);
        if (days.includes(weekdayOf(c)) && diffDays(c, weekStart) < 7) found = c;
      }
      if (found) { next = found; break; }
      const first = [...days].sort((a, b) => monIdx(a) - monIdx(b))[0];
      next = addDays(addDays(weekStart, 7 * n), monIdx(first));
      break;
    }
    case 'monthly':
      next = addMonths(base, n, rule.anchorDay);
      break;
    case 'yearly':
      next = addMonths(base, 12 * n, rule.anchorDay);
      break;
    default:
      return null;
  }
  if (rule.until && next > rule.until) return null;
  return next;
}

export function describeRecurrence(r: Recurrence, today = '', order: 'MDY' | 'DMY' | 'YMD' = 'MDY'): string {
  const n = r.interval || 1;
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (r.freq === 'weekly' && r.byWeekday?.length) {
    const days = [...r.byWeekday].sort((a, b) => monIdx(a) - monIdx(b));
    const isWeekdays = days.length === 5 && days.every((d) => d >= 1 && d <= 5);
    const isWeekend = days.length === 2 && days.includes(0) && days.includes(6);
    if (n === 1 && isWeekdays) s = 'Every weekday';
    else if (n === 1 && isWeekend) s = 'Every weekend';
    else s = `${n === 1 ? 'Every week' : `Every ${n} weeks`} on ${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')}`;
  }
  if (r.fromCompletion) s += ' after completion';
  if (r.until) s += ` until ${today ? fmtDay(r.until, today, order) : r.until}`;
  return s;
}

/** Validates and normalises a rule from untrusted input (IPC, import). */
export function normalizeRecurrence(r: unknown): Recurrence | null {
  if (!r || typeof r !== 'object') return null;
  const x = r as Record<string, unknown>;
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(x.freq as string)) return null;
  const out: Recurrence = {
    freq: x.freq as Recurrence['freq'],
    interval: Math.min(365, Math.max(1, Math.floor(Number(x.interval) || 1))),
  };
  if (out.freq === 'weekly' && Array.isArray(x.byWeekday)) {
    const d = [...new Set((x.byWeekday as unknown[]).map(Number).filter((v) => Number.isInteger(v) && v >= 0 && v <= 6))];
    if (d.length) out.byWeekday = d;
  }
  if (typeof x.anchorDay === 'number' && x.anchorDay >= 1 && x.anchorDay <= 31) out.anchorDay = Math.floor(x.anchorDay);
  if (typeof x.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.until)) out.until = x.until;
  if (x.fromCompletion === true) out.fromCompletion = true;
  return out;
}
export const withAnchor = (r: Recurrence, dueDate: string | null): Recurrence =>
  (r.freq === 'monthly' || r.freq === 'yearly') && dueDate && !r.anchorDay ? { ...r, anchorDay: parseDateStr(dueDate).getDate() } : r;
