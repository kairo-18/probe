import type { Box, Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { LiveFrames } from '../../components/FrameCanvas.tsx';
import { PageStage } from '../../components/PageStage.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { canRun, ongoingText, reasonText, stageTag } from '../../lib/format.ts';
import { GLIDE_MS } from '../../lib/live-activity.ts';
import { useStageTarget } from './useStageTarget.ts';

interface TesterStageProps {
  session: SessionSummary;
  tester: Tester;
  step: ProbeEvent | undefined;
  /** The bug found at the step. */
  finding: Finding | undefined;
  /** Where the pointer rests until this view has seen an action itself. */
  restingPointer?: ProbeEvent['pointer'];
  /** Shows the step's own screenshot instead of the live picture. */
  isPinned?: boolean;
  showTag?: boolean;
  alignTop?: boolean;
}

/** The page a tester sees now, or the one it saw at a pinned step. */
export function TesterStage(props: TesterStageProps) {
  const { session, tester, step, finding, restingPointer, isPinned = false, showTag = false, alignTop } = props;
  const { target, lastBox, pressKey } = useStageTarget(tester, step);
  const action = isPinned ? null : target;
  const stepText = step ? (finding?.note ?? stageTag(tester.name, step)) : '';
  const description = action ? `${tester.name} is ${ongoingText(action)}` : stepText;
  const emptyText = step ? undefined : textBeforeFirstStep(tester, session.targetUrl);
  return (
    <PageStage
      w={tester.w}
      h={tester.h}
      alignTop={alignTop}
      box={action ? action.box : (step?.box ?? finding?.box ?? null)}
      pointer={action ? centreOf(action.box) : (step?.pointer ?? null)}
      restingPointer={isPinned ? null : (centreOf(lastBox) ?? restingPointer)}
      pressKey={isPinned ? undefined : pressKey}
      glideMs={isPinned ? undefined : GLIDE_MS}
      isBug={!!finding && !action}
      tag={showTag ? description : ''}
      alt={step ? `${tester.name}’s browser at ${step.path}. ${description}` : emptyText!}
    >
      <Screenshot sessionId={session.id} file={step?.screenshot ?? null} emptyText={emptyText} />
      {canRun(tester) && <LiveFrames testerId={tester.id} hidden={isPinned} />}
    </PageStage>
  );
}

function centreOf(box: Box | null) {
  return box && { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function textBeforeFirstStep(tester: Tester, targetUrl: string): string {
  if (tester.status === 'queued') return tester.name + ' starts when another tester finishes';
  if (canRun(tester)) return 'Opening ' + targetUrl;
  return tester.name + ' stopped before the first step. ' + reasonText(tester.statusReason);
}
