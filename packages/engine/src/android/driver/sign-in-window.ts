// A device in which a person signs in, behind the same wall as every other. From the start of the app until it is shut
// down, nothing reads its screen, its log or its clipboard. What is learnt about the sign-in comes from copies of its
// disk, started later without a window.
import { rm } from 'node:fs/promises';
import { work } from '../../../../../eval/android/ownership/work.ts';
import type { SealedDevice, SignInSigns } from '../device.ts';
import { AppOnDevice } from './app-on-device.ts';
import { keepBaseline, returnToBaseline, sealBaseline } from './device-disk.ts';
import { DeviceError } from './device-error.ts';
import type { GuestHooks } from './guest.ts';
import { type PreparedDevice, TOOLS } from './prepare-device.ts';
import { findSigns } from './sign-in-signs.ts';
import { PrivateScreen } from './private-controls.ts';

export class SignInWindow {
  private readonly device: PreparedDevice;
  private readonly hooks: GuestHooks;

  constructor(device: PreparedDevice, hooks: GuestHooks) {
    this.device = device;
    this.hooks = hooks;
  }

  async open() {
    this.hooks.enterStep('starting the app');
    await new AppOnDevice(this.device).start();
  }

  async save(target: SealedDevice, accountText?: string): Promise<SignInSigns> {
    const { side } = this.device;
    await this.orGiveUp(() => this.shutDown());
    try {
      const signs = await this.learnSigns(accountText);
      this.hooks.enterStep('encrypting the sign-in');
      await sealBaseline(side, target);
      return signs;
    } catch (error) {
      await rm(target.file, { force: true });
      work.signal.throwIfAborted();
      await this.orGiveUp(() => this.reopen());
      throw error;
    }
  }

  private async shutDown() {
    this.hooks.enterStep('shutting the emulator down');
    await this.device.guest.shutDown();
    await keepBaseline(this.device.side);
  }

  /** The person goes on from where they saved. */
  private async reopen() {
    const { guest, side } = this.device;
    await guest.cutPower();
    await returnToBaseline(side);
    await guest.start({ isVisible: true });
    await this.open();
  }

  /** Without a window there is nothing to go on with, and whoever waits for it has to hear that. */
  private async orGiveUp(step: () => Promise<void>) {
    try {
      await step();
    } catch (error) {
      this.hooks.giveUp(new DeviceError('The sign-in window was lost, so nothing was saved. Sign in again'));
      throw error;
    }
  }

  /** Both copies present the same saved token to the server, as every later run will. */
  private async learnSigns(accountText?: string): Promise<SignInSigns> {
    const { guest } = this.device;
    const first = await this.startCopy(accountText);
    // The next copy says nothing more about an app that already asks to sign in.
    if (!first.shown) return { ...findSigns([null, null], []), tools: TOOLS };
    await guest.cutPower();
    const second = await this.startCopy(accountText);
    await second.app.clearData();
    await second.app.start();
    const signedOut = await second.app.readSignedOutScreen();
    const signs = findSigns([first.shown, second.shown], signedOut, accountText);
    await guest.cutPower();
    return { ...signs, tools: TOOLS };
  }

  private async startCopy(accountText?: string) {
    const { guest, side } = this.device;
    this.hooks.enterStep('trying the sign-in on a copy');
    await returnToBaseline(side);
    await guest.start();
    const signs = { signedIn: [], signedOut: [], tools: TOOLS, ...(accountText ? { accountText } : {}) };
    const app = new AppOnDevice(this.device, signs);
    await app.start();
    const shown = await app.readFirstScreen();
    if (shown) await requireReadable(app);
    return { app, shown };
  }
}

/** Probe does not read a screen with a password or card number, so as the first one it would end every run. */
async function requireReadable(app: AppOnDevice) {
  await app.read({ withPicture: false }).catch((error: unknown) => {
    if (!(error instanceof PrivateScreen)) throw error;
    throw new DeviceError(
      'The first screen shows a password, a card number or a very long text, and Probe does not read such a screen. Open another one before you save',
      { cause: error },
    );
  });
}
