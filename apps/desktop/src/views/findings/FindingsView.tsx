import type { SessionSummary } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { followsWrittenSteps, isAndroidSession } from '../../lib/android.ts';
import { plural } from '../../lib/format.ts';
import { runOutcome } from '../../lib/run-outcome.ts';
import { countFindings, type FindingFilter, isActive } from '../../lib/select.ts';
import { prepareRetry } from '../../state/new-session.ts';
import { showView } from '../../state/navigation.ts';
import { isCompactFindings, visibleFindings } from '../../state/selection.ts';
import { data } from '../../state/data-store.ts';
import { exportAll } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { ContactedSites } from './ContactedSites.tsx';
import { FindingDetail } from './FindingDetail.tsx';
import { FindingRow } from './FindingRow.tsx';
import { SessionReview } from './SessionReview.tsx';

const FILTERS: { id: FindingFilter; name: string }[] = [
  { id: 'open', name: 'Open' },
  { id: 'accepted', name: 'Accepted' },
  { id: 'dismissed', name: 'Dismissed' },
];

/** A run that did not get to its check says nothing about the app. */
function noAndroidBugsText(session: SessionSummary): string {
  if (session.endReason !== 'completed') return 'This run ended early, so it does not show whether the app works.';
  return followsWrittenSteps(session)
    ? 'The check passed: the screen showed the expected text.'
    : 'No bugs found. The recording shows what was tested.';
}

export function FindingsView({ session }: { session: SessionSummary }) {
  const isAndroid = isAndroidSession(session);
  const allFindings = useStore(data, (state) => state.details[session.id]!.findings);
  const filter = useStore(ui, (state) => state.findingFilter);
  const selectedId = useStore(ui, (state) => state.selectedFindingId);
  const verification = useStore(ui, (state) => state.verificationFilter);
  const narrow = useStore(ui, isCompactFindings);
  const shownFindings = visibleFindings();
  const selected =
    shownFindings.find((finding) => finding.id === selectedId) ?? (narrow ? undefined : shownFindings[0]);
  const counts = countFindings(allFindings.filter((finding) => !verification || finding.verification === verification));
  const reviewNotes = isActive(session) ? [] : (session.review ?? []);

  const { title: outcome, color } = runOutcome(session);
  const detailOnly = narrow && selected;
  const emptyText = () => {
    if (verification) return 'No matching findings.';
    if (allFindings.length) return filter === 'open' ? 'Every bug has been reviewed.' : 'Nothing here yet.';
    if (isActive(session)) return 'No bugs found yet. They appear here as soon as testers report them.';
    if (reviewNotes.length) return 'No bugs found, but this run had gaps.';
    if (isAndroid) return noAndroidBugsText(session);
    return 'No bugs found. The recording and the map show what was tested.';
  };
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexWrap: 'wrap', overflow: 'auto' }}>
      {!detailOnly && (
        <section
          aria-label="Bugs"
          style={{
            flex: '1 1 344px',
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
              onSelect={(findingFilter) => ui.set({ findingFilter, selectedFindingId: null })}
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
            {allFindings.length > 0 && (
              <button className="b" onClick={exportAll} style={{ height: 26 }}>
                Export all
              </button>
            )}
          </div>
          {allFindings.length > 0 && (
            <label style={{ padding: '6px 14px 12px' }}>
              Verification{' '}
              <select
                aria-label="Verification"
                className="in"
                style={{ width: 'auto' }}
                value={verification}
                onChange={(event) => ui.set({ verificationFilter: event.target.value, selectedFindingId: null })}
              >
                <option value="">All verdicts</option>
                {[
                  'Verified',
                  'Verifying',
                  'Not verified',
                  'No longer reproduces',
                  'Interrupted',
                  'Verification error',
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          )}
          <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
            {!isActive(session) && (
              <div className="outcome" style={{ borderColor: color }}>
                <strong>
                  {outcome} · {plural(allFindings.length, 'finding')}
                </strong>
                {reviewNotes.length > 0 && <SessionReview notes={reviewNotes} />}
                {!!session.androidSites?.length && <ContactedSites sites={session.androidSites} />}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {!isAndroid && (
                    <button className="b" onClick={() => showView('map')}>
                      View coverage
                    </button>
                  )}
                  <button className="b" onClick={() => showView('replay')}>
                    Watch recording
                  </button>
                  <button className="b" onClick={() => prepareRetry(session)}>
                    Set up rerun
                  </button>
                  <button className="b" onClick={() => showView('new')}>
                    Test your own site
                  </button>
                </div>
              </div>
            )}
            {shownFindings.map((finding) => (
              <FindingRow key={finding.id} finding={finding} isSelected={finding === selected} />
            ))}
            {!shownFindings.length && <div style={{ padding: '18px 14px', color: 'var(--tx2)' }}>{emptyText()}</div>}
          </div>
        </section>
      )}
      {selected && (
        <div
          style={{
            flex: '999 1 480px',
            minHeight: 0,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            maxHeight: '100%',
          }}
        >
          {narrow && (
            <button
              className="g"
              style={{
                flex: 'none',
                justifyContent: 'flex-start',
                height: 36,
                paddingLeft: 16,
                borderBottom: '1px solid var(--line)',
              }}
              onClick={() => ui.set({ selectedFindingId: null })}
            >
              ← Back to findings
            </button>
          )}
          <FindingDetail finding={selected} />
        </div>
      )}
    </div>
  );
}
