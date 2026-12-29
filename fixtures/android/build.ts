// Builds the fixture APKs with the installed SDK only: no Gradle, no downloads, no device.
//   ANDROID_HOME=... JAVA_HOME=... node fixtures/android/build.ts --out <empty folder outside the repository>
// All variants share one key made for that folder. Keep the key and the APKs out of Git.
import { execFile } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { createOutputFolder } from './output-folder.ts';

const VARIANTS = {
  broken: { addedPerTap: 2, isDelayed: false },
  corrected: { addedPerTap: 1, isDelayed: false },
  'delayed-broken': { addedPerTap: 2, isDelayed: true },
  'delayed-corrected': { addedPerTap: 1, isDelayed: true },
  'dead-button': { addedPerTap: 0, isDelayed: false },
};
const SOURCE = import.meta.dirname;
const REPOSITORY = path.resolve(SOURCE, '../..');
// A throwaway test key. The password protects nothing.
const KEY_PASSWORD = 'fixture';
const run = promisify(execFile);

const { ANDROID_HOME, JAVA_HOME } = process.env;
const { values: options } = parseArgs({ options: { out: { type: 'string' } } });
if (!ANDROID_HOME || !JAVA_HOME || !options.out) {
  console.error('Set ANDROID_HOME and JAVA_HOME, and pass --out <folder>');
  process.exit(2);
}
const sdk = path.resolve(ANDROID_HOME);
const javaHome = path.resolve(JAVA_HOME);
const out = await createOutputFolder(options.out, REPOSITORY);
const buildTools = path.join(sdk, 'build-tools', '36.0.0');
const platform = path.join(sdk, 'platforms', 'android-36', 'android.jar');
const env = { PATH: `${javaHome}/bin:/usr/bin:/bin`, JAVA_HOME: javaHome, HOME: out };

const key = await createKey();
await Promise.all(Object.keys(VARIANTS).map((variant) => buildVariant(variant as keyof typeof VARIANTS)));

async function createKey() {
  const file = path.join(out, 'test.keystore');
  const secrets = ['-storepass', KEY_PASSWORD, '-keypass', KEY_PASSWORD];
  const kind = ['-alias', 'fixture', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650'];
  await java('keytool', ['-genkeypair', '-keystore', file, ...secrets, ...kind, '-dname', 'CN=Probe Fixture']);
  return file;
}

async function buildVariant(variant: keyof typeof VARIANTS) {
  const work = path.join(out, 'work', variant);
  const classes = path.join(work, 'classes');
  await mkdir(classes, { recursive: true });
  const unsigned = await linkResources(work);
  await compileCode(variant, work, classes);
  await run('/usr/bin/zip', ['-q', '-j', unsigned, path.join(work, 'classes.dex')], { env });
  const aligned = path.join(work, 'aligned.apk');
  await run(path.join(buildTools, 'zipalign'), ['4', unsigned, aligned], { env });
  const apk = path.join(out, `fixture-${variant}.apk`);
  const signing = ['--ks', key, '--ks-pass', `pass:${KEY_PASSWORD}`, '--out', apk, aligned];
  await run(path.join(buildTools, 'apksigner'), ['sign', ...signing], { env });
  console.log(apk);
}

async function linkResources(work: string) {
  const aapt2 = path.join(buildTools, 'aapt2');
  const resources = path.join(work, 'resources.zip');
  const unsigned = path.join(work, 'unsigned.apk');
  await run(aapt2, ['compile', '--dir', path.join(SOURCE, 'res'), '-o', resources], { env });
  const inputs = ['-I', platform, '--manifest', path.join(SOURCE, 'AndroidManifest.xml'), resources];
  await run(aapt2, ['link', '-o', unsigned, '--java', work, ...inputs], { env });
  return unsigned;
}

async function compileCode(variant: keyof typeof VARIANTS, work: string, classes: string) {
  const { addedPerTap, isDelayed } = VARIANTS[variant];
  const variantFile = path.join(work, 'Variant.java');
  await writeFile(
    variantFile,
    `package dev.probe.fixture;\n\nfinal class Variant {\n    static final int ADDED_PER_TAP = ${addedPerTap};\n    static final boolean IS_DELAYED = ${isDelayed};\n}\n`,
  );
  const sources = [
    path.join(SOURCE, 'MainActivity.java'),
    path.join(work, 'dev', 'probe', 'fixture', 'R.java'),
    variantFile,
  ];
  await java('javac', ['--release', '11', '-classpath', platform, '-d', classes, ...sources]);
  const compiled = (await readdir(classes, { recursive: true })).filter((file) => file.endsWith('.class'));
  const inputs = compiled.map((file) => path.join(classes, file));
  await run(path.join(buildTools, 'd8'), ['--lib', platform, '--min-api', '26', '--output', work, ...inputs], { env });
}

function java(tool: string, args: string[]) {
  return run(path.join(javaHome, 'bin', tool), args, { env });
}
