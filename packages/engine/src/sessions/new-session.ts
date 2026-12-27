import type { LaunchInput, ModelInfo, Project, SessionSummary, Tester, TesterPlan } from '@probe/contract';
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
}

/** The record of a session whose testers have not started yet. */
export function createSession({
  input,
  project,
  targetUrl,
  model,
  testerPlans,
  createdAt,
}: NewSessionRequest): SessionSummary {
  const instructions = maskUserText(input.instructions);
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    projectName: project.name,
    name: nameFromInstructions(instructions) || project.name,
    targetUrl,
    instructions,
    isSignedIn: !!input.useSignIn,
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
    viewports: input.viewports,
    bugCount: 0,
    testers: testerPlans.map((plan, index) => createTester(plan, index, model, createdAt)),
  };
}

/** Sessions are named after the first line of their instructions. */
export function nameFromInstructions(instructions: string) {
  return instructions.split('\n')[0]!.slice(0, MAX_NAME_LENGTH);
}

function createTester(plan: TesterPlan, index: number, model: ModelInfo, createdAt: number): Tester {
  return {
    ...plan,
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
