import type { ProbeEvent, Tester } from '@probe/contract';
import { useNow } from '../../components/useNow.ts';
import { describeActivity } from '../../lib/live-activity.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';

/** What the tester does at this moment and why, so that a still picture does not look stuck. */
export function ActivityLine({ tester, lastStep }: { tester: Tester; lastStep: ProbeEvent | undefined }) {
  const action = useStore(data, (state) => state.startedActions[tester.id]);
  const now = useNow(tester.status === 'running');
  const { text, isLongWait, remark } = describeActivity(tester, lastStep, action, now);
  return (
    <div
      data-activity={tester.id}
      style={{
        height: 28,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 14px',
        borderBottom: '1px solid var(--line)',
        fontSize: 12,
      }}
    >
      <span className="e" style={{ flex: '0 1 auto', color: isLongWait ? 'var(--warn)' : 'var(--live)' }}>
        {text}
      </span>
      {remark && (
        <span className="e" title={remark} style={{ flex: '1 1 0', color: 'var(--tx2)' }}>
          {remark}
        </span>
      )}
    </div>
  );
}
