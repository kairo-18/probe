import type { Tester } from '@probe/contract';
import { formatSize, testerRole } from '../lib/format.ts';
import { DEFAULT_ROLES } from '../lib/plan.ts';

/** Compact, keyboard-accessible disclosure showing full role and task when a tester was customized. */
export function TesterDetailsBar({ tester }: { tester: Tester }) {
  const hasCustomRole = tester.role.trim() !== DEFAULT_ROLES[tester.strategy];
  if (!tester.task && !hasCustomRole) return null;
  return (
    <details
      style={{
        flex: 'none',
        borderBottom: '1px solid var(--line)',
        background: 'var(--side)',
        padding: '6px 14px',
        fontSize: 12,
      }}
    >
      <summary style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, listStyle: 'none' }}>
        <span style={{ color: 'var(--tx3)', flex: 'none' }}>Tester details</span>
        <span style={{ color: 'var(--tx)', fontWeight: 600, flex: 'none' }}>{tester.name}</span>
        <span style={{ color: 'var(--tx2)', flex: 'none' }}>· {testerRole(tester)}</span>
        {tester.task && (
          <span className="e" style={{ color: 'var(--tx3)', flex: 1 }}>
            — {tester.task}
          </span>
        )}
      </summary>
      <div
        style={{
          marginTop: 8,
          paddingTop: 8,
          borderTop: '1px solid var(--line)',
          display: 'grid',
          gap: 6,
          color: 'var(--tx2)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
          <span>
            <b style={{ color: 'var(--tx)', fontWeight: 600 }}>Role:</b> {tester.role}
          </span>
          <span>
            <b style={{ color: 'var(--tx)', fontWeight: 600 }}>Strategy:</b> {tester.strategy}
          </span>
          <span>
            <b style={{ color: 'var(--tx)', fontWeight: 600 }}>Viewport:</b> {tester.viewport} (
            {formatSize(tester.w, tester.h)})
          </span>
          {tester.signInAs && (
            <span>
              <b style={{ color: 'var(--tx)', fontWeight: 600 }}>User:</b> {tester.signInAs}
            </span>
          )}
        </div>
        {tester.task && (
          <div style={{ color: 'var(--tx)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            <b style={{ fontWeight: 600 }}>Task:</b> {tester.task}
          </div>
        )}
      </div>
    </details>
  );
}
