import { type FormEvent, memo, useMemo } from 'react';
import type { Finding, ProbeEvent, SessionSummary, SteerNote, Tester } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { SidePanel } from '../../components/SidePanel.tsx';
import { StepRow } from '../../components/StepRow.tsx';
import { useNow } from '../../components/useNow.ts';
import { VirtualList } from '../../components/VirtualList.tsx';
import { followsWrittenSteps, isAndroidSession } from '../../lib/android.ts';
import { canRun, formatClock, hasEnded, reasonText, SEVERITY_COLOR } from '../../lib/format.ts';
import { isActive, testerClock } from '../../lib/select.ts';
import { buildTimeline, type TimelineRow } from '../../lib/timeline.ts';
import { openFinding } from '../../state/navigation.ts';
import { useStore } from '../../state/store.ts';
import { sendSteerText } from '../../state/testers.ts';
import { ui } from '../../state/ui.ts';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'act', label: 'Actions' },
  { id: 'obs', label: 'Notes' },
] as const;

interface TimelineProps {
  session: SessionSummary;
  tester: Tester;
  steps: ProbeEvent[];
  findings: Map<string, Finding>;
  /** The user's messages to this tester. */
  steers: SteerNote[];
}

export function TimelinePanel(props: TimelineProps) {
  return (
    <SidePanel label="Action timeline" resizerLabel="Resize timeline">
      <TimelineHeader />
      <Timeline {...props} />
      {isActive(props.session) && !followsWrittenSteps(props.session) && (
        <SteerForm session={props.session} tester={props.tester} />
      )}
    </SidePanel>
  );
}

function TimelineHeader() {
  const filter = useStore(ui, (state) => state.timelineFilter);
  return (
    <div
      style={{
        height: 38,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '0 8px 0 14px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <b style={{ fontWeight: 600, flex: 1 }}>Timeline</b>
      {FILTERS.map(({ id, label }) => (
        <button
          key={id}
          className={'g' + (filter === id ? ' on' : '')}
          aria-pressed={filter === id}
          onClick={() => ui.set({ timelineFilter: id })}
          style={{ height: 24, fontSize: 12, padding: '0 7px' }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const keyOfRow = (row: TimelineRow) => row.key;
const togglePinnedStep = (step: ProbeEvent) =>
  ui.set((state) => ({ pinnedStep: state.pinnedStep === step.k ? null : step.k, showAllTesters: false }));

function Timeline({ session, tester, steps, findings, steers }: TimelineProps) {
  const filter = useStore(ui, (state) => state.timelineFilter);
  const pinnedStep = useStore(ui, (state) => state.pinnedStep);
  const rows = useMemo(() => buildTimeline(steps, findings, steers, filter), [steps, findings, steers, filter]);
  const isFollowing = pinnedStep === null;
  const renderRow = (row: TimelineRow) => {
    if (row.type === 'bug') return <BugRow finding={row.finding} />;
    if (row.type === 'note') return <NoteRow note={row.note} />;
    return <StepRow step={row.step} isSelected={pinnedStep === row.step.k} onSelect={togglePinnedStep} />;
  };
  return (
    <VirtualList
      rows={rows}
      keyOf={keyOfRow}
      renderRow={renderRow}
      estimatedHeight={29}
      follow={isFollowing}
      resetKey={tester.id + filter + steers.length + isFollowing}
      style={{ flex: 1, padding: '6px 0' }}
    >
      {isFollowing && tester.status === 'running' && (
        <DecidingRow tester={tester} text={nextStepText(session, steps.at(-1))} />
      )}
      {tester.status === 'failed' && (
        <div
          style={{
            padding: '6px 12px 6px 56px',
            color: 'var(--warn)',
            overflowWrap: 'anywhere',
            whiteSpace: 'pre-wrap',
          }}
        >
          {reasonText(tester.statusReason) || tester.name + ' stopped unexpectedly.'}
        </div>
      )}
      {!rows.length && filter !== 'all' && (
        <div style={{ padding: '6px 14px', color: 'var(--tx2)' }}>
          {filter === 'obs' ? 'No notes yet.' : 'No actions yet.'}
        </div>
      )}
    </VirtualList>
  );
}

const BugRow = memo(function BugRow({ finding }: { finding: Finding }) {
  const color = SEVERITY_COLOR[finding.severity];
  return (
    <button
      className="r"
      onClick={() => void openFinding(finding.id, finding.sessionId)}
      style={{
        width: '100%',
        display: 'flex',
        gap: 10,
        padding: '7px 12px 7px 14px',
        borderRadius: 0,
        borderTop: '1px solid var(--line)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <span aria-hidden="true" style={{ width: 32, flex: 'none', display: 'flex', justifyContent: 'center' }}>
        <i style={{ width: 2, height: 34, background: color }} />
      </span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
        <span style={{ display: 'block', fontSize: 12, color }}>
          {finding.severity} bug, {finding.verification.toLowerCase()}
        </span>
        <span style={{ display: 'block', fontWeight: 600 }}>{finding.title}</span>
      </span>
    </button>
  );
});

const NoteRow = ({ note }: { note: SteerNote }) => (
  <div style={{ display: 'flex', gap: 10, padding: '6px 12px 6px 14px' }}>
    <span style={{ width: 32, flex: 'none', fontSize: 12, color: 'var(--live)' }}>You</span>
    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
      {note.text}
      {note.status === 'queued' && (
        <span style={{ color: 'var(--tx3)', fontSize: 12 }}> &nbsp;waiting for this step to end</span>
      )}
    </span>
  </div>
);

/** What the tester does between two steps. An Android run ends with its first bug, which Probe then replays. */
function nextStepText(session: SessionSummary, lastStep: ProbeEvent | undefined): string {
  if (isAndroidSession(session) && lastStep?.findingId) return 'is replaying the bug';
  return followsWrittenSteps(session) ? 'is following the written steps' : 'is deciding what to do next';
}

function DecidingRow({ tester, text }: { tester: Tester; text: string }) {
  const now = useNow(true);
  return (
    <div style={{ display: 'flex', gap: 10, padding: '6px 12px 6px 14px', color: 'var(--live)' }}>
      <span className="m" style={{ width: 32, flex: 'none' }}>
        {formatClock(testerClock(tester, now))}
      </span>
      <span>
        {tester.name} {text}
      </span>
    </div>
  );
}

function SteerForm({ session, tester }: { session: SessionSummary; tester: Tester }) {
  const { text, steerAll } = useStore(ui, (state) => ({ text: state.steerText, steerAll: state.steerAll }));
  const canSteerAll = session.testers.filter(canRun).length > 1;
  const isForAll = steerAll && canSteerAll;
  const receiver = isForAll ? 'all testers' : tester.name;
  const isDisabled = !isForAll && hasEnded(tester);
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void sendSteerText();
      }}
      style={{
        borderTop: '1px solid var(--line)',
        padding: 10,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 6,
        flex: 'none',
      }}
    >
      {canSteerAll && (
        <div style={{ flex: '1 0 100%' }}>
          <SegmentedControl
            label="Send to"
            height={24}
            padding="0 7px"
            value={isForAll ? 'all' : 'one'}
            onSelect={(choice) => ui.set({ steerAll: choice === 'all' })}
            options={[
              { id: 'one', label: tester.name },
              { id: 'all', label: 'All testers' },
            ]}
          />
        </div>
      )}
      <label style={{ flex: 1, minWidth: 0 }}>
        <span className="sr">Message {receiver}</span>
        <input
          className="in"
          value={text}
          onChange={(event) => ui.set({ steerText: event.target.value })}
          placeholder={`Tell ${receiver} what to try next`}
          disabled={isDisabled}
        />
      </label>
      <button className="b" type="submit" style={{ height: 32 }} disabled={isDisabled}>
        Send
      </button>
    </form>
  );
}
