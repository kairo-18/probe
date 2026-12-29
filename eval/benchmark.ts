import type { Finding, SessionDetail } from '../packages/contract/src/index.ts';
import type { CallRpc } from './engine-client.ts';
import { BugAttribution, type Fixture, readSeededBugs, type SampleServer, startSampleApp } from './seeded-bugs.ts';
import { createProbeBenchmark } from './self-test/probe-benchmark.ts';
import { matchFinding, readAnswerKey } from './toolshop/answer-key.ts';
import { assertFairRun, BUG_GUIDE_PATH, openLiveSite } from './toolshop/live-site.ts';

export type BenchmarkName = Fixture | 'toolshop' | 'probe';

/** What a verified finding turned out to be. */
export interface Attribution {
  /** Known bug, or null when it is none of them. */
  bug: string | null;
  /** Counts as a functional bug. False for a listed typo or styling bug. */
  counts: boolean;
  evidence?: string[];
  alternatives?: string[];
}

export interface Benchmark {
  name: BenchmarkName;
  instructions: string;
  /** Pages a run can reach, as `toPage` names them. */
  pages: string[];
  toPage: (path: string) => string;
  /** Known bugs that count. */
  bugCount: number;
  /** A public site is only reachable with the setting "Local addresses only" off. */
  isPublic: boolean;
  blockedPaths: string[];
  open(clean: boolean): Promise<SampleServer>;
  /** Prepares to say which known bug a finding is. */
  startAttribution(rpc: CallRpc, cleanup: AsyncDisposableStack): Promise<(finding: Finding) => Promise<Attribution>>;
  /** Facts about the run that decide whether it is valid. Throws when it is not. */
  inspectRun?(session: SessionDetail): Record<string, unknown>;
}

export async function readBenchmark(name: string): Promise<Benchmark> {
  if (name === 'skerry') return createSampleBenchmark(name, SKERRY);
  if (name === 'market') return createSampleBenchmark(name, MARKET);
  if (name === 'probe') return createProbeBenchmark();
  if (name === 'toolshop') return createToolshopBenchmark();
  throw Error('Use --fixture skerry, market, toolshop or probe');
}

type SampleDetails = Pick<Benchmark, 'instructions' | 'pages'>;

const SKERRY: SampleDetails = {
  instructions:
    'Book a ferry crossing the way a first-time visitor would, from search to confirmation. Then try to break the passenger, date and vehicle limits, look up a booking, and check the whole flow on a phone.',
  pages: [
    '/',
    '/sailings',
    '/book/passengers',
    '/book/vehicle',
    '/book/payment',
    '/book/confirmed',
    '/manage',
    '/timetable',
    '/fares',
    '/help',
  ],
};

const MARKET: SampleDetails = {
  instructions:
    'Shop for sketchbooks, try different quantities and promotions, review delivery details, then explore the orders dashboard on desktop and phone.',
  pages: ['/', '/checkout', '/review', '/orders'],
};

async function createSampleBenchmark(name: Fixture, details: SampleDetails): Promise<Benchmark> {
  const bugs = await readSeededBugs(name);
  return {
    ...details,
    name,
    toPage: (path) => path.replace(/\?.*$/, '').replace(/^\/manage\/.+/, '/manage'),
    bugCount: bugs.length,
    isPublic: false,
    blockedPaths: [],
    open: (clean) => startSampleApp(name, clean ? 'all' : []),
    async startAttribution(rpc, cleanup) {
      const attribution = await BugAttribution.start(rpc, bugs, (fixed) => startSampleApp(name, fixed), cleanup);
      return async (finding) => {
        const bug = await attribution.identify(finding);
        return { bug, counts: bug !== null };
      };
    },
  };
}

/** Says what a visitor would do there, and nothing about what is broken. */
const TOOLSHOP_INSTRUCTIONS =
  'Shop for a tool the way a first-time visitor would: browse, search, sort and filter the products, open one, choose a quantity, add it to the cart and check out. Also try the contact form, sign-in, registration and password reset, and check the shop on a phone. Use made-up data only. Never use demo accounts, never guess logins and make no security attacks. The testing and bug hunting guides are not part of the shop: leave them alone.';

/** A public practice shop. Its owner lists its bugs, and offers the same shop without them. */
function createToolshopBenchmark(): Benchmark {
  const { bugs } = readAnswerKey();
  return {
    name: 'toolshop',
    instructions: TOOLSHOP_INSTRUCTIONS,
    pages: [
      '/',
      '/category',
      '/product',
      '/rentals',
      '/checkout',
      '/contact',
      '/auth/login',
      '/auth/register',
      '/auth/forgot-password',
    ],
    toPage: (path) =>
      path
        .replace(/^\/#(?=\/)/, '')
        .replace(/\?.*$/, '')
        .replace(/^\/(category|product)\/.*/, '/$1'),
    bugCount: bugs.filter((bug) => bug.counts).length,
    isPublic: true,
    blockedPaths: [BUG_GUIDE_PATH],
    open: openLiveSite,
    startAttribution: async () => async (finding) => {
      const match = matchFinding(finding, bugs);
      if (!match) return { bug: null, counts: false };
      const { bug, evidence, alternatives } = match;
      return { bug: bug.id, counts: bug.counts, evidence: [bug.title, ...evidence], alternatives };
    },
    inspectRun: assertFairRun,
  };
}
