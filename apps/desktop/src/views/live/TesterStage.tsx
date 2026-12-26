import type { Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { LiveFrames } from '../../components/FrameCanvas.tsx';
import { PageStage } from '../../components/PageStage.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { canRun, reasonText, stageTag } from '../../lib/format.ts';

interface TesterStageProps {
  session: SessionSummary;
  tester: Tester;
  step: ProbeEvent | undefined;
  /** The bug found at the step. */
  finding: Finding | undefined;
  /** Shows the step's own screenshot instead of the live picture. */
  isPinned?: boolean;
  showTag?: boolean;
  alignTop?: boolean;
}

/** The page a tester sees now, or the one it saw at a pinned step. */
export function TesterStage(props: TesterStageProps) {
  const { session, tester, step, finding, isPinned = false, showTag = false, alignTop } = props;
  const description = step ? (finding?.note ?? stageTag(tester.name, step)) : '';
  const emptyText = step ? undefined : textBeforeFirstStep(tester, session.targetUrl);
  return (
    <PageStage
      w={tester.w}
      h={tester.h}
      alignTop={alignTop}
      box={step?.box ?? finding?.box ?? null}
      pointer={step?.pointer ?? null}
      isBug={!!finding}
      tag={showTag ? description : ''}
      alt={step ? `${tester.name}’s browser at ${step.path}. ${description}` : emptyText!}
    >
      <Screenshot sessionId={session.id} file={step?.screenshot ?? null} emptyText={emptyText} />
      {canRun(tester) && <LiveFrames testerId={tester.id} hidden={isPinned} />}
    </PageStage>
  );
}

function textBeforeFirstStep(tester: Tester, targetUrl: string): string {
  if (tester.status === 'queued') return tester.name + ' starts when another tester finishes';
  if (canRun(tester)) return 'Opening ' + targetUrl;
  return tester.name + ' stopped before the first step. ' + reasonText(tester.statusReason);
}
