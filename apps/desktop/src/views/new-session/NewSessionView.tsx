import { appPathOf, isDesktopApp } from '../../lib/format.ts';
import { planTesters } from '../../lib/plan.ts';
import { data } from '../../state/data-store.ts';
import {
  effectiveTargetMode,
  form,
  type FormState,
  isDesktopTarget,
  selectedModel,
  selectedProject,
  toLaunchInput,
} from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { AndroidSessionForm } from './AndroidSessionForm.tsx';
import { InstructionsField, LimitFields, StrategyFields, ViewportFields } from './FormSections.tsx';
import { LaunchPanel } from './LaunchPanel.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { SessionFormLayout } from './SessionFormLayout.tsx';
import { SignInFields } from './SignInFields.tsx';
import { TargetFields } from './TargetFields.tsx';
import { TesterRosterFields } from './TesterRosterFields.tsx';
import { useLaunchPlan } from './useLaunchPlan.ts';

/** Web and Android have a form each. The choice between them shows only when the engine has Android testing. */
export function NewSessionView() {
  const isEnabled = useStore(data, (state) => state.androidEnabled);
  const platform = useStore(form, (state) => state.platform);
  return isEnabled && platform === 'android' ? <AndroidSessionForm /> : <WebSessionForm />;
}

function WebSessionForm() {
  const formState = useStore(form, wholeForm);
  // Settings and harnesses are selected only to render again: selectedModel and toLaunchInput read them from the store.
  const { projects, harnessState } = useStore(data, ({ settings, projects, harnesses, harnessState }) => ({
    settings,
    projects,
    harnesses,
    harnessState,
  }));
  const model = selectedModel(formState);
  const input = toLaunchInput(formState);
  const plan = useLaunchPlan(input);
  // Until the engine has answered, Probe's own preview is shown.
  const canPlan = !!input.customTesters?.length || (input.strategies.length > 0 && input.viewports.length > 0);
  const previewedTesters = canPlan
    ? planTesters(input.strategies, input.viewports, input.testers, input.signInAs, input.customTesters)
    : [];
  const testers = canPlan && plan?.testers.length === input.testers ? plan.testers : previewedTesters;
  const isDesktop = isDesktopTarget(formState, projects);
  const chosenProject =
    effectiveTargetMode(formState, projects) === 'project' ? selectedProject(formState, projects) : null;
  const targetName = chosenProject
    ? chosenProject.name
    : formState.mode === 'electron'
      ? formState.appPath
      : formState.url;
  const commandTarget = chosenProject
    ? isDesktopApp(chosenProject.url)
      ? appPathOf(chosenProject.url)
      : chosenProject.url
    : formState.mode === 'electron'
      ? formState.appPath
      : formState.url;
  return (
    <SessionFormLayout
      problem={formState.problem}
      plan={
        <LaunchPanel
          formState={formState}
          input={input}
          loading={harnessState === 'loading'}
          model={model}
          plan={plan}
          testers={testers}
          targetName={targetName}
          commandTarget={commandTarget}
          isDesktop={isDesktop}
        />
      }
    >
      {!model && harnessState !== 'loading' && (
        <strong style={{ color: 'var(--warn)' }}>
          Choose an available model in OpenCode or PI, below, to start testing.
        </strong>
      )}
      <TargetFields formState={formState} />
      {!isDesktop && <SignInFields formState={formState} />}
      <InstructionsField formState={formState} />
      <TesterRosterFields formState={formState} testers={testers} count={input.testers} hasViewports={!isDesktop} />
      <ModelPicker formState={formState} />
      <details
        className="advanced"
        open={formState.isAdvancedOpen}
        onToggle={(event) => form.set({ isAdvancedOpen: event.currentTarget.open })}
      >
        <summary>Advanced settings</summary>
        <div style={{ display: 'grid', gap: 24, marginTop: 20 }}>
          <StrategyFields formState={formState} />
          {!isDesktop && <ViewportFields formState={formState} />}
          <LimitFields formState={formState} input={input} billing={model?.billing ?? null} />
        </div>
      </details>
    </SessionFormLayout>
  );
}

const wholeForm = (formState: FormState) => formState;
