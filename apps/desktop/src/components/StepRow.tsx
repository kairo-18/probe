import { memo } from 'react';
import type { ConsoleEntry, NetworkEntry, ProbeEvent } from '@probe/contract';
import { mmss } from '../lib/format.ts';

/** One step, in the Live timeline and in the Replay list. */
export const StepRow = memo(function StepRow({ e, on, future, label, labelColor, onPick, current }: { e: ProbeEvent; on: boolean; future?: boolean; label?: string; labelColor?: string; onPick: (e: ProbeEvent) => void; current?: boolean }) {
  return (
    <button className="r" aria-current={current && on ? 'step' : undefined} aria-pressed={current ? undefined : on} onClick={() => onPick(e)} style={{ width: '100%', display: 'flex', gap: 10, padding: '5px 12px 5px 14px', borderRadius: 0, background: on ? 'var(--raise)' : 'transparent' }}>
      <span className="m" style={{ width: 32, flex: 'none', color: 'var(--tx3)', lineHeight: '19px' }}>{mmss(e.t)}</span>
      <span style={{ flex: 1, minWidth: 0, color: future ? 'var(--tx3)' : e.kind === 'obs' ? 'var(--tx2)' : 'var(--tx)', overflowWrap: 'anywhere' }}>
        {e.verb === 'observe' ? e.target : <><span style={{ color: 'var(--tx3)' }}>{e.verb}</span> <span style={{ fontWeight: 500 }}>{e.target}</span> <span className="m" style={{ color: 'var(--tx2)' }}>{e.detail}</span></>}
        {label && <span style={{ display: 'block', color: labelColor, fontSize: 12 }}>{label}</span>}
      </span>
    </button>
  );
});
export const levelColor = (l: ConsoleEntry['level']): string => (l === 'error' ? 'var(--bug)' : l === 'warn' ? 'var(--warn)' : 'var(--tx2)');
export const statusColor = (n: NetworkEntry): string => (n.status === null || n.status >= 400 ? 'var(--bug)' : 'var(--tx)');
export const statusText = (n: NetworkEntry): string => (n.status === null ? 'failed' : String(n.status));
