import type { ReactNode } from 'react';

/** A titled group of fields. `gap` is the space between them in pixels, when it is not the default. */
export const FormSection = ({ title, gap, children }: { title: string; gap?: number; children: ReactNode }) => (
  <fieldset className="fs">
    <legend>{title}</legend>
    <div className="fb" style={gap === undefined ? undefined : { gap }}>
      {children}
    </div>
  </fieldset>
);

export const radioDotStyle = (isSelected: boolean) =>
  ({
    width: 9,
    height: 9,
    borderRadius: '50%',
    border: '1.5px solid var(--tx2)',
    background: isSelected ? 'var(--tx)' : 'transparent',
    flex: 'none',
  }) as const;
