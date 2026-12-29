import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileList } from '../apk-files.ts';
import { readManifest } from '../manifest.ts';
import { parseXml } from '../manifest-xml.ts';
import { ALIAS_LAUNCHER, FILES, MANIFEST } from './sample-apk.ts';

test('reads identity, permissions and launcher from the merged manifest', () => {
  const facts = readManifest(MANIFEST);
  assert.equal(facts.applicationId, 'org.example.app');
  assert.deepEqual([facts.versionName, facts.versionCode, facts.minSdk, facts.targetSdk], ['1.2', '7', 26, 36]);
  assert.deepEqual(facts.permissions, [
    { name: 'android.permission.BLUETOOTH', onlyFromSdk23: false, maxSdkVersion: 30 },
    { name: 'android.permission.VIBRATE', onlyFromSdk23: false, maxSdkVersion: null },
  ]);
  assert.deepEqual(facts.launchers, [
    { component: 'org.example.app.MainActivity', aliasOf: null, isEnabled: true, isExported: true },
  ]);
  assert.deepEqual([facts.isDebuggable, facts.isTestOnly, facts.isSplit], [true, false, false]);
});

test('an app without permissions is a valid observation', () => {
  assert.deepEqual(readManifest(MANIFEST.replace(/<uses-permission[^>]*>/g, '')).permissions, []);
});

test('tells an alias, a disabled launcher, several launchers and none apart', () => {
  assert.equal(readManifest(ALIAS_LAUNCHER).launchers[0]?.aliasOf, 'org.example.app.MainActivity');

  const disabled = MANIFEST.replace('android:exported="true"', 'android:enabled="false"');
  assert.equal(readManifest(disabled).launchers[0]?.isEnabled, false);
  const disabledApplication = MANIFEST.replace('android:debuggable="true"', 'android:enabled="false"');
  assert.equal(readManifest(disabledApplication).launchers[0]?.isEnabled, false);

  const activity = /<activity[\s\S]*<\/activity>/.exec(MANIFEST)?.[0] ?? '';
  assert.equal(readManifest(MANIFEST.replace(activity, activity + activity)).launchers.length, 2);
  assert.equal(readManifest(MANIFEST.replace(activity, '')).launchers.length, 0);
});

test('completes a class name without a package the way Android does', () => {
  const component = (name: string) =>
    readManifest(MANIFEST.replace('".MainActivity"', `"${name}"`)).launchers[0]?.component;
  assert.equal(component('MainActivity'), 'org.example.app.MainActivity');
  assert.equal(component('.ui.MainActivity'), 'org.example.app.ui.MainActivity');
  assert.equal(component('org.other.MainActivity'), 'org.other.MainActivity');
  const alias = ALIAS_LAUNCHER.replace('targetActivity=".MainActivity"', 'targetActivity="MainActivity"');
  assert.equal(readManifest(alias).launchers[0]?.aliasOf, 'org.example.app.MainActivity');
});

test('a launcher that is not exported is not the same as a disabled one', () => {
  const launcher = (attribute: string) => {
    const [first] = readManifest(MANIFEST.replace('android:exported="true"', attribute)).launchers;
    return [first?.isEnabled, first?.isExported];
  };
  assert.deepEqual(launcher('android:exported="false"'), [true, false]);
  assert.deepEqual(launcher('android:enabled="false"'), [false, true]);
  assert.deepEqual(launcher('android:exported="@ref/0x7f050001"'), [true, 'unknown']);
});

test('permissions have one order, also when a name is declared twice', () => {
  const declared = [
    '<uses-permission-sdk-23 android:name="a.b_c" />',
    '<uses-permission android:name="a.b_c" />',
    '<uses-permission android:name="a.bc" />',
    '<uses-permission android:name="a.B" />',
    '<uses-permission android:name="a.b_c" android:maxSdkVersion="30" />',
  ];
  const read = (lines: string[]) =>
    readManifest(
      MANIFEST.replace(/<uses-permission[^>]*>/g, '').replace('<application', lines.join('') + '<application'),
    ).permissions.map(({ name, onlyFromSdk23, maxSdkVersion }) => [name, onlyFromSdk23, maxSdkVersion]);
  const expected = [
    ['a.B', false, null],
    ['a.b_c', false, 30],
    ['a.b_c', false, null],
    ['a.b_c', true, null],
    ['a.bc', false, null],
  ];
  assert.deepEqual(read(declared), expected);
  assert.deepEqual(read(declared.toReversed()), expected);
});

test('MAIN and LAUNCHER in separate filters do not make a launcher', () => {
  const separate = MANIFEST.replace('<category', '</intent-filter><intent-filter><category');
  assert.deepEqual(readManifest(separate).launchers, []);
});

test('a resource reference is unknown, not false', () => {
  const referenced = MANIFEST.replace('android:debuggable="true"', 'android:testOnly="@ref/0x7f050001"');
  const facts = readManifest(referenced);
  assert.equal(facts.isTestOnly, 'unknown');
  assert.equal(facts.isDebuggable, false);
  const launcher = MANIFEST.replace('android:exported="true"', 'android:enabled="@ref/0x7f050002"');
  assert.equal(readManifest(launcher).launchers[0]?.isEnabled, 'unknown');
});

test('recognises each way of saying that an APK is split', () => {
  const root = 'package="org.example.app"';
  const marker = '<meta-data android:name="com.android.vending.splits.required" android:value="true" />';
  for (const split of [
    MANIFEST.replace(root, `${root} split="config.arm64_v8a"`),
    MANIFEST.replace(root, `${root} android:isSplitRequired="true"`),
    MANIFEST.replace(root, `${root} android:requiredSplitTypes="base__abi"`),
    MANIFEST.replace('</application>', marker + '</application>'),
  ]) {
    assert.equal(readManifest(split).isSplit, true);
  }
});

test('a split marker in a resource is unknown, and one clear yes decides', () => {
  const root = 'package="org.example.app"';
  const marker = (value: string) =>
    MANIFEST.replace(
      '</application>',
      `<meta-data android:name="com.android.vending.splits.required" ${value} /></application>`,
    );
  for (const unknown of [
    marker('android:value="@ref/0x7f050001"'),
    marker('android:resource="@ref/0x7f050001"'),
    MANIFEST.replace(root, `${root} android:isSplitRequired="@ref/0x7f050001"`),
    MANIFEST.replace(root, `${root} android:requiredSplitTypes="@ref/0x7f0f0001"`),
  ]) {
    assert.equal(readManifest(unknown).isSplit, 'unknown');
  }
  const both = marker('android:resource="@ref/0x7f050001"').replace(root, `${root} android:isSplitRequired="true"`);
  assert.equal(readManifest(both).isSplit, true);
  assert.equal(readManifest(marker('android:value="false"')).isSplit, false);
});

test('refuses a manifest it cannot read in full', () => {
  for (const malformed of [
    '',
    'Exception in thread "main"',
    MANIFEST.slice(0, 400),
    MANIFEST + MANIFEST,
    MANIFEST.replace('</activity>', ''),
    MANIFEST.replace('</activity>', '</activity android:name="x">'),
    MANIFEST.replace('</activity>', '</activity/>'),
    MANIFEST.replace('<application', '<?xml version="1.0" encoding="utf-8"?><application'),
    MANIFEST.replace('<manifest', '<?xml version="1.0" encoding="utf-8"?><manifest'),
    '\n' + MANIFEST,
    MANIFEST.replace('"1.2"', '"1 "quoted" 2"'),
    MANIFEST.replace(' package="org.example.app"', ''),
    MANIFEST.replace('"26"', '"Baklava"'),
    MANIFEST.replace('android:debuggable="true"', 'android:debuggable="maybe"'),
    MANIFEST.replace('android.permission.VIBRATE', '/Users/someone/private'),
  ]) {
    assert.throws(() => readManifest(malformed));
  }
});

test('reads ABIs, framework and bundled code from the file list', () => {
  assert.deepEqual(readFileList(FILES), { abis: [], framework: 'native', bundledCode: 'not-applicable' });

  const reactNative = FILES + '/lib/x86_64/libreactnative.so\n/lib/arm64-v8a/libreactnative.so\n';
  assert.deepEqual(readFileList(reactNative), {
    abis: ['arm64-v8a', 'x86_64'],
    framework: 'react-native',
    bundledCode: 'not-found',
  });
  assert.equal(readFileList(reactNative + '/assets/index.android.bundle\n').bundledCode, 'bundled');

  const flutter = FILES + '/lib/arm64-v8a/libflutter.so\n';
  assert.equal(readFileList(flutter).bundledCode, 'not-found');
  assert.equal(readFileList(flutter + '/assets/flutter_assets/kernel_blob.bin\n').bundledCode, 'bundled');
  assert.equal(readFileList(flutter + '/lib/arm64-v8a/libapp.so\n').bundledCode, 'bundled');
});

test('refuses a file list that is empty, cut short or not a list', () => {
  for (const malformed of ['', '/classes.dex\n', FILES + 'Exception in thread "main"\n']) {
    assert.throws(() => readFileList(malformed));
  }
});

test('single quotes are malformed in a manifest, and only screens allow them', () => {
  const text = `<a b='c "d"' e="f 'g'" />`;
  assert.throws(() => parseXml(text), /Malformed/);
  assert.throws(() => readManifest(MANIFEST.replace(/package="([^"]*)"/, "package='$1'")));
  assert.deepEqual({ ...parseXml(text, { allowsSingleQuotes: true }).attributes }, { b: 'c "d"', e: "f 'g'" });
});
