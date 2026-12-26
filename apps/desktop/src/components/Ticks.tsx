import { memo } from 'react';
import type { Tick } from '../lib/ticks.ts';

/** The marks of a recording strip. The parent must be positioned. */
export const Ticks = memo(function Ticks({ ticks, width = 1.5 }: { ticks: Tick[]; width?: number }) {
  return ticks.map((tick, index) => (
    <i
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
