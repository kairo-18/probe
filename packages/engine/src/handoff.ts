import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";

/** Puts a `probe` command in <dataDir>/bin that uses this engine's CLI and data. The desktop shell passes PROBE_CLI. */
function installCli(dataDir: string) {
  const cli = process.env.PROBE_CLI || (import.meta.dirname ? join(import.meta.dirname, 'cli.ts') : '');
  if (!cli || (!process.env.PROBE_CLI && !existsSync(cli))) return null;
  const bin = join(dataDir, 'bin');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(bin, 'probe'),
    `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 PROBE_DATA_DIR=${quote(dataDir)} exec ${quote(process.env.PROBE_NODE || process.execPath)} ${quote(cli)} "$@"\n`,
    { mode: 0o700 },
  );
  chmodSync(join(bin, 'probe'), 0o700);
  return bin;
}

/**
 * A script that starts the coding agent interactively in the project folder.
 * The prompt goes through a file: it quotes web pages, so it must never be typed into a terminal or parsed by a shell.
 */
export function writeHandoff(dataDir: string, project: string, agent: { id: string; path: string }, prompt: string) {
  const root = join(dataDir, 'handoffs');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(root, 'bug-'));
  writeFileSync(join(dir, 'prompt.md'), prompt.replace(/[^\P{Cc}\n\t]/gu, ''), { mode: 0o600 });
  const path = [installCli(dataDir), dirname(agent.path), process.env.PATH].filter(Boolean).join(delimiter);
  const script = join(dir, 'Fix bug.command');
  writeFileSync(
    script,
    `#!/bin/sh\nexport PATH=${quote(path)}\ncd ${quote(project)} || exit 1\nexec ${quote(agent.path)} ${agent.id === 'opencode' ? '--prompt ' : ''}"$(cat ${quote(join(dir, 'prompt.md'))})"\n`,
    { mode: 0o700 },
  );
  chmodSync(script, 0o700);
  return script;
}
