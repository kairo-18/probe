// A second wall around every program the experiment starts. The settings in side.ts are what is being tested.
// This profile makes a wrong setting harmless: the default ADB server and foreign devices stay out of reach.
// It is no wall for the guest: this Mac's own ports stay open to it. The one for that is in the engine, network-wall.ts.
import type { Side } from './side.ts';

const DEFAULT_ADB_PORT = 5037;
const SCANNED_PORTS = Array.from({ length: 32 }, (_, index) => 5554 + index);

/** For ADB servers and clients: the listed ports, and nothing else. */
export function confineAdb(side: Side) {
  const ports = [side.serverPort, side.consolePort, ...side.devicePorts, ...(side.isWalled ? [] : [DEFAULT_ADB_PORT])];
  const reachable = ports.map(toLocalPort).join(' ');
  return [
    ...confineFiles(side),
    '(deny iokit-open)',
    '(deny network*)',
    '(allow network-bind)',
    '(allow network-inbound (local ip "localhost:*"))',
    `(allow network-outbound ${reachable})`,
    ...(side.isWalled ? denyDefaultServer() : []),
  ].join('\n');
}

/** The emulator and Appium talk to their own helpers on ports chosen at random, so this Mac's ports stay open. */
export function confineToThisMac(side: Side) {
  const own = new Set([side.consolePort, side.consolePort + 1]);
  const foreign = SCANNED_PORTS.filter((port) => !own.has(port));
  return [
    ...confineFiles(side),
    '(deny network-outbound (remote ip "*:*"))',
    '(allow network-outbound (remote ip "localhost:*"))',
    ...(side.isWalled ? [`(deny network-outbound ${foreign.map(toLocalPort).join(' ')})`] : []),
    ...(side.isWalled ? denyDefaultServer() : []),
  ].join('\n');
}

export function confineFiles(side: Side) {
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-read-data file-write* (subpath "/Users"))',
    '(deny file-write*)',
    `(allow file-write* (subpath ${JSON.stringify(side.folder)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))',
  ];
}

/** Also as a listener: a client that finds no server would start one there. */
function denyDefaultServer() {
  return [
    `(deny network-outbound ${toLocalPort(DEFAULT_ADB_PORT)})`,
    `(deny network-bind (local ip "*:${DEFAULT_ADB_PORT}"))`,
  ];
}

function toLocalPort(port: number) {
  return `(remote ip "localhost:${port}")`;
}
