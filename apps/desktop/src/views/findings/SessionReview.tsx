import type { ReviewNote } from '@probe/contract';
import { formatClock } from '../../lib/format.ts';
import { replayStep } from '../../state/replay.ts';

/** Not in the design: without it, a run in which testers got stuck looks the same as a clean one. */
export function SessionReview({ notes }: { notes: ReviewNote[] }) {
  return (
    <section
      aria-label="What limited this run"
      style={{ padding: '16px 14px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <h3 className="h3" style={{ margin: 0 }}>
        What limited this run
      </h3>
      {notes.map((note, index) => (
        <div key={index} style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
          {note.text}
          {note.at && (
            <>
              {' '}
              <button
                className="g"
                style={{ height: 20, fontSize: 12, padding: '0 6px' }}
                onClick={() => replayStep(note.at!.testerId, note.at!.t)}
              >
                Watch at {formatClock(note.at.t)}
              </button>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
