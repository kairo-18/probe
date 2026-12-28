// Reproducible evaluation on Skerry, Market or Toolshop, a public site: one run at a time, and it stops when refused.
//   pnpm eval --model pi:openai-codex/gpt-6-luna [--runs 1] [--fixture skerry|market|toolshop|probe] [--minutes 5] [--testers 3] [--tokens n] [--clean] [--strategy a,b] [--out file]
// Scoring Skerry and Market needs no judge: every verified finding is replayed against variants with exactly one bug fixed.
// If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug.
// Toolshop findings are matched with the list of its owner, see eval/toolshop/answer-key.ts.
// Probe is a copy of this desktop app with bugs of its own, see eval/self-test. It is scored like Skerry.
// --clean runs the testers on the fully fixed app instead: every verified finding there is a false alarm or a real unseeded issue.
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import type { SessionDetail, Strategy } from '../packages/contract/src/index.ts';
import { isElectronAddress, toAppPath } from '../packages/engine/src/electron/electron-address.ts';
import { type CallRpc, startEngineProcess } from './engine-client.ts';
import { type Benchmark, readBenchmark } from './benchmark.ts';
import { describeSteps, scoreRun, type ScoredFinding } from './scoring.ts';

const POLL_INTERVAL_MS = 2000;
const SECONDS_PER_MINUTE = 60;
const VERIFY_REPLAYS = 3;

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

const benchmark = await readBenchmark(options.fixture);
const runs = Number(options.runs);
if (!Number.isSafeInteger(runs) || runs < 1) throw Error('Use a positive integer for --runs');
const file =
  options.out ?? path.join(import.meta.dirname, 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
await mkdir(path.dirname(file), { recursive: true });
await evaluate(model);

async function evaluate(modelRef: string) {
  await using cleanup = new AsyncDisposableStack();
  const dataDir = await mkdtemp(path.join(tmpdir(), 'probe-eval-'));
  cleanup.defer(() => rm(dataDir, { recursive: true, force: true }));
  const engine = await startEngineProcess(dataDir);
  cleanup.defer(engine.stop);
  // Only this temporary data folder may reach public addresses. The default of Probe stays "local only".
  if (benchmark.isPublic) await engine.rpc('settings.update', { patch: { localOnly: false } });
  const identify = options.clean ? null : await benchmark.startAttribution(engine.rpc, cleanup);
  const rows = [];
  const temporary = file + '.' + process.pid + '.tmp';
  cleanup.defer(() => rm(temporary, { force: true }));
  for (let run = 1; run <= runs; run++) {
    const row = await evaluateRun(run, modelRef, engine.rpc, identify);
    rows.push(row);
    await writeFile(temporary, JSON.stringify(rows, null, 2) + '\n');
    await rename(temporary, file);
    console.log(JSON.stringify(row, null, 2));
    console.log('Saved ' + file);
  }
}

type Identify = Awaited<ReturnType<Benchmark['startAttribution']>>;

async function evaluateRun(run: number, modelRef: string, rpc: CallRpc, identify: Identify | null) {
  const { clean } = options;
  await using cleanup = new AsyncDisposableStack();
  const app = await benchmark.open(clean);
  cleanup.defer(() => app.close());
  const startedAt = Date.now();
  await rpc('settings.update', { patch: { verifyReplays: VERIFY_REPLAYS } });
  const { id } = await launchSession(rpc, app.url, modelRef);
  const session = await waitForResult(rpc, id);
  await saveSession(run, session);

  const scoredFindings = await Promise.all(
    session.findings.map(async (finding): Promise<ScoredFinding> => {
      if (!identify || finding.verification !== 'Verified') return { finding };
      return { finding, attribution: await identify(finding) };
    }),
  );
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  const limitSeconds = Number(options.minutes) * SECONDS_PER_MINUTE;
  return scoreRun(session, scoredFindings, { benchmark, run, model: modelRef, clean, seconds, limitSeconds });
}

/** Everything the run recorded, to look into it later: the data folder of the engine is removed. */
async function saveSession(run: number, session: SessionDetail) {
  const folder = file.replace(/\.json$/, '') + '-sessions';
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `run-${run}.json`), JSON.stringify(session));
  await writeFile(path.join(folder, `run-${run}-steps.txt`), describeSteps(session));
}

function launchSession(rpc: CallRpc, targetUrl: string, modelRef: string) {
  return rpc('session.launch', {
    target: isElectronAddress(targetUrl)
      ? { mode: 'electron', path: toAppPath(targetUrl) }
      : { mode: 'url', url: targetUrl },
    instructions: benchmark.instructions,
    blockedPaths: benchmark.blockedPaths,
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
