import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const SERVICE = 'Probe sign-ins';
const EXIT_CODE_NOT_FOUND = 44;

/** Returns the key that encrypts saved sign-ins, creating it when there is none. */
export type ReadEncryptionKey = () => Promise<Buffer>;

/**
 * Keeps the key in the macOS Keychain, so that a copy of Probe's data folder does not contain it.
 * Each data folder has its own.
 */
export function createKeychainKeyReader(dataDir: string): ReadEncryptionKey {
  const account = createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  let key: Promise<Buffer> | undefined;
  return () => {
    key ??= readOrCreateKey(account).catch((error) => {
      key = undefined;
      throw Error('Probe could not use the macOS Keychain, which protects saved sign-ins.', { cause: error });
    });
    return key;
  };
}

async function readOrCreateKey(account: string) {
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
