import { useMemo } from 'react';
import type { SessionSummary } from '@probe/contract';
import { TesterDetailsBar } from '../../components/TesterDetailsBar.tsx';
import { useNow } from '../../components/useNow.ts';
import { useTabs } from '../../components/useTabs.ts';
import { isAndroidSession } from '../../lib/android.ts';
import { canRun } from '../../lib/format.ts';
import { indexById, isActive, isRunning, sessionClock } from '../../lib/select.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';
import { isDockOpen, isRightPanelOpen, ui } from '../../state/ui.ts';
import { ActivityLine } from './ActivityLine.tsx';
import { ActivityDock } from './ActivityDock.tsx';
import { AllTestersStage } from './AllTestersStage.tsx';
import { LiveToolbar } from './LiveToolbar.tsx';
import { RunResult } from './RunResult.tsx';
import { TesterStage } from './TesterStage.tsx';
import { TesterTab } from './TesterTab.tsx';
import { TimelinePanel } from './TimelinePanel.tsx';

const NONE: never[] = [];
const SHORTEST_STRIP_MS = 150_000;

/** What the testers do right now, or at a pinned step. */
export function LiveView({ session }: { session: SessionSummary }) {
  const isAndroid = isAndroidSession(session);
  const detail = useStore(data, (state) => state.details[session.id])!;
  const { testerIndex, pinnedStep, showAllTesters, showDock, showTimeline } = useStore(ui, (state) => ({
    testerIndex: Math.min(state.testerIndex, session.testers.length - 1),
    pinnedStep: state.pinnedStep,
    showAllTesters: state.showAllTesters && !isAndroid,
    showDock: isDockOpen(state) && !isAndroid,
    showTimeline: isRightPanelOpen(state),
  }));
  const now = useNow(isRunning(session));
  const stripMs = Math.max(SHORTEST_STRIP_MS, sessionClock(session, now));
  const findings = useMemo(() => indexById(detail.findings), [detail.findings]);

  const tester = session.testers[testerIndex];
  const testerId = tester?.id;
  const testerIds = session.testers.map(({ id }) => id);
  const selectTester = (id: string) => ui.set({ testerIndex: testerIds.indexOf(id), pinnedStep: null });
  const tabs = useTabs(testerIds, testerId ?? '', selectTester, 'tester');
  const steers = useMemo(() => detail.steers.filter((note) => note.testerId === testerId), [detail.steers, testerId]);
  if (!tester) return null;

  const steps = detail.events[tester.id] ?? NONE;
  const lastStep = steps.length - 1;
  const shownStepNumber = pinnedStep === null ? null : Math.min(pinnedStep, lastStep);
  const step = steps[shownStepNumber ?? lastStep];
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {!isActive(session) && <RunResult session={session} findings={detail.findings} map={detail.map} />}
        <div
          {...tabs.list}
          aria-label="Testers"
          style={{ display: 'flex', flex: 'none', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}
        >
          {session.testers.map((candidate, index) => (
            <TesterTab
              key={candidate.id}
              tester={candidate}
              isAndroid={isAndroid}
              stripMs={stripMs}
              steps={detail.events[candidate.id] ?? NONE}
              findings={findings}
              isSelected={index === testerIndex}
              tabProps={tabs.tab(candidate.id)}
            />
          ))}
        </div>
        <LiveToolbar session={session} tester={tester} step={step} />
        <TesterDetailsBar tester={tester} />
        {canRun(tester) && !showAllTesters && pinnedStep === null && (
          <ActivityLine session={session} tester={tester} lastStep={steps[lastStep]} />
        )}
        <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              flex: 1,
              minHeight: 0,
              background: 'var(--well)',
              padding: 14,
              display: 'flex',
              gap: 12,
              position: 'relative',
            }}
          >
            {showAllTesters ? (
              <AllTestersStage
                session={session}
                selectedIndex={testerIndex}
                stepsByTester={detail.events}
                findings={findings}
              />
            ) : (
              <div key={tester.id} style={{ flex: 1, minWidth: 0 }}>
                <TesterStage
                  session={session}
                  tester={tester}
                  step={step}
                  finding={findings.get(step?.findingId ?? '')}
                  lastPointed={steps.findLast((candidate) => candidate.pointer)}
                  isPinned={pinnedStep !== null}
                  showTag
                />
              </div>
            )}
          </div>
          {showDock && (
            <ActivityDock
              tester={tester}
              consoleEntries={detail.console[tester.id] ?? NONE}
              requests={detail.network[tester.id] ?? NONE}
              upToStep={shownStepNumber}
            />
          )}
        </div>
      </div>
      {showTimeline && (
        <TimelinePanel session={session} tester={tester} steps={steps} findings={findings} steers={steers} />
      )}
    </div>
  );
}
