import type { ExplorationMap } from '@probe/contract';
import { wrapUntrusted } from '../safety/untrusted-content.ts';
import type { Store } from '../storage/store.ts';

const LONG_STAY_STEPS = 40;
const REMINDER_INTERVAL_STEPS = 25;
const MAX_LISTED = 15;

/** Another active tester of the same session. */
export interface Peer {
  name: string;
  currentRoute: string;
}

/** Tells a tester what the session already knows, so that testers spread out over the app. */
export class ExplorationGuide {
  /** Page the tester is on, or '' before the first one. */
  currentRoute = '';
  /** How many findings of the session this tester has heard of. */
  private knownFindingCount = 0;
  private readonly stepsPerRoute = new Map<string, number>();
  private readonly sessionId: string;
  private readonly store: Store;
  private readonly map: ExplorationMap;
  private readonly listPeers: () => Peer[];

  constructor(sessionId: string, store: Store, map: ExplorationMap, listPeers: () => Peer[]) {
    this.sessionId = sessionId;
    this.store = store;
    this.map = map;
    this.listPeers = listPeers;
  }

  /** Unvisited pages, known bugs and where the other testers are. */
  describeSessionKnowledge() {
    const unvisited = this.unexploredNodes().map((node) => node.path);
    const knownBugs = this.store.list('findings', this.sessionId).map((finding) => finding.title);
    const peers = this.listPeers().map((peer) => peer.name + ' on ' + peer.currentRoute);
    return wrapUntrusted(
      'Unvisited: ' +
        unvisited.slice(0, MAX_LISTED).join(', ') +
        ' Known bugs: ' +
        knownBugs.slice(0, MAX_LISTED).join(', ') +
        (peers.length ? ' Other testers: ' + peers.join(', ') : ''),
    );
  }

  /** Titles of bugs that others reported since the last call, so that nobody tests the same thing again. */
  takeNewsFromPeers(testerId: string) {
    const findings = this.store.list('findings', this.sessionId);
    const news = findings.slice(this.knownFindingCount).filter((finding) => finding.testerId !== testerId);
    this.knownFindingCount = findings.length;
    return news.length ? 'Just reported by another tester: ' + news.map((finding) => finding.title).join('; ') : '';
  }

  /**
   * Counts a step on the current page and returns advice to move on, or ''.
   * Long stays waste the session when others are there too or other pages wait.
   */
  countStepOnPage() {
    const steps = (this.stepsPerRoute.get(this.currentRoute) ?? 0) + 1;
    this.stepsPerRoute.set(this.currentRoute, steps);
    const isTimeToRemind = steps >= LONG_STAY_STEPS && (steps - LONG_STAY_STEPS) % REMINDER_INTERVAL_STEPS === 0;
    if (!isTimeToRemind) return '';

    const peersHere = this.listPeers().filter((peer) => peer.currentRoute === this.currentRoute);
    if (!peersHere.length && !this.unexploredNodes().length) return '';
    const company = peersHere.length ? `, and ${peersHere.map((peer) => peer.name).join(' and ')} tests it too` : '';
    return `Probe noticed: ${steps} steps on this page${company}. Report what you have found. Unless the task is only about this page, open one nobody has tested. ${this.describeSessionKnowledge()}\n`;
  }

  private unexploredNodes() {
    return this.map.nodes.filter((node) => node.status === 'unexplored');
  }
}
