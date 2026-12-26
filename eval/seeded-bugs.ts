import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Finding } from '../packages/contract/src/index.ts';
// @ts-expect-error plain JavaScript fixture
import { startSkerry } from '../fixtures/skerry/server.mjs';
import type { CallRpc } from './engine-client.ts';

export interface SeededBug {
  id: string;
  title: string;
  severity: string;
  /** Words that name this bug in a report. */
  keywords: string[];
}
export interface SkerryServer {
  url: string;
  close(): Promise<void>;
}
/** Starts the sample app with some of its bugs fixed. */
export const startSampleApp = (fixed: 'all' | string[]): Promise<SkerryServer> => startSkerry({ port: 0, fixed });

export async function readSeededBugs(): Promise<SeededBug[]> {
  const file = path.join(import.meta.dirname, '../fixtures/skerry/bugs.json');
  return JSON.parse(await readFile(file, 'utf8')).bugs;
}

/** Finds out which seeded bug a finding is, by replaying it against variants with exactly one bug fixed. */
export class BugAttribution {
  private readonly rpc: CallRpc;
  private readonly bugs: SeededBug[];
  private readonly allFixed: SkerryServer;
  /** One variant per bug, in the same order. */
  private readonly oneFixed: SkerryServer[];

  private constructor(rpc: CallRpc, bugs: SeededBug[], allFixed: SkerryServer, oneFixed: SkerryServer[]) {
    this.rpc = rpc;
    this.bugs = bugs;
    this.allFixed = allFixed;
    this.oneFixed = oneFixed;
  }

  static async start(rpc: CallRpc, bugs: SeededBug[]) {
    const allFixed = await startSampleApp('all');
    const oneFixed = await Promise.all(bugs.map((bug) => startSampleApp([bug.id])));
    return new BugAttribution(rpc, bugs, allFixed, oneFixed);
  }

  async stop() {
    await Promise.all([this.allFixed, ...this.oneFixed].map((variant) => variant.close()));
  }

  /** Seeded bug ID, or null when the behaviour is not one of the seeded bugs. */
  async identify(finding: Finding): Promise<string | null> {
    if (await this.reproducesOn(this.allFixed, finding)) return null;
    const stillReproduces = await Promise.all(this.oneFixed.map((variant) => this.reproducesOn(variant, finding)));
    const candidates = this.bugs.filter((_, index) => !stillReproduces[index]);
    // A reproduction can pass through two bugs, and fixing either one stops it: then the title decides.
    const title = finding.title.toLowerCase();
    const named = candidates.find((bug) => bug.keywords.some((keyword) => title.includes(keyword)));
    return (named ?? candidates[0])?.id ?? null;
  }

  private async reproducesOn(variant: SkerryServer, finding: Finding) {
    const { replays } = await this.rpc('finding.verify', { id: finding.id, url: variant.url });
    return replays.reproduced > 0;
  }
}
