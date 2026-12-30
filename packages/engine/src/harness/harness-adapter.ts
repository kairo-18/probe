import type { HarnessId, HarnessInfo, ModelInfo, Usage } from '@probe/contract';

/** Everything a harness needs to run one tester, and how it reports back. */
export interface SessionOptions {
  model: ModelInfo;
  systemPrompt: string;
  mcpUrl: string;
  mcpToken: string;
  title: string;
  signal: AbortSignal;
  /** After this the harness repeats a request that got no answer. Absent = as long as the harness waits by itself. */
  longestSilenceMs?: number;
  onUsage: (usage: Usage) => void;
  /** The model ended its turn. */
  onIdle: () => void;
  onFailure: (reason: string) => void;
  /** The provider refused a request because of its rate limit. The harness repeats it after this time. */
  onThrottled: (waitMs: number) => void;
}

export interface HarnessSession {
  /** Resolves when the prompt is accepted, not when the turn ends. */
  prompt(text: string): Promise<void>;
  /** Adds a message to the turn in progress. */
  steer(text: string): Promise<void>;
  /** Interrupts the turn in progress. */
  abort(): Promise<void>;
  dispose(): Promise<void>;
}

export interface HarnessAdapter {
  id: HarnessId;
  detect(): Promise<HarnessInfo>;
  start(options: SessionOptions): Promise<HarnessSession>;
}
