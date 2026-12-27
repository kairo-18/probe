import { MAX_TESTERS, type Strategy, type TesterPlan, type ViewportName } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { data } from '../../state/data-store.ts';
import {
  addCustomTester,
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

interface RosterRow {
  key: string;
  name: string;
  role: string;
  strategy: Strategy;
  viewport: ViewportName;
  signInAs: string;
  task: string;
}

/** Lets the user customize how many testers run, their names, roles, strategies, viewports and individual tasks. */
export function TesterRosterFields({
  formState,
  testers,
  count,
}: {
  formState: FormState;
  testers: TesterPlan[];
  count: number;
}) {
  const projects = useStore(data, (state) => state.projects);
  const savedUsers = signInProject(formState, projects)?.signIns ?? [];
  const rows: RosterRow[] = formState.customTesters
    ? formState.customTesters.map((draft) => ({ ...draft, key: draft.id }))
    : testers.map((plan, index) => ({
        key: `auto-${index}`,
        name: plan.name,
        role: plan.role,
        strategy: plan.strategy,
        viewport: plan.viewport,
        signInAs: plan.signInAs ?? '',
        task: plan.task ?? '',
      }));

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
            type="number"
            className="in m"
            aria-label="Number of testers"
            min={1}
            max={MAX_TESTERS}
            value={count}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed) && parsed >= 1) setTesterCount(parsed);
            }}
            style={{ width: 52, height: 28, padding: '0 6px', textAlign: 'center', background: 'var(--bg)' }}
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
        <span style={{ color: 'var(--tx3)', fontSize: 12 }}>
          Customize each tester’s name, role, and specific task.
        </span>
        <span style={{ flex: 1 }} />
        {formState.customTesters && (
          <button type="button" className="g" onClick={resetCustomTesters} style={{ fontSize: 12 }}>
            Reset to auto
          </button>
        )}
      </div>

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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <input
                type="text"
                className="in"
                aria-label={`Tester ${index + 1} name`}
                placeholder="Name"
                value={row.name}
                onChange={(event) => updateCustomTester(index, { name: event.target.value })}
                style={{ width: 108, flex: '0 0 auto', height: 28, background: 'var(--bg)' }}
              />
              <input
                type="text"
                className="in"
                aria-label={`Tester ${index + 1} role`}
                placeholder="Role (e.g. Security auditor)"
                value={row.role}
                onChange={(event) => updateCustomTester(index, { role: event.target.value })}
                style={{ flex: '1 1 140px', minWidth: 120, height: 28, background: 'var(--bg)' }}
              />
              <select
                className="in"
                aria-label={`Tester ${index + 1} strategy`}
                value={row.strategy}
                onChange={(event) => updateCustomTester(index, { strategy: event.target.value as Strategy })}
                style={{ width: 'auto', flex: '0 0 auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
              >
                {STRATEGY_OPTIONS.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                className="in"
                aria-label={`Tester ${index + 1} viewport`}
                value={row.viewport}
                onChange={(event) => updateCustomTester(index, { viewport: event.target.value as ViewportName })}
                style={{ width: 'auto', flex: '0 0 auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
              >
                {VIEWPORT_OPTIONS.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              {savedUsers.length > 0 && (
                <select
                  className="in"
                  aria-label={`Tester ${index + 1} user`}
                  value={row.signInAs}
                  onChange={(event) => updateCustomTester(index, { signInAs: event.target.value })}
                  style={{ width: 'auto', flex: '0 0 auto', height: 28, padding: '0 8px', background: 'var(--bg)' }}
                >
                  <option value="">Signed out</option>
                  {savedUsers.map((user) => (
                    <option key={user.id} value={user.name}>
                      {user.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="g"
                aria-label={`Remove ${row.name || `tester ${index + 1}`}`}
                disabled={rows.length <= 1}
                onClick={() => removeCustomTester(index)}
                style={{ width: 28, height: 28, padding: 0 }}
              >
                <Icon name="close" style={{ width: 13, height: 13 }} />
              </button>
            </div>
            <input
              type="text"
              className="in"
              aria-label={`Task for ${row.name || `tester ${index + 1}`}`}
              placeholder={`Task for ${row.name || `tester ${index + 1}`} (optional — leave blank to use shared instructions)`}
              value={row.task}
              onChange={(event) => updateCustomTester(index, { task: event.target.value })}
              style={{ height: 28, background: 'var(--bg)', fontSize: 12.5 }}
            />
          </div>
        ))}
      </div>

      <div>
        <button type="button" className="b" disabled={rows.length >= MAX_TESTERS} onClick={addCustomTester}>
          <Icon name="plus" style={{ width: 13, height: 13 }} />
          Add tester
        </button>
      </div>
    </FormSection>
  );
}
