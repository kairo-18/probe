import type { Page } from 'playwright-core';
import type { BugCheck } from '@probe/contract';
import { isBlockedRoutePath, isDestructiveRoutePath, normalizeComparablePath } from '../safety/route-paths.ts';
import { pagePath, routeKey } from '../shared/page-identity.ts';
import type { OpenTarget } from './browser-tab.ts';
import { findBrokenImages } from './broken-images.ts';
import { scrollsSideways } from './elements.ts';
import { findObstructedControls } from './obstructed-controls.ts';
import { type IsolatedTabBaseOptions, isWebHttpTarget, withReadOnlyProbeTab } from './read-only-tab.ts';

const MIN_BREAKPOINT_PX = 320;
const MAX_BREAKPOINT_PX = 1440;
const MAX_BREAKPOINTS_PER_ROUTE = 3;
const MAX_CANDIDATE_WIDTHS = MAX_BREAKPOINTS_PER_ROUTE * 3;
const PROBE_DEADLINE_MS = 3500;
const PREFERRED_TARGETS = [480, 768, 992, 1024, 1200];

/** A layout or visual defect observed at a CSS breakpoint edge in an isolated read-only context. */
export interface BreakpointIssue {
  viewport: { w: number; h: number };
  breakpointPx: number;
  kind: 'horizontalOverflow' | 'obstructedControl' | 'brokenImage';
  detail: string;
  check: BugCheck;
}

export interface BreakpointBaseline {
  hasHorizontalOverflow: boolean;
  obstructedNames: Set<string>;
  brokenImagePaths: Set<string>;
}

export interface BreakpointProbeOptions {
  openTarget: OpenTarget;
  baseTabOptions: IsolatedTabBaseOptions;
  routePath: string;
  breakpoints: number[];
  currentViewport: { w: number; h: number };
  baseline: BreakpointBaseline;
  timeoutMs?: number;
  signal?: AbortSignal;
  isAborted?: () => boolean;
}

/** Extracts bounded CSS media-query pixel width breakpoints from accessible stylesheets on the page. */
export async function extractCssBreakpoints(page: Page, currentWidth: number): Promise<number[]> {
  const rawWidths = await page.evaluate(collectMediaWidthBreakpoints).catch(() => []);
  return selectBreakpoints(rawWidths, currentWidth);
}

/** Selects up to MAX_BREAKPOINTS_PER_ROUTE distinct pixel breakpoints within bounds, including any matching the active width. */
export function selectBreakpoints(rawWidths: number[], _currentWidth?: number): number[] {
  const filtered = [...new Set(rawWidths)]
    .map((width) => Math.round(width))
    .filter((width) => width >= MIN_BREAKPOINT_PX && width <= MAX_BREAKPOINT_PX);
  const ranked = filtered.sort((first, second) => breakpointDistance(first) - breakpointDistance(second));
  return ranked.slice(0, MAX_BREAKPOINTS_PER_ROUTE).sort((first, second) => first - second);
}

/** Builds bounded width-1, exact, and width+1 probes around each breakpoint, excluding only the exact active width. */
export function buildCandidateWidths(
  breakpoints: number[],
  currentWidth: number,
): Array<{ width: number; breakpointPx: number }> {
  const seen = new Set<number>();
  const candidates: Array<{ width: number; breakpointPx: number }> = [];
  for (const breakpointPx of breakpoints) {
    for (const width of [breakpointPx - 1, breakpointPx, breakpointPx + 1]) {
      if (width < MIN_BREAKPOINT_PX || width > MAX_BREAKPOINT_PX) continue;
      if (width === currentWidth || seen.has(width)) continue;
      seen.add(width);
      candidates.push({ width, breakpointPx });
      if (candidates.length >= MAX_CANDIDATE_WIDTHS) return candidates;
    }
  }
  return candidates;
}

/**
 * Probes CSS breakpoint edges for a safe GET-navigable route in a strictly read-only isolated browser tab.
 * Blocks non-GET/HEAD/OPTIONS requests & WebSockets, respects ScopeGuard/blockedPaths, enforces a hard timeout
 * across openTarget + goto + width sweeps, and immediately closes the probe tab on pause, cancel, or timeout.
 */
export async function probeRouteBreakpoints(options: BreakpointProbeOptions): Promise<BreakpointIssue[]> {
  if (!isWebHttpTarget(options.baseTabOptions.targetUrl)) return [];
  if (normalizeComparablePath(options.routePath) === null || isDestructiveRoutePath(options.routePath)) return [];
  if (isBlockedRoutePath(options.routePath, options.baseTabOptions.blockedPaths)) return [];

  const candidates = buildCandidateWidths(options.breakpoints, options.currentViewport.w);
  if (!candidates.length || options.signal?.aborted || options.isAborted?.()) return [];

  const timeoutMs = options.timeoutMs ?? PROBE_DEADLINE_MS;
  const deadline = Date.now() + timeoutMs;
  const expectedRoute = routeKey(options.routePath);
  const firstCandidate = candidates[0]!;

  try {
    return await withReadOnlyProbeTab(
      {
        openTarget: options.openTarget,
        baseTabOptions: options.baseTabOptions,
        viewport: { w: firstCandidate.width, h: options.currentViewport.h },
        timeoutMs,
        signal: options.signal,
        isAborted: options.isAborted,
      },
      async (tab, probeSignal) => {
        await tab.act({ do: 'goto', path: options.routePath });
        if (probeSignal.aborted || options.isAborted?.() || routeKey(pagePath(tab.page.url())) !== expectedRoute)
          return [];
        return evaluateCandidates(tab.page, candidates, options, deadline, probeSignal);
      },
    );
  } catch {
    return [];
  }
}

async function evaluateCandidates(
  page: Page,
  candidates: Array<{ width: number; breakpointPx: number }>,
  options: BreakpointProbeOptions,
  deadline: number,
  probeSignal: AbortSignal,
): Promise<BreakpointIssue[]> {
  const issues: BreakpointIssue[] = [];
  const reportedKinds = new Set<string>();
  const height = options.currentViewport.h;

  for (const [index, candidate] of candidates.entries()) {
    if (probeSignal.aborted || options.isAborted?.() || Date.now() >= deadline) break;
    if (index > 0) {
      await page.setViewportSize({ width: candidate.width, height });
      await waitLayoutFrame(page);
    }
    if (probeSignal.aborted || options.isAborted?.() || Date.now() >= deadline) break;
    const found = await inspectViewportWidth(page, candidate, height, options.baseline, reportedKinds);
    issues.push(...found);
  }
  return issues;
}

async function inspectViewportWidth(
  page: Page,
  candidate: { width: number; breakpointPx: number },
  height: number,
  baseline: BreakpointBaseline,
  reportedKinds: Set<string>,
): Promise<BreakpointIssue[]> {
  const found: BreakpointIssue[] = [];
  const viewport = { w: candidate.width, h: height };
  const overflowKey = `overflow:${candidate.breakpointPx}`;
  if (!baseline.hasHorizontalOverflow && !reportedKinds.has(overflowKey) && (await scrollsSideways(page))) {
    reportedKinds.add(overflowKey);
    found.push({
      viewport,
      breakpointPx: candidate.breakpointPx,
      kind: 'horizontalOverflow',
      detail: 'page overflows horizontally',
      check: { type: 'horizontalOverflow' },
    });
  }
  const controlKey = `obstructed:${candidate.breakpointPx}`;
  if (!reportedKinds.has(controlKey)) {
    const obstructed = (await findObstructedControls(page)).find((item) => !baseline.obstructedNames.has(item.name));
    if (obstructed) {
      reportedKinds.add(controlKey);
      found.push({
        viewport,
        breakpointPx: candidate.breakpointPx,
        kind: 'obstructedControl',
        detail: `${obstructed.role} "${obstructed.name}" is covered by ${obstructed.coveredBy}`,
        check: { type: 'elementCovered', target: obstructed.target },
      });
    }
  }
  const imageKey = `brokenImage:${candidate.breakpointPx}`;
  if (!reportedKinds.has(imageKey)) {
    const broken = (await findBrokenImages(page)).find((image) => !baseline.brokenImagePaths.has(image.srcPath));
    if (broken) {
      reportedKinds.add(imageKey);
      found.push({
        viewport,
        breakpointPx: candidate.breakpointPx,
        kind: 'brokenImage',
        detail: `broken image ${broken.srcPath || '(unnamed)'}`,
        check: broken.srcPath ? { type: 'brokenImage', srcIncludes: broken.srcPath } : { type: 'brokenImage' },
      });
    }
  }
  return found;
}

function breakpointDistance(width: number) {
  return Math.min(...PREFERRED_TARGETS.map((target) => Math.abs(width - target)));
}

function waitLayoutFrame(page: Page) {
  return page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))).catch(() => {});
}

/** Browser-context evaluator: collects pixel width thresholds from accessible CSS @media rules. */
function collectMediaWidthBreakpoints(): number[] {
  const widths: number[] = [];
  const pattern = /\b(?:min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\b/gi;
  const walkRules = (rules: CSSRuleList | undefined) => {
    if (!rules) return;
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const mediaText = rule.conditionText || rule.media.mediaText;
        for (const match of mediaText.matchAll(pattern)) {
          const parsed = Number.parseFloat(match[1]!);
          if (Number.isFinite(parsed)) widths.push(parsed);
        }
        walkRules(rule.cssRules);
      } else if ('cssRules' in rule && rule.cssRules) {
        walkRules(rule.cssRules as CSSRuleList);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walkRules(sheet.cssRules);
    } catch {
      // Cross-origin stylesheet cannot be inspected via CSSOM; skip safely.
    }
  }
  return widths;
}
