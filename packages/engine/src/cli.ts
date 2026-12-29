#!/usr/bin/env node
import { stripVTControlCharacters } from 'node:util';
import {
  type CommandContext,
  androidRegression,
  printFindings,
  printModels,
  printSessions,
  verifyFinding,
} from './cli/commands.ts';
import { type CliOptions, parseCommandLine, USAGE } from './cli/command-line.ts';
import { saveSignIn } from './cli/save-sign-in.ts';
import { runAndroid, runSession } from './cli/run-session.ts';
import { defaultDataDir, startEngine } from './engine/start-engine.ts';
import { stopWithParent } from './shared/stop-with-parent.ts';

const EXIT_CODE_INTERRUPTED = 130;

async function main() {
  const { command, argument, options } = parseCommandLine();
  if (options.help) {
    console.log(USAGE);
    return;
  }
  // A failed verify command must be distinguishable from a reproduced bug.
  if (command !== 'regression' && (options.save || options.remove))
    throw Error('Use --save or --remove with regression.');
  if (command !== 'verify' && command !== 'regression' && options.apk)
    throw Error('Use --apk with verify. To test an APK use probe android <file.apk>.');
  if (command !== 'android' && options.journey) throw Error('Use --journey with probe android.');
  if (command === 'verify' || command === 'android' || command === 'regression') process.exitCode = 2;
  const { rpc, close } = await startEngine({
    dataDir: defaultDataDir(),
    verifyReplays: parseVerifyReplays(options),
  });
  stopWithParent(() => void close().then(() => process.exit(EXIT_CODE_INTERRUPTED)));
  try {
    await runCommand(command, argument, { rpc, options });
  } finally {
    await close();
  }
}

function parseVerifyReplays({ verify }: CliOptions) {
  if (!verify) return undefined;
  if (!['1', '3', '5'].includes(verify)) throw Error('Use --verify 1, 3 or 5');
  return Number(verify) as 1 | 3 | 5;
}

async function runCommand(command: string | undefined, argument: string | undefined, context: CommandContext) {
  if (command === 'models') return printModels(context);
  if (command === 'sessions') return printSessions(context);
  if (command === 'findings') return printFindings(context);
  if (command === 'verify' && argument) return verifyFinding(context, argument);
  if (command === 'sign-in' && argument) return saveSignIn(context, argument);
  if (command === 'regression' && argument) return androidRegression(context, argument);
  if (command === 'android' && argument) return runAndroid(context, argument);
  if (command === 'run' && (argument || context.options.electron)) return runSession(context, argument);
  throw Error(USAGE);
}

main().catch((error) => {
  console.error(stripVTControlCharacters(error.message));
  process.exitCode ??= 1;
});
