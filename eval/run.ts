// Reproducible evaluation on Skerry or Market.
//   pnpm eval --model pi:openai-codex/gpt-6-luna [--runs 1] [--minutes 5] [--testers 3] [--tokens n] [--clean] [--strategy a,b] [--out file]
// Scoring needs no judge: every verified finding is replayed against variants with exactly one bug fixed.
// If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug.
// --clean runs the testers on the fully fixed app instead: every verified finding there is a false alarm or a real unseeded issue.
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import type { Strategy } from '../packages/contract/src/index.ts';
import { type CallRpc, startEngineProcess } from './engine-client.ts';
import { type Attribution, describeSteps, scoreRun } from './scoring.ts';
import { BugAttribution, readSeededBugs, startSampleApp } from './seeded-bugs.ts';

const INSTRUCTIONS =
  'Book a ferry crossing the way a first-time visitor would, from search to confirmation. Then try to break the passenger, date and vehicle limits, look up a booking, and check the whole flow on a phone.';
const POLL_INTERVAL_MS = 2000;

const { values: options } = parseArgs({
  options: {
    model: { type: 'string' },
    fixture: { type: 'string', default: 'skerry' },
    runs: { type: 'string', default: '1' },
    minutes: { type: 'string', default: '5' },
    testers: { type: 'string', default: '3' },
    tokens: { type: 'string', default: 'none' },
    strategy: { type: 'string', default: 'exploratory,edge-cases,responsive' },
    clean: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});
const { model } = options;
if (!model) {
  console.error('Pass --model <harness:provider/model>. List them with: pnpm probe models');
  process.exit(2);
}

if (options.fixture !== 'skerry' && options.fixture !== 'market') throw Error('Use --fixture skerry or market');
const fixture = options.fixture;
const runs = Number(options.runs);
if (!Number.isSafeInteger(runs) || runs < 1) throw Error('Use a positive integer for --runs');
const file =
  options.out ?? path.join(import.meta.dirname, 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
await mkdir(path.dirname(file), { recursive: true });
await evaluate(model);

async function evaluate(modelRef: string) {
  const seededBugs = await readSeededBugs(fixture);
  await using cleanup = new AsyncDisposableStack();
  const dataDir = await mkdtemp(path.join(tmpdir(), 'probe-eval-'));
  cleanup.defer(() => rm(dataDir, { recursive: true, force: true }));
  const engine = await startEngineProcess(dataDir);
  cleanup.defer(engine.stop);
  const attribution = options.clean ? null : await BugAttribution.start(engine.rpc, seededBugs, fixture, cleanup);
  const rows = [];
  const temporary = file + '.' + process.pid + '.tmp';
  cleanup.defer(() => rm(temporary, { force: true }));
  for (let run = 1; run <= runs; run++) {
    const row = await evaluateRun(run, modelRef, engine.rpc, attribution, seededBugs.length);
    rows.push(row);
    await writeFile(temporary, JSON.stringify(rows, null, 2) + '\n');
    await rename(temporary, file);
    console.log(JSON.stringify(row, null, 2));
    console.log('Saved ' + file);
  }
}

async function evaluateRun(
  run: number,
  modelRef: string,
  rpc: CallRpc,
  attribution: BugAttribution | null,
  seededBugCount: number,
) {
  const { clean } = options;
  await using cleanup = new AsyncDisposableStack();
  const app = await startSampleApp(fixture, clean ? 'all' : []);
  cleanup.defer(() => app.close());
  const startedAt = Date.now();
  const { id } = await launchSession(rpc, app.url, modelRef);
  const session = await waitForResult(rpc, id);
  if (process.env.PROBE_EVAL_EVENTS) await writeFile(process.env.PROBE_EVAL_EVENTS, describeSteps(session));

  const scoredFindings = await Promise.all(
    session.findings.map(async (finding) => {
      let bug: Attribution;
      if (finding.verification === 'Verified') bug = attribution ? await attribution.identify(finding) : null;
      return { finding, bug };
    }),
  );
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  return scoreRun(session, scoredFindings, { fixture, run, model: modelRef, clean, seconds, seededBugCount });
}

function launchSession(rpc: CallRpc, targetUrl: string, modelRef: string) {
  return rpc('session.launch', {
    target: { mode: 'url', url: targetUrl },
    instructions:
      fixture === 'market'
        ? 'Shop for sketchbooks, try different quantities and promotions, review delivery details, then explore the orders dashboard on desktop and phone.'
        : INSTRUCTIONS,
    strategies: options.strategy.split(',') as Strategy[],
    viewports: ['desktop', 'phone'],
    modelRef,
    testers: Number(options.testers),
    budgetUsd: 1,
    maxTokens: options.tokens === 'none' ? null : Number(options.tokens),
    maxMinutes: Number(options.minutes),
  });
}

/** Waits until the testers ended and every finding has its verdict. */
async function waitForResult(rpc: CallRpc, id: string) {
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const session = await rpc('session.get', { id });
    const isActive = session.testers.some((tester) => ['queued', 'running', 'paused'].includes(tester.status));
    const isVerifying = session.findings.some((finding) => finding.verification === 'Verifying');
    if (!isActive && !isVerifying) return session;
  }
}
