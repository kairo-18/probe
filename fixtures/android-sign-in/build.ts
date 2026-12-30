// Builds the sign-in fixture with the installed SDK only, like ../android/build.ts.
//   ANDROID_HOME=... JAVA_HOME=... node fixtures/android-sign-in/build.ts --out <empty folder outside the repository>
//     --server <port of server.ts>
// Writes sign-in-broken.apk, which counts one note too many after the first, and sign-in-correct.apk with the same signer.
// Kept apart from ../android, whose files identify the evidence of G1.
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { createOutputFolder } from '../android/output-folder.ts';

const SOURCE = import.meta.dirname;
const KEY_PASSWORD = 'fixture';
const PACKAGE = 'dev.probe.signin';
const run = promisify(execFile);
const text = { type: 'string' } as const;
const { values } = parseArgs({ options: { out: text, server: text } });
const { ANDROID_HOME, JAVA_HOME } = process.env;
if (!ANDROID_HOME || !JAVA_HOME || !values.out || !/^\d+$/.test(values.server ?? '')) {
  console.error('Set ANDROID_HOME and JAVA_HOME, and pass --out <folder> and --server <port>');
  process.exit(2);
}

const out = await createOutputFolder(values.out, path.resolve(SOURCE, '../..'));
const buildTools = path.join(ANDROID_HOME, 'build-tools', '36.0.0');
const platform = path.join(ANDROID_HOME, 'platforms', 'android-36', 'android.jar');
const env = { PATH: `${JAVA_HOME}/bin:/usr/bin:/bin`, JAVA_HOME, HOME: out };
const inOut = (...names: string[]) => path.join(out, ...names);
const tool = (name: string, ...args: string[]) => run(path.join(buildTools, name), args, { env });
const java = (name: string, ...args: string[]) => run(path.join(JAVA_HOME, 'bin', name), args, { env });

await linkResources();
await createKey();
for (const variant of ['broken', 'correct']) {
  await compileCode(variant);
  await sign(variant);
  console.log(inOut(`sign-in-${variant}.apk`));
}

async function linkResources() {
  await tool('aapt2', 'compile', '--dir', path.join(SOURCE, 'res'), '-o', inOut('resources.zip'));
  const inputs = ['-I', platform, '--manifest', path.join(SOURCE, 'AndroidManifest.xml'), inOut('resources.zip')];
  await tool('aapt2', 'link', '-o', inOut('resources.apk'), '--java', out, ...inputs);
}

async function compileCode(variant: string) {
  const constants = `static final int SERVER_PORT = ${values.server};\n    static final boolean IS_BROKEN = ${variant === 'broken'};`;
  await mkdir(inOut(variant));
  await writeFile(inOut(variant, 'Variant.java'), `package ${PACKAGE};\n\nfinal class Variant {\n    ${constants}\n}\n`);
  const written = ['MainActivity.java', 'TokenStore.java'].map((file) => path.join(SOURCE, file));
  const sources = [...written, inOut(...PACKAGE.split('.'), 'R.java'), inOut(variant, 'Variant.java')];
  await java('javac', '--release', '11', '-classpath', platform, '-d', inOut(variant), ...sources);
  const files = (await readdir(inOut(variant), { recursive: true })).filter((file) => file.endsWith('.class'));
  const compiled = files.map((file) => inOut(variant, file));
  await tool('d8', '--lib', platform, '--min-api', '26', '--output', inOut(variant), ...compiled);
  await copyFile(inOut('resources.apk'), inOut(variant, 'unsigned.apk'));
  await run('/usr/bin/zip', ['-q', '-j', inOut(variant, 'unsigned.apk'), inOut(variant, 'classes.dex')], { env });
}

async function createKey() {
  const kind = ['-alias', 'fixture', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650'];
  const secrets = ['-storepass', KEY_PASSWORD, '-keypass', KEY_PASSWORD];
  await java('keytool', '-genkeypair', '-keystore', inOut('test.keystore'), ...secrets, ...kind, '-dname', 'CN=Probe');
}

async function sign(variant: string) {
  await tool('zipalign', '4', inOut(variant, 'unsigned.apk'), inOut(variant, 'aligned.apk'));
  const signing = ['--ks', inOut('test.keystore'), '--ks-pass', `pass:${KEY_PASSWORD}`];
  await tool('apksigner', 'sign', ...signing, '--out', inOut(`sign-in-${variant}.apk`), inOut(variant, 'aligned.apk'));
}
