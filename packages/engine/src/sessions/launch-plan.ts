import {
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

const ROLES: Record<Strategy, string> = {
  exploratory: 'First-time visitor',
  functional: 'Core journey',
  'edge-cases': 'Edge cases',
  responsive: 'Responsive',
};

/** What a launch with this input would do. Nothing starts. */
export function createLaunchPlan(input: LaunchInput, targetUrl: string, model?: ModelInfo): LaunchPlan {
  // The window of a desktop app has one size for all testers: phones and tablets do not run it.
  const viewports: ViewportName[] = isElectronAddress(targetUrl) ? ['desktop'] : input.viewports;
  return {
    testers: Array.from({ length: input.testers }, (_, index) => planTester({ ...input, viewports }, index)),
    estimateUsd: model?.billing === 'api' ? estimateCost(input) : null,
    command: equivalentCommand(input, targetUrl),
  };
}

/** Testers take turns through the strategies. */
function planTester({ strategies, viewports, signInAs = [] }: LaunchInput, index: number): TesterPlan {
  const strategy = strategies[index % strategies.length]!;
  const round = Math.floor(index / strategies.length);
  const viewport = strategy === 'responsive' ? smallestViewport(viewports) : largeViewportForRound(viewports, round);
  return {
    name: TESTER_NAMES[index]!,
    role: ROLES[strategy],
    strategy,
    viewport,
    ...VIEWPORTS[viewport],
    signInAs: signInAs.length ? signInAs[userForTester(index, strategies.length, signInAs.length)] : undefined,
  };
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
  const { blockedPaths = [] } = input;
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
    ...blockedPaths.map((path) => `--block-path ${shellQuote(path)}`),
  ].join(' ');
}
