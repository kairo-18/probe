import type { ReactNode } from 'react';
import type { FormField } from '../../lib/plan.ts';
import { form } from '../../state/form.ts';
import { useStore } from '../../state/store.ts';

/** A titled group of fields. `gap` is the space between them in pixels, when it is not the default. */
export const FormSection = ({
  title,
  field,
  gap,
  children,
}: {
  title: string;
  /** Which part of the form it is, so that a problem can point at it. */
  field?: FormField;
  gap?: number;
  children: ReactNode;
}) => {
  const problem = useStore(form, (state) => state.problem);
  // A problem with one tester's task is shown on that tester's card: the section can be taller than the window.
  const isForSection = problem?.field === field && problem?.testerIndex === undefined;
  const error = problem && isForSection ? problem.message : null;
  return (
    <fieldset className="fs" data-field={field} aria-describedby={error ? 'field-error' : undefined}>
      <legend>{title}</legend>
      <div className="fb" style={gap === undefined ? undefined : { gap }}>
        {error && (
          <div id="field-error" role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
            {error}
          </div>
        )}
        {children}
      </div>
    </fieldset>
  );
};

export const radioDotStyle = (isSelected: boolean) =>
  ({
    width: 9,
    height: 9,
    borderRadius: '50%',
    border: '1.5px solid var(--tx2)',
    background: isSelected ? 'var(--tx)' : 'transparent',
    flex: 'none',
  }) as const;
