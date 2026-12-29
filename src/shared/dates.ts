// Local-calendar date helpers. Dates are plain "YYYY-MM-DD" strings and times "HH:MM",
// so a task due "2026-12-25" stays on that day no matter the time zone or DST.
export const pad2 = (n: number) => String(n).padStart(2, '0');

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export function parseDateStr(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function isDateStr(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toDateStr(parseDateStr(s)) === s;
}
export function isTimeStr(s: unknown): s is string {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
export const todayStr = (now: number | Date = Date.now()) => toDateStr(typeof now === 'number' ? new Date(now) : now);

export function addDays(s: string, n: number): string {
  const d = parseDateStr(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
/** Adds months, keeping `anchorDay` (default: the current day) and clamping to month length. */
export function addMonths(s: string, n: number, anchorDay?: number): string {
  const d = parseDateStr(s);
  const day = anchorDay ?? d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toDateStr(d);
}
export function diffDays(a: string, b: string): number {
  const A = parseDateStr(a), B = parseDateStr(b);
  return Math.round((Date.UTC(A.getFullYear(), A.getMonth(), A.getDate()) - Date.UTC(B.getFullYear(), B.getMonth(), B.getDate())) / 86400000);
}
export const weekdayOf = (s: string) => parseDateStr(s).getDay();
export function startOfWeek(s: string, firstDay: number): string {
  return addDays(s, -((weekdayOf(s) - firstDay + 7) % 7));
}
export function localMs(date: string, time?: string | null): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time ?? '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}
export function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}
export function stampToMs(s: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(s);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
}

const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS_SHORT = WD_SHORT;
export const MONTHS_SHORT = MONTH_SHORT;
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function fmtTime(t: string, f: '12h' | '24h' = '12h'): string {
  const [h, m] = t.split(':').map(Number);
  if (f === '24h') return `${pad2(h)}:${pad2(m)}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "Dec 25" / "25 Dec" with the year only when it differs from `today`'s. */
export function fmtDay(s: string, today: string, order: 'MDY' | 'DMY' | 'YMD' = 'MDY'): string {
  const d = parseDateStr(s);
  const core = order === 'DMY' ? `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}` : `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === parseDateStr(today).getFullYear() ? core : `${core}, ${d.getFullYear()}`;
}
/** Human label: Today, Tomorrow, Yesterday, a weekday within the next 6 days, else a short date. */
export function relDay(s: string, today: string, order: 'MDY' | 'DMY' | 'YMD' = 'MDY'): string {
  const n = diffDays(s, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return WD_SHORT[weekdayOf(s)];
  return fmtDay(s, today, order);
}
export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
