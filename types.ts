export type Priority = 0 | 1 | 2 | 3 | 4;
export type TaskStatus = 'todo' | 'doing' | 'done';
export const PRIORITY_LABEL = ['No priority', 'Low', 'Medium', 'High', 'Urgent'] as const;
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', doing: 'In progress', done: 'Done' };

export interface Recurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  byWeekday?: number[]; // 0 = Sunday … 6 = Saturday (weekly rules)
  anchorDay?: number; // day of month to keep (monthly / yearly rules)
  until?: string | null; // YYYY-MM-DD
  fromCompletion?: boolean; // repeat N after completing instead of on a fixed schedule
}

export interface Category { id: string; name: string; color: string; sortOrder: number; taskCount: number }
export interface Tag { id: string; name: string; color: string | null; taskCount: number }

export interface Task {
  id: string;
  parentId: string | null;
  categoryId: string | null;
  projectId: string | null;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: Priority;
  progress: number; // 0–100; 100 means done
  startDate: string | null;
  dueDate: string | null;
  startTime: string | null;
  endTime: string | null;
  estimateMin: number | null;
  recurrence: Recurrence | null;
  reminderOffsets: number[];
  completedAt: number | null;
  archivedAt: number | null;
  deletedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  tags: string[];
  subtaskTotal: number;
  subtaskDone: number;
}
export interface TaskDetail extends Task { subtasks: Task[] }

export interface TaskInput {
  title: string;
  notes?: string;
  status?: TaskStatus;
  priority?: Priority;
  progress?: number;
  categoryId?: string | null;
  projectId?: string | null;
  parentId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimateMin?: number | null;
  recurrence?: Recurrence | null;
  tags?: string[];
  reminderOffsets?: number[]; // minutes before the scheduled time
}
export type TaskPatch = Partial<TaskInput> & { addTags?: string[] };

export type TaskScope = 'open' | 'done' | 'all' | 'archived' | 'trash';
export type DueFilter = 'overdue' | 'today' | 'now' | 'week' | 'upcoming' | 'none' | 'any'; // 'now' = due today or already overdue
export type TaskSort = 'manual' | 'due' | 'priority' | 'created' | 'updated' | 'completed' | 'title';
export interface TaskFilter {
  scope?: TaskScope;
  q?: string;
  categoryId?: string | 'none';
  projectId?: string;
  dueFrom?: string;
  dueTo?: string;
  tag?: string;
  priority?: number[];
  due?: DueFilter;
  includeSubtasks?: boolean;
  sort?: TaskSort;
  dir?: 'asc' | 'desc';
  limit?: number;
}
export interface MoveTarget { status?: TaskStatus; beforeId?: string | null; afterId?: string | null }
export interface TaskCounts { today: number; overdue: number; open: number; week: number; done: number; archived: number; trash: number }
export interface Overview {
  today: string;
  dueToday: number;
  doneToday: number;
  overdue: number;
  completedByDay: { date: string; count: number }[]; // last 7 days, oldest first
  streakDays: number;
}

export interface ReminderView {
  id: string;
  taskId: string | null;
  eventId: string | null;
  taskTitle: string;
  taskDueDate: string | null;
  taskStartTime: string | null;
  offsetMin: number;
  fireAt: number;
  status: 'pending' | 'fired' | 'done';
  firedAt: number | null;
  acknowledgedAt: number | null;
  snoozeCount: number;
}

export type ShortcutAction = 'palette' | 'newTask' | 'toggleSidebar' | 'goHome' | 'goTasks' | 'goCalendar' | 'goReminders' | 'goSettings' | 'toggleTheme';
export type ViewId = 'home' | 'calendar' | 'tasks' | 'projects' | 'reminders' | 'settings';
export type CalendarMode = 'day' | 'week' | 'month' | 'year' | 'agenda';

export interface Settings {
  profile: { name: string; onboarded: boolean };
  appearance: { theme: 'system' | 'light' | 'dark'; accent: string; sidebarCollapsed: boolean; startView: ViewId; taskLayout: 'list' | 'board'; calendarView: CalendarMode };
  general: { firstDayOfWeek: 0 | 1 | 6; dateFormat: 'MDY' | 'DMY' | 'YMD'; timeFormat: '12h' | '24h'; allDayReminderTime: string };
  startup: { launchAtLogin: boolean; startMinimized: boolean; runInBackground: boolean };
  notifications: { enabled: boolean; sound: boolean; persistentEveryMin: number; snoozeMinutes: number; autoRemind: boolean; popup: boolean; popupSeconds: number };
  shortcuts: Record<ShortcutAction, string>;
  capture: { globalEnabled: boolean; globalShortcut: string };
}
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export type BackupKind = 'auto' | 'manual' | 'on-exit' | 'pre-migration' | 'pre-restore' | 'pre-import';
export interface BackupConfig { enabled: boolean; folder: string; mirrorFolder: string; minIntervalMin: number; keep: number; onExit: boolean }
export interface BackupInfo { file: string; path: string; kind: BackupKind; createdAt: number; sizeBytes: number; location: 'primary' | 'mirror' }
export interface BackupStatus {
  config: BackupConfig;
  lastBackupAt: number | null;
  lastBackupKind: BackupKind | null;
  lastError: string | null;
  mirrorError: string | null;
  nextBackupAt: number | null;
  backupCount: number;
  unsavedChanges: boolean;
}
export interface VerifyResult { ok: boolean; problem: string | null; schemaVersion: number; tooNew: boolean; counts: Record<string, number>; sizeBytes: number }
export interface RestoreResult { restoredFrom: string; safetyBackup: string; counts: Record<string, number> }
export interface RecoveryNotice { at: number; reason: string; corruptFile: string | null; restoredFrom: string | null }
export interface ImportResult { source: string; inserted: Record<string, number>; skipped: number; safetyBackup: string | null }

export interface SearchResults {
  tasks: Task[];
  events: CalendarEvent[];
  categories: Category[];
  tags: Tag[];
}
export interface Project {
  id: string; name: string; notes: string; color: string; status: 'active' | 'done' | 'archived'; deadline: string | null;
  taskTotal: number; taskDone: number; overdue: number; progress: number; createdAt: number;
}
export interface ProjectInput { name: string; color: string; notes?: string; deadline?: string | null; status?: Project['status'] }

export interface CalendarEvent {
  id: string; title: string; notes: string; location: string; allDay: boolean;
  startDate: string; startTime: string | null; endDate: string; endTime: string | null;
  categoryId: string | null; recurrence: Recurrence | null; reminderOffsets: number[]; createdAt: number; updatedAt: number;
}
export interface EventInput {
  title: string; notes?: string; location?: string; allDay?: boolean; startDate: string; startTime?: string | null; endDate?: string; endTime?: string | null;
  categoryId?: string | null; recurrence?: Recurrence | null; reminderOffsets?: number[];
}
export type EventPatch = Partial<EventInput>;
export interface EventOccurrence {
  key: string; eventId: string; title: string; allDay: boolean; startDate: string; startTime: string | null; endDate: string; endTime: string | null;
  categoryId: string | null; location: string; recurring: boolean;
}
export interface Conflict { kind: 'event' | 'task'; id: string; title: string; startTime: string; endTime: string }
export interface ConflictQuery { startDate: string; startTime: string | null; endDate?: string; endTime?: string | null; allDay?: boolean; excludeEventId?: string }
export interface CalendarData { events: EventOccurrence[]; tasks: Task[] }

export interface AppInfo { version: string; platform: string; dataDir: string; dbFile: string; electron: string; schemaVersion: number }

/** Request/response contract between the renderer and the main process. */
export interface NexusApi {
  'app.info': () => AppInfo;
  'app.takeRecoveryNotice': () => RecoveryNotice | null;
  'app.reveal': (what: 'data' | 'backups' | 'logs') => void;
  'app.quit': () => void;
  'app.testReminder': () => void;
  'calendar.range': (from: string, to: string) => CalendarData;
  'events.get': (id: string) => CalendarEvent | null;
  'events.create': (input: EventInput) => CalendarEvent;
  'events.update': (id: string, patch: EventPatch) => CalendarEvent;
  'events.delete': (id: string) => void;
  'events.restore': (id: string) => void;
  'events.conflicts': (q: ConflictQuery) => Conflict[];
  'projects.list': () => Project[];
  'projects.create': (input: ProjectInput) => Project;
  'projects.update': (id: string, patch: Partial<ProjectInput>) => Project;
  'projects.delete': (id: string) => number;
  'settings.get': () => Settings;
  'settings.set': (patch: DeepPartial<Settings>) => Settings;
  'tasks.list': (f?: TaskFilter) => Task[];
  'tasks.get': (id: string) => TaskDetail | null;
  'tasks.create': (input: TaskInput) => Task;
  'tasks.update': (id: string, patch: TaskPatch) => Task;
  'tasks.toggle': (id: string) => { task: Task; next: Task | null };
  'tasks.duplicate': (id: string) => Task;
  'tasks.bulkUpdate': (ids: string[], patch: TaskPatch) => number;
  'tasks.move': (id: string, to: MoveTarget) => void;
  'tasks.archive': (ids: string[], archived: boolean) => number;
  'tasks.trash': (ids: string[]) => number;
  'tasks.restore': (ids: string[]) => number;
  'tasks.purge': (ids: string[]) => number;
  'tasks.emptyTrash': () => number;
  'tasks.counts': () => TaskCounts;
  'tasks.overview': () => Overview;
  'categories.list': () => Category[];
  'categories.create': (name: string, color: string) => Category;
  'categories.update': (id: string, patch: { name?: string; color?: string }) => Category;
  'categories.delete': (id: string) => number;
  'tags.list': () => Tag[];
  'search.query': (q: string) => SearchResults;
  'reminders.list': (scope: 'attention' | 'upcoming' | 'history') => ReminderView[];
  'reminders.ack': (id: string) => void;
  'reminders.ackAll': () => void;
  'reminders.snooze': (id: string, minutes: number) => void;
  'backup.status': () => BackupStatus;
  'backup.setConfig': (patch: Partial<BackupConfig>) => BackupStatus;
  'backup.create': () => BackupInfo;
  'backup.list': () => BackupInfo[];
  'backup.verify': (file: string) => VerifyResult;
  'backup.restore': (file: string) => RestoreResult;
  'backup.chooseFile': () => string | null;
  'backup.chooseFolder': () => string | null;
  'data.exportJson': () => string | null;
  'data.exportCsv': () => string | null;
  'data.importJson': () => ImportResult | null;
  'data.importCsv': () => ImportResult | null;
  'data.integrityCheck': () => { ok: boolean; message: string };
}
export type ApiChannel = keyof NexusApi;
/** Main-process handlers may be async (dialogs); the renderer always receives a Promise. */
export type ApiHandlers = { [K in ApiChannel]: (...args: Parameters<NexusApi[K]>) => ReturnType<NexusApi[K]> | Promise<ReturnType<NexusApi[K]>> };
export const API_CHANNELS: ApiChannel[] = [
  'app.info', 'app.takeRecoveryNotice', 'app.reveal', 'app.quit', 'app.testReminder',
  'calendar.range', 'events.get', 'events.create', 'events.update', 'events.delete', 'events.restore', 'events.conflicts',
  'projects.list', 'projects.create', 'projects.update', 'projects.delete', 'settings.get', 'settings.set',
  'tasks.list', 'tasks.get', 'tasks.create', 'tasks.update', 'tasks.toggle', 'tasks.duplicate', 'tasks.bulkUpdate', 'tasks.move',
  'tasks.archive', 'tasks.trash', 'tasks.restore', 'tasks.purge', 'tasks.emptyTrash', 'tasks.counts', 'tasks.overview',
  'categories.list', 'categories.create', 'categories.update', 'categories.delete', 'tags.list', 'search.query',
  'reminders.list', 'reminders.ack', 'reminders.ackAll', 'reminders.snooze',
  'backup.status', 'backup.setConfig', 'backup.create', 'backup.list', 'backup.verify', 'backup.restore', 'backup.chooseFile', 'backup.chooseFolder',
  'data.exportJson', 'data.exportCsv', 'data.importJson', 'data.importCsv', 'data.integrityCheck',
];

/** Events pushed from the main process to the renderer. */
export type PushEvent = 'data:changed' | 'reminder:fired' | 'backup:updated' | 'ui:command' | 'app:recovered';
export const PUSH_EVENTS: PushEvent[] = ['data:changed', 'reminder:fired', 'backup:updated', 'ui:command', 'app:recovered'];
