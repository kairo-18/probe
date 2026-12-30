import type {
  AndroidAction,
  AndroidJourney,
  AndroidLaunchInput,
  Finding,
  ModelInfo,
  Project,
  SessionSummary,
  SignInUser,
} from '@probe/contract';
import { isMetered } from './format.ts';
import { type FormProblem, maskedTextError } from './plan.ts';

const URL_START = 'android://';
/** The engine's name for a run that follows written steps instead of a model. */
const JOURNEY_MODEL_REF = 'android:journey';

export const isAndroidUrl = (url: string): boolean => url.startsWith(URL_START);
export const isAndroidSession = (session: Pick<SessionSummary, 'android' | 'targetUrl'>): boolean =>
  !!session.android || isAndroidUrl(session.targetUrl);
/** The address also holds the signer, which says nothing to people. */
export const packageOf = (url: string): string => url.slice(URL_START.length).split('/')[0]!;
/** Nobody decides anything in such a run, so there is nobody to send a message to. */
export const followsWrittenSteps = (session: Pick<SessionSummary, 'modelRef'>): boolean =>
  session.modelRef === JOURNEY_MODEL_REF;

export interface AndroidUser {
  projectId: string;
  packageName: string;
  user: SignInUser;
}

/** Of every app: which one the chosen APK is, only the engine can tell. */
export const listAndroidUsers = (projects: Project[]): AndroidUser[] =>
  projects.flatMap(({ id: projectId, url, signIns }) =>
    signIns.filter(({ android }) => android).map((user) => ({ projectId, packageName: packageOf(url), user })),
  );

// ---------- form ----------
export const MAX_ACTIONS = 50;
export const MAX_TEXT_LENGTH = 300;
export const MAX_INSTRUCTIONS_LENGTH = 8000;

/** The ID keeps a row's fields and focus together when steps are moved. */
export interface JourneyStep {
  id: number;
  action: AndroidAction;
}

export interface AndroidFormValues {
  apk: string;
  /** As typed: ports with commas or spaces between them. */
  localPorts: string;
  /** Every public address. Not the local network. */
  hasInternet: boolean;
  /** Puts the data of the servers back. Empty = none. */
  resetCommand: string;
  /** ID of the saved user to test as. Null = signed out. */
  signInId: string | null;
  /** Written steps with an exact check, or a model that explores by itself. */
  approach: 'journey' | 'explore';
  instructions: string;
  steps: JourneyStep[];
  checkTarget: string;
  expectedText: string;
  maxMinutes: number;
}

export function apkError(apk: string): string {
  const path = apk.trim();
  if (!path) return 'Choose the APK of a development build.';
  if (!/^(\/|[a-z]:[\\/]|\\\\)/i.test(path)) return 'Enter the full path of the APK, from the top folder.';
  return path.endsWith('.apk') ? '' : 'Choose a file that ends in .apk.';
}

export const splitPorts = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

const MAX_PORTS = 5;

/** The engine knows which ports it cannot give away. */
function localPortsError(text: string): string {
  const isPort = (word: string) => /^\d{4,5}$/.test(word) && Number(word) >= 1024 && Number(word) <= 65_535;
  const ports = splitPorts(text);
  if (!ports.every(isPort)) return 'Enter ports from 1024 to 65535, such as 3000, 8081.';
  if (new Set(ports).size < ports.length) return 'Enter each port once.';
  return ports.length > MAX_PORTS ? `Enter up to ${MAX_PORTS} ports.` : '';
}

/** What a sign-in needs too: the app and its servers. */
export function androidAppProblem({ apk, localPorts }: AndroidFormValues): FormProblem | null {
  const apkMessage = apkError(apk);
  if (apkMessage) return { field: 'apk', message: apkMessage };
  const portsMessage = localPortsError(localPorts);
  return portsMessage ? { field: 'localPorts', message: portsMessage } : null;
}

/** One problem at a time, in the order the form reads. */
export function androidFormProblem(values: AndroidFormValues, model: ModelInfo | null): FormProblem | null {
  const appProblem = androidAppProblem(values);
  if (appProblem) return appProblem;
  return values.approach === 'journey' ? journeyProblem(values) : explorationProblem(values, model);
}

const canBeTyped = (text: string): boolean => /^[\x20-\x7e]+$/.test(text) && !!text.trim() && !text.includes('%s');
export const isIncomplete = ({ action }: JourneyStep): boolean =>
  ('target' in action && action.kind !== 'swipe' && !action.target.trim()) ||
  (action.kind === 'type' && !canBeTyped(action.text));

function describeIncomplete({ action }: JourneyStep, number: number): string {
  if (action.kind !== 'type')
    return `Say what step ${number} ${action.kind === 'hold' ? 'holds' : 'taps'}, or remove it.`;
  if (!action.target.trim()) return `Say which field step ${number} types into, or remove it.`;
  return `Enter what step ${number} types, in letters without accents, digits and signs.`;
}

function journeyProblem({ steps, checkTarget, expectedText }: AndroidFormValues): FormProblem | null {
  if (!steps.length) return { field: 'steps', message: 'Add at least one step.' };
  const badIndex = steps.findIndex(isIncomplete);
  if (badIndex >= 0) return { field: 'steps', message: describeIncomplete(steps[badIndex]!, badIndex + 1) };
  if (!checkTarget.trim()) return { field: 'check', message: 'Say which control to read after the last step.' };
  if (!expectedText.trim()) return { field: 'check', message: 'Enter the exact text that the control should show.' };
  return null;
}

function explorationProblem({ instructions }: AndroidFormValues, model: ModelInfo | null): FormProblem | null {
  const message = instructions.trim()
    ? maskedTextError(instructions)
    : 'Write what the tester should do, or start from a suggestion.';
  if (message) return { field: 'instructions', message };
  if (!model) return { field: 'model', message: 'Choose a model for the tester.' };
  return isMetered(model.billing) ? { field: 'model', message: METERED_MODEL_TEXT } : null;
}

/** The launch takes no budget, so a run that costs money could not be stopped at one. */
export const METERED_MODEL_TEXT =
  'Android runs have no budget limit yet. Choose a subscription, free or local model instead.';

/** Has either a journey or a model, never both. */
export function toAndroidLaunchInput(values: AndroidFormValues, model: ModelInfo | null): AndroidLaunchInput {
  const { apk, approach, hasInternet, instructions, maxMinutes, signInId } = values;
  const localPorts = splitPorts(values.localPorts).map(Number);
  const input = {
    apk: apk.trim(),
    maxMinutes,
    ...(localPorts.length ? { localPorts } : {}),
    ...(hasInternet ? { hasInternet } : {}),
    ...((localPorts.length || hasInternet) && values.resetCommand.trim()
      ? { resetCommand: values.resetCommand.trim() }
      : {}),
    ...(signInId ? { signInId } : {}),
  };
  if (approach === 'explore') return { ...input, instructions: instructions.trim(), modelRef: model?.ref ?? '' };
  const journey = toJourney(values);
  return { ...input, instructions: describeCheck(journey), journey };
}

function withCleanTarget(action: AndroidAction): AndroidAction {
  if (action.kind === 'back') return action;
  if (action.kind !== 'swipe') return { ...action, target: action.target.trim() };
  const { target, ...swipe } = action;
  return target?.trim() ? { ...swipe, target: target.trim() } : swipe;
}

/** The expected text is compared exactly, so its spaces stay. */
const toJourney = ({ steps, checkTarget, expectedText }: AndroidFormValues): AndroidJourney => ({
  actions: steps.map(({ action }) => withCleanTarget(action)),
  check: { target: checkTarget.trim(), expected: expectedText },
});

/** When a check names a text and expects that same text, it is about whether the text is there. */
export const describeExpectation = ({ check }: Pick<AndroidJourney, 'check'>): string =>
  check.target === check.expected
    ? `“${check.expected}” is on the screen`
    : `${check.target} shows “${check.expected}”`;

/** Becomes the name of the session. */
const describeCheck = (journey: AndroidJourney): string => `Check that ${describeExpectation(journey)}`;

// ---------- comparing builds ----------
export interface ComparisonSummary {
  title: string;
  explanation: string;
  color: string;
}

/** What replays on another build say. Only a complete set of replays counts as a verdict. */
export function summarizeComparison({ verification, replays, verificationNote }: Finding): ComparisonSummary {
  const note = verificationNote ?? '';
  if (verification === 'Verified') return { title: 'The bug still shows', explanation: note, color: 'var(--bug)' };
  if (verification === 'No longer reproduces')
    return {
      title: 'No longer reproduces',
      explanation: 'Every replay ran the original steps to the end on this build, and the bug did not show.',
      color: 'var(--success)',
    };
  if (verification === 'Not verified' && replays.reproduced)
    return { title: 'The bug shows in some replays', explanation: note, color: 'var(--warn)' };
  if (verification === 'Not verified')
    return {
      title: 'No verdict',
      explanation: note || 'The bug did not show, but it was never verified on the original build either.',
      color: 'var(--warn)',
    };
  return {
    title: 'No verdict',
    explanation: note || 'The replays could not run the original steps to the end.',
    color: 'var(--warn)',
  };
}
