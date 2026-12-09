import { describe, expect, it } from 'vitest';
import { ditherPixels, muted, tinted, COLOUR, GREYS } from '../src/dither';
import { CANDLE, CANDLELIGHT, CATHEDRAL_COLOUR, COL, FLAME, WOOD } from '../src/scene';

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const hex = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];

describe('colour through the dither', () => {
  it('keeps about 40% of what was drawn', () => {
    expect(COLOUR).toBe(0.4);
  });

  it('leaves a grey pixel on the grey ramp, and a black one', () => {
    for (const grey of GREYS) {
      expect(tinted(grey, 128, 128, 128)).toEqual([...grey]);
      expect(tinted(grey, 0, 0, 0)).toEqual([...grey]);
    }
  });

  it('gives a coloured pixel its hue without changing the tone', () => {
    const friar: [number, number, number] = [107, 74, 43];
    const cardinal: [number, number, number] = [176, 22, 28];
    for (const src of [friar, cardinal, hex(WOOD.top)]) {
      // (The brightest tone of the purest colours would clip; these stay in range.)
      for (const grey of GREYS.slice(0, 3)) {
        const [r, g, b] = tinted(grey, ...src);
        // As bright as the grey it replaces (to within the ramp's own faint warmth): the
        // dither's pattern reads the same.
        expect(Math.abs(lum(r, g, b) / lum(...grey) - 1)).toBeLessThan(0.03);
        // Redder and less blue, as the pixel was.
        expect(r / grey[0]).toBeGreaterThan(1);
        expect(b / grey[2]).toBeLessThan(1);
        // COLOUR of the way from the grey to the full hue at that brightness.
        const full = grey[0] * (src[0] / lum(...src));
        expect(r).toBeCloseTo(grey[0] + COLOUR * (full - grey[0]), 6);
      }
    }
  });

  it('goes from the grey ramp to the full hue as the share rises', () => {
    const grey = GREYS[2]!;
    expect(tinted(grey, 200, 100, 50, 0)).toEqual([...grey]);
    const half = tinted(grey, 200, 100, 50, 0.5);
    const all = tinted(grey, 200, 100, 50, 1);
    expect(all[0] / all[2]).toBeCloseTo((200 / 50) * (grey[0] / grey[2]), 6);
    expect(half[0]).toBeGreaterThan(grey[0]);
    expect(half[0]).toBeLessThan(all[0]);
  });
});

describe('a quieter colour', () => {
  it('is as bright, with only a share of its hue', () => {
    const wood = hex(WOOD.top);
    const half = muted(wood, 0.5);
    expect(lum(...half)).toBeCloseTo(lum(...wood), 6);
    expect(half[0] - lum(...wood)).toBeCloseTo((wood[0] - lum(...wood)) / 2, 6);
    expect(muted(wood, 1)).toEqual(wood);
    const grey = muted(wood, 0);
    expect(grey[0]).toBeCloseTo(grey[2], 6);
  });

  it('comes through the dither with that share of what the dither keeps', () => {
    const wood = hex(WOOD.front);
    for (const grey of GREYS) {
      const quiet = tinted(grey, ...muted(wood, 0.5));
      tinted(grey, ...wood, COLOUR / 2).forEach((v, c) => expect(quiet[c]).toBeCloseTo(v, 6));
    }
  });
});

describe('the colours that come through', () => {
  const pews = [
    ['pewTop', WOOD.top, '#8e887e'],
    ['pewRail', WOOD.rail, '#c4beb2'],
    ['pewFront', WOOD.front, '#45423d'],
  ] as const;

  it('are 40% for the robes and 20% for the cathedral', () => {
    expect(COLOUR).toBe(0.4);
    expect(CATHEDRAL_COLOUR).toBe(0.2);
  });

  it('are brown wood for the pews, as bright as the greys they were', () => {
    // (The third of each is what that part was drawn in when everything was grey.)
    for (const [part, full, was] of pews) {
      const [r, g, b] = hex(full);
      expect(r).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(b);
      expect(r / b).toBeGreaterThan(2);
      for (const c of [hex(full), hex(COL[part])]) expect(Math.abs(lum(...c) - lum(...hex(was)))).toBeLessThan(1.5);
    }
  });

  it("show the cathedral's share of the wood on screen", () => {
    for (const [part, full] of pews) {
      const drawn = hex(COL[part]);
      // Still brown, but nearer grey than the wood itself.
      expect(drawn[0]).toBeGreaterThan(drawn[1]);
      expect(drawn[1]).toBeGreaterThan(drawn[2]);
      expect(drawn[0] / drawn[2]).toBeLessThan(hex(full)[0] / hex(full)[2]);
      // Through the dither: CATHEDRAL_COLOUR of the wood's own colour (to within the rounding of what is drawn).
      const grey = GREYS[2]!;
      tinted(grey, ...hex(full), CATHEDRAL_COLOUR).forEach((v, c) => expect(Math.abs(tinted(grey, ...drawn)[c]! - v)).toBeLessThan(0.6));
    }
  });

  it('leave stone, iron and wax nearly grey', () => {
    for (const part of ['floor', 'wall', 'reredos', 'altarTop', 'altarFront', 'altarEdge', 'column', 'columnEdge', 'iron', 'ironEdge', 'wax', 'oldWax'] as const) {
      const [r, , b] = hex(COL[part]);
      expect(r / Math.max(1, b)).toBeLessThan(1.2);
    }
  });

  it('are warm for candlelight and its flames, quietened as the wood is', () => {
    expect(CANDLE[0]).toBeGreaterThan(CANDLE[1]);
    expect(CANDLE[1]).toBeGreaterThan(CANDLE[2]);
    expect(CANDLELIGHT).toEqual(muted(CANDLE, CATHEDRAL_COLOUR / COLOUR).map(Math.round));
    expect(lum(...CANDLELIGHT)).toBeCloseTo(lum(...CANDLE), 0);
    for (const c of [CANDLELIGHT, hex(FLAME)]) {
      expect(c[0]).toBeGreaterThan(c[1]);
      expect(c[1]).toBeGreaterThan(c[2]);
    }
    expect(CANDLELIGHT[0] - CANDLELIGHT[2]).toBeLessThan(CANDLE[0] - CANDLE[2]);
  });
});

describe('the dither itself', () => {
  /** A picture of every sort of pixel: greys, near-blacks, the scene's own colours and noise. */
  function picture(w: number, h: number): Uint8ClampedArray {
    const d = new Uint8ClampedArray(w * h * 4);
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) & 255;
    for (let p = 0; p < w * h; p++) {
      const kind = p % 5;
      const [r, g, b] = kind === 0 ? [p & 255, p & 255, p & 255] : kind === 1 ? [rnd() & 3, rnd() & 3, rnd() & 7] : kind === 2 ? hex(WOOD.top) : [rnd(), rnd(), rnd()];
      d.set([r, g, b, rnd()], p * 4);
    }
    return d;
  }
  const W = 23;
  const H = 17;

  it('leaves every pixel a tone of the ramp, tinted by what was drawn there, and opaque', () => {
    const before = picture(W, H);
    const after = before.slice();
    ditherPixels(after, W, H);
    for (let p = 0; p < W * H; p++) {
      const [r, g, b] = before.subarray(p * 4);
      const got = [...after.subarray(p * 4, p * 4 + 3)];
      // What each tone would come to here, as a canvas rounds it.
      const tones = GREYS.map((grey) => [...new Uint8ClampedArray(tinted(grey, r!, g!, b!))]);
      expect(tones).toContainEqual(got);
      expect(after[p * 4 + 3]).toBe(255);
    }
  });

  it('gives black the darkest tone and white the lightest, whatever the pattern', () => {
    const d = new Uint8ClampedArray(8 * 8 * 4);
    d.fill(255, 4 * 4 * 8); // the lower half white
    ditherPixels(d, 8, 8);
    for (let p = 0; p < 64; p++) expect([...d.subarray(p * 4, p * 4 + 3)]).toEqual(p < 32 ? GREYS[0] : GREYS[3]);
  });

  it('lays its pattern over a mid grey: two tones, in the same places every four pixels', () => {
    const d = new Uint8ClampedArray(8 * 8 * 4).fill(100);
    ditherPixels(d, 8, 8);
    const tone = (x: number, y: number) => d[(y * 8 + x) * 4]!;
    const seen = new Set<number>();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) seen.add(tone(x, y));
    expect(seen.size).toBe(2);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) expect([tone(x + 4, y), tone(x, y + 4)]).toEqual([tone(x, y), tone(x, y)]);
  });

  it('dithers a part of the picture, told where it lies, just as it dithers that part of the whole', () => {
    const whole = picture(W, H);
    const dithered = whole.slice();
    ditherPixels(dithered, W, H);
    // (At an odd corner, so that neither the pattern nor the memory lines up by chance.)
    for (const [x0, y0, w, h] of [
      [5, 3, 9, 7],
      [0, 0, 4, 4],
      [18, 14, 5, 3],
    ] as const) {
      const part = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) part.set(whole.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
      ditherPixels(part, w, h, x0, y0);
      for (let y = 0; y < h; y++) {
        expect([...part.subarray(y * w * 4, (y + 1) * w * 4)]).toEqual([...dithered.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4)]);
      }
    }
  });

  it('keeps its pattern in place to the left of and above the corner', () => {
    const d = new Uint8ClampedArray(4 * 4 * 4).fill(100);
    const shifted = d.slice();
    ditherPixels(d, 4, 4);
    ditherPixels(shifted, 4, 4, -8, -4);
    expect([...shifted]).toEqual([...d]);
  });
});
