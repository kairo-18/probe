import type { ComponentType } from 'react';
import { useTabs } from '../../components/useTabs.ts';
import { useStore } from '../../state/store.ts';
import { type SettingsTab, ui } from '../../state/ui.ts';
import { AppearanceSettings } from './AppearanceSettings.tsx';
import { AgentCliSettings, ProviderSettings } from './HarnessSettings.tsx';
import { ShortcutList } from './ShortcutList.tsx';
import { StorageSettings } from './StorageSettings.tsx';
import { TestingSettings } from './TestingSettings.tsx';
import { UpdateSettings } from './UpdateSettings.tsx';

interface Section {
  title: string;
  intro: string;
  Content: ComponentType;
}
const SECTIONS: Record<SettingsTab, Section> = {
  providers: {
    title: 'AI providers',
    intro:
      'Probe uses the providers you set up in OpenCode, PI, Claude Code and Codex. Keys and sign-ins stay there, and Probe never reads them.',
    Content: ProviderSettings,
  },
  agentClis: {
    title: 'Agent CLIs',
    intro: 'Probe signs in through each tool, so testers and fixes can use the subscription you already pay for.',
    Content: AgentCliSettings,
  },
  testing: {
    title: 'Testing defaults',
    intro: 'New sessions start with these. You can change them each time.',
    Content: TestingSettings,
  },
  storage: {
    title: 'Storage and recording',
    intro: 'Recordings stay on this computer.',
    Content: StorageSettings,
  },
  appearance: {
    title: 'Appearance',
    intro: 'Applies to this window straight away.',
    Content: AppearanceSettings,
  },
  shortcuts: {
    title: 'Keyboard shortcuts',
    intro: 'Every action in Probe can be reached from the keyboard.',
    Content: ShortcutList,
  },
  updates: {
    title: 'Updates',
    intro: 'Probe looks for new versions on GitHub and downloads them. Nothing about you or your projects is sent.',
    Content: UpdateSettings,
  },
};
const SECTION_IDS = Object.keys(SECTIONS) as SettingsTab[];

export function SettingsView() {
  const selectedId = useStore(ui, (state) => state.settingsTab);
  const tabs = useTabs(SECTION_IDS, selectedId, (settingsTab) => ui.set({ settingsTab }), 'settings', true);
  const { title, intro, Content } = SECTIONS[selectedId];
  return (
    <div
      style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start' }}
    >
      <div
        {...tabs.list}
        aria-label="Settings sections"
        style={{ flex: '0 1 200px', padding: '22px 12px', display: 'flex', flexDirection: 'column', gap: 1 }}
      >
        {SECTION_IDS.map((id) => (
          <button
            key={id}
            {...tabs.tab(id)}
            className={'r' + (id === selectedId ? ' on' : '')}
            style={{ height: 30, padding: '0 10px', color: id === selectedId ? 'var(--tx)' : 'var(--tx2)' }}
          >
            {SECTIONS[id].title}
          </button>
        ))}
      </div>
      <div {...tabs.panel} style={{ flex: '999 1 480px', minWidth: 0, padding: '26px 40px 60px 20px' }}>
        <div style={{ maxWidth: 720 }}>
          <h2 style={{ margin: '0 0 4px', fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }}>{title}</h2>
          <p style={{ margin: '0 0 16px', color: 'var(--tx2)' }}>{intro}</p>
          <Content />
        </div>
      </div>
    </div>
  );
}
