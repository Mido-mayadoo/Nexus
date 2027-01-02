import { useEffect, useState } from 'preact/hooks';
import { call } from './api';
import { eventToAccel } from './keys';
import { Palette } from './palette';
import { CalendarView } from './views/calendar';
import { EventModalHost } from './components/event';
import { ProjectModalHost, ProjectsView } from './views/projects';
import { Home } from './views/home';
import { Inspector } from './views/inspector';
import { RemindersView, SnoozeMenu } from './views/reminders';
import { SettingsView } from './views/settings';
import { settingsSection } from './views/settings-state';
import { TagDialogHost, TasksView, routeTitle } from './views/tasks';
import { CategoryModalHost, categoryModal } from './components/task';
import { attention, backupStatus, banners, categories, confirmState, counts, eventModal, go, openEvent, openTask, palette, projectModal, projects, ready, route, settings, tags, updateSettings, fail, clock, type Smart } from './store';
import { GlobalHosts, Icon, Kbd, Modal, ago, plural } from './ui';
import type { RecoveryNotice, ShortcutAction } from '../shared/types';

function NavButton({ icon, label, count, alert, active, onClick, dotOn }: { icon: string; label: string; count?: number; alert?: boolean; active: boolean; onClick: () => void; dotOn?: boolean }) {
  return (
    <button class={`nav-item ${active ? 'active' : ''}`} onClick={onClick} title={label} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} size={17} /><span class="nav-label">{label}</span>
      {count ? <span class={`nav-count ${alert ? 'alert' : ''}`}>{count}</span> : null}
      <i class={`nav-dot ${dotOn ? 'on' : ''}`} />
    </button>
  );
}

function Sidebar() {
  const r = route.value;
  const c = counts.value;
  const plain = !r.categoryId && !r.tag && !r.projectId;
  const on = (smart: Smart) => r.view === 'tasks' && r.smart === smart && plain;
  const go2 = (smart: Smart) => () => go({ view: 'tasks', smart });
  const st = backupStatus.value;
  const bad = !!st?.lastError, warn = !st || !st.config.enabled || st.lastBackupAt === null;
  void clock.value;
  return (
    <aside class="sidebar" aria-label="Main navigation">
      <div class="sb-head"><div class="brand"><img src="./icon.png" alt="" /><span>NEXUS</span></div></div>
      <button class="sb-search" onClick={() => { palette.value = { mode: 'all' }; }} title="Search or run a command"><Icon name="search" size={15} /><span class="lbl">Search…</span><Kbd keys={settings.value.shortcuts.palette} /></button>
      <nav class="nav">
        <NavButton icon="house" label="Home" active={r.view === 'home'} onClick={() => go({ view: 'home' })} />
        <NavButton icon="calendar-days" label="Calendar" active={r.view === 'calendar'} onClick={() => go({ view: 'calendar' })} />
        <NavButton icon="calendar" label="Today" count={c.today + c.overdue} alert={c.overdue > 0} active={on('today')} onClick={go2('today')} />
        <NavButton icon="calendar-range" label="Next 7 days" count={c.week} active={on('week')} onClick={go2('week')} />
        <NavButton icon="list-todo" label="All tasks" count={c.open} active={on('all')} onClick={go2('all')} />
        <NavButton icon="circle-check" label="Completed" count={c.done} active={on('done')} onClick={go2('done')} />
        <NavButton icon="layers" label="Projects" count={projects.value.filter((p) => p.status === 'active').length} active={r.view === 'projects' || (r.view === 'tasks' && !!r.projectId)} onClick={() => go({ view: 'projects' })} />
        <NavButton icon="bell" label="Reminders" count={attention.value.length} alert active={r.view === 'reminders'} dotOn={attention.value.length > 0} onClick={() => go({ view: 'reminders' })} />
        <div class="nav-title"><span>Categories</span><button class="iconbtn" aria-label="New category" title="New category" onClick={() => { categoryModal.value = {}; }}><Icon name="plus" size={14} /></button></div>
        {categories.value.map((cat) => (
          <div key={cat.id} style={{ position: 'relative' }}>
            <button class={`nav-item ${r.view === 'tasks' && r.categoryId === cat.id ? 'active' : ''}`} title={cat.name} onClick={() => go({ view: 'tasks', smart: 'all', categoryId: cat.id })}>
              <i class="cat-dot" style={{ background: cat.color }} /><span class="nav-label">{cat.name}</span>{cat.taskCount ? <span class="nav-count">{cat.taskCount}</span> : null}
              <span class="more" role="button" aria-label={`Edit ${cat.name}`} onClick={(e) => { e.stopPropagation(); categoryModal.value = { category: cat }; }}><Icon name="ellipsis" size={14} /></span>
            </button>
          </div>
        ))}
        {categories.value.length === 0 && <div class="faint nav-label" style={{ padding: '2px 10px 6px', fontSize: 12.5 }}>Group tasks by area of life — Work, Home, Health…</div>}
        {tags.value.length > 0 && <div class="nav-title"><span>Tags</span></div>}
        {tags.value.slice(0, 8).map((g) => <NavButton key={g.id} icon="tag" label={g.name} count={g.taskCount} active={r.view === 'tasks' && r.tag?.toLowerCase() === g.name.toLowerCase()} onClick={() => go({ view: 'tasks', smart: 'all', tag: g.name })} />)}
      </nav>
      <div class="sb-foot">
        <NavButton icon="archive" label="Archive" count={c.archived} active={on('archived')} onClick={go2('archived')} />
        <NavButton icon="trash-2" label="Trash" count={c.trash} active={on('trash')} onClick={go2('trash')} />
        <button class={`backup-pill ${bad ? 'bad' : warn ? 'warn' : ''}`} onClick={() => { settingsSection.value = 'data'; go({ view: 'settings' }); }} title="Backup status — open Data & backups">
          <Icon name={bad || warn ? 'circle-alert' : 'shield-check'} size={16} />
          <span class="bp-text">{bad ? 'Backup failed' : !st || st.lastBackupAt === null ? (st?.config.enabled === false ? 'Backups are off' : 'No backup yet') : `Backed up ${ago(st.lastBackupAt)}`}</span>
        </button>
        <NavButton icon="settings" label="Settings" active={r.view === 'settings'} onClick={() => go({ view: 'settings' })} />
      </div>
    </aside>
  );
}

function Topbar() {
  const r = route.value;
  const title = r.view === 'home' ? 'Home' : r.view === 'tasks' ? routeTitle(r) : r.view === 'calendar' ? 'Calendar' : r.view === 'projects' ? 'Projects' : r.view === 'reminders' ? 'Reminders' : 'Settings';
  return (
    <header class="topbar">
      <button class="iconbtn top-toggle" aria-label="Toggle sidebar" title={`Toggle sidebar (${settings.value.shortcuts.toggleSidebar})`} onClick={() => void updateSettings({ appearance: { sidebarCollapsed: !settings.value.appearance.sidebarCollapsed } })}><Icon name="panel-left" size={17} /></button>
      <h1 class="crumb">{title}</h1>
      <button class="top-search" onClick={() => { palette.value = { mode: 'all' }; }} aria-label="Search or run a command"><Icon name="search" size={15} /><span class="lbl">Search tasks, events, projects…</span><Kbd keys={settings.value.shortcuts.palette} /></button>
      <span class="top-spacer" />
      <button class="btn primary" onClick={() => { palette.value = { mode: 'task' }; }}><Icon name="plus" size={15} />New task</button>
    </header>
  );
}

function ReminderBanners() {
  const list = banners.value;
  if (!list.length) return null;
  const drop = (id: string) => { banners.value = banners.value.filter((b) => b.id !== id); };
  return (
    <div class="banner-host" role="region" aria-label="Reminders">
      {list.map((b) => (
        <div key={b.id} class="banner">
          <div class="b-top"><Icon name="bell-ring" size={17} /><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.taskTitle}</span><button class="iconbtn" aria-label="Hide" onClick={() => drop(b.id)}><Icon name="x" size={14} /></button></div>
          <div class="b-actions">
            <button class="btn sm primary" onClick={() => { void call('reminders.ack', b.id).catch(fail); drop(b.id); }}><Icon name="check" size={14} />Dismiss</button>
            <span onClick={() => setTimeout(() => drop(b.id), 50)}><SnoozeMenu id={b.id} small /></span>
            <button class="btn sm ghost" onClick={() => { if (b.eventId) openEvent(b.eventId); else openTask(b.taskId!); drop(b.id); }}>Open</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Welcome() {
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  useEffect(() => { void call('backup.status').then((s) => setFolder(s.config.folder)); }, []);
  const finish = () => void updateSettings({ profile: { name, onboarded: true } });
  return (
    <div class="scrim"><div class="modal welcome" role="dialog" aria-modal="true" aria-label="Welcome to NEXUS">
      <div class="modal-head">Welcome to NEXUS</div>
      <div class="modal-body">
        <p>Your planner, kept private and offline.</p>
        <div class="promise">
          <div><Icon name="lock" size={17} /><span>Everything stays on this computer. No account, no cloud, no subscription.</span></div>
          <div><Icon name="shield-check" size={17} /><span>Automatic backups go to <span class="mono" style={{ fontSize: 12 }}>{folder || '…'}</span>. You can move them any time in Settings.</span></div>
          <div><Icon name="command" size={17} /><span>Press <Kbd keys="Ctrl" /><Kbd keys="K" /> anywhere to find or create anything.</span></div>
        </div>
        <div class="field"><label for="w-name">What should I call you?</label><input id="w-name" class="input" value={name} maxLength={60} placeholder="Your name (optional)" ref={(el) => el?.focus()} onInput={(e) => setName((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') finish(); }} /></div>
      </div>
      <div class="modal-foot"><button class="btn primary" onClick={finish}>Start planning</button></div>
    </div></div>
  );
}

function RecoveryDialog() {
  const [n, setN] = useState<RecoveryNotice | null>(null);
  useEffect(() => { void call('app.takeRecoveryNotice').then(setN).catch(() => undefined); }, []);
  if (!n) return null;
  return (
    <Modal title={n.restoredFrom ? 'Your data was repaired' : 'Your data file was damaged'} onClose={() => setN(null)} footer={<button class="btn primary" onClick={() => setN(null)}>OK</button>}>
      {n.restoredFrom
        ? <p>NEXUS found a problem with its data file when it started, so it restored your most recent healthy backup. Changes made after that backup was taken may be missing. The damaged file was kept, not deleted.</p>
        : <p>NEXUS found a problem with its data file and had no backup to restore, so it started fresh. The damaged file was kept, not deleted, and can be recovered by a technician.</p>}
      <p class="mono" style={{ marginTop: 10, fontSize: 12, wordBreak: 'break-all' }}>{n.restoredFrom ?? n.corruptFile}</p>
    </Modal>
  );
}

export function App() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const acc = eventToAccel(e);
      if (!acc || confirmState.value || categoryModal.value || eventModal.value || projectModal.value) return;
      const sc = settings.value.shortcuts;
      const action = (Object.keys(sc) as ShortcutAction[]).find((a) => sc[a].toLowerCase() === acc.toLowerCase());
      if (!action || (palette.value && action !== 'palette')) return;
      e.preventDefault();
      switch (action) {
        case 'palette': palette.value = palette.value ? null : { mode: 'all' }; break;
        case 'newTask': palette.value = { mode: 'task' }; break;
        case 'toggleSidebar': void updateSettings({ appearance: { sidebarCollapsed: !settings.value.appearance.sidebarCollapsed } }); break;
        case 'goHome': go({ view: 'home' }); break;
        case 'goTasks': go({ view: 'tasks', smart: 'all' }); break;
        case 'goCalendar': go({ view: 'calendar' }); break;
        case 'goReminders': go({ view: 'reminders' }); break;
        case 'goSettings': go({ view: 'settings' }); break;
        case 'toggleTheme': void updateSettings({ appearance: { theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' } }); break;
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  if (!ready.value) return <div class="boot" />;
  const r = route.value;
  const collapsed = settings.value.appearance.sidebarCollapsed;
  void plural;
  return (
    <div class={`app ${collapsed ? 'collapsed' : ''}`}>
      <Sidebar />
      <div class="main">
        <Topbar />
        <main class="content" id="content" key={`${r.view}|${r.smart ?? ''}|${r.categoryId ?? ''}|${r.projectId ?? ''}|${r.tag ?? ''}`}>
          {r.view === 'home' && <Home />}
          {r.view === 'calendar' && <CalendarView />}
          {r.view === 'projects' && <ProjectsView />}
          {r.view === 'tasks' && <TasksView />}
          {r.view === 'reminders' && <RemindersView />}
          {r.view === 'settings' && <SettingsView />}
        </main>
        <Inspector />
      </div>
      {palette.value && <Palette />}
      <ReminderBanners />
      <CategoryModalHost />
      <EventModalHost />
      <ProjectModalHost />
      <TagDialogHost />
      <GlobalHosts />
      <RecoveryDialog />
      {!settings.value.profile.onboarded && <Welcome />}
    </div>
  );
}
