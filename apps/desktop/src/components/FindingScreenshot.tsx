import type { Finding } from '@probe/contract';
import { PageStage } from './PageStage.tsx';
import { Screenshot } from './Screenshot.tsx';

/** What a bug looked like, with the place marked. Fills its container. */
export const FindingScreenshot = ({ finding }: { finding: Finding }) => (
  <PageStage
    key={finding.id}
    w={finding.viewport.w}
    h={finding.viewport.h}
    box={finding.box}
    isBug
    tag={finding.note}
    alt={'Screenshot of ' + finding.path + '. ' + finding.note}
  >
    <Screenshot
      sessionId={finding.sessionId}
      file={finding.screenshot}
      emptyText="No screenshot was stored with this bug"
    />
  </PageStage>
);
