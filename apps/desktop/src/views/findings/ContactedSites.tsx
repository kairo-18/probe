import type { AndroidSite } from '@probe/contract';
import { plural } from '../../lib/format.ts';

/** Not in the design: with internet, a failure can come from a server, and this says which ones there were. */
export function ContactedSites({ sites }: { sites: AndroidSite[] }) {
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>{plural(sites.length, 'connection')} to sites</summary>
      <p style={{ margin: '8px 0', color: 'var(--tx2)' }}>
        Google services on the emulator use the internet too, so not every site belongs to the app.
      </p>
      <ul className="m" style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflow: 'auto' }}>
        {sites.map(({ host, port, outcome }) => (
          <li key={`${host}:${port} ${outcome}`} style={{ overflowWrap: 'anywhere' }}>
            {host.includes(':') ? `[${host}]` : host}:{port}
            {outcome !== 'reached' && <span style={{ color: 'var(--warn)' }}> {OUTCOME_TEXT[outcome]}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

const OUTCOME_TEXT = { blocked: 'blocked by Probe', failed: 'no answer' };
