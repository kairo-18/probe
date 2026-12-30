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
import { EngineClient, type Endpoint } from './api/engine-client.ts';
import { messageOf } from './api/client.ts';
import { App } from './app/App.tsx';
import { bridge } from './bridge.ts';
import { data } from './state/data-store.ts';
import { connectClient, connectDesktopShell } from './state/engine-connection.ts';
import { editForm } from './state/form.ts';

const query = new URLSearchParams(location.search);

async function connect(): Promise<void> {
  if (query.has('mock')) await connectToMock();
  else await connectToEngine();
}

async function connectToMock(): Promise<void> {
  const { createMock } = await import('./mock/index.ts');
  const mock = await createMock(query);
  if (mock.draft && query.get('state') !== 'empty') editForm(mock.draft);
  connectClient(mock);
}

const LOOPBACK_ENGINE_URL = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/;

/** The address comes from the query in a browser, and from the shell in the app. */
async function connectToEngine(): Promise<void> {
  let engineClient: EngineClient | null = null;
  const connectTo = (endpoint: Endpoint) => {
    if (engineClient) engineClient.moveTo(endpoint);
    else {
      engineClient = new EngineClient(endpoint);
      connectClient(engineClient);
    }
  };
  const url = query.get('engine');
  if (url) {
    if (!LOOPBACK_ENGINE_URL.test(url)) {
      data.set({ phase: 'failed', problem: 'Only loopback engine URLs are allowed.' });
      return;
    }
    const token = query.get('token') ?? '';
    if (query.has('token')) {
      const cleaned = new URL(location.href);
      cleaned.searchParams.delete('token');
      history.replaceState(null, '', cleaned.pathname + cleaned.search + cleaned.hash);
    }
    connectTo({ url, token });
  } else if (bridge) {
    bridge.onEngine(connectTo);
    connectTo(await bridge.engine());
  } else data.set({ phase: 'absent' });
}

createRoot(document.getElementById('root')!).render(<App />);
connectDesktopShell();
connect().catch((error: unknown) => data.set({ phase: 'failed', problem: messageOf(error) }));
