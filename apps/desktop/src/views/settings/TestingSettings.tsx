import { findModel } from '../../lib/models.ts';
import { data } from '../../state/data-store.ts';
import { updateSettings } from '../../state/settings.ts';
import { useStore } from '../../state/store.ts';
import { ChoiceSetting, SettingRow, SwitchSetting } from './SettingRow.tsx';

const numberOptions = <T extends number>(numbers: readonly T[], prefix = '') =>
  numbers.map((number) => ({ id: number, label: prefix + number }));

/** What a new session starts with. */
export function TestingSettings() {
  return (
    <>
      <DefaultModel />
      <ChoiceSetting
        title="Testers"
        description="How many run side by side"
        setting="testers"
        options={numberOptions([1, 3, 5] as const)}
      />
      <ChoiceSetting
        title="Budget"
        description="Testers stop when the session reaches it. Only for models billed per use"
        setting="budgetUsd"
        options={numberOptions([2, 5, 10] as const, '$')}
      />
      <ChoiceSetting
        title="Replays to verify a bug"
        description="A bug is marked verified when every replay reproduces it"
        setting="verifyReplays"
        options={numberOptions([1, 3, 5] as const)}
      />
      <SwitchSetting
        title="Local addresses only"
        description="Block testers from leaving localhost and private networks. Android apps have their own switch in New session"
        setting="localOnly"
      />
      <SwitchSetting
        title="Notify about critical bugs and finished runs"
        description="Shows a system notification while Probe is in the background"
        setting="notifyCritical"
      />
    </>
  );
}

function DefaultModel() {
  const modelRef = useStore(data, (state) => state.settings.modelRef);
  const model = useStore(data, (state) => findModel(state.harnesses, state.settings.modelRef));
  const description = model
    ? model.label + ', ' + model.billingLabel
    : modelRef
      ? 'The saved model is not available now'
      : 'Choose one in New session and make it the default';
  return (
    <SettingRow title="Model" description={description}>
      {modelRef && (
        <button className="b" onClick={() => updateSettings({ modelRef: null })}>
          Clear
        </button>
      )}
    </SettingRow>
  );
}
