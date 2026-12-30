// The running emulator of one session. It can be shut down and started again, always behind a wall proven anew.
import { type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  askToConnect,
  hasEnded,
  listsOnlyOwnDevice,
  runOnDevice,
  startServer,
} from '../../../../../eval/android/ownership/adb-server.ts';
import { startEmulator, waitForBoot } from '../../../../../eval/android/ownership/emulator.ts';
import type { Side } from '../../../../../eval/android/ownership/side.ts';
import { waitUntil } from '../../../../../eval/android/ownership/wait-until.ts';
import type { AndroidSite } from '@probe/contract';
import { type AppNetwork, OFFLINE } from '../app-network.ts';
import { DeviceError } from './device-error.ts';
import { type Gateway, openGateway } from './gateway.ts';
import { findGoogleProcess, waitForNewGoogleProcess } from './google-services.ts';
import { insist } from './insist.ts';
import { confineGuest, confineWindow, openWitnesses, proveWall, tryInShellOf } from './network-wall.ts';
import { SiteList } from './site-list.ts';
import { createWindowSdk } from './window-sdk.ts';

const SHUTDOWN_TIMEOUT_MS = 60_000;

export interface GuestHooks {
  enterStep: (name: string) => void;
  /** The device ended without being asked to. */
  giveUp: (reason: DeviceError) => void;
  /** The device used the internet. Each site is told once. */
  onSite?: (site: AndroidSite) => void;
}

export class Guest {
  private readonly side: Side;
  private readonly network: AppNetwork;
  private readonly sites: SiteList;
  private gateway?: Gateway;
  /** Of Google Play services, as Android started it. */
  private googleProcess = '';
  private readonly hooks: GuestHooks;
  private emulator: ChildProcess | null = null;
  private hasServer = false;

  constructor(side: Side, network: AppNetwork = OFFLINE, hooks: GuestHooks) {
    this.side = side;
    this.network = network;
    this.sites = new SiteList((site) => hooks.onSite?.(site));
    this.hooks = hooks;
  }

  /** From the disk of the device as it is. */
  async start({ isVisible = false } = {}) {
    const { side, network, hooks } = this;
    const { localPorts, hasInternet } = network;
    hooks.enterStep('starting the emulator');
    const witnesses = await openWitnesses(localPorts);
    try {
      const ports = [...localPorts, witnesses.allowed.port];
      this.gateway?.close();
      if (hasInternet) this.gateway = await openGateway({ localPorts: ports, onSite: (site) => this.sites.add(site) });
      await this.boot(ports, isVisible);
      hooks.enterStep('checking the network limits');
      // A disk that was used without servers is still in airplane mode, where silence would prove nothing.
      await insist(() => runOnDevice(side, ['shell', 'cmd', 'connectivity', 'airplane-mode', 'disable']));
      await Promise.all([proveWall(tryInShellOf(side), witnesses), insist(() => settleDevice(side))]);
    } finally {
      witnesses.closeOthers();
    }
    await this.connectServers();
    if (hasInternet) this.googleProcess = await insist(() => findGoogleProcess(side));
  }

  /** Before the first start of an app on a fresh device. */
  async waitForGoogleServices() {
    if (this.network.hasInternet) await waitForNewGoogleProcess(this.side, this.googleProcess);
  }

  /** Leaves out what Android itself connected to until now. */
  startSiteList() {
    this.sites.start();
  }

  /** As a person would, so that everything the app saved is on the disk. */
  async shutDown() {
    const emulator = this.expectEnd();
    // The connection can break before the answer.
    await runOnDevice(this.side, ['shell', 'reboot', '-p']).catch(() => {});
    await waitUntil('the emulator to shut down', SHUTDOWN_TIMEOUT_MS, async () => hasEnded(emulator));
    await this.waitForGoodbye();
  }

  /** For a disk that is thrown away. */
  async cutPower() {
    if (!this.emulator) return;
    const emulator = this.expectEnd();
    if (!hasEnded(emulator)) {
      const ended = once(emulator, 'exit');
      emulator.kill('SIGKILL');
      await ended;
    }
    await this.waitForGoodbye();
  }

  private expectEnd() {
    const { emulator } = this;
    if (!emulator) throw new DeviceError('The emulator is not running');
    this.emulator = null;
    return emulator;
  }

  /** Otherwise the next one could be taken for the last. */
  private async waitForGoodbye() {
    await waitUntil(
      'the end of the connection',
      SHUTDOWN_TIMEOUT_MS,
      async () => !(await listsOnlyOwnDevice(this.side)),
    );
  }

  private async boot(ports: number[], isVisible: boolean) {
    const { side, hooks } = this;
    if (!this.hasServer) {
      const server = await startServer(side);
      server.once('exit', () => hooks.giveUp(new DeviceError('The private ADB server ended')));
      this.hasServer = true;
    }
    const reach = { ports, gatewayPort: this.gateway?.port };
    const wall = isVisible ? confineWindow(side, reach) : confineGuest(side, reach);
    const windowSdk = isVisible ? await createWindowSdk(side) : undefined;
    const emulator = startEmulator(side, wall, { windowSdk, proxyPort: reach.gatewayPort });
    this.emulator = emulator;
    emulator.once('exit', () => {
      if (this.emulator === emulator) hooks.giveUp(new DeviceError('The emulator ended'));
    });
    const introduction = introduceEmulator(side);
    try {
      await waitForBoot(side, emulator);
    } finally {
      clearInterval(introduction);
    }
    if (!(await listsOnlyOwnDevice(side))) throw new DeviceError('The private ADB server lists another device');
  }

  /** `localhost` in the app is the device itself. This is what React Native and others use to reach their server. */
  private async connectServers() {
    const { localPorts, hasInternet } = this.network;
    if (localPorts.length === 0 && !hasInternet) return goOffline(this.side);
    for (const port of localPorts) await runOnDevice(this.side, ['reverse', `tcp:${port}`, `tcp:${port}`]);
  }
}

/** An emulator tells its ADB server that it exists. The wall stops it, so Probe says it instead. */
function introduceEmulator(side: Side) {
  return setInterval(() => void askToConnect(side), 2000);
}

/** Awake, upright and without animations, which the screen reader would wait for. */
async function settleDevice(side: Side) {
  const settings = [
    ['global', 'window_animation_scale', '0'],
    ['global', 'transition_animation_scale', '0'],
    ['global', 'animator_duration_scale', '0'],
    ['system', 'accelerometer_rotation', '0'],
  ];
  for (const setting of settings) await runOnDevice(side, ['shell', 'settings', 'put', ...setting]);
  await runOnDevice(side, ['shell', 'svc', 'power', 'stayon', 'true']);
  await runOnDevice(side, ['shell', 'wm', 'dismiss-keyguard']);
  await removeScreenKeyboard(side);
  // Android would warn about a network without internet, over the app.
  await runOnDevice(side, ['shell', 'settings', 'put', 'global', 'captive_portal_mode', '0']);
  // Android would try the router for encrypted names, which the wall refuses.
  await runOnDevice(side, ['shell', 'settings', 'put', 'global', 'private_dns_mode', 'off']);
  // It would download newer versions of itself and of Google's apps all the time. Without an account it is no use.
  await runOnDevice(side, ['shell', 'pm', 'disable-user', '--user', '0', 'com.android.vending']);
  await closeErrorDialogs(side);
}

/** Android's Bluetooth service can crash before such dialogs are switched off, and its dialog would stay over the app. */
async function closeErrorDialogs(side: Side) {
  await runOnDevice(side, ['shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS']);
}

/** The app can then tell that it is offline, as it would on a phone. The wall does not depend on this. */
async function goOffline(side: Side) {
  await runOnDevice(side, ['shell', 'cmd', 'connectivity', 'airplane-mode', 'enable']);
  const airplaneMode = await runOnDevice(side, ['shell', 'cmd', 'connectivity', 'airplane-mode']);
  if (airplaneMode !== 'enabled') throw new DeviceError('The emulator did not go offline');
}

/** Probe types like a connected keyboard. The one on the screen would cover controls, and the picture of the app. */
async function removeScreenKeyboard(side: Side) {
  const names = await runOnDevice(side, ['shell', 'ime', 'list', '-a', '-s']);
  const packages = new Set([...names.matchAll(/^([\w.]+)\//gm)].map(([, name]) => name!));
  for (const name of packages) await runOnDevice(side, ['shell', 'pm', 'disable-user', '--user', '0', name]);
}
