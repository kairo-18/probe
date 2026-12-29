/** The desktop shell's preload API. Absent in a plain browser, where each call has a quiet fallback. */
export interface ProbeBridge {
  platform: 'darwin' | 'win32' | 'linux';
  engine(): Promise<{ url: string; token: string }>;
  /** The engine restarted with a new address or token. */
  onEngine(listener: (address: { url: string; token: string }) => void): void;
  chooseFolder(): Promise<string | null>;
  /** A folder or, on macOS, an app. */
  chooseApp(): Promise<string | null>;
  chooseFile(): Promise<string | null>;
  chooseApk(): Promise<string | null>;
  copy(text: string): Promise<void>;
  reveal(path: string): Promise<void>;
  notify(notification: { title: string; body: string; findingId?: string; sessionId?: string }): void;
  onOpenFinding(listener: (findingId: string) => void): void;
  onOpenSession(listener: (sessionId: string) => void): void;
  onDeepLink(listener: (url: string) => void): void;
}
declare global {
  interface Window {
    probe?: ProbeBridge;
  }
}

const query = new URLSearchParams(location.search);
export const bridge = window.probe;
export const isMac = bridge
  ? bridge.platform === 'darwin'
  : query.get('platform')
    ? query.get('platform') === 'mac'
    : /Mac/.test(navigator.platform) || query.get('chrome') === 'mock';
/** 'native' leaves room for the real traffic lights, 'mock' draws them as in the design. */
export const chrome: 'native' | 'mock' | 'none' =
  query.get('chrome') === 'mock' ? 'mock' : bridge?.platform === 'darwin' ? 'native' : 'none';
export const mod = isMac ? '⌘' : 'Ctrl ';

export async function copyText(text: string, field?: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (bridge) await bridge.copy(text);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    field?.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}
