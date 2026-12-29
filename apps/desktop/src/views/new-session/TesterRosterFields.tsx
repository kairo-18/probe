import { useEffect, useState } from 'react';
import { MAX_TESTERS, type Strategy, type TesterPlan, type ViewportName } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { data } from '../../state/data-store.ts';
import {
  addCustomTester,
  autoRowKey,
  editForm,
  type FormState,
  removeCustomTester,
  resetCustomTesters,
  setTesterCount,
  signInProject,
  updateCustomTester,
} from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { FormSection } from './FormSection.tsx';

const STRATEGY_OPTIONS: { id: Strategy; label: string }[] = [
  { id: 'exploratory', label: 'Exploratory' },
  { id: 'functional', label: 'Functional' },
  { id: 'edge-cases', label: 'Edge cases' },
  { id: 'responsive', label: 'Responsive' },
];

const VIEWPORT_OPTIONS: { id: ViewportName; label: string }[] = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'phone', label: 'Phone' },
];

const FIELD_LABEL_STYLE = { fontSize: 11, color: 'var(--tx3)', lineHeight: 1.2 } as const;

interface RosterRow {
  key: string;
  name: string;
  role: string;
  strategy: Strategy;
  viewport: ViewportName;
  signInAs: string;
  task: string;
}

/** Lets the user choose how many testers run, and expand to customize names, roles, strategies, viewports and tasks. */
export function TesterRosterFields({
  formState,
  testers,
  count,
  hasViewports,
}: {
  formState: FormState;
  testers: TesterPlan[];
  count: number;
  /** False for a desktop app, whose windows have one size. */
  hasViewports: boolean;
}) {
  const projects = useStore(data, (state) => state.projects);
  const savedUsers = signInProject(formState, projects)?.signIns ?? [];
  const [countText, setCountText] = useState(String(count));
  useEffect(() => setCountText(String(count)), [count]);

  const commitCount = () => {
    const parsed = Number(countText.trim());
    if (Number.isFinite(parsed) && parsed >= 1) {
      const clamped = Math.max(1, Math.min(MAX_TESTERS, Math.round(parsed)));
      setTesterCount(clamped);
      setCountText(String(clamped));
    } else {
      setCountText(String(count));
    }
  };

  const rows: RosterRow[] = formState.customTesters
    ? formState.customTesters.map((draft) => ({ ...draft, key: draft.id }))
    : testers.map((plan, index) => ({
        key: autoRowKey(index),
        name: plan.name,
        role: plan.role,
        strategy: plan.strategy,
        viewport: plan.viewport,
        signInAs: plan.signInAs ?? '',
        task: plan.task ?? '',
      }));

  const isExpanded = formState.isRosterExpanded;
  const taskProblem = formState.problem?.field === 'testers' ? formState.problem : null;
  const isCustom = !!formState.customTesters;

  const focusTesterName = (index: number | null) => {
    if (index === null) return;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-tester-name="${index}"]`)?.focus();
    });
  };

  return (
    <FormSection title="Testers" field="testers" gap={10}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="b"
            aria-label="Fewer testers"
            disabled={count <= 1}
            onClick={() => setTesterCount(count - 1)}
            style={{ width: 28, padding: 0 }}
          >
            <Icon name="minus" style={{ width: 13, height: 13 }} />
          </button>
          <input
            type="text"
            inputMode="numeric"
            className="in m"
            aria-label="Number of testers"
            value={countText}
            onChange={(event) => setCountText(event.target.value.replace(/[^\d]/g, '').slice(0, 2))}
            onBlur={commitCount}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              commitCount();
            }}
            style={{ width: 46, height: 28, padding: '0 6px', textAlign: 'center', background: 'var(--bg)' }}
          />
          <button
            type="button"
            className="b"
            aria-label="More testers"
            disabled={count >= MAX_TESTERS}
            onClick={() => setTesterCount(count + 1)}
            style={{ width: 28, padding: 0 }}
          >
            <Icon name="plus" style={{ width: 13, height: 13 }} />
          </button>
        </div>
        <button
          type="button"
          className={'b' + (isExpanded ? ' on' : '')}
          aria-expanded={isExpanded}
          onClick={() => editForm({ isRosterExpanded: !isExpanded })}
        >
          {isExpanded ? 'Hide tester details' : isCustom ? 'Edit custom testers' : 'Customize testers'}
        </button>
        {!isExpanded && (
          <span style={{ color: 'var(--tx3)', fontSize: 12 }}>
            {isCustom
              ? 'Custom names, roles or tasks active.'
              : hasViewports
                ? 'Auto-assigned from strategies and viewports.'
                : 'Auto-assigned from strategies.'}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {isCustom && (
          <button type="button" className="g" onClick={resetCustomTesters} style={{ fontSize: 12 }}>
            Restore automatic assignments
          </button>
        )}
      </div>

      {isExpanded && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rows.map((row, index) => (
              <div
                key={row.key}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 6,
                  background: 'var(--side)',
                  padding: '9px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'flex-end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3, width: 108, flex: '0 0 auto' }}>
                    <span style={FIELD_LABEL_STYLE}>Name</span>
                    <input
                      type="text"
                      className="in"
                      data-tester-name={index}
                      aria-label={`Tester ${index + 1} name`}
                      placeholder="Name"
                      maxLength={60}
                      value={row.name}
                      onChange={(event) => updateCustomTester(index, { name: event.target.value })}
                      style={{ height: 28, background: 'var(--bg)' }}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 140px', minWidth: 120 }}>
                    <span style={FIELD_LABEL_STYLE}>Role</span>
                    <input
                      type="text"
                      className="in"
                      aria-label={`Tester ${index + 1} role`}
                      placeholder="Role (e.g. Security auditor)"
                      maxLength={60}
                      value={row.role}
                      onChange={(event) => updateCustomTester(index, { role: event.target.value })}
                      style={{ height: 28, background: 'var(--bg)' }}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '0 0 auto' }}>
                    <span style={FIELD_LABEL_STYLE}>Strategy</span>
                    <select
                      className="in"
                      aria-label={`Tester ${index + 1} strategy`}
                      value={row.strategy}
                      onChange={(event) => updateCustomTester(index, { strategy: event.target.value as Strategy })}
                      style={{ width: 'auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
                    >
                      {STRATEGY_OPTIONS.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {hasViewports && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '0 0 auto' }}>
                      <span style={FIELD_LABEL_STYLE}>Viewport</span>
                      <select
                        className="in"
                        aria-label={`Tester ${index + 1} viewport`}
                        value={row.viewport}
                        onChange={(event) =>
                          updateCustomTester(index, { viewport: event.target.value as ViewportName })
                        }
                        style={{ width: 'auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
                      >
                        {VIEWPORT_OPTIONS.map(({ id, label }) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {savedUsers.length > 0 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '0 0 auto' }}>
                      <span style={FIELD_LABEL_STYLE}>User</span>
                      <select
                        className="in"
                        aria-label={`Tester ${index + 1} user`}
                        value={savedUsers.some((user) => user.name === row.signInAs) ? row.signInAs : ''}
                        onChange={(event) => updateCustomTester(index, { signInAs: event.target.value })}
                        style={{ width: 'auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
                      >
                        <option value="">Signed out</option>
                        {savedUsers.map((user) => (
                          <option key={user.id} value={user.name}>
                            {user.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    className="g"
                    aria-label={`Remove ${row.name || `tester ${index + 1}`}`}
                    title={`Remove ${row.name || `tester ${index + 1}`}`}
                    disabled={rows.length <= 1}
                    onClick={() => focusTesterName(removeCustomTester(index))}
                    style={{ width: 28, height: 28, padding: 0 }}
                  >
                    <Icon name="close" style={{ width: 13, height: 13 }} />
                  </button>
                </div>
                <textarea
                  className="in"
                  rows={row.task.includes('\n') || row.task.length > 90 ? 2 : 1}
                  maxLength={4000}
                  data-tester-task={index}
                  aria-invalid={taskProblem?.testerIndex === index}
                  aria-describedby={taskProblem?.testerIndex === index ? 'tester-task-error' : undefined}
                  aria-label={`Task for ${row.name || `tester ${index + 1}`}`}
                  placeholder={`Additional task for ${row.name || `tester ${index + 1}`} (added to shared instructions)`}
                  value={row.task}
                  onChange={(event) => updateCustomTester(index, { task: event.target.value })}
                  style={{
                    height: 'auto',
                    minHeight: 28,
                    padding: '5px 10px',
                    resize: 'vertical',
                    lineHeight: 1.4,
                    background: 'var(--bg)',
                    fontSize: 12.5,
                    display: 'block',
                  }}
                />
                {taskProblem?.testerIndex === index && (
                  <div id="tester-task-error" role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
                    {taskProblem.message}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div>
            <button
              type="button"
              className="b"
              disabled={rows.length >= MAX_TESTERS}
              onClick={() => focusTesterName(addCustomTester())}
            >
              <Icon name="plus" style={{ width: 13, height: 13 }} />
              Add tester
            </button>
          </div>
        </>
      )}
    </FormSection>
  );
}
