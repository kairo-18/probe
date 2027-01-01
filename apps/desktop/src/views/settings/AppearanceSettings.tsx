import { resetPanels, showToast } from '../../state/ui.ts';
import { ChoiceSetting, SettingRow } from './SettingRow.tsx';

export function AppearanceSettings() {
  return (
    <>
      <ChoiceSetting
        title="Theme"
        description="Dark is the default"
        setting="theme"
        options={[
          { id: 'dark', label: 'Dark' },
          { id: 'light', label: 'Light' },
        ]}
      />
      <SettingRow title="Panel layout" description="Drag any divider to resize. Reset puts every panel back.">
        <PanelPreview />
        <button
          className="b"
          onClick={() => {
            resetPanels();
            showToast('Panels are back to their original sizes.');
          }}
        >
          Reset panels
        </button>
      </SettingRow>
    </>
  );
}

function PanelPreview() {
  return (
    <svg aria-hidden="true" width="112" height="68" viewBox="0 0 112 68" style={{ flex: 'none' }}>
      <rect x="1" y="1" width="110" height="66" rx="5" fill="var(--well)" stroke="var(--line2)" />
      <rect x="5" y="5" width="24" height="58" rx="2" fill="var(--side)" stroke="var(--line)" />
      <rect x="33" y="5" width="48" height="58" rx="2" fill="var(--bg)" stroke="var(--line)" />
      <rect x="85" y="5" width="22" height="58" rx="2" fill="var(--side)" stroke="var(--line)" />
      <rect x="37" y="9" width="40" height="33" rx="1" fill="var(--well)" />
      <rect x="37" y="46" width="40" height="13" rx="1" fill="var(--side)" stroke="var(--line)" />
    </svg>
  );
}
