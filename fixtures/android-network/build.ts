// Builds the network fixture with the installed SDK only, like ../android/build.ts. The places are part of the APK.
//   ANDROID_HOME=... JAVA_HOME=... node fixtures/android-network/build.ts --out <empty folder outside the repository>
//     --service <port> --forbidden tcp/10.0.2.2/1234,udp/10.0.2.2/1235
// Kept apart from ../android, whose files identify the evidence of G1.
import { execFile } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { createOutputFolder } from '../android/output-folder.ts';

const SOURCE = import.meta.dirname;
const KEY_PASSWORD = 'fixture';
const PACKAGE = 'dev.probe.network';
const run = promisify(execFile);
const text = { type: 'string' } as const;
const { values } = parseArgs({ options: { out: text, service: text, forbidden: text } });
const { ANDROID_HOME, JAVA_HOME } = process.env;
if (!ANDROID_HOME || !JAVA_HOME || !values.out || !/^\d+$/.test(values.service ?? '')) {
  console.error('Set ANDROID_HOME and JAVA_HOME, and pass --out <folder> and --service <port>');
  process.exit(2);
}
const places = (values.forbidden ?? '').split(',').filter(Boolean);
if (!places.every((place) => /^(tcp|udp)\/[\w.:]+\/\d+$/.test(place))) throw Error('Write a place as tcp/host/port');

const out = await createOutputFolder(values.out, path.resolve(SOURCE, '../..'));
const buildTools = path.join(ANDROID_HOME, 'build-tools', '36.0.0');
const platform = path.join(ANDROID_HOME, 'platforms', 'android-36', 'android.jar');
const env = { PATH: `${JAVA_HOME}/bin:/usr/bin:/bin`, JAVA_HOME, HOME: out };
const inOut = (...names: string[]) => path.join(out, ...names);
const tool = (name: string, ...args: string[]) => run(path.join(buildTools, name), args, { env });
const java = (name: string, ...args: string[]) => run(path.join(JAVA_HOME, 'bin', name), args, { env });

await linkResources();
await compileCode();
await sign();
console.log(inOut('network.apk'));

async function linkResources() {
  await tool('aapt2', 'compile', '--dir', path.join(SOURCE, 'res'), '-o', inOut('resources.zip'));
  const inputs = ['-I', platform, '--manifest', path.join(SOURCE, 'AndroidManifest.xml'), inOut('resources.zip')];
  await tool('aapt2', 'link', '-o', inOut('unsigned.apk'), '--java', out, ...inputs);
}

async function compileCode() {
  const list = places.map((place) => JSON.stringify(place)).join(', ');
  const code = `package ${PACKAGE};\n\nfinal class Places {\n    static final int SERVICE_PORT = ${values.service};\n    static final String[] FORBIDDEN = { ${list} };\n}\n`;
  await writeFile(inOut('Places.java'), code);
  await mkdir(inOut('classes'));
  const sources = [path.join(SOURCE, 'MainActivity.java'), inOut(...PACKAGE.split('.'), 'R.java'), inOut('Places.java')];
  await java('javac', '--release', '11', '-classpath', platform, '-d', inOut('classes'), ...sources);
  const files = (await readdir(inOut('classes'), { recursive: true })).filter((file) => file.endsWith('.class'));
  const compiled = files.map((file) => inOut('classes', file));
  await tool('d8', '--lib', platform, '--min-api', '26', '--output', out, ...compiled);
  await run('/usr/bin/zip', ['-q', '-j', inOut('unsigned.apk'), inOut('classes.dex')], { env });
}

async function sign() {
  const secrets = ['-storepass', KEY_PASSWORD, '-keypass', KEY_PASSWORD];
  const kind = ['-alias', 'fixture', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650'];
  await java('keytool', '-genkeypair', '-keystore', inOut('test.keystore'), ...secrets, ...kind, '-dname', 'CN=Probe');
  await tool('zipalign', '4', inOut('unsigned.apk'), inOut('aligned.apk'));
  const signing = ['--ks', inOut('test.keystore'), '--ks-pass', `pass:${KEY_PASSWORD}`];
  await tool('apksigner', 'sign', ...signing, '--out', inOut('network.apk'), inOut('aligned.apk'));
}
