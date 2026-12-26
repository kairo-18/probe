import { join } from 'node:path';
import type { Settings } from '@probe/contract';

export function defaultSettings(dataDir: string): Settings {
  return {
    harness: null,
    modelRef: null,
    fixAgent: 'claude-code',
    testers: 3,
    budgetUsd: 5,
    verifyReplays: 3,
    localOnly: true,
    notifyCritical: true,
    recordingsDir: join(dataDir, 'recordings'),
    keepRecordings: '30 days',
    recordVideo: true,
    saveBodies: true,
    maskSecrets: true,
    theme: 'dark',
    harnessPaths: {},
  };
}
