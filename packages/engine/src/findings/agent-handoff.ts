import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { FixAgentInfo } from '@probe/contract';
import { shellQuote } from '../shared/shell-quote.ts';

const OWNER_ONLY = 0o700;
const OWNER_READ_WRITE = 0o600;

export interface HandoffRequest {
  dataDir: string;
  projectDir: string;
  agent: { id: FixAgentInfo['id']; path: string };
  prompt: string;
}

/**
 * Writes a script that starts the coding agent interactively in the project folder, and returns its path.
 * The prompt goes through a file: it quotes web pages, so it must never be typed into a terminal or parsed by a shell.
 */
export function writeHandoffScript({ dataDir, projectDir, agent, prompt }: HandoffRequest) {
  const handoffsDir = join(dataDir, 'handoffs');
  mkdirSync(handoffsDir, { recursive: true, mode: OWNER_ONLY });
  const handoffDir = mkdtempSync(join(handoffsDir, 'bug-'));

  const promptFile = join(handoffDir, 'prompt.md');
  writeFileSync(promptFile, removeControlCharacters(prompt), { mode: OWNER_READ_WRITE });

  const searchPath = [installProbeCommand(dataDir), dirname(agent.path), process.env.PATH]
    .filter(Boolean)
    .join(delimiter);
  const promptFlag = agent.id === 'opencode' ? '--prompt ' : '';
  const script = join(handoffDir, 'Fix bug.command');
  writeExecutable(
    script,
    `#!/bin/sh
export PATH=${shellQuote(searchPath)}
cd ${shellQuote(projectDir)} || exit 1
exec ${shellQuote(agent.path)} ${promptFlag}"$(cat ${shellQuote(promptFile)})"
`,
  );
  return script;
}

/** Opens the script in the system's terminal. */
export async function openInTerminal(script: string) {
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  await promisify(execFile)(opener, [script]);
}

/** Puts a `probe` command in <dataDir>/bin that uses this engine's CLI and data, and returns that folder. */
function installProbeCommand(dataDir: string) {
  const cli = findCli();
  if (!cli) return null;
  const binDir = join(dataDir, 'bin');
  mkdirSync(binDir, { recursive: true, mode: OWNER_ONLY });
  const node = process.env.PROBE_NODE || process.execPath;
  writeExecutable(
    join(binDir, 'probe'),
    `#!/bin/sh
ELECTRON_RUN_AS_NODE=1 PROBE_DATA_DIR=${shellQuote(dataDir)} exec ${shellQuote(node)} ${shellQuote(cli)} "$@"
`,
  );
  return binDir;
}

/** The desktop shell passes PROBE_CLI. From source, the CLI is in the parent folder. */
function findCli() {
  if (process.env.PROBE_CLI) return process.env.PROBE_CLI;
  if (!import.meta.dirname) return null;
  const cli = join(import.meta.dirname, '..', 'cli.ts');
  return existsSync(cli) ? cli : null;
}

/** Sets the mode again after writing: the write only applies it to new files. */
function writeExecutable(file: string, content: string) {
  writeFileSync(file, content, { mode: OWNER_ONLY });
  chmodSync(file, OWNER_ONLY);
}

function removeControlCharacters(text: string) {
  return text.replace(/[^\P{Cc}\n\t]/gu, '');
}
