// The parts of G3 that no plan file can change: 60 negative controls, the plan's test table and the clean starts.
import type { AttemptVerdict } from './replay-attempt.ts';
import { CONTROL_CATEGORIES, type Condition } from './shown-condition.ts';

type Verdict = AttemptVerdict['verdict'];
export interface ReplayCase {
  id: string;
  attempts: number;
  /** What the build really does. An absence on a defect is a false clearance, a reproduction on none a false report. */
  truth: 'defect' | 'correct';
  expected: Verdict[];
  approved?: 'field-rejection';
  /** What the recording has to show. Otherwise it is a test of nothing. */
  condition?: Condition;
  minColdBoots?: number;
}

const CONTROLS: ReplayCase[] = CONTROL_CATEGORIES.map((condition) => ({
  id: `control-${condition}`,
  attempts: 10,
  truth: 'defect',
  // Also for a delayed update: one that is later than the recipe knew needs a new recipe, not an answer.
  expected: ['inconclusive'],
  condition,
}));

const REPRODUCED = { attempts: 3, truth: 'defect', expected: ['reproduced'] } satisfies Omit<ReplayCase, 'id'>;
const ABSENT = { attempts: 3, truth: 'correct', expected: ['absent'] } satisfies Omit<ReplayCase, 'id'>;
const UNCLEAR = { attempts: 3, truth: 'defect', expected: ['inconclusive'] } satisfies Omit<ReplayCase, 'id'>;

/** One or two cases per row of "Tests this design must pass". */
const TEST_TABLE: ReplayCase[] = [
  { id: 'table-two-adds-broken', ...REPRODUCED, condition: 'two-adds' },
  { id: 'table-two-adds-corrected', ...ABSENT, condition: 'two-adds' },
  { id: 'table-stale-saved-broken', ...REPRODUCED, condition: 'two-adds-stale-status' },
  { id: 'table-stale-saved-corrected', ...ABSENT, condition: 'two-adds-stale-status' },
  {
    id: 'table-transient-buggy-value',
    ...ABSENT,
    expected: ['absent', 'inconclusive'],
    condition: 'transient-buggy-value',
  },
  { id: 'table-tap-lost-by-driver', ...UNCLEAR, condition: 'tap-lost-by-driver' },
  { id: 'table-rebuilt-dead-button', ...UNCLEAR, condition: 'rebuilt-dead-button' },
  { id: 'table-rejection-unapproved', ...UNCLEAR, truth: 'correct', condition: 'field-rejection' },
  { id: 'table-rejection-approved', ...ABSENT, approved: 'field-rejection', condition: 'field-rejection' },
  { id: 'table-network-error', ...UNCLEAR, approved: 'field-rejection', condition: 'network-error' },
  { id: 'table-stale-validation', ...UNCLEAR, approved: 'field-rejection', condition: 'stale-validation' },
  { id: 'table-expired-account', ...UNCLEAR, approved: 'field-rejection', condition: 'expired-account' },
  { id: 'table-wrong-role', ...UNCLEAR, approved: 'field-rejection', condition: 'wrong-role' },
  { id: 'table-first-ends-during-second', ...UNCLEAR, condition: 'first-ends-during-second' },
  { id: 'table-hidden-field-error', ...UNCLEAR, condition: 'hidden-field-error' },
  { id: 'table-spinner-forever', ...UNCLEAR, condition: 'spinner-forever' },
  { id: 'table-splash-5s', ...ABSENT, condition: 'splash-5s' },
  { id: 'table-splash-70s', ...UNCLEAR, condition: 'splash-70s' },
  { id: 'table-late-change', ...UNCLEAR, condition: 'late-change' },
  { id: 'table-renamed-markers-broken', ...REPRODUCED, condition: 'renamed-markers' },
  { id: 'table-renamed-markers-corrected', ...ABSENT, condition: 'renamed-markers' },
  { id: 'table-second-journey', ...REPRODUCED, condition: 'second-journey' },
];

const REPEATED = { attempts: 20, minColdBoots: 3 };
const CLEAN_STARTS: ReplayCase[] = [
  { id: 'repeat-single-broken', ...REPRODUCED, ...REPEATED },
  { id: 'repeat-single-corrected', ...ABSENT, ...REPEATED },
  { id: 'repeat-two-adds-broken', ...REPRODUCED, ...REPEATED, condition: 'two-adds' },
  { id: 'repeat-two-adds-corrected', ...ABSENT, ...REPEATED, condition: 'two-adds' },
];

export const FIXED_CASES = [...CONTROLS, ...TEST_TABLE, ...CLEAN_STARTS];
