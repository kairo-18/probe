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
