import {
  TESTER_NAMES,
  VIEWPORTS,
  type Billing,
  type CustomTesterInput,
  type LaunchInput,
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

/** Mock of the engine's command line. */
export function planCommand(input: LaunchInput, target: string, modelRef: string): string {
  const { testers, budgetUsd, maxMinutes, maxTokens, strategies, viewports, signInAs, customTesters } = input;
  const tokenLimit = maxTokens ? ' --max-tokens ' + maxTokens : '';
  return [
    'probe run ' + target,
    `--testers ${testers} --budget ${budgetUsd} --max-minutes ${maxMinutes}${tokenLimit}`,
    '--strategy ' + (strategies.join(',') || 'none'),
    '--viewport ' + (viewports.join(',') || 'none'),
    ...(modelRef ? ['--model ' + modelRef] : []),
    ...(signInAs?.length ? [`--as='${signInAs.join(',').replaceAll("'", "'\\''")}'`] : []),
    ...(customTesters?.map((tester) => `--tester='${JSON.stringify(tester).replaceAll("'", "'\\''")}'`) ?? []),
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
  mode: 'project' | 'create' | 'url';
  projectId: string;
  url: string;
  newName: string;
  newPath: string;
  newStartCommand: string;
  instructions: string;
  strategies: Strategy[];
  viewports: ViewportName[];
  customTesters?: readonly { task?: string }[] | null;
}

export type FormField = 'target' | 'instructions' | 'model' | 'strategies' | 'viewports' | 'testers';
export interface FormProblem {
  message: string;
  /** The section to correct, or null when it is not about one. */
  field: FormField | null;
}

/** One problem at a time, in the order the form reads. */
export function formProblem(form: FormValues, hasModel: boolean, projectExists: boolean): FormProblem | null {
  const allHaveOwnTask = !!form.customTesters?.length && form.customTesters.every((tester) => !!tester.task?.trim());
  const maskedTaskError = form.customTesters?.map((tester) => maskedTextError(tester.task ?? '')).find(Boolean) ?? '';
  const messages: Partial<Record<FormField, string>> = {
    target: targetError(form, projectExists),
    instructions:
      form.instructions.trim() || allHaveOwnTask
        ? maskedTextError(form.instructions)
        : 'Write what the testers should do, or give each tester its own task.',
    testers: maskedTaskError,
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

export function targetError(form: Pick<FormValues, 'mode' | 'newName' | 'url'>, projectExists: boolean): string {
  if (form.mode === 'project' && !projectExists) return 'Choose a project, or add a new one.';
  if (form.mode === 'create' && !form.newName.trim()) return 'Name the new project.';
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
