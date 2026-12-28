import {
  TESTER_NAMES,
  VIEWPORTS,
  type Billing,
  type LaunchInput,
  type SessionTarget,
  type Strategy,
  type TesterPlan,
  type ViewportName,
} from '@probe/contract';
import { bareUrl, formatMoney, isMetered, formatTokens, plural } from './format.ts';

const ROLES: Record<Strategy, string> = {
  exploratory: 'First-time visitor',
  functional: 'Core journey',
  'edge-cases': 'Edge cases',
  responsive: 'Responsive',
};

/** Preview shown until the engine's own plan arrives, and in the mock. Rules: IMPLEMENTATION-GAPS 2.4. */
export function planTesters(
  strategies: readonly Strategy[],
  viewports: readonly ViewportName[],
  count: number,
  users: readonly string[] = [],
): TesterPlan[] {
  const largeViewports = viewports.filter((viewport) => viewport !== 'phone');
  const smallestViewport = viewports.filter((viewport) => viewport !== 'desktop').at(-1) ?? viewports[0];
  const rotation = largeViewports.length ? largeViewports : viewports;
  const strategyCount = Math.max(1, strategies.length);
  return Array.from({ length: count }, (_, index) => {
    const strategy = strategies[index % strategyCount] ?? 'exploratory';
    const round = Math.floor(index / strategyCount);
    const viewport =
      (strategy === 'responsive' ? smallestViewport : rotation[round % Math.max(1, rotation.length)]) ?? 'desktop';
    return {
      name: TESTER_NAMES[index % TESTER_NAMES.length]!,
      role: ROLES[strategy],
      strategy,
      viewport,
      ...VIEWPORTS[viewport],
      ...(users.length ? { signInAs: users[userForTester(index, strategyCount, users.length)] } : {}),
    };
  });
}

/** Moves on by one when strategies and users would start over together, so that every user gets other strategies. */
function userForTester(index: number, strategyCount: number, userCount: number): number {
  let sharedTurn = Math.max(strategyCount, userCount);
  while (sharedTurn % strategyCount || sharedTurn % userCount) sharedTurn++;
  return (index + Math.floor(index / sharedTurn)) % userCount;
}

/** Mock of the engine's command line. */
export function planCommand(input: LaunchInput, target: string, modelRef: string): string {
  const { testers, budgetUsd, maxMinutes, maxTokens, strategies, viewports, signInAs } = input;
  const tokenLimit = maxTokens ? ' --max-tokens ' + maxTokens : '';
  return [
    'probe run ' + target,
    `--testers ${testers} --budget ${budgetUsd} --max-minutes ${maxMinutes}${tokenLimit}`,
    '--strategy ' + (strategies.join(',') || 'none'),
    '--viewport ' + (viewports.join(',') || 'none'),
    ...(modelRef ? ['--model ' + modelRef] : []),
    ...(signInAs?.length ? [`--as='${signInAs.join(',').replaceAll("'", "'\\''")}'`] : []),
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
}

export type FormField = 'target' | 'instructions' | 'model' | 'strategies' | 'viewports' | 'testers';
export interface FormProblem {
  message: string;
  /** The section to correct, or null when it is not about one. */
  field: FormField | null;
}

/** One problem at a time, in the order the form reads. */
export function formProblem(form: FormValues, hasModel: boolean, projectExists: boolean): FormProblem | null {
  const messages: Partial<Record<FormField, string>> = {
    target: targetError(form, projectExists),
    instructions: form.instructions.trim()
      ? maskedTextError(form.instructions)
      : 'Write what the testers should do, or start from a suggestion.',
    model: hasModel ? '' : 'Choose a model for the testers.',
    strategies: form.strategies.length ? '' : 'Choose at least one strategy.',
    viewports: form.viewports.length ? '' : 'Choose at least one viewport.',
  };
  const field = (Object.keys(messages) as FormField[]).find((candidate) => messages[candidate]);
  return field ? { message: messages[field]!, field } : null;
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
