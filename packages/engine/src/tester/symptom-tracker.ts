import type { Finding } from '@probe/contract';
import type { ActivityLogs } from '../browser/page-activity.ts';
import { routeKey } from '../exploration/page-identity.ts';

export interface ObservedStep {
  stepNumber: number;
  toolName: string;
  succeeded: boolean;
  target: string;
  detail: string;
  path: string;
  snapshot: string;
  /** Console and network entries that this step caused. */
  activity: ActivityLogs;
}

/** Objective signs of a bug, stated by Probe and not by the page, so that small models do not walk past them. */
export class SymptomTracker {
  /** What nobody reported yet, by page. */
  private readonly unreported = new Map<string, string>();
  /** Clicks per control that another element caught. */
  private readonly blockedClicks = new Map<string, number>();

  /** Returns a notice for the tester, or ''. */
  observe(step: ObservedStep) {
    const symptoms = this.findSymptoms(step);
    if (!symptoms.length || step.toolName === 'report_bug') return '';
    const description = symptoms.join(' and ');
    const route = routeKey(step.path);
    this.unreported.set(route, `step ${step.stepNumber} on ${route}: ${description}`);
    return `Probe noticed: ${description}. If a visitor would be stuck or misled, call report_bug now.\n`;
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

  private findSymptoms(step: ObservedStep) {
    const { console, network } = step.activity;
    const symptoms: string[] = [];
    if (isBlankSnapshot(step.snapshot)) symptoms.push('the page is blank');
    if (console.some((entry) => entry.message.startsWith('Uncaught ')))
      symptoms.push('the page threw an uncaught error');
    if (network.some((request) => (request.status ?? 0) >= 500)) symptoms.push('the server answered with an error 5xx');
    if (this.isSecondBlockedClick(step))
      symptoms.push('a control could not be clicked twice because another element covers it');
    return symptoms;
  }

  private isSecondBlockedClick({ succeeded, detail, path, target }: ObservedStep) {
    if (succeeded || !detail.startsWith('blocked by ')) return false;
    const control = routeKey(path) + ' ' + target;
    const clicks = (this.blockedClicks.get(control) ?? 0) + 1;
    this.blockedClicks.set(control, clicks);
    return clicks === 2;
  }
}

/** True when the snapshot has no content besides unnamed containers. */
function isBlankSnapshot(snapshot: string) {
  return !snapshot.replace(/- generic|\[[^\]]*\]|[-:\s]/g, '');
}
