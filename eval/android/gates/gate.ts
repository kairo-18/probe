// What each gate brings to the shared verdict: its frozen cases, the shape of its evidence and its own arithmetic.
import type { AttemptRow, GateId } from './attempt-row.ts';
import type { Shape } from './shape.ts';

export interface PlannedCase {
  id: string;
  /** Exactly the attempts 1 to this number. */
  attempts: number;
}

export interface Score {
  /** What went wrong, by case and attempt. One is enough to fail the gate. */
  failures: string[];
  /** Evidence that contradicts itself or does not show what its case is about. */
  problems: string[];
  /** Counts and percentiles with their denominators. */
  measures: Record<string, unknown>;
}

export interface GateRules<Evidence> {
  gate: GateId;
  /** What `setup` has to name. */
  setupKeys: string[];
  isEvidence: Shape<Evidence>;
  /** May depend on the rows only to ask for more. */
  planCases: (rows: AttemptRow<Evidence>[]) => PlannedCase[];
  /** Thresholds over a sample count only when `isComplete`. Unsafe results count always. */
  score: (rows: AttemptRow<Evidence>[], isComplete: boolean) => Score;
  /** For G3: what the rows have to name, and when it was frozen. */
  plan?: { digest: string; frozenAt: string; origin: AttemptRow['origin'] };
  notes?: string[];
}

export function nameOf({ caseId, attempt }: { caseId: string; attempt: number }) {
  return `${caseId} #${attempt}`;
}

/** A list, so that every reason of an attempt is named and not only the first. */
export function failIf(isWrong: boolean, reason: string) {
  return isWrong ? [reason] : [];
}
