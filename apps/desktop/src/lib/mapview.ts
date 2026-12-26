import type { ExplorationMap, MapNode, ProbeEvent, ViewportName } from '@probe/contract';

export const NODE_W = 150, NODE_H = 46;
export interface View { x: number; y: number; k: number }

export function bounds(nodes: readonly Pick<MapNode, 'x' | 'y'>[]): { x0: number; y0: number; x1: number; y1: number } {
  if (!nodes.length) return { x0: 0, y0: 0, x1: NODE_W, y1: NODE_H };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + NODE_W); y1 = Math.max(y1, n.y + NODE_H); }
  return { x0, y0, x1, y1 };
}
/** Whole map in view, centred, never larger than 115%. */
export function fitView(nodes: readonly Pick<MapNode, 'x' | 'y'>[], w: number, h: number): View {
  const b = bounds(nodes);
  const k = Math.max(0.2, Math.min(1.15, Math.floor(Math.min((w - 24) / (b.x1 - b.x0), (h - 30) / (b.y1 - b.y0 + 14)) * 100) / 100));
  return { k, x: Math.round((w - (b.x0 + b.x1) * k) / 2), y: Math.round((h - (b.y0 + b.y1) * k) / 2) };
}
/** Zoom so that the point (px, py) of the canvas stays where it is. */
export function zoomAt(v: View, k: number, px: number, py: number): View {
  const next = Math.max(Math.min(0.4, v.k), Math.min(2, k));
  return { k: next, x: px - ((px - v.x) * next) / v.k, y: py - ((py - v.y) * next) / v.k };
}
export const stepZoom = (k: number, d: number): number => Math.round((k + d) * 10) / 10;

type At = Pick<MapNode, 'x' | 'y'>;
const between = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
/** Right-angled connector between two node boxes. It goes round nodes in the same row or column, so it does not seem to link them. */
export function route(a: At, b: At, others: readonly At[] = []): string {
  const ay = a.y + NODE_H / 2, by = b.y + NODE_H / 2;
  if (a.y === b.y && others.some((n) => n.y === a.y && between(n.x, a.x, b.x))) return `M${a.x + NODE_W / 2} ${a.y}V${a.y - 15}H${b.x + NODE_W / 2}V${b.y}`;
  if (a.x === b.x && others.some((n) => n.x === a.x && between(n.y, a.y, b.y))) return `M${a.x} ${ay}H${a.x - 15}V${by}H${b.x}`;
  if (Math.abs(a.x - b.x) < NODE_W) {
    const ax = a.x + NODE_W / 2, bx = b.x + NODE_W / 2, down = b.y > a.y;
    const y0 = down ? a.y + NODE_H : a.y, y1 = down ? b.y : b.y + NODE_H;
    return ax === bx ? `M${ax} ${y0}V${y1}` : `M${ax} ${y0}V${(y0 + y1) / 2}H${bx}V${y1}`;
  }
  const right = b.x > a.x, x0 = right ? a.x + NODE_W : a.x, x1 = right ? b.x : b.x + NODE_W;
  return ay === by ? `M${x0} ${ay}H${x1}` : `M${x0} ${ay}H${x0 + (right ? 15 : -15)}V${by}H${x1}`;
}

export const STATUS_ICON: Record<MapNode['status'], string> = { tested: 'M3 8.5l3.2 3.2L13 4.5', unexplored: 'M8 2.5a5.5 5.5 0 1 0 .01 0', failed: 'M4 4l8 8M12 4l-8 8' };
export const STATUS_COLOR: Record<MapNode['status'], string> = { tested: 'var(--tx2)', unexplored: 'var(--tx3)', failed: 'var(--bug)' };

/** True for the two ends of one leg of the journey, in either direction. */
export function onJourney(ids: readonly string[], a: string, b: string): boolean {
  for (let i = 1; i < ids.length; i++) if ((ids[i - 1] === a && ids[i] === b) || (ids[i - 1] === b && ids[i] === a)) return true;
  return false;
}

/** Every step taken at a node, latest first. */
export function activityAt(map: ExplorationMap, nodeId: string, events: Record<string, ProbeEvent[]>, limit: number): ProbeEvent[] {
  const node = map.nodes.find((n) => n.id === nodeId);
  const found = new Set(node?.kind === 'state' ? node.findingIds : []);
  const out: ProbeEvent[] = [];
  for (const list of Object.values(events)) for (const e of list) if (e.mapNodeId === nodeId || (e.findingId && found.has(e.findingId))) out.push(e);
  return out.sort((a, b) => b.t - a.t).slice(0, limit);
}

/** Instructions for "Send a tester here". */
export function sendHereText(n: Pick<MapNode, 'kind' | 'name' | 'path'>): string {
  const place = n.kind === 'page' ? 'Go to ' + n.path : (n.path.startsWith('/') ? 'Go to ' + n.path + ' and reach' : 'Reach') + ' the state “' + n.name + '”';
  return place + (n.kind === 'page' ? ' and test it thoroughly.' : ', then test it thoroughly.') + ' Report anything that blocks a visitor.';
}
/** The viewport testers used at this place, when they agree on one that is not already the obvious choice. */
export function viewportFor(used: readonly ViewportName[], session: readonly ViewportName[]): ViewportName[] {
  const set = [...new Set(used)];
  return set.length === 1 ? set : session.length ? [session[0]!] : ['desktop'];
}
