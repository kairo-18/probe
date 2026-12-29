import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Finding } from '../packages/contract/src/index.ts';
// @ts-expect-error plain JavaScript fixture
import { startSkerry } from '../fixtures/skerry/server.mjs';
// @ts-expect-error plain JavaScript fixture
import { startMarket } from '../fixtures/market/server.mjs';
import type { CallRpc } from './engine-client.ts';

export interface SeededBug {
  id: string;
  title: string;
  severity: string;
  /** Words that name this bug in a report. */
  keywords: string[];
}
export interface SampleServer {
  url: string;
  close(): Promise<void>;
}
/** Starts the sample app with some of its bugs fixed. */
export type Fixture = 'skerry' | 'market';
export type StartVariant = (fixed: 'all' | readonly string[]) => Promise<SampleServer>;
export function startSampleApp(fixture: Fixture, fixed: 'all' | readonly string[]): Promise<SampleServer> {
  return fixture === 'market' ? startMarket({ fixed }) : startSkerry({ port: 0, fixed });
}

export async function readSeededBugs(fixture: Fixture): Promise<SeededBug[]> {
  const file = path.join(import.meta.dirname, '../fixtures', fixture, 'bugs.json');
  return JSON.parse(await readFile(file, 'utf8')).bugs;
}

/** Finds out which seeded bug a finding is, by replaying it against variants with exactly one bug fixed. */
export class BugAttribution {
  private readonly rpc: CallRpc;
  private readonly bugs: SeededBug[];
  private readonly allFixed: SampleServer;
  /** One variant per bug, in the same order. */
  private readonly oneFixed: SampleServer[];

  private constructor(rpc: CallRpc, bugs: SeededBug[], allFixed: SampleServer, oneFixed: SampleServer[]) {
    this.rpc = rpc;
    this.bugs = bugs;
    this.allFixed = allFixed;
    this.oneFixed = oneFixed;
  }

  /** `startApp` starts the app with some of its bugs fixed. */
  static async start(rpc: CallRpc, bugs: SeededBug[], startApp: StartVariant, cleanup: AsyncDisposableStack) {
    async function variant(fixed: 'all' | string[]) {
      const app = await startApp(fixed);
      cleanup.defer(() => app.close());
      return app;
    }
    const allFixed = await variant('all');
    const oneFixed = [];
    for (const bug of bugs) oneFixed.push(await variant([bug.id]));
    return new BugAttribution(rpc, bugs, allFixed, oneFixed);
  }

  /** Seeded bug ID, or null when the behaviour is not one of the seeded bugs. */
  async identify(finding: Finding): Promise<string | null> {
    if (hasMaskedInput(finding)) return this.identifyByTitle(finding);
    if (await this.reproducesOn(this.allFixed, finding)) return null;
    const stillReproduces = await mapInPairs(this.oneFixed, (variant) => this.reproducesOn(variant, finding));
    const candidates = this.bugs.filter((_, index) => !stillReproduces[index]);
    // A reproduction can pass through two bugs, and fixing either one stops it: then the title decides.
    return this.identifyByTitle(finding, candidates) ?? candidates[0]?.id ?? null;
  }

  private identifyByTitle({ title }: Finding, candidates = this.bugs) {
    const words = title.toLowerCase();
    return candidates.find((bug) => bug.keywords.some((keyword) => words.includes(keyword)))?.id ?? null;
  }

  private async reproducesOn(variant: SampleServer, finding: Finding) {
    const { replays } = await this.rpc('finding.verify', { id: finding.id, url: variant.url });
    return replays.reproduced > 0;
  }
}

/** The engine replays two at a time. A request that waits for more than its turn could time out. */
async function mapInPairs<Item, Result>(items: Item[], run: (item: Item) => Promise<Result>) {
  const results: Result[] = [];
  for (let index = 0; index < items.length; index += 2)
    results.push(...(await Promise.all(items.slice(index, index + 2).map(run))));
  return results;
}

/** A typed card number or password is stored masked, so nobody but the engine that saw it can replay the finding. */
function hasMaskedInput({ repro }: Finding) {
  return repro.actions.some((action) => action.do === 'fill' && action.value.includes('[masked]'));
}
