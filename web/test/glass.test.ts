import { describe, expect, it } from 'vitest';
import { blur, designFor, dominantGlass, inLancet, lightThrough, rasterise, saturate, windowSeed, COOL_DESIGNS, COOL_GLASS, DESIGNS, GLASS, type GlassName, type Rgb, type WindowDesign } from '../src/glass';

/** Samples of a design on a grid over its window, (u, v) → glass. */
function samples(rows = 180, cols = 60): { u: number; v: number }[] {
  const out: { u: number; v: number }[] = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) out.push({ u: (i + 0.5) / rows, v: (j + 0.5) / cols });
  return out;
}

describe('the lancet', () => {
  /** How much of the window's width is glass at u. */
  const width = (u: number) => samples(1, 400).filter((p) => inLancet(u, p.v)).length / 400;

  it('has straight sides from the sill, then a pointed arch', () => {
    for (const u of [0.01, 0.2, 0.4, 0.6]) expect(width(u)).toBeCloseTo(1, 1);
    let last = 1;
    for (let u = 0.7; u < 1; u += 0.03) {
      expect(width(u)).toBeLessThanOrEqual(last);
      last = width(u);
    }
    expect(width(0.99)).toBeLessThan(0.15);
    expect(inLancet(0.99, 0.5)).toBe(true);
  });

  it('is symmetric across its middle, and empty outside it', () => {
    for (const { u, v } of samples(40, 20)) expect(inLancet(u, v)).toBe(inLancet(u, 1 - v));
    for (const [u, v] of [[-0.01, 0.5], [1.01, 0.5], [0.5, -0.01], [0.5, 1.01], [0.95, 0.05], [0.95, 0.95]] as const) expect(inLancet(u, v)).toBe(false);
  });
});

describe('the window designs', () => {
  const palette = Object.values(GLASS);

  it('are glass only inside the arch, with leads between the pieces', () => {
    for (const d of DESIGNS) {
      let lit = 0;
      for (const { u, v } of samples()) {
        const c = d.glass(u, v);
        if (!inLancet(u, v)) expect(c).toBeUndefined();
        if (c) lit++;
      }
      // Leads and saddle bars stop some of the light, but most comes through.
      expect(lightThrough(d)).toBeGreaterThan(0.4);
      expect(lightThrough(d)).toBeLessThan(0.85);
      expect(lit).toBeGreaterThan(0);
    }
  });

  it('are made of medieval glass: mostly reds, oranges and greens, with blue as an accent', () => {
    const count = new Map<Rgb, number>();
    let total = 0;
    for (const d of DESIGNS) {
      for (const { u, v } of samples()) {
        const c = d.glass(u, v);
        if (!c) continue;
        expect(palette).toContain(c);
        count.set(c, (count.get(c) ?? 0) + 1);
        total++;
      }
    }
    const share = (...cs: Rgb[]) => cs.reduce((n, c) => n + (count.get(c) ?? 0), 0) / total;
    expect(share(GLASS.ruby, GLASS.amber, GLASS.gold)).toBeGreaterThan(0.45);
    expect(share(GLASS.green, GLASS.leaf)).toBeGreaterThan(0.2);
    expect(share(GLASS.cobalt, GLASS.azure)).toBeLessThan(0.08);
    for (const c of [GLASS.ruby, GLASS.amber, GLASS.green]) expect(share(c)).toBeGreaterThan(share(GLASS.white));
  });

  it('each look different', () => {
    const names = new Set(DESIGNS.map((d) => d.name));
    expect(names.size).toBe(DESIGNS.length);
    expect(DESIGNS.length).toBeGreaterThanOrEqual(4);
    const signature = (d: (typeof DESIGNS)[number]) => samples(30, 10).map(({ u, v }) => d.glass(u, v)?.join(',') ?? '-').join(' ');
    expect(new Set(DESIGNS.map(signature)).size).toBe(DESIGNS.length);
  });

  it('are chosen by a hash of the bay: never the same twice running, and every one before any comes round again', () => {
    const n = DESIGNS.length;
    for (let bay = -300; bay <= 300; bay++) {
      const seen = new Set<WindowDesign>();
      for (let k = 0; k < n; k++) {
        const d = designFor(bay, k);
        expect(designFor(bay, k)).toBe(d);
        expect(designFor(bay, k + 1)).not.toBe(d);
        seen.add(d);
      }
      expect(seen.size).toBe(n);
      expect(designFor(bay, n)).toBe(designFor(bay, 0));
      expect(designFor(bay, 7 * n + 3)).toBe(designFor(bay, 3));
    }
  });

  it('begin with a different window from bay to bay, by a seed hashed from the bay', () => {
    const seeds = new Set<number>();
    const firsts = new Set<string>();
    for (let bay = -200; bay <= 200; bay++) {
      const seed = windowSeed(bay);
      expect(Number.isInteger(seed) && seed >= 0).toBe(true);
      expect(windowSeed(bay)).toBe(seed);
      seeds.add(seed);
      firsts.add(designFor(bay, 0).name.replace(', in blue', ''));
    }
    expect(seeds.size).toBe(401);
    expect(firsts.size).toBe(DESIGNS.length);
  });

  it('give each ray of light the glass that fills its part of the window', () => {
    for (const d of DESIGNS) for (const [u0, u1] of [[0, 0.25], [0.5, 0.75]]) expect(palette).toContain(dominantGlass(d, u0!, u1!));
  });
});

describe("the odd bays' windows", () => {
  const names = Object.keys(GLASS) as GlassName[];
  const nameOf = new Map<Rgb, GlassName>(names.map((n) => [GLASS[n], n]));

  it('are the same designs, lead for lead, each piece in its own cool glass', () => {
    expect(COOL_DESIGNS).toHaveLength(DESIGNS.length);
    DESIGNS.forEach((warm, i) => {
      const cold = COOL_DESIGNS[i]!;
      expect(cold.name).toBe(`${warm.name}, in blue`);
      for (const { u, v } of samples(60, 20)) {
        const c = warm.glass(u, v);
        expect(cold.glass(u, v)).toBe(c && COOL_GLASS[nameOf.get(c)!]);
      }
      expect(lightThrough(cold)).toBeCloseTo(lightThrough(warm), 5);
    });
  });

  it('are blue and purple: every glass is bluest, and none is a warm one', () => {
    const cool = Object.values(COOL_GLASS);
    expect(new Set(cool.map((c) => c.join())).size).toBe(names.length);
    for (const [r, g, b] of cool) {
      expect(b).toBeGreaterThan(r);
      expect(b).toBeGreaterThan(g);
    }
    for (const c of cool) expect(Object.values(GLASS).map((w) => w.join())).not.toContain(c.join());
  });

  it('light the odd bays, and the warm glass the even: the columns alternate', () => {
    for (let bay = -40; bay <= 40; bay++) {
      for (let k = 0; k < 6; k++) expect(bay % 2 === 0 ? DESIGNS : COOL_DESIGNS).toContain(designFor(bay, k));
    }
  });

  it('give each ray of light a cool glass', () => {
    for (const d of COOL_DESIGNS) for (const [u0, u1] of [[0, 0.25], [0.5, 0.75]]) expect(Object.values(COOL_GLASS)).toContain(dominantGlass(d, u0!, u1!));
  });
});

describe('drawing the light', () => {
  it('rasterises glass as premultiplied pixels, dark where no light comes through', () => {
    const px = rasterise(2, 1, (x) => (x < 1 ? GLASS.ruby : undefined), 2);
    expect(Array.from(px.slice(0, 4)).map((n) => Math.round(n * 255))).toEqual([...GLASS.ruby, 255]);
    expect(Array.from(px.slice(4))).toEqual([0, 0, 0, 0]);
  });

  it('blurs without losing light', () => {
    const w = 21;
    const px = new Float32Array(w * w * 4);
    px.set([0.5, 0.25, 1, 1], (10 * w + 10) * 4);
    blur(px, w, w, 2);
    const total = [0, 1, 2, 3].map((c) => px.filter((_, i) => i % 4 === c).reduce((a, b) => a + b, 0));
    total.forEach((t, c) => expect(t).toBeCloseTo([0.5, 0.25, 1, 1][c]!, 4));
    expect(px[(10 * w + 10) * 4 + 3]).toBeLessThan(0.2);
    expect(px[(10 * w + 14) * 4 + 3]).toBeGreaterThan(0);
  });
});

describe('saturate', () => {
  it('pushes a muddy colour back toward its hue, keeping its brightness and coverage', () => {
    // Half-covered pixel of a dull orange, premultiplied.
    const px = new Float32Array([0.6 * 0.5, 0.45 * 0.5, 0.35 * 0.5, 0.5]);
    const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
    const before = lum(0.6, 0.45, 0.35);
    saturate(px, 1.8);
    const [r, g, b, a] = [px[0]! / px[3]!, px[1]! / px[3]!, px[2]! / px[3]!, px[3]!];
    expect(a).toBe(0.5);
    expect(lum(r, g, b)).toBeCloseTo(before, 5);
    expect(r - b).toBeGreaterThan(0.6 - 0.35);
  });

  it('leaves grey and empty pixels alone', () => {
    const px = new Float32Array([0.3, 0.3, 0.3, 0.6, 0, 0, 0, 0]);
    saturate(px, 2);
    expect(Array.from(px)).toEqual(Array.from(new Float32Array([0.3, 0.3, 0.3, 0.6, 0, 0, 0, 0])));
  });
});
