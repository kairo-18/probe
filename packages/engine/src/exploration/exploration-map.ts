import type { ExplorationMap, Finding, MapEdge, MapNode } from '@probe/contract';
import { routeKey } from './page-identity.ts';

const COLUMN_WIDTH = 180;
const ROW_HEIGHT = 100;

export interface PageVisit {
  path: string;
  title: string;
  /** Same-origin paths the page links to. */
  links: string[];
  previousNodeId?: string | null;
  /** Name of a state of the page, such as an open dialog or a finding. */
  state?: string;
  finding?: Finding;
}

export function emptyMap(): ExplorationMap {
  return { nodes: [], edges: [], journeys: [], coverage: { pagesKnown: 0, pagesTested: 0 } };
}

/** Adds a visit to the map and returns the node the tester is on now: the page, or its state. */
export function recordVisit(map: ExplorationMap, visit: PageVisit) {
  const { path, title, links, previousNodeId, state, finding } = visit;

  const page = findOrAddNode(map, { name: title, path, kind: 'page', parentId: previousNodeId });
  markVisited(page, title, finding);
  addEdge(map, previousNodeId, page.id, 'action');
  addLinkedPages(map, page, links);

  let current = page;
  if (state) {
    current = findOrAddNode(map, { name: state, path, kind: 'state', parentId: page.id });
    markVisited(current, state, finding);
    addEdge(map, page.id, current.id, 'action');
  }
  updateCoverage(map);
  return current.id;
}

/** Only the first page that shows a link gets an edge, or site-wide navigation would connect everything. */
function addLinkedPages(map: ExplorationMap, page: MapNode, links: string[]) {
  for (const link of links) {
    const nodeCountBefore = map.nodes.length;
    const linkedPage = findOrAddNode(map, { name: link, path: link, kind: 'page', parentId: page.id });
    const isNewPage = map.nodes.length > nodeCountBefore;
    if (isNewPage) addEdge(map, page.id, linkedPage.id, 'link');
  }
}

interface NodeRequest {
  name: string;
  path: string;
  kind: MapNode['kind'];
  parentId?: string | null;
}

function findOrAddNode(map: ExplorationMap, { name, path, kind, parentId }: NodeRequest) {
  const route = routeKey(path);
  const existing = map.nodes.find(
    (node) => node.path === route && node.kind === kind && (kind === 'page' || node.name === name),
  );
  if (existing) return existing;

  const node: MapNode = {
    id: crypto.randomUUID(),
    name: name || route,
    path: route,
    kind,
    description: 'Link seen',
    status: 'unexplored',
    findingIds: [],
    ...choosePosition(map, parentId, kind),
  };
  map.nodes.push(node);
  return node;
}

function markVisited(node: MapNode, name: string, finding?: Finding) {
  if (node.status === 'unexplored') {
    node.status = 'tested';
    node.name = name || node.path;
    node.description = 'Visited';
  }
  if (finding) {
    node.status = 'failed';
    node.findingIds.push(finding.id);
    node.description = finding.note;
  }
}

function addEdge(map: ExplorationMap, from: string | null | undefined, to: string, kind: MapEdge['kind']) {
  if (!from || from === to) return;
  const isKnown = map.edges.some((edge) => edge.from === from && edge.to === to);
  if (!isKnown) map.edges.push({ from, to, kind });
}

/** Nodes keep the place they get: pages one column right of where they were found, states under their page. */
function choosePosition(map: ExplorationMap, parentId: string | null | undefined, kind: MapNode['kind']) {
  const parent = map.nodes.find((node) => node.id === parentId);
  if (!parent) return { x: 0, y: 0 };

  const x = kind === 'state' ? parent.x : parent.x + COLUMN_WIDTH;
  const occupiedRows = new Set(map.nodes.filter((node) => node.x === x).map((node) => node.y));
  let y = kind === 'state' ? parent.y + ROW_HEIGHT : parent.y;
  while (occupiedRows.has(y)) y += ROW_HEIGHT;
  return { x, y };
}

function updateCoverage(map: ExplorationMap) {
  const pages = map.nodes.filter((node) => node.kind === 'page');
  map.coverage = {
    pagesKnown: pages.length,
    pagesTested: pages.filter((page) => page.status !== 'unexplored').length,
  };
}
