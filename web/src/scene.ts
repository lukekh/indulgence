// The cathedral, seen straight on from the back of the nave: an altar at the top of each
// bay, rows of plain pews running on below the screen, arcade columns down both sides,
// votive stands down the arcades (and, on a narrow screen, beside the altar). Everything is
// drawn in near-neutral greys; the dither pass (dither.ts) turns it into a few dark tones,
// and the only colour in the scene is light through unseen stained-glass windows (glass.ts)
// high in the walls.

import { C, type CandleName } from '../../shared/constants';
import { LAYER, project, standFacesLeft, unproject, TH, TW, type Camera, type Drawable } from './view';
import { altarSlotPoint, altarStandX, slotPoint, standCopies, ALTAR_STAND, STAND_REPEAT_Y, type StandSpot } from './motion';
import { blur, saturate, designFor, dominantGlass, lancet, lightThrough, rasterise, toBytes, LANCET_LENGTH, type Rgb, type WindowDesign } from './glass';
import { muted, COLOUR } from './dither';
import type { Box } from './damage';

const BAY_W = C.BAY_W;

/** How bright the nave is away from any candle and any window (0 … 1). */
export const AMBIENT = 0.25;
/**
 * How much the windows brighten what their light falls on, before the dither: this much of
 * the light's own opacity there (GLOW_FLOOR_ALPHA in a pool, a quarter of it in its halo) is
 * added to AMBIENT. So the nave is at its brightest in the pools and dim away from them.
 */
export const WINDOW_LIFT = 0.9;
/** How bright a candle burns, against the power its light is given: a little under full. */
export const CANDLE_BRIGHTNESS = 0.85;

/**
 * How much of the cathedral's own colour shows on screen: the brown of its pews, the warmth
 * of its candlelight, the gold of its flames. The dither lets COLOUR of anything through
 * (dither.ts), which is what the robes get; the building is quieter than the people in it,
 * so its colours are drawn that much nearer grey (`quiet`).
 */
export const CATHEDRAL_COLOUR = 0.2;
const CATHEDRAL_SHARE = CATHEDRAL_COLOUR / COLOUR;

const fromHex = (c: string): Rgb => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
/** One of the cathedral's colours as it is drawn: as bright, with CATHEDRAL_SHARE of its hue. */
function quiet(colour: Rgb): Rgb {
  const [r, g, b] = muted(colour, CATHEDRAL_SHARE);
  return [Math.round(r), Math.round(g), Math.round(b)];
}
const quietHex = (c: string): string => `#${quiet(fromHex(c)).map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** The pews' wood in full colour: its top, the pale rail along its edge, and its front. Each is as bright as the grey it replaced. */
export const WOOD = { top: '#ba7e3f', rail: '#edb571', front: '#5a3d1e' };
/** Candlelight in full colour: what a flame casts on what is round it, where the nave's own dim light is white. */
export const CANDLE: Rgb = [255, 108, 18];

/**
 * The scene's colours, before lighting and the dither: stone and iron in near-neutral greys,
 * and the pews in brown wood (WOOD, quietened). The wood is as bright as the grey it replaced,
 * so the dither gives it the same tones.
 */
export const COL = {
  floor: '#2c2a28',
  joint: '#1d1c1b',
  arcadeFloor: '#232120',
  wall: '#0f0e0e',
  reredos: '#3a3733',
  reredosLine: '#0c0b0b',
  altarTop: '#c2bcb0',
  altarFront: '#7c776f',
  altarEdge: '#c4beb2',
  pewTop: quietHex(WOOD.top),
  pewRail: quietHex(WOOD.rail),
  pewFront: quietHex(WOOD.front),
  column: '#6e6a63',
  columnEdge: '#a8a399',
  columnShade: '#3a3734',
  ink: '#050505',
  iron: '#1e1d1c',
  ironEdge: '#45423d',
  wax: '#e2ded5',
  oldWax: '#c4beb2',
};

/**
 * Candlelight as it is cast (CANDLE, quietened). Still stronger than it will look: it is
 * mixed with the nave's white light, and only part of any colour survives the dither.
 */
export const CANDLELIGHT: Rgb = quiet(CANDLE);
/** A flame's body, round its white core: pale gold, quietened like the rest. */
export const FLAME = quietHex('#f2cf96');

function local(x: number): number {
  return ((x % BAY_W) + BAY_W) % BAY_W;
}

/**
 * A box standing on the floor rectangle [xa, xb] × [ya, yb] (tile edges), `h` px tall:
 * its top face and the face toward the camera.
 */
function box(ctx: CanvasRenderingContext2D, cam: Camera, xa: number, xb: number, ya: number, yb: number, h: number, top: string, front: string, rail?: string) {
  const [l, back] = project(cam, xa, ya);
  const [r, fr] = project(cam, xb, yb);
  const depth = Math.max(1, fr - back);
  ctx.fillStyle = top;
  ctx.fillRect(l, back - h, r - l, depth);
  ctx.fillStyle = front;
  ctx.fillRect(l, fr - h, r - l, h);
  // Obra Dinn–style ink: a hard outline, and a pale rail where the top meets the front.
  ctx.fillStyle = COL.ink;
  ctx.fillRect(l - 1, back - h - 1, r - l + 2, 1);
  ctx.fillRect(l - 1, fr, r - l + 2, 1);
  ctx.fillRect(l - 1, back - h - 1, 1, fr - back + h + 2);
  ctx.fillRect(r, back - h - 1, 1, fr - back + h + 2);
  if (rail) {
    ctx.fillStyle = rail;
    ctx.fillRect(l, fr - h, r - l, 1);
  }
}

/** Pew rows in view: the seated rows and, beyond them, empty pews without end. */
export function pewRows(yMax: number): number[] {
  const rows: number[] = [];
  for (let y = C.ROW_Y[0]!; y <= yMax + 1; y += C.PEW_STEP_Y) rows.push(y);
  return rows;
}

const PEW_H = 9;
const COLUMN_H = 96;
/** A votive stand's tiers: the height of the front one and how much higher each one behind it is, base px; and their tops. */
const TIER_H = 3;
const TIER_RISE = 3;
const STAND_TOP = '#2a2928';

export function drawStatic(ctx: CanvasRenderingContext2D, cam: Camera, x0: number, x1: number, yMax: number, baseW: number, baseH: number) {
  // Floor: large stone flags in two close greys.
  for (let x = x0; x <= x1; x++) {
    const lx = local(x);
    for (let y = -1; y <= yMax; y++) {
      const [sx, sy] = project(cam, x - 0.5, y - 0.5);
      if (sx > baseW || sy > baseH || sx + TW < 0 || sy + TH < 0) continue;
      ctx.fillStyle = lx >= C.ARCADE_X[0]! && lx <= C.ARCADE_X[1]! ? COL.arcadeFloor : COL.floor;
      ctx.fillRect(sx, sy, TW, TH);
      // Flagstone joints every two tiles, staggered row by row.
      ctx.fillStyle = COL.joint;
      if (y % 2 === 0) ctx.fillRect(sx, sy, TW, 1);
      if ((x + (Math.floor(y / 2) % 2)) % 2 === 0) ctx.fillRect(sx, sy, 1, TH);
    }
  }
  // The east wall behind the altars, rising past the top of the screen.
  const [, wallFoot] = project(cam, 0, -0.5);
  ctx.fillStyle = COL.wall;
  ctx.fillRect(0, 0, baseW, wallFoot);
  for (let b = Math.floor(x0 / BAY_W) - 1; b <= Math.floor(x1 / BAY_W) + 1; b++) {
    const [l] = project(cam, b * BAY_W + C.ALTAR_X[0]! - 1.5, 0);
    const [r] = project(cam, b * BAY_W + C.ALTAR_X[1]! + 1.5, 0);
    ctx.fillStyle = COL.reredos;
    ctx.fillRect(l, 0, r - l, wallFoot);
    ctx.fillStyle = COL.reredosLine;
    const mid = (l + r) / 2;
    for (const dx of [-28, 0, 28]) ctx.fillRect(Math.round(mid + dx), 0, 1, wallFoot - 4);
  }
}

/** Static furniture for every bay overlapping [x0, x1], down to yMax. */
export function furniture(cam: Camera, x0: number, x1: number, yMax: number): Drawable[] {
  const out: Drawable[] = [];
  const rows = pewRows(yMax);
  for (let b = Math.floor(x0 / BAY_W) - 1; b <= Math.floor(x1 / BAY_W) + 1; b++) {
    const bx = b * BAY_W;
    // Altar, cross and two candlesticks, at the top of the screen.
    out.push({
      depth: C.ALTAR_Y[1]!,
      layer: LAYER.furniture,
      x: bx,
      draw: (ctx) => {
        box(ctx, cam, bx + C.ALTAR_X[0]! - 0.5, bx + C.ALTAR_X[1]! + 0.5, C.ALTAR_Y[0]! - 0.5, C.ALTAR_Y[1]! + 0.5, 14, COL.altarTop, COL.altarFront, COL.altarEdge);
        const [cx, top] = project(cam, bx + C.AISLE_CENTRE_X, C.ALTAR_Y[0]! + 0.5);
        ctx.fillStyle = COL.altarTop;
        ctx.fillRect(cx, top - 14 - 22, 1, 22);
        ctx.fillRect(cx - 5, top - 14 - 16, 11, 1);
        for (const dx of [-28, 28]) {
          ctx.fillRect(cx + dx, top - 14 - 6, 1, 6);
          ctx.fillStyle = COL.wax;
          ctx.fillRect(cx + dx, top - 14 - 10, 1, 4);
          ctx.fillStyle = COL.altarTop;
        }
      },
    });
    // Plain pews, one long bench per row, with a candle on each end.
    for (const ry of rows) {
      out.push({
        depth: ry - 0.6,
        layer: LAYER.furniture,
        x: bx,
        draw: (ctx) => {
          box(ctx, cam, bx + C.PEW_X[0]! - 0.5, bx + C.PEW_X[1]! + 0.5, ry - 0.85, ry - 0.45, PEW_H, COL.pewTop, COL.pewFront, COL.pewRail);
          for (const lx of [C.PEW_X[0]!, C.PEW_X[1]!]) {
            const [fx, fy] = pewEndCandle(cam, bx + lx, ry);
            ctx.fillStyle = COL.wax;
            ctx.fillRect(fx, fy + 1, 1, 3);
          }
        },
      });
    }
    // Arcade columns, the length of the nave, on both sides of the votive stands.
    for (const lx of [C.ARCADE_X[0]!, C.ARCADE_X[1]!]) {
      for (let cy = 2; cy <= yMax + 8; cy += C.COLUMN_STEP_Y) {
        const x = bx + lx;
        out.push({
          depth: cy,
          layer: LAYER.furniture,
          x,
          draw: (ctx) => {
            box(ctx, cam, x - 0.4, x + 0.4, cy - 0.3, cy + 0.3, COLUMN_H, COL.column, COL.column);
            const [l, foot] = project(cam, x - 0.4, cy + 0.3);
            const [r] = project(cam, x + 0.4, cy);
            ctx.fillStyle = COL.columnEdge;
            ctx.fillRect(l, foot - COLUMN_H, 1, COLUMN_H);
            ctx.fillStyle = COL.columnShade;
            ctx.fillRect(r - 2, foot - COLUMN_H, 2, COLUMN_H);
          },
        });
      }
    }
    // Votive stand: four iron tiers in the arcade, stepping up away from your column of pews,
    // and the same stand again and again down the arcade.
    const facesLeft = standFacesLeft(cam, b);
    for (let k = 0; k < standCopies(yMax); k++) {
      const ya = C.STAND_Y[0]! + k * STAND_REPEAT_Y - 0.3;
      const yb = C.STAND_Y[1]! + k * STAND_REPEAT_Y + 0.3;
      out.push({
        depth: ya - 0.2,
        layer: LAYER.furniture,
        x: bx,
        draw: (ctx) => {
          for (let t = 0; t < C.STAND_TIERS; t++) {
            const xa = facesLeft ? bx + C.STAND_X[0]! - 0.4 + t * 0.7 : bx + C.STAND_X[1]! + 0.4 - t * 0.7 - 0.7;
            box(ctx, cam, xa, xa + 0.7, ya, yb, TIER_H + t * TIER_RISE, STAND_TOP, COL.iron);
          }
        },
      });
    }
    // A narrow screen has it beside the altar too, facing down the nave: its tiers step up
    // toward the wall, drawn from the back.
    if (cam.narrow) {
      const cx = altarStandX(b, facesLeft);
      out.push({
        depth: ALTAR_STAND.front - C.STAND_TIERS * ALTAR_STAND.tier,
        layer: LAYER.furniture,
        x: cx,
        draw: (ctx) => {
          for (let t = C.STAND_TIERS - 1; t >= 0; t--) {
            const yb = ALTAR_STAND.front - t * ALTAR_STAND.tier;
            // (Face on, each shelf shows the worn edge of its rail.)
            box(ctx, cam, cx - ALTAR_STAND.half, cx + ALTAR_STAND.half, yb - ALTAR_STAND.tier, yb, TIER_H + t * TIER_RISE, STAND_TOP, COL.iron, COL.columnEdge);
          }
        },
      });
    }
  }
  for (const d of out) d.box = boxOf(d.draw);
  return out;
}

/**
 * Every pixel something touches when it is drawn, found by having it draw on a context that
 * only keeps count. Undefined if it draws with anything but filled rectangles, which is all
 * the furniture is made of.
 */
export function boxOf(draw: (ctx: CanvasRenderingContext2D) => void): Box | undefined {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let other = false;
  const fillRect = (x: number, y: number, w: number, h: number) => {
    x0 = Math.min(x0, x, x + w);
    y0 = Math.min(y0, y, y + h);
    x1 = Math.max(x1, x, x + w);
    y1 = Math.max(y1, y, y + h);
  };
  const counting = new Proxy(
    {},
    {
      get: (_, name) => (name === 'fillRect' ? fillRect : () => void (other = true)),
      set: () => true,
    },
  ) as CanvasRenderingContext2D;
  draw(counting);
  if (other || x0 > x1) return undefined;
  return [Math.floor(x0), Math.floor(y0), Math.ceil(x1) - Math.floor(x0), Math.ceil(y1) - Math.floor(y0)];
}

/** Room above a stand's footprint for its tiers and the candles on them, base px. */
const STAND_HEADROOM = 26;

/** A place on screen where a votive stand is drawn (with its candles), base px. */
export interface StandView {
  /** The arcade whose stand it is: clicking any of them opens that one close-up. */
  arcade: number;
  rect: [number, number, number, number];
  /** Whether it is the one beside the altar (on a narrow screen), not one down the arcade. */
  atAltar: boolean;
}

/**
 * Every place a votive stand is drawn among the bays overlapping [x0, x1], down to yMax: each
 * arcade's again and again down its length, and on a narrow screen beside the altar as well.
 */
export function standViews(cam: Camera, x0: number, x1: number, yMax: number): StandView[] {
  const out: StandView[] = [];
  const over = (arcade: number, xa: number, ya: number, xb: number, yb: number, atAltar = false) => {
    const [sx0, sy0] = project(cam, xa, ya);
    const [sx1, sy1] = project(cam, xb, yb);
    out.push({ arcade, rect: [sx0, sy0 - STAND_HEADROOM, sx1 - sx0, sy1 - sy0 + STAND_HEADROOM], atAltar });
  };
  for (let a = Math.floor(x0 / BAY_W) - 1; a <= Math.floor(x1 / BAY_W) + 1; a++) {
    const bx = a * BAY_W;
    if (cam.narrow) {
      const cx = altarStandX(a, standFacesLeft(cam, a));
      over(a, cx - ALTAR_STAND.half, ALTAR_STAND.front - C.STAND_TIERS * ALTAR_STAND.tier, cx + ALTAR_STAND.half, ALTAR_STAND.front, true);
    }
    for (let k = 0; k < standCopies(yMax); k++) {
      over(a, bx + C.STAND_X[0]! - 0.5, C.STAND_Y[0]! + k * STAND_REPEAT_Y - 0.3, bx + C.STAND_X[1]! + 0.5, C.STAND_Y[1]! + k * STAND_REPEAT_Y + 0.3);
    }
  }
  return out;
}

/**
 * Where a candle stands in the nave, down to yMax: in its place on every copy of its stand
 * (see standViews). The first is the one in the arcade where its priest lit it, or the one
 * beside the altar on a narrow screen.
 */
export function candleSpots(cam: Camera, c: Pick<CandleView, 'arcade' | 'slot'>, yMax: number): StandSpot[] {
  const facesLeft = standFacesLeft(cam, c.arcade);
  const out: StandSpot[] = cam.narrow ? [altarSlotPoint(c.arcade, c.slot, facesLeft)] : [];
  for (let k = 0; k < standCopies(yMax); k++) out.push(slotPoint(c.arcade, c.slot, facesLeft, k));
  return out;
}

export interface CandleView {
  arcade: number;
  slot: number;
  size: CandleName;
  litAt: number;
  expiresAt: number;
}

const CANDLE_SHAPE: Record<CandleName, { w: number; h: number }> = {
  taper: { w: 1, h: 6 },
  votive: { w: 3, h: 3 },
  pillar: { w: 3, h: 7 },
  paschal: { w: 3, h: 11 },
};

/**
 * A candle on its stand, at `spot` (one of its candleSpots; the first stand in its arcade if
 * not given). Its flame is drawn after the dither pass, if lit.
 */
export function candleDrawable(cam: Camera, c: CandleView, now: number, highlight: boolean, spot?: StandSpot): Drawable & { hit: [number, number, number, number] } {
  const p = spot ?? slotPoint(c.arcade, c.slot, standFacesLeft(cam, c.arcade));
  const [cx, cy] = project(cam, p.x, p.y);
  const shape = CANDLE_SHAPE[c.size];
  const top = cy - 3 - p.lift - shape.h;
  return {
    depth: p.y + 0.1,
    layer: LAYER.flame,
    x: p.x,
    hit: [cx - 3, top - 4, 7, shape.h + 6],
    draw: (ctx) => {
      ctx.fillStyle = COL.wax;
      ctx.fillRect(cx - Math.floor(shape.w / 2), top, shape.w, shape.h);
      if (highlight) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(cx - 2, top + shape.h, 5, 1);
      }
      if (now < c.litAt) {
        ctx.fillStyle = '#111';
        ctx.fillRect(cx, top - 1, 1, 1);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Candlelight
// ---------------------------------------------------------------------------

/** Flame position of the candle on a pew end. */
function pewEndCandle(cam: Camera, x: number, ry: number): [number, number] {
  const [sx, sy] = project(cam, x, ry - 0.45);
  return [sx, sy - PEW_H - 5];
}

export interface Light {
  x: number;
  y: number;
  r: number;
  /** 0 … 1 */
  power: number;
}

/** Steady flames: two on each altar, one on every pew end. */
export function fixedLights(cam: Camera, x0: number, x1: number, yMax: number): Light[] {
  const out: Light[] = [];
  const rows = pewRows(yMax);
  for (let b = Math.floor(x0 / BAY_W) - 1; b <= Math.floor(x1 / BAY_W) + 1; b++) {
    const bx = b * BAY_W;
    const [ax, ay] = project(cam, bx + C.AISLE_CENTRE_X, C.ALTAR_Y[0]! + 0.5);
    out.push({ x: ax - 28, y: ay - 25, r: 52, power: 0.5 }, { x: ax + 28, y: ay - 25, r: 52, power: 0.5 });
    for (const ry of rows) {
      for (const lx of [C.PEW_X[0]!, C.PEW_X[1]!]) {
        const [x, y] = pewEndCandle(cam, bx + lx, ry);
        out.push({ x, y, r: 58, power: 0.55 });
      }
    }
  }
  return out;
}

/** Flame and its bright core, drawn after the dither pass so it stays a clean point of light. */
export function drawFlame(ctx: CanvasRenderingContext2D, x: number, y: number, now: number, seed: number) {
  const flick = Math.sin(now / 90 + seed * 1.7) + Math.sin(now / 37 + seed);
  const fh = flick > 0.8 ? 3 : 2;
  ctx.fillStyle = FLAME;
  ctx.fillRect(Math.round(x), Math.round(y) - fh + 1, 1, fh);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
}

export function drawFixedFlames(ctx: CanvasRenderingContext2D, cam: Camera, x0: number, x1: number, yMax: number, now: number) {
  fixedLights(cam, x0, x1, yMax).forEach((s, i) => drawFlame(ctx, s.x, s.y, now, i));
}

/** Where a stand candle's flame is, for the candle at `spot` (as for candleDrawable). */
export function candleFlame(cam: Camera, c: CandleView, spot?: StandSpot): [number, number] {
  const p = spot ?? slotPoint(c.arcade, c.slot, standFacesLeft(cam, c.arcade));
  const [cx, cy] = project(cam, p.x, p.y);
  return [cx, cy - 3 - p.lift - CANDLE_SHAPE[c.size].h - 1];
}

const lightCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
const LIGHT = CANDLELIGHT.join(',');
/** A coloured light is dimmer than a white one of the same power: this makes up the difference, so a flame lights as far as it did. */
const LIGHT_GAIN = 255 / (0.299 * CANDLELIGHT[0] + 0.587 * CANDLELIGHT[1] + 0.114 * CANDLELIGHT[2]);

/** Every pixel a light reaches. */
export function lightBox(s: Light): Box {
  return [Math.floor(s.x - s.r), Math.floor(s.y - s.r), Math.ceil(2 * s.r) + 1, Math.ceil(2 * s.r) + 1];
}

/** Add steady pools of warm candlelight to a light map (see `lightMap`). */
export function addLights(l: CanvasRenderingContext2D, lights: Light[]) {
  const { width, height } = l.canvas;
  l.save();
  l.globalCompositeOperation = 'lighter';
  for (const s of lights) {
    if (s.x < -s.r || s.x > width + s.r || s.y < -s.r || s.y > height + s.r) continue;
    const grad = l.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
    const power = Math.min(1, s.power * LIGHT_GAIN * CANDLE_BRIGHTNESS);
    grad.addColorStop(0, `rgba(${LIGHT},${power})`);
    grad.addColorStop(0.45, `rgba(${LIGHT},${power * 0.35})`);
    grad.addColorStop(1, `rgba(${LIGHT},0)`);
    l.fillStyle = grad;
    l.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
  }
  l.restore();
}

/**
 * Draw a light map: how bright each pixel of the scene is to be. The nave's own dim light
 * (`ambient`) everywhere, the window light where it falls (`windows`, if given: that light as
 * drawRays leaves it for this, white and as opaque as the light is strong), and these candles.
 * More candles may be added to it afterwards (`addLights`), to the same effect.
 */
export function lightMap(l: CanvasRenderingContext2D, width: number, height: number, lights: Light[], ambient: number, windows?: HTMLCanvasElement) {
  l.save();
  l.globalCompositeOperation = 'source-over';
  const a = Math.round(255 * ambient);
  l.fillStyle = `rgb(${a},${a},${a})`;
  l.fillRect(0, 0, width, height);
  if (windows) {
    l.globalCompositeOperation = 'lighter';
    l.globalAlpha = WINDOW_LIFT;
    l.drawImage(windows, 0, 0);
  }
  l.restore();
  addLights(l, lights);
}

/** Light the scene by a light map: each pixel is made as bright as the map says. */
export function lightBy(ctx: CanvasRenderingContext2D, map: HTMLCanvasElement) {
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(map, 0, 0);
  ctx.restore();
}

/**
 * Darken the whole frame to `ambient`, letting steady pools of warm candlelight through, and
 * the window light too (see `lightMap`).
 */
export function applyLighting(ctx: CanvasRenderingContext2D, width: number, height: number, lights: Light[], ambient: number, windows?: HTMLCanvasElement) {
  if (!lightCanvas) return;
  if (lightCanvas.width !== width || lightCanvas.height !== height) {
    lightCanvas.width = width;
    lightCanvas.height = height;
  }
  lightMap(lightCanvas.getContext('2d')!, width, height, lights, ambient, windows);
  lightBy(ctx, lightCanvas);
}

// ---------------------------------------------------------------------------
// Coloured light from the windows
// ---------------------------------------------------------------------------

/** Rows of pews one pool of window light covers, and the rows of shadow between pools. */
export const GLOW_ROWS = 3.5;
export const GLOW_GAP_ROWS = 5;
/** From one pool to the next down the same bay, tiles. */
export const GLOW_PERIOD = (GLOW_ROWS + GLOW_GAP_ROWS) * C.PEW_STEP_Y;
/** How many rows of pews down the nave the first pool in an even bay begins. */
export const GLOW_FIRST_ROWS = 6;
/** Where the pews begin, for the light: just in front of the first row. */
const GLOW_TOP_Y = C.ROW_Y[0]! - 1.5;
/** Opacity of the light where it lies on the floor, and of its rays, laid over the frame. */
export const GLOW_FLOOR_ALPHA = 0.18;
export const GLOW_BEAM_ALPHA = 0.03;
/** How high the windows are above the floor, base px, and how far the rays lean toward them. */
const WINDOW_HEIGHT_PX = 260;
const BEAM_LEAN = 0.5;
/** How far the light stops short of an arcade's columns, tiles. */
const NAVE_INSET = 0.6;
/**
 * A pool is drawn from its window at low resolution (base px per pixel), then blurred (by
 * three box blurs of this radius, in those pixels) and scaled up smoothly, so the picture in
 * the glass is only a soft suggestion on the floor.
 */
const POOL_PX = 3;
const POOL_BLUR = 4;
/**
 * Round every pool lies its halo, the light the window scatters about the nave: a second
 * image of the same window, about the pool's middle, covering this many times the floor (so
 * twice as long and twice as wide), this many times as blurred, and at this share of the
 * pool's opacity. Four times the floor at a quarter of the opacity is as much light again as
 * the pool, spread thin.
 */
export const HALO_AREA = 4;
export const HALO_BLUR = 8;
export const HALO_ALPHA = 1 / 4;
/** How many times as long and as wide as its pool a halo is. */
const HALO_SCALE = Math.sqrt(HALO_AREA);
/** The halo is drawn as a pool is, at this many base px to a pixel: as much coarser as it is more blurred. */
const HALO_PX = POOL_PX * HALO_BLUR;
/** How much a blurred pool's colours are pushed apart again (1 = as blurred). */
const POOL_SATURATION = 1.8;
/** Room round the window's image for the blur to spread into, in low-resolution pixels. */
const POOL_PAD = 3 * POOL_BLUR + 1;
/** Half the width of the soft edge of a pool, in window widths (its strength for windowLightAt). */
const POOL_SOFT = 0.1;
/** Rays of light per pool. */
const RAYS = 4;
/** A pool's size across and down the nave, tiles: from a third of the way along the pews to just short of the next arcade. */
const POOL_W = BAY_W + C.ARCADE_X[0]! - NAVE_INSET - (C.PEW_X[0]! + (C.PEW_X[1]! - C.PEW_X[0]!) / 3);
const POOL_H = GLOW_ROWS * C.PEW_STEP_Y;
/**
 * How far beyond its pool a window's light is still in sight, tiles across and down the nave:
 * the halo, which is HALO_SCALE times the pool about its middle, and the blur's spread beyond
 * that. (Its rays reach less far than its halo.)
 */
export const GLOW_REACH_X = ((HALO_SCALE - 1) / 2) * POOL_W + (POOL_PAD * HALO_PX) / TW;
export const GLOW_REACH_Y = ((HALO_SCALE - 1) / 2) * POOL_H + (POOL_PAD * HALO_PX) / TH;

/** A pool of window light on the floor, in world tiles. */
export interface Glow {
  bay: number;
  /** Which of its bay's pools it is, counting down the nave from the altar. */
  k: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** The window it comes through. */
  design: WindowDesign;
}

/** Where a bay's first pool of light begins, tiles down the nave: an odd bay's is half a period nearer the altar. */
export function glowStart(bay: number): number {
  const even = GLOW_TOP_Y + GLOW_FIRST_ROWS * C.PEW_STEP_Y;
  return bay & 1 ? even - GLOW_PERIOD / 2 : even;
}

/**
 * Pools of window light among the bays overlapping [x0, x1], whose light can be seen above
 * `yBottom` (the bottom of the screen). They belong to the cathedral, not to whoever is
 * looking: the same for every viewer, whatever its bay or the size of its screen, and they
 * go on down the nave and from bay to bay without end.
 *
 * Down each column of pews there is a pool every GLOW_PERIOD: 3–4 rows deep with 5 rows of
 * shadow between. The odd bays' pools lie half a period up from the even bays', so that from
 * one column to the next they interlock, each beside its neighbours' shadow; and the odd bays'
 * glass is blue and purple where the even bays' is red, amber and green (designFor).
 *
 * Each pool is the image of a pointed lancet window lying on its side. The windows are all
 * in the left-hand wall: the sill lies a third of the way along the pews from it and the apex
 * at the far side of the nave, stopping short of the arcade.
 */
export function glowsIn(x0: number, x1: number, yBottom: number): Glow[] {
  const out: Glow[] = [];
  const pewW = C.PEW_X[1]! - C.PEW_X[0]!;
  // The pools themselves lie in the nave between the arcades, never among the columns and
  // votive stands; a pool off to the side or below the screen still sends its halo into view.
  const poolX = C.PEW_X[0]! + pewW / 3;
  const first = Math.ceil((x0 - GLOW_REACH_X - poolX - POOL_W) / BAY_W);
  const last = Math.floor((x1 + GLOW_REACH_X - poolX) / BAY_W);
  for (let b = first; b <= last; b++) {
    const xa = b * BAY_W + poolX;
    for (let k = 0, y0 = glowStart(b); y0 < yBottom + GLOW_REACH_Y; k++, y0 += GLOW_PERIOD) {
      out.push({ bay: b, k, x0: xa, x1: xa + POOL_W, y0, y1: y0 + POOL_H, design: designFor(b, k) });
    }
  }
  return out;
}

/** Where a floor point (world tiles) falls in a pool's window: u from the sill to the apex, v across. */
export function windowPoint(g: Glow, x: number, y: number): [number, number] {
  return [(x - g.x0) / (g.x1 - g.x0), (y - g.y0) / (g.y1 - g.y0)];
}

/** Rings of offsets (window widths) to look for glass beside a point that falls on a lead. */
const NEAR = [0.04, 0.08, 0.13, 0.2, 0.28].flatMap((r) => Array.from({ length: 8 }, (_, i): [number, number] => [r * Math.cos((i * Math.PI) / 4), r * Math.sin((i * Math.PI) / 4)]));

/**
 * The window light at a point on the floor (world tiles), if it lies in a pool: the glass
 * colour there (or the nearest glass, on a lead) and how strong it is (0 … 1, soft at the
 * window's edges).
 */
export function windowLightAt(glows: Glow[], x: number, y: number): { colour: Rgb; strength: number } | undefined {
  for (const g of glows) {
    const [u, v] = windowPoint(g, x, y);
    const d = lancet(v - 0.5, u * LANCET_LENGTH);
    const strength = Math.max(0, Math.min(1, 0.5 - d / (2 * POOL_SOFT)));
    if (strength <= 0) continue;
    const here = g.design.glass(u, v);
    if (here) return { colour: here, strength };
    for (const [dx, dy] of NEAR) {
      const c = g.design.glass(u + dy / LANCET_LENGTH, v + dx);
      if (c) return { colour: c, strength };
    }
  }
  return undefined;
}

/** Window images by window, size and coarseness: every pool is the same size, so a few serve them all. */
const poolCache = new Map<string, HTMLCanvasElement>();

/**
 * A window's light on `w` × `h` base px of floor (plus POOL_PAD round it), blurred: drawn at
 * 1/`cell` scale, at full opacity where the glass is. With POOL_PX to a pixel it is a pool;
 * with HALO_PX, and HALO_SCALE times the size, the pool's halo.
 */
function windowImage(design: WindowDesign, w: number, h: number, cell: number): HTMLCanvasElement {
  const key = `${design.name}:${w}x${h}:${cell}`;
  const cached = poolCache.get(key);
  if (cached) return cached;
  const lw = Math.ceil(w / cell) + 2 * POOL_PAD;
  const lh = Math.ceil(h / cell) + 2 * POOL_PAD;
  const px = rasterise(lw, lh, (i, j) => design.glass(((i - POOL_PAD) * cell) / w, ((j - POOL_PAD) * cell) / h));
  blur(px, lw, lh, POOL_BLUR);
  saturate(px, POOL_SATURATION);
  const c = document.createElement('canvas');
  c.width = lw;
  c.height = lh;
  const cctx = c.getContext('2d')!;
  const img = cctx.createImageData(lw, lh);
  // On the floor the leads only dim the light a little, as it spreads past them: the glass
  // averages full strength.
  img.data.set(toBytes(px, 1 / lightThrough(design)));
  cctx.putImageData(img, 0, 0);
  poolCache.set(key, c);
  return c;
}

/** Lay the window light over the finished frame: a soft, low-opacity glow. */
export function applyRays(ctx: CanvasRenderingContext2D, rays: HTMLCanvasElement) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(rays, 0, 0);
  ctx.restore();
}

/**
 * Window light, drawn into its own canvas and laid over the finished (dithered) frame as a
 * soft glow: its alpha is the light's opacity, its colour the glass it came through. A dim,
 * diffuse image of each window on the floor and pews, a far wider and fainter one round it
 * (its halo), and faint rays slanting down onto it from the window.
 *
 * `lift`, if given, is cleared and takes the same light without its colour or its rays: white,
 * as opaque as the light is strong, for applyLighting to brighten the scene by.
 */
export function drawRays(ctx: CanvasRenderingContext2D, cam: Camera, x0: number, x1: number, width: number, height: number, lift?: CanvasRenderingContext2D): Glow[] {
  ctx.clearRect(0, 0, width, height);
  const [, yBottom] = unproject(cam, width / 2, height);
  const glows = glowsIn(x0, x1, yBottom);
  drawGlows(ctx, cam, glows, lift);
  return glows;
}

/** Draw pools of window light (see drawRays) onto a cleared canvas, and their brightness onto `lift`. */
export function drawGlows(ctx: CanvasRenderingContext2D, cam: Camera, glows: Glow[], lift?: CanvasRenderingContext2D) {
  if (typeof document === 'undefined') return;
  const { width, height } = ctx.canvas;
  lift?.clearRect(0, 0, width, height);
  // The rays lean toward the windows, on the left.
  const lean = WINDOW_HEIGHT_PX * BEAM_LEAN;
  /** A window's image over the floor rectangle (x, y, w, h), base px, onto the light and onto its brightness. */
  const lay = (design: WindowDesign, x: number, y: number, w: number, h: number, cell: number, alpha: number) => {
    const pad = POOL_PAD * cell;
    if (x + w + pad < 0 || x - pad > width || y + h + pad < 0 || y - pad > height) return;
    const img = windowImage(design, w, h, cell);
    for (const target of lift ? [ctx, lift] : [ctx]) {
      target.save();
      target.globalAlpha = alpha;
      target.imageSmoothingEnabled = true;
      target.imageSmoothingQuality = 'high';
      target.drawImage(img, x - pad, y - pad, img.width * cell, img.height * cell);
      target.restore();
    }
  };
  for (const g of glows) {
    const [sx0, sy0] = project(cam, g.x0, g.y0);
    const [sx1, sy1] = project(cam, g.x1, g.y1);
    const w = sx1 - sx0;
    const h = sy1 - sy0;

    // Rays: narrow shafts from the window high on its side down onto the pool, narrowing
    // toward the window, each in the glass that fills that part of it.
    const foot = sy0 + h * 0.55;
    const top = foot - WINDOW_HEIGHT_PX;
    if (top < height && sx1 > 0 && sx0 - lean < width) {
      ctx.save();
      ctx.globalAlpha = GLOW_BEAM_ALPHA;
      for (let i = 0; i < RAYS; i++) {
        const cx = sx0 + (w * (i + 0.5)) / RAYS;
        const half = (w / RAYS) * 0.32;
        ctx.fillStyle = `rgb(${dominantGlass(g.design, i / RAYS, (i + 1) / RAYS).join(',')})`;
        ctx.beginPath();
        ctx.moveTo(cx - half, foot);
        ctx.lineTo(cx + half, foot);
        ctx.lineTo(cx - lean + half * 0.5, top);
        ctx.lineTo(cx - lean - half * 0.5, top);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // The halo: the same window about the pool's middle, far larger, softer and fainter.
    const hw = w * HALO_SCALE;
    const hh = h * HALO_SCALE;
    lay(g.design, Math.round(sx0 + (w - hw) / 2), Math.round(sy0 + (h - hh) / 2), hw, hh, HALO_PX, GLOW_FLOOR_ALPHA * HALO_ALPHA);
    // The pool: the window's image, soft and dim.
    lay(g.design, sx0, sy0, w, h, POOL_PX, GLOW_FLOOR_ALPHA);
  }
  if (lift) {
    // Its colour is the glass's; what the scene is brightened by is only how much of it there is.
    lift.save();
    lift.globalCompositeOperation = 'source-in';
    lift.fillStyle = '#fff';
    lift.fillRect(0, 0, width, height);
    lift.restore();
  }
}
