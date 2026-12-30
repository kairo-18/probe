import type { AndroidAction } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { Icon } from '../../components/icons.tsx';
import {
  type AndroidFormValues,
  isIncomplete,
  type JourneyStep,
  MAX_ACTIONS,
  MAX_TEXT_LENGTH,
} from '../../lib/android.ts';
import type { FormField } from '../../lib/plan.ts';
import { editAndroidForm, newStep } from '../../state/android-form.ts';
import { FormSection } from './FormSection.tsx';

const KINDS: { id: AndroidAction['kind']; label: string }[] = [
  { id: 'tap', label: 'Tap' },
  { id: 'type', label: 'Type' },
  { id: 'hold', label: 'Hold' },
  { id: 'swipe', label: 'Swipe' },
  { id: 'back', label: 'Back' },
];
const DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
const BLANK_ACTIONS: Record<AndroidAction['kind'], AndroidAction> = {
  tap: { kind: 'tap', target: '' },
  type: { kind: 'type', target: '', text: '' },
  hold: { kind: 'hold', target: '' },
  swipe: { kind: 'swipe', direction: 'up' },
  back: { kind: 'back' },
};

/** Steps that run in order from a fresh start of the app, and the text to compare at the end. */
export function AndroidJourneyFields({
  values,
  problemField,
}: {
  values: AndroidFormValues;
  problemField: FormField | null;
}) {
  const { steps, checkTarget, expectedText } = values;
  const isCheckInvalid = problemField === 'check';
  return (
    <>
      <FormSection title="Steps" field="steps" gap={8}>
        <span style={{ color: 'var(--tx2)' }}>
          Name each control by its exact label, or by its resource ID such as <span className="m">id/add</span>.
        </span>
        <ol aria-label="Steps" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
          {steps.map((step, index) => (
            <StepFields
              key={step.id}
              step={step}
              index={index}
              steps={steps}
              isInvalid={problemField === 'steps' && isIncomplete(step)}
            />
          ))}
        </ol>
        <span>
          <button
            type="button"
            className="b"
            disabled={steps.length >= MAX_ACTIONS}
            onClick={() => editAndroidForm({ steps: [...steps, newStep(BLANK_ACTIONS.tap)] })}
          >
            <Icon name="plus" />
            Add step
          </button>
        </span>
      </FormSection>
      <FormSection title="Then check" field="check">
        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}
        >
          <label className="lb">
            Control to read
            <input
              className="in m"
              value={checkTarget}
              maxLength={MAX_TEXT_LENGTH}
              aria-invalid={isCheckInvalid && !checkTarget.trim()}
              onChange={(event) => editAndroidForm({ checkTarget: event.target.value })}
              placeholder="id/items"
            />
          </label>
          <label className="lb">
            Exact text it should show
            <input
              className="in"
              value={expectedText}
              maxLength={MAX_TEXT_LENGTH}
              aria-invalid={isCheckInvalid && !!checkTarget.trim()}
              onChange={(event) => editAndroidForm({ expectedText: event.target.value })}
              placeholder="Items: 1"
            />
          </label>
        </div>
        <span style={{ color: 'var(--tx2)' }}>
          Any other text is reported as a bug, and replayed. Upper case, spaces and punctuation count. To check only
          that a text is on the screen, enter it in both fields.
        </span>
      </FormSection>
    </>
  );
}

interface StepFieldsProps {
  step: JourneyStep;
  index: number;
  steps: JourneyStep[];
  isInvalid: boolean;
}

function StepFields({ step, index, steps, isInvalid }: StepFieldsProps) {
  const { action } = step;
  const number = index + 1;
  const change = (changed: AndroidAction) =>
    editAndroidForm({ steps: steps.with(index, { ...step, action: changed }) });
  const moveTo = (position: number) =>
    editAndroidForm({ steps: steps.toSpliced(index, 1).toSpliced(position, 0, step) });
  return (
    <li style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px' }}>
      <span className="m" style={{ width: 20, color: 'var(--tx3)' }}>
        {number}
      </span>
      <SegmentedControl
        label={`Action of step ${number}`}
        noWrap
        value={action.kind}
        onSelect={(kind) => kind !== action.kind && change(BLANK_ACTIONS[kind])}
        options={KINDS}
      />
      <span style={{ flex: '1 1 160px', minWidth: 0 }}>
        {(action.kind === 'tap' || action.kind === 'hold') && (
          <input
            className="in m"
            aria-label={`Control to ${action.kind} in step ${number}`}
            aria-invalid={isInvalid}
            value={action.target}
            maxLength={MAX_TEXT_LENGTH}
            onChange={(event) => change({ ...action, target: event.target.value })}
            placeholder="id/add"
          />
        )}
        {action.kind === 'type' && (
          <span style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
            <input
              className="in m"
              aria-label={`Field to type into in step ${number}`}
              aria-invalid={isInvalid && !action.target.trim()}
              value={action.target}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(event) => change({ ...action, target: event.target.value })}
              placeholder="id/name"
            />
            <input
              className="in"
              aria-label={`Text to type in step ${number}`}
              aria-invalid={isInvalid && !!action.target.trim()}
              value={action.text}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(event) => change({ ...action, text: event.target.value })}
              placeholder="Text to type"
            />
          </span>
        )}
        {action.kind === 'swipe' && (
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <SegmentedControl
              label={`Direction of step ${number}`}
              value={action.direction}
              onSelect={(direction) => change({ ...action, direction })}
              options={DIRECTIONS.map((direction) => ({ id: direction, label: direction }))}
            />
            <input
              className="in m"
              aria-label={`Row to swipe in step ${number}, if not the whole app`}
              value={action.target ?? ''}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(event) => change({ ...action, target: event.target.value || undefined })}
              placeholder="Row, or empty for the app"
              style={{ flex: '1 1 150px' }}
            />
          </span>
        )}
      </span>
      <span style={{ display: 'flex' }}>
        <RowButton
          label={`Move step ${number} up`}
          icon="chevron"
          turn={-90}
          isDisabled={index === 0}
          onClick={() => moveTo(index - 1)}
        />
        <RowButton
          label={`Move step ${number} down`}
          icon="chevron"
          turn={90}
          isDisabled={index === steps.length - 1}
          onClick={() => moveTo(index + 1)}
        />
        <RowButton
          label={`Remove step ${number}`}
          icon="close"
          isDisabled={steps.length === 1}
          onClick={() => editAndroidForm({ steps: steps.toSpliced(index, 1) })}
        />
      </span>
    </li>
  );
}

const RowButton = (props: {
  label: string;
  icon: 'chevron' | 'close';
  turn?: number;
  isDisabled: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className="g"
    aria-label={props.label}
    title={props.label}
    disabled={props.isDisabled}
    onClick={props.onClick}
  >
    <Icon name={props.icon} style={props.turn ? { transform: `rotate(${props.turn}deg)` } : undefined} />
  </button>
);
