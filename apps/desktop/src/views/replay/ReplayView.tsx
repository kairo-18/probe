import { useState, useMemo } from 'react';
import type { SessionSummary } from '@probe/contract';
import { RecordedFrames } from '../../components/FrameCanvas.tsx';
import { PageStage } from '../../components/PageStage.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { SidePanel } from '../../components/SidePanel.tsx';
import { TesterDetailsBar } from '../../components/TesterDetailsBar.tsx';
import { useNow } from '../../components/useNow.ts';
import { isAndroidSession } from '../../lib/android.ts';
import { stageTag, stepText } from '../../lib/format.ts';
import { indexById, isRunning, stepIndexAt } from '../../lib/select.ts';
import { data } from '../../state/data-store.ts';
import { player } from '../../state/player.ts';
import { recordingEnd } from '../../state/selection.ts';
import { useStore } from '../../state/store.ts';
import { isRightPanelOpen, toggleRightPanel, ui } from '../../state/ui.ts';
import { PlaybackControls } from './PlaybackControls.tsx';
import { RecordingLanes } from './RecordingLanes.tsx';
import { StepInspector } from './StepInspector.tsx';
import { StepList } from './StepList.tsx';

const NONE: never[] = [];

/** The recording of a session: one tester's picture, all lanes, and the details of the current step. */
export function ReplayView({ session }: { session: SessionSummary }) {
  const [compare, setCompare] = useState(false);
  const detail = useStore(data, (state) => state.details[session.id])!;
  const testerIndex = useStore(ui, (state) => Math.min(state.testerIndex, session.testers.length - 1));
  const showInspector = useStore(ui, (state) => !state.isNarrow || isRightPanelOpen(state));
  const isNarrow = useStore(ui, (state) => state.isNarrow);
  useNow(isRunning(session));
  const end = recordingEnd(session);
  const findings = useMemo(() => indexById(detail.findings), [detail.findings]);

  const tester = session.testers[testerIndex];
  const steps = tester ? (detail.events[tester.id] ?? NONE) : NONE;
  const stepIndex = useStore(player, ({ positionMs }) => stepIndexAt(steps, positionMs));
  if (!tester) return null;
  const step = steps[stepIndex];
  const finding = findings.get(step?.findingId ?? '');
  const description = step ? (finding?.note ?? stageTag(tester.name, step)) : '';
  const noStepText = tester.name + ' has not taken a step yet';
  return (
    <div className="replay" style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex' }}>
      <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 14px' }}>
          <strong className="e" style={{ flex: 1 }}>
            {step ? stepText(step) : noStepText}
          </strong>
          <button
            className="b"
            disabled={!compare && (!steps[stepIndex - 1]?.screenshot || !step?.screenshot)}
            aria-pressed={compare}
            onClick={() => setCompare(!compare)}
          >
            Compare before / after
          </button>
        </div>
        <TesterDetailsBar tester={tester} />
        {compare && steps[stepIndex - 1]?.screenshot && step?.screenshot ? (
          <div className="comparison">
            {[steps[stepIndex - 1]!, step].map((frame, index) => (
              <div key={frame.id}>
                <b>{index ? 'After' : 'Before'}</b>
                <div style={{ flex: 1, minHeight: 0 }}>
                  <PageStage
                    w={tester.w}
                    h={tester.h}
                    alt={(index ? 'After: ' : 'Before: ') + frame.path}
                    box={index ? (frame.box ?? finding?.box ?? null) : null}
                    pointer={index ? frame.pointer : null}
                    isBug={!!index && !!finding}
                    tag={index ? description : ''}
                  >
                    <Screenshot sessionId={session.id} file={frame.screenshot} />
                  </PageStage>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="replay-picture" style={{ flex: 1, background: 'var(--well)', padding: 14 }}>
            <PageStage
              key={tester.id}
              w={tester.w}
              h={tester.h}
              box={step?.box ?? finding?.box ?? null}
              pointer={step?.pointer ?? null}
              isBug={!!finding}
              tag={description}
              alt={step ? 'Recording at ' + step.path + '. ' + description : noStepText}
            >
              <Screenshot
                sessionId={session.id}
                file={step?.screenshot ?? null}
                emptyText={step ? undefined : noStepText}
              />
              {tester.hasFrames && (
                <RecordedFrames sessionId={session.id} testerId={tester.id} isGrowing={tester.status === 'running'} />
              )}
            </PageStage>
          </div>
        )}
        <PlaybackControls end={end} />
        <RecordingLanes
          testers={session.testers}
          selectedIndex={testerIndex}
          stepsByTester={detail.events}
          findings={findings}
          end={end}
        />
      </div>
      {showInspector && (
        <SidePanel label="Events and inspector" resizerLabel="Resize inspector">
          {isNarrow && (
            <button className="g" style={{ alignSelf: 'flex-end', flex: 'none' }} onClick={toggleRightPanel}>
              Close inspector
            </button>
          )}
          <StepList
            steps={steps}
            currentIndex={steps.length ? stepIndex : -1}
            findings={findings}
            resetKey={tester.id}
          />
          <StepInspector
            sessionId={session.id}
            isAndroid={isAndroidSession(session)}
            tester={tester}
            steps={steps}
            stepIndex={stepIndex}
            consoleEntries={detail.console[tester.id] ?? NONE}
            requests={detail.network[tester.id] ?? NONE}
            noStepText={noStepText}
          />
        </SidePanel>
      )}
    </div>
  );
}
