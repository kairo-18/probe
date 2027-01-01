import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { terminateProcessGroup } from '../shared/terminate-process.ts';

const STARTUP_TIMEOUT_MS = 25_000;
const WINDOWS_BATCH = /\.(cmd|bat)$/i;

export interface HarnessProcess {
  child: ChildProcessWithoutNullStreams;
  /** Aborted when the process ends or is stopped. */
  running: AbortSignal;
  /** Like `running`, and also aborted when starting takes too long. */
  starting: AbortSignal;
  /** Ends the process and removes its working folder. */
  stop: () => Promise<void>;
}

export interface HarnessProcessOptions {
  path: string;
  args: string[];
  /** Working folder made for this process alone. It is deleted afterwards. */
  workDir: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  onExit?: (reason: string) => void;
}

export function createWorkDir(prefix: string) {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function startHarnessProcess(options: HarnessProcessOptions): HarnessProcess {
  const { path, args, workDir, env, signal } = options;
  const isWindows = process.platform === 'win32';
  const child = spawn(path, args, {
    cwd: workDir,
    detached: !isWindows,
    shell: isWindows && WINDOWS_BATCH.test(path),
    windowsHide: true,
    env: { ...harnessEnvironment(path), ...env },
  });
  child.stderr.resume();
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8');

  const lifetime = new AbortController();
  const handleExit = (reason: string) => {
    if (lifetime.signal.aborted) return;
    lifetime.abort(new Error(reason));
    options.onExit?.(reason);
  };
  child.once('error', (error) => handleExit(error.message));
  child.once('exit', (code) => handleExit('Harness exited (' + code + ')'));

  let stopping: Promise<void> | undefined;
  const stop = () => {
    lifetime.abort();
    stopping ??= terminateProcessGroup(child).finally(() => rmSync(workDir, { recursive: true, force: true }));
    return stopping;
  };
  if (signal?.aborted) void stop();
  else signal?.addEventListener('abort', stop, { once: true });
  child.once('close', () => signal?.removeEventListener('abort', stop));

  const starting = AbortSignal.any([lifetime.signal, AbortSignal.timeout(STARTUP_TIMEOUT_MS)]);
  return { child, running: lifetime.signal, starting, stop };
}

export interface CommandOptions {
  workDir?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Runs a harness command that prints something and exits. */
export async function readHarnessOutput(path: string, args: string[], options: CommandOptions) {
  const isWindows = process.platform === 'win32';
  const { stdout } = await promisify(execFile)(path, args, {
    cwd: options.workDir,
    env: harnessEnvironment(path),
    timeout: options.timeoutMs,
    signal: options.signal,
    shell: isWindows && WINDOWS_BATCH.test(path),
    windowsHide: true,
  });
  return stdout;
}

/** Only what a harness needs. Provider API keys in the user's environment must not reach it. */
function harnessEnvironment(path: string): NodeJS.ProcessEnv {
  const { HOME, PATH, LANG, TMPDIR, XDG_DATA_HOME, USER, LOGNAME, CODEX_HOME, CLAUDE_CONFIG_DIR } = process.env;
  const searchPath = [dirname(path), PATH].filter(Boolean).join(delimiter);
  const common: NodeJS.ProcessEnv = {
    HOME,
    PATH: searchPath,
    LANG,
    TMPDIR,
    XDG_DATA_HOME,
    USER,
    LOGNAME,
    CODEX_HOME,
    CLAUDE_CONFIG_DIR,
  };
  if (process.platform !== 'win32') return common;
  const { USERPROFILE, APPDATA, LOCALAPPDATA, SYSTEMROOT, COMSPEC, PATHEXT, TEMP, TMP, PROGRAMFILES, PROGRAMDATA } =
    process.env;
  return {
    ...common,
    USERPROFILE,
    APPDATA,
    LOCALAPPDATA,
    SYSTEMROOT,
    COMSPEC,
    PATHEXT,
    TEMP,
    TMP,
    PROGRAMFILES,
    PROGRAMDATA,
  };
}
