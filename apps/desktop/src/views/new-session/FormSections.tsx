import { useState } from 'react';
import { MAX_TESTERS, type Billing, type LaunchInput, type Strategy, type ViewportName } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { Icon } from '../../components/icons.tsx';
import { formatMoney } from '../../lib/format.ts';
import { budgetApplies } from '../../lib/plan.ts';
import { editForm, type FormState, setTesterCount } from '../../state/form.ts';
import { FormSection } from './FormSection.tsx';

const STRATEGIES: { id: Strategy; name: string; description: string }[] = [
  {
    id: 'exploratory',
    name: 'Exploratory',
    description: 'Wander like a new visitor and follow whatever looks interesting',
  },
  { id: 'functional', name: 'Functional', description: 'Complete the journeys you describe, step by step' },
  { id: 'edge-cases', name: 'Edge cases', description: 'Enter odd values, repeat actions, go back at the wrong time' },
  {
    id: 'responsive',
    name: 'Responsive',
    description: 'Repeat the journey on small screens and check reach and overlap',
  },
];
const VIEWPORTS: { id: ViewportName; name: string; size: string }[] = [
  { id: 'desktop', name: 'Desktop', size: '1280 × 800' },
  { id: 'tablet', name: 'Tablet', size: '768 × 1024' },
  { id: 'phone', name: 'Phone', size: '390 × 844' },
];

const toggleItem = <T,>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((other) => other !== item) : [...list, item];

export const InstructionsField = ({ formState }: { formState: FormState }) => {
  const hasRosterContext = formState.isRosterExpanded || !!formState.customTesters;
  return (
    <InstructionsText
      title={hasRosterContext ? 'Shared instructions' : 'Instructions'}
      hint={
        hasRosterContext
          ? 'All testers receive these instructions. Individual tasks add to them (or leave blank if every tester has its own task).'
          : undefined
      }
      text={formState.instructions}
      placeholder="Sign up the way a first-time visitor would, then try to break the form."
      starters={STARTERS}
      onChange={(instructions) => editForm({ instructions })}
    />
  );
};

export interface Starter {
  name: string;
  instructions: string;
}

interface InstructionsTextProps {
  title?: string;
  /** Shown below the text. */
  hint?: string;
  text: string;
  placeholder: string;
  starters: Starter[];
  maxLength?: number;
  onChange: (text: string) => void;
}

/** What testers should do, with suggestions while it is empty. */
export const InstructionsText = ({
  title = 'Instructions',
  hint,
  text,
  placeholder,
  starters,
  maxLength,
  onChange,
}: InstructionsTextProps) => {
  /** The text is there to be edited, so the cursor goes to it. */
  const startFrom = (instructions: string) => {
    onChange(instructions);
    document.querySelector<HTMLElement>('[data-field=instructions] textarea')?.focus();
  };
  return (
    <FormSection title={title} field="instructions">
      <label>
        <span className="sr">Testing instructions</span>
        <textarea
          className="in"
          rows={4}
          value={text}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          style={{ height: 'auto', padding: '9px 10px', resize: 'vertical', lineHeight: 1.5, display: 'block' }}
        />
      </label>
      {hint && <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{hint}</span>}
      {!text.trim() && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ color: 'var(--tx3)' }}>Start from</span>
          {starters.map(({ name, instructions }) => (
            <button key={name} type="button" className="b" onClick={() => startFrom(instructions)}>
              {name}
            </button>
          ))}
        </div>
      )}
    </FormSection>
  );
};

const STARTERS: Starter[] = [
  {
    name: 'Explore everything',
    instructions:
      'Explore the whole app the way a first-time visitor would. Open every page you can find, try its main actions, and report what does not work.',
  },
  {
    name: 'Test sign-up',
    instructions:
      'Sign up as a new user with made-up test data. Then try again with missing, wrong and already used details, and check that every message is clear.',
  },
  {
    name: 'Break the forms',
    instructions:
      'Find every form. Send it empty, with very long, negative and odd values, twice in a row, and after going back. Nothing wrong should be accepted, and nothing typed should be lost.',
  },
];

export const StrategyFields = ({ formState: { strategies, customTesters } }: { formState: FormState }) => (
  <FormSection title="Strategies" field="strategies" gap={0}>
    {customTesters && (
      <span style={{ color: 'var(--tx3)', fontSize: 12, marginBottom: 6 }}>
        Defaults for newly added testers. Existing custom testers keep their own strategies.
      </span>
    )}
    {STRATEGIES.map(({ id, name, description }) => {
      const isChosen = strategies.includes(id);
      return (
        <button
          key={id}
          type="button"
          role="checkbox"
          aria-checked={isChosen}
          className="r"
          onClick={() => editForm({ strategies: toggleItem(strategies, id) })}
          style={{ display: 'flex', gap: 11, padding: '7px 8px', marginLeft: -8, alignItems: 'center' }}
        >
          <CheckMark isChecked={isChosen} />
          <b style={{ fontWeight: 600, width: 92 }}>{name}</b>
          <span style={{ color: 'var(--tx2)', flex: 1, minWidth: 0 }}>{description}</span>
        </button>
      );
    })}
  </FormSection>
);

const CheckMark = ({ isChecked }: { isChecked: boolean }) => (
  <span
    aria-hidden="true"
    className="ck"
    style={{
      background: isChecked ? 'var(--btn)' : 'transparent',
      borderColor: isChecked ? 'var(--btn)' : 'var(--line2)',
    }}
  >
    <Icon
      name="check"
      style={{
        width: 12,
        height: 12,
        color: 'var(--btx)',
        strokeWidth: 2.2,
        visibility: isChecked ? undefined : 'hidden',
      }}
    />
  </span>
);

export const ViewportFields = ({ formState: { viewports, customTesters } }: { formState: FormState }) => (
  <FormSection title="Viewports" field="viewports">
    {customTesters && (
      <span style={{ color: 'var(--tx3)', fontSize: 12 }}>
        Defaults for newly added testers. Existing custom testers keep their own viewports.
      </span>
    )}
    <SegmentedControl
      label="Viewports"
      value={viewports}
      onSelect={(viewport) => editForm({ viewports: toggleItem(viewports, viewport) })}
      options={VIEWPORTS.map(({ id, name, size }) => ({
        id,
        label: (
          <>
            {name}{' '}
            <span className="m" style={{ color: 'var(--tx3)' }}>
              {size}
            </span>
          </>
        ),
      }))}
    />
  </FormSection>
);

/** Models billed per use stop at a budget, the others at a number of tokens. */
export function LimitFields({
  formState,
  input,
  billing,
}: {
  formState: FormState;
  input: LaunchInput;
  billing: Billing | null;
}) {
  const { maxMillionTokens, maxMinutes } = formState;
  // A CLI rerun can start outside the desktop range. Keep that value reachable throughout editing.
  const [initialLimit] = useState(maxMillionTokens);
  const { testers, budgetUsd } = input;
  return (
    <FormSection title="Limits" gap={12}>
      <Slider
        name={`Testers (1–${MAX_TESTERS})`}
        min={1}
        max={MAX_TESTERS}
        value={testers}
        text={String(testers)}
        onChange={setTesterCount}
      />
      {budgetApplies(billing) ? (
        <Slider
          key="Budget"
          name="Budget"
          min={1}
          max={25}
          value={budgetUsd}
          step={Number.isInteger(budgetUsd) ? 1 : 'any'}
          text={formatMoney(budgetUsd)}
          onChange={(newBudget) => editForm({ budgetUsd: Number(newBudget.toFixed(2)) })}
        />
      ) : (
        <Slider
          key="Token limit"
          name="Token limit"
          min={Math.min(1, initialLimit)}
          max={Math.max(50, initialLimit)}
          step={Number.isInteger(initialLimit) ? 1 : 'any'}
          value={maxMillionTokens}
          text={maxMillionTokens + 'M'}
          onChange={(newLimit) => editForm({ maxMillionTokens: Number(newLimit.toFixed(2)) })}
        />
      )}
      <TimeLimit maxMinutes={maxMinutes} onChange={(newLimit) => editForm({ maxMinutes: newLimit })} />
    </FormSection>
  );
}

export const TimeLimit = ({ maxMinutes, onChange }: { maxMinutes: number; onChange: (maxMinutes: number) => void }) => (
  <Slider
    name="Time limit"
    min={5}
    max={60}
    step={maxMinutes % 5 === 0 ? 5 : 'any'}
    value={maxMinutes}
    text={maxMinutes + ' min'}
    onChange={(newLimit) => onChange(Math.round(newLimit))}
  />
);

interface SliderProps {
  name: string;
  min: number;
  max: number;
  step?: number | 'any';
  value: number;
  /** The value with its unit. */
  text: string;
  onChange: (value: number) => void;
}

const Slider = ({ name, min, max, step = 1, value, text, onChange }: SliderProps) => (
  <label style={{ display: 'grid', gridTemplateColumns: '92px minmax(80px, 1fr) 78px', gap: 14, alignItems: 'center' }}>
    <span>{name}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      style={{ width: '100%', accentColor: 'var(--btn)' }}
    />
    <span className="m" style={{ textAlign: 'right' }}>
      {text}
    </span>
  </label>
);
