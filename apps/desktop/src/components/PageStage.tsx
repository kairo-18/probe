import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Box } from '@probe/contract';
import { fitPage, layoutCursor, layoutOverlay, type Overlay, type PageFit } from '../lib/stage.ts';

const ACTION_COLOR = '#74C7E5';
const BUG_COLOR = '#FF8160';

interface PageStageProps {
  /** Size of the page in its own pixels. */
  w: number;
  h: number;
  alt: string;
  /** The element a step or bug is about. */
  box?: Box | null;
  tag?: string;
  isBug?: boolean;
  pointer?: { x: number; y: number } | null;
  /** Where the pointer waits when there is no box, so that it can travel to the next one. */
  restingPointer?: { x: number; y: number } | null;
  /** Changes with every press of the pointer, which then shows a ring. */
  pressKey?: number;
  /** How long the pointer travels. */
  glideMs?: number;
  alignTop?: boolean;
  children: ReactNode;
}

/** A page scaled to fit, with the recorded target drawn over it in page pixels. */
export function PageStage(props: PageStageProps) {
  const {
    w,
    h,
    alt,
    box,
    tag = '',
    isBug = false,
    pointer,
    restingPointer,
    pressKey,
    glideMs,
    alignTop,
    children,
  } = props;
  const { containerRef, fit } = usePageFit(w, h, alignTop);
  const { scale, left, top } = fit;
  const overlay = box && scale ? layoutOverlay({ box, tag, pointer }, { w, h }, scale) : null;
  const restingCursor = restingPointer && scale ? layoutCursor(restingPointer, scale) : null;
  const cursor = isBug ? null : (overlay?.cursor ?? restingCursor);
  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={alt}
      style={{
        width: '100%',
        height: '100%',
        minHeight: 40,
        position: 'relative',
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left,
          top,
          width: w,
          height: h,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
          overflow: 'hidden',
          visibility: scale ? undefined : 'hidden',
          ['--inv' as string]: scale ? 1 / scale : 1,
          ['--glide' as string]: glideMs === undefined ? undefined : `${glideMs}ms`,
        }}
      >
        {children}
        {overlay && <TargetOverlay overlay={overlay} tag={tag} isBug={isBug} />}
        {cursor && <Crosshair {...cursor} pressKey={pressKey} />}
      </div>
    </div>
  );
}

/** Follows the size of the container. The scale is 0 until it is known. */
function usePageFit(w: number, h: number, alignTop?: boolean) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<PageFit>({ scale: 0, left: 0, top: 0 });
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const next = fitPage({ w: container.clientWidth, h: container.clientHeight }, { w, h }, alignTop);
      setFit((previous) => (isSameFit(previous, next) ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [w, h, alignTop]);
  return { containerRef, fit };
}

const isSameFit = (a: PageFit, b: PageFit) => a.scale === b.scale && a.left === b.left && a.top === b.top;

function TargetOverlay({ overlay, tag, isBug }: { overlay: Overlay; tag: string; isBug: boolean }) {
  const color = isBug ? BUG_COLOR : ACTION_COLOR;
  return (
    <>
      <div
        className="mv"
        data-overlay="box"
        style={{
          position: 'absolute',
          left: overlay.box.x,
          top: overlay.box.y,
          width: overlay.box.w,
          height: overlay.box.h,
          border: `${overlay.border}px solid ${color}`,
          borderRadius: 8,
        }}
      />
      {tag && (
        <div
          className="mv"
          style={{
            position: 'absolute',
            left: overlay.tag.x,
            top: overlay.tag.y,
            background: color,
            color: '#121416',
            font: `600 ${overlay.tag.size}px 'IBM Plex Mono', monospace`,
            padding: '0.25em 0.6em',
            borderRadius: 4,
            whiteSpace: 'nowrap',
            letterSpacing: 0,
          }}
        >
          {tag}
        </div>
      )}
    </>
  );
}

/** Where the pointer acted. */
function Crosshair({ x, y, size, pressKey }: Overlay['cursor'] & { pressKey?: number }) {
  return (
    <svg
      className="mv"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      style={{ position: 'absolute', left: x, top: y, overflow: 'visible' }}
    >
      {pressKey !== undefined && (
        <circle key={pressKey} className="press" cx="20" cy="20" r="11" fill="none" stroke={ACTION_COLOR} />
      )}
      <circle cx="20" cy="20" r="11" fill="rgba(18,20,22,.18)" stroke="#121416" strokeWidth="5" />
      <circle cx="20" cy="20" r="11" fill="none" stroke="#fff" strokeWidth="2.2" />
      <path d="M20 1v10M20 29v10M1 20h10M29 20h10" stroke="#121416" strokeWidth="5" />
      <path d="M20 1v10M20 29v10M1 20h10M29 20h10" stroke="#fff" strokeWidth="2.2" />
    </svg>
  );
}
