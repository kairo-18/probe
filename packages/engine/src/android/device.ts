import type { AndroidAction, AndroidBuild, Box } from '@probe/contract';

export interface AndroidNode {
  id: string;
  text: string;
  description: string;
  box: Box;
  enabled: boolean;
  clickable: boolean;
  /** Set for a text field. */
  isField?: boolean;
}

export interface AndroidScreen {
  nodes: AndroidNode[];
  /** Filtered frame from the app alone. Omit when privacy cannot be established. */
  jpeg?: Buffer;
}

export interface AndroidDevice {
  build: AndroidBuild;
  /** Clear app data, launch and wait for the first usable screen. */
  reset(): Promise<AndroidScreen>;
  /** Without a picture it takes less time. */
  read(options?: { withPicture: boolean }): Promise<AndroidScreen>;
  /** Recheck foreground and target immediately before dispatch. */
  act(action: AndroidAction): Promise<void>;
  close(): Promise<void>;
}

export type OpenAndroidDevice = (apk: string, signal: AbortSignal, localPorts?: number[]) => Promise<AndroidDevice>;
