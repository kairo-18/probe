import type { FormEvent } from 'react';
import { planTesters } from '../../lib/plan.ts';
import { data } from '../../state/data-store.ts';
import {
  effectiveTargetMode,
  form,
  type FormState,
  launchSession,
  selectedModel,
  selectedProject,
  toLaunchInput,
} from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { InstructionsField, LimitFields, StrategyFields, ViewportFields } from './FormSections.tsx';
import { LaunchPanel } from './LaunchPanel.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { TargetFields } from './TargetFields.tsx';
import { useLaunchPlan } from './useLaunchPlan.ts';

export function NewSessionView() {
  const formState = useStore(form, wholeForm);
  // Settings and harnesses are selected only to render again: selectedModel and toLaunchInput read them from the store.
  const { projects } = useStore(data, ({ settings, projects, harnesses }) => ({ settings, projects, harnesses }));
  const model = selectedModel(formState);
  const input = toLaunchInput(formState);
  const plan = useLaunchPlan(input);
  // Until the engine has answered, Probe's own preview is shown.
  const testers =
    plan?.testers.length === input.testers
      ? plan.testers
      : planTesters(formState.strategies, formState.viewports, input.testers);
  const targetName =
    effectiveTargetMode(formState, projects) === 'project'
      ? (selectedProject(formState, projects)?.name ?? '')
      : formState.url;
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
          <TargetFields formState={formState} />
          <InstructionsField formState={formState} />
          <StrategyFields formState={formState} />
          <ViewportFields formState={formState} />
          <ModelPicker formState={formState} />
          <LimitFields formState={formState} input={input} billing={model?.billing ?? null} />
        </div>
      </div>
      <LaunchPanel
        formState={formState}
        input={input}
        model={model}
        plan={plan}
        testers={testers}
        targetName={targetName}
      />
    </form>
  );
}

const wholeForm = (formState: FormState) => formState;
