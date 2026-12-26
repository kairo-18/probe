import type { ExplorationMap, MapNode, ProbeEvent, ViewportName } from '@probe/contract';

export const NODE_WIDTH = 150;
export const NODE_HEIGHT = 46;

type Position = Pick<MapNode, 'x' | 'y'>;
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where the map is drawn on the canvas, and its scale `k`. */
export interface MapViewport {
  x: number;
  y: number;
  k: number;
}

export function mapBounds(nodes: readonly Position[]): Bounds {
  if (!nodes.length) return { x0: 0, y0: 0, x1: NODE_WIDTH, y1: NODE_HEIGHT };
  const lefts = nodes.map((node) => node.x);
  const tops = nodes.map((node) => node.y);
  return {
    x0: Math.min(...lefts),
    y0: Math.min(...tops),
    x1: Math.max(...lefts) + NODE_WIDTH,
    y1: Math.max(...tops) + NODE_HEIGHT,
  };
}

const MIN_FIT_SCALE = 0.2;
const MAX_FIT_SCALE = 1.15;
/** Whole map in view, centred, never larger than 115%. */
export function fitView(nodes: readonly Position[], width: number, height: number): MapViewport {
  const { x0, y0, x1, y1 } = mapBounds(nodes);
  const fittingScale = Math.min((width - 24) / (x1 - x0), (height - 30) / (y1 - y0 + 14));
  const wholePercent = Math.floor(fittingScale * 100) / 100;
  const k = Math.max(MIN_FIT_SCALE, Math.min(MAX_FIT_SCALE, wholePercent));
  return { k, x: Math.round((width - (x0 + x1) * k) / 2), y: Math.round((height - (y0 + y1) * k) / 2) };
}

/** Zoom so that the point (pointX, pointY) of the canvas stays where it is. */
export function zoomAt(view: MapViewport, scale: number, pointX: number, pointY: number): MapViewport {
  const smallest = Math.min(0.4, view.k);
  const k = Math.max(smallest, Math.min(2, scale));
  return { k, x: pointX - ((pointX - view.x) * k) / view.k, y: pointY - ((pointY - view.y) * k) / view.k };
}

/** Rounded, so that zooming by steps gives whole tens of percent. */
export const stepZoom = (scale: number, change: number): number => Math.round((scale + change) * 10) / 10;

/** How far a connector swings out to go round other nodes, and how long its last straight part is. */
const CONNECTOR_BEND = 15;
const isBetween = (value: number, a: number, b: number) => value > Math.min(a, b) && value < Math.max(a, b);

/**
 * Right-angled connector between two node boxes, as an SVG path. It goes round nodes in the same row or column, so
 * it does not seem to link them.
 */
export function connectorPath(from: Position, to: Position, nodes: readonly Position[] = []): string {
  const fromMiddle = { x: from.x + NODE_WIDTH / 2, y: from.y + NODE_HEIGHT / 2 };
  const toMiddle = { x: to.x + NODE_WIDTH / 2, y: to.y + NODE_HEIGHT / 2 };

  const isRowBlocked = from.y === to.y && nodes.some((node) => node.y === from.y && isBetween(node.x, from.x, to.x));
  if (isRowBlocked) return `M${fromMiddle.x} ${from.y}V${from.y - CONNECTOR_BEND}H${toMiddle.x}V${to.y}`;
  const isColumnBlocked = from.x === to.x && nodes.some((node) => node.x === from.x && isBetween(node.y, from.y, to.y));
  if (isColumnBlocked) return `M${from.x} ${fromMiddle.y}H${from.x - CONNECTOR_BEND}V${toMiddle.y}H${to.x}`;

  const isStacked = Math.abs(from.x - to.x) < NODE_WIDTH;
  if (isStacked) {
    const isDownwards = to.y > from.y;
    const startY = isDownwards ? from.y + NODE_HEIGHT : from.y;
    const endY = isDownwards ? to.y : to.y + NODE_HEIGHT;
    if (fromMiddle.x === toMiddle.x) return `M${fromMiddle.x} ${startY}V${endY}`;
    return `M${fromMiddle.x} ${startY}V${(startY + endY) / 2}H${toMiddle.x}V${endY}`;
  }
  const isRightwards = to.x > from.x;
  const startX = isRightwards ? from.x + NODE_WIDTH : from.x;
  const endX = isRightwards ? to.x : to.x + NODE_WIDTH;
  if (fromMiddle.y === toMiddle.y) return `M${startX} ${fromMiddle.y}H${endX}`;
  const bendX = startX + (isRightwards ? CONNECTOR_BEND : -CONNECTOR_BEND);
  return `M${startX} ${fromMiddle.y}H${bendX}V${toMiddle.y}H${endX}`;
}

export const STATUS_ICON: Record<MapNode['status'], string> = {
  tested: 'M3 8.5l3.2 3.2L13 4.5',
  unexplored: 'M8 2.5a5.5 5.5 0 1 0 .01 0',
  failed: 'M4 4l8 8M12 4l-8 8',
};
export const STATUS_COLOR: Record<MapNode['status'], string> = {
  tested: 'var(--tx2)',
  unexplored: 'var(--tx3)',
  failed: 'var(--bug)',
};

/** True for the two ends of one leg of the journey, in either direction. */
export function isJourneyLeg(journeyNodeIds: readonly string[], a: string, b: string): boolean {
  return journeyNodeIds.some((nodeId, index) => {
    const nextId = journeyNodeIds[index + 1];
    return (nodeId === a && nextId === b) || (nodeId === b && nextId === a);
  });
}

/** Every step taken at a node, latest first. A state also has the steps at which its bugs were found. */
export function stepsAtNode(
  map: ExplorationMap,
  nodeId: string,
  stepsByTester: Record<string, ProbeEvent[]>,
  limit: number,
): ProbeEvent[] {
  const node = map.nodes.find((candidate) => candidate.id === nodeId);
  const stateFindingIds = node?.kind === 'state' ? node.findingIds : [];
  return Object.values(stepsByTester)
    .flat()
    .filter((step) => step.mapNodeId === nodeId || (step.findingId && stateFindingIds.includes(step.findingId)))
    .sort((a, b) => b.t - a.t)
    .slice(0, limit);
}

/** Instructions for "Send a tester here". */
export function sendHereText({ kind, name, path }: Pick<MapNode, 'kind' | 'name' | 'path'>): string {
  const reportRequest = 'Report anything that blocks a visitor.';
  if (kind === 'page') return `Go to ${path} and test it thoroughly. ${reportRequest}`;
  const reach = path.startsWith('/') ? `Go to ${path} and reach` : 'Reach';
  return `${reach} the state “${name}”, then test it thoroughly. ${reportRequest}`;
}

/** The viewport testers used at this place, when they agree on one that is not already the obvious choice. */
export function viewportFor(used: readonly ViewportName[], ofSession: readonly ViewportName[]): ViewportName[] {
  const distinct = new Set(used);
  if (distinct.size === 1) return [...distinct];
  return [ofSession[0] ?? 'desktop'];
}
