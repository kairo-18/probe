import { memo, useMemo } from 'react';
import type { ExplorationMap, MapNode } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { plural } from '../../lib/format.ts';
import { connectorPath, isJourneyLeg, mapBounds, NODE_HEIGHT, NODE_WIDTH } from '../../lib/mapview.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { NodeStatusIcon, STATUS_LABELS } from './NodeStatus.tsx';
import { useMapViewport } from './useMapViewport.ts';

const HIDDEN_OPACITY = 0.12;
const OUTSIDE_JOURNEY_OPACITY = 0.35;

interface MapCanvasProps {
  map: ExplorationMap;
  selectedNode: MapNode;
  /** The nodes of the highlighted journey, in order. */
  journeyNodeIds: string[] | null;
  testersByNode: Record<string, string>;
  /** Bugs that were not dismissed. */
  bugCounts: Record<string, number>;
}

export function MapCanvas({ map, selectedNode, journeyNodeIds, testersByNode, bugCounts }: MapCanvasProps) {
  const { canvasRef, view, startPanning, zoomBy, fit } = useMapViewport(map.nodes);
  const hiddenStatuses = useStore(ui, (state) => state.hiddenStatuses);
  const bounds = mapBounds(map.nodes);
  const nodeOpacity = (node: MapNode) => {
    if (hiddenStatuses[node.status]) return HIDDEN_OPACITY;
    return journeyNodeIds && !journeyNodeIds.includes(node.id) ? OUTSIDE_JOURNEY_OPACITY : 1;
  };
  return (
    <div
      ref={canvasRef}
      data-map=""
      onPointerDown={startPanning}
      style={{
        flex: 1,
        minHeight: 0,
        background: 'var(--well)',
        position: 'relative',
        overflow: 'hidden',
        cursor: 'grab',
        touchAction: 'none',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: view.x,
          top: view.y,
          width: bounds.x1,
          height: bounds.y1,
          transform: `scale(${view.k})`,
          transformOrigin: '0 0',
        }}
      >
        <svg
          aria-hidden="true"
          width={Math.max(1, bounds.x1)}
          height={Math.max(1, bounds.y1)}
          style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
        >
          <MapEdges map={map} journeyNodeIds={journeyNodeIds} hiddenStatuses={hiddenStatuses} />
        </svg>
        {map.nodes.map((node) => (
          <NodeButton
            key={node.id}
            node={node}
            isSelected={node === selectedNode}
            opacity={nodeOpacity(node)}
            testerNames={testersByNode[node.id] ?? ''}
            bugCount={bugCounts[node.id] ?? 0}
          />
        ))}
      </div>
      <ZoomControls scale={view.k} onZoom={zoomBy} onReset={fit} />
    </div>
  );
}

function MapEdges({
  map,
  journeyNodeIds,
  hiddenStatuses,
}: {
  map: ExplorationMap;
  journeyNodeIds: string[] | null;
  hiddenStatuses: Record<string, boolean>;
}) {
  const connectors = useMemo(() => {
    const nodes = new Map(map.nodes.map((node) => [node.id, node]));
    return map.edges.flatMap((edge) => {
      const from = nodes.get(edge.from);
      const to = nodes.get(edge.to);
      if (!from || !to) return [];
      return [{ key: edge.from + '>' + edge.to, from, to, path: connectorPath(from, to, map.nodes) }];
    });
  }, [map.edges, map.nodes]);

  return connectors.map(({ key, from, to, path }) => {
    const isInJourney = !!journeyNodeIds && isJourneyLeg(journeyNodeIds, from.id, to.id);
    const isHidden = hiddenStatuses[from.status] || hiddenStatuses[to.status];
    const visibleOpacity = journeyNodeIds && !isInJourney ? OUTSIDE_JOURNEY_OPACITY : 1;
    return (
      <path
        key={key}
        d={path}
        fill="none"
        stroke={isInJourney ? 'var(--tx)' : EDGE_COLOR[to.status]}
        strokeWidth={isInJourney ? 2.2 : 1.3}
        strokeDasharray={to.status === 'unexplored' ? '4 4' : 'none'}
        opacity={isHidden ? HIDDEN_OPACITY : visibleOpacity}
      />
    );
  });
}
const EDGE_COLOR: Record<MapNode['status'], string> = {
  failed: 'var(--bug)',
  tested: 'var(--tx3)',
  unexplored: 'var(--line2)',
};

function nodeBorderColor(node: MapNode, isSelected: boolean): string {
  if (isSelected) return 'var(--tx)';
  return node.status === 'failed' ? 'var(--bug)' : 'var(--line2)';
}

/** On the upper edge of a node. */
const badgeStyle = {
  position: 'absolute',
  top: -9,
  color: 'var(--btx)',
  fontSize: 11,
  lineHeight: '16px',
  fontWeight: 600,
  padding: '0 6px',
  borderRadius: 3,
} as const;

const NodeButton = memo(function NodeButton({
  node,
  isSelected,
  opacity,
  testerNames,
  bugCount,
}: {
  node: MapNode;
  isSelected: boolean;
  opacity: number;
  /** Testers that are here now. */
  testerNames: string;
  bugCount: number;
}) {
  const borderStyle = node.status === 'unexplored' ? 'dashed' : 'solid';
  return (
    <button
      onClick={() => ui.set({ selectedNodeId: node.id, showRightPanelWhenNarrow: true })}
      aria-pressed={isSelected}
      title={node.name + '  ' + node.path + (bugCount ? '  ' + plural(bugCount, 'bug') : '')}
      style={{
        position: 'absolute',
        left: node.x,
        top: node.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        padding: '0 9px',
        background: isSelected
          ? 'var(--raise)'
          : node.status === 'failed'
            ? 'color-mix(in srgb,var(--bug) 9%,var(--bg))'
            : 'var(--bg)',
        border: `1px ${borderStyle} ${nodeBorderColor(node, isSelected)}`,
        borderRadius: node.kind === 'state' ? 23 : 3,
        opacity,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        boxShadow: isSelected ? '0 0 0 1px var(--tx)' : 'none',
      }}
    >
      <NodeStatusIcon status={node.status} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="e" style={{ display: 'block', fontWeight: 600, fontSize: 12.5, lineHeight: '16px' }}>
          {node.name}
        </span>
        <span className="m e" style={{ display: 'block', fontSize: 11, lineHeight: '15px', color: 'var(--tx3)' }}>
          {node.path}
        </span>
      </span>
      <span className="sr">{STATUS_LABELS[node.status]}</span>
      {bugCount > 0 && node.kind === 'page' && (
        <span style={{ ...badgeStyle, left: 6, background: 'var(--bug)' }}>{plural(bugCount, 'bug')}</span>
      )}
      {testerNames && (
        <span
          className="e"
          style={{ ...badgeStyle, right: 6, maxWidth: bugCount ? 84 : 138, background: 'var(--live)' }}
        >
          {testerNames}
        </span>
      )}
    </button>
  );
});

function ZoomControls({
  scale,
  onZoom,
  onReset,
}: {
  scale: number;
  onZoom: (change: number) => void;
  onReset: () => void;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        right: 12,
        bottom: 12,
        display: 'flex',
        background: 'var(--bg)',
        border: '1px solid var(--line2)',
        borderRadius: 6,
      }}
    >
      <button className="g" aria-label="Zoom out" title="−" onClick={() => onZoom(-0.1)}>
        <Icon name="minus" />
      </button>
      <button className="g m" title="Reset view  0" onClick={onReset} style={{ width: 46 }}>
        {Math.round(scale * 100)}%
      </button>
      <button className="g" aria-label="Zoom in" title="+" onClick={() => onZoom(0.1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
