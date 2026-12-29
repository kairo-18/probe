// One line per attempt for G2 to G6. A row says what was observed and never whether that is good: there is no field for
// a verdict. The gate's own rules work that out again on every evaluation.
import { readFile } from 'node:fs/promises';
import { SetupError } from '../setup-error.ts';
import { type TypeOf, type Shape, isCount, isDigest, isLabel, isTime, matches, oneOf, orNull, shape } from './shape.ts';

export const GATE_IDS = ['G2', 'G3', 'G4', 'G5', 'G6'] as const;
export type GateId = (typeof GATE_IDS)[number];

const isPositive = (value: unknown): value is number => isCount(value) && value > 0;

const isRowWithout = shape({
  gate: oneOf(...GATE_IDS),
  run: isPositive,
  caseId: isLabel,
  attempt: isPositive,
  recordedAt: isTime,
  /** `simulated` rows exercise the tools. They can never pass a gate. */
  origin: oneOf('simulated', 'device'),
  probeRevision: (value): value is string => matches(value, /^[\da-f]{40}(-dirty)?$/),
  /** SHA-256 over the code of this folder. */
  toolDigest: isDigest,
  /** SHA-256 of the program that observed. See reviewed-collectors.ts. */
  collectorDigest: isDigest,
  /** SHA-256 of the frozen plan file, for G3. */
  planDigest: orNull(isDigest),
  buildDigest: orNull(isDigest),
  setup: isSetup,
  evidence: (value): value is unknown => value !== undefined,
});

export type AttemptRow<Evidence = unknown> = Omit<TypeOf<typeof isRowWithout>, 'evidence'> & { evidence: Evidence };

/** Versions and models only. Slashes and @ are refused, so paths and addresses are too. */
function isSetup(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, text]) => matches(key, /^[a-zA-Z\d]{1,30}$/) && matches(text, /^[\w .+:;-]{1,80}$/),
  );
}

export async function readAttemptRows<Evidence>(file: string, gate: GateId, isEvidence: Shape<Evidence>) {
  const text = await readFile(file, 'utf8').catch(() => {
    throw new SetupError('The evidence file cannot be read');
  });
  return parseAttemptRows(text, gate, isEvidence);
}

/** One broken line makes the whole file worthless. The message never repeats the line. */
export function parseAttemptRows<Evidence>(text: string, gate: GateId, isEvidence: Shape<Evidence>) {
  if (text === '') throw new SetupError('The evidence file is empty');
  if (!text.endsWith('\n')) throw new SetupError('The evidence file is cut off');
  const lines = text.split('\n').slice(0, -1);
  return lines.map((line, index): AttemptRow<Evidence> => {
    const row = parseJson(line);
    if (!isRowWithout(row) || row.gate !== gate || !isEvidence(row.evidence)) {
      throw new SetupError(`Line ${index + 1} of the evidence file is not an attempt of ${gate}`);
    }
    return { ...row, evidence: row.evidence };
  });
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
