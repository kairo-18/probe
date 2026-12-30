import {
  TESTER_NAMES,
  VIEWPORTS,
  type Billing,
  type CustomTesterInput,
  type LaunchInput,
  type SessionTarget,
  type Strategy,
  type TesterPlan,
  type ViewportName,
} from '@probe/contract';
import { bareUrl, formatMoney, isMetered, formatTokens, plural } from './format.ts';

export const DEFAULT_ROLES: Record<Strategy, string> = {
  exploratory: 'First-time visitor',
  functional: 'Core journey',
  'edge-cases': 'Edge cases',
  responsive: 'Responsive',
};

export const defaultTesterName = (index: number): string => TESTER_NAMES[index] ?? `Tester ${index + 1}`;

/** Preview shown until the engine's own plan arrives, and in the mock. Rules: IMPLEMENTATION-GAPS 2.4. */
export function planTesters(
  strategies: readonly Strategy[],
  viewports: readonly ViewportName[],
  count: number,
  users: readonly string[] = [],
  customTesters?: readonly CustomTesterInput[],
): TesterPlan[] {
  const largeViewports = viewports.filter((viewport) => viewport !== 'phone');
  const smallestViewport = viewports.filter((viewport) => viewport !== 'desktop').at(-1) ?? viewports[0];
  const rotation = largeViewports.length ? largeViewports : viewports;
  const strategyCount = Math.max(1, strategies.length);
  return Array.from({ length: count }, (_, index) => {
    const custom = customTesters?.[index];
    const strategy = custom?.strategy ?? strategies[index % strategyCount] ?? 'exploratory';
    const round = Math.floor(index / strategyCount);
    const autoViewport =
      (strategy === 'responsive' ? smallestViewport : rotation[round % Math.max(1, rotation.length)]) ?? 'desktop';
    const viewport = custom?.viewport ?? autoViewport;
    const autoSignIn = users.length ? users[userForTester(index, strategyCount, users.length)] : undefined;
    const signInAs = custom?.signInAs !== undefined ? custom.signInAs || undefined : autoSignIn;
    const task = custom?.task?.trim() || undefined;
    return {
      name: custom?.name?.trim() || defaultTesterName(index),
      role: custom?.role?.trim() || DEFAULT_ROLES[strategy],
      strategy,
      viewport,
      ...VIEWPORTS[viewport],
      ...(signInAs ? { signInAs } : {}),
      ...(task ? { task } : {}),
    };
  });
}

/** Moves on by one when strategies and users would start over together, so that every user gets other strategies. */
function userForTester(index: number, strategyCount: number, userCount: number): number {
  let sharedTurn = Math.max(strategyCount, userCount);
  while (sharedTurn % strategyCount || sharedTurn % userCount) sharedTurn++;
  return (index + Math.floor(index / sharedTurn)) % userCount;
}

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

/** Mock of the engine's command line. */
export function planCommand(input: LaunchInput, target: string, modelRef: string, isDesktop = false): string {
  const { testers, budgetUsd, maxMinutes, maxTokens, strategies, viewports, signInAs, customTesters } = input;
  const tokenLimit = maxTokens ? ' --max-tokens ' + maxTokens : '';
  const targetPart = isDesktop ? '--electron ' + shellQuote(target) : shellQuote(target);
  return [
    'probe run ' + targetPart,
    `--testers ${testers} --budget ${budgetUsd} --max-minutes ${maxMinutes}${tokenLimit}`,
    '--strategy ' + (strategies.join(',') || 'none'),
    '--viewport ' + (viewports.join(',') || 'none'),
    ...(modelRef ? ['--model ' + shellQuote(modelRef)] : []),
    ...(signInAs?.length ? [`--as=${shellQuote(signInAs.join(','))}`] : []),
    ...(customTesters?.map((tester) => `--tester=${shellQuote(JSON.stringify(tester))}`) ?? []),
  ].join(' \\\n  ');
}

export interface PlannedUse {
  estimateUsd: number | null;
  /** null = no model is chosen. */
  billing: Billing | null;
  billingLabel: string;
  budgetUsd: number;
  maxMinutes: number;
  maxTokens?: number | null;
}

/** What a run will use, and when it stops. */
export function planSummary(use: PlannedUse): string {
  const { estimateUsd, billing, billingLabel, budgetUsd, maxMinutes, maxTokens } = use;
  const stopsAtBudget = `Stops at ${formatMoney(budgetUsd)} or ${maxMinutes} minutes, whichever comes first.`;
  const stopsWhen = maxTokens
    ? `at ${formatTokens(maxTokens)} or ${maxMinutes} minutes, whichever comes first.`
    : `after ${maxMinutes} minutes.`;
  switch (billing) {
    case null:
      return 'Choose a model to see what this run will use.';
    case 'free':
      return 'Uses a free model and stops ' + stopsWhen;
    case 'local':
      return 'Runs locally at no cost and stops ' + stopsWhen;
    case 'subscription':
      return `Counts toward your ${subscriptionName(billingLabel)}. Stops ${stopsWhen}`;
    case 'api':
      if (estimateUsd === null) return 'Billed per use. ' + stopsAtBudget;
      return `Likely to cost about ${formatMoney(estimateUsd)}. ${stopsAtBudget}`;
    case 'unknown':
      return 'Probe cannot tell how this model is billed. ' + stopsAtBudget;
  }
}

/** "Your ChatGPT plan" -> "ChatGPT plan", "OpenCode Go" -> "OpenCode Go subscription" */
const subscriptionName = (billingLabel: string): string =>
  /subscription|plan/i.test(billingLabel) ? billingLabel.replace(/^your /i, '') : billingLabel + ' subscription';

export interface FormValues {
  mode: SessionTarget['mode'];
  projectId: string;
  url: string;
  /** Of the desktop app to test. */
  appPath: string;
  newName: string;
  newPath: string;
  newStartCommand: string;
  instructions: string;
  strategies: Strategy[];
  viewports: ViewportName[];
  customTesters?: readonly { name?: string; task?: string }[] | null;
}

export type FormField =
  | 'target'
  | 'signIn'
  | 'instructions'
  | 'model'
  | 'strategies'
  | 'viewports'
  | 'testers'
  // Android only.
  | 'apk'
  | 'localPorts'
  | 'steps'
  | 'check';
export interface FormProblem {
  message: string;
  /** The section to correct, or null when it is not about one. */
  field: FormField | null;
  /** Specific tester row to focus when the problem is on an individual task. */
  testerIndex?: number;
}

/** One problem at a time, in the order the form reads. */
export function formProblem(form: FormValues, hasModel: boolean, projectExists: boolean): FormProblem | null {
  const custom = form.customTesters;
  const hasCustom = !!custom?.length;
  const missingTaskIndexes = custom
    ? custom.map((tester, index) => (tester.task?.trim() ? -1 : index)).filter((index) => index >= 0)
    : [];
  const allHaveOwnTask = hasCustom && missingTaskIndexes.length === 0;
  const maskedTaskIndex = custom ? custom.findIndex((tester) => !!maskedTextError(tester.task ?? '')) : -1;

  const targetMsg = targetError(form, projectExists);
  if (targetMsg) return { message: targetMsg, field: 'target' };

  if (!form.instructions.trim() && !allHaveOwnTask) {
    if (hasCustom && missingTaskIndexes.length < custom.length) {
      const names = missingTaskIndexes.map((index) => custom[index]?.name?.trim() || defaultTesterName(index));
      return {
        message: `Write shared instructions, or add a task for ${formatNameList(names)}.`,
        field: 'testers',
        testerIndex: missingTaskIndexes[0],
      };
    }
    return {
      message: 'Write what the testers should do, or give each tester its own task.',
      field: 'instructions',
    };
  }

  const instructionsMasked = maskedTextError(form.instructions);
  if (instructionsMasked) return { message: instructionsMasked, field: 'instructions' };

  if (maskedTaskIndex >= 0) {
    return {
      message: maskedTextError(custom![maskedTaskIndex]!.task ?? ''),
      field: 'testers',
      testerIndex: maskedTaskIndex,
    };
  }

  if (!hasModel) return { message: 'Choose a model for the testers.', field: 'model' };
  if (!hasCustom && !form.strategies.length) return { message: 'Choose at least one strategy.', field: 'strategies' };
  if (!hasCustom && !form.viewports.length) return { message: 'Choose at least one viewport.', field: 'viewports' };
  return null;
}

function formatNameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Instructions of an earlier run come back without their passwords. Testers would type the placeholder. */
export const maskedTextError = (instructions: string): string =>
  instructions.includes('[masked]')
    ? 'Replace “[masked]” in the instructions with the real value, or remove it. Probe does not store passwords.'
    : '';

export function targetError(
  form: Pick<FormValues, 'mode' | 'newName' | 'url' | 'appPath'>,
  projectExists: boolean,
): string {
  if (form.mode === 'project' && !projectExists) return 'Choose a project, or add a new one.';
  if (form.mode === 'create' && !form.newName.trim()) return 'Name the new project.';
  if (form.mode === 'electron') return form.appPath.trim() ? '' : 'Choose the Electron app to test.';
  if (form.mode !== 'project' && !/^https?:\/\/[^\s/]+/.test(form.url.trim()))
    return 'Enter a full URL, such as http://localhost:3000.';
  return '';
}

export const usersProblem = (userCount: number, testerCount: number): FormProblem | null =>
  userCount > testerCount
    ? {
        message: `${userCount} users need at least ${plural(userCount, 'tester')}. Add testers, or switch off a user.`,
        field: 'testers',
      }
    : null;

export const launchedText = (testerCount: number, url: string): string =>
  plural(testerCount, 'tester') + ' launched against ' + bareUrl(url) + '.';
export const budgetApplies = (billing: Billing | null): boolean => billing === null || isMetered(billing);
