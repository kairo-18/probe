import type { HarnessInfo, ModelInfo, Settings } from '@probe/contract';

const included = (m: ModelInfo) => m.billing === 'subscription' || m.billing === 'free' || m.billing === 'local';
const RANK = { subscription: 0, local: 1, free: 2, api: 3, unknown: 4 } as const;
/** Included models first, blocked ones last; otherwise the harness's own order. */
export function sortModels(models: readonly ModelInfo[]): ModelInfo[] {
  const rank = (m: ModelInfo) => (m.policy === 'blocked' ? 10 : RANK[m.billing] + (m.policy === 'caution' ? 0.5 : 0));
  return models.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m);
}
export function filterModels(models: readonly ModelInfo[], q: string): ModelInfo[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? models.filter((m) => { const s = (m.label + ' ' + m.providerId + ' ' + m.modelId + ' ' + m.billingLabel).toLowerCase(); return words.every((w) => s.includes(w)); }) : models.slice();
}
export const findModel = (hs: readonly HarnessInfo[], ref: string | null): ModelInfo | null => (ref ? hs.flatMap((h) => h.models).find((m) => m.ref === ref) ?? null : null);
/** The saved default, or a model that adds no bill. Paid and unclear ones are always the user's own choice. */
export function defaultModel(hs: readonly HarnessInfo[], s: Pick<Settings, 'harness' | 'modelRef'>): ModelInfo | null {
  const ready = hs.filter((h) => h.status === 'ready');
  const saved = findModel(ready, s.modelRef);
  if (saved && saved.policy !== 'blocked') return saved;
  const order = [...ready].sort((a, b) => Number(b.id === s.harness) - Number(a.id === s.harness));
  for (const h of order) { const m = sortModels(h.models).find((x) => included(x) && x.policy === 'ok'); if (m) return m; }
  return null;
}
export interface ProviderRow { id: string; billing: string; models: number; note: string | null; blocked: boolean }
export function providersOf(h: HarnessInfo): ProviderRow[] {
  const by = new Map<string, ProviderRow>();
  for (const m of h.models) {
    const key = m.providerId + '|' + m.billingLabel, had = by.get(key);
    if (had) { had.models++; had.blocked &&= m.policy === 'blocked'; had.note ??= m.policyNote; }
    else by.set(key, { id: m.providerId, billing: m.billingLabel, models: 1, note: m.policyNote, blocked: m.policy === 'blocked' });
  }
  return [...by.values()];
}
