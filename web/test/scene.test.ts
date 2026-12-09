import { describe, expect, it } from 'vitest';
import { C } from '../../shared/constants';
import { boxOf, candleDrawable, candleSpots, fixedLights, furniture, glowStart, glowsIn, lightBox, standViews, windowLightAt, windowPoint, AMBIENT, CANDLE_BRIGHTNESS, GLOW_FIRST_ROWS, GLOW_FLOOR_ALPHA, GLOW_GAP_ROWS, GLOW_PERIOD, GLOW_REACH_X, GLOW_REACH_Y, GLOW_ROWS, HALO_ALPHA, HALO_AREA, HALO_BLUR, WINDOW_LIFT, type Glow } from '../src/scene';
import { COOL_DESIGNS, COOL_GLASS, DESIGNS, GLASS, inLancet } from '../src/glass';
import { ALTAR_STAND, STAND_REPEAT_Y, altarSlotPoint, slotPoint, standCopies } from '../src/motion';
import { cameraFor, project, viewportFor, visibleTiles } from '../src/view';
import { figureBox } from '../src/sprites';

describe('window light', () => {
  // A screen showing bay 0 and its neighbours on either side, down to y = 40.
  const glows = glowsIn(-20, 50, 40);
  const inBay = (b: number) => glows.filter((g) => g.bay === b);
  const rows = (tiles: number) => tiles / C.PEW_STEP_Y;

  it('falls again and again down every column of pews, 3 to 4 rows deep with 5 rows between', () => {
    for (const bay of [-1, 0, 1]) {
      const pools = inBay(bay);
      expect(pools.length).toBeGreaterThanOrEqual(2);
      pools.forEach((g, k) => {
        expect(g.k).toBe(k);
        expect(rows(g.y1 - g.y0)).toBe(GLOW_ROWS);
        expect(g.y0).toBeGreaterThanOrEqual(C.ROW_Y[0]! - 1.5);
        if (k > 0) expect(rows(g.y0 - pools[k - 1]!.y1)).toBe(GLOW_GAP_ROWS);
      });
    }
    // Further down the nave there are simply more of them, a period apart.
    const deep = glowsIn(-20, 50, 400).filter((g) => g.bay === 0);
    expect(deep.length).toBeGreaterThan(20);
    deep.forEach((g, k) => expect(g.y0).toBe(glowStart(0) + k * GLOW_PERIOD));
  });

  it('lies in an even bay six rows down, as a phone has always shown it', () => {
    // On a phone 664 px high the two pools centred down the screen began at y = 16.5 and 33.5.
    expect(GLOW_FIRST_ROWS).toBe(6);
    for (const bay of [-2, 0, 2, 14]) expect(glowStart(bay)).toBe(16.5);
    expect(inBay(0).map((g) => g.y0).slice(0, 2)).toEqual([16.5, 33.5]);
  });

  it('lies half a period up in the odd bays, so that from column to column the pools interlock', () => {
    for (const bay of [-3, -1, 1, 7]) expect(glowStart(bay)).toBe(glowStart(0) - GLOW_PERIOD / 2);
    const even = glowsIn(-20, 50, 200).filter((g) => g.bay === 0);
    const odd = glowsIn(-20, 50, 200).filter((g) => g.bay === 1);
    // Every odd pool lies wholly in the shadow between two even ones (or above the first).
    for (const g of odd) {
      for (const e of even) expect(g.y1 <= e.y0 || g.y0 >= e.y1).toBe(true);
    }
    even.slice(1).forEach((e, i) => {
      expect(odd[i + 1]!.y0).toBeGreaterThan(even[i]!.y1);
      expect(odd[i + 1]!.y1).toBeLessThan(e.y0);
    });
    // The shadow above and below each is the same.
    expect(even[0]!.y0 - odd[0]!.y1).toBeCloseTo(odd[1]!.y0 - even[0]!.y1);
  });

  it('belongs to the cathedral: the same from any bay, on any screen', () => {
    const same = (a: Glow[], b: Glow[]) => {
      let shared = 0;
      for (const g of a) {
        const h = b.find((x) => x.bay === g.bay && x.k === g.k);
        if (!h) continue;
        shared++;
        expect(h).toEqual(g);
        expect(h.design).toBe(g.design);
      }
      return shared;
    };
    // A phone in bay 0, a desktop in bay 0, a desktop in bay 1, a screen that sees five bays.
    const phone = glowsIn(4, 30, 52);
    const desktop = glowsIn(-6, 40, 27);
    const next = glowsIn(24, 70, 35);
    const wide = glowsIn(-60, 90, 90);
    expect(same(phone, desktop)).toBeGreaterThan(0);
    expect(same(desktop, next)).toBeGreaterThan(0);
    expect(same(phone, wide)).toBe(phone.length);
    expect(same(desktop, wide)).toBe(desktop.length);
    expect(same(next, wide)).toBe(next.length);
  });

  it('has a halo round each pool: four times the floor, eight times as blurred, a quarter as strong', () => {
    expect(HALO_AREA).toBe(4);
    expect(HALO_BLUR).toBe(8);
    expect(HALO_ALPHA).toBe(1 / 4);
    // As much light again as the pool itself, spread thin.
    expect(HALO_AREA * HALO_ALPHA).toBe(1);
    // Twice as long and twice as wide about the pool's middle: half a pool further each way,
    // and then as far again as its blur spreads.
    const pool = inBay(0)[0]!;
    expect(GLOW_REACH_X).toBeGreaterThan((pool.x1 - pool.x0) / 2);
    expect(GLOW_REACH_Y).toBeGreaterThan((pool.y1 - pool.y0) / 2);
  });

  it('counts a pool that is off the screen for as long as its halo reaches in', () => {
    const pool = inBay(0)[0]!;
    const seen = (x0: number, x1: number, yBottom: number) => glowsIn(x0, x1, yBottom).some((g) => g.bay === 0 && g.k === 0);
    // To the left of the pool, to the right of it, and above it.
    expect(seen(pool.x0 - GLOW_REACH_X - 40, pool.x0 - GLOW_REACH_X + 0.5, 40)).toBe(true);
    expect(seen(pool.x0 - GLOW_REACH_X - 40, pool.x0 - GLOW_REACH_X - 0.5, 40)).toBe(false);
    expect(seen(pool.x1 + GLOW_REACH_X - 0.5, pool.x1 + GLOW_REACH_X + 40, 40)).toBe(true);
    expect(seen(pool.x1 + GLOW_REACH_X + 0.5, pool.x1 + GLOW_REACH_X + 40, 40)).toBe(false);
    expect(seen(-20, 50, pool.y0 - GLOW_REACH_Y + 0.5)).toBe(true);
    expect(seen(-20, 50, pool.y0 - GLOW_REACH_Y - 0.5)).toBe(false);
    // So a narrow screen and a wide one still agree about every pool either can see the light of.
    const narrow = glowsIn(4, 30, 52);
    const wide = glowsIn(-6, 40, 52);
    for (const g of narrow) expect(wide.find((x) => x.bay === g.bay && x.k === g.k)).toEqual(g);
  });

  it('is what the nave is lit by: dim away from the windows, as bright in a pool as it ever was', () => {
    // (Before the windows lit anything, the whole nave was at 0.42.)
    expect(AMBIENT).toBeLessThan(0.3);
    expect(AMBIENT + WINDOW_LIFT * GLOW_FLOOR_ALPHA).toBeGreaterThanOrEqual(0.4);
    // A halo lifts it only a little.
    expect(WINDOW_LIFT * GLOW_FLOOR_ALPHA * HALO_ALPHA).toBeLessThan(0.05);
    // And the candles burn a little under full.
    expect(CANDLE_BRIGHTNESS).toBeLessThan(1);
    expect(CANDLE_BRIGHTNESS).toBeGreaterThanOrEqual(0.8);
  });

  it('starts a third of the way along the pews from its window, on the left, and reaches the far side of the nave', () => {
    const third = (C.PEW_X[1]! - C.PEW_X[0]!) / 3;
    for (const g of glows) {
      expect(g.x0 - g.bay * C.BAY_W).toBeCloseTo(C.PEW_X[0]! + third);
      expect(g.x1).toBeGreaterThan(g.bay * C.BAY_W + C.SIDE_AISLE_X[1]!);
    }
  });

  it('never falls in an arcade, among the columns and votive stands', () => {
    for (const g of glows) {
      const bx = g.bay * C.BAY_W;
      expect(g.x0).toBeGreaterThan(bx + C.ARCADE_X[1]! + 0.4);
      expect(g.x1).toBeLessThan(bx + C.BAY_W + C.ARCADE_X[0]! - 0.4);
    }
  });

  it('comes through warm glass in the even bays and blue and purple in the odd', () => {
    for (const g of glowsIn(-200, 200, 60)) expect(g.bay % 2 === 0 ? DESIGNS : COOL_DESIGNS).toContain(g.design);
  });

  it('shows a different window in each pool down a bay', () => {
    for (let bay = -60; bay <= 60; bay++) {
      const pools = glowsIn(bay * C.BAY_W, bay * C.BAY_W + 29, 120).filter((g) => g.bay === bay);
      expect(new Set(pools.map((g) => g.design)).size).toBe(pools.length);
    }
  });

  it('chooses among all the designs from bay to bay', () => {
    const seen = new Set<string>();
    for (const g of glowsIn(-60 * C.BAY_W, 60 * C.BAY_W, 40)) seen.add(g.design.name);
    expect([...seen].sort()).toEqual([...DESIGNS, ...COOL_DESIGNS].map((d) => d.name).sort());
  });
});

describe('window light at a point', () => {
  const glows = glowsIn(-20, 50, 40);
  /** World position of (u, v) in a pool's window. */
  const at = (g: Glow, u: number, v: number): [number, number] => [g.x0 + u * (g.x1 - g.x0), g.y0 + v * (g.y1 - g.y0)];
  /** A point well inside the window where glass (not lead) lets light through. */
  const glassPoint = (g: Glow): [number, number] => {
    for (let u = 0.3; u < 0.7; u += 0.01) {
      for (let v = 0.3; v < 0.7; v += 0.01) if (g.design.glass(u, v)) return [u, v];
    }
    throw new Error('no glass');
  };

  it("is the window's glass where it falls, at full strength", () => {
    for (const g of glows) {
      const [u, v] = glassPoint(g);
      const [x, y] = at(g, u, v);
      expect(windowPoint(g, x, y)[0]).toBeCloseTo(u);
      expect(windowPoint(g, x, y)[1]).toBeCloseTo(v);
      expect(windowLightAt([g], x, y)).toEqual({ colour: g.design.glass(u, v), strength: 1 });
    }
  });

  it('is the nearest glass on a lead, and nothing outside the arch', () => {
    const palette = [...Object.values(GLASS), ...Object.values(COOL_GLASS)];
    for (const g of glows) {
      // The lead round the edge of the window, just inside it.
      const lead = at(g, 0.5, 0.012);
      expect(g.design.glass(0.5, 0.012)).toBeUndefined();
      expect(palette).toContain(windowLightAt([g], ...lead)?.colour);
      // Beside the pointed apex, past the sill, and well off to either side.
      for (const [u, v] of [[0.97, 0.06], [0.97, 0.94], [-0.1, 0.5], [0.5, -0.2], [0.5, 1.2]] as const) {
        expect(inLancet(u, v)).toBe(false);
        expect(windowLightAt([g], ...at(g, u, v))).toBeUndefined();
      }
    }
    // Where the windows' light falls on no pool at all.
    expect(windowLightAt(glows, C.STAND_CENTRE_X, 12)).toBeUndefined();
  });

  it('lies sill toward its window, on the left, in every bay', () => {
    const mid = (g: Glow) => (g.y0 + g.y1) / 2;
    for (const bay of [-1, 0, 1]) {
      const g = glows.find((x) => x.bay === bay)!;
      // Across the sill the pool is the window's full width; at the far end, only its point.
      expect(windowLightAt([g], g.x0 + 0.5, g.y0 + 0.6)).toBeDefined();
      expect(windowLightAt([g], g.x1 - 0.3, g.y0 + 0.6)).toBeUndefined();
      expect(windowLightAt([g], g.x1 - 0.3, mid(g))?.strength).toBeGreaterThan(0);
    }
  });

  it('is cool in an odd bay and warm in an even one', () => {
    const lit = (bay: number) => {
      const g = glows.find((x) => x.bay === bay)!;
      return windowLightAt([g], ...at(g, ...glassPoint(g)))!.colour;
    };
    expect(Object.values(GLASS)).toContain(lit(0));
    expect(Object.values(COOL_GLASS)).toContain(lit(1));
    expect(Object.values(COOL_GLASS)).toContain(lit(-1));
  });
});

describe('votive stands in the nave', () => {
  const wide = cameraFor(C.AISLE_CENTRE_X, viewportFor(1440, 900));
  const phone = cameraFor(C.AISLE_CENTRE_X, viewportFor(1170, 1992, 3));
  const inside = ([x, y, w, h]: [number, number, number, number], px: number, py: number) => px >= x && px <= x + w && py >= y && py <= y + h;

  it('repeat down each arcade, and every one is that arcade\'s stand', () => {
    expect(wide.narrow).toBe(false);
    expect(standCopies(C.STAND_Y[1]!)).toBe(1);
    expect(standCopies(C.STAND_Y[0]! + STAND_REPEAT_Y)).toBe(2);
    const views = standViews(wide, -3, 37, 40);
    for (const arcade of [0, 1]) {
      const mine = views.filter((v) => v.arcade === arcade);
      expect(mine).toHaveLength(standCopies(40));
      expect(mine.length).toBeGreaterThanOrEqual(3);
      // Each is the first, moved down the arcade by a whole number of repeats.
      mine.forEach((v, k) => {
        expect(v.rect[0]).toBe(mine[0]!.rect[0]);
        expect(v.rect[2]).toBe(mine[0]!.rect[2]);
        expect(v.rect[1] - mine[0]!.rect[1]).toBe(k * STAND_REPEAT_Y * C.TILE_H_PX);
      });
      // They do not run into each other.
      expect(STAND_REPEAT_Y).toBeGreaterThan(C.STAND_Y[1]! - C.STAND_Y[0]! + 1);
    }
  });

  it('show a candle in its place on every one of them', () => {
    const c = { arcade: 1, slot: 13 };
    const spots = candleSpots(wide, c, 40);
    expect(spots).toHaveLength(standCopies(40));
    expect(spots[0]).toEqual(slotPoint(1, 13, true));
    const views = standViews(wide, -3, 37, 40).filter((v) => v.arcade === 1);
    spots.forEach((s, k) => {
      expect(s.x).toBe(spots[0]!.x);
      expect(s.y).toBeCloseTo(spots[0]!.y + k * STAND_REPEAT_Y);
      expect(inside(views[k]!.rect, ...project(wide, s.x, s.y))).toBe(true);
    });
  });

  it('stand beside the altar as well on a narrow screen, one on each side, in view', () => {
    expect(phone.narrow).toBe(true);
    const vp = viewportFor(1170, 1992, 3);
    const views = standViews(phone, 4, 30, 55);
    // Before the arcades' own, so a tap finds it first; and none on a wide screen.
    const [left, right] = [views.find((v) => v.arcade === 0)!, views.find((v) => v.arcade === 1)!];
    for (const v of [left, right]) {
      expect(v.rect[0]).toBeGreaterThanOrEqual(0);
      expect(v.rect[0] + v.rect[2]).toBeLessThanOrEqual(vp.baseW);
      expect(v.rect[1] + v.rect[3]).toBeLessThan(project(phone, 0, C.ROW_Y[0]! - 1)[1]);
    }
    const [altarL] = project(phone, C.ALTAR_X[0]! - 0.5, 0);
    const [altarR] = project(phone, C.ALTAR_X[1]! + 0.5, 0);
    expect(left.rect[0] + left.rect[2]).toBeLessThanOrEqual(altarL);
    expect(right.rect[0]).toBeGreaterThanOrEqual(altarR);
    // One more for each arcade than a wide screen draws.
    const arcades = new Set(views.map((v) => v.arcade)).size;
    expect(views).toHaveLength(arcades * (standCopies(55) + 1));
    expect(standViews({ ...phone, narrow: false }, 4, 30, 55)).toHaveLength(arcades * standCopies(55));
  });

  it('show a candle there first, and still down the arcade', () => {
    for (const c of [{ arcade: 0, slot: 4 }, { arcade: 1, slot: 27 }]) {
      const spots = candleSpots(phone, c, 55);
      expect(spots).toHaveLength(standCopies(55) + 1);
      expect(spots[0]).toEqual(altarSlotPoint(c.arcade, c.slot, c.arcade === 1));
      expect(spots[0]!.y).toBeLessThan(ALTAR_STAND.front);
      expect(spots[1]).toEqual(slotPoint(c.arcade, c.slot, c.arcade === 1));
      const view = standViews(phone, 4, 30, 55).find((v) => v.arcade === c.arcade)!;
      expect(inside(view.rect, ...project(phone, spots[0]!.x, spots[0]!.y))).toBe(true);
    }
  });
});

describe('every pixel a thing may touch', () => {
  /** A context that keeps each rectangle filled on it. */
  function filled(draw: (ctx: CanvasRenderingContext2D) => void): [number, number, number, number][] {
    const rects: [number, number, number, number][] = [];
    draw({ fillStyle: '', fillRect: (x: number, y: number, w: number, h: number) => void rects.push([x, y, w, h]) } as unknown as CanvasRenderingContext2D);
    return rects;
  }

  for (const [name, w, h, dpr] of [
    ['a desktop', 1440, 900, 1],
    ['a phone', 1170, 1992, 3],
  ] as const) {
    it(`is known for all the furniture, on ${name}`, () => {
      const vp = viewportFor(w, h, dpr);
      const cam = cameraFor(17, vp);
      const { x0, x1, yMax } = visibleTiles(cam, vp);
      const all = furniture(cam, x0, x1, yMax);
      expect(all.length).toBeGreaterThan(50);
      for (const d of all) {
        expect(d.box).toBeDefined();
        const [bx, by, bw, bh] = d.box!;
        expect([bx, by, bw, bh].every(Number.isInteger)).toBe(true);
        const rects = filled(d.draw);
        expect(rects.length).toBeGreaterThan(0);
        for (const [x, y, rw, rh] of rects) {
          expect(x).toBeGreaterThanOrEqual(bx);
          expect(y).toBeGreaterThanOrEqual(by);
          expect(x + rw).toBeLessThanOrEqual(bx + bw);
          expect(y + rh).toBeLessThanOrEqual(by + bh);
        }
      }
      // A column is tall and thin; a pew is wide and low.
      const tall = all.filter((d) => d.box![3] > 90);
      expect(tall.length).toBeGreaterThan(4);
      for (const d of tall) expect(d.box![2]).toBeLessThan(20);
    });
  }

  it('is not claimed for something drawn with more than filled rectangles', () => {
    expect(boxOf((ctx) => ctx.fillRect(3, 4, 10, 2))).toEqual([3, 4, 10, 2]);
    expect(boxOf((ctx) => ctx.fillRect(3.5, 4.5, 1, 1))).toEqual([3, 4, 2, 2]);
    expect(
      boxOf((ctx) => {
        ctx.fillRect(3, 4, 10, 2);
        ctx.drawImage(undefined as unknown as HTMLCanvasElement, 0, 0);
      }),
    ).toBeUndefined();
    expect(boxOf(() => {})).toBeUndefined();
  });

  it("holds a candle within the box that is also where it is pointed at", () => {
    const vp = viewportFor(1440, 900, 1);
    const cam = cameraFor(17, vp);
    for (const size of ['taper', 'votive', 'pillar', 'paschal'] as const) {
      const c = { arcade: 1, slot: 7, size, litAt: 100, expiresAt: 1000 };
      for (const spot of candleSpots(cam, c, 40)) {
        for (const [now, pointedAt] of [
          [0, true],
          [500, false],
        ] as const) {
          const d = candleDrawable(cam, c, now, pointedAt, spot);
          const [bx, by, bw, bh] = d.hit;
          for (const [x, y, rw, rh] of filled(d.draw)) {
            expect(x).toBeGreaterThanOrEqual(bx);
            expect(y).toBeGreaterThanOrEqual(by);
            expect(x + rw).toBeLessThanOrEqual(bx + bw);
            expect(y + rh).toBeLessThanOrEqual(by + bh);
          }
        }
      }
    }
  });

  it('holds a light as far as it reaches', () => {
    expect(lightBox({ x: 100, y: 50, r: 30, power: 0.5 })).toEqual([70, 20, 61, 61]);
    const [x, y, w, h] = lightBox({ x: 100.6, y: 50.2, r: 18, power: 0.3 });
    expect(x).toBeLessThanOrEqual(100.6 - 18);
    expect(y).toBeLessThanOrEqual(50.2 - 18);
    expect(x + w).toBeGreaterThanOrEqual(100.6 + 18);
    expect(y + h).toBeGreaterThanOrEqual(50.2 + 18);
  });

  it('holds a figure: its frame, the outline round it and the ring of one picked out', () => {
    // A 32 px frame stands with its feet 2 px above its foot; the ring is 2 px beyond it all round.
    expect(figureBox(100, 200)).toEqual([82, 168, 36, 36]);
  });

  it('numbers the steady flames bay by bay, the same number in every bay', () => {
    const vp = viewportFor(1440, 900, 1);
    const cam = cameraFor(17, vp);
    const { x0, x1, yMax } = visibleTiles(cam, vp);
    const bays = Math.floor(x1 / C.BAY_W) + 1 - (Math.floor(x0 / C.BAY_W) - 1) + 1;
    const lights = fixedLights(cam, x0, x1, yMax);
    expect(lights.length % bays).toBe(0);
    const perBay = lights.length / bays;
    // The same flames, a bay to the right, a bay's worth of numbers on.
    for (let i = 0; i + perBay < lights.length; i++) {
      expect(lights[i + perBay]!.x - lights[i]!.x).toBe(C.BAY_W * C.TILE_W_PX);
      expect(lights[i + perBay]!.y).toBe(lights[i]!.y);
    }
  });
});
