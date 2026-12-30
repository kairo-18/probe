import type { HarnessInfo } from '@probe/contract';
import { client } from '../../api/client.ts';
import { bridge } from '../../bridge.ts';
import { plural } from '../../lib/format.ts';
import { providersOf } from '../../lib/models.ts';
import { data, showError } from '../../state/data-store.ts';
import { loadHarnesses } from '../../state/engine-connection.ts';
import { useStore } from '../../state/store.ts';
import { showToast } from '../../state/ui.ts';
import { ChoiceSetting, SettingRow, SettingValue } from './SettingRow.tsx';

export function ProviderSettings() {
  const { harnesses, harnessState, harnessProblem } = useStore(data, (state) => ({
    harnesses: state.harnesses,
    harnessState: state.harnessState,
    harnessProblem: state.harnessProblem,
  }));
  const rows = harnesses.flatMap((harness) => providersOf(harness).map((provider) => ({ harness, provider })));
  return (
    <>
      {rows.map(({ harness, provider }) => (
        <SettingRow
          key={harness.id + provider.id + provider.billing}
          title={provider.id}
          description={'Through ' + harness.label + ', ' + plural(provider.models, 'model')}
          warning={provider.note}
        >
          <SettingValue color={provider.blocked ? 'var(--tx3)' : undefined}>
            {provider.blocked ? 'Not available to testers' : provider.billing}
          </SettingValue>
        </SettingRow>
      ))}
      {!rows.length && (
        <SettingRow
          title={harnessState === 'loading' ? 'Looking for providers' : 'No providers found'}
          description={
            harnessState === 'loading'
              ? 'Asking your agent CLIs what they can use'
              : harnessProblem || 'Sign in to a provider in OpenCode, PI, Claude Code or Codex, then check again.'
          }
        />
      )}
      <SettingRow
        title="Something missing?"
        description="Providers are added and signed in to in your agent CLIs, not here"
      >
        <CheckAgainButton />
      </SettingRow>
    </>
  );
}
const BINARY_NAMES: Record<HarnessInfo['id'], string> = {
  opencode: 'opencode',
  pi: 'pi',
  'claude-code': 'claude',
  codex: 'codex',
};
export function AgentCliSettings() {
  const { harnesses, fixAgents, harnessState, harnessProblem } = useStore(data, (state) => ({
    harnesses: state.harnesses,
    fixAgents: state.fixAgents,
    harnessState: state.harnessState,
    harnessProblem: state.harnessProblem,
  }));
  const chooseBinary = async (harness: HarnessInfo) => {
    if (!bridge)
      return showToast('In the app, this opens a file picker for the ' + BINARY_NAMES[harness.id] + ' binary.');
    const file = await bridge.chooseFile();
    if (!file) return;
    const harnessPaths = { ...data.get().settings.harnessPaths, [harness.id]: file };
    data.set({ settings: await client().call('settings.update', { patch: { harnessPaths } }) });
    await loadHarnesses(true);
  };
  const installedAgents = fixAgents.filter((agent) => agent.path);
  return (
    <>
      {harnesses.map((harness) => (
        <SettingRow
          key={harness.id}
          title={harness.label}
          description={
            harness.path
              ? harness.path + (harness.version ? ', version ' + harness.version.replace(/^v/, '') : '')
              : 'Not found on your PATH'
          }
        >
          {harness.status !== 'not-found' && (
            <SettingValue color={harness.status === 'ready' ? 'var(--live)' : 'var(--warn)'}>
              {harness.detail}
            </SettingValue>
          )}
          {harness.status !== 'ready' && (
            <button className="b" onClick={() => void chooseBinary(harness).catch(showError)}>
              Locate
            </button>
          )}
        </SettingRow>
      ))}
      {!harnesses.length && (
        <SettingRow
          title={harnessState === 'loading' ? 'Looking for agent CLIs' : 'Could not look for agent CLIs'}
          description={harnessState === 'loading' ? 'This can take a few seconds' : harnessProblem}
        />
      )}
      {installedAgents.length > 0 ? (
        <ChoiceSetting
          title="Send fixes to"
          description="Preselected when you send a bug to a coding agent"
          setting="fixAgent"
          options={installedAgents.map((agent) => ({ id: agent.id, label: agent.label }))}
        />
      ) : (
        harnessState === 'ready' && (
          <SettingRow
            title="Send fixes to"
            description="No coding agent was found on your PATH. You can still export bugs."
          />
        )
      )}
      <ChoiceSetting
        title="Open source files in"
        description="Used for the likely source of a bug"
        setting="editor"
        options={[
          { id: 'vscode', label: 'VS Code' },
          { id: 'cursor', label: 'Cursor' },
          { id: 'zed', label: 'Zed' },
        ]}
      />
      <SettingRow title="Installed or signed in just now?" description="Probe looks when it starts">
        <CheckAgainButton />
      </SettingRow>
    </>
  );
}

function CheckAgainButton() {
  const isChecking = useStore(data, (state) => state.harnessState === 'loading');
  return (
    <button className="b" disabled={isChecking} onClick={() => void loadHarnesses(true)}>
      {isChecking ? 'Checking' : 'Check again'}
    </button>
  );
}
