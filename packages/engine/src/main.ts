// The engine as a process of its own. The desktop shell starts it and learns its address from the "ready" message.
import { isRunByShell, runEngineProcess } from './engine/engine-process.ts';
import { defaultDataDir, startEngine } from './engine/start-engine.ts';

export { startEngine };

if (isRunByShell || import.meta.main)
  void runEngineProcess({ dataDir: defaultDataDir() }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
