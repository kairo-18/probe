import { setTimeout as sleep } from 'node:timers/promises';
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { shellQuote } from '../shared/shell-quote.ts';
import { type CommandContext, printOutput } from './commands.ts';
import { parsePorts } from './run-session.ts';

const MAX_TESTERS = 6;

/** Opens a window in which the user signs in, and saves the result for `probe run --as`. */
export async function saveSignIn(context: CommandContext, targetUrl: string) {
  if (targetUrl.endsWith('.apk')) return saveAndroidSignIn(context, targetUrl);
  const { rpc, options } = context;
  await rpc('signIn.open', { target: { mode: 'url', url: targetUrl }, name: options.as });
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  const windowClosed = rpc('signIn.closed', {}).then(() => 'closed' as const);
  try {
    const answer = await Promise.race([
      terminal.question('Use the browser window to sign in or sign up. Then press Enter here to save. '),
      windowClosed,
    ]);
    if (answer === 'closed') throw Error('The window was closed. Nothing was saved.');
  } finally {
    terminal.close();
  }
  const project = await rpc('signIn.save', {});
  const saved = project.signIns.toSorted((a, b) => b.savedAt - a.savedAt)[0]!;
  const names = project.signIns.map((user) => user.name).slice(0, MAX_TESTERS);
  const command = `probe run ${shellQuote(project.url)} --testers ${names.length} --as=${shellQuote(names.join(','))}`;
  printOutput(context, project, [`Saved ${saved.name}. Test with: ${command}`]);
}

const HOW_TO_SAVE =
  'Sign in with a test account in the emulator window. Probe does not look at it. Then open the first screen of the app.\n' +
  'If that screen names the account, enter that text, such as its email address. Probe then checks it at every start, and hides it.\n' +
  'Account text, or nothing, then Enter to save: ';

/** The window opens again after a sign-in that cannot be reused, so there can be several attempts. */
async function saveAndroidSignIn(context: CommandContext, apk: string) {
  const { rpc, options } = context;
  console.error('Starting an emulator. This can take a few minutes.');
  await rpc('android.signIn.open', {
    apk: resolve(apk),
    localPorts: parsePorts(options['local-port']),
    hasInternet: options.internet,
    name: options.as,
  });
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  const windowClosed = rpc('android.signIn.closed', {}).then(() => null);
  try {
    for (;;) {
      const answer = await Promise.race([terminal.question(HOW_TO_SAVE), windowClosed]);
      if (answer === null) throw Error('The window was closed. Nothing was saved.');
      console.error('Saving. Probe starts the app three times to try the sign-in, which takes a few minutes.');
      const failure = await rpc('android.signIn.save', { accountText: answer.trim() || undefined }).then(
        (project) => {
          const saved = project.signIns.toSorted((a, b) => b.savedAt - a.savedAt)[0]!;
          const command = `probe android ${shellQuote(apk)} --as=${shellQuote(saved.name)} --journey steps.json`;
          printOutput(context, project, [`Saved ${saved.name}. Test with: ${command}`]);
        },
        (error: Error) => error,
      );
      if (!failure) return;
      console.error(failure.message);
      if ((await Promise.race([windowClosed, sleep(200, 'open')])) !== 'open')
        throw Error('The window was closed. Nothing was saved.');
    }
  } finally {
    terminal.close();
  }
}
