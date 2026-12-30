// Does a sign-in on the emulator last, for a real app and through the real engine? A script stands in for the person
// at the window, and a server on this Mac knows who came back.
//   PROBE_ANDROID=1 ANDROID_HOME=... JAVA_HOME=... node eval/android/sign-in/try-sign-in.ts [--once] [--replays 1|3|5]
// Two users sign in, a bug behind the sign-in is found and replayed as the first, and looked for on a corrected build.
// Then the server forgets everybody. With --once the server takes each token a single time, so nothing may be saved.
// Afterwards passwords, tokens and account names are looked for in everything that Probe wrote. The Keychain is left out:
// the key is made up here. This is not the evidence that G5 asks for: see the report.
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { startEngine } from '../../../packages/engine/src/engine/start-engine.ts';
import { ACCOUNTS, startAccountServer } from '../../../fixtures/android-sign-in/server.ts';
import { signInAs } from './person.ts';

const run = promisify(execFile);
const FIXTURE = path.join(import.meta.dirname, '../../../fixtures/android-sign-in/build.ts');
const { values: options } = parseArgs({
  options: { once: { type: 'boolean', default: false }, replays: { type: 'string', default: '3' } },
});
const [ana, ben] = ACCOUNTS as [Account, Account];
type Account = (typeof ACCOUNTS)[number];

const startedAt = Date.now();
const failures: string[] = [];
function expect(what: string, isTrue: boolean) {
  console.log(
    `${String(Math.round((Date.now() - startedAt) / 1000)).padStart(4)} s  ${isTrue ? 'yes' : 'NO '}  ${what}`,
  );
  if (!isTrue) failures.push(what);
}

const server = await startAccountServer({ worksOnce: options.once });
const folder = await mkdtemp(path.join(tmpdir(), 'probe-sign-in-'));
const dataDir = path.join(folder, 'data');
const engine = await startEngine({
  dataDir,
  verifyReplays: Number(options.replays) as 1 | 3 | 5,
  harnesses: [],
  signIn: { readKey: async () => Buffer.alloc(32, 1), openVisibleBrowser: () => Promise.reject(Error('Not used')) },
});
const { rpc } = engine;
try {
  const out = path.join(folder, 'apk');
  await run(process.execPath, [FIXTURE, '--out', out, '--server', String(server.port)]);
  const apks = { broken: path.join(out, 'sign-in-broken.apk'), correct: path.join(out, 'sign-in-correct.apk') };
  if (options.once) await tryTokensThatWorkOnce(apks.broken);
  else await tryTwoUsers(apks);
  await searchForSecrets(dataDir, 'the data of Probe');
} finally {
  await engine.close();
  server.close();
  await rm(folder, { recursive: true, force: true });
}
expect('nothing is left of the emulators', (await listRunFolders()).length === 0);
console.log(failures.length ? `Failed: ${failures.join('; ')}` : 'The sign-in holds');
process.exit(failures.length ? 1 : 0);

async function tryTokensThatWorkOnce(apk: string) {
  const refusal = await saveUser(apk, 'Ana', ana).then(
    () => '',
    (error: Error) => error.message,
  );
  expect('a sign-in that lasts for one start is refused', refusal.includes('one start only'));
  await rpc('android.signIn.cancel', {});
  const { projects } = await rpc('app.bootstrap', {});
  expect(
    'nobody was saved',
    projects.every(({ signIns }) => signIns.length === 0),
  );
}

async function tryTwoUsers({ broken, correct }: { broken: string; correct: string }) {
  const { user: first } = await saveUser(broken, 'Ana', ana);
  const { user: second, project } = await saveUser(broken, 'Ben', ben);
  const found = await launchAs(broken, first.id);
  const [finding] = found.findings;
  expect('the bug behind the sign-in is verified', finding?.verification === 'Verified');
  expect('only Ana came back in her run', isOnly(found.cameBack, ana));
  // At the start and after the outcome, in each replay, and once in the run itself.
  const starts = 1 + 2 * Number(options.replays);
  expect(`the server saw her at every start (${found.cameBack.length} of ${starts})`, found.cameBack.length >= starts);
  const other = await launchAs(correct, second.id);
  expect(
    'the corrected build passes as Ben, updated in place',
    other.endReason === 'completed' && !other.findings.length,
  );
  expect('only Ben came back in his run', isOnly(other.cameBack, ben));
  if (!finding) return;
  const before = server.refreshes.length;
  const compared = await rpc('android.verify', { id: finding.id, apk: correct });
  expect('the bug is gone on the corrected build', compared.verification === 'No longer reproduces');
  expect('as Ana, who found it', isOnly(server.refreshes.slice(before), ana));
  server.endAllSignIns();
  const forgotten = await rpc('android.verify', { id: finding.id, apk: correct });
  const isOpen = forgotten.verification === 'Verification error' && forgotten.replays.completed === 0;
  expect('a server that forgot Ana leaves no verdict', isOpen);
  console.log(`       ${forgotten.verificationNote}`);
  await searchForSecrets(dataDir, 'the data of Probe, with both users');
  for (const { id } of [first, second]) await rpc('signIn.remove', { projectId: project.id, userId: id });
  expect('removed users leave no device', (await readdir(path.join(dataDir, 'android-sign-ins'))).length === 0);
}

async function saveUser(apk: string, name: string, account: Account) {
  await rpc('android.signIn.open', { apk, localPorts: [server.port], name });
  await signInAs(account.name, account.password);
  // The volume cannot be searched: the disk image is encrypted by Android too.
  for (const run of await listRunFolders())
    await searchForSecrets(run, 'the run folder', path.join(run, 'probe', 'avd'));
  const project = await rpc('android.signIn.save', { accountText: account.email });
  const user = project.signIns.find((saved) => saved.name === name)!;
  expect(`${name} is saved`, !!user.android?.isAccountChecked);
  return { project, user };
}

async function launchAs(apk: string, signInId: string) {
  const before = server.refreshes.length;
  const { id } = await rpc('android.launch', {
    apk,
    signInId,
    localPorts: [server.port],
    instructions: '',
    maxMinutes: 10,
    journey: {
      actions: [
        { kind: 'tap', target: 'id/add' },
        { kind: 'tap', target: 'id/add' },
      ],
      check: { target: 'id/status', expected: '2 notes' },
    },
  });
  for (;;) {
    const session = await rpc('session.get', { id });
    for (const folder of await listRunFolders())
      await searchForSecrets(folder, 'the run folder in a run', path.join(folder, 'probe', 'avd'));
    if (session.endedAt) return { ...session, cameBack: server.refreshes.slice(before) };
    await sleep(30_000);
  }
}

function isOnly(cameBack: string[], { email }: Account) {
  return cameBack.length > 0 && cameBack.every((other) => other === email);
}

async function listRunFolders() {
  const names = await readdir('/private/tmp');
  return names.filter((name) => /^probe-g1-run\.\w{6}$/.test(name)).map((name) => path.join('/private/tmp', name));
}

async function searchForSecrets(place: string, name: string, except?: string) {
  const secrets = [...server.issued, ...ACCOUNTS.flatMap(({ password, email }) => [password, email])];
  const entries = await listAll(place);
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  const own = files.filter((file) => !(except && file.startsWith(except + path.sep)) && !isTool(file));
  const found: string[] = [];
  for (const file of own) {
    if (await holdsAny(file, secrets)) found.push(path.relative(place, file));
  }
  expect(`${name} holds no secret (${own.length} files, ${secrets.length} secrets) ${found.join(', ')}`, !found.length);
}

/** The emulator adds and removes folders meanwhile, which can end a listing. */
async function listAll(place: string, attempts = 5) {
  for (;;) {
    try {
      return await readdir(place, { recursive: true, withFileTypes: true });
    } catch (error) {
      if (--attempts === 0) throw error;
    }
  }
}

/** In parts, because the encrypted ones are large. A secret can lie across two of them. */
async function holdsAny(file: string, secrets: string[]) {
  const overlap = Math.max(...secrets.map((secret) => secret.length)) - 1;
  let rest = Buffer.alloc(0);
  try {
    for await (const part of createReadStream(file, { highWaterMark: 8 * 1024 * 1024 })) {
      const bytes = Buffer.concat([rest, part as Buffer]);
      if (secrets.some((secret) => bytes.includes(secret))) return true;
      rest = Buffer.from(bytes.subarray(-overlap));
    }
  } catch (error) {
    // The emulator removes files while it runs. Any other error would hide what is in the file.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return false;
}

/** Copies of the installed SDK and Java, which are larger than everything else together. */
function isTool(file: string) {
  return /^\/private\/tmp\/[^/]+\/(tools|java|probe\/sdk)\//.test(file);
}
