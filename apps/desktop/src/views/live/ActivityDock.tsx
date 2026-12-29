import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ConsoleEntry, NetworkEntry, Tester } from '@probe/contract';
import { Resizer } from '../../components/Resizer.tsx';
import { useTabs } from '../../components/useTabs.ts';
import { useVirtualRows } from '../../components/useVirtualRows.ts';
import { VirtualList } from '../../components/VirtualList.tsx';
import { consoleLevelColor, formatClock, requestStatusColor, requestStatusText } from '../../lib/format.ts';
import { useStore } from '../../state/store.ts';
import { PANEL_LIMITS, ui } from '../../state/ui.ts';

const ROW_HEIGHT = 26;
const MIN_STAGE_HEIGHT = 160;
const TAB_IDS = ['console', 'network'] as const;
const NETWORK_COLUMNS = [
  { name: 'Time', width: '8%' },
  { name: 'Method', width: '10%' },
  { name: 'Path', width: '50%' },
  { name: 'Status', width: '10%' },
  { name: 'Type', width: '12%' },
  { name: 'Duration', width: '10%' },
];

interface ActivityDockProps {
  tester: Tester;
  consoleEntries: ConsoleEntry[];
  requests: NetworkEntry[];
  /** Hides what happened after this step. null = follow live. */
  upToStep: number | null;
}

/** Console and network of the selected tester's browser, below the stage. */
export function ActivityDock({ tester, consoleEntries, requests, upToStep }: ActivityDockProps) {
  const dock = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState(PANEL_LIMITS.dockHeight.max);
  // The toolbar and run summary wrap independently of the window height.
  useLayoutEffect(() => {
    const area = dock.current!.parentElement!;
    const measure = () => {
      const available = area.clientHeight - MIN_STAGE_HEIGHT - 1;
      setMaxHeight(Math.max(PANEL_LIMITS.dockHeight.min, available));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  const height = useStore(ui, (state) => state.dockHeight);
  const selectedTab = useStore(ui, (state) => state.dockTab);
  const tabs = useTabs(TAB_IDS, selectedTab, (dockTab) => ui.set({ dockTab }), 'dock');
  const visibleEntries = useEntriesUpTo(consoleEntries, upToStep);
  const visibleRequests = useEntriesUpTo(requests, upToStep);
  const hasErrors = useMemo(() => visibleEntries.some((entry) => entry.level === 'error'), [visibleEntries]);

  const isFollowing = upToStep === null;
  const listProps = { follow: isFollowing, resetKey: tester.id + isFollowing };
  const tabLabels = {
    console: { name: 'Console', count: visibleEntries.length, color: hasErrors ? 'var(--bug)' : 'var(--tx3)' },
    network: { name: 'Network', count: visibleRequests.length, color: 'var(--tx3)' },
  };
  return (
    <>
      <Resizer size="dockHeight" label="Resize bottom panel" maxSize={maxHeight} />
      <div
        ref={dock}
        style={{
          height,
          maxHeight,
          flex: 'none',
          borderTop: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '5px 8px', flex: 'none' }}>
          <div {...tabs.list} aria-label="Inspection" style={{ display: 'flex', gap: 2 }}>
            {TAB_IDS.map((id) => (
              <button
                key={id}
                {...tabs.tab(id)}
                className={'g' + (selectedTab === id ? ' on' : '')}
                style={{ height: 24, padding: '0 9px' }}
              >
                {tabLabels[id].name}
                <span className="m" style={{ color: tabLabels[id].color }}>
                  {tabLabels[id].count}
                </span>
              </button>
            ))}
          </div>
          <span style={{ flex: 1 }} />
          <span className="e" style={{ fontSize: 12, color: 'var(--tx3)', paddingRight: 6 }}>
            {tester.name}'s browser
          </span>
        </div>
        <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {selectedTab === 'console' ? (
            <ConsoleList entries={visibleEntries} {...listProps} />
          ) : (
            <NetworkTable requests={visibleRequests} {...listProps} />
          )}
        </div>
      </div>
    </>
  );
}

const useEntriesUpTo = <T extends { k: number }>(entries: T[], step: number | null) =>
  useMemo(() => (step === null ? entries : entries.filter((entry) => entry.k <= step)), [entries, step]);
const idOf = (entry: { id: string }) => entry.id;

function ConsoleList({ entries, follow, resetKey }: { entries: ConsoleEntry[]; follow: boolean; resetKey: string }) {
  return (
    <VirtualList
      rows={entries}
      keyOf={idOf}
      renderRow={(entry) => <ConsoleRow entry={entry} />}
      estimatedHeight={ROW_HEIGHT}
      follow={follow}
      resetKey={resetKey}
      style={{ flex: 1 }}
    >
      {!entries.length && <EmptyText>Nothing in the console yet.</EmptyText>}
    </VirtualList>
  );
}

const ConsoleRow = memo(function ConsoleRow({ entry }: { entry: ConsoleEntry }) {
  return (
    <div
      className="m"
      style={{
        display: 'flex',
        gap: 14,
        padding: '4px 14px',
        borderBottom: '1px solid var(--line)',
        color: consoleLevelColor(entry.level),
      }}
    >
      <span style={{ color: 'var(--tx3)', width: 36, flex: 'none' }}>{formatClock(entry.t)}</span>
      <span style={{ width: 38, flex: 'none' }}>{entry.level}</span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{entry.message}</span>
      <span className="e" title={entry.source} style={{ color: 'var(--tx3)', maxWidth: '35%' }}>
        {entry.source}
      </span>
    </div>
  );
});

function NetworkTable({ requests, follow, resetKey }: { requests: NetworkEntry[]; follow: boolean; resetKey: string }) {
  const { containerRef, first, end, heightBefore, heightAfter } = useVirtualRows({
    rows: requests,
    keyOf: idOf,
    estimatedHeight: ROW_HEIGHT,
    follow,
    resetKey,
  });
  return (
    <div ref={containerRef} className="vl" style={{ flex: 1, minHeight: 0 }}>
      <table className="m">
        <thead>
          <tr>
            {NETWORK_COLUMNS.map(({ name, width }) => (
              <th key={name} scope="col" style={{ width }}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <SpacerRow height={heightBefore} />
          {requests.slice(first, end).map((request, offset) => (
            <NetworkRow key={request.id} request={request} index={first + offset} />
          ))}
          <SpacerRow height={heightAfter} />
        </tbody>
      </table>
      {!requests.length && <EmptyText>No requests yet.</EmptyText>}
    </div>
  );
}

const NetworkRow = memo(function NetworkRow({ request, index }: { request: NetworkEntry; index: number }) {
  return (
    <tr data-vi={index}>
      <td style={{ color: 'var(--tx3)' }}>{formatClock(request.t)}</td>
      <td>{request.method}</td>
      <td className="e" title={request.url} style={{ maxWidth: 0 }}>
        {request.path}
      </td>
      <td style={{ color: requestStatusColor(request) }}>{requestStatusText(request)}</td>
      <td style={{ color: 'var(--tx3)' }}>{request.type}</td>
      <td>{request.durationMs} ms</td>
    </tr>
  );
});

/** Stands in for the rows that are not rendered. */
const SpacerRow = ({ height }: { height: number }) =>
  height > 0 && (
    <tr aria-hidden="true">
      <td colSpan={NETWORK_COLUMNS.length} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );

const EmptyText = ({ children }: { children: string }) => (
  <div style={{ padding: '6px 14px', color: 'var(--tx3)', fontSize: 12 }}>{children}</div>
);
