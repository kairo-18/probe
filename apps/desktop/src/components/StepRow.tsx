import { memo } from 'react';
import type { ProbeEvent } from '@probe/contract';
import { formatClock } from '../lib/format.ts';

/** One step, in the Live timeline and in the Replay list. */
export const StepRow = memo(function StepRow({
  step,
  isSelected,
  isUpcoming,
  isPlaybackList,
  label,
  labelColor,
  onSelect,
}: {
  step: ProbeEvent;
  isSelected: boolean;
  /** Not reached by the playhead yet. */
  isUpcoming?: boolean;
  /** The selected row is the current position in a recording, not a choice that can be undone. */
  isPlaybackList?: boolean;
  label?: string;
  labelColor?: string;
  onSelect: (step: ProbeEvent) => void;
}) {
  const textColor = step.kind === 'obs' ? 'var(--tx2)' : 'var(--tx)';
  return (
    <button
      className="r"
      aria-current={isPlaybackList && isSelected ? 'step' : undefined}
      aria-pressed={isPlaybackList ? undefined : isSelected}
      onClick={() => onSelect(step)}
      style={{
        width: '100%',
        display: 'flex',
        gap: 10,
        padding: '5px 12px 5px 14px',
        borderRadius: 0,
        background: isSelected ? 'var(--raise)' : 'transparent',
      }}
    >
      <span className="m" style={{ width: 32, flex: 'none', color: 'var(--tx3)', lineHeight: '19px' }}>
        {formatClock(step.t)}
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          color: isUpcoming ? 'var(--tx3)' : textColor,
          overflowWrap: 'anywhere',
        }}
      >
        {step.verb === 'observe' ? (
          step.target
        ) : (
          <>
            <span style={{ color: 'var(--tx3)' }}>{step.verb}</span>{' '}
            <span style={{ fontWeight: 500 }}>{step.target}</span>{' '}
            <span className="m" style={{ color: 'var(--tx2)' }}>
              {step.detail}
            </span>
          </>
        )}
        {label && <span style={{ display: 'block', color: labelColor, fontSize: 12 }}>{label}</span>}
      </span>
    </button>
  );
});
