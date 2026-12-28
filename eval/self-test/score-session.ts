// Scores a saved run of the probe fixture again, or one whose scoring was interrupted. No model is used.
//   node eval/self-test/score-session.ts <run-n.json> <out.json> --run n
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Finding, SessionDetail } from '../../packages/contract/src/index.ts';
import { ElectronApps } from '../../packages/engine/src/electron/electron-apps.ts';
import { verifyByReplay } from '../../packages/engine/src/findings/replay-verification.ts';
import type { CallRpc } from '../engine-client.ts';
import { scoreRun, type ScoredFinding } from '../scoring.ts';
import { createProbeBenchmark } from './probe-benchmark.ts';

const { values, positionals } = parseArgs({ options: { run: { type: 'string' } }, allowPositionals: true });
const [sessionFile = '', outFile = ''] = positionals;
const session = JSON.parse(readFileSync(sessionFile, 'utf8')) as SessionDetail;
const benchmark = await createProbeBenchmark();
const apps = new ElectronApps();
await using cleanup = new AsyncDisposableStack();
cleanup.defer(() => apps.close());

const identify = await benchmark.startAttribution(callReplaysOnly as CallRpc, cleanup);
const scoredFindings: ScoredFinding[] = [];
for (const finding of session.findings)
  scoredFindings.push(
    finding.verification === 'Verified' ? { finding, attribution: await identify(finding) } : { finding },
  );
const seconds = Math.round((session.endedAt! - session.createdAt) / 1000);
const conditions = { benchmark, run: Number(values.run ?? 1), model: session.modelRef, clean: false, seconds };
const row = scoreRun(session, scoredFindings, { ...conditions, limitSeconds: session.maxMinutes * 60 });
writeFileSync(outFile, JSON.stringify([row], null, 2) + '\n');
console.log(row.found, row.findings.map(({ label, bug }) => `${label} ${bug ?? '-'}`).join(', '));

/** The attribution replays findings and changes one setting. There is no engine here, so the replays run directly. */
async function callReplaysOnly(method: string, params: { id: string; url: string }) {
  if (method !== 'finding.verify') return null;
  const original = session.findings.find(({ id }) => id === params.id)!;
  const finding: Finding = structuredClone({ ...original, replays: { planned: 1, completed: 0, reproduced: 0 } });
  return verifyByReplay((options) => apps.open(options), {
    finding,
    actions: finding.repro.actions,
    targetUrl: params.url,
    localOnly: true,
    instructions: session.instructions,
    onProgress: () => {},
    signal: new AbortController().signal,
  });
}
