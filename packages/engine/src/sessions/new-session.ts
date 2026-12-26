import type { LaunchInput, ModelInfo, Project, SessionSummary, Tester, TesterPlan } from '@probe/contract';
import { SecretMask } from '../safety/secret-mask.ts';

export interface NewSessionRequest {
  input: LaunchInput;
  project: Project;
  targetUrl: string;
  model: ModelInfo;
  testerPlans: TesterPlan[];
}

/** The record of a session whose testers have not started yet. */
export function createSession({ input, project, targetUrl, model, testerPlans }: NewSessionRequest): SessionSummary {
  const createdAt = Date.now();
  const instructions = new SecretMask().maskText(input.instructions);
  const firstLine = instructions.split('\n')[0];
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    projectName: project.name,
    name: firstLine?.slice(0, 80) || project.name,
    targetUrl,
    instructions,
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
