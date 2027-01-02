import type { Finding } from '@probe/contract';
import { findActionableConsoleErrors } from '../browser/console-errors.ts';
import type { ActivityLogs } from '../browser/page-activity.ts';
import { routeKey } from '../shared/page-identity.ts';
import type { PageHealthReport } from './page-health.ts';

export interface ObservedStep {
  stepNumber: number;
  toolName: string;
  succeeded: boolean;
  target: string;
  detail: string;
  path: string;
  snapshot: string;
  viewport?: { w: number; h: number };
  /** Console and network entries that this step caused. */
  activity: ActivityLogs;
  /** Passive native Playwright health signals from the settled page. */
  health?: PageHealthReport;
}

export interface SymptomNotice {
  /** Trusted Probe advice, free of untrusted page text. */
  advice: string;
  /** Untrusted page-derived evidence lines (image paths, control labels) to place inside wrapUntrusted. */
  evidence: string;
}

/** Objective signs of a bug, stated by Probe and not by the page, so that small models do not walk past them. */
export class SymptomTracker {
  /** High-confidence symptoms nobody reported yet, by page. */
  private readonly unreported = new Map<string, string>();
  /** Clicks per control that another element caught. */
  private readonly blockedClicks = new Map<string, number>();
  /** Deduplication keys already announced to the tester so repeated passive signals never spam. */
  private readonly seenSignals = new Set<string>();

  /** Returns trusted advice (and any page-derived evidence lines for the untrusted block). */
  observeDetailed(step: ObservedStep): SymptomNotice {
    if (step.toolName === 'report_bug') return { advice: '', evidence: '' };
    const route = routeKey(step.path);
    const blocking: string[] = [];
    const advisory: string[] = [];
    const evidenceLines: string[] = [];

    this.collectCoreSymptoms(step, route, blocking);
    this.collectHealthSymptoms(step, route, blocking, advisory, evidenceLines);
    const allNotices = [...blocking, ...advisory];
    if (!allNotices.length) return { advice: '', evidence: '' };

    if (blocking.length) {
      this.unreported.set(route, `step ${step.stepNumber} on ${route}: ${blocking.join(' and ')}`);
    }
    return {
      advice: `Probe noticed: ${allNotices.join('; ')}. If a visitor would be stuck or misled, call report_bug now.\n`,
      evidence: evidenceLines.join('\n'),
    };
  }

  /** Backward-compatible notice helper returning trusted advice text, or ''. */
  observe(step: ObservedStep) {
    return this.observeDetailed(step).advice;
  }

  markReported(finding: Finding) {
    this.unreported.delete(routeKey(finding.path));
  }

  /** Symptoms on pages without a finding. Each is returned once, so that a tester can finish at the second try. */
  takeUnreported(findings: Finding[]) {
    const reportedRoutes = new Set(findings.map((finding) => routeKey(finding.path)));
    const symptoms = [...this.unreported].filter(([route]) => !reportedRoutes.has(route)).map(([, text]) => text);
    this.unreported.clear();
    return symptoms;
  }

  private collectCoreSymptoms(step: ObservedStep, route: string, blocking: string[]) {
    const { console, network } = step.activity;
    if (isBlankSnapshot(step.snapshot)) blocking.push('the page is blank');
    const actionableErrors = findActionableConsoleErrors(console).filter((entry) =>
      this.markOnce(`console:${entry.key}`),
    );
    if (actionableErrors.some((entry) => entry.isUncaught)) blocking.push('the page threw an uncaught error');
    else if (actionableErrors.length)
      blocking.push('the page logged a console error (use consoleError check if it indicates a defect)');
    if (network.some((request) => (request.status ?? 0) >= 500)) blocking.push('the server answered with an error 5xx');
    if (this.isSecondBlockedClick(step))
      blocking.push('a control could not be clicked twice because another element covers it');
  }

  private collectHealthSymptoms(
    step: ObservedStep,
    route: string,
    blocking: string[],
    advisory: string[],
    evidenceLines: string[],
  ) {
    const { health, viewport } = step;
    if (!health) return;
    const newBrokenImages = health.brokenImages.filter((image) =>
      this.markOnce(`brokenImage:${image.srcPath || `${route}:${image.alt || 'unnamed'}`}`),
    );
    if (newBrokenImages.length) {
      blocking.push('a visible image failed to load (use brokenImage check)');
      const list = newBrokenImages
        .slice(0, 3)
        .map((image) => image.srcPath || '(unnamed)')
        .join(', ');
      evidenceLines.push(`Broken visible image(s): ${list}`);
    }
    const widthTag = viewport ? `${viewport.w}x${viewport.h}` : 'current viewport';
    if (health.hasHorizontalOverflow && this.markOnce(`overflow:${route}:${widthTag}`)) {
      blocking.push(`the page overflows horizontally at ${widthTag} (use horizontalOverflow check)`);
    }
    const newObstructed = health.obstructedControls.filter((control) =>
      this.markOnce(`obstructed:${route}:${control.role}:${control.name}`),
    );
    if (newObstructed.length) {
      advisory.push('a visible control appears persistently covered (verify with check_layout and elementCovered)');
      const list = newObstructed
        .slice(0, 2)
        .map((control) => `${control.role} "${control.name}" covered by ${control.coveredBy}`)
        .join('; ');
      evidenceLines.push(`Obstructed control(s): ${list}`);
    }
    for (const issue of health.breakpointIssues.slice(0, 2)) {
      const size = `${issue.viewport.w}x${issue.viewport.h}`;
      if (!this.markOnce(`bp:${route}:${issue.kind}:${issue.breakpointPx}`)) continue;
      advisory.push(
        `at CSS breakpoint edge ${size}, ${describeBreakpointKind(issue.kind)} (if real, pass viewport ${JSON.stringify(issue.viewport)} with a ${issue.check.type} check to report_bug; see untrusted page evidence below)`,
      );
      evidenceLines.push(
        `Breakpoint ${size} (near ${issue.breakpointPx}px): ${issue.detail}; suggested check: ${JSON.stringify(issue.check)}`,
      );
    }
  }

  private markOnce(key: string) {
    if (this.seenSignals.has(key)) return false;
    this.seenSignals.add(key);
    return true;
  }

  private isSecondBlockedClick({ succeeded, detail, path, target }: ObservedStep) {
    if (succeeded || !detail.startsWith('blocked by ')) return false;
    const control = routeKey(path) + ' ' + target;
    const clicks = (this.blockedClicks.get(control) ?? 0) + 1;
    this.blockedClicks.set(control, clicks);
    return clicks === 2;
  }
}

function describeBreakpointKind(kind: 'horizontalOverflow' | 'obstructedControl' | 'brokenImage') {
  if (kind === 'horizontalOverflow') return 'the page overflows horizontally';
  if (kind === 'brokenImage') return 'a visible image failed to load';
  return 'a visible control is persistently covered';
}

/** True when the snapshot has no content besides unnamed containers. */
function isBlankSnapshot(snapshot: string) {
  return !snapshot.replace(/- generic|\[[^\]]*\]|[-:\s]/g, '');
}
