import type { Billing, HarnessId, ModelInfo } from '@probe/contract';

export interface ModelDescription {
  harness: HarnessId;
  providerId: string;
  modelId: string;
  label: string;
  vision: boolean;
  /** How the harness signs in to the provider, as the harness names it. */
  authMethod?: string;
}

/** Adds what the user must know before choosing a model: who pays, and whether the provider allows it. */
export function describeModel(model: ModelDescription): ModelInfo {
  const { harness, providerId, modelId, label, vision } = model;
  const billing = classifyBilling(model);
  return {
    ref: `${harness}:${providerId}/${modelId}`,
    harness,
    providerId,
    modelId,
    label,
    vision,
    billing,
    billingLabel: billingLabel(billing, providerId),
    ...providerPolicy(model, billing),
  };
}

/** Anything not known to be covered by a plan counts as possibly billed. */
export function classifyBilling({ providerId, modelId, authMethod }: ModelDescription): Billing {
  const provider = providerId.toLowerCase();
  if (/^(ollama|lmstudio|llama\.cpp)$/.test(provider)) return 'local';
  if (/[:-]free$/.test(modelId)) return 'free';
  const isPlanProvider = /^(opencode-go|zai-coding-plan)$/.test(provider);
  if (authMethod === 'oauth' || (authMethod && isPlanProvider)) return 'subscription';
  if (['key', 'api_key', 'apiKey'].includes(authMethod ?? '')) return 'api';
  return 'unknown';
}

function billingLabel(billing: Billing, providerId: string) {
  switch (billing) {
    case 'subscription':
      return subscriptionName(providerId) + ' subscription';
    case 'api':
      return 'Your API key, billed per use';
    case 'free':
      return 'Free tier';
    case 'local':
      return 'Local model';
    case 'unknown':
      return 'Unknown billing, charges may apply';
  }
}

function subscriptionName(providerId: string) {
  const provider = providerId.toLowerCase();
  if (provider === 'opencode-go') return 'OpenCode Go';
  if (provider === 'anthropic') return 'Claude';
  if (provider === 'openai') return 'ChatGPT';
  return providerId;
}

/** See "Billing and terms" in docs/ARCHITECTURE.md. */
function providerPolicy(model: ModelDescription, billing: Billing): Pick<ModelInfo, 'policy' | 'policyNote'> {
  const provider = model.providerId.toLowerCase();
  if (isForbiddenRoute(model.harness, provider, billing))
    return { policy: 'blocked', policyNote: 'Provider terms do not permit this route.' };
  if (isUnsupportedPayPerUse(model.harness, billing))
    return { policy: 'blocked', policyNote: 'Live dollar budget tracking is not supported on this harness yet.' };
  if (model.harness === 'claude-code' && billing === 'subscription')
    return { policy: 'caution', policyNote: 'Check Claude plan restrictions for automated testing.' };
  if (model.harness === 'codex' && billing === 'subscription')
    return { policy: 'caution', policyNote: 'Automated QA terms on ChatGPT plans are unclear.' };
  if (/zai-coding-plan/.test(provider)) return { policy: 'caution', policyNote: 'Automated use may lead to a ban.' };
  if (/copilot|google/.test(provider) || billing === 'free')
    return { policy: 'caution', policyNote: 'Check plan restrictions. Prompts may be reviewed.' };
  return { policy: 'ok', policyNote: null };
}

function isForbiddenRoute(harness: HarnessId, provider: string, billing: Billing) {
  const isAntigravityLogin = /antigravity/.test(provider);
  const isClaudeSubscription =
    harness !== 'claude-code' && billing === 'subscription' && /anthropic|claude/.test(provider);
  const isZaiPlanThroughPi = harness === 'pi' && /zai-coding-plan/.test(provider);
  return isAntigravityLogin || isClaudeSubscription || isZaiPlanThroughPi;
}

/** Codex does not report USD cost and Claude Code only reports it at turn end, so API budgets cannot be enforced live. */
function isUnsupportedPayPerUse(harness: HarnessId, billing: Billing) {
  return (harness === 'codex' || harness === 'claude-code') && (billing === 'api' || billing === 'unknown');
}
