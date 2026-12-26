import type { ReactNode } from 'react';

export interface SegmentOption<T> {
  id: T;
  label: ReactNode;
  disabled?: boolean;
}

interface SegmentedControlProps<T> {
  options: ReadonlyArray<SegmentOption<T>>;
  /** An array when several can be chosen. */
  value: T | readonly T[];
  onSelect: (id: T) => void;
  height?: number;
  padding?: string;
  label?: string;
  monospace?: boolean;
  /** Keeps the buttons on one line in a narrow panel. */
  noWrap?: boolean;
}

/** A row of buttons of which one, or several, are on. */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onSelect,
  height = 28,
  padding = '0 6px',
  label,
  monospace,
  noWrap,
}: SegmentedControlProps<T>) {
  const isSelected = (id: T) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <div className="seg" role="group" aria-label={label} style={noWrap ? { flexWrap: 'nowrap' } : undefined}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={'g' + (monospace ? ' m' : '') + (isSelected(option.id) ? ' on' : '')}
          aria-pressed={isSelected(option.id)}
          disabled={option.disabled}
          onClick={() => onSelect(option.id)}
          style={{ height, padding }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ isOn, label, onToggle }: { isOn: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      onClick={onToggle}
      style={{
        width: 34,
        height: 20,
        borderRadius: 10,
        background: isOn ? 'var(--btn)' : 'transparent',
        border: '1px solid ' + (isOn ? 'var(--btn)' : 'var(--tx3)'),
        position: 'relative',
      }}
    >
      <i
        style={{
          position: 'absolute',
          top: 3,
          left: isOn ? 17 : 3,
          width: 12,
          height: 12,
          borderRadius: '50%',
          background: isOn ? 'var(--btx)' : 'var(--tx2)',
        }}
      />
    </button>
  );
}
