import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { type Browser, type BrowserContext, chromium } from 'playwright-core';
import { createLineSplitter } from '../shared/line-splitter.ts';
import { terminateProcessGroup } from '../shared/terminate-process.ts';
import { createAppFolder, removeAppFolder } from './app-folders.ts';
import {
  answerDialogs,
  hideWindows,
  keepClipboardInMain,
  keepClipboardInPage,
  keepToItself,
  liveWithProbe,
  quitApp,
} from './app-guard.ts';
import type { ElectronApp } from './find-app.ts';
import { MainProcess, type MainProcessNote } from './main-process.ts';

const START_TIMEOUT_MS = 20_000;
/** An app may need a moment to save. Probe itself gives its engine 5 seconds. */
const QUIT_TIMEOUT_MS = 6000;
const MAX_OUTPUT_LINES = 12;
const NODE_LISTENING = /^Debugger listening on (ws:\/\/\S+)/;
const BROWSER_LISTENING = /^DevTools listening on (ws:\/\/\S+)/;
const WAITS_FOR_DEBUGGER = /^(Waiting for the debugger to disconnect)/;
/** Hidden windows must work as fast as visible ones, and nothing may use the Keychain, a camera or a microphone. */
const SWITCHES = [
  '--inspect-brk=0',
  '--remote-debugging-port=0',
  '--use-mock-keychain',
  '--use-fake-device-for-media-stream',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
];

export interface RunningAppOptions {
  app: ElectronApp;
  /** The program to start, see `PrivateRuntimes`. */
  executable: string;
  onNote: (note: MainProcessNote) => void;
}

/** One process of the app, with a new home folder and profile that are deleted when it ends. */
export class RunningApp {
  readonly mainProcess: MainProcess;
  readonly context: BrowserContext;
  private readonly launched: LaunchedProcess;
  private readonly browser: Browser;
  private stopping?: Promise<void>;

  private constructor(launched: LaunchedProcess, mainProcess: MainProcess, browser: Browser) {
    this.launched = launched;
    this.mainProcess = mainProcess;
    this.browser = browser;
    this.context = browser.contexts()[0]!;
  }

  static async start({ app, executable, onNote }: RunningAppOptions) {
    const launched = new LaunchedProcess(app, executable);
    let mainProcess: MainProcess | undefined;
    let browser: Browser | undefined;
    try {
      mainProcess = await MainProcess.connect(await launched.nodeAddress, onNote);
      await installGuard(mainProcess, app);
      await mainProcess.resume();
      browser = await chromium.connectOverCDP(await launched.browserAddress);
      // An app that quits by itself would wait for the debugger, and never seem to end.
      void launched.ending.then(() => mainProcess?.close());
      const running = new RunningApp(launched, mainProcess, browser);
      await running.context.addInitScript(keepClipboardInPage);
      return running;
    } catch (error) {
      mainProcess?.close();
      await browser?.close().catch(() => {});
      await launched.end();
      throw Error(`The app could not be started: ${String(error)}${launched.describeOutput()}`, { cause: error });
    }
  }

  /** How the app ended by itself, or null while it runs. */
  get exit() {
    const { exitCode, signalCode } = this.launched.process;
    if (this.stopping || (exitCode === null && !signalCode)) return null;
    return signalCode ? `signal ${signalCode}` : `code ${exitCode}`;
  }

  describeOutput() {
    return this.launched.describeOutput();
  }

  stop() {
    this.stopping ??= this.shutDown();
    return this.stopping;
  }

  private async shutDown() {
    await this.mainProcess.evaluate(quitApp.toString()).catch(() => {});
    // The debugger would keep the process from ending.
    this.mainProcess.close();
    await this.launched.waitForExit(QUIT_TIMEOUT_MS);
    await this.browser.close().catch(() => {});
    await this.launched.end();
  }
}

async function installGuard(mainProcess: MainProcess, app: ElectronApp) {
  for (const guard of [hideWindows, keepToItself, keepClipboardInMain, answerDialogs])
    await mainProcess.evaluate(guard.toString());
  await mainProcess.evaluate(liveWithProbe.toString(), process.pid, app.folder ? [app.folder] : []);
}

class LaunchedProcess {
  readonly process: ChildProcess;
  readonly nodeAddress: Promise<string>;
  readonly browserAddress: Promise<string>;
  /** The app has quit, up to the debugger. */
  readonly ending: Promise<string>;
  private readonly folder = createAppFolder('home', 'profile', 'tmp');
  private readonly exited: Promise<void>;
  private readonly output: string[] = [];

  private readonly nodeReady = Promise.withResolvers<string>();
  private readonly browserReady = Promise.withResolvers<string>();
  private readonly endingReady = Promise.withResolvers<string>();

  constructor(app: ElectronApp, executable: string) {
    this.process = spawn(
      executable,
      [...SWITCHES, `--user-data-dir=${join(this.folder, 'profile')}`, ...(app.folder ? [app.folder] : [])],
      { cwd: join(this.folder, 'home'), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: this.environment() },
    );
    this.exited = new Promise((resolve) => {
      this.process.once('exit', () => resolve());
      this.process.once('error', (error) => {
        this.output.push(error.message);
        resolve();
      });
    });
    this.watchOutput();
    const deadline = this.failAtDeadline();
    this.nodeAddress = Promise.race([this.nodeReady.promise, deadline]);
    this.browserAddress = Promise.race([this.browserReady.promise, deadline]);
    this.ending = this.endingReady.promise;
    this.browserAddress.catch(() => {}); // asked for later than it can fail
  }

  /** Nothing of the user's own: their home folder leads to other apps, and variables can hold keys. */
  private environment(): NodeJS.ProcessEnv {
    const { LANG, USER, LOGNAME } = process.env;
    const home = join(this.folder, 'home');
    return {
      LANG,
      USER,
      LOGNAME,
      HOME: home,
      CFFIXED_USER_HOME: home,
      TMPDIR: join(this.folder, 'tmp'),
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      SHELL: '/bin/sh',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    };
  }

  private watchOutput() {
    this.process.stdout?.setEncoding('utf8').on(
      'data',
      createLineSplitter((line) => {
        if (line.trim()) this.keepLine(line);
      }),
    );
    this.process.stderr?.setEncoding('utf8').on(
      'data',
      createLineSplitter((line) => this.handleStderrLine(line)),
    );
  }

  private handleStderrLine(line: string) {
    const nodeUrl = parseLoopbackWsUrl(NODE_LISTENING.exec(line)?.[1]);
    if (nodeUrl) return this.nodeReady.resolve(nodeUrl);
    const browserUrl = parseLoopbackWsUrl(BROWSER_LISTENING.exec(line)?.[1], '/devtools/browser/');
    if (browserUrl) return this.browserReady.resolve(browserUrl);
    const waiting = WAITS_FOR_DEBUGGER.exec(line)?.[1];
    if (waiting) return this.endingReady.resolve(waiting);
    if (line.trim()) this.keepLine(line);
  }

  private keepLine(line: string) {
    this.output.push(line.slice(0, 300));
    if (this.output.length > MAX_OUTPUT_LINES) this.output.shift();
  }

  private async failAtDeadline(): Promise<never> {
    const timeout = Promise.withResolvers<'timeout'>();
    const timer = setTimeout(() => timeout.resolve('timeout'), START_TIMEOUT_MS);
    const reason = await Promise.race([timeout.promise, this.exited.then(() => 'exit')]);
    clearTimeout(timer);
    const problem = reason === 'exit' ? 'The app quit while it started.' : 'The app did not start in 20 seconds.';
    throw Error(problem + this.describeOutput());
  }

  describeOutput() {
    const lines = this.output.filter((line) => !/debugg|DevTools|nodejs\.org/i.test(line));
    return lines.length ? '\nLast output:\n' + lines.join('\n') : '';
  }

  async waitForExit(timeoutMs: number) {
    const timeout = Promise.withResolvers<void>();
    const timer = setTimeout(timeout.resolve, timeoutMs);
    await Promise.race([this.exited, timeout.promise]);
    clearTimeout(timer);
  }

  /** Whatever still runs is killed, and the folder goes. */
  async end() {
    await terminateProcessGroup(this.process);
    await removeAppFolder(this.folder);
  }
}

/** Accepts only loopback WebSocket debugger addresses so untrusted app output cannot redirect CDP/Node connections. */
function parseLoopbackWsUrl(raw: string | undefined, requiredPathPrefix?: string) {
  if (!raw) return null;
  const parsed = URL.parse(raw);
  if (!parsed || parsed.protocol !== 'ws:') return null;
  if (!['127.0.0.1', '[::1]', 'localhost'].includes(parsed.hostname)) return null;
  if (requiredPathPrefix && !parsed.pathname.startsWith(requiredPathPrefix)) return null;
  return parsed.href;
}
