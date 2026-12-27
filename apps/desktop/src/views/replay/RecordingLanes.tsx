import { type PointerEvent, memo, useMemo, useState } from 'react';
import type { Finding, ProbeEvent, Tester } from '@probe/contract';
import { Ticks } from '../../components/Ticks.tsx';
import { trackPointer } from '../../lib/drag.ts';
import { formatClock, stepText, testerRole } from '../../lib/format.ts';
import { stepIndexAt } from '../../lib/select.ts';
import { buildTicks, type TickSource, timeMarks, toTickSources } from '../../lib/ticks.ts';
import { player, seek } from '../../state/player.ts';
import { useStore } from '../../state/store.ts';
import { ui, type UiState } from '../../state/ui.ts';

const NONE: never[] = [];
/** Tester names, and the padding around the lanes. */
const SPACE_BESIDE_LANES = 120;
/** A click this close to a step, relative to the recording's length, goes to the step. */
const SNAP_DISTANCE = 0.006;

const timeAt = (area: DOMRect, clientX: number, end: number) =>
  Math.max(0, Math.min(end, ((clientX - area.left) / area.width) * end));
const laneAt = (area: DOMRect, clientY: number, count: number) =>
  Math.max(0, Math.min(count - 1, Math.floor(((clientY - area.top) / area.height) * count)));

function estimateLaneWidth(state: UiState): number {
  const isSidebarBeside = state.showSidebar && !state.isNarrow;
  const isInspectorBeside = !state.isNarrow;
  const sidebarWidth = isSidebarBeside ? state.sidebarWidth : 0;
  const inspectorWidth = isInspectorBeside ? state.rightPanelWidth : 0;
  return state.windowWidth - sidebarWidth - inspectorWidth - SPACE_BESIDE_LANES;
}

interface RecordingLanesProps {
  testers: Tester[];
  selectedIndex: number;
  stepsByTester: Record<string, ProbeEvent[]>;
  findings: Map<string, Finding>;
  end: number;
}

/** One lane per tester under a common time axis, with the playhead across them. */
export function RecordingLanes({ testers, selectedIndex, stepsByTester, findings, end }: RecordingLanesProps) {
  const [focused, setFocused] = useState(false);
  const onlySelected = focused && testers.length > 1;
  const laneWidth = useStore(ui, estimateLaneWidth);
  // Keyed by the IDs, because `testers` is a new array on every session update.
  const testerIds = testers.map((tester) => tester.id).join();
  const lanes = useMemo(
    () => testerIds.split(',').map((id) => toTickSources(stepsByTester[id] ?? NONE, findings)),
    [testerIds, stepsByTester, findings],
  );
  return (
    <div
      onPointerMove={(event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) return;
        const area = target.getBoundingClientRect();
        const time = timeAt(area, event.clientX, end);
        const index = onlySelected ? selectedIndex : laneAt(area, event.clientY, testers.length);
        const steps = stepsByTester[testers[index]?.id ?? ''] ?? NONE;
        const step = steps[stepIndexAt(steps, time)];
        target.title = step && time >= step.t ? formatClock(step.t) + ' · ' + stepText(step) : formatClock(time);
      }}
      style={{
        flex: 'none',
        maxHeight: '40%',
        overflowY: 'auto',
        overflowX: 'hidden',
        borderTop: '1px solid var(--line)',
        padding: '10px 14px 8px',
        display: 'flex',
      }}
    >
      <div style={{ width: 92, flex: 'none', display: 'flex', flexDirection: 'column' }}>
        {testers.map((tester, index) =>
          onlySelected && index !== selectedIndex ? null : (
            <button
              key={tester.id}
              className={'g' + (index === selectedIndex ? ' on' : '')}
              aria-pressed={index === selectedIndex}
              title={
                tester.task
                  ? `${tester.name} · ${testerRole(tester)} — ${tester.task}`
                  : `${tester.name} · ${testerRole(tester)}`
              }
              onClick={() => ui.set({ testerIndex: index })}
              style={{
                height: 38,
                flex: 'none',
                justifyContent: 'flex-start',
                fontWeight: 500,
                marginRight: 8,
                minWidth: 0,
              }}
            >
              <span className="e">{tester.name}</span>
            </button>
          ),
        )}
        {testers.length > 1 && (
          <button
            className="g"
            style={{ height: 24, fontSize: 12, justifyContent: 'flex-start', marginRight: 8 }}
            aria-pressed={onlySelected}
            onClick={() => setFocused(!focused)}
          >
            {onlySelected ? 'All tracks' : 'Solo track'}
          </button>
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0, position: 'relative', height: 'fit-content' }}>
        {testers.map((tester, index) =>
          onlySelected && index !== selectedIndex ? null : (
            <Lane key={tester.id} sources={lanes[index]!} end={end} isSelected={index === selectedIndex} />
          ),
        )}
        <div aria-hidden="true" style={{ position: 'relative', height: 20 }}>
          {timeMarks(end, laneWidth).map((time) => (
            <span
              key={time}
              className="m"
              style={{ position: 'absolute', left: (time / end) * 100 + '%', top: 5, color: 'var(--tx3)' }}
            >
              {formatClock(time)}
            </span>
          ))}
        </div>
        <Playhead end={end} />
        <Scrubber end={end} lanes={lanes} solo={onlySelected ? selectedIndex : null} />
      </div>
    </div>
  );
}

const Lane = memo(function Lane({
  sources,
  end,
  isSelected,
}: {
  sources: TickSource[];
  end: number;
  isSelected: boolean;
}) {
  // Recoloured when the playhead passes a step, not on every frame.
  const lastPassedStep = useStore(player, ({ positionMs }) =>
    sources.length ? sources[stepIndexAt(sources, positionMs)]!.t : 0,
  );
  const ticks = useMemo(() => buildTicks(sources, end, lastPassedStep + 10), [sources, end, lastPassedStep]);
  return (
    <div
      aria-hidden="true"
      style={{
        height: 38,
        position: 'relative',
        borderBottom: '1px solid var(--line2)',
        opacity: isSelected ? 1 : 0.55,
      }}
    >
      <Ticks markBugs ticks={ticks} width={2} />
    </div>
  );
});

function Playhead({ end }: { end: number }) {
  const positionMs = useStore(player, (playback) => playback.positionMs);
  return (
    <div
      aria-hidden="true"
      data-playhead=""
      style={{
        position: 'absolute',
        top: -4,
        bottom: 18,
        left: (Math.min(1, positionMs / end) * 100).toFixed(3) + '%',
        width: 0,
        borderLeft: '1.5px solid var(--tx)',
      }}
    >
      <i
        style={{
          position: 'absolute',
          top: 0,
          left: -5,
          width: 8.5,
          height: 8.5,
          borderRadius: '50%',
          background: 'var(--tx)',
        }}
      />
    </div>
  );
}

/** An invisible slider over all lanes: a click picks the lane and the time, dragging moves the time. */
function Scrubber({ end, lanes, solo }: { solo: number | null; end: number; lanes: TickSource[][] }) {
  const seconds = useStore(player, ({ positionMs }) => Math.round(Math.min(positionMs, end) / 1000));

  const startScrubbing = (event: PointerEvent<HTMLInputElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const area = event.currentTarget.getBoundingClientRect();
    const laneIndex = solo ?? laneAt(area, event.clientY, lanes.length);
    const time = timeAt(area, event.clientX, end);
    const nearbyStep = lanes[laneIndex]?.find((step) => Math.abs(step.t - time) < end * SNAP_DISTANCE);
    ui.set({ testerIndex: laneIndex });
    seek(nearbyStep?.t ?? time);
    trackPointer((pointer) => seek(timeAt(area, pointer.clientX, end)));
  };

  return (
    <input
      type="range"
      aria-label="Playback position"
      aria-valuetext={formatClock(seconds * 1000) + ' of ' + formatClock(end)}
      min={0}
      max={Math.round(end / 1000)}
      step={1}
      value={seconds}
      onChange={(event) => seek(Number(event.target.value) * 1000)}
      onPointerDown={startScrubbing}
      style={{
        position: 'absolute',
        inset: '0 0 20px',
        width: '100%',
        height: 'auto',
        margin: 0,
        opacity: 0,
        cursor: 'ew-resize',
      }}
    />
  );
}
