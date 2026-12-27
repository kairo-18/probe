import { type ReactNode, useEffect, useRef } from 'react';
import type { Finding } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { PageStage } from '../../components/PageStage.tsx';
import { Screenshot } from '../../components/Screenshot.tsx';
import { formatClock, sentToText, SEVERITY_COLOR } from '../../lib/format.ts';
import { openAgentDialog, openExportDialog } from '../../state/finding-dialogs.ts';
import { triageSelected, verifyAgain } from '../../state/findings.ts';
import { ui } from '../../state/ui.ts';
import { replayFinding } from '../../state/replay.ts';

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
  const articleRef = useRef<HTMLElement>(null);
  useEffect(() => {
    articleRef.current?.scrollTo(0, 0);
  }, [finding.id]);
  return (
    <article
      ref={articleRef}
      aria-label="Bug"
      style={{
        flex: '1 1 0',
        minHeight: 0,
        minWidth: 0,
        maxHeight: '100%',
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ padding: '20px 28px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5, color: 'var(--tx2)' }}>
          <span style={{ color: SEVERITY_COLOR[finding.severity], fontWeight: 600 }}>{finding.severity}</span>
          <span className={verification === 'Verified' ? 'verified' : ''}>
            {verification}, {finding.runsText}
          </span>
          <span>
            Found by {finding.testerName}
            {finding.signInAs && ` as ${finding.signInAs}`} at {formatClock(finding.t)}
          </span>
          <span className="m">{finding.path}</span>
          {sentHistory.length > 0 && <span>{sentToText(finding)}</span>}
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
        {verification !== 'Verifying' && finding.verificationNote && (
          <div style={{ color: 'var(--tx2)' }}>{finding.verificationNote}</div>
        )}
        <FindingActions finding={finding} />
        {(verification === 'Verified' || finding.wasVerified) && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              className="b"
              onClick={() =>
                ui.set({
                  dialog: { mode: 'saveCheck', id: finding.id, expectedText: finding.regression?.expectedText ?? '' },
                })
              }
            >
              {finding.regression ? 'Edit regression check' : 'Save regression check'}
            </button>
            {finding.regression && (
              <span style={{ overflowWrap: 'anywhere' }}>
                {finding.regression.lastRun?.status ?? 'Not run'} · Expect “{finding.regression.expectedText}”
              </span>
            )}
          </div>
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
        <PageStage
          key={finding.id}
          w={viewport.w}
          h={viewport.h}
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
      </div>
      <div
        style={{
          padding: '20px 28px 32px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
          gap: '24px 36px',
        }}
      >
        <Section title="Expected">
          <p style={{ margin: 0, color: 'var(--tx2)' }}>{finding.expected}</p>
        </Section>
        <Section title="Actual">
          <p style={{ margin: 0 }}>{finding.actual}</p>
        </Section>
        <Section title="Steps to reproduce">
          <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5 }}>
            {finding.steps.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ol>
        </Section>
        <Section title="Evidence">
          <div className="m" style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--tx2)' }}>
            {finding.evidence.map((line, index) => (
              <span key={index}>{line}</span>
            ))}
          </div>
          {finding.where && (
            <div style={{ marginTop: 12, color: 'var(--tx2)' }}>
              Likely source{' '}
              <span className="m" style={{ color: 'var(--tx)' }}>
                {finding.where}
              </span>
            </div>
          )}
        </Section>
      </div>
    </article>
  );
}

function FindingActions({ finding }: { finding: Finding }) {
  const { triage, verification, sentHistory } = finding;
  const mayBeFixed = verification === 'Verified' && sentHistory.length > 0;
  const canVerifyAgain = (verification !== 'Verifying' && verification !== 'Verified') || mayBeFixed;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      <button
        className={'b' + (triage === 'accepted' ? '' : ' p')}
        onClick={() => triageSelected('accepted')}
        title="A"
      >
        {triage === 'accepted' ? 'Reopen' : 'Accept'}
      </button>
      <button className="b" onClick={() => triageSelected('dismissed')} title="D">
        {triage === 'dismissed' ? 'Reopen' : 'Dismiss'}
      </button>
      <button className="b" onClick={() => openAgentDialog(finding)} title="S">
        Send to coding agent
      </button>
      <button className="b jump" onClick={() => replayFinding(finding)} title="R">
        <Icon name="play" />
        Replay from {formatClock(finding.t)}
      </button>
      {canVerifyAgain && (
        <button className="b" onClick={() => verifyAgain(finding)}>
          Verify again
        </button>
      )}
      <button className="b" popoverTarget="finding-more">
        More
      </button>
      <div key={finding.id} id="finding-more" popover="auto">
        <button
          className="b"
          popoverTarget="finding-more"
          popoverTargetAction="hide"
          onClick={() => openExportDialog([finding.id])}
          title="E"
        >
          Export
        </button>
      </div>
    </div>
  );
}
