import type { ReactNode } from 'react';
import type { Settings } from '@probe/contract';
import { SegmentedControl, type SegmentOption, Switch } from '../../components/controls.tsx';
import { data } from '../../state/data-store.ts';
import { updateSettings } from '../../state/settings.ts';
import { useStore } from '../../state/store.ts';

interface SettingRowProps {
  title: string;
  description: ReactNode;
  warning?: string | null;
  /** The control, or the current value. */
  children?: ReactNode;
}

export const SettingRow = ({ title, description, warning, children }: SettingRowProps) => (
  <div
    style={{
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '8px 16px',
      padding: '12px 0',
      borderTop: '1px solid var(--line)',
    }}
  >
    <div style={{ flex: '1 1 240px', minWidth: 0 }}>
      <div style={{ fontWeight: 600 }}>{title}</div>
      <div style={{ color: 'var(--tx2)', fontSize: 12.5, overflowWrap: 'anywhere' }}>{description}</div>
      {warning && <div style={{ color: 'var(--warn)', fontSize: 12.5, overflowWrap: 'anywhere' }}>{warning}</div>}
    </div>
    {children}
  </div>
);

export const SettingValue = ({ children, color = 'var(--tx2)' }: { children: ReactNode; color?: string }) => (
  <span className="m" style={{ color, overflowWrap: 'anywhere' }}>
    {children}
  </span>
);

type ChoiceKey = 'testers' | 'budgetUsd' | 'verifyReplays' | 'keepRecordings' | 'theme' | 'fixAgent' | 'editor';
/** A setting with a few possible values. */
export function ChoiceSetting<K extends ChoiceKey>({
  title,
  description,
  setting,
  options,
}: {
  title: string;
  description: string;
  setting: K;
  /** The first is used when nothing was chosen. */
  options: ReadonlyArray<SegmentOption<NonNullable<Settings[K]>>>;
}) {
  const value = useStore(data, (state) => state.settings[setting]) ?? options[0]!.id;
  return (
    <SettingRow title={title} description={description}>
      <SegmentedControl
        label={title}
        height={26}
        padding="0 9px"
        value={value}
        onSelect={(choice) => updateSettings({ [setting]: choice })}
        options={options}
      />
    </SettingRow>
  );
}

type SwitchKey = 'localOnly' | 'notifyCritical' | 'recordVideo' | 'saveBodies' | 'maskSecrets';
/** A setting that is on or off. */
export function SwitchSetting({
  title,
  description,
  setting,
}: {
  title: string;
  description: string;
  setting: SwitchKey;
}) {
  const isOn = useStore(data, (state) => state.settings[setting]);
  return (
    <SettingRow title={title} description={description}>
      <Switch isOn={isOn} label={title} onToggle={() => updateSettings({ [setting]: !isOn })} />
    </SettingRow>
  );
}
