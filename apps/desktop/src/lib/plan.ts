import { TESTER_NAMES, VIEWPORTS, type Billing, type LaunchInput, type LaunchPlan, type Strategy, type TesterPlan, type ViewportName } from '@probe/contract';
import { bareUrl, isMetered, money, tokens } from './format.ts';

const ROLE: Record<Strategy, string> = { exploratory: 'First-time visitor', functional: 'Core journey', 'edge-cases': 'Edge cases', responsive: 'Responsive' };

/** Preview shown until the engine's own plan arrives, and in the mock. Rules: IMPLEMENTATION-GAPS 2.4. */
export function planTesters(strategies: readonly Strategy[], viewports: readonly ViewportName[], count: number): TesterPlan[] {
  const big = viewports.filter((v) => v !== 'phone'), small = viewports.filter((v) => v !== 'desktop');
  return Array.from({ length: count }, (_, i) => {
    const strategy = strategies[i % Math.max(1, strategies.length)] ?? 'exploratory';
    const pool = big.length ? big : viewports;
    const viewport = (strategy === 'responsive' ? small.at(-1) ?? viewports[0] : pool[Math.floor(i / Math.max(1, strategies.length)) % Math.max(1, pool.length)]) ?? 'desktop';
    return { name: TESTER_NAMES[i % TESTER_NAMES.length]!, role: ROLE[strategy], strategy, viewport, ...VIEWPORTS[viewport] };
  });
}

/** Mock of the engine's command line. */
export function planCommand(input: LaunchInput, target: string, modelLabel: string): string {
  return 'probe run ' + target + ' \\\n  --testers ' + input.testers + ' --budget ' + input.budgetUsd + ' --max-minutes ' + input.maxMinutes + (input.maxTokens ? ' --max-tokens ' + input.maxTokens : '')
    + ' \\\n  --strategy ' + (input.strategies.join(',') || 'none') + ' \\\n  --viewport ' + (input.viewports.join(',') || 'none')
    + (modelLabel ? ' \\\n  --model ' + modelLabel : '');
}

export function planSummary(plan: Pick<LaunchPlan, 'estimateUsd'> | null, billing: Billing | null, billingLabel: string, budget: number, minutes: number, maxTokens: number | null = null): string {
  const both = 'Stops at ' + money(budget) + ' or ' + minutes + ' minutes, whichever comes first.';
  const until = maxTokens ? 'at ' + tokens(maxTokens) + ' or ' + minutes + ' minutes, whichever comes first.' : 'after ' + minutes + ' minutes.';
  if (billing === null) return 'Choose a model to see what this run will use.';
  if (billing === 'free') return 'Uses a free model and stops ' + until;
  if (billing === 'local') return 'Runs locally at no cost and stops ' + until;
  if (billing === 'subscription') return 'Counts toward your ' + (/subscription|plan/i.test(billingLabel) ? billingLabel.replace(/^your /i, '') : billingLabel + ' subscription') + '. Stops ' + until;
  if (billing === 'api' && plan?.estimateUsd != null) return 'Likely to cost about ' + money(plan.estimateUsd) + '. ' + both;
  return (billing === 'unknown' ? 'Probe cannot tell how this model is billed. ' : 'Billed per use. ') + both;
}

export interface FormValues { mode: 'project' | 'create' | 'url'; projectId: string; url: string; newName: string; newPath: string; newCmd: string; text: string; strats: Strategy[]; views: ViewportName[] }
/** One message at a time, in the order the form reads. */
export function formError(f: FormValues, hasModel: boolean, projectExists: boolean): string {
  if (!f.strats.length) return 'Choose at least one strategy.';
  if (!f.views.length) return 'Choose at least one viewport.';
  if (!f.text.trim()) return 'Write what the testers should do.';
  if (f.mode === 'project' && !projectExists) return 'Choose a project, or add a new one.';
  if (f.mode === 'create' && !f.newName.trim()) return 'Name the new project.';
  if (f.mode !== 'project' && !/^https?:\/\/[^\s/]+/.test(f.url.trim())) return 'Enter a full URL, such as http://localhost:3000.';
  if (!hasModel) return 'Choose a model for the testers.';
  return '';
}
export const launchedText = (n: number, url: string): string => n + (n === 1 ? ' tester' : ' testers') + ' launched against ' + bareUrl(url) + '.';
export const budgetApplies = (b: Billing | null): boolean => b === null || isMetered(b);
