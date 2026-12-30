import type { AndroidBuild, AndroidLaunchInput } from '@probe/contract';
import type { SessionManagerOptions } from '../sessions/session-manager.ts';
import { AndroidRun } from './android-run.ts';
import { createAndroidSession } from './session-record.ts';
import { type AppNetwork, networkOf, requireNetwork } from './app-network.ts';
import { guardFor } from './guarded-controls.ts';
import { AndroidRunner } from './journey/run.ts';
import { describeBuild, verifyAndroid } from './verification.ts';
import { withServerReset } from './server-reset.ts';
import type { OpenAndroidDevice, OpenSignInDevice } from './device.ts';
import { AndroidSignIns, type SignInRequest } from './sign-in/android-sign-ins.ts';

/** Reserve one emulator from preflight through cleanup, including comparisons. */
export class AndroidSessions {
  readonly enabled: boolean;
  private readonly services: SessionManagerOptions;
  readonly signIns: AndroidSignIns;
  private readonly open: OpenAndroidDevice;
  private pending?: Promise<unknown>;
  active?: AndroidRun;

  constructor(services: SessionManagerOptions) {
    this.services = services;
    this.enabled = !!services.openAndroidDevice || process.env.PROBE_ANDROID === '1';
    this.open =
      services.openAndroidDevice ??
      (async (...input) => {
        const { openAndroidDevice } = await import('./driver/open-device.ts');
        return openAndroidDevice(...input);
      });
    const openSignIn: OpenSignInDevice = async (...input) => {
      const { openSignInDevice } = await import('./driver/open-device.ts');
      return openSignInDevice(...input);
    };
    const { store, shutdown, readSignInKey: readKey, openSignInDevice = openSignIn } = services;
    this.signIns = new AndroidSignIns({ store, shutdown, readKey, open: openSignInDevice });
  }

  /** Someone signs in themselves. The emulator is taken until the window is gone. */
  async openSignIn(request: SignInRequest) {
    this.requireAvailable();
    const { opened, closed } = this.signIns.openWindow(request, () => this.requireNetwork(networkOf(request)));
    this.pending = closed;
    void closed.then(() => {
      if (this.pending === closed) this.pending = undefined;
    });
    return opened;
  }

  launch(request: AndroidLaunchInput) {
    this.requireAvailable();
    const starting = this.start(request);
    this.pending = starting;
    return starting.finally(() => {
      if (this.pending === starting) this.pending = undefined;
    });
  }

  private async start(request: AndroidLaunchInput) {
    const { harnesses, shutdown, store } = this.services;
    const model = request.modelRef ? await harnesses.findModel(request.modelRef) : undefined;
    if (
      request.modelRef &&
      (!model || model.policy === 'blocked' || !['subscription', 'free', 'local'].includes(model.billing))
    )
      throw Error('Select an available subscription, free or local model for Android.');
    shutdown.throwIfAborted();
    const network = networkOf(request);
    await this.requireNetwork(network);
    const saved = request.signInId ? await this.signIns.open(request.signInId, network) : undefined;
    const controller = new AbortController();
    const signal = AbortSignal.any([shutdown, controller.signal]);
    const opened = await this.open(request.apk, signal, network, saved?.state);
    const device = withServerReset(opened, request.resetCommand, signal);
    try {
      shutdown.throwIfAborted();
      const session = createAndroidSession(store, device.build, request, model, saved?.user);
      const active = new AndroidRun(this.services, session, device, controller);
      this.active = active;
      this.pending = active.start(device, request.journey, model).finally(() => {
        this.active = undefined;
        this.pending = undefined;
      });
      return store.summarize(session);
    } catch (error) {
      controller.abort();
      await device.close();
      throw error;
    }
  }

  async verify(id: string, apk: string) {
    const { store, verifyReplays } = this.services;
    const { finding, result, build } = await this.replayOnBuild(id, apk, verifyReplays ?? store.settings.verifyReplays);
    return { ...finding, ...result, evidence: [...finding.evidence, describeBuild('Compared APK', build)] };
  }

  /** Replays a finding on a new device. Stores nothing: callers decide what the result means. */
  replayOnBuild(id: string, apk: string, attempts: number) {
    this.requireAvailable();
    const replaying = this.replay(id, apk, attempts);
    this.pending = replaying;
    return replaying.finally(() => {
      this.pending = undefined;
    });
  }

  private async replay(id: string, apk: string, attempts: number) {
    const { store, shutdown } = this.services;
    const finding = store.get('findings', id);
    const session = store.get('sessions', finding.sessionId);
    if (!finding.android || !session.android || !session.endedAt) throw Error('Choose a completed Android finding.');
    const network = networkOf({ localPorts: session.androidLocalPorts, hasInternet: session.androidHasInternet });
    await this.requireNetwork(network);
    const { signInId } = session.testers[0]!;
    const saved = signInId ? await this.signIns.open(signInId, network) : undefined;
    const limit = AbortSignal.timeout(replayLimitMs(finding.android.actions.length, attempts, !!saved));
    const signal = AbortSignal.any([shutdown, limit]);
    const opened = await this.open(apk, signal, network, saved?.state);
    const device = withServerReset(opened, session.androidResetCommand, signal);
    try {
      const { packageName, signer } = device.build;
      if (packageName !== session.android.packageName || signer !== session.android.signer)
        throw Error('Choose the same Android package signed by the original developer.');
      const runner = new AndroidRunner(device, signal, async () => signal.throwIfAborted());
      const result = await verifyAndroid(runner, finding, attempts, {
        isSameBuild: isSameBuild(device.build, session.android),
        guard: guardFor(session),
      });
      signal.throwIfAborted();
      return { finding, result, build: device.build };
    } catch (error) {
      if (limit.aborted) throw Error('The replays took too long, so there is no verdict.', { cause: error });
      throw error;
    } finally {
      await device.close();
    }
  }

  private async requireNetwork(network: AppNetwork) {
    await requireNetwork(network, Number(new URL(this.services.getEngineUrl()).port));
  }

  private requireAvailable() {
    this.services.shutdown.throwIfAborted();
    if (!this.enabled) throw Error('Android preview is off. Start Probe with PROBE_ANDROID=1.');
    if (this.pending) throw Error('Another Android run is using the emulator.');
  }

  async settled() {
    await Promise.allSettled([this.pending]);
  }
}

/** With code from a server, the same APK can be another build. */
const isSameBuild = (build: AndroidBuild, original: AndroidBuild) =>
  build.digest === original.digest && !build.isCodeServed;

/**
 * Generous: it only ends what hangs. An action can take 30 s to settle, and a verdict watches for 20 s more.
 * As a saved user the emulator starts again for every attempt.
 */
export function replayLimitMs(actionCount: number, attempts: number, isSignedIn = false) {
  const [startup, clearStart, action] = [10 * 60_000, (isSignedIn ? 5 : 2) * 60_000, 60_000];
  return startup + attempts * (clearStart + actionCount * action);
}
