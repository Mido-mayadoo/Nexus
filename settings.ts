import type { DatabaseManager } from '../database/connection';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { DeepPartial, Settings } from '../../shared/types';

const ENUMS: Record<string, string[]> = {
  'appearance.theme': ['system', 'light', 'dark'],
  'appearance.startView': ['home', 'calendar', 'tasks', 'projects', 'reminders', 'settings'],
  'appearance.calendarView': ['day', 'week', 'month', 'year', 'agenda'],
  'appearance.taskLayout': ['list', 'board'],
  'general.dateFormat': ['MDY', 'DMY', 'YMD'],
  'general.timeFormat': ['12h', '24h'],
};
const sections = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

function cleanSection(name: string, value: unknown, current: Record<string, any>): Record<string, any> {
  const def = (DEFAULT_SETTINGS as any)[name] as Record<string, any>;
  const src = (value && typeof value === 'object' ? value : {}) as Record<string, any>;
  const out = { ...current };
  for (const key of Object.keys(def)) {
    if (!(key in src)) continue;
    const v = src[key];
    if (name === 'shortcuts') { if (typeof v === 'string' && v.length <= 40) out[key] = v; continue; }
    if (typeof v !== typeof def[key]) continue;
    if (ENUMS[`${name}.${key}`] && !ENUMS[`${name}.${key}`].includes(v)) continue;
    if (key === 'accent' && !/^#[0-9a-fA-F]{6}$/.test(v)) continue;
    if (key === 'firstDayOfWeek' && ![0, 1, 6].includes(v)) continue;
    if (key === 'allDayReminderTime' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) continue;
    if (key === 'name') { out[key] = v.trim().slice(0, 60); continue; }
    if (key === 'persistentEveryMin') { out[key] = Math.max(0, Math.min(240, Math.round(v))); continue; }
    if (key === 'popupSeconds') { out[key] = Math.max(0, Math.min(300, Math.round(v))); continue; }
    if (key === 'snoozeMinutes') { out[key] = Math.max(1, Math.min(1440, Math.round(v))); continue; }
    if (key === 'globalShortcut' && (v.length > 40 || !v.trim())) continue;
    out[key] = v;
  }
  return out;
}

export class SettingsService {
  constructor(private m: DatabaseManager) {}

  get(): Settings {
    const rows = this.m.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const stored = Object.fromEntries(rows.map((r) => { try { return [r.key, JSON.parse(r.value)]; } catch { return [r.key, {}]; } }));
    const out: any = {};
    for (const s of sections) out[s] = cleanSection(s, stored[s], structuredClone((DEFAULT_SETTINGS as any)[s]));
    return out as Settings;
  }

  set(patch: DeepPartial<Settings>): Settings {
    const current = this.get();
    this.m.tx(() => {
      const up = this.m.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const s of sections) {
        if (!(patch as any)[s]) continue;
        up.run(s, JSON.stringify(cleanSection(s, (patch as any)[s], (current as any)[s])));
      }
    }, ['settings']);
    return this.get();
  }
}
