import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessInfo, ModelInfo } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { filterModels, sortModels } from '../../lib/models.ts';
import { data } from '../../state/data-store.ts';
import { loadHarnesses } from '../../state/engine-connection.ts';
import { editForm, type FormState, selectedModel } from '../../state/form.ts';
import { showView } from '../../state/navigation.ts';
import { updateSettings } from '../../state/settings.ts';
import { useStore } from '../../state/store.ts';
import { FormSection, radioDotStyle } from './FormSection.tsx';

const NONE: never[] = [];
/** Shorter lists are easier to read than to filter. */
const MIN_MODELS_TO_FILTER = 7;

const canUse = (model: ModelInfo | undefined): model is ModelInfo => !!model && model.policy !== 'blocked';
const selectModel = (model: ModelInfo | undefined) => {
  if (canUse(model)) editForm({ modelRef: model.ref });
};

export function ModelPicker({ formState }: { formState: FormState }) {
  const { harnesses, harnessState, harnessProblem } = useStore(data, (state) => ({
    harnesses: state.harnesses,
    harnessState: state.harnessState,
    harnessProblem: state.harnessProblem,
  }));
  if (!harnesses.length && harnessState === 'loading')
    return (
      <FormSection title="Model" field="model">
        <div style={{ color: 'var(--tx2)', padding: '6px 0' }}>Looking for agent CLIs on this computer</div>
      </FormSection>
    );
  if (!harnesses.length)
    return (
      <FormSection title="Model" field="model">
        <HarnessProblem isError text={harnessProblem || 'Probe could not look for agent CLIs.'} />
      </FormSection>
    );
  if (harnesses.every((harness) => harness.status === 'not-found'))
    return (
      <FormSection title="Model" field="model">
        <HarnessProblem canLocate text={<InstallHelp />} />
      </FormSection>
    );
  return (
    <FormSection title="Model" field="model">
      <ModelChoice formState={formState} harnesses={harnesses} />
    </FormSection>
  );
}

const InstallHelp = () => (
  <>
    Testers think through OpenCode, PI, Claude Code or Codex, using the account you already have there. None was found
    on your PATH. Install one of them, or tell Probe where it is.
  </>
);

/** Why no model can be chosen, and what to do about it. */
function HarnessProblem({ text, isError, canLocate }: { text: ReactNode; isError?: boolean; canLocate?: boolean }) {
  const isChecking = useStore(data, (state) => state.harnessState === 'loading');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
      <span style={{ color: isError ? 'var(--warn)' : 'var(--tx2)' }}>{text}</span>
      <span style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="b" disabled={isChecking} onClick={() => void loadHarnesses(true)}>
          {isChecking ? 'Checking' : 'Check again'}
        </button>
        {canLocate && (
          <button type="button" className="b" onClick={() => showView('settings', { settingsTab: 'agentClis' })}>
            Open settings
          </button>
        )}
      </span>
    </div>
  );
}

function ModelChoice({ formState, harnesses }: { formState: FormState; harnesses: HarnessInfo[] }) {
  const model = selectedModel(formState);
  const firstReady = harnesses.find((harness) => harness.status === 'ready') ?? harnesses[0]!;
  const harnessId = formState.harness ?? model?.harness ?? firstReady.id;
  const harness = harnesses.find((candidate) => candidate.id === harnessId);
  const [isOpen, setOpen] = useState(!model);
  if (model && !isOpen) return <ChosenModel model={model} harnesses={harnesses} onChange={() => setOpen(true)} />;

  const hasModels = !harness || (harness.status === 'ready' && harness.models.length > 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <SegmentedControl
        label="Harness"
        value={harnessId}
        onSelect={(id) => editForm({ harness: id })}
        options={harnesses.map((option) => ({ id: option.id, label: <HarnessLabel harness={option} /> }))}
      />
      {hasModels ? (
        <ModelList models={harness?.models ?? NONE} selected={model} filter={formState.modelFilter} />
      ) : (
        <HarnessProblem
          text={harnessHelp(harness)}
          isError={harness.status === 'error'}
          canLocate={harness.status === 'not-found'}
        />
      )}
      <ChosenModel model={model} harnesses={harnesses} />
    </div>
  );
}

const HARNESS_PROBLEMS = { 'not-found': 'not found', 'signed-out': 'signed out', error: 'error' };
const HarnessLabel = ({ harness: { label, status, models } }: { harness: HarnessInfo }) => (
  <>
    {label}{' '}
    <span className="m" style={{ color: 'var(--tx3)' }}>
      {status === 'ready' ? models.length : HARNESS_PROBLEMS[status]}
    </span>
  </>
);

function harnessHelp({ id, label, status, detail }: HarnessInfo): string {
  switch (status) {
    case 'not-found':
      return label + ' was not found on your PATH. Install it, or point Probe to it in Settings.';
    case 'signed-out': {
      const signInByHarness: Record<HarnessInfo['id'], string> = {
        opencode: 'Run “opencode auth login” in a terminal',
        pi: 'Start “pi” in a terminal and use /login',
        'claude-code': 'Run “claude auth login” in a terminal',
        codex: 'Run “codex login” in a terminal',
      };
      return `${label} has no provider signed in. ${signInByHarness[id]}, then check again.`;
    }
    case 'error':
      return detail;
    case 'ready':
      return label + ' offers no models yet. Sign in to a provider there, then check again.';
  }
}

function ModelList({ models, selected, filter }: { models: ModelInfo[]; selected: ModelInfo | null; filter: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  const shownModels = useMemo(() => filterModels(sortModels(models), filter), [models, filter]);
  const selectedIndex = shownModels.findIndex((model) => model.ref === selected?.ref);
  useEffect(() => scrollToSelected(listRef.current), [models, filter]);

  const handleKeyDown = (event: KeyboardEvent) => {
    const focusedIndex = Number((document.activeElement as HTMLElement).dataset.i ?? -1);
    const isEnterAlone = event.key === 'Enter' && !event.metaKey && !event.ctrlKey;
    if (event.key === ' ' || isEnterAlone) {
      const focused = shownModels[focusedIndex];
      if (!canUse(focused)) return;
      event.preventDefault();
      selectModel(focused);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const target = focusedIndex + (event.key === 'ArrowDown' ? 1 : -1);
    const newIndex = Math.max(0, Math.min(shownModels.length - 1, target));
    listRef.current?.querySelector<HTMLElement>(`[data-i="${newIndex}"]`)?.focus();
    selectModel(shownModels[newIndex]);
  };
  return (
    <div style={{ border: '1px solid var(--line2)', borderRadius: 6, overflow: 'hidden' }}>
      {models.length >= MIN_MODELS_TO_FILTER && (
        <ModelFilter filter={filter} modelCount={models.length} listRef={listRef} />
      )}
      <div
        ref={listRef}
        role="listbox"
        aria-label="Model"
        onKeyDown={handleKeyDown}
        style={{ maxHeight: 150, overflow: 'auto', position: 'relative' }}
      >
        {shownModels.map((model, index) => (
          <ModelRow
            key={model.ref}
            model={model}
            index={index}
            isSelected={index === selectedIndex}
            isTabStop={index === Math.max(0, selectedIndex)}
          />
        ))}
        {!shownModels.length && (
          <div style={{ padding: '9px 12px', color: 'var(--tx2)' }}>No model matches. Try a provider name.</div>
        )}
      </div>
    </div>
  );
}

/** Brings the preselected model into view inside the list, without moving the page. */
function scrollToSelected(list: HTMLElement | null): void {
  const row = list?.querySelector<HTMLElement>('[aria-selected=true]');
  if (!list || !row) return;
  const isAbove = row.offsetTop < list.scrollTop;
  const isBelow = row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight;
  if (isAbove || isBelow) list.scrollTop = row.offsetTop;
}

function ModelFilter({
  filter,
  modelCount,
  listRef,
}: {
  filter: string;
  modelCount: number;
  listRef: RefObject<HTMLDivElement | null>;
}) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      listRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    }
    // Enter alone would launch the session.
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) event.preventDefault();
  };
  return (
    <input
      className="in"
      aria-label="Filter models"
      value={filter}
      onChange={(event) => editForm({ modelFilter: event.target.value })}
      placeholder={`Filter ${modelCount} models by name, provider or billing`}
      onKeyDown={handleKeyDown}
      style={{ border: 0, borderBottom: '1px solid var(--line)', borderRadius: 0 }}
    />
  );
}

interface ModelRowProps {
  model: ModelInfo;
  index: number;
  isSelected: boolean;
  /** The one row that Tab reaches; arrows move from there. */
  isTabStop: boolean;
}

function ModelRow({ model, index, isSelected, isTabStop }: ModelRowProps) {
  const isBlocked = model.policy === 'blocked';
  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-disabled={isBlocked}
      data-i={index}
      tabIndex={isTabStop ? 0 : -1}
      className={'opt' + (isSelected ? ' on' : '')}
      onClick={() => selectModel(model)}
    >
      <i aria-hidden="true" className="dim" style={radioDotStyle(isSelected)} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="dim" style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
          <b className="e" style={{ fontWeight: 600, flex: '0 1 auto' }}>
            {model.label}
          </b>
          <span className="m e" style={{ flex: 1, color: 'var(--tx3)' }}>
            {model.providerId}
          </span>
          <span className="e" style={{ fontSize: 12, color: 'var(--tx2)', flex: 'none', maxWidth: '55%' }}>
            {model.billingLabel}
          </span>
        </span>
        {model.policy !== 'ok' && model.policyNote && (
          <span style={{ display: 'block', fontSize: 12, color: isBlocked ? 'var(--tx2)' : 'var(--warn)' }}>
            {model.policyNote}
          </span>
        )}
      </span>
    </div>
  );
}

interface ChosenModelProps {
  model: ModelInfo | null;
  harnesses: HarnessInfo[];
  /** Offered while the list is closed. */
  onChange?: () => void;
}

/** Most sessions use the same model, so this line is all there is until the user wants another. */
function ChosenModel({ model, harnesses, onChange }: ChosenModelProps) {
  const defaultModelRef = useStore(data, (state) => state.settings.modelRef);
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '4px 12px',
        alignItems: 'center',
        minHeight: 28,
        color: 'var(--tx2)',
      }}
    >
      <span>
        {model ? (
          <>
            Testers use <b style={{ fontWeight: 600, color: 'var(--tx)' }}>{model.label}</b> through{' '}
            {harnesses.find((harness) => harness.id === model.harness)?.label}. {model.billingLabel}.
          </>
        ) : (
          'No model is chosen. Models that are billed per use are never chosen for you.'
        )}
      </span>
      {model && (
        <span style={{ flexBasis: '100%', fontSize: 12, color: 'var(--tx3)' }}>
          The model decides what testers notice and try. The harness runs the model on your computer and connects it to
          Probe; its provider and account affect available models, speed and cost.
        </span>
      )}
      {model && model.ref !== defaultModelRef && (
        <button
          type="button"
          className="g"
          style={{ height: 24, fontSize: 12 }}
          onClick={() => updateSettings({ modelRef: model.ref, harness: model.harness })}
        >
          Make it the default
        </button>
      )}
      {onChange && (
        <button type="button" className="b" style={{ marginLeft: 'auto' }} onClick={onChange}>
          Change model
        </button>
      )}
    </div>
  );
}
