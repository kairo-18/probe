import { utilityProcess, type UtilityProcess } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';

export interface EngineAddress {
  url: string;
  token: string;
}

const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 5000;
/** An engine that ends sooner than this crashed on start, and would do so again. */
const MIN_UPTIME_TO_RESTART_MS = 10_000;

/** Runs Probe's engine as a child process and restarts it when it crashes. */
export class EngineProcess {
  /** Where the current engine listens. Rejects when it could not start. */
  address: Promise<EngineAddress>;
  private child: UtilityProcess | null = null;
  private isStopping = false;
  private readonly onRestart: (address: EngineAddress) => void;

  constructor(onRestart: (address: EngineAddress) => void) {
    this.onRestart = onRestart;
    this.address = createEngineEnvironment().then((env) => this.start(env));
    this.address.catch(() => {}); // surfaced to the renderer when it asks for the address
  }

  /** Asks the engine to finish its work, and ends it if that takes too long. */
  stop(): Promise<void> {
    this.isStopping = true;
    const { child } = this;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, STOP_TIMEOUT_MS);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.postMessage({ type: 'shutdown' });
    });
  }

  private start(env: NodeJS.ProcessEnv): Promise<EngineAddress> {
    if (this.isStopping) return Promise.reject(new Error('Probe is shutting down.'));
    const startedAt = Date.now();
    const child = utilityProcess.fork(path.join(__dirname, 'engine.mjs'), [], {
      env,
      stdio: 'inherit',
      serviceName: 'Probe engine',
    });
    this.child = child;
    child.on('exit', (code) => {
      if (this.isStopping || this.child !== child) return;
      this.child = null;
      if (Date.now() - startedAt >= MIN_UPTIME_TO_RESTART_MS) this.restart(env);
      else {
        this.address = Promise.reject(new Error(`The Probe engine stopped (code ${code}).`));
        this.address.catch(() => {});
      }
    });
    return waitUntilReady(child);
  }

  private restart(env: NodeJS.ProcessEnv): void {
    this.address = this.start(env);
    this.address.then(this.onRestart, () => {});
  }
}

function waitUntilReady(child: UtilityProcess): Promise<EngineAddress> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('The Probe engine did not start in 20 seconds.'));
    }, START_TIMEOUT_MS);
    child.on('message', (message: { type?: string; url?: string; token?: string }) => {
      if (message?.type !== 'ready' || !message.url || !message.token) return;
      clearTimeout(timer);
      resolve({ url: message.url, token: message.token });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The Probe engine stopped (code ${code}).`));
    });
  });
}

async function createEngineEnvironment(): Promise<NodeJS.ProcessEnv> {
  return {
    ...process.env,
    PATH: await readLoginPath(),
    PROBE_CLI: path.join(__dirname, 'cli.mjs'),
    PROBE_NODE: process.execPath,
  };
}

/** Apps opened from Finder get a minimal PATH, so harness binaries would not be found. */
function readLoginPath(): Promise<string> {
  const currentPath = process.env.PATH ?? '';
  if (process.platform === 'win32') return Promise.resolve(currentPath);
  const shell = process.env.SHELL || '/bin/zsh';
  const printPath = ['-ilc', 'printf "__PROBE_PATH_START__%s__PROBE_PATH_END__" "$PATH"'];
  return new Promise((resolve) => {
    execFile(shell, printPath, { timeout: 5000 }, (_error, output) => {
      const rawPath = /__PROBE_PATH_START__([^\r\n]*)__PROBE_PATH_END__/.exec(output ?? '')?.[1];
      const loginPath = rawPath?.replace(/\p{Cc}+/gu, '');
      if (!loginPath) return resolve(currentPath);
      const directories = new Set([...loginPath.split(':'), ...currentPath.split(':')].filter(Boolean));
      resolve([...directories].join(':'));
    });
  });
}
