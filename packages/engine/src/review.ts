import type { ExplorationMap, ProbeEvent, ReviewNote, SessionSummary } from '@probe/contract';
import { routeKey } from './safety.ts';

const percent = (n: number, of: number) => Math.round((100 * n) / Math.max(1, of));
const quote = (s: string, max = 90) => '"' + s.replace(/\s+/g, ' ').trim().slice(0, max) + '"';
const list = (names: string[]) => (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : (names[0] ?? ''));
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]{3,}/gu));
const alike = (a: string, b: string) => {
  const x = words(a),
    y = words(b);
  return [...x].filter((w) => y.has(w)).length >= 0.5 * Math.min(x.size, y.size);
};
const LIMIT: Record<string, string> = {
  'time-limit': 'the time limit',
  'token-limit': 'the token limit',
  budget: 'the budget',
  'usage-limit': "the plan's usage limit",
};

/** What got in the testers' way, from the recorded steps alone: no model, so it is there however a run ends. */
export function review(s: SessionSummary, all: ProbeEvent[], map: ExplorationMap): ReviewNote[] {
  const out: ReviewNote[] = [];
  const name = (id: string) => s.testers.find((t) => t.id === id)?.name ?? 'A tester';
  const at = (e?: ProbeEvent) => (e ? { testerId: e.testerId, k: e.k, t: e.t } : null);
  const names = (es: ProbeEvent[]) => list([...new Set(es.map((e) => name(e.testerId)))]);
  const events = all.filter((e) => e.tool.name !== 'note');
  const acts = events.filter((e) => e.kind === 'act');
  const reports = events.filter((e) => e.tool.name === 'report_bug');

  // Reports that were refused and never came through in another form.
  const title = (e: ProbeEvent) => {
    const t = (e.tool.input as { title?: unknown } | null)?.title;
    return typeof t === 'string' ? t : '';
  };
  const accepted = reports.filter((e) => e.ok);
  const refused: ProbeEvent[] = [];
  for (const e of reports.filter((e) => !e.ok && !/^(Already known|Similar to)/.test(e.detail)))
    if (title(e) && ![...accepted, ...refused].some((o) => alike(title(o), title(e)))) refused.push(e);
  for (const e of refused.slice(0, 4))
    out.push({ kind: 'refused', at: at(e), text: `${name(e.testerId)} tried to report ${quote(title(e), 140)}, but Probe could not confirm it on the page and did not accept it. Check it yourself.` });

  const cut = s.testers.filter((t) => t.status === 'stopped' && t.statusReason && LIMIT[t.statusReason]);
  if (cut.length)
    out.push({ kind: 'cut-short', at: null, text: `${cut.length === s.testers.length && cut.length > 1 ? 'All testers were' : list(cut.map((t) => t.name)) + (cut.length > 1 ? ' were' : ' was')} stopped by ${LIMIT[cut[0]!.statusReason!]} before finishing.` });

  const stuck = new Map<string, ProbeEvent[]>();
  for (const e of acts.filter((e) => !e.ok && !/Stale ref|Repeated action/.test(e.detail))) {
    const key = routeKey(e.path) + ' ' + e.target;
    stuck.set(key, [...(stuck.get(key) ?? []), e]);
  }
  for (const es of [...stuck.values()].filter((v) => v.length > 1).sort((a, b) => b.length - a.length).slice(0, 4))
    out.push({ kind: 'blocked', at: at(es[0]), text: `${names(es)} could not use ${quote(es[0]!.target, 60)} on ${routeKey(es[0]!.path)} (${es.length} tries). Last result: ${es.at(-1)!.detail.split('\n')[0]!.slice(0, 90)}.` });

  const tabs = acts.filter((e) => e.tool.name === 'press_key' && /^(Shift\+)?Tab$/.test(e.detail));
  if (tabs.length >= 20 && tabs.length >= 0.15 * acts.length)
    out.push({ kind: 'keyboard', at: at(tabs[0]), text: `${percent(tabs.length, acts.length)}% of actions (${tabs.length}) only pressed Tab. Testers had trouble reaching something by clicking, so parts of the page may be barely tested.` });

  const routes = new Map<string, ProbeEvent[]>();
  for (const e of events) routes.set(routeKey(e.path), [...(routes.get(routeKey(e.path)) ?? []), e]);
  const [route, most] = [...routes].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  const pages = map.nodes.filter((n) => n.kind === 'page');
  if (route && most && events.length >= 30 && pages.length > 1 && most.length >= 0.7 * events.length)
    out.push({ kind: 'narrow', at: null, text: `${percent(most.length, events.length)}% of steps were on one page, ${route}.` });

  const unopened = pages.filter((n) => n.status === 'unexplored' && !n.path.startsWith('/cdn-cgi/')).map((n) => n.path);
  if (unopened.length)
    out.push({ kind: 'unopened', at: null, text: `${unopened.length === 1 ? '1 known page was' : unopened.length + ' known pages were'} never opened: ${unopened.slice(0, 5).join(', ')}${unopened.length > 5 ? ' and more' : ''}.` });
  // On its own this is what a sound app looks like; next to other gaps it matters.
  if (out.length && events.length >= 10 && !reports.length)
    out.splice(cut.length ? 1 : 0, 0, { kind: 'no-reports', at: null, text: 'No tester tried to report a bug. With the gaps listed here, that does not mean the app has none.' });
  return out;
}
