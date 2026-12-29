import { type ReactNode, useMemo } from 'react';
import type { ConsoleEntry, NetworkEntry, ProbeEvent, Tester } from '@probe/contract';
import { PageStage } from '../../components/PageStage.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { useTabs } from '../../components/useTabs.ts';
import { VirtualList } from '../../components/VirtualList.tsx';
import {
  consoleLevelColor,
  formatClock,
  requestStatusColor,
  requestStatusText,
  toolCallText,
} from '../../lib/format.ts';
import { seek } from '../../state/player.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';

const TAB_IDS = ['screenshots', 'toolCall', 'console', 'network'] as const;
/** Neither is recorded for Android apps. */
const ANDROID_TAB_IDS = ['screenshots', 'toolCall'] as const;
type InspectorTab = (typeof TAB_IDS)[number];
const TAB_NAMES = { screenshots: 'Screenshots', toolCall: 'Tool call', console: 'Console', network: 'Network' };

const entryStyle = { width: '100%', borderRadius: 0, borderBottom: '1px solid var(--line)' } as const;

interface StepInspectorProps {
  sessionId: string;
  isAndroid: boolean;
  tester: Tester;
  steps: ProbeEvent[];
  stepIndex: number;
  consoleEntries: ConsoleEntry[];
  requests: NetworkEntry[];
  noStepText: string;
}

/** Everything recorded about the current step. */
export function StepInspector(props: StepInspectorProps) {
  const { sessionId, isAndroid, tester, steps, stepIndex, consoleEntries, requests, noStepText } = props;
  const tabIds: readonly InspectorTab[] = isAndroid ? ANDROID_TAB_IDS : TAB_IDS;
  const selectedTab = useStore(ui, ({ inspectorTab }) =>
    tabIds.includes(inspectorTab) ? inspectorTab : 'screenshots',
  );
  const tabs = useTabs(tabIds, selectedTab, (inspectorTab) => ui.set({ inspectorTab }), 'inspector');
  const step = steps[stepIndex];
  const seekToStepOf = (entry: { k: number; t: number }) => seek(steps[entry.k]?.t ?? entry.t);
  return (
    <div
      style={{
        flex: '1 1 55%',
        minHeight: 0,
        borderTop: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        {...tabs.list}
        aria-label="Step inspector"
        style={{ display: 'flex', gap: 1, padding: '5px 8px', flex: 'none' }}
      >
        {tabIds.map((id) => (
          <button
            key={id}
            {...tabs.tab(id)}
            className={'g' + (selectedTab === id ? ' on' : '')}
            style={{ height: 24, padding: '0 8px' }}
          >
            {TAB_NAMES[id]}
          </button>
        ))}
      </div>
      <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {selectedTab === 'screenshots' && (
          <div
            style={{
              flex: 1,
              overflow: 'auto',
              padding: '6px 14px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <LabelledScreenshot
              label="Before"
              sessionId={sessionId}
              tester={tester}
              step={steps[stepIndex - 1]}
              emptyText="Nothing before the first step"
            />
            <LabelledScreenshot
              label="After"
              sessionId={sessionId}
              tester={tester}
              step={step}
              emptyText={noStepText}
            />
          </div>
        )}
        {selectedTab === 'toolCall' && <ToolCall>{step ? toolCallText(step, tester) : noStepText}</ToolCall>}
        {selectedTab === 'console' && (
          <EntriesUpToStep
            entries={consoleEntries}
            stepNumber={step?.k ?? 0}
            emptyText="Nothing in the console up to here."
            renderEntry={(entry) => <ConsoleEntryRow entry={entry} onSelect={() => seekToStepOf(entry)} />}
          />
        )}
        {selectedTab === 'network' && (
          <EntriesUpToStep
            entries={requests}
            stepNumber={step?.k ?? 0}
            emptyText="No requests up to here."
            renderEntry={(request) => (
              <RequestRow request={request} showBodies={request.k === step?.k} onSelect={() => seekToStepOf(request)} />
            )}
          />
        )}
      </div>
    </div>
  );
}

function LabelledScreenshot({
  label,
  sessionId,
  tester,
  step,
  emptyText,
}: {
  label: string;
  sessionId: string;
  tester: Tester;
  step: ProbeEvent | undefined;
  emptyText: string;
}) {
  const isPhone = tester.w < 600;
  return (
    <div>
      <div style={{ fontSize: 12, color: 'var(--tx3)', marginBottom: 5 }}>{label}</div>
      <div style={{ height: isPhone ? 300 : 190, background: 'var(--well)' }}>
        <PageStage w={tester.w} h={tester.h} alt={label + (step ? ', ' + step.path : '')}>
          <Screenshot sessionId={sessionId} file={step?.screenshot ?? null} emptyText={emptyText} />
        </PageStage>
      </div>
    </div>
  );
}

const ToolCall = ({ children }: { children: string }) => (
  <pre
    className="m"
    tabIndex={0}
    style={{
      margin: 0,
      padding: '8px 14px',
      flex: 1,
      overflow: 'auto',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      lineHeight: 1.65,
      color: 'var(--tx2)',
    }}
  >
    {children}
  </pre>
);

/** Everything up to the current step, newest first. */
function EntriesUpToStep<T extends { id: string; k: number }>({
  entries,
  stepNumber,
  renderEntry,
  emptyText,
}: {
  entries: T[];
  stepNumber: number;
  renderEntry: (entry: T) => ReactNode;
  emptyText: string;
}) {
  const newestFirst = useMemo(
    () => entries.filter((entry) => entry.k <= stepNumber).toReversed(),
    [entries, stepNumber],
  );
  return (
    <VirtualList
      rows={newestFirst}
      keyOf={(entry) => entry.id}
      renderRow={renderEntry}
      estimatedHeight={34}
      style={{ flex: 1 }}
    >
      {!newestFirst.length && <div style={{ padding: '6px 14px', color: 'var(--tx3)', fontSize: 12 }}>{emptyText}</div>}
    </VirtualList>
  );
}

const ConsoleEntryRow = ({ entry, onSelect }: { entry: ConsoleEntry; onSelect: () => void }) => (
  <button
    className="r m"
    onClick={onSelect}
    style={{
      ...entryStyle,
      display: 'block',
      padding: '7px 14px',
      color: consoleLevelColor(entry.level),
      overflowWrap: 'anywhere',
    }}
  >
    <span style={{ color: 'var(--tx3)' }}>
      {formatClock(entry.t)} {entry.source}
    </span>
    <br />
    {entry.message}
  </button>
);

function RequestRow({
  request,
  showBodies,
  onSelect,
}: {
  request: NetworkEntry;
  showBodies: boolean;
  onSelect: () => void;
}) {
  const { requestBody, responseBody } = request;
  const bodies = [requestBody && 'request\n' + requestBody, responseBody && 'response\n' + responseBody]
    .filter(Boolean)
    .join('\n\n');
  return (
    <>
      <button
        className="r m"
        title={request.url}
        onClick={onSelect}
        style={{ ...entryStyle, display: 'flex', gap: 10, padding: '6px 14px' }}
      >
        <span style={{ color: 'var(--tx3)', width: 30, flex: 'none' }}>{formatClock(request.t)}</span>
        <span style={{ width: 38, flex: 'none' }}>{request.method}</span>
        <span className="e" style={{ flex: 1 }}>
          {request.path}
        </span>
        <span style={{ color: requestStatusColor(request) }}>{requestStatusText(request)}</span>
      </button>
      {showBodies && bodies && (
        <pre
          className="m"
          style={{
            margin: 0,
            padding: '6px 14px 8px 54px',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            color: 'var(--tx2)',
            borderBottom: '1px solid var(--line)',
            maxHeight: 200,
            overflow: 'auto',
          }}
        >
          {bodies}
        </pre>
      )}
    </>
  );
}
