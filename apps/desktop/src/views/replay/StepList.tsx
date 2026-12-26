import type { Finding, ProbeEvent } from '@probe/contract';
import { StepRow } from '../../components/StepRow.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { SEVERITY_COLOR } from '../../lib/format.ts';
import { seek } from '../../state/player.ts';

const idOf = (step: ProbeEvent) => step.id;
const seekToStep = (step: ProbeEvent) => seek(step.t);

interface StepListProps {
  steps: ProbeEvent[];
  /** Step at the playhead, or -1. */
  currentIndex: number;
  findings: Map<string, Finding>;
  resetKey: string;
}

/** All steps of the tester. The one at the playhead stays in view. */
export function StepList({ steps, currentIndex, findings, resetKey }: StepListProps) {
  return (
    <VirtualList
      rows={steps}
      keyOf={idOf}
      estimatedHeight={29}
      focusIndex={currentIndex}
      resetKey={resetKey}
      style={{ flex: '1 1 45%', padding: '6px 0' }}
      renderRow={(step, index) => {
        const finding = findings.get(step.findingId ?? '');
        return (
          <StepRow
            step={step}
            isPlaybackList
            isSelected={index === currentIndex}
            isUpcoming={index > currentIndex}
            onSelect={seekToStep}
            label={finding && finding.severity + ': ' + finding.title}
            labelColor={finding && SEVERITY_COLOR[finding.severity]}
          />
        );
      }}
    />
  );
}
