import { memo, useEffect, useRef } from 'react';
import type { Finding } from '@probe/contract';
import { sentToText, SEVERITY_COLOR, SEVERITY_HEIGHT } from '../../lib/format.ts';
import { ui } from '../../state/ui.ts';
import { isGoodNews } from './Verdict.tsx';

export const FindingRow = memo(function FindingRow({ finding, isSelected }: { finding: Finding; isSelected: boolean }) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const color = SEVERITY_COLOR[finding.severity];
  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isSelected]);
  return (
    <button
      ref={rowRef}
      className={'r' + (isSelected ? ' on' : '')}
      aria-current={isSelected || undefined}
      onClick={() => ui.set({ selectedFindingId: finding.id })}
      style={{
        display: 'flex',
        gap: 11,
        width: '100%',
        padding: '10px 14px 11px',
        borderRadius: 0,
        borderBottom: '1px solid var(--line)',
      }}
    >
      <i
        aria-hidden="true"
        style={{
          width: 2,
          alignSelf: 'flex-end',
          height: SEVERITY_HEIGHT[finding.severity],
          background: color,
          flex: 'none',
        }}
      />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'flex', gap: 8, fontSize: 12 }}>
          <span style={{ color, fontWeight: 500 }}>{finding.severity}</span>
          <span className={isGoodNews(finding) ? 'verified' : ''} style={{ flex: 1 }}>
            {finding.verification}
          </span>
          <span style={{ color: 'var(--tx2)' }}>{finding.triage === 'accepted' ? sentToText(finding) : ''}</span>
        </span>
        <span style={{ display: 'block', fontWeight: 600, margin: '2px 0', overflowWrap: 'anywhere' }}>
          {finding.title}
        </span>
        <span className="m" style={{ color: 'var(--tx3)', overflowWrap: 'anywhere' }}>
          {finding.path}
        </span>
      </span>
    </button>
  );
});
