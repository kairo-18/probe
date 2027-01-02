import type { SessionSummary } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { SegmentedControl } from '../../components/controls.tsx';
import { followsWrittenSteps, isAndroidSession } from '../../lib/android.ts';
import { runOutcome } from '../../lib/run-outcome.ts';
import { countFindings, type FindingFilter, isActive } from '../../lib/select.ts';
import { prepareRetry } from '../../state/new-session.ts';
import { showView } from '../../state/navigation.ts';
import { isCompactFindings, visibleFindings } from '../../state/selection.ts';
import { data } from '../../state/data-store.ts';
import { exportAll, sendAllToAgent } from '../../state/finding-dialogs.ts';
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
  const totals = countFindings(allFindings);
  const counts = verification
    ? countFindings(allFindings.filter((finding) => finding.verification === verification))
    : totals;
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
  const bugCount = totals.open + totals.accepted;
  return (
    <div className="findings">
      <div className="findings-header">
        <h2>Findings</h2>
        {!isActive(session) && <span style={{ color }}>{outcome}</span>}
        {allFindings.length > 0 && (
          <div className="bulk-actions" role="group" aria-label="Open and accepted bugs">
            <span>
              {totals.open} open · {totals.accepted} accepted
            </span>
            <button className="b" disabled={!bugCount} onClick={exportAll}>
              <Icon>
                <path d="M8 2v8m-3-3 3 3 3-3M2 10v3h12v-3" />
              </Icon>
              Export all
            </button>
            {!isAndroid && (
              <button className="b p" disabled={!bugCount} onClick={sendAllToAgent}>
                <Icon>
                  <path d="m2 2 12 6-12 6 2-6zM4 8h10" />
                </Icon>
                Send all
              </button>
            )}
          </div>
        )}
      </div>
      {!isActive(session) && !detailOnly && (
        <div className="run-links">
          {!isAndroid && (
            <button className="g" onClick={() => showView('map')}>
              <Icon name="grid" />
              View coverage
            </button>
          )}
          <button className="g" onClick={() => showView('replay')}>
            <Icon name="play" />
            Watch recording
          </button>
          <button className="g" onClick={() => prepareRetry(session)}>
            <Icon name="restart" />
            Set up rerun
          </button>
          <button className="g" onClick={() => showView('new')}>
            <Icon name="plus" />
            Test your own site
          </button>
        </div>
      )}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {!detailOnly && (
          <section
            aria-label="Bugs"
            className="bug-list"
            style={{ flex: !narrow && allFindings.length ? '0 0 clamp(344px, 33%, 420px)' : 1 }}
          >
            {allFindings.length > 0 && (
              <div className="bug-filters">
                <SegmentedControl
                  label="Filter"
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
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 12.5,
                  }}
                >
                  Verification
                  <select
                    aria-label="Verification"
                    className="in"
                    style={{ width: 'auto', height: 28 }}
                    value={verification}
                    onChange={(event) => ui.set({ verificationFilter: event.target.value, selectedFindingId: null })}
                  >
                    <option value="">All verdicts</option>
                    {[
                      'Verified',
                      'Verifying',
                      'Replay blocked',
                      'Not reproduced',
                      'Intermittent',
                      'Not verified',
                      'No longer reproduces',
                      'Interrupted',
                      'Verification error',
                    ].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
              {reviewNotes.length > 0 && <SessionReview notes={reviewNotes} defaultOpen={allFindings.length === 0} />}
              {!isActive(session) && !!session.androidSites?.length && <ContactedSites sites={session.androidSites} />}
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
              flex: 1,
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
    </div>
  );
}
