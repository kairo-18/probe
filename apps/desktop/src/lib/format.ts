import type { Billing, ProbeEvent, SessionSummary, Severity, Tester, TesterStatus, Usage, Verb } from '@probe/contract';

export const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
export const money = (n: number): string => '$' + n.toFixed(2);
export const size = (w: number, h: number): string => w + ' × ' + h;
export const plural = (n: number, one: string, many = one + 's'): string => n + ' ' + (n === 1 ? one : many);
export const capital = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function tokens(n: number): string {
  if (n < 1000) return n + ' tokens';
  if (n < 999_500) return Math.round(n / 1000) + 'k tokens';
  return (n / 1e6).toFixed(1) + 'M tokens';
}
export function bytes(n: number): string {
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  if (n < 1024 ** 3) return Math.round(n / 1024 ** 2) + ' MB';
  return (n / 1024 ** 3).toFixed(1) + ' GB';
}
/** Coarse age, as in the sidebar: now, 12m, 3h, 1d. */
export function age(from: number, now: number): string {
  const m = Math.floor((now - from) / 60_000);
  return m < 5 ? 'now' : m < 60 ? m + 'm' : m < 60 * 24 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd';
}

/** Dollars mean something only when use is billed, or might be. */
export const isMetered = (b: Billing): boolean => b === 'api' || b === 'unknown';
/** Cached input counts: plans meter it, and it is most of a long run. */
export const totalTokens = (u: Usage): number => u.inputTokens + u.cacheReadTokens + u.outputTokens;
export function spendText(s: Pick<SessionSummary, 'billing' | 'budgetUsd' | 'maxTokens' | 'testers'>): string {
  if (isMetered(s.billing)) return money(s.testers.reduce((a, t) => a + t.usage.costUsd, 0)) + ' of ' + money(s.budgetUsd);
  const used = tokens(s.testers.reduce((a, t) => a + totalTokens(t.usage), 0));
  return s.maxTokens ? used.replace(' tokens', '') + ' of ' + tokens(s.maxTokens) : used;
}

export const SEV_COLOR: Record<Severity, string> = { Critical: 'var(--bug)', High: 'var(--bug)', Medium: 'var(--warn)', Low: 'var(--tx2)' };
export const SEV_RANK: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
export const SEV_HEIGHT: Record<Severity, number> = { Critical: 48, High: 34, Medium: 20, Low: 10 };

export const STATUS: Record<TesterStatus, { label: string; color: string }> = {
  queued: { label: 'Queued', color: 'var(--tx3)' },
  running: { label: 'Running', color: 'var(--live)' },
  paused: { label: 'Paused', color: 'var(--warn)' },
  done: { label: 'Finished', color: 'var(--tx2)' },
  stopped: { label: 'Stopped', color: 'var(--tx3)' },
  failed: { label: 'Failed', color: 'var(--warn)' },
};
export const canRun = (t: Pick<Tester, 'status'>): boolean => t.status === 'running' || t.status === 'paused' || t.status === 'queued';
export const hasEnded = (t: Pick<Tester, 'status'>): boolean => !canRun(t);

const REASON: Record<string, string> = { 'user-stopped': '', completed: '', budget: 'Budget reached.', 'time-limit': 'Time limit reached.', 'token-limit': 'Token limit reached.', 'usage-limit': 'Usage limit reached.', error: 'Stopped unexpectedly.' };
/** The engine sends either a sentence or a bare end reason. */
export const reasonText = (r: string | null): string => (r ? REASON[r] ?? r : '');

/** Second line of a tester tab. */
export function testerLine(t: Tester): string {
  if (t.status === 'running') return t.now ? (/^observe\b/.test(t.now) ? 'Reading the page' : capital(t.now)) : 'Starting the browser';
  if (t.status === 'paused') return reasonText(t.statusReason) || 'Waiting for you to resume';
  if (t.status === 'queued') return reasonText(t.statusReason) || 'Starts when another tester finishes';
  return (t.status !== 'done' && reasonText(t.statusReason)) || 'Recording saved';
}

const PAST: Record<Verb, string> = {
  open: 'opened', click: 'clicked', tap: 'tapped', 'double-click': 'double-clicked', type: 'typed in', select: 'chose', press: 'pressed',
  'go back': 'went back', 'go forward': 'went forward', reload: 'reloaded', 'wait for': 'waited for', 'scroll to': 'scrolled to', observe: 'is reading', check: 'checked',
};
const BARE = new Set<Verb>(['go back', 'go forward', 'reload', 'observe']);
/** Tag on the stage: "Wren typed in Card number". */
export const stageTag = (name: string, e: Pick<ProbeEvent, 'verb' | 'target'>): string => name + ' ' + PAST[e.verb] + (BARE.has(e.verb) ? '' : ' ' + e.target);
/** One line for a step, in the map's activity list. */
export const stepText = (e: Pick<ProbeEvent, 'verb' | 'target'>): string => (e.verb === 'observe' ? 'Read the page' : capital(e.verb) + (BARE.has(e.verb) ? '' : ' ' + e.target));

export function splitUrl(url: string): { host: string; path: string } {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)(.*)$/i.exec(url);
  return m ? { host: m[1]!, path: m[2] || '/' } : { host: '', path: url };
}
/** ":3000" for the sidebar; nothing when the address has no port. */
export const portOf = (url: string): string => /^[a-z]+:\/\/[^/?#]*?(:\d+)(?:[/?#]|$)/i.exec(url)?.[1] ?? '';
export const bareUrl = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

export function toolCallText(e: ProbeEvent, model: string, w: number, h: number): string {
  const json = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? 'null');
  return e.tool.name + '\n\ninput ' + json(e.tool.input) + '\n\nresult ' + json(e.tool.result) + '\n\nmodel   ' + model + '\nviewport ' + size(w, h);
}
