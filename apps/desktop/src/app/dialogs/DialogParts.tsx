import type { ReactNode } from 'react';

export const DIALOG_STYLE = {
  maxHeight: '100%',
  overflow: 'auto',
  padding: '18px 20px 20px',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
} as const;

export const DialogTitle = ({ children }: { children: ReactNode }) => (
  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{children}</h2>
);

/** The buttons, with a hint or a less important action on the left. */
export const DialogFooter = ({ hint, children }: { hint: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
    <span style={{ flex: hint ? '1 1 200px' : '1 1 0', color: 'var(--tx2)', fontSize: 12.5 }}>{hint}</span>
    {children}
  </div>
);
