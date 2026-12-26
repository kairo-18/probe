import { stepZoom, zoomAt } from '../lib/mapview.ts';
import { ui } from './ui.ts';

interface MapCanvas {
  width: number;
  height: number;
  /** Brings the whole map into view. */
  fit: () => void;
}
const NO_CANVAS: MapCanvas = { width: 0, height: 0, fit: () => {} };

/** The canvas on screen, so that shortcuts can act on it. */
let canvas = NO_CANVAS;
export const registerMapCanvas = (visibleCanvas: MapCanvas): void => {
  canvas = visibleCanvas;
};

export const unregisterMapCanvas = (): void => {
  canvas = NO_CANVAS;
};

export const fitMap = (): void => canvas.fit();
/** Zooms around the middle of the canvas. */
export const zoomMap = (change: number): void =>
  ui.set(({ mapView }) =>
    mapView ? { mapView: zoomAt(mapView, stepZoom(mapView.k, change), canvas.width / 2, canvas.height / 2) } : {},
  );
export const panMap = (x: number, y: number): void =>
  ui.set(({ mapView }) => (mapView ? { mapView: { ...mapView, x: mapView.x + x, y: mapView.y + y } } : {}));
