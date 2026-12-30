import type { AndroidAction, AndroidBuild, AndroidSite, Box } from '@probe/contract';
import type { AppNetwork } from './app-network.ts';

export interface AndroidNode {
  id: string;
  text: string;
  description: string;
  box: Box;
  enabled: boolean;
  clickable: boolean;
  /** Set for a text field. */
  isField?: boolean;
  /** Only for a control that can be on or off. */
  isChecked?: boolean;
  /** Set for the chosen one of several, such as a tab. */
  isSelected?: boolean;
  /**
   * What the control really says, when Probe hides some of it. Only for comparing screens in memory: it must never be
   * shown to a tester, logged or stored.
   */
  hiddenText?: string;
}

export interface AndroidScreen {
  nodes: AndroidNode[];
  /** Filtered frame from the app alone. Omit when privacy cannot be established. */
  jpeg?: Buffer;
}

/** What the first screen shows, as names and texts of controls. May name the account, so it is stored encrypted. */
export interface SignInSigns {
  /** On every start of the signed-in app, and not when it is signed out. */
  signedIn: string[];
  /** Only when it is signed out. */
  signedOut: string[];
  /** Hidden from everything that leaves the driver. */
  accountText?: string;
  /** The emulator and image. Another version may not read the state. */
  tools: string;
}

/** A device that was shut down after somebody signed in, in a file that only this key opens. */
export interface SealedDevice {
  file: string;
  /** Hexadecimal. */
  dataKey: string;
  /** Not secret. Keeps the file of one user from being opened as that of another. */
  owner: string;
}

export interface SavedUser extends SealedDevice {
  signs: SignInSigns;
  /** Package and signer, as in the address of its project. No other app may get this state. */
  appAddress: string;
}

export interface AndroidDevice {
  build: AndroidBuild;
  /** Clear app data, or go back to the state of the saved user. Launch and wait for the first usable screen. */
  reset(): Promise<AndroidScreen>;
  /** Without a picture it takes less time. */
  read(options?: { withPicture: boolean }): Promise<AndroidScreen>;
  /** Recheck foreground and target immediately before dispatch. */
  act(action: AndroidAction): Promise<void>;
  /** Ends the app, so that it does nothing more to its server. Only `reset` may follow. */
  stopApp?(): Promise<void>;
  /** Leaves whatever is in front, also what cannot be read. For exploring only. */
  pressBack?(): Promise<void>;
  /** Only with a saved user. Starts the app again as it is, and throws unless it is still signed in. */
  confirmUser?(): Promise<void>;
  /** Only with internet: where it connected to since the app was installed. */
  sites?(): AndroidSite[];
  close(): Promise<void>;
}

export type OpenAndroidDevice = (
  apk: string,
  signal: AbortSignal,
  network?: AppNetwork,
  user?: SavedUser,
) => Promise<AndroidDevice>;

/** A visible device in which a person signs in. It cannot be read. */
export interface SignInDevice {
  build: AndroidBuild;
  /** Resolves when the device is gone, whoever closed it. */
  closed: Promise<void>;
  /** After an error about the sign-in the window is open again. */
  save(target: SealedDevice, accountText?: string): Promise<SignInSigns>;
  close(): Promise<void>;
}

export type OpenSignInDevice = (apk: string, signal: AbortSignal, network?: AppNetwork) => Promise<SignInDevice>;
