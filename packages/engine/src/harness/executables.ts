import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import type { FixAgentInfo, Settings } from '@probe/contract';

const DEFAULT_WIN_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com'];

/** Finds a program by absolute path, or by name on PATH. */
export function findExecutable(nameOrPath: string, platform: NodeJS.Platform = process.platform) {
  return executableCandidates(nameOrPath, platform).find((candidate) => isExecutable(candidate, platform)) ?? null;
}

function executableCandidates(nameOrPath: string, platform: NodeJS.Platform) {
  const bases = isAbsolute(nameOrPath)
    ? [nameOrPath]
    : (process.env.PATH || '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, nameOrPath));
  if (platform !== 'win32') return bases;
  const extensions = windowsExtensions();
  return bases.flatMap((base) =>
    extname(base) ? [base] : [base, ...extensions.map((extension) => base + extension)],
  );
}

function windowsExtensions() {
  const raw = (process.env.PATHEXT || '')
    .split(';')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.startsWith('.'));
  return raw.length ? raw : DEFAULT_WIN_EXTENSIONS;
}

function isExecutable(filePath: string, platform: NodeJS.Platform) {
  try {
    accessSync(filePath, platform === 'win32' ? constants.R_OK : constants.X_OK);
    return statSync(filePath).isFile();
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
