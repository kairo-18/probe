import {
  type CustomTesterInput,
  type LaunchInput,
  type LaunchPlan,
  type ModelInfo,
  type Strategy,
  TESTER_NAMES,
  type TesterPlan,
  type ViewportName,
  VIEWPORTS,
} from '@probe/contract';
import { isElectronAddress, toAppPath } from '../electron/electron-address.ts';
import { shellQuote } from '../shared/shell-quote.ts';

/** Rough price of one tester for one minute on an API key. */
const ESTIMATED_CENTS_PER_TESTER_MINUTE = 11;

export const DEFAULT_STRATEGY_ROLES: Record<Strategy, string> = {
  exploratory: 'First-time visitor',
  functional: 'Core journey',
  'edge-cases': 'Edge cases',
  responsive: 'Responsive',
};

/** What a launch with this input would do. Nothing starts. */
export function createLaunchPlan(input: LaunchInput, targetUrl: string, model?: ModelInfo): LaunchPlan {
  const usableInput = isElectronAddress(targetUrl) ? inOneWindowSize(input) : input;
  return {
    testers: Array.from({ length: input.testers }, (_, index) => planTester(usableInput, index)),
    estimateUsd: model?.billing === 'api' ? estimateCost(input) : null,
    command: equivalentCommand(usableInput, targetUrl),
  };
}

/** The window of a desktop app has one size for all testers, customized or not: phones and tablets do not run it. */
function inOneWindowSize(input: LaunchInput): LaunchInput {
  const customTesters = input.customTesters?.map((tester) => ({ ...tester, viewport: undefined }));
  return { ...input, viewports: ['desktop'], customTesters };
}

/** Testers take turns through the strategies, with any per-tester customization applied on top. */
function planTester(input: LaunchInput, index: number): TesterPlan {
  const { strategies, viewports, signInAs = [], customTesters } = input;
  const custom = customTesters?.[index];
  const strategy = custom?.strategy ?? strategies[index % strategies.length]!;
  const round = Math.floor(index / strategies.length);
  const autoViewport =
    strategy === 'responsive' ? smallestViewport(viewports) : largeViewportForRound(viewports, round);
  const viewport = custom?.viewport ?? autoViewport;
  const autoSignIn = signInAs.length ? signInAs[userForTester(index, strategies.length, signInAs.length)] : undefined;
  const resolvedSignIn = custom?.signInAs !== undefined ? custom.signInAs || undefined : autoSignIn;
  const task = custom?.task?.trim() || undefined;
  return {
    name: custom?.name?.trim() || defaultTesterName(index),
    role: custom?.role?.trim() || DEFAULT_STRATEGY_ROLES[strategy],
    strategy,
    viewport,
    ...VIEWPORTS[viewport],
    ...(resolvedSignIn ? { signInAs: resolvedSignIn } : {}),
    ...(task ? { task } : {}),
  };
}

function defaultTesterName(index: number) {
  return TESTER_NAMES[index] ?? `Tester ${index + 1}`;
}

/**
 * Testers take turns through the users too. When both turns would start over together, the users move on by one,
 * so that a user does not get the same strategy every time.
 */
function userForTester(index: number, strategyCount: number, userCount: number) {
  let sharedTurn = Math.max(strategyCount, userCount);
  while (sharedTurn % strategyCount || sharedTurn % userCount) sharedTurn++;
  return (index + Math.floor(index / sharedTurn)) % userCount;
}

function smallestViewport(viewports: ViewportName[]): ViewportName {
  return viewports.filter((viewport) => viewport !== 'desktop').at(-1) || 'desktop';
}

/** Each full round through the strategies uses the next size. Phones are left to the responsive tester if possible. */
function largeViewportForRound(viewports: ViewportName[], round: number): ViewportName {
  const largeViewports = viewports.filter((viewport) => viewport !== 'phone');
  return largeViewports[round % largeViewports.length] || 'phone';
}

function estimateCost({ testers, maxMinutes, budgetUsd }: LaunchInput) {
  const cents = Math.round(testers * maxMinutes * ESTIMATED_CENTS_PER_TESTER_MINUTE);
  return Math.min(budgetUsd, cents / 100);
}

function equivalentCommand(input: LaunchInput, targetUrl: string) {
  const { target, instructions, modelRef, testers, strategies, viewports, maxMinutes, budgetUsd, maxTokens, signInAs } =
    input;
  const { blockedPaths = [], customTesters } = input;
  const isDesktopApp = isElectronAddress(targetUrl);
  return [
    isDesktopApp ? `probe run --electron ${shellQuote(toAppPath(targetUrl))}` : `probe run ${shellQuote(targetUrl)}`,
    // Another project on this address may have a user with the same name.
    ...(target.mode === 'project' && !isDesktopApp ? [`--project=${shellQuote(target.projectId)}`] : []),
    `--instructions=${shellQuote(instructions)}`,
    `--model ${shellQuote(modelRef)}`,
    `--testers ${testers}`,
    `--strategy ${strategies.join(',')}`,
    ...(isDesktopApp ? [] : [`--viewport ${viewports.join(',')}`]),
    `--max-minutes ${maxMinutes}`,
    `--budget ${budgetUsd}`,
    `--max-tokens ${maxTokens ?? 'none'}`,
    ...(signInAs?.length ? [`--as=${shellQuote(signInAs.join(','))}`] : []),
    ...(customTesters?.map((tester) => `--tester=${shellQuote(serializeCustomTester(tester))}`) ?? []),
    ...blockedPaths.map((path) => `--block-path ${shellQuote(path)}`),
  ].join(' ');
}

function serializeCustomTester(tester: CustomTesterInput) {
  const compact: CustomTesterInput = {};
  if (tester.name?.trim()) compact.name = tester.name.trim();
  if (tester.role?.trim()) compact.role = tester.role.trim();
  if (tester.strategy) compact.strategy = tester.strategy;
  if (tester.viewport) compact.viewport = tester.viewport;
  if (tester.signInAs !== undefined) compact.signInAs = tester.signInAs;
  if (tester.task?.trim()) compact.task = tester.task.trim();
  return JSON.stringify(compact);
}
