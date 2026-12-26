import { type ReactNode, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Box } from '@probe/contract';
import { client } from '../api/client.ts';
import { chunkOf, type FrameRef, frameAt } from '../lib/frames.ts';
import { type Fit, fit, overlay } from '../lib/stage.ts';
import { player } from '../state/player.ts';

interface StageProps { w: number; h: number; alt: string; box?: Box | null; tag?: string; bug?: boolean; pointer?: { x: number; y: number } | null; top?: boolean; children: ReactNode }
/** A page scaled to fit, with the recorded target drawn over it in page pixels. */
export function Stage({ w, h, alt, box, tag = '', bug, pointer, top, children }: StageProps) {
  const root = useRef<HTMLDivElement>(null);
  const [f, setFit] = useState<Fit>({ k: 0, ox: 0, oy: 0 });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => { const n = fit(el.clientWidth, el.clientHeight, w, h, top); setFit((o) => (o.k === n.k && o.ox === n.ox && o.oy === n.oy ? o : n)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h, top]);
  const o = box && f.k ? overlay(box, tag, f.k, w, h, pointer) : null;
  const color = bug ? '#FF8160' : '#74C7E5';
  return (
    <div ref={root} role="img" aria-label={alt} style={{ width: '100%', height: '100%', minHeight: 40, position: 'relative', overflow: 'hidden', pointerEvents: 'none' }}>
      <div aria-hidden="true" style={{ position: 'absolute', left: f.ox, top: f.oy, width: w, height: h, transform: `scale(${f.k})`, transformOrigin: '0 0', overflow: 'hidden', visibility: f.k ? undefined : 'hidden', ['--inv' as string]: f.k ? 1 / f.k : 1 }}>
        {children}
        {o && <>
          <div className="mv" data-overlay="box" style={{ position: 'absolute', left: o.box.x, top: o.box.y, width: o.box.w, height: o.box.h, border: `${o.border}px solid ${color}`, borderRadius: 8 }} />
          {!bug && <svg className="mv" width={o.cursor.size} height={o.cursor.size} viewBox="0 0 40 40" style={{ position: 'absolute', left: o.cursor.x, top: o.cursor.y, overflow: 'visible' }}>
            <circle cx="20" cy="20" r="11" fill="rgba(18,20,22,.18)" stroke="#121416" strokeWidth="5" /><circle cx="20" cy="20" r="11" fill="none" stroke="#fff" strokeWidth="2.2" />
            <path d="M20 1v10M20 29v10M1 20h10M29 20h10" stroke="#121416" strokeWidth="5" /><path d="M20 1v10M20 29v10M1 20h10M29 20h10" stroke="#fff" strokeWidth="2.2" />
          </svg>}
          {tag && <div className="mv" style={{ position: 'absolute', left: o.tag.x, top: o.tag.y, background: color, color: '#121416', font: `600 ${o.tag.size}px 'IBM Plex Mono', monospace`, padding: '0.25em 0.6em', borderRadius: 4, whiteSpace: 'nowrap', letterSpacing: 0 }}>{tag}</div>}
        </>}
      </div>
    </div>
  );
}

const FILL = { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' } as const;
/** Text on an empty stage; the page is scaled, so the type is scaled back to stay readable. */
const Note = ({ children }: { children: ReactNode }) => <div style={{ ...FILL, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8F9299', fontSize: 'calc(13px * var(--inv, 1))', textAlign: 'center', padding: '5%', overflowWrap: 'anywhere', background: '#121416' }}>{children}</div>;

/** A stored screenshot. The previous one stays until the next has loaded, so stepping does not flash. */
export const Shot = memo(function Shot({ sessionId, file, empty }: { sessionId: string; file: string | null; empty?: string }) {
  const url = file && !client().picture ? client().artifactUrl(sessionId, file) : null;
  const [shown, setShown] = useState<{ url: string | null; gone: boolean }>({ url: null, gone: false });
  useEffect(() => {
    if (!url) return;
    let live = true;
    const img = new Image();
    img.src = url;
    img.decode().then(() => { if (live) setShown({ url, gone: false }); }, () => { if (live) setShown({ url: null, gone: true }); });
    return () => { live = false; };
  }, [url]);
  if (!file) return <Note>{empty ?? 'No screenshot for this step'}</Note>;
  const drawn = client().picture?.(file);
  if (drawn) return <>{drawn}</>;
  if (shown.gone) return <Note>This screenshot is no longer stored</Note>;
  return shown.url ? <img src={shown.url} alt="" style={FILL} /> : <div style={{ ...FILL, background: '#121416' }} />;
});

function paint(canvas: HTMLCanvasElement, bmp: ImageBitmap): void {
  if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
  canvas.getContext('2d', { alpha: false })?.drawImage(bmp, 0, 0);
}

/** Live frames go straight from the socket to a canvas; no React render per frame. */
export const LiveFrames = memo(function LiveFrames({ testerId, hidden }: { testerId: string; hidden?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let busy = false, waiting: Blob | null = null, live = true;
    const draw = async (jpeg: Blob) => {
      busy = true;
      try { const bmp = await createImageBitmap(jpeg); if (live) { paint(canvas, bmp); canvas.style.visibility = 'visible'; } bmp.close(); } catch { /* a damaged frame: the next one replaces it */ }
      busy = false;
      // Decoding slower than the stream: only the newest frame matters.
      if (waiting && live) { const n = waiting; waiting = null; void draw(n); }
    };
    const stop = client().watchTester(testerId, (jpeg) => { if (busy) waiting = jpeg; else void draw(jpeg); });
    return () => { live = false; stop(); };
  }, [testerId]);
  return <canvas ref={ref} data-live={testerId} style={{ ...FILL, visibility: 'hidden', display: hidden ? 'none' : 'block' }} />;
});

/** Recorded frames of one tester, fetched in runs with Range requests. */
class Track {
  frames: FrameRef[] = [];
  file: string | null = null;
  #chunks = new Map<number, Promise<ArrayBuffer>>();
  #session: string; #tester: string; #loadedAt = 0;
  constructor(session: string, tester: string) { this.#session = session; this.#tester = tester; }
  async load(): Promise<void> {
    this.#loadedAt = Date.now();
    const r = await client().call('session.frames', { id: this.#session, testerId: this.#tester });
    // The last run may have been fetched while it was still short.
    if (r.frames.length !== this.frames.length && this.frames.length) this.#chunks.delete(chunkOf(this.frames, this.frames.length - 1).first);
    this.file = r.file; this.frames = r.frames;
  }
  stale(): boolean { return Date.now() - this.#loadedAt > 3000; }
  #run(i: number): Promise<ArrayBuffer> {
    const c = chunkOf(this.frames, i);
    let p = this.#chunks.get(c.first);
    if (!p) {
      p = client().readRange(this.#session, this.file!, c.offset, c.length);
      p.catch(() => this.#chunks.delete(c.first));
    } else this.#chunks.delete(c.first);
    this.#chunks.set(c.first, p);
    while (this.#chunks.size > 8) this.#chunks.delete(this.#chunks.keys().next().value!);
    return p;
  }
  async jpeg(i: number): Promise<Blob> {
    const f = this.frames[i]!, c = chunkOf(this.frames, i), buf = await this.#run(i);
    if (i > (c.first + c.last) / 2 && c.last + 1 < this.frames.length) this.#run(c.last + 1).catch(() => {});
    return new Blob([new Uint8Array(buf, f.offset - c.offset, f.length)], { type: 'image/jpeg' });
  }
}
/** Draws the frame at the playhead over the step screenshot, which stays as the fallback. */
export const RecordedFrames = memo(function RecordedFrames({ sessionId, testerId, growing }: { sessionId: string; testerId: string; growing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const track = new Track(sessionId, testerId);
    let live = true, shown = -1, busy = false, loading = false;
    const update = async () => {
      if (busy || !live) return;
      const { rt } = player.get(), i = frameAt(track.frames, rt);
      const last = track.frames.at(-1);
      if (growing && !loading && track.stale() && (!last || rt > last.t)) { loading = true; track.load().catch(() => {}).finally(() => { loading = false; void update(); }); }
      if (i < 0 || !track.file) { canvas.style.visibility = 'hidden'; shown = -1; return; }
      if (i === shown) return;
      busy = true;
      try { const bmp = await createImageBitmap(await track.jpeg(i)); if (live) { paint(canvas, bmp); canvas.style.visibility = 'visible'; shown = i; } bmp.close(); } catch { canvas.style.visibility = 'hidden'; shown = i; }
      busy = false;
      if (live && frameAt(track.frames, player.get().rt) !== i) void update();
    };
    track.load().then(() => void update(), () => {});
    const off = player.subscribe(() => void update());
    return () => { live = false; off(); };
  }, [sessionId, testerId, growing]);
  return <canvas ref={ref} data-frames={testerId} style={{ ...FILL, visibility: 'hidden' }} />;
});
