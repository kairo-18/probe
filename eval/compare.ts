// Prints the tables of docs/EVALUATION.md from result files. Corrections come from reviews.json in the same folder, or
// else from eval/toolshop/reviews.json. Runs that something outside Probe spoiled are named there too: shown, not counted.
//   node eval/compare.ts [folder]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { scoreRun } from './scoring.ts';

type Row = ReturnType<typeof scoreRun>;
type Verdict = 'listed' | 'unlisted' | 'false';

interface Review {
  file: string;
  finding: string;
  verdict: Verdict;
  bug?: string;
}

interface ReviewedRun {
  file: string;
  row: Row;
  /** Verified functional bugs that count. */
  bugs: string[];
  verdicts: Verdict[];
  firstBugSeconds: number;
}

const LIMIT_SECONDS = 300;
const folder = process.argv[2] ?? path.join(import.meta.dirname, 'baselines/first-bug-2026-12-27');
const ownReviews = path.join(folder, 'reviews.json');
const reviewFile = existsSync(ownReviews) ? ownReviews : path.join(import.meta.dirname, 'toolshop/reviews.json');
const { reviews, spoiled = [] } = JSON.parse(readFileSync(reviewFile, 'utf8')) as {
  reviews: Review[];
  spoiled?: string[];
};
const runs = readdirSync(folder)
  .filter((name) => name.endsWith('.json') && name !== 'reviews.json')
  .sort()
  .map((name) => reviewRun(name.replace('.json', '')));

for (const phase of ['before', 'after', 'trial']) printRuns(runs.filter(({ file }) => file.startsWith(phase)));
printSummary();

function reviewRun(file: string): ReviewedRun {
  const [row] = JSON.parse(readFileSync(path.join(folder, file + '.json'), 'utf8')) as [Row];
  const verified = row.findings.filter((finding) => finding.verification === 'Verified');
  const judged = verified.map((finding) => {
    const review = reviews.find((entry) => entry.file === file && entry.finding === finding.label);
    const matched: Verdict = finding.bug ? 'listed' : 'false';
    const verdict = review?.verdict ?? matched;
    const bug = review ? review.bug : finding.counts && finding.bug;
    return { verdict, bug: verdict === 'listed' && bug ? bug : null, seconds: finding.verifiedAfterSeconds! };
  });
  const counted = judged.filter(({ bug }) => bug);
  return {
    file,
    row,
    bugs: [...new Set(counted.map(({ bug }) => bug!))].sort(),
    verdicts: judged.map(({ verdict }) => verdict),
    firstBugSeconds: Math.min(LIMIT_SECONDS, ...counted.map(({ seconds }) => seconds)),
  };
}

function printRuns(group: ReviewedRun[]) {
  console.log(
    '\n| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |',
  );
  console.log('|---|---|---|---|---|---|');
  for (const { file, row, bugs, verdicts, firstBugSeconds } of group) {
    const count = (verdict: Verdict) => verdicts.filter((candidate) => candidate === verdict).length;
    const first = row.clean ? '' : bugs.length ? `${firstBugSeconds} s` : `none (${LIMIT_SECONDS} s)`;
    const verdictText = `${count('listed')}, ${count('unlisted')}, ${count('false')}`;
    const tokens = Math.round(row.tokens.input / 1000) + ' k';
    console.log(`| ${[file, first, bugs.join(' ') || 'none', verdictText, tokens, row.steps].join(' | ')} |`);
  }
}

function printSummary() {
  const select = (phase: string, fixture: string, clean = false) =>
    runs.filter(
      ({ file, row }) =>
        file.startsWith(phase) && !spoiled.includes(file) && row.fixture === fixture && row.clean === clean,
    );
  const share = (group: ReviewedRun[], accepted: Verdict[]) => {
    const verdicts = group.flatMap((run) => run.verdicts);
    const hits = verdicts.filter((verdict) => accepted.includes(verdict)).length;
    if (!verdicts.length) return '0 of 0';
    return `${hits} of ${verdicts.length} (${Math.round((100 * hits) / verdicts.length)}%)`;
  };
  const bugsPerRun = (group: ReviewedRun[]) => mean(group.map(({ bugs }) => bugs.length)).toFixed(1);
  const tokens = (group: ReviewedRun[]) => Math.round(mean(group.map(({ row }) => row.tokens.input)) / 1000) + ' k';
  const measures: [string, (phase: string) => string][] = [
    ['Toolshop: median time to first functional bug', (phase) => median(select(phase, 'toolshop')) + ' s'],
    ['Toolshop: functional bugs per run', (phase) => bugsPerRun(select(phase, 'toolshop'))],
    ['Toolshop: precision', (phase) => share(select(phase, 'toolshop'), ['listed', 'unlisted'])],
    ['Toolshop: listed precision', (phase) => share(select(phase, 'toolshop'), ['listed'])],
    ['Toolshop: input tokens per run', (phase) => tokens(select(phase, 'toolshop'))],
    ['Toolshop, clean: false alarms', (phase) => share(select(phase, 'toolshop', true), ['false'])],
    ['Skerry: seeded bugs per run, of 6', (phase) => bugsPerRun(select(phase, 'skerry'))],
    ['Skerry: precision', (phase) => share(select(phase, 'skerry'), ['listed', 'unlisted'])],
    ['Skerry: input tokens per run', (phase) => tokens(select(phase, 'skerry'))],
  ];
  console.log('\n| Measure | Before | After |\n|---|---|---|');
  for (const [name, measure] of measures) console.log(`| ${name} | ${measure('before')} | ${measure('after')} |`);
}

function median(group: ReviewedRun[]) {
  const seconds = group.map(({ firstBugSeconds }) => firstBugSeconds).sort((one, other) => one - other);
  const middle = seconds.length / 2;
  return round((seconds.at(Math.floor(middle))! + seconds.at(Math.ceil(middle) - 1)!) / 2);
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function mean(values: number[]) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}
