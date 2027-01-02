import { type ReactNode, useEffect, useRef } from 'react';
import type { Finding } from '@probe/contract';
import { FindingScreenshot } from '../../components/FindingScreenshot.tsx';
import { formatClock, formatSize, sentToText, SEVERITY_COLOR } from '../../lib/format.ts';
import { ui } from '../../state/ui.ts';
import { AndroidComparison } from './AndroidComparison.tsx';
import { FindingActions } from './FindingActions.tsx';
import { FindingEvidence } from './FindingEvidence.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { isGoodNews, VerdictNote } from './Verdict.tsx';

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <h3 className="h3">{title}</h3>
    {children}
  </div>
);

/** One bug with its evidence, and what can be done with it. */
export function FindingDetail({ finding }: { finding: Finding }) {
  const { verification, viewport, sentHistory } = finding;
  const isPhone = viewport.w < 600;
  const articleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    articleRef.current?.scrollTo(0, 0);
  }, [finding.id]);
  return (
    <article
      aria-label="Bug"
      style={{
        flex: '1 1 0',
        minHeight: 0,
        minWidth: 0,
        maxHeight: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div ref={articleRef} style={{ overflow: 'auto', flex: 1, overflowWrap: 'anywhere' }}>
        <div style={{ padding: '24px 28px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5, color: 'var(--tx2)' }}>
            <span style={{ color: SEVERITY_COLOR[finding.severity], fontWeight: 600 }}>{finding.severity}</span>
            <span className={isGoodNews(finding) ? 'verified' : ''}>
              {verification}, {finding.runsText}
            </span>
          </div>
          <h2
            style={{
              margin: 0,
              fontSize: 21,
              lineHeight: 1.25,
              fontWeight: 600,
              letterSpacing: '-0.015em',
              textWrap: 'balance',
              overflowWrap: 'anywhere',
            }}
          >
            {finding.title}
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', color: 'var(--tx2)' }}>
            <span>
              Found by {finding.testerName}
              {finding.signInAs && ` as ${finding.signInAs}`} at {formatClock(finding.t)}
            </span>
            <span className="m">{finding.path}</span>
            <span className="m">{formatSize(viewport.w, viewport.h)}</span>
            {sentHistory.length > 0 && <span>{sentToText(finding)}</span>}
          </div>
          <VerdictNote finding={finding} />
          {finding.replayScreenshot && (
            <details>
              <summary>Screenshot at the blocked step</summary>
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  maxWidth: 540,
                  aspectRatio: String(finding.viewport.w / finding.viewport.h),
                }}
              >
                <Screenshot sessionId={finding.sessionId} file={finding.replayScreenshot} />
              </div>
            </details>
          )}
          <div className="bug-summary">
            <Section title="Expected">
              <p style={{ margin: 0, color: 'var(--tx2)' }}>{finding.expected}</p>
            </Section>
            <Section title="Actual">
              <p style={{ margin: 0 }}>{finding.actual}</p>
            </Section>
          </div>
          <AndroidComparison finding={finding} />
          {finding.regression && !finding.android && (
            <span style={{ overflowWrap: 'anywhere', color: 'var(--tx2)' }}>
              Regression check: {finding.regression.lastRun?.status ?? 'Not run'} · Expect “
              {finding.regression.expectedText}”
            </span>
          )}
        </div>
        <div
          style={{
            height: isPhone ? 560 : 420,
            flex: 'none',
            background: 'var(--well)',
            padding: '16px 28px',
            borderTop: '1px solid var(--line)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <button
            className="enlarge"
            aria-label="Enlarge screenshot"
            title="Enlarge"
            onClick={() => ui.set({ dialog: { mode: 'screenshot', id: finding.id } })}
          >
            <FindingScreenshot finding={finding} />
          </button>
        </div>
        <div
          style={{
            padding: '20px 28px 32px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
            gap: '24px 36px',
          }}
        >
          {finding.shorterSteps && (
            <Section title="Shorter replay">
              <ol>
                {finding.shorterSteps.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ol>
            </Section>
          )}
          <Section title="Steps to reproduce">
            <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5 }}>
              {finding.steps.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ol>
          </Section>
          <Section title="Evidence">
            <FindingEvidence finding={finding} />
          </Section>
        </div>
      </div>
      <FindingActions finding={finding} />
    </article>
  );
}
