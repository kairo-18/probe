import { ApkField } from '../../components/ApkField.tsx';
import { SegmentedControl } from '../../components/controls.tsx';
import { type AndroidFormValues, MAX_INSTRUCTIONS_LENGTH } from '../../lib/android.ts';
import { androidForm, editAndroidForm, withKnownUser } from '../../state/android-form.ts';
import { data } from '../../state/data-store.ts';
import { form, type FormState, selectedModel } from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { AndroidJourneyFields } from './AndroidJourneyFields.tsx';
import { AndroidLaunchPanel } from './AndroidLaunchPanel.tsx';
import { AndroidUserFields } from './AndroidUserFields.tsx';
import { FormSection } from './FormSection.tsx';
import { InstructionsText, type Starter, TimeLimit } from './FormSections.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { SessionFormLayout } from './SessionFormLayout.tsx';

/** Not in the design: tests a development build on an emulator of its own. */
export function AndroidSessionForm() {
  const formState = useStore(form, wholeForm);
  const formValues = useStore(androidForm, allValues);
  // Selected only to render again: selectedModel and withKnownUser read them from the store.
  const { harnessState } = useStore(data, ({ harnessState, harnesses, settings, projects }) => ({
    harnessState,
    harnesses,
    settings,
    projects,
  }));
  const values = withKnownUser(formValues);
  const { apk, localPorts, resetCommand, approach, instructions, maxMinutes } = values;
  return (
    <SessionFormLayout
      problem={formState.problem}
      plan={
        <AndroidLaunchPanel
          values={values}
          model={selectedModel(formState)}
          isLoading={harnessState === 'loading'}
          isLaunching={formState.launching}
          problem={formState.problem}
        />
      }
    >
      <FormSection title="App" field="apk" gap={8}>
        <ApkField
          apk={apk}
          isInvalid={formState.problem?.field === 'apk'}
          onChange={(path) => editAndroidForm({ apk: path })}
        />
        <span style={{ color: 'var(--tx2)' }}>A debug build on this computer. It runs without internet.</span>
      </FormSection>
      <FormSection title="Local servers" field="localPorts" gap={8}>
        <label>
          <span className="sr">Ports of local servers</span>
          <input
            className="in m"
            value={localPorts}
            aria-invalid={formState.problem?.field === 'localPorts'}
            onChange={(event) => editAndroidForm({ localPorts: event.target.value })}
            placeholder="None, or ports such as 3000, 8081"
          />
        </label>
        <span style={{ color: 'var(--tx2)' }}>
          The app can use these ports of this computer, as localhost or 10.0.2.2, and nothing else. Start the servers
          first.
        </span>
        {localPorts.trim() && (
          <label className="lb">
            Command that resets their data, if there is one
            <input
              className="in m"
              value={resetCommand}
              maxLength={1000}
              onChange={(event) => editAndroidForm({ resetCommand: event.target.value })}
              placeholder="cp ~/shop/clean.db ~/shop/app.db"
            />
            <span style={{ color: 'var(--tx2)' }}>
              Runs in your home folder before every start of the app, so that each replay meets the same data. If the
              app has a sign-in, let it bring back data from after you signed in. Without it, a replay that starts with
              other data gives no verdict.
            </span>
          </label>
        )}
      </FormSection>
      <AndroidUserFields values={values} />
      <FormSection title="Test with">
        <SegmentedControl
          label="Test with"
          value={approach}
          onSelect={(choice) => editAndroidForm({ approach: choice })}
          options={[
            { id: 'explore', label: 'AI tester' },
            { id: 'journey', label: 'Written steps' },
          ]}
        />
        <span style={{ color: 'var(--tx2)' }}>
          {approach === 'journey'
            ? 'Probe follows your steps exactly, then compares one text. No model is needed.'
            : 'A model explores the app from your instructions and reports what does not work.'}
        </span>
      </FormSection>
      {approach === 'journey' ? (
        <AndroidJourneyFields values={values} problemField={formState.problem?.field ?? null} />
      ) : (
        <>
          <InstructionsText
            text={instructions}
            maxLength={MAX_INSTRUCTIONS_LENGTH}
            placeholder="Add a few items, go back, and check that the count stays right."
            starters={STARTERS}
            onChange={(text) => editAndroidForm({ instructions: text })}
          />
          <ModelPicker formState={formState} />
        </>
      )}
      <FormSection title="Limits">
        <TimeLimit maxMinutes={maxMinutes} onChange={(newLimit) => editAndroidForm({ maxMinutes: newLimit })} />
      </FormSection>
    </SessionFormLayout>
  );
}

const wholeForm = (formState: FormState) => formState;
const allValues = (values: AndroidFormValues) => values;

const STARTERS: Starter[] = [
  {
    name: 'Explore everything',
    instructions:
      'Explore the whole app the way a first-time user would. Open every screen you can find, try its main actions, and report what does not work.',
  },
  {
    name: 'Repeat and go back',
    instructions:
      'Try each main action once, then several times in a row, and after going back. Check that counts, labels and messages stay right.',
  },
];
