import type {
  Billing,
  Finding,
  Project,
  ServerMessage,
  SessionSummary,
  Settings,
  SteerNote,
  Strategy,
  TesterStatus,
} from '@probe/contract';
import { RpcFailure } from '../api/client.ts';
import type { ScriptId } from './data.ts';
import type { FindBox } from './page-layout.ts';
import type { Scripts, ScriptStep } from './scripts.ts';

export interface MockTester {
  id: string;
  name: string;
  role: string;
  signInAs?: string;
  task?: string;
  strategy: Strategy;
  script: ScriptId;
  /** Position in the script; -1 before the first step. */
  stepIndex: number;
  clockSeconds: number;
  w: number;
  h: number;
  modelLabel: string;
  status: TesterStatus;
  statusReason: string | null;
  notes: SteerNote[];
}

export interface MockSession {
  id: string;
  projectId: string;
  name: string;
  url: string;
  instructions: string;
  createdAt: number;
  endedAt: number | null;
  endReason: SessionSummary['endReason'];
  budgetUsd: number;
  maxMinutes: number;
  maxTokens: number | null;
  /** Cost before the first step. */
  baseCostUsd: number;
  billing: Billing;
  modelLabel: string;
  modelRef: string;
  findings: Finding[];
  testers: MockTester[];
}

/** Everything the mock engine knows, and what its functions share. */
export interface MockWorld {
  /** The `state` parameter of the address: which situation to show. */
  readonly scenario: string;
  readonly scripts: Scripts;
  readonly findBox: FindBox;
  /** The mock's own clock, which only moves with the script. */
  now: number;
  projects: Project[];
  sessions: MockSession[];
  settings: Settings;
  /** Whose sign-in window is open, and what waits for it to close. */
  signInProjectId: string;
  signInUserName: string;
  onSignInClosed: () => void;
  createId: (prefix: string) => string;
  push: (message: ServerMessage) => void;
}

export const isTesterActive = ({ status }: MockTester): boolean =>
  status === 'running' || status === 'paused' || status === 'queued';

/** The steps a tester has taken so far. */
export const stepsTaken = ({ scripts }: MockWorld, tester: MockTester): ScriptStep[] =>
  scripts[tester.script].slice(0, tester.stepIndex + 1);

export function findSession(world: MockWorld, id: string): MockSession {
  const session = world.sessions.find((candidate) => candidate.id === id);
  if (!session) throw new RpcFailure('not-found', 'This session is no longer stored.');
  return session;
}

export function findFinding(world: MockWorld, id: string): { session: MockSession; finding: Finding } {
  for (const session of world.sessions) {
    const finding = session.findings.find((candidate) => candidate.id === id);
    if (finding) return { session, finding };
  }
  throw new RpcFailure('not-found', 'This bug is no longer stored.');
}
