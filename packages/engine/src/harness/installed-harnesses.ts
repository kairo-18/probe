import type { HarnessId, HarnessInfo, ModelInfo, Settings } from '@probe/contract';
import { listClaudeModels, startClaudeSession } from './claude-code.ts';
import { listCodexModels, startCodexSession } from './codex.ts';
import { findExecutable } from './executables.ts';
import type { HarnessAdapter, HarnessSession, SessionOptions } from './harness-adapter.ts';
import { readHarnessOutput } from './harness-process.ts';
import { listOpenCodeModels, startOpenCodeSession } from './opencode.ts';
import { listPiModels, startPiSession } from './pi.ts';

interface HarnessDriver {
  id: HarnessId;
  binary: string;
  label: string;
  listModels: (path: string, signal?: AbortSignal) => Promise<ModelInfo[]>;
  startSession: (path: string, options: SessionOptions) => Promise<HarnessSession>;
}

const drivers: HarnessDriver[] = [
  {
    id: 'opencode',
    binary: 'opencode',
    label: 'OpenCode',
    listModels: listOpenCodeModels,
    startSession: startOpenCodeSession,
  },
  { id: 'pi', binary: 'pi', label: 'PI', listModels: listPiModels, startSession: startPiSession },
  {
    id: 'claude-code',
    binary: 'claude',
    label: 'Claude Code',
    listModels: listClaudeModels,
    startSession: startClaudeSession,
  },
  { id: 'codex', binary: 'codex', label: 'Codex', listModels: listCodexModels, startSession: startCodexSession },
];

/** An adapter for every harness Probe supports, installed or not. */
export function createHarnessAdapters(paths: Settings['harnessPaths'], shutdown?: AbortSignal): HarnessAdapter[] {
  return drivers.map((driver) => {
    const path = findExecutable(paths[driver.id] || driver.binary);
    return {
      id: driver.id,
      detect: () => detectHarness(driver, path, shutdown),
      async start(options) {
        options.signal.throwIfAborted();
        return driver.startSession(path!, options);
      },
    };
  });
}

async function detectHarness(
  { id, label, listModels }: HarnessDriver,
  path: string | null,
  shutdown?: AbortSignal,
): Promise<HarnessInfo> {
  const base = { id, label, path, version: null, models: [] };
  if (!path) return { ...base, status: 'not-found', detail: label + ' not found' };
  try {
    const version = await readHarnessOutput(path, ['--version'], { timeoutMs: 5000, signal: shutdown });
    shutdown?.throwIfAborted();
    const models = await listModels(path, shutdown);
    return {
      ...base,
      version: version.trim(),
      models,
      status: models.length ? 'ready' : 'signed-out',
      detail: models.length ? `Ready, ${models.length} models` : 'Sign in to ' + label,
    };
  } catch (error) {
    return { ...base, status: 'error', detail: String(error) };
  }
}
