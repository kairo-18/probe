// Records the finished sessions that every new profile of the copy starts with.
//   node eval/self-test/record-sessions.ts <data folder>
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LaunchInput } from '../../packages/contract/src/index.ts';
import { startEngine } from '../../packages/engine/src/engine/start-engine.ts';
import { SCRIPTED_MODEL_REF } from '../../packages/engine/src/testing/scripted-harness.ts';
import { copyEngineOptions } from './copy-options.ts';
import { SAMPLE_ORIGIN } from './sample-site.ts';

const RUNS: Pick<LaunchInput, 'instructions' | 'testers' | 'strategies'>[] = [
  { instructions: 'Read the help and the timetable', testers: 1, strategies: ['responsive'] },
  {
    instructions: 'Book a crossing and look up a booking',
    testers: 3,
    strategies: ['exploratory', 'edge-cases', 'responsive'],
  },
];

const engine = await startEngine({ dataDir: process.argv[2] ?? '', ...(await copyEngineOptions(randomBytes(32))) });
await engine.rpc('settings.update', { patch: { harness: 'pi', modelRef: SCRIPTED_MODEL_REF } });
const project = await engine.rpc('project.create', {
  name: 'Skerry ferries',
  path: null,
  startCommand: null,
  url: SAMPLE_ORIGIN,
});
for (const run of RUNS) await record(run);
await engine.close();
process.exit(0);

async function record(run: (typeof RUNS)[number]) {
  const { id } = await engine.rpc('session.launch', {
    ...run,
    target: { mode: 'project', projectId: project.id },
    viewports: ['desktop', 'phone'],
    modelRef: SCRIPTED_MODEL_REF,
    budgetUsd: 5,
    maxTokens: null,
    maxMinutes: 10,
  });
  for (;;) {
    await sleep(300);
    const { endedAt, findings, testers } = await engine.rpc('session.get', { id });
    if (!endedAt || findings.some((finding) => finding.verification === 'Verifying')) continue;
    const unverified = findings.filter((finding) => finding.verification !== 'Verified');
    const failed = testers.filter((tester) => tester.status !== 'done');
    if (unverified.length || failed.length)
      throw Error(
        'The scripted run failed: ' + JSON.stringify([failed, unverified.map((finding) => finding.verificationNote)]),
      );
    return;
  }
}
