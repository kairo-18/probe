import type { HarnessInfo, ModelInfo, Settings } from '@probe/contract';

const isIncludedInPlan = (model: ModelInfo) =>
  model.billing === 'subscription' || model.billing === 'free' || model.billing === 'local';
const BILLING_RANK = { subscription: 0, local: 1, free: 2, api: 3, unknown: 4 } as const;
/** Included models first, blocked ones last; otherwise the harness's own order. */
export function sortModels(models: readonly ModelInfo[]): ModelInfo[] {
  return models.toSorted((a, b) => modelRank(a) - modelRank(b));
}

function modelRank({ billing, policy }: ModelInfo): number {
  if (policy === 'blocked') return 10;
  return BILLING_RANK[billing] + (policy === 'caution' ? 0.5 : 0);
}

/** Models that contain every word of the query in their name, provider or billing. */
export function filterModels(models: readonly ModelInfo[], query: string): ModelInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(({ label, providerId, modelId, billingLabel }) => {
    const searchText = [label, providerId, modelId, billingLabel].join(' ').toLowerCase();
    return words.every((word) => searchText.includes(word));
  });
}

export const findModel = (harnesses: readonly HarnessInfo[], ref: string | null): ModelInfo | null =>
  harnesses.flatMap((harness) => harness.models).find((model) => model.ref === ref) ?? null;

/** The saved default, or a model that adds no bill. Paid and unclear ones are always the user's own choice. */
export function defaultModel(
  harnesses: readonly HarnessInfo[],
  settings: Pick<Settings, 'harness' | 'modelRef'>,
): ModelInfo | null {
  const ready = harnesses.filter((harness) => harness.status === 'ready');
  const saved = findModel(ready, settings.modelRef);
  if (saved && saved.policy !== 'blocked') return saved;
  const isPreferred = (harness: HarnessInfo) => harness.id === settings.harness;
  const preferredFirst = ready.toSorted((a, b) => Number(isPreferred(b)) - Number(isPreferred(a)));
  return (
    preferredFirst
      .flatMap((harness) => sortModels(harness.models))
      .find((model) => isIncludedInPlan(model) && model.policy === 'ok') ?? null
  );
}

/** The models of one provider that are billed the same way. */
export interface ProviderRow {
  id: string;
  billing: string;
  models: number;
  note: string | null;
  blocked: boolean;
}

export function providersOf(harness: HarnessInfo): ProviderRow[] {
  const groups = Map.groupBy(harness.models, (model) => model.providerId + '|' + model.billingLabel);
  return [...groups.values()].map((models) => ({
    id: models[0]!.providerId,
    billing: models[0]!.billingLabel,
    models: models.length,
    note: models.find((model) => model.policyNote !== null)?.policyNote ?? null,
    blocked: models.every((model) => model.policy === 'blocked'),
  }));
}
