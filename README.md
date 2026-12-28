DISCLAIMER THIS WAS VIBECODED WITH SONNET 5.5 I WILL TRY TO REPLACE THE CODE WITH CODE MADE BY ME IN THE FUTURE BUT THIS WAS A TEST TO MAKE AN APP FOR MY PERSONAL USE 

[Download NEXUS 0.1.0-alpha for Windows](https://github.com/Mido-mayadoo/Nexus/releases/download/Releases-windows/](https://github.com/Mido-mayadoo/Nexus/releases/tag/Releases-windows)



NEXUS
A private, local-first personal planner for Windows 10 and 11. Your tasks, reminders and settings live in one
file on your computer. There is no account, no cloud, no subscription, and the app blocks every network request.
Version 0.1.0 — Phase 1: Foundation. This release delivers the three things that matter most —
local-first storage, automatic backups, and the <kbd>Ctrl</kbd>+<kbd>K</kbd> command palette — plus a complete
task manager, dashboard and reminder engine. Calendar, notes, goals, habits and analytics are the next phases
(see Roadmap). Nothing in the app is a placeholder: every button does what it says.
---
Install
Installer (recommended): run `NEXUS-Setup-0.1.0.exe`. It installs for your user account only, so it needs no
administrator rights, and adds Start-menu and desktop shortcuts.
> The installer is not code-signed (that needs a paid certificate), so Windows SmartScreen may say
> *“Windows protected your PC”*. Choose **More info → Run anyway**. You can inspect everything in this repository.
Portable: unzip `NEXUS-0.1.0-portable.zip` anywhere and run `NEXUS.exe`. Your data still goes to the folders below.
Uninstalling never deletes your data. Tasks, settings and backups stay where they are, so reinstalling picks up
exactly where you left off.
Where things are stored
What	Where
Your data (SQLite)	`%APPDATA%\NEXUS\nexus.db`
Automatic backups	`Documents\NEXUS Backups\` (change it in Settings → Data & backups)
Diagnostics log (never contains task text)	`%APPDATA%\NEXUS\logs\`
A damaged data file, if one is ever found	`%APPDATA%\NEXUS\damaged\` (kept, never deleted)
---

1. Local-first
One SQLite database on your disk (WAL mode, `synchronous=FULL`, foreign keys enforced). Every change is committed as you
make it — there is no save button and nothing to lose by closing the window.
Fully offline. The renderer has a strict Content-Security-Policy and the main process cancels every `http(s)`/`ws(s)`
request, so a bug or a malicious link cannot send your data anywhere.
Open formats: export everything as JSON, tasks as CSV, and every backup is a plain `.db` file any SQLite tool can open.
2. Automatic backups
A consistent snapshot (`VACUUM INTO`) is taken in the background after you change something (at most every 30 minutes by
default), when NEXUS closes, before any upgrade of the data format, before any restore, and before any import.
Every backup is integrity-checked the moment it is written, then listed in Settings with a one-click Restore.
Restoring always saves a safety copy of what you have now first, so a restore can itself be undone.
Second location: a backup on the same drive does not survive a drive failure or a Windows reinstall. Settings → Data &
backups lets you add a second folder (another drive, USB stick, OneDrive/Dropbox folder); every backup is copied there too.
If the data file is ever found damaged at start-up, NEXUS sets it aside (never deletes it) and restores the newest healthy
backup automatically, then tells you what happened.
Old automatic backups are pruned (default: keep 30). Manual backups are never deleted.
3. Command palette — <kbd>Ctrl</kbd>+<kbd>K</kbd>
Find or create anything without touching the mouse.
Type to search tasks, categories and tags, jump to any view, or run actions (back up now, switch theme, export…).
Start with `>` to see only commands.
<kbd>Ctrl</kbd>+<kbd>Enter</kbd> turns whatever you typed into a task. <kbd>Ctrl</kbd>+<kbd>N</kbd> opens straight into
add-a-task mode; <kbd>Shift</kbd>+<kbd>Enter</kbd> adds it and keeps the palette open for rapid capture.
A global shortcut (default <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd>) opens quick capture from any app.
Every shortcut can be changed in Settings → Shortcuts.
Quick-add language
Type naturally; what NEXUS understood is shown as chips before you press Enter.
You type	Result
`tomorrow`, `friday`, `next monday`, `in 3 days`, `dec 28`, `2027-04-15`, `by 12/31`	due date
`5pm`, `17:30`, `noon`, `2-3pm`, `13:00-14:30`	time (a range becomes a time block)
`!urgent` `!high` `!med` `!low` (or `!1`–`!4`)	priority
`#family`	tag (created if new)
`@Work`	category (must already exist)
`~30m`, `~1h30m`	time estimate
`every day`, `every 2 weeks`, `every mon, wed`, `every weekday`, `monthly`	repeat
Example: `Call Anna tomorrow 5pm !high #family ~30m`
---
What's in this release
Home — greeting, date and time, today's progress ring, overdue and today lists, priority tasks, what's coming up,
recently completed, a 7-day completion chart, quick add.
Tasks — list and board views, drag-and-drop ordering, grouping (date / priority / category), sorting, filtering,
search, bulk edit, subtasks, tags, categories, priorities, due and start dates, start/end times, estimates, recurring tasks,
reminders, duplicate, archive, trash with 30-day recovery, undo for every destructive action, "reschedule overdue" (only
when you ask, with a confirmation and undo).
Reminders — Windows notifications that work while the window is minimized or closed to the tray, snooze, repeat
until dismissed, history. Reminders are stored in the database: they survive restarts and ones missed while the app
was closed fire when it starts.
Personalisation — light/dark/system theme, accent colour, date and time format, first day of week, startup and tray
behaviour, collapsible sidebar, customisable shortcuts.
Build from source
Requires Node.js 22 or newer (NEXUS uses Electron's bundled SQLite, so there is nothing native to compile).
```bash
npm install
npm start            # build and run
npm test             # 40 unit tests, run on Node and inside Electron's own runtime
npm run typecheck
npm run dist         # Windows installer + portable zip into ./release
```
`npm run e2e` launches the real app, drives it through the DevTools protocol (first run, quick capture, search, autosave,
backup, restore, theme, a live reminder, a hard `SIGKILL`) and saves screenshots. It runs under a virtual display on Linux.
The first `npm run dist` downloads Electron and NSIS from GitHub, so it needs internet once. To build the Windows installer
on Linux without Wine: `PATH="$PWD/scripts/wine-shim:$PATH" npx electron-builder --win`.
Project layout
```
src/shared/       types, dates, recurrence rules, natural-language parser (pure, shared by both sides)
src/main/
  database/       SQLite connection, migrations, crash recovery
  modules/        tasks · categories · reminders · backup · data (import/export) · search · settings
  main.ts         window, tray, notifications, IPC, shutdown
src/preload/      the only bridge between the interface and the system (two functions)
src/renderer/     interface (Preact): shell, palette, views, design system (styles.css)
tests/            unit tests · scripts/e2e.mjs  end-to-end test
```
Adding a table later is one append-only entry in `src/main/database/migrations.ts`; NEXUS backs up, migrates in a
transaction, and refuses to open data written by a newer version rather than risk damaging it.
Honest status
The 40 unit tests and 30 end-to-end checks pass. They were run on Linux, against the same Electron and SQLite versions the
Windows build uses, including on the exact `app.asar` shipped in the installer.
The Windows installer and executable were built here (icon and version info verified) but could not be run on Windows
in this environment. Windows-only behaviour — the tray, toast notifications, start-at-sign-in, the global shortcut, the title-bar
overlay — uses standard Electron APIs but has not been exercised on a real Windows machine yet. Please report anything odd.
No auto-update and no code signing yet.
Roadmap
Phase	Adds
2 — Calendar & planning	Day / week / month / year / agenda views, events, drag-to-schedule, recurring events, conflict detection, tasks on the calendar, "Plan My Day", time blocking, weekly review (never moving or deleting anything silently)
3 — Notes, goals, habits	Rich-text notes with folders, tags, task- and date-links; goals with milestones; habits with streaks and calendar history (encouraging, not guilt-inducing); projects
4 — Insight & focus	Statistics dashboard (all computed from stored data), Pomodoro / stopwatch / countdown, focus mode, journal, Eisenhower matrix, calendar heat-map, dashboard widgets
5 — Polish	Checklists, attachments, task dependencies, time tracking, accessibility audit, code signing, optional auto-update


