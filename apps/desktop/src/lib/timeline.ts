import type { Finding, ProbeEvent, SteerNote } from '@probe/contract';

export type TimelineRow =
  | { key: string; type: 'step'; step: ProbeEvent }
  | { key: string; type: 'bug'; finding: Finding }
  | { key: string; type: 'note'; note: SteerNote };

/** Steps with the bugs found at them, and the user's messages after the step they were sent at. */
export function buildTimeline(
  steps: readonly ProbeEvent[],
  findings: ReadonlyMap<string, Finding>,
  steers: readonly SteerNote[],
  filter: 'all' | ProbeEvent['kind'],
): TimelineRow[] {
  const lastStep = steps.length - 1;
  const notesByStep = Map.groupBy(steers, (note) => Math.max(0, Math.min(lastStep, note.k)));
  const noteRowsAt = (stepNumber: number): TimelineRow[] =>
    (notesByStep.get(stepNumber) ?? []).map((note) => ({ key: note.id, type: 'note', note }));

  if (!steps.length) return noteRowsAt(0);
  return steps.flatMap((step, stepNumber) => {
    const isShown = filter === 'all' || step.kind === filter;
    return [...(isShown ? stepRows(step, findings) : []), ...noteRowsAt(stepNumber)];
  });
}

function stepRows(step: ProbeEvent, findings: ReadonlyMap<string, Finding>): TimelineRow[] {
  const finding = step.findingId ? findings.get(step.findingId) : undefined;
  const stepRow: TimelineRow = { key: step.id, type: 'step', step };
  return finding ? [stepRow, { key: finding.id, type: 'bug', finding }] : [stepRow];
}
