import { memo, useEffect, useMemo, useRef } from 'react';
import type { Finding, ReviewNote, SessionSummary } from '@probe/contract';
import { Icon, Seg } from '../components/parts.tsx';
import { Shot, Stage } from '../components/Stage.tsx';
import { SEV_COLOR, SEV_HEIGHT, mmss } from '../lib/format.ts';
import { type Filter, bySeverity, countFindings, filterFindings, isActive, sentLabel } from '../lib/select.ts';
import { data, exportAll, mark, openAgent, openExport, openStep, verifyAgain, watchFinding } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { ui } from '../state/ui.ts';

const AGENT: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex CLI', opencode: 'OpenCode', pi: 'PI' };
const sentTo = (f: Finding) => sentLabel(f).replace(/[\w-]+$/, (id) => AGENT[id] ?? id);

const FindingRow = memo(function FindingRow({ f, on }: { f: Finding; on: boolean }) {
  const ref = useRef<HTMLButtonElement>(null), c = SEV_COLOR[f.severity];
  useEffect(() => { if (on) ref.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  return (
    <button ref={ref} className={'r' + (on ? ' on' : '')} aria-current={on || undefined} onClick={() => ui.set({ fsel: f.id })} style={{ display: 'flex', gap: 11, width: '100%', padding: '10px 14px 11px', borderRadius: 0, borderBottom: '1px solid var(--line)' }}>
      <i aria-hidden="true" style={{ width: 2, alignSelf: 'flex-end', height: SEV_HEIGHT[f.severity], background: c, flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'flex', gap: 8, fontSize: 12 }}><span style={{ color: c, fontWeight: 500 }}>{f.severity}</span><span style={{ color: 'var(--tx3)', flex: 1 }}>{f.verification}</span><span style={{ color: 'var(--tx2)' }}>{f.triage === 'accepted' ? sentTo(f) : ''}</span></span>
        <span style={{ display: 'block', fontWeight: 600, margin: '2px 0', overflowWrap: 'anywhere' }}>{f.title}</span><span className="m" style={{ color: 'var(--tx3)', overflowWrap: 'anywhere' }}>{f.path}</span>
      </span>
    </button>
  );
});

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><h3 className="h3">{title}</h3>{children}</div>;
function Detail({ f }: { f: Finding }) {
  const c = SEV_COLOR[f.severity], phone = f.viewport.w < 600, at = mmss(f.t), top = useRef<HTMLElement>(null);
  useEffect(() => { top.current?.scrollTo(0, 0); }, [f.id]);
  const recheck = f.verification === 'Not verified' || (f.verification === 'Verified' && f.sentHistory.length > 0);
  return (
    <article ref={top} aria-label="Bug" style={{ flex: '999 1 540px', minWidth: 0, maxHeight: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '20px 28px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5, color: 'var(--tx2)' }}><span style={{ color: c, fontWeight: 600 }}>{f.severity}</span><span>{f.verification}, {f.runsText}</span><span>Found by {f.testerName} at {at}</span><span className="m">{f.path}</span>{f.sentHistory.length > 0 && <span>{sentTo(f)}</span>}</div>
        <h2 style={{ margin: 0, fontSize: 21, lineHeight: 1.25, fontWeight: 600, letterSpacing: '-0.015em', textWrap: 'balance', overflowWrap: 'anywhere' }}>{f.title}</h2>
        {f.verification === 'Not verified' && f.verificationNote && <div style={{ color: 'var(--tx2)' }}>{f.verificationNote}</div>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button className={'b' + (f.triage === 'accepted' ? '' : ' p')} onClick={() => mark('accepted')} title="A">{f.triage === 'accepted' ? 'Reopen' : 'Accept'}</button>
          <button className="b" onClick={() => mark('dismissed')} title="D">{f.triage === 'dismissed' ? 'Reopen' : 'Dismiss'}</button>
          <button className="b" onClick={() => openAgent(f)} title="S">Send to coding agent</button>
          <button className="b" onClick={() => openExport([f.id])} title="E">Export</button>
          <button className="b" onClick={() => watchFinding(f)} title="R"><Icon d="play" />Replay from {at}</button>
          {recheck && <button className="b" onClick={() => verifyAgain(f)}>Verify again</button>}
        </div>
      </div>
      <div style={{ height: phone ? 560 : 420, flex: 'none', background: 'var(--well)', padding: '16px 28px', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
        <Stage key={f.id} w={f.viewport.w} h={f.viewport.h} box={f.box} bug tag={f.note} alt={'Screenshot of ' + f.path + '. ' + f.note}><Shot sessionId={f.sessionId} file={f.screenshot} empty="No screenshot was stored with this bug" /></Stage>
      </div>
      <div style={{ padding: '20px 28px 32px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '24px 36px' }}>
        <Block title="Expected"><p style={{ margin: 0, color: 'var(--tx2)' }}>{f.expected}</p></Block>
        <Block title="Actual"><p style={{ margin: 0 }}>{f.actual}</p></Block>
        <Block title="Steps to reproduce"><ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5 }}>{f.steps.map((x, i) => <li key={i}>{x}</li>)}</ol></Block>
        <Block title="Evidence"><div className="m" style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--tx2)' }}>{f.evidence.map((x, i) => <span key={i}>{x}</span>)}</div>{f.where && <div style={{ marginTop: 12, color: 'var(--tx2)' }}>Likely source <span className="m" style={{ color: 'var(--tx)' }}>{f.where}</span></div>}</Block>
      </div>
    </article>
  );
}

/** Not in the design: without it, a run in which testers got stuck looks the same as a clean one. */
function Review({ s, notes }: { s: SessionSummary; notes: ReviewNote[] }) {
  return (
    <section aria-label="What limited this run" style={{ padding: '16px 14px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 className="h3" style={{ margin: 0 }}>What limited this run</h3>
      {notes.map((n, i) => (
        <div key={i} style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
          {n.text}{n.at && <> <button className="g" style={{ height: 20, fontSize: 12, padding: '0 6px' }} onClick={() => openStep(n.at!.testerId, n.at!.t)}>Watch at {mmss(n.at.t)}</button></>}
        </div>
      ))}
    </section>
  );
}

export function FindingsView({ session: s }: { session: SessionSummary }) {
  const list = useStore(data, (d) => d.details[s.id]!.findings), { ff, fsel } = useStore(ui, (u) => ({ ff: u.ff, fsel: u.fsel }));
  const all = useMemo(() => bySeverity(list), [list]), n = countFindings(all), shown = filterFindings(all, ff), f = shown.find((x) => x.id === fsel) ?? shown[0];
  const count = (id: Filter, name: string) => ({ id, n: <>{name} <span className="m" style={{ color: 'var(--tx3)' }}>{n[id]}</span></> });
  const notes = isActive(s) ? [] : s.review ?? [];
  const none = !all.length ? (isActive(s) ? 'No bugs found yet. They appear here as soon as testers report them.' : notes.length ? 'No bugs found, but this run had gaps.' : 'No bugs found. The recording and the map show what was tested.') : ff === 'open' ? 'Every bug has been reviewed.' : 'Nothing here yet.';
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexWrap: 'wrap', overflow: 'auto' }}>
      <section aria-label="Bugs" style={{ flex: '1 1 300px', maxWidth: '100%', borderRight: '1px solid var(--line)', display: 'flex', flexDirection: 'column', minHeight: 0, maxHeight: '100%' }}>
        <div style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px', borderBottom: '1px solid var(--line)' }}>
          <Seg label="Filter" oneLine height={26} pad="0 8px" value={ff} onPick={(id) => ui.set({ ff: id })} options={[count('open', 'Open'), count('accepted', 'Accepted'), count('dismissed', 'Dismissed')]} />
          <span style={{ flex: 1 }} /><button className="b" onClick={exportAll} style={{ height: 26 }}>Export all</button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>{shown.map((x) => <FindingRow key={x.id} f={x} on={x === f} />)}{!shown.length && <div style={{ padding: '18px 14px', color: 'var(--tx2)' }}>{none}</div>}{notes.length > 0 && <Review s={s} notes={notes} />}</div>
      </section>
      {f && <Detail f={f} />}
    </div>
  );
}
