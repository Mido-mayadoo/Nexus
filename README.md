<div align="center">

# NEXUS

**A private, local-first personal planner for Windows.**
Your tasks live on your computer. No account, no cloud, no subscription.

![Status: alpha](https://img.shields.io/badge/status-alpha-orange)
![Platform: Windows 10/11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-blue)
![License: MIT](https://img.shields.io/badge/license-MIT-green)
![Built with AI](https://img.shields.io/badge/built%20with-AI%20assistance-8a63d2)

[**Download**](../../releases/latest) · [Features](#features) · [Privacy](#your-data-and-privacy) · [Roadmap](#roadmap) · [Built with AI](#built-with-ai)

<img src="docs/screenshots/home-dark.png" alt="NEXUS home screen in dark mode" width="860">

</div>

> [!WARNING]
> **Alpha software.** NEXUS 0.2.0 is an early release and has so far been tested on Linux only, not on real Windows
> machines. It is built to protect your data (see below), but please keep your own copy of anything important and
> [report problems](../../issues/new/choose).

## Why NEXUS

* **Local-first.** Everything lives in one SQLite file on your disk. The app works fully offline and blocks every network request.
* **Backups you don't have to think about.** Automatic, verified, one-click restore, optional second location.
* **Keyboard-first.** Press **Ctrl+K** to find or create anything. Type "Call Anna tomorrow 5pm !high #family" and it understands.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/command-palette.png" alt="Command palette turning plain text into a task"></td>
<td width="50%"><img src="docs/screenshots/calendar-week.png" alt="Week view with events and tasks"></td>
</tr>
<tr>
<td align="center"><sub>Ctrl+K: search, jump, or create from plain text</sub></td>
<td align="center"><sub>Calendar: events and tasks side by side</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/board.png" alt="Board view"></td>
<td width="50%" align="center"><img src="docs/screenshots/reminder-popup.png" alt="Floating reminder popup" width="392"></td>
</tr>
<tr>
<td align="center"><sub>List and board views with drag-and-drop</sub></td>
<td align="center"><sub>Reminders pop up even when NEXUS is in the tray</sub></td>
</tr>
</table>

## Download

Get the latest build from the [**Releases page**](../../releases/latest).

* `NEXUS-Setup-<version>.exe`: installer for Windows 10/11 (64-bit). Installs for your user only; no administrator rights.
* `NEXUS-<version>-portable.zip`: unzip anywhere and run `NEXUS.exe`.

The installer is **not code-signed**, so Windows SmartScreen will warn you. Choose *More info → Run anyway*, and, if you like,
verify the download first with `Get-FileHash .\NEXUS-Setup-0.2.0.exe -Algorithm SHA256` against the hash in the release notes.
Uninstalling never deletes your data.

## Features

**Calendar & events** · month, week, day, year and agenda views · tasks and events side by side · drag to reschedule · repeating events · all-day and multi-day events · reminders · overlap warnings that never move anything for you

**Projects** · group tasks into projects with a deadline and live progress

**Tasks** · list and board views · drag-and-drop · subtasks · tags and colour-coded categories · priorities · due and start dates ·
start/end times · a percent-complete slider · estimates · recurring tasks · reminders · bulk edit · duplicate · archive · trash with 30-day recovery · undo

**Reminders** · a small floating popup in the corner of your screen with a soft chime, even when NEXUS is only in the tray (it never steals focus, and hides itself after a time you choose) · snooze · repeat until
dismissed · stored in the database, so they survive restarts and ones missed while closed fire on launch

**Command palette (Ctrl+K)** · search tasks, categories and tags · jump to any view · run actions · global quick-capture shortcut

**Home** · greeting · today's progress ring · overdue, today, priority and upcoming · weekly completion chart

**Make it yours** · light, dark or system theme · accent colour · date/time formats · first day of week · customisable shortcuts

### Quick-add language

| Type | Means |
| --- | --- |
| `tomorrow` `friday` `next monday` `in 3 days` `dec 28` `2027-04-15` | due date |
| `5pm` `17:30` `noon` `2-3pm` | time (a range becomes a time block) |
| `!urgent` `!high` `!med` `!low` | priority |
| `#family` | tag |
| `@Work` | category (must exist) |
| `~30m` `~1h30m` | estimate |
| `every day` `every 2 weeks` `every mon, wed` `every weekday` | repeat |

## Your data and privacy

* No account, no analytics, no telemetry, no update checks. The app's pages are blocked from making any web request.
* Data: `%APPDATA%\NEXUS\nexus.db`. Backups: `Documents\NEXUS Backups` (changeable).
* A backup on the same drive won't survive a drive failure or Windows reinstall; add a **second location** (another drive, USB
  stick, or a synced folder) in *Settings → Data & backups*.
* Backups are plain SQLite files. You can also export everything as JSON and tasks as CSV, and import them back.
* If the data file is ever found damaged, NEXUS keeps it aside (never deletes it) and restores the newest healthy backup.

## Built with AI

NEXUS was **designed and written with AI assistance**. The feature specification and direction came from the project owner;
the code, tests and documentation were generated by **Claude** (Anthropic's AI assistant).
<!-- Edit this line to describe, honestly, what you did yourself, e.g. specified features, reviewed code, tested on Windows. -->

What that means for you:

* The automated tests (51 unit tests, 43 end-to-end checks) were also AI-written and ran in a Linux environment.
* The code has **not had an independent human security review**. It is open source, so please read it before trusting it with
  sensitive data, and keep your own backups of anything you can't afford to lose.
* Windows-specific behaviour (tray, toast notifications, start at sign-in, global shortcut) has not yet been verified on real
  Windows machines. Bug reports with your Windows version are very welcome.

## Roadmap

| Phase | Adds |
| --- | --- |
| **1** | Tasks, reminders, command palette, backups, dashboard, themes |
| **2 (this release)** | Calendar (day / week / month / year / agenda), events, projects, floating reminder popup |
| **3 (next)** | Rich-text notes, goals, habits, Pomodoro and focus tracking, statistics, "Plan My Day" |
| **4** | Encryption of the live database, then private Wi-Fi sync with an Android app (no server) |
| **5** | Attachments, dependencies, time tracking, code signing, accessibility audit |

## Build from source

Needs Node.js 22+. There is nothing native to compile.

```bash
npm install
npm start          # build and run
npm test           # unit tests on Node and inside Electron's runtime
npm run dist       # installer + portable zip in ./release
```

`npm run e2e` drives the real app end to end and saves screenshots (virtual display on Linux). Architecture, in brief:
`src/main` (SQLite, backups, reminders, tasks) · `src/preload` (a two-function bridge) · `src/renderer` (Preact interface) ·
`src/shared` (pure logic including the quick-add parser).

## Contributing

Issues and pull requests are welcome. Please run `npm run typecheck && npm test` first. By contributing you agree your work is
released under the MIT licence.

## Licence

[MIT](LICENSE). Third-party components are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
