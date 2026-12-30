import { accessSync, constants, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { FixAgentInfo, Settings } from '@probe/contract';

/** Finds a program by absolute path, or by name on PATH. */
export function findExecutable(nameOrPath: string) {
  return executableCandidates(nameOrPath).find(isExecutable) ?? null;
}

function executableCandidates(nameOrPath: string) {
  if (isAbsolute(nameOrPath)) return [nameOrPath];
  const searchDirs = (process.env.PATH || '').split(':').filter(isAbsolute);
  return searchDirs.map((dir) => join(dir, nameOrPath));
}

function isExecutable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The coding agents that can receive a bug, with the path of those that are installed. */
export function detectFixAgents(harnessPaths: Settings['harnessPaths']): FixAgentInfo[] {
  return [
    { id: 'claude-code', label: 'Claude Code', path: findExecutable(harnessPaths['claude-code'] || 'claude') },
    { id: 'codex', label: 'Codex', path: findExecutable(harnessPaths.codex || 'codex') },
    { id: 'opencode', label: 'OpenCode', path: findExecutable(harnessPaths.opencode || 'opencode') },
    { id: 'pi', label: 'PI', path: findExecutable(harnessPaths.pi || 'pi') },
  ];
}
