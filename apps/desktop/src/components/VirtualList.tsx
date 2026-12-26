import type { CSSProperties, ReactNode } from 'react';
import { useVirtualRows, type VirtualRowsOptions } from './useVirtualRows.ts';

interface VirtualListProps<Row> extends VirtualRowsOptions<Row> {
  renderRow: (row: Row, index: number) => ReactNode;
  style?: CSSProperties;
  /** Shown after the rows. */
  children?: ReactNode;
}

/** A scrolling list that stays fast with thousands of rows. */
export function VirtualList<Row>({ renderRow, style, children, ...options }: VirtualListProps<Row>) {
  const { rows, keyOf } = options;
  const { containerRef, first, end, heightBefore, heightAfter } = useVirtualRows(options);
  return (
    <div ref={containerRef} className="vl" style={{ minHeight: 0, ...style }}>
      <div style={{ height: heightBefore }} />
      {rows.slice(first, end).map((row, offset) => {
        const index = first + offset;
        return (
          <div key={keyOf(row)} data-vi={index}>
            {renderRow(row, index)}
          </div>
        );
      })}
      <div style={{ height: heightAfter }} />
      {children}
    </div>
  );
}
