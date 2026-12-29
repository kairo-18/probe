import type { ExplorationMap, Finding, MapNode, ProbeEvent, SessionSummary } from '@probe/contract';
import { useOverContentStyle } from '../../components/SidePanel.tsx';
import { formatClock, SEVERITY_COLOR, stepText } from '../../lib/format.ts';
import { sendHereText, STATUS_COLOR, stepsAtNode, viewportFor } from '../../lib/mapview.ts';
import { bySeverity } from '../../lib/select.ts';
import { data } from '../../state/data-store.ts';
import { editForm } from '../../state/form.ts';
import { openFinding, showView } from '../../state/navigation.ts';
import { replayStep } from '../../state/replay.ts';
import { toggleRightPanel } from '../../state/ui.ts';
import { STATUS_LABELS } from './NodeStatus.tsx';

const MAX_STEPS_LISTED = 9;

type StepsByTester = Record<string, ProbeEvent[]>;
interface NodeInspectorProps {
  session: SessionSummary;
  map: ExplorationMap;
  node: MapNode;
  stepsByTester: StepsByTester;
  findings: Finding[];
}

/** The selected page or state: its bugs and what testers did there. */
export function NodeInspector({ session, map, node, stepsByTester, findings }: NodeInspectorProps) {
  const overContentStyle = useOverContentStyle();
  const steps = stepsAtNode(map, node.id, stepsByTester, MAX_STEPS_LISTED);
  const bugs = bySeverity(findings.filter((finding) => node.findingIds.includes(finding.id)));
  return (
    <aside
      aria-label="Selected page"
      style={{
        width: 296,
        flex: 'none',
        borderLeft: '1px solid var(--line)',
        overflow: 'auto',
        padding: '16px 0',
        ...overContentStyle,
      }}
    >
      <div style={{ padding: '0 16px 14px', overflowWrap: 'anywhere' }}>
        {overContentStyle && (
          <button className="g" style={{ float: 'right' }} onClick={toggleRightPanel}>
            Close inspector
          </button>
        )}
        <div style={{ fontSize: 12, color: STATUS_COLOR[node.status], fontWeight: 500 }}>
          {node.kind === 'page' ? 'Page' : 'Scenario'} · {STATUS_LABELS[node.status]}
        </div>
        <h2 style={{ margin: '2px 0', fontSize: 17, fontWeight: 600, letterSpacing: '-0.01em' }}>{node.name}</h2>
        <div className="m" style={{ color: 'var(--tx3)' }}>
          {node.path}
        </div>
        <p style={{ margin: '10px 0 0', color: 'var(--tx2)' }}>
          {node.status === 'unexplored'
            ? 'No tester has reached this ' + (node.kind === 'page' ? 'page' : 'scenario') + ' in this session.'
            : node.description}
        </p>
        <button
          className={node.status === 'unexplored' ? 'b p' : 'b'}
          onClick={() => prepareSessionAt(node, session, stepsByTester)}
          style={{ marginTop: 12 }}
        >
          Send a tester here
        </button>
      </div>
      {bugs.length > 0 && (
        <>
          <h3 className="h3" style={{ padding: '12px 16px 0', borderTop: '1px solid var(--line)' }}>
            Bugs
          </h3>
          {bugs.map((finding) => (
            <BugLink key={finding.id} finding={finding} />
          ))}
        </>
      )}
      {steps.length > 0 && (
        <>
          <h3 className="h3" style={{ padding: '12px 16px 0', marginTop: 12, borderTop: '1px solid var(--line)' }}>
            What testers did here
          </h3>
          {steps.map((step) => (
            <StepLink
              key={step.id}
              step={step}
              testerName={session.testers.find((tester) => tester.id === step.testerId)?.name}
            />
          ))}
        </>
      )}
    </aside>
  );
}

/** Fills in the form for a new session with one tester that goes straight to this node. */
function prepareSessionAt(node: MapNode, session: SessionSummary, stepsByTester: StepsByTester): void {
  const project = data.get().projects.find((candidate) => candidate.id === session.projectId);
  const viewportsUsedHere = session.testers
    .filter((tester) => stepsByTester[tester.id]?.some((step) => step.mapNodeId === node.id))
    .map((tester) => tester.viewport);
  editForm({
    platform: 'web',
    ...(project?.kind === 'project'
      ? { mode: 'project', projectId: project.id }
      : { mode: 'url', url: session.targetUrl }),
    testerCount: 1,
    customTesters: null,
    stashedTesters: [],
    isRosterExpanded: false,
    strategies: ['exploratory'],
    viewports: viewportFor(viewportsUsedHere, session.viewports),
    instructions: sendHereText(node),
  });
  showView('new');
}

const BugLink = ({ finding }: { finding: Finding }) => (
  <button
    className="r"
    onClick={() => void openFinding(finding.id, finding.sessionId)}
    style={{ display: 'flex', gap: 10, width: '100%', borderRadius: 0, padding: '6px 16px' }}
  >
    <span
      style={{
        width: 50,
        flex: 'none',
        fontSize: 12,
        lineHeight: '19px',
        color: SEVERITY_COLOR[finding.severity],
      }}
    >
      {finding.severity}
    </span>
    <span style={{ flex: 1, minWidth: 0, fontWeight: 500, overflowWrap: 'anywhere' }}>{finding.title}</span>
  </button>
);

const StepLink = ({ step, testerName }: { step: ProbeEvent; testerName: string | undefined }) => (
  <button
    className="r"
    onClick={() => replayStep(step.testerId, step.t)}
    title="Open in replay"
    style={{ display: 'flex', gap: 10, width: '100%', borderRadius: 0, padding: '4px 16px' }}
  >
    <span className="e" style={{ width: 50, flex: 'none', color: 'var(--tx3)', fontSize: 12, lineHeight: '19px' }}>
      {testerName}
    </span>
    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{stepText(step)}</span>
    <span className="m" style={{ color: 'var(--tx3)', lineHeight: '19px' }}>
      {formatClock(step.t)}
    </span>
  </button>
);
