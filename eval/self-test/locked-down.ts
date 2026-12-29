// First code of the engine in the copy of Probe under test. Testers can use everything that Probe offers, also start
// commands and coding agents, so the copy may not start a program or reach a server. Only the browser for the sample
// site is left. It also refuses to run outside of a tested profile, where it would use the user's own data.
import childProcess, { type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';

/** Replaced by build-copy.ts. */
declare const BROWSERS_PATH: string;
declare const COPY_HOME: string;

const NOT_A_PROGRAM = '/not-available-in-this-copy';

if (!homedir().startsWith(COPY_HOME)) throw Error('This copy of Probe only runs under test.');
// Read when Playwright loads. The browsers are not in the home folder of the copy.
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS_PATH;
// Otherwise the copy would offer the user's coding agents, and fail to start them.
process.env.PATH = '';
allowOnlyBrowsers();
const engine = './engine-copy.mjs';
await import(engine);

function allowOnlyBrowsers() {
  const { spawn, execFile } = childProcess;
  const allowed = (file: string) => (file.startsWith(BROWSERS_PATH + '/') ? file : NOT_A_PROGRAM);
  const refuse = () => {
    throw Error('Programs cannot be started in this copy.');
  };
  Object.assign(childProcess, {
    spawn: (file: string, ...rest: unknown[]): ChildProcess =>
      Reflect.apply(spawn, childProcess, [allowed(file), ...rest.map(withoutShell)]),
    execFile: (file: string, ...rest: unknown[]): ChildProcess =>
      Reflect.apply(execFile, childProcess, [allowed(file), ...rest.map(withoutShell)]),
    exec: refuse,
    execSync: refuse,
    execFileSync: refuse,
    spawnSync: refuse,
    fork: refuse,
  });
  syncBuiltinESMExports();
}

/** A shell would run what is in the arguments. */
function withoutShell(option: unknown) {
  if (!option || typeof option !== 'object' || Array.isArray(option)) return option;
  return { ...option, shell: false };
}
