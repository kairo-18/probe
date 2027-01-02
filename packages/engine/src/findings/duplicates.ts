import type { BugCheck, Finding } from '@probe/contract';
import { routeKey } from '../shared/page-identity.ts';

const FILLER_WORDS = new Set(
  'a an the is are be to of on in at for with without and or not no than when after before instead page'.split(' '),
);
const VIEWPORT_SCOPED_CHECKS = new Set<BugCheck['type']>(['horizontalOverflow', 'elementCovered', 'brokenImage']);

export interface ReportedBug {
  title: string;
  path: string;
  viewport?: { w: number; h: number };
}

/** The same checks, or the same page with nearly the same title. Layout and broken-image checks stay route/viewport scoped. */
export function isDuplicate(known: Finding, bug: ReportedBug, checks: BugCheck[]) {
  const isViewportScoped = hasViewportScopedCheck(checks) || hasViewportScopedCheck(known.repro.checks);
  if (checksFingerprint(known.repro.checks) === checksFingerprint(checks)) {
    return isViewportScoped ? isOnSamePage(known, bug) && isSameViewport(known, bug) : true;
  }
  if (!isOnSamePage(known, bug)) return false;
  if (isViewportScoped && !isSameViewport(known, bug)) return false;
  const newWords = titleWords(bug.title);
  const knownWords = titleWords(known.title);
  const maxSize = Math.max(newWords.size, knownWords.size);
  return maxSize > 0 && countShared(newWords, knownWords) >= 0.65 * maxSize;
}

/**
 * Two reports of different runs. Stricter than within a run, where testers confirm that similar reports are distinct:
 * the same general check, such as a blank page, only means the same defect on the same page.
 */
export function isSameDefect(known: Finding, other: Finding) {
  return isOnSamePage(known, other) && isDuplicate(known, other, other.repro.checks);
}

/** Overlapping wording, on another page nearly the same: the tester decides whether it is the same defect. */
export function isSimilar(known: Finding, bug: ReportedBug, checks?: BugCheck[]) {
  if (checks && (hasViewportScopedCheck(checks) || hasViewportScopedCheck(known.repro.checks))) {
    if (!isOnSamePage(known, bug) || !isSameViewport(known, bug)) return false;
  }
  const newWords = titleWords(bug.title).difference(FILLER_WORDS);
  const knownWords = titleWords(known.title).difference(FILLER_WORDS);
  if (!newWords.size || !knownWords.size) return false;
  const shared = countShared(newWords, knownWords);
  if (isOnSamePage(known, bug)) return shared >= 0.4 * Math.min(newWords.size, knownWords.size);
  return shared >= 0.8 * Math.max(newWords.size, knownWords.size);
}

function hasViewportScopedCheck(checks: BugCheck[]) {
  return checks.some((check) => VIEWPORT_SCOPED_CHECKS.has(check.type));
}

function isOnSamePage(known: Finding, bug: ReportedBug) {
  return routeKey(bug.path) === routeKey(known.path);
}

function isSameViewport(known: Finding, bug: ReportedBug) {
  if (!known.viewport || !bug.viewport) return true;
  return known.viewport.w === bug.viewport.w && known.viewport.h === bug.viewport.h;
}

function checksFingerprint(checks: BugCheck[]) {
  return checks
    .map((check) => JSON.stringify(check))
    .sort()
    .join('\n');
}

function titleWords(title: string) {
  return new Set<string>(title.toLowerCase().match(/[\p{L}\d]+/gu));
}

function countShared(a: Set<string>, b: Set<string>) {
  return a.intersection(b).size;
}
