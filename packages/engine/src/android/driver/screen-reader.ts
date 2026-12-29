// Asks the device what is on its screen, through a small program that stays there: screen-reader/ScreenReader.java.
// It starts with the first question, so nothing of it runs while a person signs in.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import { confineAdb } from '../../../../../eval/android/ownership/confinement.ts';
import { type Side, adbOf, environmentOf, serialOf } from '../../../../../eval/android/ownership/side.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';
import { ScreenNotReady } from './device-error.ts';

const run = promisify(execFile);
const SOURCE = path.join(import.meta.dirname, 'screen-reader', 'ScreenReader.java');
const [PROGRAM, PROCESS] = ['/data/local/tmp/probe-reader.jar', '/data/local/tmp/probe-reader.pid'];
/** Android lets only one program read the screen, and one that hangs does not notice that its connection is gone. */
const END_LAST = `kill -9 $(cat ${PROCESS} 2>/dev/null) 2>/dev/null; true`;
const START = `echo $$ >${PROCESS}; CLASSPATH=/system/framework/uiautomator.jar:${PROGRAM} exec app_process / ScreenReader`;
/** The first answer also waits for the start of the program. */
const ANSWER_TIMEOUT_MS = 15_000;
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;

/** With the private copies of Java and the build tools, which takes a second. Returns the program for the device. */
export async function buildScreenReader(folder: string, javaHome: string, buildTools: string) {
  const classes = path.join(folder, 'screen-reader');
  await mkdir(classes, { mode: 0o700 });
  const env = { PATH: `${javaHome}/bin:/usr/bin:/bin`, JAVA_HOME: javaHome, HOME: folder, TMPDIR: folder };
  const options = { env, cwd: folder, timeout: 60_000, signal: work.signal };
  await run(path.join(javaHome, 'bin', 'javac'), ['--release', '11', '-d', classes, SOURCE], options);
  const program = path.join(classes, 'reader.jar');
  const compiled = (await readdir(classes)).filter((file) => file.endsWith('.class'));
  await run(
    path.join(buildTools, 'd8'),
    ['--min-api', '34', '--output', program, ...compiled.map((file) => path.join(classes, file))],
    options,
  );
  return program;
}

export class ScreenReader {
  private readonly side: Side;
  private readonly program: string;
  private running: ChildProcess | null = null;
  private received = Buffer.alloc(0);

  constructor(side: Side, program: string) {
    this.side = side;
    this.program = program;
  }

  /** The same XML as `uiautomator dump`. One question at a time. */
  async read(): Promise<string> {
    try {
      const reader = await this.start();
      reader.stdin!.write('read\n');
      return await this.receive(reader);
    } catch {
      // Another answer could still be on its way, and would be taken for the next one.
      this.stop();
      work.signal.throwIfAborted();
      throw new ScreenNotReady('The screen could not be read');
    }
  }

  /** Needed when the device is started again: its programs are gone, but the connection may not say so at once. */
  stop() {
    this.running?.kill('SIGKILL');
    this.running = null;
  }

  private async start() {
    if (this.running) return this.running;
    const { side } = this;
    await runOnDevice(side, ['shell', END_LAST]);
    await runOnDevice(side, ['push', this.program, PROGRAM]);
    work.signal.throwIfAborted();
    const command = [adbOf(side), '-P', String(side.serverPort), '-s', serialOf(side), 'shell', '-T', START];
    const reader = spawn('/usr/bin/sandbox-exec', ['-p', confineAdb(side), ...command], {
      env: environmentOf(side),
      cwd: side.folder,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    reader.stdin.on('error', () => {}); // its exit says why
    const forget = () => {
      if (this.running === reader) this.running = null;
    };
    reader.once('exit', forget).once('error', forget);
    this.received = Buffer.alloc(0);
    this.running = reader;
    return reader;
  }

  /** The length in bytes on a line of its own, then the answer. */
  private async receive(reader: ChildProcess) {
    const limit = AbortSignal.any([work.signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]);
    const ended = new AbortController();
    const end = () => ended.abort();
    reader.once('exit', end);
    try {
      for (;;) {
        const answer = takeAnswer(this.received);
        if (answer) {
          this.received = answer.rest;
          return answer.text;
        }
        const [part] = (await once(reader.stdout!, 'data', { signal: AbortSignal.any([limit, ended.signal]) })) as [
          Buffer,
        ];
        this.received = Buffer.concat([this.received, part]);
      }
    } finally {
      reader.off('exit', end);
    }
  }
}

/** Null while a part is missing. */
export function takeAnswer(received: Buffer) {
  const lineEnd = received.indexOf('\n');
  if (lineEnd < 0 && received.length < 12) return null;
  const digits = received.toString('latin1', 0, Math.max(lineEnd, 0));
  const length = Number(digits);
  if (!/^\d{1,9}$/.test(digits) || length > MAX_ANSWER_BYTES) throw Error('The reader gave an unknown answer');
  const start = lineEnd + 1;
  if (received.length < start + length) return null;
  return {
    text: received.toString('utf8', start, start + length),
    rest: Buffer.from(received.subarray(start + length)),
  };
}
