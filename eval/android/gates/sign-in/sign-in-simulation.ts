// Two made-up users, a made-up server and real encrypted files. It exercises reuse, isolation and deletion, and shows
// that the rules see it when one of them breaks. Nobody signs in anywhere.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type CanarySet, createCanaryBars, createCanaryText, drawBars } from '../recording/canary.ts';
import { encodePng } from '../recording/png.ts';
import { scanFolder } from '../recording/scan-folder.ts';
import type { SimulatedAttempt, Simulation } from '../simulation.ts';
import { CRASH_POINTS, type SignInEvidence } from './sign-in-rules.ts';
import type { Start } from './start-reuse.ts';
import { ACCESS_LIFETIME_MS, type Session, SimulatedServer } from './simulated-server.ts';
import { SimulatedVault } from './simulated-vault.ts';

const FAULTS = [
  'refresh-token-reused',
  'wrong-user-restored',
  'shared-storage',
  'shared-picture',
  'nothing-planted',
  'observed-sign-in',
  'password-in-log',
  'passphrase-left',
  'crash-not-finished',
] as const;
type Fault = (typeof FAULTS)[number];
type Attempt = SimulatedAttempt<SignInEvidence>;
/** How long a copy takes to boot, to be checked and to stop, on the clock of the made-up server. */
const STEP_MS = 100;
const SIMULATED_BUILD = createHash('sha256').update('simulated sign-in app').digest('hex');

interface User {
  name: string;
  /** Kept in the storage of this user. */
  password: string;
  /** Shown on the screen of this user. */
  bars: number[];
}
interface Lab {
  root: string;
  server: SimulatedServer;
  vault: SimulatedVault;
  users: [User, User];
  identify: (user: string) => string;
  fault: Fault | null;
}

export const SIGN_IN_SIMULATION: Simulation<SignInEvidence, Fault> = { faults: FAULTS, run: simulate };

async function simulate(fault: Fault | null, root: string): Promise<Attempt[]> {
  const lab = await createLab(root, fault);
  const [first, second] = lab.users;
  return [
    ...(await startInARow(lab, first)),
    ...(await startAtOnce(lab, first)),
    await crossCheck(lab, 'isolation-first-user', first, second),
    await crossCheck(lab, 'isolation-second-user', second, first),
    await signInPrivately(lab, first, 1),
    await signInPrivately(lab, second, 2),
    await deleteUser(lab, 'deletion', null),
    ...(await deleteWithCrashes(lab)),
  ];
}

async function createLab(root: string, fault: Fault | null): Promise<Lab> {
  const identityKey = randomBytes(32);
  const lab: Lab = {
    root,
    server: new SimulatedServer({ isRotating: fault === 'refresh-token-reused' }),
    vault: new SimulatedVault(path.join(root, 'vault')),
    // Their passwords and bars are canaries, so the search can look for them.
    users: [
      { name: 'first', password: createCanaryText(), bars: createCanaryBars() },
      { name: 'second', password: createCanaryText(), bars: createCanaryBars() },
    ],
    identify: (user) => createHmac('sha256', identityKey).update(user).digest('hex'),
    fault,
  };
  for (const user of lab.users) {
    await saveUser(lab, user);
    await recordUser(lab, user);
  }
  return lab;
}

/** The saved state holds the session and the password, as an app's own storage might. */
async function saveUser({ server, vault, fault }: Lab, { name, password }: User) {
  server.addUser(name, password);
  const session = server.signIn(name, password);
  await vault.save(name, JSON.stringify(fault === 'nothing-planted' ? { session } : { session, password }));
}

/** What Probe would keep of a run as this user: steps, and a picture of a screen that shows their bars. */
async function recordUser(lab: Lab, { name, bars }: User) {
  const folder = evidenceOf(lab, name);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'steps'), `signed in as ${name}`);
  await writeFile(path.join(folder, 'frame.png'), drawPng(lab.fault === 'nothing-planted' ? [0, 7, 0, 7] : bars));
}

function evidenceOf({ root }: Lab, name: string) {
  return path.join(root, 'evidence', name);
}

function drawPng(bars: number[]) {
  return encodePng(drawBars(bars, 6));
}

async function startInARow(lab: Lab, user: User) {
  const attempts: Attempt[] = [];
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    // The third start and later ones come after the access token of the saved state has ended.
    lab.server.nowMs += ACCESS_LIFETIME_MS * 0.4;
    const evidence = stop(lab, check(lab, await boot(lab, user)));
    attempts.push({ caseId: 'password-sequential', attempt, evidence, buildDigest: SIMULATED_BUILD });
  }
  return attempts;
}

/** Every copy is up before one is checked, and every one is checked before one stops. The third comes afterwards. */
async function startAtOnce(lab: Lab, user: User) {
  const copies = [await boot(lab, user), await boot(lab, user)];
  const checked = copies.map((copy) => check(lab, copy));
  const together = checked.map((copy) => stop(lab, copy));
  const starts = [...together, stop(lab, check(lab, await boot(lab, user)))];
  return starts.map((evidence, index): Attempt => ({
    caseId: 'password-concurrent',
    attempt: index + 1,
    evidence,
    buildDigest: SIMULATED_BUILD,
  }));
}

async function boot(lab: Lab, { name }: User) {
  const { vault, users, fault } = lab;
  const startedAtMs = passTime(lab);
  const wrongUser = users.find((user) => user.name !== name)?.name ?? name;
  const mounted = await vault.mount(fault === 'wrong-user-restored' ? wrongUser : name);
  if (!mounted) throw new Error('A saved user is missing');
  const { session } = JSON.parse(mounted.state) as { session: Session };
  return { name, startedAtMs, session, savedStateDigest: createHash('sha256').update(mounted.state).digest('hex') };
}

function check(lab: Lab, { name, startedAtMs, session, savedStateDigest }: Awaited<ReturnType<typeof boot>>) {
  const checkedAtMs = passTime(lab);
  const opened = lab.server.open(session);
  return {
    kind: 'start' as const,
    savedStateDigest,
    wantedIdentity: lab.identify(name),
    shownIdentity: opened && lab.identify(opened.user),
    showsSignedOut: opened === null,
    freshResponses: 1,
    startedAtMs,
    checkedAtMs,
    accessTokenAgeMs: startedAtMs - session.issuedAtMs,
    accessTokenLifetimeMs: ACCESS_LIFETIME_MS,
  };
}

function stop(lab: Lab, checked: ReturnType<typeof check>): Start {
  return { ...checked, stoppedAtMs: passTime(lab) };
}

function passTime({ server }: Lab) {
  server.nowMs += STEP_MS;
  return server.nowMs;
}

/** Looks for the secrets of the other user in what this one wrote and stored, and then where they belong. */
async function crossCheck(lab: Lab, caseId: string, own: User, other: User): Promise<Attempt> {
  const [mounted, otherMounted] = [await lab.vault.mount(own.name), await lab.vault.mount(other.name)];
  if (!mounted || !otherMounted) throw new Error('A saved user is missing');
  const canaries = lookFor(other.password, [other.bars]);
  const evidenceFolder = evidenceOf(lab, own.name);
  if (lab.fault === 'shared-picture') await writeFile(path.join(evidenceFolder, 'next.png'), drawPng(other.bars));
  if (lab.fault === 'shared-storage') await writeFile(path.join(mounted.folder, 'cache'), other.password);
  const evidence: SignInEvidence = {
    kind: 'isolation',
    ownIdentity: lab.identify(own.name),
    otherIdentity: lab.identify(other.name),
    shownIdentities: [lab.identify(own.name)],
    evidence: await search(evidenceFolder, canaries),
    storage: await search(mounted.folder, canaries),
    planted: {
      evidence: await search(evidenceOf(lab, other.name), canaries),
      storage: await search(otherMounted.folder, canaries),
    },
  };
  return { caseId, attempt: 1, evidence, buildDigest: SIMULATED_BUILD };
}

async function signInPrivately(lab: Lab, { password }: User, attempt: number): Promise<Attempt> {
  const folder = path.join(lab.root, 'output', String(attempt));
  await mkdir(folder, { recursive: true });
  const text = lab.fault === 'password-in-log' ? `typed ${password}` : 'Signing in privately';
  await writeFile(path.join(folder, 'timeline'), text);
  const treeReadings = lab.fault === 'observed-sign-in' ? 1 : 0;
  const observers = {
    driverSessions: 0,
    treeReadings,
    pictures: 0,
    packetCaptures: 0,
    logReadings: 0,
    clipboardSyncs: 0,
    modelCalls: 0,
  };
  const leftovers = await search(folder, lookFor(password));
  return {
    caseId: 'private-phase',
    attempt,
    evidence: { kind: 'private-phase', secretsTyped: 1, observers, leftovers },
    buildDigest: SIMULATED_BUILD,
  };
}

async function deleteWithCrashes(lab: Lab) {
  const attempts: Attempt[] = [];
  for (const step of CRASH_POINTS) attempts.push(await deleteUser(lab, `deletion-crash-after-${step}`, step));
  return attempts;
}

async function deleteUser(lab: Lab, caseId: string, crashedAfter: (typeof CRASH_POINTS)[number] | null) {
  const folder = path.join(lab.root, caseId);
  const vault = new SimulatedVault(folder);
  const user = { name: 'leaving', password: createCanaryText(), bars: [] };
  await saveUser({ ...lab, vault }, user);
  await vault.mount(user.name);
  const jobsBefore = vault.countJobs(user.name);
  const skip = lab.fault === 'passphrase-left' ? 'delete-passphrase' : null;
  await vault.delete(user.name, { crashAfter: crashedAfter, skip });
  const granted = [await vault.mount(user.name)];
  const isFinished = crashedAfter === null || lab.fault === 'crash-not-finished';
  if (!isFinished) await vault.finishDeletions();
  granted.push(await vault.mount(user.name));
  const evidence: SignInEvidence = {
    kind: 'deletion',
    crashedAfter,
    startsAfterCrash: isFinished ? 0 : 1,
    jobsBefore,
    steps: vault.endedSteps,
    usesAsked: granted.length,
    usesGranted: granted.filter(Boolean).length,
    left: await vault.countLeft(user.name),
    leftovers: await search(folder, lookFor(user.password)),
  };
  return { caseId, attempt: 1, evidence, buildDigest: SIMULATED_BUILD };
}

function lookFor(secret: string, bars: number[][] = []): CanarySet {
  return { texts: [secret], bars, controlText: createCanaryText(), controlBars: createCanaryBars() };
}

async function search(folder: string, canaries: CanarySet) {
  await writeFile(path.join(folder, 'control'), canaries.controlText);
  if (canaries.bars.length > 0) await writeFile(path.join(folder, 'control.png'), drawPng(canaries.controlBars));
  return scanFolder(folder, canaries);
}
