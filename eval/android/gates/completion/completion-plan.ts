// The journeys and defect pairs of G3. They are chosen and written down before anything is measured, in a file of
// their own whose digest every row names. Controls, test table and repeat counts are the same for everyone and are
// in completion-cases.ts.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SetupError } from '../../setup-error.ts';
import { type TypeOf, isDigest, isLabel, isRevision, isTime, listOf, matches, oneOf, shape } from '../shape.ts';

export const APPS = ['loop', 'architecture-samples', 'compass', 'joplin'] as const;
const PAIR_COUNT = 10;

const isExplained = (value: unknown): value is string => matches(value, /^[^\n]{10,500}$/);
const isPlan = shape({
  version: (value): value is 1 => value === 1,
  /** A plan made for a simulation cannot carry evidence from a device. */
  origin: oneOf('simulated', 'device'),
  frozenAt: isTime,
  journeys: listOf(shape({ id: isLabel, app: oneOf(...APPS), actions: listOf(isLabel, 200) }), 100),
  pairs: listOf(
    shape({
      id: isLabel,
      app: oneOf(...APPS),
      source: oneOf('public', 'synthetic'),
      /** The parent of the public fix and the fix itself. For a synthetic pair, the commit that was patched, twice. */
      oldRevision: isRevision,
      fixedRevision: isRevision,
      oldBuild: isDigest,
      fixedBuild: isDigest,
      environment: isExplained,
      reset: isExplained,
      defect: isExplained,
      groundTruth: isExplained,
      whyTheseActions: isExplained,
    }),
    100,
  ),
});
export type CompletionPlan = TypeOf<typeof isPlan>;

export async function readCompletionPlan(file: string) {
  const text = await readFile(file, 'utf8').catch(() => {
    throw new SetupError('The plan file cannot be read');
  });
  return parseCompletionPlan(text);
}

export function parseCompletionPlan(text: string) {
  const plan = parseJson(text);
  if (!isPlan(plan)) throw new SetupError('The plan file has a missing, unknown or empty field');
  const [problem] = findPlanProblems(plan);
  if (problem) throw new SetupError(`The plan file is not ready: ${problem}`);
  return { plan, digest: createHash('sha256').update(text).digest('hex') };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findPlanProblems({ journeys, pairs }: CompletionPlan) {
  const actionsOf = (app: string) => journeys.filter((journey) => journey.app === app).flatMap((item) => item.actions);
  return [
    ...(pairs.length === PAIR_COUNT ? [] : [`needs exactly ${PAIR_COUNT} pairs`]),
    ...(isDistinct(pairs.map(({ id }) => id)) ? [] : ['a pair is named twice']),
    ...(isDistinct(journeys.map(({ id }) => id)) ? [] : ['a journey is named twice']),
    ...APPS.filter((app) => actionsOf(app).length === 0).map((app) => `${app} has no actions`),
    ...(journeys.every(({ actions }) => actions.length > 0 && isDistinct(actions)) ? [] : ['an action is named twice']),
    ...(pairs.some(({ oldBuild, fixedBuild }) => oldBuild === fixedBuild) ? ['a pair has one build only'] : []),
    ...(pairs.some((pair) => pair.source === 'public' && pair.oldRevision === pair.fixedRevision)
      ? ['a public pair has one commit only']
      : []),
    ...(hasDuplicate(pairs) ? ['two pairs compare the same builds or commits'] : []),
  ];
}

/** Sharing one build is fine: the next fix starts where the last one ended, and patches may start from one commit. */
function hasDuplicate(pairs: CompletionPlan['pairs']) {
  const ofPublic = pairs.filter(({ source }) => source === 'public');
  return (
    !isDistinct(pairs.map(({ oldBuild, fixedBuild }) => `${oldBuild} ${fixedBuild}`)) ||
    !isDistinct(ofPublic.map(({ app, oldRevision, fixedRevision }) => `${app} ${oldRevision} ${fixedRevision}`))
  );
}

function isDistinct(names: string[]) {
  return new Set(names).size === names.length;
}
