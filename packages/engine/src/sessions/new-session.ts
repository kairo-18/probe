import type { LaunchInput, ModelInfo, Project, SessionSummary, Tester, TesterPlan } from '@probe/contract';
import { isElectronAddress } from '../electron/electron-address.ts';
import { maskUserText } from '../safety/user-text-secrets.ts';

const MAX_NAME_LENGTH = 80;

export interface NewSessionRequest {
  input: LaunchInput;
  project: Project;
  targetUrl: string;
  model: ModelInfo;
  testerPlans: TesterPlan[];
  /** When the launch was requested. */
  createdAt: number;
  /** Names of the project's other sessions. */
  usedNames: string[];
}

/** The record of a session whose testers have not started yet. */
export function createSession({
  input,
  project,
  targetUrl,
  model,
  testerPlans,
  createdAt,
  usedNames,
}: NewSessionRequest): SessionSummary {
  const instructions = maskUserText(input.instructions);
  const firstTask = testerPlans.map((plan) => (plan.task ? maskUserText(plan.task) : '')).find(Boolean) ?? '';
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    projectName: project.name,
    name: numberIfUsed(nameFromInstructions(instructions || firstTask) || project.name, usedNames),
    targetUrl,
    instructions,
    blockedPaths: input.blockedPaths,
    createdAt,
    endedAt: null,
    endReason: null,
    modelRef: model.ref,
    modelLabel: model.label,
    billing: model.billing,
    budgetUsd: input.budgetUsd,
    maxTokens: input.maxTokens,
    maxMinutes: input.maxMinutes,
    strategies: input.strategies,
    viewports: isElectronAddress(targetUrl) ? ['desktop'] : input.viewports,
    bugCount: 0,
    testers: testerPlans.map((plan, index) => ({
      ...createTester(plan, index, model, createdAt),
      signInId: project.signIns.find((user) => user.name === plan.signInAs)?.id,
    })),
  };
}

/** Sessions are named after the first line of their instructions. */
export function nameFromInstructions(instructions: string) {
  return instructions.split('\n')[0]!.slice(0, MAX_NAME_LENGTH);
}

/** Runs with the same instructions are told apart: "Book a crossing", "Book a crossing (2)". */
export function numberIfUsed(name: string, usedNames: string[]) {
  let number = 1;
  let candidate = name;
  while (usedNames.includes(candidate)) {
    const suffix = ` (${++number})`;
    candidate = name.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
  }
  return candidate;
}

function createTester(plan: TesterPlan, index: number, model: ModelInfo, createdAt: number): Tester {
  return {
    ...plan,
    ...(plan.task ? { task: maskUserText(plan.task) } : {}),
    id: crypto.randomUUID(),
    index,
    modelLabel: model.label,
    status: 'queued',
    statusReason: null,
    clockMs: 0,
    clockAt: createdAt,
    now: 'Queued',
    hasFrames: false,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
  };
}
