import { type FormEvent, useEffect } from 'react';
import { planTesters } from '../../lib/plan.ts';
import { data } from '../../state/data-store.ts';
import {
  effectiveTargetMode,
  form,
  type FormState,
  isDesktopTarget,
  launchSession,
  selectedModel,
  selectedProject,
  toLaunchInput,
} from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { InstructionsField, LimitFields, StrategyFields, ViewportFields } from './FormSections.tsx';
import { LaunchPanel } from './LaunchPanel.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { SignInFields } from './SignInFields.tsx';
import { TargetFields } from './TargetFields.tsx';
import { TesterRosterFields } from './TesterRosterFields.tsx';
import { useLaunchPlan } from './useLaunchPlan.ts';

export function NewSessionView() {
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
  const targetName =
    effectiveTargetMode(formState, projects) === 'project'
      ? (selectedProject(formState, projects)?.name ?? '')
      : formState.mode === 'electron'
        ? formState.appPath
        : formState.url;
  useEffect(() => pointAt(formState.problem), [formState.problem]);
  return (
    <form
      className="ask"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void launchSession();
      }}
      style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'stretch' }}
    >
      <div
        style={{
          flex: '999 1 520px',
          minWidth: 0,
          padding: '34px 40px 48px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div style={{ width: '100%', maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 26 }}>
          <h2 style={{ margin: 0, fontSize: 26, lineHeight: 1.2, fontWeight: 600, letterSpacing: '-0.02em' }}>
            Find what breaks.
          </h2>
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
        </div>
      </div>
      <LaunchPanel
        formState={formState}
        input={input}
        loading={harnessState === 'loading'}
        model={model}
        plan={plan}
        testers={testers}
        targetName={targetName}
      />
    </form>
  );
}

/** Brings the section that has to be corrected into view, with the focus in it. */
function pointAt(problem: FormState['problem']): void {
  if (!problem) return;
  if (!problem.field) {
    document.querySelector('.plan [role=alert]')?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const taskField = document.querySelector<HTMLElement>(`[data-tester-task="${problem.testerIndex}"]`);
  if (taskField) {
    taskField.focus();
    // The message is on the tester's card, below its task.
    taskField.parentElement?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const section = document.querySelector(`[data-field=${problem.field}]`);
  const control =
    section?.querySelector<HTMLElement>('[aria-invalid=true]') ??
    section?.querySelector<HTMLElement>('input:enabled, textarea:enabled') ??
    section?.querySelector<HTMLElement>('button:enabled');
  control?.focus();
  section?.scrollIntoView({ block: 'nearest' });
}

const wholeForm = (formState: FormState) => formState;
