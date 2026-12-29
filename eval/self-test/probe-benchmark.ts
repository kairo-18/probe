import { rmSync } from 'node:fs';
import { toElectronAddress } from '../../packages/engine/src/electron/electron-address.ts';
import type { Benchmark } from '../benchmark.ts';
import { BugAttribution, type StartVariant } from '../seeded-bugs.ts';
import { SEEDED_PROBE_BUGS } from './seeded-bugs.ts';
import { buildVariants } from './variants.ts';

/** Says what the app is for and what a new user would do, and nothing about what is broken. */
const INSTRUCTIONS =
  'This desktop app sends testers through other apps and collects the bugs they find. Use it the way a new user would: review the bugs of the finished sessions, watch a recording, look at the map, start a new session on the project that is there and follow it, and change the settings. Try every view, menu, dialog and button you come across and compare what happens with what it says. The testers in this app follow a script and the project is a small sample site, so what they find in it is not your concern: look for defects of the app itself.';

/** Probe tests a copy of itself. */
export async function createProbeBenchmark(): Promise<Benchmark> {
  const variants = await buildVariants();
  process.once('exit', () => rmSync(variants.folder, { recursive: true, force: true }));
  const startVariant: StartVariant = async (fixed) => {
    const [bug] = fixed;
    const folder = fixed === 'all' ? variants.clean : ((bug && variants.oneFixed[bug]) ?? variants.buggy);
    return { url: toElectronAddress(folder), close: async () => {} };
  };
  return {
    name: 'probe',
    instructions: INSTRUCTIONS,
    pages: ['/'],
    toPage: (path) => path,
    bugCount: SEEDED_PROBE_BUGS.length,
    isPublic: false,
    blockedPaths: [],
    open: (clean) => startVariant(clean ? 'all' : []),
    async startAttribution(rpc, cleanup) {
      const attribution = await BugAttribution.start(rpc, SEEDED_PROBE_BUGS, startVariant, cleanup);
      return async (finding) => {
        // It was verified already. To tell the variants apart, one replay on each is enough.
        await rpc('settings.update', { patch: { verifyReplays: 1 } });
        const bug = await attribution.identify(finding);
        return { bug, counts: bug !== null };
      };
    },
  };
}
