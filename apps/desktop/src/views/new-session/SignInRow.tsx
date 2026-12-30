import type { ReactNode } from 'react';

/** One line of a list of users: who, and what can be done. */
export const Row = ({ text, control, children }: { text: ReactNode; control?: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
    {control}
    <span style={{ flex: '1 1 240px', color: 'var(--tx2)' }}>{text}</span>
    <span style={{ display: 'flex', gap: 8 }}>{children}</span>
  </div>
);

export const Action = (props: {
  onClick: () => Promise<void>;
  isDisabled?: boolean;
  /** When the text alone does not say to which user it belongs. */
  label?: string;
  children: ReactNode;
}) => (
  <button
    type="button"
    className="b"
    aria-label={props.label}
    disabled={props.isDisabled}
    onClick={() => void props.onClick()}
  >
    {props.children}
  </button>
);
