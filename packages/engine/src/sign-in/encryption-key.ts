import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SERVICE = 'Probe sign-ins';
const EXIT_CODE_NOT_FOUND = 44;

/** Returns the key that encrypts saved sign-ins, creating it when there is none. */
export type ReadEncryptionKey = () => Promise<Buffer>;

/**
 * Keeps the key in the OS credential store (macOS Keychain or Windows DPAPI),
 * so that a copy of Probe's data folder does not contain it. Each data folder has its own.
 */
export function createKeychainKeyReader(dataDir: string): ReadEncryptionKey {
  const account = createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  let key: Promise<Buffer> | undefined;
  return () => {
    key ??= readOrCreateKey(account).catch((error) => {
      key = undefined;
      const store = process.platform === 'win32' ? 'Windows data protection' : 'the macOS Keychain';
      throw Error(`Probe could not use ${store}, which protects saved sign-ins.`, { cause: error });
    });
    return key;
  };
}

async function readOrCreateKey(account: string) {
  if (process.platform === 'win32') return readOrCreateWindowsKey(account);
  const existing = await findKey(account);
  if (existing) return existing;
  await addKey(account, randomBytes(32).toString('hex')).catch(() => {}); // another engine may have been first
  const created = await findKey(account);
  if (!created) throw Error('The key was not saved');
  return created;
}

async function findKey(account: string) {
  try {
    const output = await runSecurity(['find-generic-password', '-s', SERVICE, '-a', account, '-w']);
    const key = Buffer.from(output.trim(), 'hex');
    return key.length === 32 ? key : null;
  } catch (error) {
    if ((error as { code?: unknown }).code === EXIT_CODE_NOT_FOUND) return null;
    throw error;
  }
}

/** The key goes through standard input: other processes can read arguments. */
function addKey(account: string, key: string) {
  return runSecurity(['-i'], `add-generic-password -s "${SERVICE}" -a "${account}" -w ${key}\n`);
}

function runSecurity(args: string[], input = '') {
  return new Promise<string>((resolve, reject) => {
    const child = execFile('/usr/bin/security', args, { timeout: 60_000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
    child.stdin?.end(input);
  });
}

async function readOrCreateWindowsKey(account: string) {
  const keyFile = windowsKeyPath(account);
  if (existsSync(keyFile)) {
    const decrypted = await unprotectWindowsKey(readFileSync(keyFile, 'utf8').trim());
    if (decrypted.length === 32) return decrypted;
  }
  const fresh = randomBytes(32);
  const protectedBlob = await protectWindowsKey(fresh);
  mkdirSync(dirname(keyFile), { recursive: true });
  try {
    writeFileSync(keyFile, protectedBlob, { flag: 'wx' });
    return fresh;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const decrypted = await unprotectWindowsKey(readFileSync(keyFile, 'utf8').trim());
    if (decrypted.length !== 32) throw Error('The key was not saved', { cause: error });
    return decrypted;
  }
}

function windowsKeyPath(account: string) {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(localAppData, 'Probe', 'keys', `${account}.dpapi`);
}

function protectWindowsKey(key: Buffer) {
  const command =
    'Add-Type -AssemblyName System.Security; ' +
    '$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); ' +
    '$out = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Console]::Out.Write([Convert]::ToBase64String($out))';
  return runPowerShell(command, key.toString('base64'));
}

async function unprotectWindowsKey(protectedBase64: string) {
  const command =
    'Add-Type -AssemblyName System.Security; ' +
    '$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); ' +
    '$out = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Console]::Out.Write([Convert]::ToBase64String($out))';
  const plainBase64 = await runPowerShell(command, protectedBase64);
  return Buffer.from(plainBase64.trim(), 'base64');
}

function runPowerShell(command: string, input: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: 60_000, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.end(input);
  });
}
