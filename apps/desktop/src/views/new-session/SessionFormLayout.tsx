import { type FormEvent, type ReactNode, useEffect } from 'react';
import type { FormProblem } from '../../lib/plan.ts';
import { launchFromForm } from '../../state/new-session.ts';
import { PlatformField } from './PlatformField.tsx';

/** The fields on the left and what will run on the right, or below when there is no room. */
export function SessionFormLayout({
  problem,
  plan,
  children,
}: {
  problem: FormProblem | null;
  plan: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => pointAt(problem), [problem]);
  return (
    <form
      className="ask"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void launchFromForm();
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
          <a
            className="b"
            href="#launch-session"
            style={{
              alignSelf: 'flex-start',
              height: 26,
              padding: '3px 8px',
              color: 'var(--tx2)',
              textDecoration: 'none',
            }}
          >
            Skip to launch
          </a>
          <PlatformField />
          {children}
        </div>
      </div>
      {plan}
    </form>
  );
}

/** Brings the section that has to be corrected into view, with the focus in it. */
function pointAt(problem: FormProblem | null): void {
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
