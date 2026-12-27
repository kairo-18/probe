import type { Finding } from '@probe/contract';
import { findEvidence } from '../../lib/evidence-link.ts';
import { data } from '../../state/data-store.ts';
import { openSource } from '../../state/findings.ts';
import { replayEvidence } from '../../state/replay.ts';
import { useStore } from '../../state/store.ts';

/** What was measured. Requests and console errors lead to where they were recorded. */
export function FindingEvidence({ finding }: { finding: Finding }) {
  const { sessionId, testerId, evidence, where } = finding;
  const requests = useStore(data, (state) => state.details[sessionId]?.network[testerId]) ?? [];
  const consoleEntries = useStore(data, (state) => state.details[sessionId]?.console[testerId]) ?? [];
  const hasFolder = useStore(data, ({ sessions, projects }) => {
    const projectId = sessions.find((session) => session.id === sessionId)?.projectId;
    return !!projects.find((project) => project.id === projectId)?.path;
  });
  return (
    <>
      <div className="m" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
        {evidence.map((line, index) => {
          const recorded = findEvidence(line, finding, requests, consoleEntries);
          if (!recorded)
            return (
              <span key={index} style={{ color: 'var(--tx2)' }}>
                {line}
              </span>
            );
          return (
            <button
              key={index}
              className="text-link"
              title="Show it in the recording"
              onClick={() => replayEvidence(testerId, recorded)}
            >
              {line}
            </button>
          );
        })}
      </div>
      {where && (
        <div style={{ marginTop: 12, color: 'var(--tx2)' }}>
          Likely source{' '}
          {hasFolder ? (
            <button className="m text-link" title="Open in your editor" onClick={() => openSource(finding)}>
              {where}
            </button>
          ) : (
            <span className="m" style={{ color: 'var(--tx)' }}>
              {where}
            </span>
          )}
        </div>
      )}
    </>
  );
}
