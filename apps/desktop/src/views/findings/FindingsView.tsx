import { useMemo } from 'react';
import type { SessionSummary } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { bySeverity, countFindings, filterFindings, type FindingFilter, isActive } from '../../lib/select.ts';
import { data } from '../../state/data-store.ts';
import { exportAll } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { FindingDetail } from './FindingDetail.tsx';
import { FindingRow } from './FindingRow.tsx';
import { SessionReview } from './SessionReview.tsx';

const FILTERS: { id: FindingFilter; name: string }[] = [
  { id: 'open', name: 'Open' },
  { id: 'accepted', name: 'Accepted' },
  { id: 'dismissed', name: 'Dismissed' },
];

export function FindingsView({ session }: { session: SessionSummary }) {
  const findings = useStore(data, (state) => state.details[session.id]!.findings);
  const filter = useStore(ui, (state) => state.findingFilter);
  const selectedId = useStore(ui, (state) => state.selectedFindingId);
  const allFindings = useMemo(() => bySeverity(findings), [findings]);
  const shownFindings = filterFindings(allFindings, filter);
  const selected = shownFindings.find((finding) => finding.id === selectedId) ?? shownFindings[0];
  const counts = countFindings(allFindings);
  const reviewNotes = isActive(session) ? [] : (session.review ?? []);

  const emptyText = () => {
    if (allFindings.length) return filter === 'open' ? 'Every bug has been reviewed.' : 'Nothing here yet.';
    if (isActive(session)) return 'No bugs found yet. They appear here as soon as testers report them.';
    if (reviewNotes.length) return 'No bugs found, but this run had gaps.';
    return 'No bugs found. The recording and the map show what was tested.';
  };
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexWrap: 'wrap', overflow: 'auto' }}>
      <section
        aria-label="Bugs"
        style={{
          flex: '1 1 300px',
          maxWidth: '100%',
          borderRight: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          maxHeight: '100%',
        }}
      >
        <div
          style={{
            height: 44,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            padding: '0 8px',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <SegmentedControl
            label="Filter"
            noWrap
            height={26}
            padding="0 8px"
            value={filter}
            onSelect={(findingFilter) => ui.set({ findingFilter })}
            options={FILTERS.map(({ id, name }) => ({
              id,
              label: (
                <>
                  {name}{' '}
                  <span className="m" style={{ color: 'var(--tx3)' }}>
                    {counts[id]}
                  </span>
                </>
              ),
            }))}
          />
          <span style={{ flex: 1 }} />
          <button className="b" onClick={exportAll} style={{ height: 26 }}>
            Export all
          </button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
          {shownFindings.map((finding) => (
            <FindingRow key={finding.id} finding={finding} isSelected={finding === selected} />
          ))}
          {!shownFindings.length && <div style={{ padding: '18px 14px', color: 'var(--tx2)' }}>{emptyText()}</div>}
          {reviewNotes.length > 0 && <SessionReview notes={reviewNotes} />}
        </div>
      </section>
      {selected && <FindingDetail finding={selected} />}
    </div>
  );
}
