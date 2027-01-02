import type { Strategy } from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { type BreakpointIssue, extractCssBreakpoints, probeRouteBreakpoints } from '../browser/breakpoint-probe.ts';
import { type BrokenImageInfo, findBrokenImages } from '../browser/broken-images.ts';
import { scrollsSideways } from '../browser/elements.ts';
import { type ObstructedControl, findObstructedControls } from '../browser/obstructed-controls.ts';
import { type IsolatedProbeHost, isWebHttpTarget } from '../browser/read-only-tab.ts';
import { routeKey } from '../shared/page-identity.ts';

const MAX_BREAKPOINT_ROUTES_PER_TESTER = 6;

/** Passive visual and responsive health signals observed on the settled page. */
export interface PageHealthReport {
  brokenImages: BrokenImageInfo[];
  hasHorizontalOverflow: boolean;
  obstructedControls: ObstructedControl[];
  breakpointIssues: BreakpointIssue[];
}

export interface PageHealthOptions {
  tab: BrowserTab;
  targetUrl: string;
  strategy: Strategy;
  viewport: { w: number; h: number };
  isolatedProbe?: IsolatedProbeHost;
  isAndroid?: boolean;
  isStopped: () => boolean;
}

/** Runs cheap passive Playwright checks on settled routes and bounded isolated breakpoint probes. */
export class PageHealthInspector {
  private readonly options: PageHealthOptions;
  private readonly breakpointProbedRoutes = new Set<string>();

  constructor(options: PageHealthOptions) {
    this.options = options;
  }

  /** Inspects the current settled page without mutating or resizing the active tester tab. */
  async inspect(currentPath: string, toolName: string): Promise<PageHealthReport> {
    if (toolName === 'report_bug' || toolName === 'finish' || this.options.isStopped()) return emptyReport();
    const { tab } = this.options;
    const [brokenImages, hasHorizontalOverflow, obstructedControls] = await Promise.all([
      findBrokenImages(tab.page),
      scrollsSideways(tab.page).catch(() => false),
      findObstructedControls(tab.page),
    ]);
    const breakpointIssues = await this.maybeProbeBreakpoints(currentPath, {
      hasHorizontalOverflow,
      obstructedNames: new Set(obstructedControls.map((control) => control.name)),
      brokenImagePaths: new Set(brokenImages.map((image) => image.srcPath)),
    });
    return { brokenImages, hasHorizontalOverflow, obstructedControls, breakpointIssues };
  }

  private async maybeProbeBreakpoints(
    currentPath: string,
    baseline: { hasHorizontalOverflow: boolean; obstructedNames: Set<string>; brokenImagePaths: Set<string> },
  ): Promise<BreakpointIssue[]> {
    const { strategy, targetUrl, isAndroid, isolatedProbe, tab, viewport, isStopped } = this.options;
    if (strategy !== 'responsive' || !isWebHttpTarget(targetUrl, isAndroid) || !isolatedProbe) return [];
    const signal = isolatedProbe.signal?.();
    if (signal?.aborted || isStopped() || this.breakpointProbedRoutes.size >= MAX_BREAKPOINT_ROUTES_PER_TESTER)
      return [];
    const route = routeKey(currentPath);
    if (this.breakpointProbedRoutes.has(route)) return [];
    this.breakpointProbedRoutes.add(route);

    const breakpoints = await extractCssBreakpoints(tab.page, viewport.w);
    if (!breakpoints.length || signal?.aborted || isStopped()) return [];
    return probeRouteBreakpoints({
      openTarget: isolatedProbe.openTarget,
      baseTabOptions: isolatedProbe.baseTabOptions(),
      routePath: currentPath,
      breakpoints,
      currentViewport: viewport,
      baseline,
      signal,
      isAborted: isStopped,
    });
  }
}

function emptyReport(): PageHealthReport {
  return { brokenImages: [], hasHorizontalOverflow: false, obstructedControls: [], breakpointIssues: [] };
}
