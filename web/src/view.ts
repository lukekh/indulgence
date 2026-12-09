// A straight, front-facing 3/4 view from the back of the nave toward the altar.
//
// Screen x follows world x (across the endless row of bays); screen y follows world y, from
// the altar at the top of the screen back through rows of pews that continue below the
// bottom edge. Pews are horizontal and parallel; columns and priests stand up from their
// footprint, so things nearer the camera (larger y) are drawn later.

import { C } from '../../shared/constants';
import type { Box } from './damage';

export const TW = C.TILE_W_PX; // 16
export const TH = C.TILE_H_PX; // 12

/**
 * How the pixel-art base canvas maps onto the display. The integer scale is chosen so that
 * about 640 × 360 base pixels fit (a whole bay with both its arcades), then the base canvas
 * grows to cover the whole display, so larger windows simply see more of the cathedral.
 *
 * A phone is too narrow for that: fitting the whole bay would draw the art at a third of a
 * CSS pixel to each of its own. There the art is drawn at a whole CSS pixel if the pews and
 * both side aisles still fit, and the arcades are a drag away (see `panLimit`).
 */
export interface Viewport {
  scale: number;
  baseW: number;
  baseH: number;
  /** Display offset of base pixel (0, 0); zero or slightly negative. */
  offX: number;
  offY: number;
}

/** The least a screen may show, base px: across, the pews and both side aisles; down, the altar and every row of seats. */
export const MIN_VIEW_W_PX = 368;
export const MIN_VIEW_H_PX = 300;

/** `displayW` and `displayH` are in device pixels, of which `dpr` make a CSS pixel. */
export function viewportFor(displayW: number, displayH: number, dpr = 1): Viewport {
  // As designed: the largest whole scale at which a bay and both its arcades fit.
  const whole = Math.floor(Math.min(displayW / C.BASE_W_PX, displayH / C.BASE_H_PX));
  // On a small, dense screen: a CSS pixel to each base pixel, if the least it may show fits.
  const legible = Math.floor(Math.min(Math.round(dpr), displayW / MIN_VIEW_W_PX, displayH / MIN_VIEW_H_PX));
  const scale = Math.max(1, whole, legible);
  const baseW = Math.ceil(displayW / scale);
  const baseH = Math.ceil(displayH / scale);
  return { scale, baseW, baseH, offX: Math.floor((displayW - baseW * scale) / 2), offY: Math.floor((displayH - baseH * scale) / 2) };
}

/**
 * How far the camera may be dragged to either side, base px. A screen narrower than a bay
 * with both its arcades can be dragged across that much of the nave and no further; a screen
 * that already shows it all cannot be dragged.
 */
export function panLimit(vp: Pick<Viewport, 'baseW'>): number {
  return Math.max(0, Math.ceil((C.BASE_W_PX - vp.baseW) / 2));
}

export interface Camera {
  ox: number;
  oy: number;
  /** The viewer's own bay, the one centred on screen: some things are arranged around it. */
  bay: number;
  /**
   * Whether the screen is too narrow to show the arcades (see `panLimit`). The votive stands
   * its bay's priests use are then drawn beside the altar as well, where they are in view, and
   * that is where its priests light their candles.
   */
  narrow: boolean;
}

/** The middle of the bay a world x belongs to: the altar's centre line. */
export function bayCentreX(x: number): number {
  return Math.floor(x / C.BAY_W) * C.BAY_W + C.AISLE_CENTRE_X;
}

/**
 * Centred across on world x `fx`, with the altar at the very top of the screen. `pan` (base
 * px) looks that far to the right of it, or to the left if negative; the viewer's own bay
 * stays the one at `fx`.
 */
export function cameraFor(fx: number, vp: Pick<Viewport, 'baseW'>, pan = 0): Camera {
  return { ox: Math.round(vp.baseW / 2 - fx * TW - pan), oy: C.VIEW_TOP_PX, bay: Math.floor(fx / C.BAY_W), narrow: panLimit(vp) > 0 };
}

/**
 * The pan that keeps world x `x` at least `margin` base px inside the screen, moving `pan`
 * no further than it must, within `limit` either way. `fx` is where the camera is centred.
 */
export function panToKeep(x: number, fx: number, vp: Pick<Viewport, 'baseW'>, pan: number, limit: number, margin: number): number {
  const sx = vp.baseW / 2 + (x - fx) * TW - pan;
  const m = Math.min(margin, vp.baseW / 2);
  let next = pan;
  if (sx < m) next = pan - (m - sx);
  else if (sx > vp.baseW - m) next = pan + (sx - (vp.baseW - m));
  return Math.max(-limit, Math.min(limit, next));
}

/**
 * Whether the votive stand in `arcade` faces left. Every stand faces in toward the viewer's
 * own column of pews: those to its right face left, the rest face right. (Beside an altar,
 * where every stand faces down the nave, it is which side of the altar the stand is on: one
 * that faces left in its arcade stands to the right of the altar before it.)
 */
export function standFacesLeft(cam: Pick<Camera, 'bay'>, arcade: number): boolean {
  return arcade > cam.bay;
}

/** Base-canvas position of a world point on the floor. */
export function project(cam: Camera, x: number, y: number): [number, number] {
  return [Math.round(x * TW + cam.ox), Math.round(y * TH + cam.oy)];
}

export function unproject(cam: Camera, bx: number, by: number): [number, number] {
  return [(bx - cam.ox) / TW, (by - cam.oy) / TH];
}

/** Tile ranges that can appear on screen, with margins for tall things and wide pews. */
export function visibleTiles(cam: Camera, vp: Pick<Viewport, 'baseW' | 'baseH'>): { x0: number; x1: number; yMax: number } {
  const [xa] = unproject(cam, 0, 0);
  const [xb, yb] = unproject(cam, vp.baseW, vp.baseH + 80);
  return { x0: Math.floor(xa) - 3, x1: Math.ceil(xb) + 3, yMax: Math.ceil(yb) + 1 };
}

/** Painter's order: back to front by y, then by layer, then left to right. */
export interface Drawable {
  depth: number;
  layer: number;
  x?: number;
  /** Every pixel it may touch, if that is known: it is then left out of a part of the picture it is not in. */
  box?: Box;
  draw(ctx: CanvasRenderingContext2D): void;
}

export const LAYER = { floor: 0, furniture: 1, priest: 2, flame: 3 } as const;

export function sortDrawables(list: Drawable[]): Drawable[] {
  return list.sort((a, b) => a.depth - b.depth || a.layer - b.layer || (a.x ?? 0) - (b.x ?? 0));
}
