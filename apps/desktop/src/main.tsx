import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-ext-400.css';
import '@fontsource/ibm-plex-sans/latin-ext-600.css';
import '@fontsource/ibm-plex-mono/latin-ext-400.css';
import './styles/probe.css';
import './styles/app.css';
import { createRoot } from 'react-dom/client';
import { EngineClient, type Endpoint } from './api/real.ts';
import { App } from './app/App.tsx';
import { bridge } from './bridge.ts';
import { bindShell, boot, data } from './state/actions.ts';
import { edit } from './state/form.ts';

const q = new URLSearchParams(location.search);
createRoot(document.getElementById('root')!).render(<App />);

async function start(): Promise<void> {
  if (q.has('mock')) {
    const { createMock } = await import('./mock/index.ts');
    const mock = await createMock(q);
    if (mock.draft && q.get('state') !== 'empty') edit(mock.draft);
    boot(mock);
    return;
  }
  const url = q.get('engine');
  let at: Endpoint | null = url ? { url, token: q.get('token') ?? '' } : null;
  let c: EngineClient | null = null;
  const use = (next: Endpoint) => { if (c) c.moveTo(next); else boot((c = new EngineClient(next))); };
  if (!url) bridge?.onEngine(use);
  if (!at && bridge) at = await bridge.engine();
  if (at) use(at); else data.set({ phase: 'absent' });
}
bindShell();
start().catch((e: unknown) => data.set({ phase: 'failed', problem: e instanceof Error ? e.message : String(e) }));
