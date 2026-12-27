import { createInterface } from 'node:readline/promises';
import { shellQuote } from '../shared/shell-quote.ts';
import { type CommandContext, printOutput } from './commands.ts';

const MAX_TESTERS = 6;

/** Opens a window in which the user signs in, and saves the result for `probe run --as`. */
export async function saveSignIn(context: CommandContext, targetUrl: string) {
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
