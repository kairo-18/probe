import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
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
export function writeHandoffScript(
  { dataDir, projectDir, agent, prompt }: HandoffRequest,
  platform: NodeJS.Platform = process.platform,
) {
  const handoffsDir = join(dataDir, 'handoffs');
  mkdirSync(handoffsDir, { recursive: true, mode: OWNER_ONLY });
  const handoffDir = mkdtempSync(join(handoffsDir, 'bug-'));

  const promptFile = join(handoffDir, 'prompt.md');
  const cleanedPrompt = removeControlCharacters(prompt);
  // Prevent a prompt starting with "-" from being parsed as a CLI option flag by the coding agent.
  const safePrompt = agent.id !== 'opencode' && cleanedPrompt.startsWith('-') ? ' ' + cleanedPrompt : cleanedPrompt;
  writeFileSync(promptFile, safePrompt, { mode: OWNER_READ_WRITE });

  const searchPath = [installProbeCommand(dataDir, platform), dirname(agent.path), process.env.PATH]
    .filter(Boolean)
    .join(platform === 'win32' ? ';' : delimiter);
  if (platform === 'win32') return writeWindowsHandoff({ handoffDir, projectDir, agent, promptFile, searchPath });
  return writePosixHandoff({ handoffDir, projectDir, agent, promptFile, searchPath });
}

interface HandoffFiles {
  handoffDir: string;
  projectDir: string;
  agent: HandoffRequest['agent'];
  promptFile: string;
  searchPath: string;
}

function writePosixHandoff({ handoffDir, projectDir, agent, promptFile, searchPath }: HandoffFiles) {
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

function writeWindowsHandoff({ handoffDir, projectDir, agent, promptFile, searchPath }: HandoffFiles) {
  const runner = join(handoffDir, 'run.ps1');
  const call =
    agent.id === 'opencode'
      ? `& ${powershellQuote(agent.path)} --prompt $prompt`
      : `& ${powershellQuote(agent.path)} $prompt`;
  writeFileSync(
    runner,
    `$ErrorActionPreference = 'Stop'
$env:PATH = ${powershellQuote(searchPath)}
Set-Location -LiteralPath ${powershellQuote(projectDir)}
$prompt = [System.IO.File]::ReadAllText(${powershellQuote(promptFile)}, [System.Text.Encoding]::UTF8)
${call}
`,
    { mode: OWNER_READ_WRITE },
  );
  const script = join(handoffDir, 'Fix bug.cmd');
  writeFileSync(script, '@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1"\r\n', {
    mode: OWNER_READ_WRITE,
  });
  return script;
}

/** Puts a `probe` command in <dataDir>/bin that uses this engine's CLI and data, and returns that folder. */
function installProbeCommand(dataDir: string, platform: NodeJS.Platform) {
  const cli = findCli();
  if (!cli) return null;
  const binDir = join(dataDir, 'bin');
  mkdirSync(binDir, { recursive: true, mode: OWNER_ONLY });
  const node = process.env.PROBE_NODE || process.execPath;
  if (platform === 'win32') {
    writeFileSync(
      join(binDir, 'probe.cmd'),
      `@echo off\r\nset "ELECTRON_RUN_AS_NODE=1"\r\nset "PROBE_DATA_DIR=${dataDir.replaceAll('"', '')}"\r\n"${node}" "${cli}" %*\r\n`,
      { mode: OWNER_READ_WRITE },
    );
    return binDir;
  }
  writeExecutable(
    join(binDir, 'probe'),
    `#!/bin/sh
ELECTRON_RUN_AS_NODE=1 PROBE_DATA_DIR=${shellQuote(dataDir)} exec ${shellQuote(node)} ${shellQuote(cli)} "$@"
`,
  );
  return binDir;
}

function powershellQuote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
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
