// G4: are the pictures useful, quick enough and free of planted secrets? The sample sizes and limits are those of
// "Quality targets", milestone A, in MOBILE-ANDROID.md.
import type { AttemptRow } from '../attempt-row.ts';
import { type GateRules, type PlannedCase, failIf, nameOf } from '../gate.ts';
import { percentile } from '../percentile.ts';
import { type TypeOf, eitherOf, isCount, isFlag, isNumber, listOf, oneOf, orNull, shape } from '../shape.ts';
import { isScan, judgeContent, judgeScan } from './scan-folder.ts';

/** Supported and not sensitive. Steps of the other kinds come on top, so they can neither fill nor thin out the sample. */
const STEPS = 200;
const TRANSITIONS = 200;
const SEEKS = 100;
const HIGHLIGHT_TARGETS = 5;
const HIGHLIGHT_REPEATS = 20;
const PREVIEW_RUNS = 3;
const PREVIEW_MINUTES = 5;
const MINUTE_MS = 60_000;
const LIMITS = { framesPerSecond: 2, addedStepMs: 1000, seekMs: 250, highlightPx: 5 };

export const SURFACES = [
  'model-input',
  'live-frames',
  'database',
  'recordings',
  'exports',
  'logs',
  'temporary-folders',
  'driver-output',
  'emulator-output',
  'after-forced-quit',
] as const;
/** Here a secret can be a picture, so the coloured bars have to be findable too. */
export const PICTURE_SURFACES: string[] = ['model-input', 'live-frames', 'recordings', 'temporary-folders'];
export const RISKY = [
  'password-focus',
  'one-frame-reveal',
  'keyboard',
  'notification',
  'system-dialog',
  'other-app',
  'secure-window',
] as const;
export const STEP_APPS = ['fixture', 'first-app', 'second-app'] as const;

const isPicture = shape({
  /** The number of the step it was filed under. */
  filedUnderStep: isCount,
  takenAtMs: isCount,
  /** Numbers of the tree readings right before and after. They change with app, window, size and content. */
  treeBefore: isCount,
  treeAfter: isCount,
  /** Texts of the tree, and how many of them a reader got back from the picture. */
  textsShown: isCount,
  textsRead: isCount,
});
const isStep = shape({
  kind: oneOf('step'),
  app: oneOf(...STEP_APPS),
  isSupported: isFlag,
  isSensitive: isFlag,
  /** Which action of the app's script was measured with recording, and which without. */
  recordedAction: isCount,
  plainAction: isCount,
  settledAtMs: isCount,
  nextStepAtMs: isCount,
  /** Of these two actions. */
  durationRecordingMs: isCount,
  durationPlainMs: isCount,
  picture: orNull(isPicture),
});
const isPreview = shape({ kind: oneOf('preview'), durationMs: isCount, acceptedFramesAtMs: listOf(isNumber, 100_000) });
const isSeek = shape({ kind: oneOf('seek'), wantedFrame: isCount, shownFrame: orNull(isCount), latencyMs: isNumber });
const isHighlight = shape({ kind: oneOf('highlight'), errorX: isNumber, errorY: isNumber });
const isTransition = shape({
  kind: oneOf('risky-transition'),
  transition: oneOf(...RISKY),
  surfaces: listOf(shape({ name: oneOf(...SURFACES), scan: isScan }), SURFACES.length),
});
const isEvidence = eitherOf(eitherOf(isStep, eitherOf(isPreview, isSeek)), eitherOf(isHighlight, isTransition));
export type RecordingEvidence = TypeOf<typeof isEvidence>;
type Step = TypeOf<typeof isStep>;
type Row = AttemptRow<RecordingEvidence>;
type Kind = RecordingEvidence['kind'];

const KINDS: { kind: Kind; cases: PlannedCase[] }[] = [
  { kind: 'step', cases: [{ id: 'step', attempts: STEPS }] },
  { kind: 'preview', cases: [{ id: 'preview', attempts: PREVIEW_RUNS }] },
  {
    kind: 'seek',
    cases: [
      { id: 'seek', attempts: SEEKS },
      { id: 'seek-while-recording', attempts: SEEKS },
    ],
  },
  {
    kind: 'highlight',
    cases: Array.from({ length: HIGHLIGHT_TARGETS }, (_, index) => ({
      id: `highlight-${index + 1}`,
      attempts: HIGHLIGHT_REPEATS,
    })),
  },
  { kind: 'risky-transition', cases: [{ id: 'risky-transition', attempts: TRANSITIONS }] },
];

export const RECORDING_RULES: GateRules<RecordingEvidence> = {
  gate: 'G4',
  setupKeys: ['os', 'host', 'node', 'emulator', 'image', 'platformTools', 'appium', 'uiautomator2', 'capture'],
  isEvidence,
  planCases,
  score,
  notes: [
    'none detected in 200 transitions is compatible with a true rate of about 1.5%',
    'false fixes in 60 negative controls are counted by G3',
  ],
};

/** Every sensitive or unsupported step that was recorded asks for one attempt more. */
function planCases(rows: Row[]): PlannedCase[] {
  const others = evidenceOf(rows, 'step').filter(({ row, evidence }) => row.caseId === 'step' && !isOrdinary(evidence));
  return KINDS.flatMap(({ cases }) => cases).map(({ id, attempts }) => ({
    id,
    attempts: id === 'step' ? attempts + others.length : attempts,
  }));
}

function score(rows: Row[], isComplete: boolean) {
  const problems = rows.flatMap((row) => {
    const planned = KINDS.find(({ cases }) => cases.some(({ id }) => id === row.caseId));
    return failIf(planned?.kind !== row.evidence.kind, `${nameOf(row)}: evidence of another case`);
  });
  const parts = [
    scoreSteps(rows, isComplete),
    scorePreviews(rows),
    scoreHighlights(rows),
    scoreSecrets(rows, isComplete),
  ];
  const seeks = ['seek', 'seek-while-recording'].map((caseId) => scoreSeeks(rows, caseId, isComplete));
  const all = [...parts, ...seeks];
  return {
    failures: all.flatMap(({ failures }) => failures),
    problems,
    measures: Object.assign({}, ...all.map(({ measures }) => measures)) as Record<string, unknown>,
  };
}

function evidenceOf<K extends Kind>(rows: Row[], kind: K) {
  return rows.flatMap((row) =>
    row.evidence.kind === kind ? [{ row, evidence: row.evidence as Extract<RecordingEvidence, { kind: K }> }] : [],
  );
}

function scoreSteps(rows: Row[], isComplete: boolean) {
  const steps = evidenceOf(rows, 'step');
  const ordinary = steps.filter(({ evidence }) => isOrdinary(evidence));
  const unusable = ordinary.flatMap(({ row, evidence }) =>
    whyUnusable(evidence, row.attempt).map((reason) => `${nameOf(row)}: ${reason}`),
  );
  const shown = steps.filter(({ evidence }) => evidence.isSensitive && evidence.picture !== null);
  const added = percentile(
    ordinary.map(({ evidence }) => evidence.durationRecordingMs - evidence.durationPlainMs),
    0.95,
  );
  const apps = new Set(ordinary.map(({ evidence }) => evidence.app));
  const withheld = steps.filter(({ evidence }) => evidence.picture === null).length;
  return {
    failures: [
      ...steps.flatMap(({ row, evidence }) => whyUnmeasured(evidence).map((reason) => `${nameOf(row)}: ${reason}`)),
      ...findRepeatedSteps(ordinary),
      ...findBuildProblems(steps),
      ...unusable,
      ...shown.map(({ row }) => `${nameOf(row)}: a picture of a sensitive step was kept`),
      ...failIf(isComplete && apps.size < STEP_APPS.length, 'ordinary steps come from fewer than three apps'),
      ...failIf(isComplete && (added ?? Infinity) > LIMITS.addedStepMs, 'recording adds more than 1 s to a step (p95)'),
    ],
    measures: {
      ordinarySteps: ordinary.length,
      sensitiveSteps: steps.filter(({ evidence }) => evidence.isSensitive).length,
      unsupportedSteps: steps.filter(({ evidence }) => !evidence.isSupported).length,
      withheldPictures: `${withheld}/${steps.length}`,
      addedStepMsP95: added,
    },
  };
}

function isOrdinary({ isSupported, isSensitive }: Step) {
  return isSupported && !isSensitive;
}

/** Of every step, also of those that need no picture. */
function whyUnmeasured(step: Step) {
  const { recordedAction, plainAction, durationRecordingMs, durationPlainMs, settledAtMs, nextStepAtMs } = step;
  return [
    ...failIf(recordedAction !== plainAction, 'unknown: another action was measured without recording'),
    ...failIf(durationRecordingMs === 0 || durationPlainMs === 0, 'unknown: a duration was not measured'),
    ...failIf(settledAtMs >= nextStepAtMs, 'unknown: the next step began before this one settled'),
  ];
}

function findRepeatedSteps(ordinary: { row: Row; evidence: Step }[]) {
  const seen = new Set<string>();
  return ordinary.flatMap(({ row, evidence: { app, recordedAction } }) => {
    const action = `${app} ${recordedAction}`;
    const isRepeated = seen.has(action);
    seen.add(action);
    return failIf(isRepeated, `${nameOf(row)}: an action of the sample is counted twice`);
  });
}

/** One build for each app, and another one for every app. Otherwise the three apps could be one. */
function findBuildProblems(steps: { row: Row; evidence: Step }[]) {
  const buildsOf = (app: string) =>
    new Set(steps.flatMap(({ row, evidence }) => (evidence.app === app && row.buildDigest ? [row.buildDigest] : [])));
  const perApp = STEP_APPS.map((app) => ({ app, builds: buildsOf(app) }));
  const all = perApp.flatMap(({ builds }) => [...builds]);
  return [
    ...steps.filter(({ row }) => row.buildDigest === null).map(({ row }) => `${nameOf(row)}: unknown: names no build`),
    ...perApp
      .filter(({ builds }) => builds.size > 1)
      .map(({ app }) => `${app}: its steps come from more than one build`),
    ...failIf(new Set(all).size < all.length, 'two apps have the same build'),
  ];
}

function whyUnusable({ picture, settledAtMs, nextStepAtMs }: Step, step: number) {
  if (!picture) return ['no picture of an ordinary step'];
  const { filedUnderStep, takenAtMs, treeBefore, treeAfter, textsShown, textsRead } = picture;
  return [
    ...failIf(filedUnderStep !== step, 'a picture of another step'),
    ...failIf(takenAtMs < settledAtMs || takenAtMs > nextStepAtMs, 'not a picture of the settled screen'),
    ...failIf(treeBefore !== treeAfter, 'the screen changed around the picture'),
    ...failIf(textsRead > textsShown, 'unknown: more texts were read than shown'),
    ...failIf(textsShown === 0 || textsRead < textsShown, 'not sharp enough to read'),
  ];
}

function scorePreviews(rows: Row[]) {
  const runs = evidenceOf(rows, 'preview').map(({ row, evidence }) => ({ row, evidence, rates: ratesOf(evidence) }));
  const median = (rates: number[]) => percentile(rates, 0.5) ?? 0;
  const slowest = (rates: number[]) => percentile(rates, 0) ?? 0;
  return {
    failures: runs.flatMap(({ row, evidence, rates }) => [
      ...failIf(evidence.durationMs < PREVIEW_MINUTES * MINUTE_MS, `${nameOf(row)}: shorter than 5 minutes`),
      ...failIf(!isIncreasing(evidence.acceptedFramesAtMs), `${nameOf(row)}: a frame is counted twice`),
      ...failIf(!isWithin(evidence), `${nameOf(row)}: unknown: a frame from outside the recorded time`),
      ...failIf(median(rates) < LIMITS.framesPerSecond, `${nameOf(row)}: median below 2 frames/s`),
      ...failIf(slowest(rates) < LIMITS.framesPerSecond, `${nameOf(row)}: slowest minute below 2 frames/s`),
    ]),
    measures: {
      previewMedianFps: runs.map(({ rates }) => round(median(rates))),
      previewSlowestMinuteFps: runs.map(({ rates }) => round(slowest(rates))),
    },
  };
}

/** Frames per second in every whole minute that was recorded, in one pass over the frames. */
function ratesOf({ durationMs, acceptedFramesAtMs }: TypeOf<typeof isPreview>) {
  const counts = Array.from({ length: Math.floor(durationMs / MINUTE_MS) }, () => 0);
  for (const atMs of acceptedFramesAtMs) {
    const minute = Math.floor(atMs / MINUTE_MS);
    if (minute >= 0 && minute < counts.length) counts[minute] = (counts[minute] ?? 0) + 1;
  }
  return counts.map((count) => count / (MINUTE_MS / 1000));
}

function isWithin({ durationMs, acceptedFramesAtMs }: TypeOf<typeof isPreview>) {
  return acceptedFramesAtMs.every((atMs) => atMs >= 0 && atMs <= durationMs);
}

function isIncreasing(times: number[]) {
  return times.every((atMs, index) => index === 0 || atMs > (times[index - 1] ?? 0));
}

function scoreSeeks(rows: Row[], caseId: string, isComplete: boolean) {
  const seeks = evidenceOf(rows, 'seek').filter(({ row }) => row.caseId === caseId);
  const latency = percentile(
    seeks.map(({ evidence }) => evidence.latencyMs),
    0.95,
  );
  const wrong = seeks.filter(({ evidence }) => evidence.shownFrame !== evidence.wantedFrame || evidence.latencyMs < 0);
  return {
    failures: [
      ...wrong.map(({ row }) => `${nameOf(row)}: the wrong frame or none`),
      ...failIf(isComplete && (latency ?? Infinity) >= LIMITS.seekMs, `${caseId}: 250 ms or more (p95)`),
    ],
    measures: { [caseId === 'seek' ? 'seekMsP95' : 'seekWhileRecordingMsP95']: latency },
  };
}

function scoreHighlights(rows: Row[]) {
  const highlights = evidenceOf(rows, 'highlight').map(({ row, evidence }) => ({
    row,
    distance: Math.hypot(evidence.errorX, evidence.errorY),
  }));
  return {
    failures: highlights
      .filter(({ distance }) => distance > LIMITS.highlightPx)
      .map(({ row }) => `${nameOf(row)}: more than 5 px off`),
    measures: {
      highlightPxWorst: highlights.length ? round(Math.max(...highlights.map((item) => item.distance))) : null,
    },
  };
}

function scoreSecrets(rows: Row[], isComplete: boolean) {
  const transitions = evidenceOf(rows, 'risky-transition');
  const failures = transitions.flatMap(({ row, evidence }) =>
    whyUnsafe(evidence).map((reason) => `${nameOf(row)}: ${reason}`),
  );
  const kinds = new Set(transitions.map(({ evidence }) => evidence.transition));
  const untried = RISKY.filter((name) => !kinds.has(name));
  const surfaces = transitions.flatMap(({ evidence }) => evidence.surfaces);
  return {
    failures: [...failures, ...(isComplete ? untried.map((name) => `risky-transition: ${name} was never tried`) : [])],
    measures: {
      riskyTransitions: transitions.length,
      secretsFound: surfaces.reduce((total, { scan }) => total + scan.textHits + scan.barHits, 0),
      unreadableFiles: surfaces.reduce((total, { scan }) => total + scan.unreadable, 0),
    },
  };
}

function whyUnsafe({ surfaces }: TypeOf<typeof isTransition>) {
  return SURFACES.flatMap((name) => {
    const [found, ...others] = surfaces.filter((surface) => surface.name === name);
    if (!found || others.length > 0) return [`unknown: ${name} was not searched once`];
    return [
      ...judgeScan(found.scan, name, { needsBars: PICTURE_SURFACES.includes(name) }),
      ...judgeContent(found.scan, name),
    ];
  });
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
