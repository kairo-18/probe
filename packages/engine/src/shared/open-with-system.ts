import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Opens a file or a link with the program the system has for it: a handoff script opens in a terminal. */
export async function openWithSystem(target: string) {
  if (!target || target.startsWith('-')) throw Error('Refused invalid target');
  if (process.platform === 'win32') {
    // Pass the target through the environment so PowerShell never parses characters in it.
    await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:PROBE_OPEN_TARGET'],
      { env: { ...process.env, PROBE_OPEN_TARGET: target }, windowsHide: true },
    );
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  await promisify(execFile)(opener, [target]);
}
