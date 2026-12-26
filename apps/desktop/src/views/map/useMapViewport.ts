import { type PointerEvent, useEffect, useLayoutEffect, useRef } from 'react';
import type { MapNode } from '@probe/contract';
import { trackPointer } from '../../lib/drag.ts';
import { fitView, type MapViewport, zoomAt } from '../../lib/mapview.ts';
import { registerMapCanvas, unregisterMapCanvas, zoomMap } from '../../state/map-canvas.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';

const INITIAL_VIEW: MapViewport = { x: 0, y: 0, k: 1 };
/** Some mice report wheel movement in lines instead of pixels. */
const PIXELS_PER_LINE = 16;

/** Pan and zoom. While testers discover pages the view keeps fitting, until the user moves it. */
export function useMapViewport(nodes: MapNode[]) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const wasMovedByUser = useRef(false);
  const latestNodes = useRef(nodes);
  latestNodes.current = nodes;
  const view = useStore(ui, (state) => state.mapView) ?? INITIAL_VIEW;

  const fit = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    wasMovedByUser.current = false;
    ui.set({ mapView: fitView(latestNodes.current, canvas.clientWidth, canvas.clientHeight) });
  };

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      registerMapCanvas({ width: canvas.clientWidth, height: canvas.clientHeight, fit });
      if (!wasMovedByUser.current && canvas.clientWidth) fit();
    };
    wasMovedByUser.current = !!ui.get().mapView;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      wasMovedByUser.current = true;
      ui.set(({ mapView }) => (mapView ? { mapView: moveByWheel(mapView, event, canvas) } : {}));
    };
    // React's wheel listener is passive and could not prevent the page from scrolling.
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      observer.disconnect();
      canvas.removeEventListener('wheel', handleWheel);
      unregisterMapCanvas();
    };
    // `fit` only uses refs.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!wasMovedByUser.current) fit();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  const startPanning = (event: PointerEvent<HTMLElement>) => {
    const isOnButton = (event.target as Element).closest('button');
    if (event.button !== 0 || isOnButton) return;
    const grabbedX = event.clientX - view.x;
    const grabbedY = event.clientY - view.y;
    const canvas = event.currentTarget;
    wasMovedByUser.current = true;
    canvas.style.cursor = 'grabbing';
    trackPointer(
      ({ clientX, clientY }) =>
        ui.set(({ mapView }) =>
          mapView ? { mapView: { ...mapView, x: clientX - grabbedX, y: clientY - grabbedY } } : {},
        ),
      () => {
        canvas.style.cursor = 'grab';
      },
    );
  };
  const zoomBy = (change: number) => {
    wasMovedByUser.current = true;
    zoomMap(change);
  };

  return { canvasRef, view, startPanning, zoomBy, fit };
}

/** The wheel pans; a pinch, or Ctrl and the wheel, zooms at the pointer. */
function moveByWheel(view: MapViewport, event: WheelEvent, canvas: HTMLElement): MapViewport {
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? PIXELS_PER_LINE : 1;
  if (!event.ctrlKey && !event.metaKey)
    return { ...view, x: view.x - event.deltaX * unit, y: view.y - event.deltaY * unit };
  const area = canvas.getBoundingClientRect();
  const scale = view.k * Math.exp(-event.deltaY * unit * 0.01);
  return zoomAt(view, scale, event.clientX - area.left, event.clientY - area.top);
}
