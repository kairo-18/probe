import { memo } from 'react';
import type { Tick } from '../lib/ticks.ts';

/** The marks of a recording strip. The parent must be positioned. */
export const Ticks = memo(function Ticks({
  ticks,
  width = 1.5,
  markBugs = false,
}: {
  ticks: Tick[];
  width?: number;
  markBugs?: boolean;
}) {
  return ticks.map((tick, index) => (
    <i
      className={tick.height === 100 && markBugs ? 'bug-mark' : undefined}
      key={index}
      style={{
        position: 'absolute',
        bottom: 0,
        left: tick.x + '%',
        width,
        height: tick.height + '%',
        background: tick.color,
      }}
    />
  ));
});
