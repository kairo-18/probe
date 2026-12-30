// The installed app: restart it clean, read its screen and act on it, always through the private ADB server.
// Commands for the device's shell are built from fixed words, whole numbers and names the manifest reader accepted.
import { fieldOfLabel } from '../journey/field-of-label.ts';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { AndroidAction, Box } from '@probe/contract';
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import { confineAdb } from '../../../../../eval/android/ownership/confinement.ts';
import { adbOf, environmentOf, serialOf, temporaryOf } from '../../../../../eval/android/ownership/side.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';
import type { AndroidNode, AndroidScreen, SignInSigns } from '../device.ts';
import { returnToBaseline } from './device-disk.ts';
import {
  APP_ENDED,
  AsksForPassword,
  DeviceError,
  ENDED_BY_ANDROID,
  NOT_SENT,
  ScreenNotReady,
  SIGN_IN_ENDED,
} from './device-error.ts';
import { findTarget } from './find-target.ts';
import type { PreparedDevice } from './prepare-device.ts';
import { wasEndedWithAnother } from './google-services.ts';
import { grantPermissions } from './permissions.ts';
import { ScreenReader } from './screen-reader.ts';
import { keepAppOnly, toJpeg } from './screen-picture.ts';
import { type FirstScreen, isSignedIn } from './sign-in-signs.ts';
import { listTexts, listTextsAroundFields, measureFocusedField, readElements, toNodes } from './view-tree.ts';
import { AppNotInFront, type Front, findTouchPoint, isCovered, isSameFront, readFront } from './windows.ts';

const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 30_000;
/** For a screen that is loading or changing. Another app in front seldom goes by itself. */
const [PATIENCE_MS, PATIENCE_ONLINE_MS, PATIENCE_ELSEWHERE_MS] = [12_000, 25_000, 4000];
const RETRY_MS = 500;
const FIRST_SCREEN_TIMEOUT_MS = 45_000;
/** A screen that never comes to rest is used as it is after this time. */
const REST_TIMEOUT_MS = 10_000;
/** Long enough for a server to say that it no longer knows the sign-in. */
const SIGN_IN_REST_MS = 6000;
const SIGN_IN_TIMEOUT_MS = 45_000;
const SWIPE_MS = 300;
/** Android takes half a second for a long press. */
const HOLD_MS = 1000;
/** A row can have a second line, a picture and a margin. */
const MAX_ROW_HEIGHTS = 6;
/** For the field to get the focus after the tap. */
const FOCUS_MS = 500;
/** In one command, which has to end in time. */
const MAX_KEYS = 100;

interface Point {
  x: number;
  y: number;
}

interface Observation {
  nodes: AndroidNode[];
  front: Front;
  captures: Buffer[];
  /** Where the account of the saved user is shown. */
  hidden: Box[];
}

export class AppOnDevice {
  private readonly device: PreparedDevice;
  private readonly signs?: SignInSigns;
  private readonly reader: ScreenReader;
  /** The disk is already as it was saved. */
  private isUntouched = true;

  /** `signs` belong to the saved user whose state the device was started from. */
  constructor(device: PreparedDevice, signs?: SignInSigns) {
    this.device = device;
    this.signs = signs;
    this.reader = new ScreenReader(device.side, device.readerProgram);
  }

  async reset(): Promise<AndroidScreen> {
    if (this.signs) {
      await this.returnToUser();
    } else {
      await this.clearData();
      await this.start();
    }
    await this.waitForFirstScreen();
    return this.read({ withPicture: false });
  }

  /** The app could have changed anything, also what Android keeps for it, so the whole disk goes back. */
  private async returnToUser() {
    const { side, guest, update } = this.device;
    if (!this.isUntouched) {
      this.reader.stop();
      await guest.cutPower();
      await returnToBaseline(side);
      await guest.start();
      await update();
    }
    this.isUntouched = false;
    await this.confirmUser();
  }

  /** Ends the app and starts it as it is. */
  async confirmUser() {
    if (!this.signs) throw new DeviceError('There is no saved user to confirm');
    await this.stop();
    await this.start();
    if (!isSignedIn(await this.readFirstScreen(), this.signs)) throw new DeviceError(SIGN_IN_ENDED);
  }

  async stop() {
    await runOnDevice(this.device.side, ['shell', 'am', 'force-stop', `'${this.device.build.packageName}'`]);
  }

  /** Clearing the data also ends the app and takes back its permissions. */
  async clearData() {
    const { side, build } = this.device;
    const cleared = await runOnDevice(side, ['shell', 'pm', 'clear', `'${build.packageName}'`]);
    if (cleared !== 'Success') throw new DeviceError('Android could not clear the data of the app');
  }

  async start() {
    const { side, launcher, build } = this.device;
    await grantPermissions(side, build.packageName);
    const launch = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER'];
    // The name of a nested class holds a dollar sign, which the device's shell would replace.
    const started = await runOnDevice(side, ['shell', 'am', 'start', '-W', ...launch, '-n', `'${launcher}'`]);
    if (!/^Status: (ok|timeout)\s*$/m.test(started)) throw new DeviceError('Android could not start the app');
  }

  /**
   * What the app shows once it has come to rest, in its own words. Only for telling whether somebody is signed in.
   * An app can show its first screen and then find out that its server no longer knows it, so this takes a while.
   */
  readFirstScreen(): Promise<FirstScreen> {
    return this.whenAtRest(async () => {
      try {
        return listTexts((await this.readTree()).elements);
      } catch (error) {
        if (error instanceof AsksForPassword) return null;
        throw error;
      }
    });
  }

  /** After clearData only: a person's sign-in screen is never read, not even the labels on it. */
  readSignedOutScreen(): Promise<string[]> {
    return this.whenAtRest(async () => listTextsAroundFields(await this.reader.read(), this.device.build.packageName));
  }

  /**
   * An app that is still loading is not at rest either. One that never stops moving counts after a while, but only
   * once it has been readable for as long as every other has to rest: its server may just be answering.
   */
  private async whenAtRest<Shown>(look: () => Promise<Shown>): Promise<Shown> {
    const deadline = Date.now() + SIGN_IN_TIMEOUT_MS;
    const isOver = () => Date.now() >= deadline;
    let last: { shown: Shown; since: number; readableSince: number } | null = null;
    for (;;) {
      const shown = await this.whenReady(look).catch((error: unknown) => {
        if (error instanceof ScreenNotReady && !isOver()) return undefined;
        throw error;
      });
      const now = Date.now();
      if (shown === undefined) last = null;
      else if (!last) last = { shown, since: now, readableSince: now };
      else if (JSON.stringify(shown) !== JSON.stringify(last.shown))
        last = { shown, since: now, readableSince: last.readableSince };
      if (last && now - (isOver() ? last.readableSince : last.since) >= SIGN_IN_REST_MS) return last.shown;
      await sleep(RETRY_MS, undefined, { signal: work.signal });
    }
  }

  async read({ withPicture } = { withPicture: true }): Promise<AndroidScreen> {
    const { nodes, front, captures, hidden } = await this.observe(withPicture);
    if (!withPicture) return { nodes };
    const picture = keepAppOnly(captures, front, hidden);
    const folder = temporaryOf(this.device.side);
    // The picture is extra. The controls alone are a complete answer.
    const jpeg = picture && (await toJpeg(picture, folder, work.signal).catch(() => null));
    work.signal.throwIfAborted();
    return jpeg ? { nodes, jpeg } : { nodes };
  }

  async act(action: AndroidAction) {
    if (action.kind === 'tap') return this.tap(action.target);
    if (action.kind === 'hold') return this.press(action.target, HOLD_MS);
    if (action.kind === 'type') return this.type(action.target, action.text);
    if (action.kind === 'swipe' && action.target) return this.swipeOver(action.target, action.direction);
    const front = await this.readFront();
    if (action.kind === 'back') {
      await this.input(['keyevent', 'KEYCODE_BACK']);
      return;
    }
    await this.drag(front, swipePath(front.focused.box, action.direction));
  }

  /** Whatever is in front: it can be a screen that Probe does not read, or another app that this one opened. */
  async pressBack() {
    await this.input(['keyevent', 'KEYCODE_BACK']);
  }

  private tap(target: string) {
    return this.press(target);
  }

  private async press(target: string, durationMs = 0, pick = (_: AndroidNode[], control: AndroidNode) => control) {
    // The last thing an observation does is to look at the windows again, so nothing comes between that and the tap.
    const { nodes, front } = await this.observe(false);
    const { box, enabled } = pick(nodes, findTarget(nodes, target));
    if (!enabled) throw new DeviceError('That control is disabled');
    const point = findTouchPoint(front, box);
    if (!point) throw new DeviceError(`Something covers that control, ${NOT_SENT}`);
    const place = [point.x, point.y].map(String);
    // A swipe that goes nowhere is how a finger that stays is told to Android.
    await this.input(durationMs ? ['swipe', ...place, ...place, String(durationMs)] : ['tap', ...place]);
  }

  /** The label can be short, but the row it stands in goes across the app. */
  private async swipeOver(target: string, direction: 'up' | 'down' | 'left' | 'right') {
    const { nodes, front } = await this.observe(false);
    const { box } = findTarget(nodes, target);
    const isAcross = direction === 'left' || direction === 'right';
    const { focused } = front;
    const row = isAcross ? findRow(nodes, box, focused.box) : { ...focused.box, x: box.x, w: box.w };
    await this.drag(front, swipePath(row, direction));
  }

  private async drag(front: Front, [start, end]: [Point, Point]) {
    if (isCovered(front, start)) throw new DeviceError(`Something covers the app, ${NOT_SENT}`);
    await this.input(['swipe', ...[start.x, start.y, end.x, end.y, SWIPE_MS].map(String)]);
  }

  /** The keyboard's keys go to the field with the focus. Its old text is deleted there: not every app knows Ctrl+A. */
  private async type(target: string, text: string) {
    const words = quoteForShell(text);
    await this.press(target, 0, fieldOfLabel);
    await sleep(FOCUS_MS, undefined, { signal: work.signal });
    // From the end of a line backwards, then whatever stands in the lines below.
    if (await this.erase('KEYCODE_DEL')) await this.erase('KEYCODE_FORWARD_DEL');
    await this.input(['text', words]);
  }

  /** Until nothing gets shorter any more. Returns how much is left, which can be the hint of an empty field. */
  private async erase(key: 'KEYCODE_DEL' | 'KEYCODE_FORWARD_DEL') {
    for (let last = Infinity; ;) {
      const length = await this.whenReady(async () => {
        await this.readFront();
        return measureFocusedField(await this.reader.read(), this.device.build.packageName);
      });
      if (length === 0 || length >= last) return length;
      last = length;
      const keys = Array.from({ length: Math.min(length, MAX_KEYS) }, () => key);
      await this.input(['keyevent', 'KEYCODE_MOVE_END', ...keys]);
    }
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

  private observe(withPicture: boolean): Promise<Observation> {
    return this.whenReady(async () => {
      const { elements, front, captures } = await this.readTree(withPicture);
      return { ...toNodes(elements, this.signs?.accountText), front, captures };
    });
  }

  /** A screen that is changing gets a few more chances. A protected one does not. */
  private async whenReady<Result>(look: () => Promise<Result>): Promise<Result> {
    const startedAt = Date.now();
    for (;;) {
      try {
        return await look();
      } catch (error) {
        if (!(error instanceof ScreenNotReady)) throw error;
        const loadingMs = this.device.isOnline ? PATIENCE_ONLINE_MS : PATIENCE_MS;
        const patienceMs = error instanceof AppNotInFront ? PATIENCE_ELSEWHERE_MS : loadingMs;
        if (Date.now() - startedAt >= patienceMs) throw await this.explainAbsence(error);
      }
      await sleep(RETRY_MS, undefined, { signal: work.signal });
    }
  }

  private async readTree(withPicture = false) {
    const before = await this.readFront();
    const captures = withPicture ? [await this.ask(['exec-out', 'screencap'])] : [];
    const elements = readElements(await this.reader.read(), this.device.build.packageName);
    if (withPicture) captures.push(await this.ask(['exec-out', 'screencap']));
    const front = await this.readFront();
    if (!isSameFront(before, front)) throw new ScreenNotReady('The screen keeps changing');
    return { elements, front, captures };
  }

  private async readFront() {
    // An app chooses the titles of its windows, so it may not know what stands between the answers.
    const between = randomUUID();
    const answer = await this.ask(['shell', `dumpsys window windows; echo ${between}; dumpsys window displays`]);
    const [windows = '', displays = '', ...more] = answer.toString('utf8').split(between);
    if (more.length) throw new DeviceError('Android described its windows in an unknown way');
    return readFront(windows, displays, this.device.build.packageName);
  }

  /** A crash also leaves another app in front. */
  private async explainAbsence(error: ScreenNotReady) {
    if (!(error instanceof AppNotInFront)) return error;
    // pidof fails when it finds nothing, so the answer is made of words instead.
    const command = `pidof '${this.device.build.packageName}' >/dev/null && echo running || echo ended`;
    const state = await runOnDevice(this.device.side, ['shell', command]);
    if (state !== 'ended') return error;
    const { side, build } = this.device;
    return new DeviceError((await wasEndedWithAnother(side, build.packageName)) ? ENDED_BY_ANDROID : APP_ENDED);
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

/** The widest box around the label that is not much higher: a card or cell. Without one, the width of the app. */
function findRow(nodes: AndroidNode[], label: Box, app: Box): Box {
  const rows = nodes
    .map(({ box }) => box)
    .filter((box) => box.w > label.w && box.h <= label.h * MAX_ROW_HEIGHTS)
    .filter((box) => box.x <= label.x && box.y <= label.y)
    .filter((box) => box.x + box.w >= label.x + label.w && box.y + box.h >= label.y + label.h);
  return rows.toSorted((one, two) => two.w - one.w)[0] ?? { ...app, y: label.y, h: label.h };
}

/** The direction in which the finger moves: `up` shows what is further down. Away from the edges, which mean "back". */
export function swipePath({ x, y, w, h }: Box, direction: 'up' | 'down' | 'left' | 'right'): [Point, Point] {
  const place = (across: number, down: number) => ({ x: Math.round(x + w * across), y: Math.round(y + h * down) });
  if (direction === 'up') return [place(0.5, 0.7), place(0.5, 0.3)];
  if (direction === 'down') return [place(0.5, 0.3), place(0.5, 0.7)];
  if (direction === 'left') return [place(0.8, 0.5), place(0.2, 0.5)];
  return [place(0.2, 0.5), place(0.8, 0.5)];
}
