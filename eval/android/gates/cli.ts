// Offline tools for the gates G2 to G6. No device, ADB, emulator, model or outside service is touched.
//   node eval/android/gates/cli.ts simulate --gate G2 --out <new file> [--fault <name>]
//   node eval/android/gates/cli.ts evaluate --gate G2 --rows <file> [--g1-rows <file> --g1-studio <file>]
//   node eval/android/gates/cli.ts cases    --gate G2
//   node eval/android/gates/cli.ts canaries --out <new file>
//   node eval/android/gates/cli.ts scan     --folder <folder> --canaries <file> [--text-only]
// G3 also takes --plan <file>. `evaluate` exits with 0 only when the gate passed, 1 when not. `scan` exits with 0 only
// when it searched everything, found its control and no planted secret. 2 is for wrong use or unreadable files.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SetupError } from '../setup-error.ts';
import { GATE_IDS, type GateId, readAttemptRows } from './attempt-row.ts';
import { decideGate } from './decide.ts';
import { readPrerequisite } from './prerequisite.ts';
import { createCanaryBars, createCanaryText, isCanarySet } from './recording/canary.ts';
import { judgeScan, scanFolder } from './recording/scan-folder.ts';
import { loadRules } from './registry.ts';
import { REVIEWED_COLLECTORS } from './reviewed-collectors.ts';
import { simulateGate, writeNew } from './simulate.ts';
import { digestTools } from './tool-digest.ts';

const USAGE = 'Usage: cli.ts simulate|evaluate|cases|canaries|scan. See the first lines of cli.ts';
const COMMANDS: Record<string, { run: (flags: Flags) => Promise<number>; flags: string[] }> = {
  simulate: { run: simulate, flags: ['gate', 'out', 'fault', 'plan'] },
  evaluate: { run: evaluate, flags: ['gate', 'rows', 'plan', 'g1-rows', 'g1-studio'] },
  cases: { run: cases, flags: ['gate', 'plan'] },
  canaries: { run: canaries, flags: ['out'] },
  scan: { run: scan, flags: ['folder', 'canaries', 'text-only'] },
};
type Flags = ReturnType<typeof parseCommand>['values'];

process.exitCode = await runCommand().catch(reportFailure);

/** Async, so that wrong use also ends in `reportFailure`. */
async function runCommand() {
  const { positionals, values } = parseCommand();
  const [name = ''] = positionals;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command || positionals.length !== 1) throw new SetupError(USAGE);
  if (Object.keys(values).some((key) => !command.flags.includes(key))) throw new SetupError(USAGE);
  return command.run(values);
}

/** Only our own messages are shown. Any other error can hold a path or a piece of a file. */
function reportFailure(error: unknown) {
  if (error instanceof SetupError) console.error(error.message);
  else console.error('Failed unexpectedly:', (error as NodeJS.ErrnoException)?.code ?? 'no code');
  return 2;
}

async function simulate({ gate, out, fault, plan }: Flags) {
  print(await simulateGate({ gate: readGate(gate), out: readPath(out, '--out'), fault, planFile: plan }));
  return 0;
}

async function evaluate({ gate: gateName, rows: file, plan, 'g1-rows': g1Rows, 'g1-studio': g1Studio }: Flags) {
  const gate = readGate(gateName);
  if (!g1Rows !== !g1Studio) throw new SetupError('Pass --g1-rows and --g1-studio together');
  const rules = await loadRules(gate, plan);
  const rows = await readAttemptRows(readPath(file, '--rows'), gate, rules.isEvidence);
  const result = decideGate(rules, rows, {
    toolDigest: await digestTools(),
    reviewedCollectors: REVIEWED_COLLECTORS[gate],
    prerequisite: g1Rows && g1Studio ? await readPrerequisite(path.resolve(g1Rows), path.resolve(g1Studio)) : null,
  });
  print(result);
  return result.verdict === 'passed' ? 0 : 1;
}

/** What a collector has to bring. */
async function cases({ gate, plan }: Flags) {
  const { setupKeys, planCases } = await loadRules(readGate(gate), plan);
  const planned = planCases([]);
  print({ setupKeys, attempts: planned.reduce((total, { attempts }) => total + attempts, 0), cases: planned });
  return 0;
}

async function canaries({ out }: Flags) {
  const made = {
    texts: [createCanaryText(), createCanaryText()],
    bars: [createCanaryBars()],
    controlText: createCanaryText(),
    controlBars: createCanaryBars(),
  };
  await writeNew(readPath(out, '--out'), JSON.stringify(made) + '\n');
  return 0;
}

async function scan({ folder, canaries: file, 'text-only': textOnly }: Flags) {
  const wanted = await readCanaries(readPath(file, '--canaries'));
  const found = await scanFolder(readPath(folder, '--folder'), wanted).catch(() => {
    throw new SetupError('The folder cannot be read');
  });
  const reasons = judgeScan(found, 'the folder', { needsBars: !textOnly });
  if (textOnly && found.pictures > 0) reasons.push('unexpected pictures in a text-only scan');
  if (!textOnly && wanted.bars.length === 0) reasons.push('missing picture canaries');
  print({ isClean: reasons.length === 0, reasons, ...found });
  return reasons.length === 0 ? 0 : 1;
}

async function readCanaries(file: string) {
  const value: unknown = await readFile(file, 'utf8')
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => null);
  if (!isCanarySet(value) || value.texts.length === 0) throw new SetupError('Not a file of made-up canaries');
  return value;
}

function parseCommand() {
  const text = { type: 'string' } as const;
  const options = { gate: text, out: text, rows: text, plan: text, fault: text, folder: text, canaries: text };
  try {
    return parseArgs({
      allowPositionals: true,
      options: { ...options, 'g1-rows': text, 'g1-studio': text, 'text-only': { type: 'boolean' } },
    });
  } catch {
    // The parser repeats the argument, which can be a path.
    throw new SetupError(USAGE);
  }
}

function readGate(name: string | undefined): GateId {
  const gate = GATE_IDS.find((id) => id === name);
  if (!gate) throw new SetupError('Pass --gate with one of: ' + GATE_IDS.join(', '));
  return gate;
}

function readPath(value: string | undefined, flag: string) {
  if (!value) throw new SetupError('Pass ' + flag);
  return path.resolve(value);
}

function print(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
}
