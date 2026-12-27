import type { ExplorationMap } from '@probe/contract';
import { countReached } from '../../lib/run-outcome.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { NodeStatusIcon } from './NodeStatus.tsx';

/** Pages and scenarios are counted apart. The legend has no counts: it filters both together. */
function reachedText(map: ExplorationMap): string {
  const pages = countReached(map, 'page');
  const scenarios = countReached(map, 'state');
  const scenarioText = scenarios.known ? `, ${scenarios.reached}/${scenarios.known} scenarios` : '';
  return `${pages.reached}/${pages.known} known pages${scenarioText}`;
}

const LEGEND = [
  { status: 'tested', label: 'Tested' },
  { status: 'unexplored', label: 'Unexplored' },
  { status: 'failed', label: 'Failed' },
] as const;

/** Highlights a journey, and hides nodes by status. */
export function MapToolbar({ map }: { map: ExplorationMap }) {
  const selectedJourney = useStore(ui, (state) => state.selectedJourney);
  const hiddenStatuses = useStore(ui, (state) => state.hiddenStatuses);
  return (
    <div
      style={{
        minHeight: 44,
        flex: 'none',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        padding: '6px 12px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      {map.journeys.length > 0 && <span style={{ color: 'var(--tx3)', marginRight: 4 }}>Journeys</span>}
      {map.journeys.map(({ name }) => {
        const isSelected = selectedJourney === name;
        return (
          <button
            key={name}
            className={'g' + (isSelected ? ' on' : '')}
            aria-pressed={isSelected}
            onClick={() => ui.set({ selectedJourney: isSelected ? '' : name })}
            style={{ height: 26, padding: '0 9px', maxWidth: 260 }}
          >
            <span className="e">{name}</span>
          </button>
        );
      })}
      <span style={{ flex: 1 }} />
      <span title="Reached by testers" style={{ color: 'var(--tx2)', marginRight: 4 }}>
        {reachedText(map)}
      </span>
      {LEGEND.map(({ status, label }) => {
        const isHidden = !!hiddenStatuses[status];
        return (
          <button
            key={status}
            className="g"
            aria-pressed={!isHidden}
            onClick={() => ui.set({ hiddenStatuses: { ...hiddenStatuses, [status]: !isHidden } })}
            style={{ height: 26, padding: '0 8px', opacity: isHidden ? 0.45 : 1 }}
          >
            <NodeStatusIcon status={status} />
            {label}
          </button>
        );
      })}
    </div>
  );
}
