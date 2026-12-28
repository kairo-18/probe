import { SegmentedControl } from '../../components/controls.tsx';
import { Icon } from '../../components/icons.tsx';
import { formatClock } from '../../lib/format.ts';
import { player, togglePlay } from '../../state/player.ts';
import { moveBySteps, seekToNextBug } from '../../state/replay.ts';
import { useStore } from '../../state/store.ts';

const SPEEDS = [0.5, 1, 2, 4];

export function PlaybackControls({ end }: { end: number }) {
  const speed = useStore(player, (playback) => playback.speed);
  return (
    <div
      style={{
        minHeight: 44,
        flex: 'none',
        borderTop: '1px solid var(--line)',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        padding: '6px 12px',
      }}
    >
      <button className="g" aria-label="Previous step" title="Left arrow" onClick={() => moveBySteps(-1)}>
        <Icon name="prev" />
      </button>
      <PlayButton />
      <button className="g" aria-label="Next step" title="Right arrow" onClick={() => moveBySteps(1)}>
        <Icon name="next" />
      </button>
      <span className="m" style={{ margin: '0 12px 0 8px', whiteSpace: 'nowrap' }}>
        <PlaybackTime /> <span style={{ color: 'var(--tx3)' }}>/ {formatClock(end)}</span>
      </span>
      <div style={{ flex: 'none' }}>
        <SegmentedControl
          label="Playback speed"
          monospace
          height={24}
          value={speed}
          onSelect={(newSpeed) => player.set({ speed: newSpeed })}
          options={SPEEDS.map((option) => ({ id: option, label: option + '×' }))}
        />
      </div>
      <button className="b jump" style={{ marginLeft: 'auto' }} onClick={seekToNextBug} title="B">
        Next bug
      </button>
    </div>
  );
}

function PlayButton() {
  const isPlaying = useStore(player, (playback) => playback.playing);
  return (
    <button
      className="b p"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      title="Space"
      onClick={togglePlay}
      style={{ width: 38 }}
    >
      <Icon name={isPlaying ? 'pause' : 'play'} />
    </button>
  );
}

/** On its own, because it renders on every animation frame. */
const PlaybackTime = () => (
  <b style={{ fontWeight: 600 }}>{useStore(player, (playback) => formatClock(playback.positionMs))}</b>
);
