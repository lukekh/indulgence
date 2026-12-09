// Obra Dinn–style ordered dithering. After the scene is drawn and candlelit, every base
// pixel is reduced to its luminance and dithered with a 4 × 4 Bayer matrix onto a ramp of
// four dark greys. Each pixel then takes back a part of the colour it had (COLOUR): the brown
// of the pews, the colours of the robes, the warmth of candlelight. The coloured window light
// is laid over the result afterwards as a soft glow (scene.ts, applyRays).
//
// The viewer dithers only the parts of its picture that have changed (main.ts), and the rest
// keeps the pattern it had: so the pattern is told where on the picture each part is.

/** Bayer 4 × 4 thresholds, 0 … 1. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** Dark to light. Faintly warm greys, like old print. */
export const GREYS: [number, number, number][] = [
  [10, 9, 9],
  [38, 36, 34],
  [84, 80, 75],
  [170, 165, 155],
];

/** Lifts dark mid-tones a little before quantising, so candlelit detail survives. */
const GAMMA = 0.75;

/**
 * How much of a pixel's own colour survives the dither: 0 leaves the grey ramp alone, 1
 * would give every tone the full hue of what was drawn there. The tone itself, and so the
 * dither's pattern and its brightness, is the same whatever this is.
 */
export const COLOUR = 0.4;

/**
 * A tone of the ramp for a pixel that was drawn (r, g, b): the grey, with COLOUR of the way
 * taken from it toward that pixel's hue at the grey's own brightness. A grey pixel keeps
 * the grey. (Not clamped: ImageData does that.)
 */
export function tinted(grey: readonly [number, number, number], r: number, g: number, b: number, colour = COLOUR): [number, number, number] {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum < 1 || colour <= 0) return [grey[0], grey[1], grey[2]];
  const k = colour / lum;
  const keep = 1 - colour;
  return [grey[0] * (keep + k * r), grey[1] * (keep + k * g), grey[2] * (keep + k * b)];
}

let lut: Uint8Array | undefined;
function luminanceLut(): Uint8Array {
  if (lut) return lut;
  lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(Math.pow(i / 255, GAMMA) * 255);
  return lut;
}

/**
 * A colour with only `share` of its hue: the rest of the way to the grey that is as bright.
 * Something drawn in `muted(c, s)` comes through the dither with s × COLOUR of c's colour, so
 * one part of the scene can be quieter than another.
 */
export function muted([r, g, b]: readonly [number, number, number], share: number): [number, number, number] {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return [lum + (r - lum) * share, lum + (g - lum) * share, lum + (b - lum) * share];
}

/** Whether this machine keeps the low byte of a number first, as nearly all do: a pixel can then be read and written whole. */
const LOW_BYTE_FIRST = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
/** The ramp as numbers in a row (r, g, b of each tone), and each tone as one opaque pixel. */
const RAMP = GREYS.flat();
const RAMP_PIXEL = new Uint32Array(GREYS.map(([r, g, b]) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0));

let tones: Uint8Array | undefined;
/** The tone of the ramp a pixel of (whole) luminance `l` takes at place `k` of the Bayer matrix: [l × 16 + k]. */
function toneLut(): Uint8Array {
  if (tones) return tones;
  const g = luminanceLut();
  const top = GREYS.length - 1;
  tones = new Uint8Array(256 * 16);
  for (let l = 0; l < 256; l++) {
    const scaled = (g[l]! / 255) * top;
    const base = Math.floor(scaled);
    for (let k = 0; k < 16; k++) tones[l * 16 + k] = Math.min(top, base + (scaled - base > BAYER[k]! ? 1 : 0));
  }
  return tones;
}

/**
 * Dither `width` × `height` pixels (RGBA bytes, in rows) in place onto the grey ramp, each
 * keeping COLOUR of its own colour (see `tinted`). The pattern belongs to the whole picture,
 * so a part of one says where it is: its top left corner is at (x0, y0).
 *
 * This is the one loop that touches every pixel, so it is written for speed: the tone comes
 * from a table, and a pixel is read, and a grey one written, as a single number.
 */
export function ditherPixels(d: Uint8ClampedArray, width: number, height: number, x0 = 0, y0 = 0) {
  const tone = toneLut();
  const keep = 1 - COLOUR;
  const whole = LOW_BYTE_FIRST && d.byteOffset % 4 === 0 ? new Uint32Array(d.buffer, d.byteOffset, d.length >> 2) : undefined;
  for (let y = 0, p = 0; y < height; y++) {
    const row = ((y0 + y) & 3) << 2;
    for (let x = 0; x < width; x++, p++) {
      const k = row | ((x0 + x) & 3);
      const i = p << 2;
      let r: number;
      let gr: number;
      let b: number;
      if (whole) {
        const v = whole[p]!;
        r = v & 255;
        gr = (v >>> 8) & 255;
        b = (v >>> 16) & 255;
        if (r === gr && gr === b) {
          // A grey pixel is its own luminance, and takes the ramp's tone untinted.
          whole[p] = RAMP_PIXEL[tone[(r << 4) | k]!]!;
          continue;
        }
      } else {
        r = d[i]!;
        gr = d[i + 1]!;
        b = d[i + 2]!;
      }
      const lum = 0.299 * r + 0.587 * gr + 0.114 * b;
      const c = tone[(Math.round(lum) << 4) | k]! * 3;
      if (lum < 1 || (r === gr && gr === b)) {
        d[i] = RAMP[c]!;
        d[i + 1] = RAMP[c + 1]!;
        d[i + 2] = RAMP[c + 2]!;
      } else {
        // As `tinted`, written out.
        const t = COLOUR / lum;
        d[i] = RAMP[c]! * (keep + t * r);
        d[i + 1] = RAMP[c + 1]! * (keep + t * gr);
        d[i + 2] = RAMP[c + 2]! * (keep + t * b);
      }
      d[i + 3] = 255;
    }
  }
}

/** Dither the canvas in place: see `ditherPixels`. */
export function ditherFrame(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const img = ctx.getImageData(0, 0, width, height);
  ditherPixels(img.data, width, height);
  ctx.putImageData(img, 0, 0);
}
