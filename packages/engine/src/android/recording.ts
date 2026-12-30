import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AndroidAction, Box, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { createFrameWriter } from '../tester/frame-writer.ts';
import { elapsedMs } from '../tester/tester-clock.ts';
import type { SessionManagerOptions } from '../sessions/session-manager.ts';
import type { AndroidScreen } from './device.ts';

export function describeAction(action: AndroidAction) {
  if (action.kind === 'tap') return { verb: 'tap', target: action.target } as const;
  if (action.kind === 'hold') return { verb: 'tap', target: action.target, detail: 'Held for a second' } as const;
  if (action.kind === 'type') return { verb: 'type', target: action.target, detail: action.text } as const;
  if (action.kind === 'back') return { verb: 'go back', target: 'Back' } as const;
  return {
    verb: 'scroll to',
    target: `Swipe ${action.direction}${action.target ? ` on ${action.target}` : ''}`,
  } as const;
}

interface Step {
  verb: ProbeEvent['verb'];
  target: string;
  detail?: string;
  box?: Box | null;
  mismatch?: boolean;
  hasFailed?: boolean;
  startedAt: number;
}

export function createRecording(
  session: SessionSummary,
  tester: Tester,
  { store, publishFrame, publishAction }: SessionManagerOptions,
) {
  const folder = store.sessionFolder(session.id);
  const publish = createFrameWriter({ session, tester, store, publishFrame, recordVideo: store.settings.recordVideo });
  let k = 0;
  return {
    announce(action: AndroidAction, box: Box | null) {
      publishAction(session.id, { testerId: tester.id, k, ...describeAction(action), box, remark: '' });
    },
    nextStep: () => k,
    save(step: Step, screen: AndroidScreen) {
      const { verb, target, detail = '', box = null, mismatch = false, hasFailed = false, startedAt } = step;
      const id = crypto.randomUUID();
      const screenshot = screen.jpeg ? id + '.jpg' : null;
      if (screen.jpeg && screenshot) {
        writeFileSync(join(folder, screenshot), screen.jpeg, { mode: 0o600 });
        publish(screen.jpeg);
      }
      const event: ProbeEvent = {
        id,
        testerId: tester.id,
        k: k++,
        t: elapsedMs(tester),
        kind: verb === 'check' ? 'obs' : 'act',
        verb,
        target,
        detail,
        ok: !mismatch && !hasFailed,
        url: session.targetUrl,
        path: session.android!.packageName,
        box,
        pointer: box && verb === 'tap' ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : null,
        screenshot,
        tool: {
          name: 'android_' + verb.replaceAll(' ', '_'),
          input: { target },
          result: { detail },
          durationMs: Date.now() - startedAt,
        },
        findingId: mismatch ? crypto.randomUUID() : null,
        mapNodeId: null,
      };
      store.saveEvent(session.id, event);
      tester.now = target;
      store.saveSession(session);
      return event;
    },
  };
}
