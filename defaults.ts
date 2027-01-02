import type { Settings, ShortcutAction } from './types';

export const ACCENTS: { name: string; value: string }[] = [
  { name: 'Tide', value: '#14b8a6' },
  { name: 'Cobalt', value: '#4f7cff' },
  { name: 'Iris', value: '#8b6cf6' },
  { name: 'Rose', value: '#e5527a' },
  { name: 'Ember', value: '#f07a3c' },
  { name: 'Moss', value: '#5fae5b' },
  { name: 'Graphite', value: '#7b8494' },
];
export const CATEGORY_COLORS = ['#4f7cff', '#14b8a6', '#8b6cf6', '#e5527a', '#f07a3c', '#d9a514', '#5fae5b', '#7b8494'];

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  palette: 'Command palette',
  newTask: 'New task',
  toggleSidebar: 'Collapse or expand sidebar',
  goHome: 'Go to Home',
  goTasks: 'Go to Tasks',
  goCalendar: 'Go to Calendar',
  goReminders: 'Go to Reminders',
  goSettings: 'Open Settings',
  toggleTheme: 'Switch light / dark',
};

export const DEFAULT_SETTINGS: Settings = {
  profile: { name: '', onboarded: false },
  appearance: { theme: 'system', accent: ACCENTS[0].value, sidebarCollapsed: false, startView: 'home', taskLayout: 'list', calendarView: 'month' },
  general: { firstDayOfWeek: 1, dateFormat: 'MDY', timeFormat: '12h', allDayReminderTime: '09:00' },
  startup: { launchAtLogin: false, startMinimized: false, runInBackground: true },
  notifications: { enabled: true, sound: true, persistentEveryMin: 0, snoozeMinutes: 10, autoRemind: true, popup: true, popupSeconds: 12 },
  shortcuts: {
    palette: 'Ctrl+K',
    newTask: 'Ctrl+N',
    toggleSidebar: 'Ctrl+B',
    goHome: 'Ctrl+1',
    goTasks: 'Ctrl+2',
    goCalendar: 'Ctrl+4',
    goReminders: 'Ctrl+3',
    goSettings: 'Ctrl+,',
    toggleTheme: 'Ctrl+Shift+L',
  },
  capture: { globalEnabled: true, globalShortcut: 'Ctrl+Alt+Space' },
};

export const REMINDER_PRESETS: { label: string; offset: number }[] = [
  { label: 'At time of task', offset: 0 },
  { label: '5 minutes before', offset: 5 },
  { label: '15 minutes before', offset: 15 },
  { label: '30 minutes before', offset: 30 },
  { label: '1 hour before', offset: 60 },
  { label: '1 day before', offset: 1440 },
];
export const reminderLabel = (offset: number) =>
  REMINDER_PRESETS.find((p) => p.offset === offset)?.label ??
  (offset % 1440 === 0 ? `${offset / 1440} days before` : offset % 60 === 0 ? `${offset / 60} hours before` : `${offset} minutes before`);
