import type { ReviewNote } from '@probe/contract';
import { formatClock, plural } from '../../lib/format.ts';
import { replayStep } from '../../state/replay.ts';

const NOTE_LABELS: Record<ReviewNote['kind'], string> = {
  refused: 'Refused',
  'cut-short': 'Limit',
  blocked: 'Blocked',
  keyboard: 'Keyboard',
  narrow: 'Coverage',
  unopened: 'Coverage',
  'no-reports': 'No reports',
};

/** Not in the design: without it, a run in which testers got stuck looks the same as a clean one. */
export function SessionReview({ notes, defaultOpen = true }: { notes: ReviewNote[]; defaultOpen?: boolean }) {
  const hasCoverageGap = notes.some((note) => note.kind === 'narrow' || note.kind === 'unopened');
  return (
    <details className="review-details" open={defaultOpen}>
      <summary className="review-summary">
        <span>What limited this run</span>
        <span className="m" style={{ color: 'var(--tx3)', fontWeight: 400 }}>
          {plural(notes.length, 'note')}
        </span>
      </summary>
      <div className="review-body">
        {hasCoverageGap && (
          <div style={{ color: 'var(--tx3)', fontSize: 12 }}>
            Pages can be skipped when time runs out, testers focus elsewhere, or a page needs sign-in. Set up a rerun to
            target those pages or allow more time.
          </div>
        )}
        <ul className="review-list">
          {notes.map((note, index) => (
            <li key={index} className="review-item">
              <div className="review-item-head">
                <span className="review-tag">{NOTE_LABELS[note.kind]}</span>
                {note.at && (
                  <button
                    className="g"
                    style={{ height: 20, fontSize: 12, padding: '0 6px' }}
                    onClick={() => replayStep(note.at!.testerId, note.at!.t)}
                  >
                    Watch at {formatClock(note.at.t)}
                  </button>
                )}
              </div>
              <div style={{ color: 'var(--tx2)', fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                {note.text}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
