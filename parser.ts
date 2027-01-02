// Natural-language quick add: "Call Anna tomorrow 5pm !high #family ~30m" → structured task fields.
// Deterministic and fully offline. Every recognised token is removed from the title and reported as a chip
// so the person can see exactly what was understood before pressing Enter.
import { addDays, addMonths, fmtTime, pad2, parseDateStr, relDay, startOfWeek, toDateStr, weekdayOf } from './dates';
import { describeRecurrence } from './recurrence';
import { PRIORITY_LABEL, type Recurrence } from './types';

export interface QuickAddContext {
  now: number;
  categories: { id: string; name: string }[];
  projects?: { id: string; name: string }[];
  dateOrder?: 'MDY' | 'DMY' | 'YMD';
  timeFormat?: '12h' | '24h';
}
export interface QuickAddChip { kind: 'date' | 'time' | 'priority' | 'tag' | 'category' | 'project' | 'estimate' | 'repeat'; label: string }
export interface QuickAddResult {
  title: string;
  dueDate: string | null;
  startTime: string | null;
  endTime: string | null;
  priority: number | null;
  tags: string[];
  categoryId: string | null;
  projectId: string | null;
  estimateMin: number | null;
  recurrence: Recurrence | null;
  chips: QuickAddChip[];
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD_ABBR: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTH_IDX: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const WD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const WD_FULL = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PREP = '(?:\\b(?:on|by|due(?:\\s+on)?|before)\\s+)?';

const wdIndex = (w: string) => { w = w.toLowerCase(); const i = WEEKDAYS.indexOf(w); return i >= 0 ? i : WD_ABBR[w]; };
const monthIndex = (m: string) => MONTH_IDX[m.slice(0, 3).toLowerCase()];

function to24(h: number, mi: number, ap?: string | null): string | null {
  if (mi < 0 || mi > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0);
  } else if (h < 0 || h > 23) return null;
  return `${pad2(h)}:${pad2(mi)}`;
}

export function parseQuickAdd(input: string, ctx: QuickAddContext): QuickAddResult {
  const today = toDateStr(new Date(ctx.now));
  const order = ctx.dateOrder ?? 'MDY';
  const tf = ctx.timeFormat ?? '12h';
  let s = ` ${input} `;
  const chips: QuickAddChip[] = [];
  const out: QuickAddResult = { title: '', dueDate: null, startTime: null, endTime: null, priority: null, tags: [], categoryId: null, projectId: null, estimateMin: null, recurrence: null, chips };

  /** Finds the first match for which `accept` returns true, blanks it from the working text. */
  const once = (re: RegExp, accept: (m: RegExpExecArray) => boolean): boolean => {
    const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(s))) {
      if (accept(m)) {
        s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length);
        return true;
      }
      if (m[0] === '') g.lastIndex++;
    }
    return false;
  };

  // ── tags: #family ─────────────────────────────────────────────
  while (once(/(\s)#([\p{L}\p{N}_-]+)/u, (m) => { if (!out.tags.some((t) => t.toLowerCase() === m[2].toLowerCase())) { out.tags.push(m[2]); chips.push({ kind: 'tag', label: `#${m[2]}` }); } return true; })) { /* all tags */ }

  // ── category: @Home (only when it matches an existing category) ─
  once(/(\s)@([\p{L}\p{N}_-]+)/u, (m) => {
    const key = m[2].toLowerCase();
    const hit = ctx.categories.find((c) => c.name.toLowerCase() === key || c.name.toLowerCase().replace(/\s+/g, '-') === key);
    if (!hit) return false;
    out.categoryId = hit.id;
    chips.push({ kind: 'category', label: hit.name });
    return true;
  });

  // ── project: +Kitchen (only when it matches an existing project) ─
  once(/(\s)\+([\p{L}\p{N}_-]+)/u, (m) => {
    const key = m[2].toLowerCase();
    const hit = (ctx.projects ?? []).find((x) => x.name.toLowerCase() === key || x.name.toLowerCase().replace(/\s+/g, '-') === key);
    if (!hit) return false;
    out.projectId = hit.id;
    chips.push({ kind: 'project', label: hit.name });
    return true;
  });

  // ── priority: !high !urgent !med !low !1-!4 ───────────────────
  once(/(\s)!(urgent|high|medium|med|low|[1-4])(?=\s)/i, (m) => {
    const w = m[2].toLowerCase();
    out.priority = ({ urgent: 4, high: 3, medium: 2, med: 2, low: 1, '1': 4, '2': 3, '3': 2, '4': 1 } as Record<string, number>)[w];
    chips.push({ kind: 'priority', label: PRIORITY_LABEL[out.priority] });
    return true;
  });

  // ── estimate: ~30m ~1h ~1h30m ~1.5h ───────────────────────────
  once(/(\s)~(?:(\d+(?:\.\d+)?)h(?:ours?|rs?)?)?(?:(\d+)m(?:in(?:ute)?s?)?)?(?=\s)/i, (m) => {
    if (m[2] === undefined && m[3] === undefined) return false;
    const mins = Math.round((m[2] ? parseFloat(m[2]) * 60 : 0) + (m[3] ? parseInt(m[3], 10) : 0));
    if (mins < 1 || mins > 7 * 24 * 60) return false;
    out.estimateMin = mins;
    chips.push({ kind: 'estimate', label: mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min` });
    return true;
  });

  // ── repeats ───────────────────────────────────────────────────
  const setRepeat = (r: Recurrence) => { out.recurrence = r; chips.push({ kind: 'repeat', label: describeRecurrence(r) }); return true; };
  const everyUnit = /\bevery\s+(?:(other)\s+|(\d+)\s+)?(day|week|month|year)s?\b/i;
  const everyDays = new RegExp(`\\bevery\\s+((?:${WD})\\b(?:\\s*(?:,|and|&|\\+)\\s*(?:${WD})\\b)*)`, 'i');
  const everyGroup = /\bevery\s+(weekday|weekend)s?\b/i;
  const adverb = /\b(daily|weekly|monthly|yearly|annually)\b/i;
  const freqOf = (u: string): Recurrence['freq'] => (({ day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' } as const)[u.toLowerCase() as 'day'] );
  (
    once(everyUnit, (m) => setRepeat({ freq: freqOf(m[3]), interval: m[1] ? 2 : m[2] ? Math.max(1, parseInt(m[2], 10)) : 1 })) ||
    once(everyGroup, (m) => setRepeat({ freq: 'weekly', interval: 1, byWeekday: m[1].toLowerCase() === 'weekday' ? [1, 2, 3, 4, 5] : [0, 6] })) ||
    once(everyDays, (m) => {
      const days = [...new Set([...m[1].toLowerCase().matchAll(/mon|tue|wed|thu|fri|sat|sun/g)].map((x) => WD_ABBR[x[0]]))];
      return days.length ? setRepeat({ freq: 'weekly', interval: 1, byWeekday: days }) : false;
    }) ||
    once(adverb, (m) => setRepeat({ freq: ({ daily: 'daily', weekly: 'weekly', monthly: 'monthly', yearly: 'yearly', annually: 'yearly' } as const)[m[1].toLowerCase() as 'daily'], interval: 1 }))
  );

  // ── times ─────────────────────────────────────────────────────
  const setTimes = (a: string | null, b: string | null = null) => {
    if (!a) return false;
    out.startTime = a;
    out.endTime = b && b > a ? b : null;
    chips.push({ kind: 'time', label: out.endTime ? `${fmtTime(a, tf)} – ${fmtTime(out.endTime, tf)}` : fmtTime(a, tf) });
    return true;
  };
  const range = '(?:-|–|—|to|until)';
  (
    once(new RegExp(`(?:\\b(?:from|at)\\s+)?\\b(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\s*${range}\\s*(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)\\b`, 'i'), (m) => {
      const e = to24(+m[4], +(m[5] ?? 0), m[6]);
      let st = to24(+m[1], +(m[2] ?? 0), m[3] ?? m[6]);
      if (st && e && !m[3] && st >= e) st = to24(+m[1], +(m[2] ?? 0), m[6].toLowerCase() === 'pm' ? 'am' : 'pm');
      return !!st && !!e && st < e && setTimes(st, e);
    }) ||
    once(new RegExp(`(?:\\b(?:from|at)\\s+)?\\b([01]?\\d|2[0-3]):([0-5]\\d)\\s*${range}\\s*([01]?\\d|2[0-3]):([0-5]\\d)\\b`, 'i'), (m) => {
      const st = to24(+m[1], +m[2]), e = to24(+m[3], +m[4]);
      return !!st && !!e && st < e && setTimes(st, e);
    }) ||
    once(/(?:\b(?:at|by)\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i, (m) => setTimes(to24(+m[1], +(m[2] ?? 0), m[3]))) ||
    once(/(?:\b(?:at|by)\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\b/, (m) => setTimes(to24(+m[1], +m[2]))) ||
    once(/(?:\bat\s+)?\b(noon|midday|midnight)\b/i, (m) => setTimes(m[1].toLowerCase() === 'midnight' ? '00:00' : '12:00'))
  );

  // ── dates ─────────────────────────────────────────────────────
  const setDate = (d: string | null) => {
    if (!d) return false;
    out.dueDate = d;
    chips.push({ kind: 'date', label: relDay(d, today, order) });
    return true;
  };
  const nextOnOrAfter = (from: string, wd: number, strict: boolean) => {
    const diff = (wd - weekdayOf(from) + 7) % 7;
    return addDays(from, diff === 0 && strict ? 7 : diff);
  };
  const monthDay = (mo: number, day: number, yr?: number) => {
    if (day < 1 || day > 31) return null;
    let y = yr ?? parseDateStr(today).getFullYear();
    let d = new Date(y, mo, day);
    if (d.getMonth() !== mo) return null; // e.g. Feb 31
    if (!yr && toDateStr(d) < today) { y += 1; d = new Date(y, mo, day); if (d.getMonth() !== mo) return null; }
    return toDateStr(d);
  };
  const year4 = (y: string | undefined) => (y ? (y.length === 2 ? 2000 + +y : +y) : undefined);
  (
    once(new RegExp(`${PREP}(?<![\\d-])(\\d{4})-(\\d{2})-(\\d{2})(?![\\d-])`, 'i'), (m) => { const d = new Date(+m[1], +m[2] - 1, +m[3]); return d.getMonth() === +m[2] - 1 && setDate(toDateStr(d)); }) ||
    once(new RegExp(`${PREP}\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'), (m) => setDate(monthDay(monthIndex(m[1]), +m[2], year4(m[3])))) ||
    once(new RegExp(`${PREP}\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s+(\\d{4}))?`, 'i'), (m) => setDate(monthDay(monthIndex(m[2]), +m[1], year4(m[3])))) ||
    once(/\b(?:on|by|due|before)\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])|(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\d/])/i, (m) => {
      const a = +(m[1] ?? m[4]), b = +(m[2] ?? m[5]), y = year4(m[3] ?? m[6]);
      const [mo, da] = order === 'DMY' ? [b, a] : [a, b];
      return mo >= 1 && mo <= 12 && setDate(monthDay(mo - 1, da, y));
    }) ||
    once(new RegExp(`${PREP}\\b(?:(this|next)\\s+)?(${WD_FULL})\\b`, 'i'), (m) => {
      const wd = wdIndex(m[2]);
      if (m[1]?.toLowerCase() === 'next') return setDate(addDays(startOfWeek(today, 1), 7 + ((wd + 6) % 7)));
      return setDate(nextOnOrAfter(today, wd, m[1]?.toLowerCase() !== 'this'));
    }) ||
    once(new RegExp(`\\b(?:(on|this|next)\\s+)(${WD})\\b`, 'i'), (m) => {
      const wd = wdIndex(m[2]);
      if (m[1].toLowerCase() === 'next') return setDate(addDays(startOfWeek(today, 1), 7 + ((wd + 6) % 7)));
      return setDate(nextOnOrAfter(today, wd, m[1].toLowerCase() === 'on'));
    }) ||
    once(new RegExp(`${PREP}\\b(today|tonight|tomorrow|tmrw|tmr)\\b`, 'i'), (m) => setDate(/^to(day|night)$/i.test(m[1]) ? today : addDays(today, 1))) ||
    once(/\bin\s+(\d{1,3})\s*(day|week|month)s?\b/i, (m) => {
      const n = +m[1], u = m[2].toLowerCase();
      return setDate(u === 'day' ? addDays(today, n) : u === 'week' ? addDays(today, 7 * n) : addMonths(today, n));
    }) ||
    once(/\bnext\s+(week|month)\b/i, (m) => setDate(m[1].toLowerCase() === 'week' ? addDays(startOfWeek(today, 1), 7) : addMonths(toDateStr(new Date(parseDateStr(today).getFullYear(), parseDateStr(today).getMonth(), 1)), 1)))
  );

  // A repeat or a time on its own still needs a day to live on.
  const nowHM = `${pad2(new Date(ctx.now).getHours())}:${pad2(new Date(ctx.now).getMinutes())}`;
  const timePassed = !!out.startTime && out.startTime <= nowHM;
  if (!out.dueDate && out.recurrence) {
    const r = out.recurrence;
    const from = timePassed ? 1 : 0; // "every day 8am" typed at 10am starts tomorrow
    out.dueDate = r.byWeekday?.length ? Array.from({ length: 8 }, (_, i) => addDays(today, from + i)).find((d) => r.byWeekday!.includes(weekdayOf(d)))! : addDays(today, from);
    chips.unshift({ kind: 'date', label: relDay(out.dueDate, today, order) });
  } else if (!out.dueDate && out.startTime) {
    out.dueDate = timePassed ? addDays(today, 1) : today;
    chips.unshift({ kind: 'date', label: relDay(out.dueDate, today, order) });
  }
  if (out.recurrence && out.dueDate && (out.recurrence.freq === 'monthly' || out.recurrence.freq === 'yearly')) out.recurrence.anchorDay = parseDateStr(out.dueDate).getDate();

  // ── title: whatever is left ───────────────────────────────────
  let title = s.replace(/\s+/g, ' ').trim();
  while (/\s(on|at|by|due|for|until|from|this|next|in|before|every)$/i.test(title)) title = title.replace(/\s(on|at|by|due|for|until|from|this|next|in|before|every)$/i, '');
  out.title = title || input.trim();
  const order2: QuickAddChip['kind'][] = ['date', 'time', 'repeat', 'priority', 'project', 'category', 'estimate', 'tag'];
  chips.sort((a, b) => order2.indexOf(a.kind) - order2.indexOf(b.kind));
  return out;
}
