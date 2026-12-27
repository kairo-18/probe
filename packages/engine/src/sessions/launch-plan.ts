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
  return {
    testers: Array.from({ length: input.testers }, (_, index) => planTester(input, index)),
    estimateUsd: model?.billing === 'api' ? estimateCost(input) : null,
    command: equivalentCommand(input, targetUrl),
  };
}

/** Testers take turns through the strategies. */
function planTester({ strategies, viewports }: LaunchInput, index: number): TesterPlan {
  const strategy = strategies[index % strategies.length]!;
  const round = Math.floor(index / strategies.length);
  const viewport = strategy === 'responsive' ? smallestViewport(viewports) : largeViewportForRound(viewports, round);
  return { name: TESTER_NAMES[index]!, role: ROLES[strategy], strategy, viewport, ...VIEWPORTS[viewport] };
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
  const { instructions, modelRef, testers, strategies, viewports, maxMinutes, budgetUsd, maxTokens, useSignIn } = input;
  const { blockedPaths = [] } = input;
  return [
    `probe run ${shellQuote(targetUrl)}`,
    `--instructions=${shellQuote(instructions)}`,
    `--model ${shellQuote(modelRef)}`,
    `--testers ${testers}`,
    `--strategy ${strategies.join(',')}`,
    `--viewport ${viewports.join(',')}`,
    `--max-minutes ${maxMinutes}`,
    `--budget ${budgetUsd}`,
    `--max-tokens ${maxTokens ?? 'none'}`,
    ...(useSignIn ? ['--signed-in'] : []),
    ...blockedPaths.map((path) => `--block-path ${shellQuote(path)}`),
  ].join(' ');
}
