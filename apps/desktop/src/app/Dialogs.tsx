import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import type { ExportFormat } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { bridge } from '../bridge.ts';
import { Overlay, Seg } from '../components/parts.tsx';
import { confirmDialog, data, fail, pickExport } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { type Dialog, toast, ui } from '../state/ui.ts';

const close = () => ui.set({ dlg: null });
const BOX = { maxHeight: '100%', overflow: 'auto', padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: 14 } as const;
const Title = ({ children }: { children: ReactNode }) => <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{children}</h2>;
const Foot = ({ hint, children }: { hint: ReactNode; children: ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}><span style={{ flex: '1 1 200px', color: 'var(--tx2)', fontSize: 12.5 }}>{hint}</span>{children}</div>;

function TextDialog({ d }: { d: Extract<Dialog, { mode: 'agent' | 'export' }> }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const { agents, path } = useStore(data, (s) => {
    const ses = s.sessions.find((x) => x.id === ui.get().sid);
    return { agents: s.fixAgents, path: s.projects.find((p) => p.id === ses?.projectId)?.path ?? null };
  });
  const agent = d.mode === 'agent', have = agents.filter((a) => a.path), name = agent ? have.find((a) => a.id === d.pick)?.label : d.pick;
  const title = agent ? 'Send to a coding agent' : d.ids.length === 1 ? 'Export bug' : 'Export ' + d.ids.length + ' bugs';
  const ok = async () => { setBusy(true); await confirmDialog(field.current); setBusy(false); };
  return (
    <Overlay label={title} close={close} maxWidth={640} style={BOX}>
      <Title>{title}</Title>
      {agent
        ? have.length ? <Seg label="Agent" pad="0 10px" value={d.pick} onPick={(pick) => ui.set({ dlg: { ...d, pick } })} options={have.map((a) => ({ id: a.id as string, n: a.label }))} />
          : <div style={{ color: 'var(--warn)' }}>No coding agent was found on your PATH. Install Claude Code, Codex CLI, OpenCode or PI, or export the bug instead.</div>
        : <Seg label="Format" pad="0 10px" value={d.pick} onPick={(p) => pickExport(p as ExportFormat)} options={['Markdown', 'JSON', 'Playwright stub'].map((n) => ({ id: n, n }))} />}
      <label><span className="sr">{agent ? 'Prompt for the agent' : 'Export text'}</span>
        <textarea ref={field} data-focus className="in m" rows={15} value={d.text ?? ''} aria-busy={d.text === null} onChange={(e) => ui.set({ dlg: { ...d, text: e.target.value } })} style={{ height: 'auto', padding: '11px 12px', lineHeight: 1.6, resize: 'vertical', display: 'block' }} /></label>
      <Foot hint={!agent ? 'Links to recordings open in Probe on this computer.' : path ? 'Opens a new agent session in ' + path + '.' : 'Opens a new agent session. This target has no project folder.'}>
        <button className="b" onClick={close}>Cancel</button>
        <button className="b p" disabled={busy || d.text === null || !name} onClick={() => void ok()}>{agent ? 'Send' + (name ? ' to ' + name : '') : 'Copy ' + d.pick}</button>
      </Foot>
    </Overlay>
  );
}

function ProjectDialog({ id }: { id: string }) {
  const p = useStore(data, (s) => s.projects.find((x) => x.id === id));
  const [v, setV] = useState({ name: p?.name ?? '', path: p?.path ?? '', cmd: p?.startCommand ?? '', url: p?.url ?? '' });
  const [err, setErr] = useState(''), [sure, setSure] = useState(false);
  if (!p) return null;
  const inp = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: HTMLInputElement }) => { setErr(''); setV({ ...v, [k]: e.target.value }); } });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!v.name.trim()) return setErr('Name the project.');
    if (!/^https?:\/\/[^\s/]+/.test(v.url.trim())) return setErr('Enter a full URL, such as http://localhost:3000.');
    client().call('project.update', { id, patch: { name: v.name.trim(), path: v.path.trim() || null, startCommand: v.cmd.trim() || null, url: v.url.trim().replace(/\/$/, '') } })
      .then((n) => { data.set((s) => ({ projects: s.projects.map((x) => (x.id === id ? n : x)) })); close(); toast('Project saved.'); }, (x) => setErr(messageOf(x)));
  };
  const remove = () => {
    if (!sure) return setSure(true);
    client().call('project.remove', { id }).then(() => { data.set((s) => ({ projects: s.projects.filter((x) => x.id !== id) })); close(); toast('Project removed from Probe. Its folder was not touched.'); }, (x) => setErr(messageOf(x)));
  };
  return (
    <Overlay label="Edit project" close={close} maxWidth={640} style={BOX}>
      <Title>Edit project</Title>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
          <label className="lb">Project name<input data-focus className="in" {...inp('name')} /></label>
          <FolderField value={v.path} onChange={(path) => setV({ ...v, path })} />
          <label className="lb">Start command<input className="in m" {...inp('cmd')} /></label>
          <label className="lb">App URL<input className="in m" {...inp('url')} /></label>
        </div>
        {err && <div role="alert" style={{ color: 'var(--warn)' }}>{err}</div>}
        <Foot hint={<button type="button" className="g" onClick={remove} style={{ marginLeft: -6, color: sure ? 'var(--warn)' : undefined }}>{sure ? 'Remove it with its sessions?' : 'Remove project'}</button>}>
          <button type="button" className="b" onClick={close}>Cancel</button><button className="b p" type="submit">Save</button>
        </Foot>
      </form>
    </Overlay>
  );
}

/** Folder input; the shell adds a native picker. */
export function FolderField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const input = <input className="in m" aria-label="Folder" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />;
  if (!bridge) return <label className="lb">Folder{input}</label>;
  return <div className="lb">Folder<span style={{ display: 'flex', gap: 6 }}>{input}<button type="button" className="b" style={{ height: 32, color: 'var(--tx)' }} onClick={() => void bridge!.chooseFolder().then((p) => { if (p) onChange(p); }, fail)}>Choose</button></span></div>;
}

function DeleteDialog({ id }: { id: string }) {
  const s = useStore(data, (d) => d.sessions.find((x) => x.id === id));
  const ok = () => client().call('session.remove', { id }).then(() => { close(); toast('Session deleted.'); }, (e) => { close(); fail(e); });
  return (
    <Overlay label="Delete session" close={close} maxWidth={440} style={BOX}>
      <Title>Delete this session?</Title>
      <div style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>“{s?.name}” is removed with its recording and {s?.bugCount ? 'its bugs' : 'its history'}. This cannot be undone.</div>
      <Foot hint=""><button data-focus className="b" onClick={close}>Cancel</button><button className="b p" onClick={() => void ok()}>Delete session</button></Foot>
    </Overlay>
  );
}

export function Dialogs() {
  const d = useStore(ui, (s) => s.dlg);
  if (!d) return null;
  if (d.mode === 'project') return <ProjectDialog id={d.id} />;
  if (d.mode === 'delete') return <DeleteDialog id={d.id} />;
  return <TextDialog d={d} />;
}
