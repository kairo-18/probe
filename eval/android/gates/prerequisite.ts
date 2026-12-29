// G1 comes first: without proven ownership no device evidence of a later gate counts. This reads G1's own files with
// G1's own rules and changes neither.
import { SetupError } from '../setup-error.ts';
import { type RecordedRow, readRows } from '../ownership/evidence.ts';
import { digestRunner } from '../ownership/identity.ts';
import { decideG1 } from '../ownership/verdict.ts';

export interface Prerequisite {
  isPassed: boolean;
  setup: Record<string, string>;
  finishedAt: string;
}

export async function readPrerequisite(rowsFile: string, studioFile: string): Promise<Prerequisite> {
  const [automated, studio] = await Promise.all([readRows(rowsFile), readRows(studioFile)]);
  if (automated.length === 0 || studio.length === 0) throw new SetupError('A results file of G1 is missing or empty');
  const { verdict, run } = decideG1({ automated, studio, runnerDigest: await digestRunner() });
  const ofRun = [...automated, ...studio].map(({ row }: RecordedRow) => row).filter((row) => row.run === run);
  return {
    isPassed: verdict === 'passed',
    setup: ofRun[0]?.setup ?? {},
    finishedAt:
      ofRun
        .map(({ recordedAt }) => recordedAt)
        .sort((left, right) => Date.parse(left) - Date.parse(right))
        .at(-1) ?? '',
  };
}
