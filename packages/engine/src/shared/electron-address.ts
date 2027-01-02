import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ELECTRON_PROTOCOL } from '@probe/contract';

/** A desktop app is addressed by where it is, so that it fits wherever a session has a target URL. */
export function isElectronAddress(url: string) {
  return url.startsWith(ELECTRON_PROTOCOL);
}

/** Accepts what people type: "~/code/app", or a path from the current folder. */
export function toElectronAddress(appPath: string) {
  const fullPath = appPath.startsWith('~/') ? resolve(homedir(), appPath.slice(2)) : resolve(appPath);
  return pathToFileURL(fullPath).href.replace('file:', ELECTRON_PROTOCOL);
}

export function toAppPath(address: string) {
  return fileURLToPath(address.replace(ELECTRON_PROTOCOL, 'file:'));
}
