import type { Finding } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { isAndroidSession } from '../../lib/android.ts';
import { formatClock } from '../../lib/format.ts';
import { openAgentDialog, openExportDialog } from '../../state/finding-dialogs.ts';
import { triageSelected, verifyAgain } from '../../state/findings.ts';
import { replayFinding } from '../../state/replay.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';

/** The decisions, and under More what is needed less often. */
export function FindingActions({ finding }: { finding: Finding }) {
  const { triage, verification } = finding;
  const isWeb = !useIsAndroid(finding);
  const isProven = verification === 'Verified' || !!finding.wasVerified;
  return (
    <div className="bug-actions">
      <button
        className={'b' + (triage === 'accepted' ? '' : ' p')}
        onClick={() => triageSelected('accepted')}
        title="A"
      >
        {triage === 'accepted' ? 'Reopen' : 'Accept'}
      </button>
      <button className="b" onClick={() => triageSelected('dismissed')} title="D">
        {triage === 'dismissed' ? 'Reopen' : 'Dismiss'}
      </button>
      {isWeb && (
        <button className="b" onClick={() => openAgentDialog([finding.id])} title="S">
          Send to agent
        </button>
      )}
      {isWeb && verification !== 'Verifying' && (
        <button
          className="b"
          onClick={() => verifyAgain(finding)}
          title={isProven ? 'Replays the bug to see whether it still shows' : 'Replays the bug once more'}
        >
          {isProven ? 'Check fix' : 'Verify again'}
        </button>
      )}
      <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
        <button className="g" onClick={() => replayFinding(finding)} title="R">
          <Icon name="play" />
          Replay from {formatClock(finding.t)}
        </button>
        <MoreActions finding={finding} canSaveCheck={isWeb && isProven} />
      </div>
    </div>
  );
}

/** Browser replays, regression checks and the prompt for coding agents do not know Android. */
const useIsAndroid = ({ android, sessionId }: Finding): boolean =>
  useStore(data, ({ sessions }) => {
    const session = sessions.find((candidate) => candidate.id === sessionId);
    return !!android || (!!session && isAndroidSession(session));
  });

function MoreActions({ finding, canSaveCheck }: { finding: Finding; canSaveCheck: boolean }) {
  const saveCheck = () =>
    ui.set({ dialog: { mode: 'saveCheck', id: finding.id, expectedText: finding.regression?.expectedText ?? '' } });
  return (
    <>
      <button className="b" popoverTarget="finding-more">
        More
      </button>
      <div key={finding.id} id="finding-more" popover="auto">
        <button
          className="r menu-item"
          popoverTarget="finding-more"
          popoverTargetAction="hide"
          onClick={() => openExportDialog([finding.id])}
          title="E"
        >
          Export
        </button>
        {canSaveCheck && (
          <button className="r menu-item" popoverTarget="finding-more" popoverTargetAction="hide" onClick={saveCheck}>
            {finding.regression ? 'Edit regression check' : 'Save regression check'}
          </button>
        )}
      </div>
    </>
  );
}
