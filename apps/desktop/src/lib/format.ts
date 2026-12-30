import {
  ELECTRON_PROTOCOL,
  type Billing,
  type ConsoleEntry,
  type Finding,
  type NetworkEntry,
  type ProbeEvent,
  type SessionSummary,
  type Severity,
  type Tester,
  type TesterStatus,
  type Usage,
  type Verb,
} from '@probe/contract';

/** 75000 -> "1:15" */
export const formatClock = (milliseconds: number): string => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

export const formatMoney = (usd: number): string => '$' + usd.toFixed(2);
export const formatSize = (w: number, h: number): string => w + ' × ' + h;
export const plural = (count: number, one: string, many = one + 's'): string =>
  count + ' ' + (count === 1 ? one : many);
export const capitalize = (text: string): string => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

export function formatTokens(count: number): string {
  if (count < 1000) return count + ' tokens';
  if (count < 999_500) return Math.round(count / 1000) + 'k tokens';
  return (count / 1e6).toFixed(1) + 'M tokens';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return Math.round(bytes / 1024) + ' KB';
  if (bytes < 1024 ** 3) return Math.round(bytes / 1024 ** 2) + ' MB';
  return (bytes / 1024 ** 3).toFixed(1) + ' GB';
}

/** Coarse age, as in the sidebar: now, 12m, 3h, 1d. */
export function formatAge(from: number, now: number): string {
  const minutes = Math.floor((now - from) / 60_000);
  if (minutes < 5) return 'now';
  if (minutes < 60) return minutes + 'm';
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? hours + 'h' : Math.floor(hours / 24) + 'd';
}

/** Dollars mean something only when use is billed, or might be. */
export const isMetered = (billing: Billing): boolean => billing === 'api' || billing === 'unknown';
/** Cached input counts: plans meter it, and it is most of a long run. */
export const totalTokens = (usage: Usage): number => usage.inputTokens + usage.cacheReadTokens + usage.outputTokens;
/** "$1.20 of $5.00" for billed models, otherwise "1.2M of 10.0M tokens". */
export function spendText({
  billing,
  budgetUsd,
  maxTokens,
  testers,
}: Pick<SessionSummary, 'billing' | 'budgetUsd' | 'maxTokens' | 'testers'>): string {
  if (isMetered(billing)) {
    const spentUsd = testers.reduce((total, tester) => total + tester.usage.costUsd, 0);
    return formatMoney(spentUsd) + ' of ' + formatMoney(budgetUsd);
  }
  const used = formatTokens(testers.reduce((total, tester) => total + totalTokens(tester.usage), 0));
  return maxTokens ? used.replace(' tokens', '') + ' of ' + formatTokens(maxTokens) : used;
}

export const SEVERITY_COLOR: Record<Severity, string> = {
  Critical: 'var(--bug)',
  High: 'var(--bug)',
  Medium: 'var(--warn)',
  Low: 'var(--tx2)',
};
export const SEVERITY_RANK: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
export const SEVERITY_HEIGHT: Record<Severity, number> = { Critical: 48, High: 34, Medium: 20, Low: 10 };

export const TESTER_STATUS: Record<TesterStatus, { label: string; color: string }> = {
  queued: { label: 'Queued', color: 'var(--tx3)' },
  running: { label: 'Running', color: 'var(--live)' },
  paused: { label: 'Paused', color: 'var(--warn)' },
  done: { label: 'Finished', color: 'var(--tx2)' },
  stopped: { label: 'Stopped', color: 'var(--tx3)' },
  failed: { label: 'Failed', color: 'var(--warn)' },
};

export const canRun = (tester: Pick<Tester, 'status'>): boolean =>
  tester.status === 'running' || tester.status === 'paused' || tester.status === 'queued';
export const hasEnded = (tester: Pick<Tester, 'status'>): boolean => !canRun(tester);

const END_REASONS: Record<string, string> = {
  'user-stopped': '',
  completed: '',
  budget: 'Budget reached.',
  'time-limit': 'Time limit reached.',
  'token-limit': 'Token limit reached.',
  'usage-limit': 'Usage limit reached.',
  error: 'Stopped unexpectedly.',
};

/** The engine sends either a sentence or a bare end reason. */
export const reasonText = (reason: string | null): string => (reason ? (END_REASONS[reason] ?? reason) : '');

/** Second line of a tester tab. */
export function testerLine(tester: Tester, isAndroid = false): string {
  if (tester.status === 'running') {
    if (!tester.now) return isAndroid ? 'Starting the emulator' : 'Starting the browser';
    return tester.now.startsWith('observe')
      ? isAndroid
        ? 'Reading the screen'
        : 'Reading the page'
      : capitalize(tester.now);
  }
  if (tester.status === 'paused') return reasonText(tester.statusReason) || 'Waiting for you to resume';
  if (tester.status === 'queued') return reasonText(tester.statusReason) || 'Starts when another tester finishes';
  return (tester.status !== 'done' && reasonText(tester.statusReason)) || 'Recording saved';
}

const PAST_TENSE: Record<Verb, string> = {
  open: 'opened',
  click: 'clicked',
  tap: 'tapped',
  'double-click': 'double-clicked',
  type: 'typed in',
  select: 'chose',
  press: 'pressed',
  'go back': 'went back',
  'go forward': 'went forward',
  reload: 'reloaded',
  'wait for': 'waited for',
  'scroll to': 'scrolled to',
  observe: 'is reading',
  check: 'checked',
};
const PRESENT_TENSE: Record<Verb, string> = {
  open: 'opening',
  click: 'clicking',
  tap: 'tapping',
  'double-click': 'double-clicking',
  type: 'typing in',
  select: 'choosing in',
  press: 'pressing',
  'go back': 'going back',
  'go forward': 'going forward',
  reload: 'reloading',
  'wait for': 'waiting for',
  'scroll to': 'scrolling to',
  observe: 'reading the page',
  check: 'checking',
};
const VERBS_WITHOUT_TARGET = new Set<Verb>(['go back', 'go forward', 'reload', 'observe']);
/** Tag on the stage: "Wren typed in Card number". */
export const stageTag = (name: string, step: Pick<ProbeEvent, 'verb' | 'target'>): string =>
  name + ' ' + PAST_TENSE[step.verb] + (VERBS_WITHOUT_TARGET.has(step.verb) ? '' : ' ' + step.target);
/** While it happens: "clicking Find sailings". */
export const ongoingText = (action: Pick<ProbeEvent, 'verb' | 'target'>): string =>
  PRESENT_TENSE[action.verb] + (VERBS_WITHOUT_TARGET.has(action.verb) ? '' : ' ' + action.target);
/** One line for a step, in the map's activity list. */
export const stepText = (step: Pick<ProbeEvent, 'verb' | 'target'>): string =>
  step.verb === 'observe'
    ? 'Read the page'
    : capitalize(step.verb) + (VERBS_WITHOUT_TARGET.has(step.verb) ? '' : ' ' + step.target);

export function splitUrl(url: string): { host: string; path: string } {
  if (isDesktopApp(url)) return { host: '', path: appPathOf(url) };
  // A window of a desktop app can show a file. Where the app is installed says nothing about the page.
  if (url.startsWith('file:')) return { host: '', path: url.slice(url.lastIndexOf('/')) };
  const [, host, path] = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)(.*)$/i.exec(url) ?? [];
  return host ? { host, path: path || '/' } : { host: '', path: url };
}

/** ":3000" for the sidebar; nothing when the address has no port. */
export const portOf = (url: string): string => /^[a-z]+:\/\/[^/?#]*?(:\d+)(?:[/?#]|$)/i.exec(url)?.[1] ?? '';
/** A desktop app is addressed by where it is on disk. */
export const isDesktopApp = (url: string): boolean => url.startsWith(ELECTRON_PROTOCOL);
export const appPathOf = (url: string): string => {
  const raw = url.slice(ELECTRON_PROTOCOL.length).replace(/^\/\//, '');
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
};
export const bareUrl = (url: string): string =>
  isDesktopApp(url) ? appPathOf(url) : url.replace(/^https?:\/\//, '').replace(/\/$/, '');

export function toolCallText({ tool }: ProbeEvent, { modelLabel, w, h }: Tester): string {
  return [
    tool.name,
    'input ' + toText(tool.input),
    'result ' + toText(tool.result),
    `model   ${modelLabel}\nviewport ${formatSize(w, h)}`,
  ].join('\n\n');
}

const toText = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? 'null');

export const sentToText = (finding: Finding): string => {
  const lastSent = finding.sentHistory.at(-1);
  if (!lastSent) return '';
  return 'Sent to ' + (AGENT_NAMES[lastSent.agent] ?? lastSent.agent);
};

/** An agent may be recorded by its ID or by its name. */
const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex CLI',
  opencode: 'OpenCode',
  pi: 'PI',
};

export const consoleLevelColor = (level: ConsoleEntry['level']): string =>
  ({ error: 'var(--bug)', warn: 'var(--warn)', info: 'var(--tx2)' })[level];
export const requestStatusColor = ({ status }: NetworkEntry): string =>
  status === null || status >= 400 ? 'var(--bug)' : 'var(--tx)';
export const requestStatusText = ({ status }: NetworkEntry): string => (status === null ? 'failed' : String(status));

/** The user comes first: it tells testers with the same strategy apart. */
export const testerRole = ({ role, signInAs }: { role: string; signInAs?: string }): string =>
  signInAs ? `${signInAs} · ${role}` : role;
