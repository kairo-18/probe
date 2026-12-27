import type { Project } from '@probe/contract';
import { HOST } from './data.ts';
import type { MockSession, MockTester } from './mock-world.ts';
import type { Scripts } from './scripts.ts';

const HOUR = 3_600_000;

type TesterRole = Pick<MockTester, 'name' | 'role' | 'strategy' | 'script' | 'w' | 'h' | 'modelLabel'>;
const WREN: TesterRole = {
  name: 'Wren',
  role: 'First-time visitor',
  strategy: 'exploratory',
  script: 'explore',
  w: 1280,
  h: 800,
  modelLabel: 'Claude Sonnet 5.6',
};
const OTIS: TesterRole = {
  name: 'Otis',
  role: 'Edge cases',
  strategy: 'edge-cases',
  script: 'edge',
  w: 1280,
  h: 800,
  modelLabel: 'Claude Opus 5.6',
};
const JUNO: TesterRole = {
  name: 'Juno',
  role: 'Responsive',
  strategy: 'responsive',
  script: 'responsive',
  w: 390,
  h: 844,
  modelLabel: 'Claude Haiku 5.5',
};
const PIKE: TesterRole = { ...WREN, name: 'Pike', w: 768, h: 1024 };

export const sampleProjects = (now: number): Project[] =>
  [
    { name: 'skerry-web', url: HOST },
    { name: 'skerry-admin', url: 'http://localhost:3100' },
  ].map(({ name, url }) => ({
    id: name,
    name,
    path: '~/code/' + name,
    startCommand: 'npm run dev',
    url,
    kind: 'project',
    createdAt: now - 90 * HOUR,
    signIns: [],
  }));

export interface SampleOptions {
  scenario: string;
  /** Starts from the later state used by the Replay, Findings and Map artboards. */
  isLate: boolean;
  passes: number;
  now: number;
}

/** One running session and two that ended, or what the scenario asks for. */
export function sampleSessions(scripts: Scripts, { scenario, isLate, passes, now }: SampleOptions): MockSession[] {
  if (scenario === 'empty') return [];

  const createTester = (id: string, role: TesterRole, stepIndex: number, status: MockTester['status']): MockTester => {
    const steps = scripts[role.script];
    const lastReached = Math.min(stepIndex, steps.length - 1);
    return {
      ...role,
      id,
      stepIndex: lastReached,
      clockSeconds: lastReached < 0 ? 0 : steps[lastReached]!.seconds + 1,
      status,
      statusReason: null,
      notes: [],
    };
  };
  const createSession = (
    values: Pick<MockSession, 'id' | 'name' | 'budgetUsd' | 'baseCostUsd' | 'testers'>,
    endedHoursAgo: number | null,
  ): MockSession => ({
    ...values,
    projectId: 'skerry-web',
    url: HOST,
    instructions: values.name,
    createdAt: now - (endedHoursAgo ?? 0) * HOUR - 200_000,
    endedAt: endedHoursAgo === null ? null : now - endedHoursAgo * HOUR,
    endReason: endedHoursAgo === null ? null : 'completed',
    maxMinutes: 10,
    billing: scenario === 'subscription' ? 'subscription' : 'api',
    maxTokens: scenario === 'subscription' ? 250_000 : null,
    modelLabel: scenario === 'subscription' ? 'GLM 5' : 'Claude Sonnet 5.6',
    modelRef: scenario === 'subscription' ? 'opencode:opencode-go/glm-5' : 'opencode:anthropic/claude-sonnet-5-6',
    findings: [],
  });

  const isLongRun = passes > 4;
  const explorerStep = isLongRun ? 21 * passes : isLate ? 19 : 15;
  const running = createSession(
    {
      id: 's1',
      name: 'Book a crossing end to end',
      budgetUsd: 5,
      baseCostUsd: 0.31,
      testers: [
        createTester('s1-0', WREN, explorerStep, 'running'),
        createTester('s1-1', OTIS, isLate ? 17 : 12, 'running'),
        createTester('s1-2', JUNO, isLate ? 10 : 8, 'running'),
      ],
    },
    null,
  );
  const withoutBugs = createSession(
    {
      id: 's1',
      name: 'Read the timetable',
      budgetUsd: 2.5,
      baseCostUsd: 0.1,
      testers: [createTester('s1-0', WREN, 6, 'done')],
    },
    1,
  );
  const phoneCheckout = createSession(
    {
      id: 's2',
      name: 'Phone checkout',
      budgetUsd: 2,
      baseCostUsd: 0.12,
      testers: [createTester('s2-0', JUNO, 14, 'done')],
    },
    3,
  );
  const limits = createSession(
    {
      id: 's3',
      name: 'Passenger and date limits',
      budgetUsd: 3,
      baseCostUsd: 0.2,
      testers: [createTester('s3-0', OTIS, 18, 'done')],
    },
    26,
  );

  if (scenario === 'failed') {
    const [wren, , juno] = running.testers as [MockTester, MockTester, MockTester];
    Object.assign(wren, { status: 'failed', statusReason: 'Usage limit reached. Resets at 14:00.' });
    Object.assign(juno, { status: 'queued', stepIndex: -1, clockSeconds: 0 });
    running.testers.push({
      ...createTester('s1-3', PIKE, -1, 'failed'),
      statusReason: 'http://localhost:3000 did not answer. Start the app, then launch again.',
    });
  }
  return [scenario === 'zero' ? withoutBugs : running, phoneCheckout, limits];
}
