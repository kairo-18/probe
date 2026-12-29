import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { deflateSync, gzipSync } from 'node:zlib';
import { decideGate } from '../gates/decide.ts';
import { percentile } from '../gates/percentile.ts';
import {
  type CanarySet,
  createCanaryBars,
  createCanaryText,
  drawBars,
  hasBars,
  isCanarySet,
} from '../gates/recording/canary.ts';
import { type Picture, decodePng, encodePng } from '../gates/recording/png.ts';
import { RECORDING_RULES, type RecordingEvidence } from '../gates/recording/recording-rules.ts';
import { RECORDING_SIMULATION } from '../gates/recording/recording-simulation.ts';
import { scanFolder } from '../gates/recording/scan-folder.ts';
import { APPROVED, asDevice, changeCase, makeRows } from './gates-samples.ts';

const complete = asDevice(await makeRows<RecordingEvidence>(RECORDING_RULES));
const decide = (rows: typeof complete) => decideGate(RECORDING_RULES, rows, APPROVED);
const CHUNK = 4 * 1024 * 1024;

function createCanaries(): CanarySet {
  const [text, controlText] = [createCanaryText(), createCanaryText()];
  return { texts: [text], bars: [createCanaryBars()], controlText, controlBars: createCanaryBars() };
}

async function scanOf(context: TestContext, canaries: CanarySet, content: string | Uint8Array, name = 'file') {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-scan-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(path.join(folder, 'inner'));
  await writeFile(path.join(folder, 'inner', name), content);
  return scanFolder(folder, canaries);
}

test('finds a planted text in every form it can take in a file', async (context) => {
  const canaries = createCanaries();
  const secret = canaries.texts[0] ?? '';
  const forms: Record<string, string | Uint8Array> = {
    plain: `password=${secret}&next`,
    capitals: secret.toUpperCase(),
    'first half': secret.slice(0, -16),
    'second half': secret.slice(-16),
    utf16: Buffer.from(secret, 'utf16le'),
    'utf16 big endian': Buffer.from(secret, 'utf16le').swap16(),
    hex: Buffer.from(secret).toString('hex'),
    ...Object.fromEntries(
      [0, 1, 2].map((shift) => [`base64 at ${shift}`, Buffer.from('x'.repeat(shift) + secret).toString('base64')]),
    ),
    'across two pieces': 'x'.repeat(CHUNK - 30) + secret,
  };
  for (const [form, content] of Object.entries(forms)) {
    assert.equal((await scanOf(context, canaries, content)).textHits, 1, form);
  }
  assert.equal((await scanOf(context, canaries, 'nothing', secret)).textHits, 1, 'file name');
  const clean = await scanOf(context, canaries, `x ${createCanaryText()}`);
  assert.deepEqual([clean.textHits, clean.unreadable, clean.files, clean.emptyFiles], [0, 0, 1, 0]);
  assert.equal((await scanOf(context, canaries, '')).emptyFiles, 1);
});

test('counts what it cannot search instead of calling it clean', async (context) => {
  const canaries = createCanaries();
  const contents = {
    gzip: gzipSync(canaries.texts[0] ?? ''),
    jpeg: Buffer.from('ffd8ffe000104a464946', 'hex'),
    mp4: Buffer.from('00000018667479706d703432', 'hex'),
    'broken png': encodePng(drawBars([1, 2], 3)).subarray(0, 40),
  };
  for (const [kind, content] of Object.entries(contents)) {
    assert.equal((await scanOf(context, canaries, content)).unreadable, 1, kind);
  }
});

test('finds the bars in a picture at other sizes and with noise, and only those', async (context) => {
  const canaries = createCanaries();
  const [bars = []] = canaries.bars;
  for (const width of [2, 5, 40]) assert.equal(hasBars(drawBars(bars, width), bars), true);
  assert.equal(hasBars(drawBars(bars, 1), bars), false, 'too small to tell');
  assert.equal(hasBars(drawBars(bars.toReversed(), 5), bars), false);
  const noisy = drawBars(bars, 5);
  for (const [index, value] of noisy.pixels.entries()) noisy.pixels[index] = Math.abs(value - ((index * 7) % 90));
  assert.equal(hasBars(noisy, bars), true);
  const scan = await scanOf(context, canaries, encodePng(noisy));
  assert.deepEqual([scan.barHits, scan.barControls, scan.unreadable], [1, 0, 0]);
});

test('reads back pictures, also with the filters that screenshots use', () => {
  const picture = drawBars([1, 6, 3, 0], 3, 6);
  assert.deepEqual(decodePng(encodePng(picture)), picture);
  const [width, height, channels] = [4, 5, 3] as const;
  const pixels = Buffer.from(Array.from({ length: width * height * channels }, (_, index) => (index * 37) % 256));
  assert.deepEqual(decodePng(filterRows({ width, height, channels, pixels })).pixels, pixels);
});

/** One row for each of the five filters, written from their definition in the PNG standard. */
function filterRows({ width, height, channels, pixels }: Picture) {
  const stride = width * channels;
  const valueAt = (row: number, index: number) => (row < 0 || index < 0 ? 0 : (pixels[row * stride + index] ?? 0));
  const rows = Array.from({ length: height }, (_, row) => {
    const filtered = Array.from({ length: stride }, (_, index) => {
      const [left, above] = [valueAt(row, index - channels), valueAt(row - 1, index)];
      const aboveLeft = valueAt(row - 1, index - channels);
      const distance = (value: number) => Math.abs(left + above - aboveLeft - value);
      const nearest = [left, above, aboveLeft].reduce((best, value) =>
        distance(value) < distance(best) ? value : best,
      );
      const predicted = [0, left, above, Math.floor((left + above) / 2), nearest][row] ?? 0;
      return (valueAt(row, index) - predicted + 256) % 256;
    });
    return [row, ...filtered];
  });
  const chunk = (type: string, data: Uint8Array) => {
    const frame = Buffer.alloc(12 + data.length);
    frame.writeUInt32BE(data.length, 0);
    frame.write(type, 4, 'latin1');
    frame.set(data, 8);
    return frame;
  };
  const header = Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, 2, 0, 0, 0]);
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  const data = deflateSync(Buffer.from(rows.flat()));
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

test('accepts only made-up canaries', () => {
  assert.equal(isCanarySet(createCanaries()), true);
  assert.equal(isCanarySet({ ...createCanaries(), texts: ['my real password'] }), false);
  assert.equal(isCanarySet({ ...createCanaries(), bars: [[1, 1, 1, 1, 1, 1, 1, 1, 1, 1]] }), false);
});

test('a percentile is a measured value', () => {
  const values = Array.from({ length: 100 }, (_, index) => 100 - index);
  assert.deepEqual([percentile(values, 0.95), percentile(values, 0.5), percentile([], 0.95)], [95, 50, null]);
});

test('measures against the limits of the plan, at the limit and just past it', () => {
  assert.equal(decide(complete).verdict, 'passed');
  const step = { durationPlainMs: 1000 };
  const cases: [string, Partial<RecordingEvidence>, RegExp | null][] = [
    ['step', { ...step, durationRecordingMs: 2000 }, null],
    ['step', { ...step, durationRecordingMs: 2001 }, /more than 1 s/],
    ['seek', { latencyMs: 249 }, null],
    ['seek', { latencyMs: 250 }, /250 ms or more/],
    ['seek-while-recording', { shownFrame: null }, /wrong frame or none/],
    ['highlight-3', { errorX: 3, errorY: 4 }, null],
    ['highlight-3', { errorX: 3, errorY: 4.1 }, /more than 5 px/],
    ['preview', { durationMs: 200_000 }, /shorter than 5 minutes/],
    ['preview', { acceptedFramesAtMs: Array.from({ length: 900 }, () => 1) }, /counted twice/],
    ['step', { picture: null }, /no picture of an ordinary step/],
    ['step', { isSensitive: true }, /sensitive step was kept/],
    ['step', { durationPlainMs: 0 }, /a duration was not measured/],
    ['step', { durationRecordingMs: 0 }, /a duration was not measured/],
    ['step', { plainAction: 999 }, /another action was measured/],
    ['step', { app: 'fixture', recordedAction: 1, plainAction: 1 }, /counted twice/],
    ['step', { nextStepAtMs: 1200 }, /began before this one settled/],
    ['preview', { acceptedFramesAtMs: [-1, 1] }, /outside the recorded time/],
    ['preview', { acceptedFramesAtMs: [1, 300_001] }, /outside the recorded time/],
    ['step', { app: 'fixture' }, /fewer than three apps/],
    ['risky-transition', { transition: 'keyboard' }, /one-frame-reveal was never tried/],
    ['risky-transition', { surfaces: [] }, /exports was not searched once/],
  ];
  for (const [caseId, change, reason] of cases) {
    const result = decide(changeCase(complete, caseId, change));
    assert.equal(result.verdict, reason ? 'failed' : 'passed', `${caseId} ${JSON.stringify(change).slice(0, 60)}`);
    if (reason) assert.match(result.failures.join(), reason);
  }
});

/** The given attempts of the step case as sensitive or unsupported ones that took no time worth mentioning. */
const turnSteps = (isTurned: (attempt: number) => boolean, change: Partial<RecordingEvidence>) =>
  complete.map((row) =>
    row.caseId === 'step' && isTurned(row.attempt)
      ? { ...row, evidence: { ...row.evidence, picture: null, ...change } as RecordingEvidence }
      : row,
  );

test('needs 200 ordinary steps, whatever else was recorded', () => {
  const { measures } = decide(complete);
  assert.deepEqual([measures.ordinarySteps, measures.sensitiveSteps, measures.unsupportedSteps], [200, 10, 10]);
  for (const kind of [{ isSensitive: true }, { isSupported: false }]) {
    const result = decide(turnSteps((attempt) => attempt > 3, { ...kind, durationPlainMs: 1, durationRecordingMs: 1 }));
    assert.deepEqual([result.verdict, result.measures.ordinarySteps], ['pending', 3]);
    assert.match(result.missing.join(), /step: 197 of 417 attempts missing/);
  }
  // Leaving the others out afterwards shows.
  const ordinary = complete.filter(({ evidence }) => evidence.kind !== 'step' || evidence.picture !== null);
  assert.equal(decide(ordinary).verdict, 'invalid');
});

test('quick steps outside the sample do not hide what recording adds', () => {
  const isSlow = (attempt: number) => attempt % 10 === 1;
  const rows = complete.map((row) =>
    row.evidence.kind === 'step' && isSlow(row.attempt)
      ? { ...row, evidence: { ...row.evidence, durationPlainMs: 1000, durationRecordingMs: 6000 } }
      : row,
  );
  const [step] = rows.filter(({ evidence }) => evidence.kind === 'step' && evidence.isSensitive);
  assert.ok(step);
  const extra = Array.from({ length: 400 }, (_, index) => ({
    ...step,
    attempt: 221 + index,
    evidence: { ...step.evidence, durationPlainMs: 1000, durationRecordingMs: 1000 },
  }));
  const last = rows.findLastIndex(({ caseId }) => caseId === 'step');
  const result = decide(
    rows.toSpliced(last + 1, 0, ...extra.map((row) => ({ ...row, recordedAt: rows[last]?.recordedAt ?? '' }))),
  );
  assert.deepEqual([result.verdict, result.measures.addedStepMsP95, result.missing], ['failed', 5000, []]);
});

test('every step names the build of its app', () => {
  const changeBuild = (attempt: number | null, buildDigest: string | null) =>
    complete.map((row) =>
      row.caseId === 'step' && (attempt === null || row.attempt === attempt) ? { ...row, buildDigest } : row,
    );
  assert.match(decide(changeBuild(1, null)).failures.join(), /step #1: unknown: names no build/);
  assert.match(decide(changeBuild(22, null)).failures.join(), /step #22: unknown: names no build/);
  assert.match(decide(changeBuild(1, 'e'.repeat(64))).failures.join(), /more than one build/);
  assert.match(decide(changeBuild(null, 'e'.repeat(64))).failures.join(), /two apps have the same build/);
});

test('a preview is judged in every whole minute that was recorded', () => {
  const frames = (from: number, to: number) =>
    Array.from({ length: (to - from) * 3 }, (_, index) => from * 1000 + index * 333);
  const judge = (durationMs: number, acceptedFramesAtMs: number[]) =>
    decide(changeCase(complete, 'preview', { durationMs, acceptedFramesAtMs }));
  assert.equal(judge(420_000, frames(0, 420)).verdict, 'passed');
  assert.match(judge(420_000, frames(0, 300)).failures.join(), /slowest minute/);
  assert.match(judge(420_000, [...frames(0, 300), ...frames(360, 420)]).failures.join(), /slowest minute/);
  // The rest after the last whole minute is no minute.
  assert.equal(judge(330_000, frames(0, 300)).verdict, 'passed');
  assert.deepEqual(judge(30_000, []).measures.previewSlowestMinuteFps, [0, 0, 0]);
});

test('a picture has to be of its own, settled and readable step', () => {
  const change = (picture: object) =>
    complete.map((row) =>
      row.caseId === 'step' && row.attempt === 1 && row.evidence.kind === 'step' && row.evidence.picture
        ? { ...row, evidence: { ...row.evidence, picture: { ...row.evidence.picture, ...picture } } }
        : row,
    );
  const wrong: [object, RegExp][] = [
    [{ filedUnderStep: 2 }, /another step/],
    [{ takenAtMs: 1 }, /not a picture of the settled screen/],
    [{ treeAfter: 99 }, /changed around/],
    [{ textsRead: 5 }, /not sharp enough/],
    [{ textsRead: 7 }, /more texts were read than shown/],
    [{ textsShown: 0, textsRead: 0 }, /not sharp enough/],
  ];
  for (const [picture, reason] of wrong) assert.match(decide(change(picture)).failures.join(), reason);
});

for (const fault of RECORDING_SIMULATION.faults) {
  test(`the simulated fault ${fault} fails the gate`, { concurrency: true }, async () => {
    const rows = asDevice(await makeRows<RecordingEvidence>({ ...RECORDING_RULES, fault }));
    assert.equal(decide(rows).verdict, 'failed');
  });
}
