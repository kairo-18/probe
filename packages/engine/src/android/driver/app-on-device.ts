// The installed app: restart it clean, read its screen and act on it, always through the private ADB server.
// Commands for the device's shell are built from fixed words, whole numbers and names the manifest reader accepted.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { AndroidAction, Box } from '@probe/contract';
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import { confineAdb } from '../../../../../eval/android/ownership/confinement.ts';
import { adbOf, environmentOf, serialOf } from '../../../../../eval/android/ownership/side.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';
import type { AndroidNode, AndroidScreen } from '../device.ts';
import { APP_ENDED, DeviceError, NOT_SENT, ScreenNotReady } from './device-error.ts';
import { findTarget } from './find-target.ts';
import type { PreparedDevice } from './prepare-device.ts';
import { keepAppOnly, toJpeg } from './screen-picture.ts';
import { readNodes } from './view-tree.ts';
import { AppNotInFront, type Front, isCovered, isSameFront, readFront } from './windows.ts';

const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 30_000;
const READ_ATTEMPTS = 4;
const RETRY_MS = 500;
const FIRST_SCREEN_TIMEOUT_MS = 45_000;
/** A screen that never comes to rest is used as it is after this time. */
const REST_TIMEOUT_MS = 10_000;
const SWIPE_MS = 300;
/** For the field to get the focus after the tap. */
const FOCUS_MS = 500;

interface Point {
  x: number;
  y: number;
}

interface Observation {
  nodes: AndroidNode[];
  front: Front;
  captures: Buffer[];
}

export class AppOnDevice {
  private readonly device: PreparedDevice;

  constructor(device: PreparedDevice) {
    this.device = device;
  }

  /** Clearing the data also ends the app and takes back its permissions. */
  async reset(): Promise<AndroidScreen> {
    const { side, build, launcher } = this.device;
    const cleared = await runOnDevice(side, ['shell', 'pm', 'clear', `'${build.packageName}'`]);
    if (cleared !== 'Success') throw new DeviceError('Android could not clear the data of the app');
    const launch = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER'];
    // The name of a nested class holds a dollar sign, which the device's shell would replace.
    const started = await runOnDevice(side, ['shell', 'am', 'start', '-W', ...launch, '-n', `'${launcher}'`]);
    if (!/^Status: (ok|timeout)\s*$/m.test(started)) throw new DeviceError('Android could not start the app');
    await this.waitForFirstScreen();
    return this.read({ withPicture: false });
  }

  async read({ withPicture } = { withPicture: true }): Promise<AndroidScreen> {
    const { nodes, front, captures } = await this.observe(withPicture);
    if (!withPicture) return { nodes };
    const picture = keepAppOnly(captures, front);
    const folder = path.join(this.device.side.folder, 'tmp');
    // The picture is extra. The controls alone are a complete answer.
    const jpeg = picture && (await toJpeg(picture, folder, work.signal).catch(() => null));
    work.signal.throwIfAborted();
    return jpeg ? { nodes, jpeg } : { nodes };
  }

  async act(action: AndroidAction) {
    if (action.kind === 'tap') return this.tap(action.target);
    if (action.kind === 'type') return this.type(action.target, action.text);
    const front = await this.readFront();
    if (action.kind === 'back') {
      await this.input(['keyevent', 'KEYCODE_BACK']);
      return;
    }
    const [start, end] = swipePath(front.focused.box, action.direction);
    if (isCovered(front, start)) throw new DeviceError(`Something covers the app, ${NOT_SENT}`);
    await this.input(['swipe', ...[start.x, start.y, end.x, end.y, SWIPE_MS].map(String)]);
  }

  private async tap(target: string) {
    // The last thing an observation does is to look at the windows again, so nothing comes between that and the tap.
    const { nodes, front } = await this.observe(false);
    const { box, enabled } = findTarget(nodes, target);
    if (!enabled) throw new DeviceError('That control is disabled');
    const point = centreOf(box);
    if (isCovered(front, point)) throw new DeviceError(`Something covers that control, ${NOT_SENT}`);
    await this.input(['tap', String(point.x), String(point.y)]);
  }

  /** The keyboard's keys go to the field with the focus, so its old text is selected and then replaced. */
  private async type(target: string, text: string) {
    const words = quoteForShell(text);
    await this.tap(target);
    await sleep(FOCUS_MS, undefined, { signal: work.signal });
    await this.readFront();
    await this.input(['keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A']);
    await this.input(['text', words]);
  }

  private async waitForFirstScreen() {
    const startedAt = Date.now();
    let previous = '';
    while (Date.now() - startedAt < FIRST_SCREEN_TIMEOUT_MS) {
      let nodes: AndroidNode[];
      try {
        ({ nodes } = await this.observe(false));
      } catch (error) {
        if (!(error instanceof ScreenNotReady)) throw error;
        await sleep(RETRY_MS, undefined, { signal: work.signal });
        continue;
      }
      const current = JSON.stringify(nodes);
      const isAtRest = current === previous || Date.now() - startedAt > REST_TIMEOUT_MS;
      if (nodes.length > 0 && isAtRest) return;
      previous = current;
      await sleep(RETRY_MS, undefined, { signal: work.signal });
    }
    throw new DeviceError('The app did not show a usable screen');
  }

  /** A screen that is changing gets a few more chances. A protected one does not. */
  private async observe(withPicture: boolean): Promise<Observation> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.observeOnce(withPicture);
      } catch (error) {
        if (!(error instanceof ScreenNotReady)) throw error;
        if (attempt === READ_ATTEMPTS) throw await this.explainAbsence(error);
      }
      await sleep(RETRY_MS, undefined, { signal: work.signal });
    }
  }

  private async observeOnce(withPicture: boolean): Promise<Observation> {
    const before = await this.readFront();
    const captures = withPicture ? [await this.ask(['exec-out', 'screencap'])] : [];
    const dump = await this.ask(['exec-out', 'uiautomator', 'dump', '/dev/tty']);
    const nodes = readNodes(dump.toString('utf8'), this.device.build.packageName);
    if (withPicture) captures.push(await this.ask(['exec-out', 'screencap']));
    const front = await this.readFront();
    if (!isSameFront(before, front)) throw new ScreenNotReady('The screen keeps changing');
    return { nodes, front, captures };
  }

  private async readFront() {
    const windows = await this.ask(['shell', 'dumpsys', 'window', 'windows']);
    const displays = await this.ask(['shell', 'dumpsys', 'window', 'displays']);
    return readFront(windows.toString('utf8'), displays.toString('utf8'), this.device.build.packageName);
  }

  /** A crash also leaves another app in front. */
  private async explainAbsence(error: ScreenNotReady) {
    if (!(error instanceof AppNotInFront)) return error;
    // pidof fails when it finds nothing, so the answer is made of words instead.
    const command = `pidof '${this.device.build.packageName}' >/dev/null && echo running || echo ended`;
    const state = await runOnDevice(this.device.side, ['shell', command]);
    return state === 'ended' ? new DeviceError(APP_ENDED) : error;
  }

  private input(words: string[]) {
    return runOnDevice(this.device.side, ['shell', 'input', ...words]);
  }

  /** Like runOnDevice, for answers that are large or not text. */
  private async ask(args: string[]): Promise<Buffer> {
    const { side } = this.device;
    const server = ['-P', String(side.serverPort), '-s', serialOf(side)];
    const { stdout } = await run('/usr/bin/sandbox-exec', ['-p', confineAdb(side), adbOf(side), ...server, ...args], {
      env: environmentOf(side),
      cwd: side.folder,
      encoding: 'buffer',
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      signal: work.signal,
    });
    return stdout;
  }
}

/** `input text` has keys for printable ASCII only, and reads %s as a space. Quotes keep the rest from the shell. */
export function quoteForShell(text: string) {
  if (!/^[\x20-\x7e]+$/.test(text))
    throw new DeviceError('Probe can only type letters without accents, digits and signs');
  if (text.includes('%s')) throw new DeviceError('Probe cannot type %s');
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

function centreOf({ x, y, w, h }: Box): Point {
  return { x: Math.floor(x + w / 2), y: Math.floor(y + h / 2) };
}

/** The direction in which the finger moves: `up` shows what is further down. Away from the edges, which mean "back". */
export function swipePath({ x, y, w, h }: Box, direction: 'up' | 'down' | 'left' | 'right'): [Point, Point] {
  const place = (across: number, down: number) => ({ x: Math.round(x + w * across), y: Math.round(y + h * down) });
  if (direction === 'up') return [place(0.5, 0.7), place(0.5, 0.3)];
  if (direction === 'down') return [place(0.5, 0.3), place(0.5, 0.7)];
  if (direction === 'left') return [place(0.8, 0.5), place(0.2, 0.5)];
  return [place(0.2, 0.5), place(0.8, 0.5)];
}
