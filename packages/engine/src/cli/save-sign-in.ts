import { createInterface } from 'node:readline/promises';
import { type CommandContext, printOutput } from './commands.ts';

/** Opens a window in which the user signs in, and saves the result for `probe run --signed-in`. */
export async function saveSignIn(context: CommandContext, targetUrl: string) {
  const { rpc } = context;
  await rpc('signIn.open', { target: { mode: 'url', url: targetUrl } });
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  const windowClosed = rpc('signIn.closed', {}).then(() => 'closed' as const);
  try {
    const answer = await Promise.race([
      terminal.question('Use the browser window to sign in. Then press Enter here to save. '),
      windowClosed,
    ]);
    if (answer === 'closed') throw Error('The window was closed. Nothing was saved.');
  } finally {
    terminal.close();
  }
  const project = await rpc('signIn.save', {});
  printOutput(context, project, ['Saved. Use it with: probe run ' + project.url + ' --signed-in']);
}
