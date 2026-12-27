import { useMemo } from 'react';
import type { Finding, MapNode, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { EmptyState } from '../../components/EmptyState.tsx';
import { isActive } from '../../lib/select.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';
import { isRightPanelOpen, ui } from '../../state/ui.ts';
import { MapCanvas } from './MapCanvas.tsx';
import { MapToolbar } from './MapToolbar.tsx';
import { NodeInspector } from './NodeInspector.tsx';

/** The pages and states that testers reached, and the ones they only saw links to. */
export function MapView({ session }: { session: SessionSummary }) {
  const { map, events, findings } = useStore(data, (state) => state.details[session.id])!;
  const { selectedNodeId, selectedJourney, showInspector } = useStore(ui, (state) => ({
    selectedNodeId: state.selectedNodeId,
    selectedJourney: state.selectedJourney,
    showInspector: !state.isNarrow || isRightPanelOpen(state),
  }));
  const testersByNode = useMemo(() => locateTesters(session.testers, events), [session.testers, events]);

  const bugCounts = useMemo(() => countBugs(map.nodes, findings), [map.nodes, findings]);

  if (!map.nodes.length)
    return (
      <EmptyState>
        {isActive(session) ? 'Pages appear here as testers reach them.' : 'No page was reached in this session.'}
      </EmptyState>
    );

  const selectedNode = map.nodes.find((node) => node.id === selectedNodeId) ?? mostInterestingNode(map.nodes);
  const journeyNodeIds = map.journeys.find((journey) => journey.name === selectedJourney)?.nodeIds ?? null;
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <MapToolbar map={map} />
        <MapCanvas
          map={map}
          selectedNode={selectedNode}
          journeyNodeIds={journeyNodeIds}
          testersByNode={testersByNode}
          bugCounts={bugCounts}
        />
      </div>
      {showInspector && (
        <NodeInspector session={session} map={map} node={selectedNode} stepsByTester={events} findings={findings} />
      )}
    </div>
  );
}

const mostInterestingNode = (nodes: MapNode[]): MapNode =>
  nodes.find((node) => node.findingIds.length && node.kind === 'page') ?? nodes[0]!;

function countBugs(nodes: MapNode[], findings: Finding[]): Record<string, number> {
  const openIds = new Set(findings.filter(({ triage }) => triage !== 'dismissed').map(({ id }) => id));
  return Object.fromEntries(
    nodes.map(({ id, findingIds }) => [id, findingIds.filter((bug) => openIds.has(bug)).length]),
  );
}

/** Names of the active testers by the node they are at. */
function locateTesters(testers: Tester[], stepsByTester: Record<string, ProbeEvent[]>): Record<string, string> {
  const namesByNode: Record<string, string> = {};
  for (const { id, name, status } of testers) {
    if (status !== 'running' && status !== 'paused') continue;
    const nodeId = stepsByTester[id]?.findLast((step) => step.mapNodeId)?.mapNodeId;
    if (nodeId) namesByNode[nodeId] = namesByNode[nodeId] ? namesByNode[nodeId] + ', ' + name : name;
  }
  return namesByNode;
}
