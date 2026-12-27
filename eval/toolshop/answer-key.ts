import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Finding } from '../../packages/contract/src/index.ts';

// The key was written before the first live run. A change to it would make earlier results wrong.
const FROZEN_KEY_SHA256 = 'e23adec357c707826515b380c2fbf44033cc9126c233c941b04cc1db57fe16c8';

export interface ListedBug {
  id: string;
  title: string;
  page: string;
  functional: boolean;
  visibleInChromium: boolean;
  /** Functional and visible in Chromium: only these count toward the target. */
  counts: boolean;
  reason: string;
  /** Regular expressions, ignoring case: the page, and what a report must mention, all of it. */
  match?: { path: string; evidence: string[] };
}
interface AnswerKey {
  commit: string;
  listSha256: string;
  bugs: ListedBug[];
}

export interface Match {
  bug: ListedBug;
  /** The page and the words of the report that fit the bug. */
  evidence: string[];
  /** Other listed bugs that fit too: a person must look. */
  alternatives: string[];
}

/** The owner's licence forbids publishing copies of the list, so the key is on the computer that ran the evaluation only. */
export function hasAnswerKey() {
  return ['answer-key.json', 'listOfBugs.md'].every((file) => existsSync(path.join(import.meta.dirname, file)));
}

/** The official bug list, marked before any live run. Throws when either file changed since. */
export function readAnswerKey(): AnswerKey {
  if (!hasAnswerKey()) throw Error('The toolshop answer key is not in the repository, see docs/EVALUATION.md');
  const keyText = readFileSync(path.join(import.meta.dirname, 'answer-key.json'), 'utf8');
  const listText = readFileSync(path.join(import.meta.dirname, 'listOfBugs.md'), 'utf8');
  const key = JSON.parse(keyText) as AnswerKey;
  if (sha256(keyText) !== FROZEN_KEY_SHA256) throw Error('The toolshop answer key changed after it was frozen');
  if (sha256(listText) !== key.listSha256) throw Error('The toolshop bug list changed after it was frozen');
  return key;
}

/** The listed bug that a report describes, or null. Bugs named by the title win, then those that count. */
export function matchFinding(finding: Finding, bugs: ListedBug[]): Match | null {
  const report = [finding.title, finding.actual, JSON.stringify(finding.repro.checks)].join('\n');
  const candidates = bugs.flatMap((bug) => {
    const evidence = findEvidence(bug, finding.path, report);
    return evidence ? [{ bug, evidence, isNamedByTitle: !!findEvidence(bug, finding.path, finding.title) }] : [];
  });
  candidates.sort((a, b) => rank(b) - rank(a));
  const [best, ...others] = candidates;
  if (!best) return null;
  return { bug: best.bug, evidence: best.evidence, alternatives: others.map(({ bug }) => bug.id) };
}

function rank({ bug, isNamedByTitle }: { bug: ListedBug; isNamedByTitle: boolean }) {
  return Number(isNamedByTitle) * 2 + Number(bug.counts);
}

function findEvidence({ match }: ListedBug, pagePath: string, report: string) {
  if (!match || !new RegExp(match.path, 'i').test(pagePath)) return null;
  const quotes = match.evidence.map((pattern) => quoteMatch(report, new RegExp(pattern, 'i')));
  return quotes.every((quote) => quote !== null) ? ['page ' + pagePath, ...quotes] : null;
}

/** The match with some words around it. */
function quoteMatch(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match) return null;
  const start = Math.max(0, match.index - 30);
  return text
    .slice(start, match.index + match[0].length + 30)
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}
