import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Opens a file or a link with the program the system has for it: a .command script opens in the terminal. */
export async function openWithSystem(target: string) {
  if (!target || target.startsWith('-')) throw Error('Refused invalid target');
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  await promisify(execFile)(opener, [target]);
}
