import type { Billing, FixAgentInfo, HarnessId, HarnessInfo, ModelInfo } from '@probe/contract';

const mockModel = (
  harness: HarnessId,
  providerId: string,
  modelId: string,
  label: string,
  billing: Billing,
  billingLabel: string,
  policy: ModelInfo['policy'] = 'ok',
  policyNote: string | null = null,
): ModelInfo => ({
  ref: `${harness}:${providerId}/${modelId}`,
  harness,
  providerId,
  modelId,
  label,
  vision: true,
  billing,
  billingLabel,
  policy,
  policyNote,
});

export function mockHarnesses(state: string): HarnessInfo[] {
  const openCodeModels: ModelInfo[] = [
    mockModel('opencode', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6', 'api', 'Anthropic, your API key'),
    mockModel(
      'opencode',
      'anthropic-login',
      'claude-opus-5-6',
      'Claude Opus 5.6',
      'subscription',
      'Claude subscription',
      'blocked',
      'Anthropic does not allow Claude subscriptions in other tools. Use an API key instead.',
    ),
    mockModel('opencode', 'opencode-go', 'glm-5', 'GLM 5', 'subscription', 'OpenCode Go subscription'),
    mockModel('opencode', 'opencode-go', 'kimi-k3', 'Kimi K3', 'subscription', 'OpenCode Go subscription'),
    mockModel(
      'opencode',
      'github-copilot',
      'gpt-5.5',
      'GPT-5.5',
      'subscription',
      'GitHub Copilot subscription',
      'caution',
      'GitHub may limit automated use of a Copilot plan.',
    ),
    mockModel(
      'opencode',
      'opencode',
      'big-pickle',
      'Big Pickle',
      'free',
      'Free',
      'caution',
      'Prompts sent to free models may be reviewed by the provider.',
    ),
    mockModel('opencode', 'custom', 'house-model', 'House Model', 'unknown', 'Billing unknown'),
    ...openRouterModels(),
  ];
  const piModels = [
    mockModel('pi', 'openai-codex', 'gpt-5.5', 'GPT-5.5', 'subscription', 'ChatGPT subscription'),
    mockModel('pi', 'ollama', 'qwen3-vl', 'Qwen3 VL', 'local', 'Runs on this computer'),
    mockModel(
      'pi',
      'zai',
      'glm-5',
      'GLM 5',
      'subscription',
      'Z.AI Coding Plan',
      'blocked',
      'Z.AI allows the Coding Plan only in the tools it lists.',
    ),
  ];
  const claudeModels = [
    mockModel('claude-code', 'anthropic', 'claude-sonnet-5-6', 'Sonnet 5.6', 'subscription', 'Claude subscription'),
    mockModel('claude-code', 'anthropic', 'claude-opus-5-6', 'Opus 5.6', 'subscription', 'Claude subscription'),
  ];
  const codexModels = [
    mockModel('codex', 'openai', 'gpt-6-luna', 'GPT-6-Luna', 'subscription', 'ChatGPT subscription'),
    mockModel('codex', 'openai', 'gpt-6.3-astra', 'GPT-6.3-Astra', 'subscription', 'ChatGPT subscription'),
  ];
  const notFound = { path: null, version: null, status: 'not-found' as const, detail: 'Not found', models: [] };
  if (state === 'noharness' || state === 'empty')
    return [
      { id: 'opencode', label: 'OpenCode', ...notFound },
      { id: 'pi', label: 'PI', ...notFound },
      { id: 'claude-code', label: 'Claude Code', ...notFound },
      { id: 'codex', label: 'Codex', ...notFound },
    ];
  if (state === 'signedout')
    return [
      {
        id: 'opencode',
        label: 'OpenCode',
        path: '/opt/homebrew/bin/opencode',
        version: '2.6.7',
        status: 'signed-out',
        detail: 'Not signed in',
        models: [],
      },
      { id: 'pi', label: 'PI', ...notFound },
      { id: 'claude-code', label: 'Claude Code', ...notFound },
      { id: 'codex', label: 'Codex', ...notFound },
    ];
  return [
    {
      id: 'opencode',
      label: 'OpenCode',
      path: '/opt/homebrew/bin/opencode',
      version: '2.6.7',
      status: 'ready',
      detail: 'Ready, ' + openCodeModels.length + ' models',
      models: openCodeModels,
    },
    {
      id: 'pi',
      label: 'PI',
      path: '/usr/local/bin/pi',
      version: '1.11.0',
      status: 'ready',
      detail: 'Ready, ' + piModels.length + ' models',
      models: piModels,
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      path: '/usr/local/bin/claude',
      version: '2.1.358 (Claude Code)',
      status: 'ready',
      detail: 'Ready, ' + claudeModels.length + ' models',
      models: claudeModels,
    },
    {
      id: 'codex',
      label: 'Codex',
      path: '/opt/homebrew/bin/codex',
      version: 'codex-cli 0.180.0',
      status: 'ready',
      detail: 'Ready, ' + codexModels.length + ' models',
      models: codexModels,
    },
  ];
}

/** A long list, to show that the picker copes with it. */
function openRouterModels(): ModelInfo[] {
  const families = ['Qwen', 'GLM', 'Kimi', 'DeepSeek', 'Mistral', 'Llama'];
  return Array.from({ length: 96 }, (_, index) => {
    const family = families[index % families.length];
    const version = Math.floor(index / families.length) + 1;
    const label = `${family} ${version}${index % 2 ? ' Vision' : ''}`;
    return mockModel('opencode', 'openrouter', 'model-' + (index + 1), label, 'api', 'Your API key, billed per use');
  });
}
export const FIX_AGENTS: FixAgentInfo[] = [
  { id: 'claude-code', label: 'Claude Code', path: '/usr/local/bin/claude' },
  { id: 'codex', label: 'Codex CLI', path: '/usr/local/bin/codex' },
];
