import { type ReactNode, useEffect } from 'react';
import type { HarnessInfo, Settings } from '@probe/contract';
import { client } from '../api/client.ts';
import { bridge, mod } from '../bridge.ts';
import { Seg, Switch, useTabs } from '../components/parts.tsx';
import { bytes, plural } from '../lib/format.ts';
import { findModel, providersOf } from '../lib/models.ts';
import { HELP } from '../lib/shortcuts.ts';
import { data, fail, loadHarnesses, setSettings } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { type SettingsTab, resetPanels, toast, ui } from '../state/ui.ts';

const Row = ({ n, d, warn, children }: { n: string; d: ReactNode; warn?: string | null; children?: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', padding: '12px 0', borderTop: '1px solid var(--line)' }}>
    <div style={{ flex: '1 1 240px', minWidth: 0 }}><div style={{ fontWeight: 600 }}>{n}</div><div style={{ color: 'var(--tx2)', fontSize: 12.5, overflowWrap: 'anywhere' }}>{d}</div>{warn && <div style={{ color: 'var(--warn)', fontSize: 12.5, overflowWrap: 'anywhere' }}>{warn}</div>}</div>
    {children}
  </div>
);
const Val = ({ children, c = 'var(--tx2)' }: { children: ReactNode; c?: string }) => <span className="m" style={{ color: c, overflowWrap: 'anywhere' }}>{children}</span>;
const Again = () => { const busy = useStore(data, (d) => d.harnessState === 'loading'); return <button className="b" disabled={busy} onClick={() => void loadHarnesses(true)}>{busy ? 'Checking' : 'Check again'}</button>; };

type SegKey = 'testers' | 'budgetUsd' | 'verifyReplays' | 'keepRecordings' | 'theme' | 'fixAgent';
function Pick<K extends SegKey>({ n, d, k, list }: { n: string; d: string; k: K; list: ReadonlyArray<{ id: Settings[K]; n: string }> }) {
  const v = useStore(data, (s) => s.settings[k]);
  return <Row n={n} d={d}><Seg label={n} height={26} pad="0 9px" value={v} onPick={(x) => setSettings({ [k]: x })} options={list} /></Row>;
}
type FlagKey = 'localOnly' | 'notifyCritical' | 'recordVideo' | 'saveBodies' | 'maskSecrets';
function Flag({ n, d, k }: { n: string; d: string; k: FlagKey }) {
  const on = useStore(data, (s) => s.settings[k]);
  return <Row n={n} d={d}><Switch on={on} label={n} flip={() => setSettings({ [k]: !on })} /></Row>;
}

function Providers() {
  const { harnesses, state, problem } = useStore(data, (d) => ({ harnesses: d.harnesses, state: d.harnessState, problem: d.harnessProblem }));
  const rows = harnesses.flatMap((h) => providersOf(h).map((p) => ({ h, p })));
  return <>
    {rows.map(({ h, p }) => <Row key={h.id + p.id + p.billing} n={p.id} d={'Through ' + h.label + ', ' + plural(p.models, 'model')} warn={p.note}><Val c={p.blocked ? 'var(--tx3)' : undefined}>{p.blocked ? 'Not available to testers' : p.billing}</Val></Row>)}
    {!rows.length && <Row n={state === 'loading' ? 'Looking for providers' : 'No providers found'} d={state === 'loading' ? 'Asking OpenCode and PI what they can use' : problem || 'Sign in to a provider in OpenCode or PI, then check again.'} />}
    <Row n="Something missing?" d="Providers are added and signed in to in OpenCode or PI, not here"><Again /></Row>
  </>;
}
const FIND: Record<HarnessInfo['id'], string> = { opencode: 'opencode', pi: 'pi' };
function Clis() {
  const { harnesses, agents, state, problem } = useStore(data, (d) => ({ harnesses: d.harnesses, agents: d.fixAgents, state: d.harnessState, problem: d.harnessProblem }));
  const locate = async (h: HarnessInfo) => {
    if (!bridge) return toast('In the app, this opens a file picker for the ' + FIND[h.id] + ' binary.');
    const file = await bridge.chooseFile();
    if (!file) return;
    const harnessPaths = { ...data.get().settings.harnessPaths, [h.id]: file };
    data.set({ settings: await client().call('settings.update', { patch: { harnessPaths } }) });
    await loadHarnesses(true);
  };
  const have = agents.filter((a) => a.path);
  return <>
    {harnesses.map((h) => (
      <Row key={h.id} n={h.label} d={h.path ? h.path + (h.version ? ', version ' + h.version.replace(/^v/, '') : '') : 'Not found on your PATH'}>
        {h.status !== 'not-found' && <Val c={h.status === 'ready' ? 'var(--live)' : 'var(--warn)'}>{h.detail}</Val>}
        {h.status !== 'ready' && <button className="b" onClick={() => void locate(h).catch(fail)}>Locate</button>}
      </Row>
    ))}
    {!harnesses.length && <Row n={state === 'loading' ? 'Looking for OpenCode and PI' : 'Could not look for OpenCode and PI'} d={state === 'loading' ? 'This can take a few seconds' : problem} />}
    {have.length > 0 ? <Pick n="Send fixes to" d="Preselected when you send a bug to a coding agent" k="fixAgent" list={have.map((a) => ({ id: a.id, n: a.label }))} /> : state === 'ready' && <Row n="Send fixes to" d="No coding agent was found on your PATH. You can still export bugs." />}
    <Row n="Installed or signed in just now?" d="Probe looks when it starts"><Again /></Row>
  </>;
}
function DefaultModel() {
  const { ref, m } = useStore(data, (d) => ({ ref: d.settings.modelRef, m: findModel(d.harnesses, d.settings.modelRef) }));
  return <Row n="Model" d={ref ? (m ? m.label + ', ' + m.billingLabel : 'The saved model is not available now') : 'Choose one in New session and make it the default'}>{ref && <button className="b" onClick={() => setSettings({ modelRef: null })}>Clear</button>}</Row>;
}
function Storage() {
  const { dir, used } = useStore(data, (d) => ({ dir: d.settings.recordingsDir, used: d.storageBytes }));
  useEffect(() => { client().call('storage.stats', {}).then((r) => data.set({ storageBytes: r.bytes }), () => {}); }, []);
  const change = async () => { if (!bridge) return toast('In the app, this opens a folder picker.'); const p = await bridge.chooseFolder(); if (p) setSettings({ recordingsDir: p }); };
  return <>
    <Row n="Recordings folder" d={dir}><Val>{bytes(used)} used</Val>{bridge && <button className="b" onClick={() => void bridge!.reveal(dir).catch(fail)}>Show</button>}<button className="b" onClick={() => void change().catch(fail)}>Change</button></Row>
    <Pick n="Keep recordings for" d="Accepted bugs keep their recording until you delete them" k="keepRecordings" list={(['7 days', '30 days', 'Forever'] as const).map((id) => ({ id, n: id }))} />
    <Flag n="Record video" d="Screenshots are always kept for each step" k="recordVideo" />
    <Flag n="Save request and response bodies" d="Needed to inspect payloads during replay" k="saveBodies" />
    <Flag n="Hide passwords and card numbers" d="Replaced before anything is written or sent to a model" k="maskSecrets" />
  </>;
}
const nums = <T extends number>(list: readonly T[], pre = '') => list.map((id) => ({ id, n: pre + id }));
const SECTIONS: Record<SettingsTab, { n: string; intro: string; body: () => ReactNode }> = {
  prov: { n: 'AI providers', intro: 'Probe uses the providers you set up in OpenCode and PI. Keys and sign-ins stay there, and Probe never reads them.', body: () => <Providers /> },
  cli: { n: 'Agent CLIs', intro: 'Probe signs in through each tool, so testers and fixes can use the subscription you already pay for.', body: () => <Clis /> },
  test: {
    n: 'Testing defaults', intro: 'New sessions start with these. You can change them each time.', body: () => <>
      <DefaultModel />
      <Pick n="Testers" d="How many run side by side" k="testers" list={nums([1, 3, 5] as const)} />
      <Pick n="Budget" d="Testers stop when the session reaches it. Only for models billed per use" k="budgetUsd" list={nums([2, 5, 10] as const, '$')} />
      <Pick n="Replays to verify a bug" d="A bug is marked verified when every replay reproduces it" k="verifyReplays" list={nums([1, 3, 5] as const)} />
      <Flag n="Local addresses only" d="Block testers from leaving localhost and private networks" k="localOnly" />
      <Flag n="Notify when a critical bug is found" d="Shows a system notification while Probe is in the background" k="notifyCritical" />
    </>,
  },
  store: { n: 'Storage and recording', intro: 'Recordings stay on this computer.', body: () => <Storage /> },
  look: {
    n: 'Appearance', intro: 'Applies to this window straight away.', body: () => <>
      <Pick n="Theme" d="Dark is the default" k="theme" list={[{ id: 'dark', n: 'Dark' }, { id: 'light', n: 'Light' }]} />
      <Row n="Panel layout" d="Drag any divider to resize. Reset puts every panel back."><button className="b" onClick={() => { resetPanels(); toast('Panels are back to their original sizes.'); }}>Reset panels</button></Row>
    </>,
  },
  keys: { n: 'Keyboard shortcuts', intro: 'Every action in Probe can be reached from the keyboard.', body: () => HELP.map((h) => <div key={h.name} style={{ display: 'flex', padding: '7px 0', borderTop: '1px solid var(--line)' }}><span style={{ flex: 1 }}>{h.name}</span><span style={{ color: 'var(--tx3)', width: 110 }}>{h.where}</span><span className="m" style={{ width: 80, textAlign: 'right' }}>{h.keys(mod)}</span></div>) },
};
const IDS = Object.keys(SECTIONS) as SettingsTab[];

export function SettingsView() {
  const tab = useStore(ui, (s) => s.tab), cur = SECTIONS[tab], tabs = useTabs(IDS, tab, (id) => ui.set({ tab: id }), 'settings', true);
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start' }}>
      <div {...tabs.list} aria-label="Settings sections" style={{ flex: '0 1 200px', padding: '22px 12px', display: 'flex', flexDirection: 'column', gap: 1 }}>{IDS.map((id) => <button key={id} {...tabs.tab(id)} className={'r' + (id === tab ? ' on' : '')} style={{ height: 30, padding: '0 10px', color: id === tab ? 'var(--tx)' : 'var(--tx2)' }}>{SECTIONS[id].n}</button>)}</div>
      <div {...tabs.panel} style={{ flex: '999 1 480px', minWidth: 0, padding: '26px 40px 60px 20px' }}><div style={{ maxWidth: 720 }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }}>{cur.n}</h2><p style={{ margin: '0 0 16px', color: 'var(--tx2)' }}>{cur.intro}</p>
        {cur.body()}
      </div></div>
    </div>
  );
}
