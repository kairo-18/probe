import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionSummary, Tester } from '@probe/contract';
import type { Store } from '../storage/store.ts';
import { elapsedMs } from './tester-clock.ts';

interface FrameOptions {
  session: SessionSummary;
  tester: Tester;
  store: Store;
  recordVideo: boolean;
  publishFrame: (testerId: string, jpeg: Buffer) => void;
}

/** One MJPEG stream per tester. Only frames already cleared for recording belong here. */
export function createFrameWriter({ session, tester, store, recordVideo, publishFrame }: FrameOptions) {
  let offset = 0;
  return (jpeg: Buffer) => {
    publishFrame(tester.id, jpeg);
    if (!recordVideo) return;
    appendFileSync(join(store.sessionFolder(session.id), tester.id + '.mjpeg'), jpeg);
    store.saveFrame(session.id, { testerId: tester.id, t: elapsedMs(tester), offset, length: jpeg.length });
    offset += jpeg.length;
    tester.hasFrames = true;
  };
}
