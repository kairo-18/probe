import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { readFileList } from '../apk-files.ts';
import { COHORT, type CohortCase, deviationsOf, findCase } from '../cohort.ts';
import type { ApkFacts, Inspection } from '../inspect-apk.ts';
import { readManifest } from '../manifest.ts';
import {
  type GateRow,
  type Reason,
  decideGate,
  exitCodeFor,
  nextRun,
  rejectSharedArtifacts,
  rejectionReason,
  reviewFlags,
  rowsOfRun,
} from '../manifest-gate.ts';
import { ALIAS_LAUNCHER, FILES, MANIFEST, SIGNER } from './sample-apk.ts';

const REQUIRED = COHORT.filter(({ role }) => role === 'required');

test('the cohort is seven different apps, each pinned', () => {
  assert.equal(REQUIRED.length, 7);
  assert.equal(new Set(REQUIRED.map(({ applicationId }) => applicationId)).size, 7);
  for (const { revision, source, buildCommand } of COHORT) assert.ok(revision && source && buildCommand);
});

test('the rows decide about deviations, not the cohort of today', () => {
  const exact = REQUIRED.map(inspectedRow);
  const complete = decideGate(exact);
  assert.deepEqual([complete.status, complete.incomplete], ['complete', []]);
  assert.equal(exitCodeFor(complete), 0);

  const [first, ...others] = exact;
  assert.ok(first);
  for (const deviation of ['substitute-ndk', 'unverified-provenance'] as const) {
    const deviating = decideGate([{ ...first, deviations: [deviation] }, ...others]);
    assert.deepEqual([deviating.status, deviating.incomplete], ['complete-with-deviations', []]);
    assert.equal(exitCodeFor(deviating), 1);
  }
  assert.equal(exitCodeFor(decideGate(others)), 1);
});

test('the first recorded run keeps its verdict and its deviations', async () => {
  const rows = rowsOfRun(await recordedRows(), 1);
  const { status, inspected } = decideGate(rows);
  assert.deepEqual([rows.length, status, inspected.length], [15, 'complete-with-deviations', 7]);
  const deviating = rows.filter(({ role, deviations }) => role === 'required' && deviations.length > 0);
  assert.deepEqual(
    deviating.map(({ caseId, deviations }) => [caseId, ...deviations]),
    [
      ['joplin', 'substitute-ndk'],
      ['react-native-template', 'previous-template', 'substitute-ndk'],
      ['expo-template', 'previous-template', 'substitute-ndk'],
      ['flutter-template', 'substitute-ndk'],
    ],
  );
});

test('the run with the documented builds is complete, by the recorded files alone', async () => {
  const rows = rowsOfRun(await recordedRows(), 2);
  assert.deepEqual([rows.length, decideGate(rows).status], [14, 'complete']);
  for (const { caseId, buildDigest, deviations, facts } of rows) {
    const candidate = findCase(caseId);
    assert.ok(candidate && buildDigest);
    assert.deepEqual(deviations, deviationsOf(candidate, buildDigest));
    assert.equal(rejectionReason(candidate, { digest: buildDigest, facts, failure: null }), null);
  }
});

test('no file measured as a substitute can count as exact today', async () => {
  const substitutes = rowsOfRun(await recordedRows(), 1).filter(({ deviations }) => deviations.length > 0);
  assert.equal(substitutes.length, 6);
  for (const { caseId, buildDigest, facts } of substitutes) {
    const candidate = findCase(caseId);
    assert.ok(candidate && buildDigest && facts);
    assert.notDeepEqual(deviationsOf(candidate, buildDigest), []);
    // The package and variant alone would let these three through.
    const isAccepted = rejectionReason(candidate, { digest: buildDigest, facts, failure: null }) === null;
    const hasSamePackage = ['joplin', 'joplin-release', 'flutter-template'].includes(caseId);
    assert.equal(isAccepted, hasSamePackage);
    if (hasSamePackage) assert.deepEqual(deviationsOf(candidate, buildDigest), ['substitute-ndk']);
  }
});

test('a file nobody recorded has unverified provenance in every case', () => {
  for (const candidate of COHORT) {
    assert.deepEqual(deviationsOf(candidate, '0'.repeat(64)), ['unverified-provenance']);
    for (const digest of Object.keys(candidate.recordedBuilds)) assert.match(digest, /^[0-9a-f]{64}$/);
  }
  const digests = COHORT.flatMap(({ recordedBuilds }) => Object.keys(recordedBuilds));
  assert.equal(new Set(digests).size, digests.length);
});

test('runs in one file stay apart, also when a case was not in every run', () => {
  const [first, second] = REQUIRED.map(inspectedRow);
  assert.ok(first && second);
  const rows = [first, { ...first, run: 2, attempt: 2 }, { ...second, run: 2, attempt: 1 }];
  assert.deepEqual(rowsOfRun(rows, 1), rows.slice(0, 1));
  assert.deepEqual(rowsOfRun(rows, 2), rows.slice(1));
  assert.deepEqual([nextRun([]), nextRun([first]), nextRun(rows)], [1, 2, 3]);
});

test('a missing, incomplete or repeated case keeps the gate incomplete', () => {
  const rows = REQUIRED.map(inspectedRow);
  const [first, ...others] = rows;
  assert.ok(first);
  assert.deepEqual(decideGate(others).incomplete, ['loop']);
  assert.deepEqual(decideGate([{ ...first, observed: 'incomplete' }, ...others]).incomplete, ['loop']);
  assert.deepEqual(decideGate([first, ...rows]).incomplete, ['loop']);
  assert.equal(decideGate([]).status, 'incomplete');
  const contradictions: Partial<GateRow>[] = [
    { buildDigest: null },
    { facts: null },
    { reason: 'other-variant' },
    { role: 'fixture' },
  ];
  for (const change of contradictions) {
    assert.deepEqual(decideGate([{ ...first, ...change }, ...others]).incomplete, ['loop']);
  }
});

test('fixtures and extra variants never fill a gap', () => {
  const rows = COHORT.filter(({ id }) => id !== 'joplin').map(inspectedRow);
  assert.deepEqual(decideGate(rows).incomplete, ['joplin']);
});

test('one file cannot stand for two cases', () => {
  const [first, second, ...others] = REQUIRED.map(inspectedRow);
  assert.ok(first && second);
  const shared = [first, { ...second, buildDigest: first.buildDigest }, ...others];
  const rows = rejectSharedArtifacts(shared);
  assert.deepEqual(decideGate(shared).incomplete, [first.caseId, second.caseId]);
  assert.equal(rows[0]?.reason, 'same-artifact-as-another-case');

  const failed: GateRow = {
    ...second,
    buildDigest: first.buildDigest,
    observed: 'incomplete',
    reason: 'other-variant',
  };
  const reasons = rejectSharedArtifacts([first, failed]).map(({ reason }) => reason);
  assert.deepEqual(reasons, ['same-artifact-as-another-case', 'other-variant']);
});

test('a build that is not the one the case names is rejected', () => {
  const loop = findCase('loop');
  assert.ok(loop?.publishedDigest);
  const digest = loop.publishedDigest;
  const facts = { ...sampleFacts(), applicationId: loop.applicationId };
  const cases: [Inspection, Reason | null][] = [
    [{ digest, facts, failure: null }, null],
    [{ digest: null, facts: null, failure: null }, 'artifact-missing'],
    [{ digest: '0'.repeat(64), facts, failure: null }, 'published-digest-differs'],
    [{ digest, facts: null, failure: 'signer-not-verified' }, 'signer-not-verified'],
    [{ digest, facts: { ...facts, applicationId: 'org.other' }, failure: null }, 'other-application'],
    [{ digest, facts: { ...facts, framework: 'flutter' }, failure: null }, 'other-framework'],
    [{ digest, facts: { ...facts, isDebuggable: 'unknown' }, failure: null }, 'other-variant'],
  ];
  for (const [inspection, reason] of cases) assert.equal(rejectionReason(loop, inspection), reason);
});

test('review flags describe the build and do not change completeness', () => {
  const flagsOf = (manifest: string, files = FILES) =>
    reviewFlags({ ...readManifest(manifest), ...readFileList(files), signers: [SIGNER] });
  assert.deepEqual(flagsOf(MANIFEST), []);
  assert.deepEqual(flagsOf(ALIAS_LAUNCHER), ['launcher-is-alias']);
  const internet = '<uses-permission-sdk-23 android:name="android.permission.INTERNET" /><application';
  assert.deepEqual(flagsOf(MANIFEST.replace('<application', internet)), ['declares-internet']);
  assert.deepEqual(flagsOf(MANIFEST.replace('android:debuggable', 'android:testOnly')), [
    'not-debuggable',
    'test-only',
  ]);
  assert.deepEqual(flagsOf(MANIFEST.replace('android:exported="true"', 'android:enabled="false"')), [
    'launcher-disabled',
  ]);
  assert.deepEqual(flagsOf(MANIFEST.replace('android:exported="true"', 'android:exported="false"')), [
    'launcher-not-exported',
  ]);
  assert.deepEqual(flagsOf(MANIFEST.replace('package=', 'split="config.en"\n    package=')), ['split']);
  assert.deepEqual(flagsOf(MANIFEST.replace('category.LAUNCHER', 'category.DEFAULT')), ['no-launcher']);
  const secondLauncher = (isEnabled: boolean) => {
    const [activity = ''] = /<activity[^]*<\/activity>/.exec(MANIFEST) ?? [];
    const second = activity.replace('".MainActivity"', `".Second"\n            android:enabled="${isEnabled}"`);
    return MANIFEST.replace(activity, activity + '\n' + second);
  };
  assert.deepEqual(flagsOf(secondLauncher(true)), ['several-launchers']);
  assert.deepEqual(flagsOf(secondLauncher(false)), ['launcher-disabled']);
  for (const attribute of ['android:enabled="@ref/0x1"', 'android:exported="@ref/0x1"']) {
    assert.deepEqual(flagsOf(MANIFEST.replace('android:exported="true"', attribute)), ['something-unknown']);
  }
  assert.deepEqual(flagsOf(MANIFEST, FILES + '/lib/x86/libreactnative.so\n'), ['code-not-bundled']);
});

async function recordedRows() {
  const text = await readFile(path.join(import.meta.dirname, '../results.jsonl'), 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as GateRow);
}

function sampleFacts(): ApkFacts {
  return { ...readManifest(MANIFEST), ...readFileList(FILES), signers: [SIGNER] };
}

function inspectedRow(candidate: CohortCase, index: number): GateRow {
  const { id, role, source, revision, variant, buildCommand } = candidate;
  return {
    gate: 'G0',
    caseId: id,
    role,
    setupId: 'sample',
    source,
    appRevision: revision,
    variant,
    buildCommand,
    deviations: [],
    probeRevision: 'sample',
    recordedAt: '2026-01-01T00:00:00.000Z',
    attempt: 1,
    buildDigest: String(index).padStart(64, '0'),
    expected: 'inspected',
    observed: 'inspected',
    reason: null,
    timingsMs: { inspect: 1 },
    reviewFlags: [],
    facts: sampleFacts(),
  };
}
