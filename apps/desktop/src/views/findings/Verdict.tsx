import type { Finding } from '@probe/contract';

/** What the replays said, when the word alone does not explain it. */
export function VerdictNote({ finding }: { finding: Finding }) {
  const { verification, verificationNote, wasVerified } = finding;
  if (verification === 'Verifying') return null;
  if (verification === 'No longer reproduces')
    return (
      <div className="callout" style={{ borderColor: 'var(--success)' }}>
        <b className="verified">No longer reproduces.</b> Every replay ran the original steps to the end, and the bug
        did not show.{!finding.android && ' Save a regression check under More to notice if it returns.'}
      </div>
    );
  if (['Not verified', 'Replay blocked', 'Intermittent'].includes(verification) && wasVerified)
    return (
      <div className="callout" style={{ borderColor: 'var(--warn)' }}>
        <b style={{ fontWeight: 600 }}>This does not show a fix.</b>{' '}
        {finding.replays.reproduced
          ? 'The bug still showed in some of the replays.'
          : 'The replays could not run the original steps to the end.'}{' '}
        {verificationNote}
      </div>
    );
  return verificationNote ? <div style={{ color: 'var(--tx2)' }}>{verificationNote}</div> : null;
}

export const isGoodNews = ({ verification }: Pick<Finding, 'verification'>): boolean =>
  verification === 'Verified' || verification === 'No longer reproduces';
