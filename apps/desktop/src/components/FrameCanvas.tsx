import { memo, useEffect, useRef } from 'react';
import { client } from '../api/client.ts';
import { FrameRecording } from '../lib/frame-recording.ts';
import { frameAt } from '../lib/frames.ts';
import { GLIDE_MS } from '../lib/live-activity.ts';
import { data } from '../state/data-store.ts';
import { player } from '../state/player.ts';
import { FILL_STAGE } from './Screenshot.tsx';

/** Live frames go straight from the socket to a canvas; no React render per frame. */
export const LiveFrames = memo(function LiveFrames({ testerId, hidden }: { testerId: string; hidden?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current) return drawLiveFrames(canvasRef.current, testerId);
  }, [testerId]);
  return (
    <canvas
      ref={canvasRef}
      data-live={testerId}
      style={{ ...FILL_STAGE, visibility: 'hidden', display: hidden ? 'none' : 'block' }}
    />
  );
});

/** Draws the frame at the playhead over the step screenshot, which stays as the fallback. */
export const RecordedFrames = memo(function RecordedFrames({
  sessionId,
  testerId,
  isGrowing,
}: {
  sessionId: string;
  testerId: string;
  /** The tester still runs, so frames are added. */
  isGrowing: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current)
      return drawRecordedFrames(canvasRef.current, new FrameRecording(sessionId, testerId), isGrowing);
  }, [sessionId, testerId, isGrowing]);
  return <canvas ref={canvasRef} data-frames={testerId} style={{ ...FILL_STAGE, visibility: 'hidden' }} />;
});

/** Returns the function that stops drawing. */
function drawLiveFrames(canvas: HTMLCanvasElement, testerId: string): () => void {
  let isStopped = false;
  let isDrawing = false;
  let newestWaiting: Blob | null = null;
  let glideTimer: ReturnType<typeof setTimeout> | undefined;

  const draw = async (jpeg: Blob) => {
    isDrawing = true;
    try {
      await paintJpeg(canvas, jpeg, () => !isStopped);
    } catch {
      /* a damaged frame: the next one replaces it */
    }
    isDrawing = false;
    drawWaiting();
  };
  // Decoding slower than the stream, or the pointer still on its way: only the newest frame matters.
  const drawWaiting = () => {
    if (!newestWaiting || isDrawing || isStopped || glideTimer) return;
    const next = newestWaiting;
    newestWaiting = null;
    void draw(next);
  };
  const stopWatching = client().watchTester(testerId, (jpeg) => {
    newestWaiting = jpeg;
    drawWaiting();
  });

  // The effect of an action must not show before the pointer has reached its target.
  let lastAction = data.get().startedActions[testerId];
  const stopFollowing = data.subscribe(() => {
    const action = data.get().startedActions[testerId];
    if (action === lastAction) return;
    lastAction = action;
    clearTimeout(glideTimer);
    glideTimer = setTimeout(() => {
      glideTimer = undefined;
      drawWaiting();
    }, GLIDE_MS);
  });
  return () => {
    isStopped = true;
    clearTimeout(glideTimer);
    stopFollowing();
    stopWatching();
  };
}

/** Follows the playhead. Returns the function that stops drawing. */
function drawRecordedFrames(canvas: HTMLCanvasElement, recording: FrameRecording, isGrowing: boolean): () => void {
  let isStopped = false;
  let isDrawing = false;
  let isReloading = false;
  let shownFrame = -1;
  const frameAtPlayhead = () => frameAt(recording.frames, player.get().positionMs);

  const reloadIfNeeded = () => {
    const lastFrame = recording.frames.at(-1);
    const isPastEnd = !lastFrame || player.get().positionMs > lastFrame.t;
    if (!isGrowing || isReloading || !recording.isStale() || !isPastEnd) return;
    isReloading = true;
    recording
      .load()
      .catch(() => {})
      .finally(() => {
        isReloading = false;
        void update();
      });
  };

  const update = async () => {
    if (isDrawing || isStopped) return;
    const frame = frameAtPlayhead();
    reloadIfNeeded();
    if (frame < 0 || !recording.file) {
      canvas.style.visibility = 'hidden';
      shownFrame = -1;
      return;
    }
    if (frame === shownFrame) return;
    isDrawing = true;
    try {
      const isPainted = await paintJpeg(canvas, await recording.readJpeg(frame), () => !isStopped);
      if (isPainted) shownFrame = frame;
    } catch {
      canvas.style.visibility = 'hidden';
      shownFrame = frame;
    }
    isDrawing = false;
    const hasPlayheadMoved = frameAtPlayhead() !== frame;
    if (!isStopped && hasPlayheadMoved) void update();
  };

  recording.load().then(
    () => void update(),
    () => {},
  );
  const unsubscribe = player.subscribe(() => void update());
  return () => {
    isStopped = true;
    unsubscribe();
  };
}

/** Returns false when the picture is no longer wanted once it is decoded. */
async function paintJpeg(canvas: HTMLCanvasElement, jpeg: Blob, isStillWanted: () => boolean): Promise<boolean> {
  const bitmap = await createImageBitmap(jpeg);
  const isWanted = isStillWanted();
  if (isWanted) {
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    canvas.getContext('2d', { alpha: false })?.drawImage(bitmap, 0, 0);
    canvas.style.visibility = 'visible';
  }
  bitmap.close();
  return isWanted;
}
