import type { ReplayAction } from '@probe/contract';
import { MissingReplayControl, type BrowserTab } from '../browser/browser-tab.ts';
import { locateReplayTarget } from '../browser/elements.ts';
import { pagePath, routeKey } from '../shared/page-identity.ts';

/** Never persist Playwright's call log: it includes DOM, URLs and sometimes typed values. */
export async function explainBlockedStep(
  tab: BrowserTab,
  action: ReplayAction,
  index: number,
  actions: ReplayAction[],
  accountId: string | undefined,
  error: unknown,
) {
  const name = 'target' in action && action.target?.name;
  const label = name
    ? ` "${tab.mask
        .maskText(name)
        .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .slice(0, 60)}"`
    : '';
  const actual = await controlState(tab, action, error).catch(() => 'page unavailable');
  const requests = tab.logs.network.slice(-3);
  const conflict =
    !accountId &&
    requests.some((entry) => entry.method === 'POST' && entry.status === 409) &&
    actions.slice(0, index).some((step) => step.do === 'fill' && step.value.includes('@'));
  const diagnosis = conflict
    ? ' Submission conflict. No Probe-generated account marker was recorded, so the address was kept unchanged.'
    : '';
  const recent = requests.map(
    ({ method, status }) =>
      `${/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method) ? method : 'request'} ${status ?? 'failed'}`,
  );
  const network = recent.length ? ' Recent requests: ' + recent.join(', ') + '.' : '';
  return `Step ${index + 1} of ${actions.length}, ${action.do}${label}: ${actual}.${diagnosis}${network}`;
}

async function controlState(tab: BrowserTab, action: ReplayAction, error: unknown) {
  const { page } = tab;
  if (action.fromRoute && routeKey(pagePath(page.url())) !== action.fromRoute) return 'expected route not reached';
  if (action.do === 'press' && action.until && String(error).startsWith('Error: Focus did not reach'))
    return `Focus did not reach "${tab.mask
      .maskText(action.until)
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .slice(0, 60)}"`;
  if (String(error).includes('net::ERR_')) return 'navigation failed';
  if (error instanceof MissingReplayControl) error = error.cause;
  if (!(error instanceof Error) || (error.name !== 'TimeoutError' && !error.message.includes('strict mode violation')))
    return 'action refused or failed';
  const loading = await page.locator('[aria-busy=true],progress:not([value])').filter({ visible: true }).count();
  const suffix = loading ? ' while loading' : '';
  if (!('target' in action) || !action.target) return 'timed out' + suffix;
  const element = await locateReplayTarget(page, action.target);
  const count = await element.count();
  if (!count) return 'expected control missing' + suffix;
  if (count > 1) return 'ambiguous control' + suffix;
  if (!(await element.isVisible())) return 'control hidden' + suffix;
  if (!(await element.isEnabled({ timeout: 250 }))) return 'control disabled' + suffix;
  if (error.message.includes('intercepts pointer events')) return 'control covered' + suffix;
  return 'control present, action timed out' + suffix;
}
