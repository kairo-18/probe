// Writes down every command given to a side's adb program, whoever gives it. The driver does not log its own calls.
// It sees commands only. A program that talks to a server over TCP by itself, as the emulator also does, is not in here.
import { appendFile, chmod, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type Side, adbOf, serialOf } from './side.ts';

const recordOf = (side: Side) => path.join(side.folder, 'adb-calls.txt');
const FIRST_PHASE = 'setup';
/** The port from the environment is part of the record. These two would override it. */
const OTHER_SERVER = 'other-server';
/** Set for the emulator alone, which its ADB commands inherit. No recorded word can hold a plus, so none can pose as it. */
const FROM_EMULATOR = '+emulator';
export const MARK_OF_EMULATOR = { PROBE_ADB_CALLER: 'emulator' };

/**
 * Keeps the global options and the name of the command. What follows can hold text of the app, so it is never written.
 * A word with unusual characters becomes a question mark, which makes the call unclear.
 */
const RECORD_CALL = String.raw`line="\${ANDROID_ADB_SERVER_PORT:-5037}"
[ -z "$ADB_SERVER_SOCKET$ANDROID_ADB_SERVER_ADDRESS" ] || line="$line ${OTHER_SERVER}"
[ "$PROBE_ADB_CALLER" != ${MARK_OF_EMULATOR.PROBE_ADB_CALLER} ] || line="$line ${FROM_EMULATOR}"
takes_value=
for word in "$@"; do
  case "$word" in *[!A-Za-z0-9:._-]*|'') word='?';; esac
  line="$line $word"
  if [ -n "$takes_value" ]; then takes_value=; continue; fi
  case "$word" in
    -s|-t|-H|-P|-L|--one-device|--reply-fd) takes_value=1;;
    -*|server|nodaemon|fork-server) ;;
    *) break;;
  esac
done`.replaceAll(String.raw`\$`, '$');

/** The real program stays in the same folder, so its processes are still recognised as ours. */
export async function recordAdbCalls(side: Side) {
  const program = `${adbOf(side)}-program`;
  await rename(adbOf(side), program);
  const [quotedProgram, quotedRecord] = [program, recordOf(side)].map((file) => `'${file}'`);
  const script = ['#!/bin/sh', RECORD_CALL, `printf '%s\\n' "$line" >> ${quotedRecord}`, `exec ${quotedProgram} "$@"`];
  await writeFile(adbOf(side), script.join('\n') + '\n');
  await chmod(adbOf(side), 0o700);
}

/** What follows is counted apart from what came before. */
export function startPhase(side: Side, name: string) {
  return appendFile(recordOf(side), `# ${name}\n`);
}

export async function readAdbCalls(side: Side) {
  return countAdbCalls(await readFile(recordOf(side), 'utf8'), side);
}

export interface AdbCalls {
  /** Named the private server with -P or -L. */
  explicit: number;
  /** Reached it through ANDROID_ADB_SERVER_PORT only. The emulator calls ADB this way. */
  byEnvironment: number;
  /** Would have reached another server. */
  elsewhere: number;
  /** Not understood, which counts as wrong. */
  unclear: number;
  /** Named no device where one is needed. */
  withoutSerial: number;
  /** Named another device, a transport, "the only one" or USB, or more than one of these. */
  otherDevice: number;
  /**
   * `-e shell` from the emulator itself, which has no option to name its serial. It means the only emulator of the
   * private server, so it is right only while that server lists no other. The cases check that apart from this.
   */
  emulatorOnly: number;
  /** Started or stopped the private server the way the experiment itself does. */
  privateStarts: number;
  privateStops: number;
  /** Any other start, stop or new connection of a server. */
  changesServer: number;
}

/** The server and the device that the commands of a side may reach. */
type Assigned = Pick<Side, 'serverPort' | 'consolePort'>;

const WRONG = ['elsewhere', 'unclear', 'withoutSerial', 'otherDevice', 'changesServer'] as const;

/** Per phase. A line is the port from the environment, then the options and the command. */
export function countAdbCalls(record: string, side: Assigned) {
  let current = countNothing();
  const phases: Record<string, AdbCalls> = { [FIRST_PHASE]: current };
  for (const line of record.split('\n').filter(Boolean)) {
    const phase = /^# ([\w-]+)$/.exec(line)?.[1];
    if (phase) current = phases[phase] ??= countNothing();
    else for (const field of describeCall(line, side)) current[field]++;
  }
  return phases;
}

/**
 * Whether every command stayed on the private server and its own device. Only the experiment starts and stops that
 * server, that many times.
 */
export function areCallsPrivate(phases: Record<string, AdbCalls>, expected: { starts: number; stops: number }) {
  const total = (field: keyof AdbCalls) => Object.values(phases).reduce((sum, calls) => sum + calls[field], 0);
  return (
    WRONG.every((field) => total(field) === 0) &&
    total('privateStarts') === expected.starts &&
    total('privateStops') === expected.stops
  );
}

/** The emulator while Probe set it up, and the driver in its own phase. */
export function hasSeenBoth({ setup, driver }: Record<string, AdbCalls>) {
  return (setup?.byEnvironment ?? 0) > 0 && (driver?.explicit ?? 0) > 0;
}

function countNothing(): AdbCalls {
  return {
    explicit: 0,
    byEnvironment: 0,
    elsewhere: 0,
    unclear: 0,
    withoutSerial: 0,
    otherDevice: 0,
    emulatorOnly: 0,
    privateStarts: 0,
    privateStops: 0,
    changesServer: 0,
  };
}

const NEEDS_NO_DEVICE =
  /^(devices|version|help|keygen|server-status|track-devices|host-features|start-server|kill-server)$/;
const CHANGES_SERVER = /^(start-server|kill-server|reconnect|connect|disconnect|pair|mdns|usb|tcpip|attach|detach)$/;

function describeCall(line: string, side: Assigned): (keyof AdbCalls)[] {
  const call = readCall(line);
  if (!call) return ['unclear'];
  if (call.port !== side.serverPort || call.hasOtherHost) return ['elsewhere'];
  const target = findTarget(call, serialOf(side));
  if (target === 'otherDevice') return [target];
  const reached = call.isPortNamed ? 'explicit' : 'byEnvironment';
  if (call.serverWords.length > 0) {
    const isOwnStart = call.serverWords.join(' ') === 'server nodaemon' && call.isSocketNamed && call.command === null;
    return [isOwnStart ? 'privateStarts' : 'changesServer'];
  }
  if (call.command === null) return ['unclear'];
  if (call.command === 'kill-server' && call.isPortNamed) return ['privateStops'];
  const isAddressed = target === 'own' || (target === 'withoutSerial' && NEEDS_NO_DEVICE.test(call.command));
  return [
    reached,
    ...(CHANGES_SERVER.test(call.command) ? (['changesServer'] as const) : []),
    ...(isAddressed ? [] : [target]),
  ];
}

type Call = NonNullable<ReturnType<typeof readCall>>;

function findTarget(
  { selectors, command, isFromEmulator, isPortNamed }: Call,
  ownSerial: string,
): 'own' | 'withoutSerial' | 'otherDevice' | 'emulatorOnly' {
  if (selectors.length === 0) return 'withoutSerial';
  if (selectors.join(' ') === `-s ${ownSerial}`) return 'own';
  // Nothing else is let through this way: the driver can name its device, and is not marked.
  const isOwnShell = selectors.join() === '-e' && command === 'shell' && isFromEmulator && !isPortNamed;
  return isOwnShell ? 'emulatorOnly' : 'otherDevice';
}

const SELECTORS = ['-s', '-t', '-d', '-e', '--one-device'];

/** Follows ADB's own order: options and server words first, up to the first word that is neither. */
function readCall(line: string) {
  const [environmentPort = '', ...words] = line.split(' ');
  const hasOtherServer = words[0] === OTHER_SERVER;
  if (hasOtherServer) words.shift();
  const isFromEmulator = words[0] === FROM_EMULATOR;
  if (isFromEmulator) words.shift();
  const options = new Map<string, string>();
  const serverWords: string[] = [];
  let command: string | null = null;
  while (words.length > 0 && command === null) {
    const word = words.shift()!;
    const [, name, attached] = /^(-[stHPL]|--one-device|--reply-fd)(.*)$/.exec(word) ?? [];
    if (word.includes('?')) return null;
    if (name) {
      const value = attached || words.shift();
      // `-s5` has a meaning of its own in old versions, and a repeated option leaves open which one counts.
      if (!value || value.includes('?') || options.has(name) || /^-s\d/.test(word)) return null;
      options.set(name, value);
    } else if (/^(server|nodaemon|fork-server)$/.test(word)) serverWords.push(word);
    else if (/^-[dea]$/.test(word) && !options.has(word)) options.set(word, '');
    else if (word.startsWith('-')) return null;
    else command = word;
  }
  const port = readPort(options, environmentPort);
  if (words.length > 0 || port === null) return null;
  return {
    port,
    command,
    serverWords,
    hasOtherHost: hasOtherServer || options.has('-H') || options.has('-a'),
    isPortNamed: options.has('-P') || options.has('-L'),
    isSocketNamed: options.has('-L'),
    isFromEmulator,
    /** Only a single one can name the right device: with two, it is open which one counts. */
    selectors: SELECTORS.filter((name) => options.has(name)).map((name) => `${name} ${options.get(name)}`.trim()),
  };
}

function readPort(options: Map<string, string>, environmentPort: string) {
  const [named, socket] = [options.get('-P'), options.get('-L')];
  if (named !== undefined && socket !== undefined) return null;
  const socketPort = /^tcp:(?:(?:localhost|127\.0\.0\.1):)?(\d+)$/.exec(socket ?? '')?.[1];
  const text = socket === undefined ? (named ?? environmentPort) : (socketPort ?? '');
  return /^\d{1,5}$/.test(text) ? Number(text) : null;
}
