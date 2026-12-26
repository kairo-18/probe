import { useEffect } from 'react';
import { client } from '../../api/client.ts';
import { bridge } from '../../bridge.ts';
import { formatBytes } from '../../lib/format.ts';
import { data, showError } from '../../state/data-store.ts';
import { updateSettings } from '../../state/settings.ts';
import { useStore } from '../../state/store.ts';
import { showToast } from '../../state/ui.ts';
import { ChoiceSetting, SettingRow, SettingValue, SwitchSetting } from './SettingRow.tsx';

const RETENTION_OPTIONS = (['7 days', '30 days', 'Forever'] as const).map((id) => ({ id, label: id }));

export function StorageSettings() {
  const { recordingsDir, storageBytes } = useStore(data, (state) => ({
    recordingsDir: state.settings.recordingsDir,
    storageBytes: state.storageBytes,
  }));
  useEffect(() => {
    client()
      .call('storage.stats', {})
      .then(
        ({ bytes }) => data.set({ storageBytes: bytes }),
        () => {},
      );
  }, []);
  const chooseFolder = async () => {
    if (!bridge) return showToast('In the app, this opens a folder picker.');
    const folder = await bridge.chooseFolder();
    if (folder) updateSettings({ recordingsDir: folder });
  };
  return (
    <>
      <SettingRow title="Recordings folder" description={recordingsDir}>
        <SettingValue>{formatBytes(storageBytes)} used</SettingValue>
        {bridge && (
          <button className="b" onClick={() => void bridge!.reveal(recordingsDir).catch(showError)}>
            Show
          </button>
        )}
        <button className="b" onClick={() => void chooseFolder().catch(showError)}>
          Change
        </button>
      </SettingRow>
      <ChoiceSetting
        title="Keep recordings for"
        description="Accepted bugs keep their recording until you delete them"
        setting="keepRecordings"
        options={RETENTION_OPTIONS}
      />
      <SwitchSetting
        title="Record video"
        description="Screenshots are always kept for each step"
        setting="recordVideo"
      />
      <SwitchSetting
        title="Save request and response bodies"
        description="Needed to inspect payloads during replay"
        setting="saveBodies"
      />
      <SwitchSetting
        title="Hide passwords and card numbers"
        description="Replaced before anything is written or sent to a model"
        setting="maskSecrets"
      />
    </>
  );
}
