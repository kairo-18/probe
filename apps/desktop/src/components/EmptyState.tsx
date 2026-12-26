import type { ReactNode } from 'react';

/** Small centred text for states with nothing to show yet. */
export function EmptyState({
  title,
  children,
  action,
  isWarning,
}: {
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  isWarning?: boolean;
}) {
  return (
    <div
      role={isWarning ? 'alert' : undefined}
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: 24,
        textAlign: 'center',
      }}
    >
      {title && <div style={{ fontWeight: 600, color: isWarning ? 'var(--warn)' : undefined }}>{title}</div>}
      {children && <div style={{ color: 'var(--tx2)', maxWidth: 420, overflowWrap: 'anywhere' }}>{children}</div>}
      {action && <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>{action}</div>}
    </div>
  );
}
