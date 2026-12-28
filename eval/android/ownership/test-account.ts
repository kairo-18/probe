// The Studio check opens the default ADB port to Probe's side. That is only acceptable in an account made for it.
import { realpath, stat } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { SetupError } from '../setup-error.ts';
import { isInside } from './processes.ts';

const ADMIN_GROUP = 80;

export interface Account {
  name: string;
  isAdmin: boolean;
  /** A person sits at a terminal. Pipes and scripts cannot answer for one. */
  isInteractive: boolean;
}

export function readAccount(): Account {
  return {
    name: userInfo().username,
    isAdmin: process.getgroups?.().includes(ADMIN_GROUP) ?? true,
    isInteractive: process.stdin.isTTY && process.stdout.isTTY,
  };
}

export function requireSuitableAccount({ isAdmin, isInteractive }: Account) {
  if (!isInteractive) throw new SetupError('A person has to run this in a terminal. Nothing was started or touched');
  if (isAdmin)
    throw new SetupError('Use a standard test account, not an administrator. Nothing was started or touched');
}

/** Never a flag, and the question does not give the name away: who answers has to know which account this is. */
export async function confirmTestAccount(question: (text: string) => Promise<string>, { name }: Account) {
  const answer = await question(
    [
      'This check runs beside the ADB server on port 5037 and asks you to restart it.',
      "Only go on if this account was made for this test, holds nobody's work, and nobody else is logged in.",
      'No phone, tablet or watch may be connected to this Mac, by cable or by Wi-Fi.',
      'To confirm, type: <name> is a disposable test account',
      'Put the short name of this account in place of <name>.\n',
    ].join('\n'),
  );
  if (answer.trim() !== `${name} is a disposable test account`)
    throw new SetupError('Not confirmed. Nothing was started or touched');
}

/** Studio and its SDK have to be the account's own, not a copy that others on this Mac use. */
export async function requireOwnFolder(folder: string, home = homedir()) {
  const found = await realpath(folder).catch(() => null);
  const isOwn = found !== null && isInside(found, await realpath(home)) && (await stat(found)).uid === userInfo().uid;
  if (!isOwn) throw new SetupError(`${path.basename(folder)} has to be in the home of the test account`);
  return found;
}
