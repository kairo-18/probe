// Ties a Studio check to one automated run before anything starts. A check that belongs to no run proves nothing.
import { SetupError } from '../setup-error.ts';
import { PENDING } from './cases.ts';
import type { G1Row, RecordedRow } from './evidence.ts';
import { decideG1, digestRun } from './verdict.ts';

interface Present {
  /** Host and tools of Probe's side, as they are now. */
  setup: Record<string, string>;
  probeRevision: string;
  runnerDigest: string;
}

export type BoundRow = Pick<G1Row, 'run' | 'attempt' | 'setup' | 'probeRevision' | 'runnerDigest' | 'automatedRun'>;

/** Only the latest run, with every automated case passed, made by this very code on this very setup. */
export function bindToRun(
  { automated, studio }: { automated: RecordedRow[]; studio: RecordedRow[] },
  caseId: string,
  present: Present,
): BoundRow {
  const { run, verdict, problems, blockers, pending } = decideG1({ automated, studio, ...present });
  const open = PENDING.map(({ id }) => id).filter((id) => pending.includes(id));
  if (verdict !== 'pending' || problems.length + blockers.length > 0 || open.length !== pending.length) {
    throw new SetupError(`Run ${run} is not a complete automated run of this runner. Use evaluate.ts to see why`);
  }
  if (!open.includes(caseId)) throw new SetupError(`Run ${run} already has a result for ${caseId}. Make a new run`);
  const { row } = automated.find((recorded) => recorded.row.run === run)!;
  const isSameSetup = Object.entries(present.setup).every(([key, value]) => row.setup[key] === value);
  if (!isSameSetup || row.probeRevision !== present.probeRevision) {
    throw new SetupError(`Run ${run} was made with another commit, host or tools`);
  }
  const attempt = studio.filter((recorded) => recorded.row.caseId === caseId).length + 1;
  return { run, attempt, ...present, automatedRun: { run, digest: digestRun(automated, run) } };
}
