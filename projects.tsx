import { useEffect, useRef, useState } from 'preact/hooks';
import { call } from '../api';
import { CATEGORY_COLORS } from '../../shared/defaults';
import { diffDays, relDay } from '../../shared/dates';
import type { Project } from '../../shared/types';
import { confirmDialog, fail, go, projectModal, projects, settings, today } from '../store';
import { Icon, Modal, Popover, MenuItem, plural } from '../ui';

export const projectOf = (id: string | null) => (id ? projects.value.find((p) => p.id === id) : undefined);

export function ProjectBar({ p, slim }: { p: Project; slim?: boolean }) {
  return <div class={`pbar ${slim ? 'slim' : ''}`} role="progressbar" aria-valuenow={p.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.name} ${p.progress}% complete`}><i style={{ width: `${p.progress}%`, background: p.color }} /></div>;
}
export function DeadlineText({ p }: { p: Project }) {
  if (!p.deadline) return null;
  const late = p.status === 'active' && diffDays(p.deadline, today.value) < 0;
  return <span class={`m ${late ? 'due overdue' : ''}`}><Icon name="calendar" size={13} />{late ? 'Was due ' : 'Due '}{relDay(p.deadline, today.value, settings.value.general.dateFormat)}</span>;
}

export function ProjectsView() {
  const [show, setShow] = useState<Project['status']>('active');
  const list = projects.value.filter((p) => p.status === show);
  return (
    <div class="page">
      <div class="toolbar">
        <div class="seg" role="tablist" aria-label="Show projects">
          {(['active', 'done', 'archived'] as const).map((s) => <button key={s} class={show === s ? 'on' : ''} role="tab" aria-selected={show === s} onClick={() => setShow(s)}>{s === 'active' ? 'Active' : s === 'done' ? 'Finished' : 'Archived'}<span class="faint mono" style={{ marginLeft: 4 }}>{projects.value.filter((p) => p.status === s).length}</span></button>)}
        </div>
        <span style={{ flex: 1 }} />
        <button class="btn primary" onClick={() => { projectModal.value = {}; }}><Icon name="plus" size={15} />New project</button>
      </div>
      {list.length === 0 ? (
        <div class="empty"><Icon name="layers" size={30} /><div class="big">{show === 'active' ? 'No projects yet' : `Nothing ${show === 'done' ? 'finished' : 'archived'}`}</div>
          {show === 'active' ? 'Group related tasks into a project to see their combined progress.' : ''}</div>
      ) : (
        <div class="proj-grid">
          {list.map((p) => (
            <div key={p.id} class="proj-card" role="button" tabIndex={0} onClick={() => go({ view: 'tasks', smart: 'all', projectId: p.id })} onKeyDown={(e) => { if (e.key === 'Enter') go({ view: 'tasks', smart: 'all', projectId: p.id }); }}>
              <div class="proj-top"><i class="cat-dot" style={{ background: p.color, margin: 0 }} /><b>{p.name}</b><span style={{ flex: 1 }} />
                <button class="iconbtn" aria-label={`Edit ${p.name}`} onClick={(e) => { e.stopPropagation(); projectModal.value = { project: p }; }}><Icon name="ellipsis" /></button></div>
              <ProjectBar p={p} />
              <div class="proj-meta"><span class="mono">{p.progress}%</span><span>{p.taskTotal ? `${p.taskDone} of ${plural(p.taskTotal, 'task')} done` : 'No tasks yet'}</span>
                {p.overdue > 0 && <span class="m due overdue">{p.overdue} overdue</span>}<DeadlineText p={p} /></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProjectPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const cur = projectOf(value);
  return (
    <Popover trigger={({ toggle }) => <button class="pick" onClick={toggle}>{cur ? <><i class="cat-dot" style={{ background: cur.color, margin: 0 }} />{cur.name}</> : <><Icon name="layers" size={14} />No project</>}</button>}>
      {(close) => <>
        <MenuItem close={close} on={!value} icon="minus" onClick={() => onChange(null)}>No project</MenuItem>
        {projects.value.filter((p) => p.status === 'active' || p.id === value).map((p) => <MenuItem close={close} key={p.id} on={value === p.id} onClick={() => onChange(p.id)}><i class="cat-dot" style={{ background: p.color, margin: '0 8px 0 0', display: 'inline-block' }} />{p.name}</MenuItem>)}
        <div class="menu-sep" />
        <MenuItem close={close} icon="plus" onClick={() => { projectModal.value = { then: (p) => onChange(p.id) }; }}>New project…</MenuItem>
      </>}
    </Popover>
  );
}

export function ProjectModalHost() {
  const st = projectModal.value;
  if (!st) return null;
  return <ProjectForm key={st.project?.id ?? 'new'} project={st.project} then={st.then} />;
}
function ProjectForm({ project, then }: { project?: Project; then?: (p: Project) => void }) {
  const [name, setName] = useState(project?.name ?? '');
  const [color, setColor] = useState(project?.color ?? CATEGORY_COLORS[projects.value.length % CATEGORY_COLORS.length]);
  const [deadline, setDeadline] = useState(project?.deadline ?? '');
  const [notes, setNotes] = useState(project?.notes ?? '');
  const [status, setStatus] = useState<Project['status']>(project?.status ?? 'active');
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const close = () => { projectModal.value = null; };
  const save = async () => {
    try {
      const body = { name, color, deadline: deadline || null, notes, status };
      const p = project ? await call('projects.update', project.id, body) : await call('projects.create', body);
      close(); then?.(p);
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async () => {
    if (!project) return;
    const ok = await confirmDialog({ title: `Delete “${project.name}”?`, message: `${project.taskTotal ? `${plural(project.taskTotal, 'task')} will stay, just no longer in a project. ` : ''}Nothing else is deleted.`, confirmLabel: 'Delete project', danger: true });
    if (ok) { await call('projects.delete', project.id).catch(fail); close(); go({ view: 'projects' }); }
  };
  return (
    <Modal title={project ? 'Edit project' : 'New project'} onClose={close} footer={<>
      {project && <button class="btn danger" style={{ marginRight: 'auto' }} onClick={remove}>Delete</button>}
      <button class="btn" onClick={close}>Cancel</button><button class="btn primary" disabled={!name.trim()} onClick={save}>{project ? 'Save' : 'Create'}</button></>}>
      <div class="field"><label for="pj-name">Name</label><input id="pj-name" ref={input} class="input" value={name} maxLength={60} onInput={(e) => { setName((e.target as HTMLInputElement).value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void save(); }} /></div>
      <div class="field"><label>Colour</label><div class="swatches">{CATEGORY_COLORS.map((c) => <button key={c} class={`swatch ${c === color ? 'on' : ''}`} style={{ '--c': c } as any} aria-label={c} onClick={() => setColor(c)} />)}</div></div>
      <div class="field"><label for="pj-dl">Deadline (optional)</label><input id="pj-dl" class="input" type="date" value={deadline} onChange={(e) => setDeadline((e.target as HTMLInputElement).value)} /></div>
      {project && <div class="field"><label for="pj-st">Status</label><select id="pj-st" class="select" value={status} onChange={(e) => setStatus((e.target as HTMLSelectElement).value as Project['status'])}><option value="active">Active</option><option value="done">Finished</option><option value="archived">Archived</option></select></div>}
      <div class="field"><label for="pj-notes">Notes</label><textarea id="pj-notes" class="input" rows={3} value={notes} style={{ height: 'auto', padding: '8px 10px' }} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} /></div>
      {err && <p style={{ color: 'var(--danger)', marginTop: 12 }}>{err}</p>}
    </Modal>
  );
}
