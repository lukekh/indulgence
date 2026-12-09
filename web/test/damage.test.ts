import { describe, expect, it } from 'vitest';
import { around, partsToPaint, touches, Damage, type Box } from '../src/damage';

const area = (b: Box) => b[2] * b[3];
const inside = (inner: Box, outer: Box) => inner[0] >= outer[0] && inner[1] >= outer[1] && inner[0] + inner[2] <= outer[0] + outer[2] && inner[1] + inner[3] <= outer[1] + outer[3];

describe('boxes of the picture', () => {
  it('touch when they share a pixel, and not when they only share an edge', () => {
    expect(touches([0, 0, 10, 10], [9, 9, 5, 5])).toBe(true);
    expect(touches([0, 0, 10, 10], [10, 0, 5, 5])).toBe(false);
    expect(touches([0, 0, 10, 10], [0, 10, 5, 5])).toBe(false);
    expect(touches([0, 0, 10, 10], [3, 3, 2, 2])).toBe(true);
    expect(touches([0, 0, 10, 10], [-5, -5, 5, 5])).toBe(false);
  });

  it('have a smallest box round any two', () => {
    expect(around([0, 0, 10, 10], [20, 5, 4, 30])).toEqual([0, 0, 24, 35]);
    expect(around([5, 5, 2, 2], [0, 0, 10, 10])).toEqual([0, 0, 10, 10]);
  });
});

describe('what has changed in the picture', () => {
  const at = (x: number, y: number): Box => [x, y, 36, 36];

  it('is nothing, when everything looks as it did and is where it was', () => {
    const d = new Damage();
    d.note('altar', 'stone', [100, 0, 112, 40]);
    d.note('priest', 'kneeling', at(50, 50));
    expect(d.changed()).toHaveLength(2); // both are new to the picture
    for (let frame = 0; frame < 3; frame++) {
      d.note('altar', 'stone', [100, 0, 112, 40]);
      d.note('priest', 'kneeling', at(50, 50));
      expect(d.changed()).toEqual([]);
    }
  });

  it('is where something was and where it now is, when it has moved', () => {
    const d = new Damage();
    d.note('priest', 'walking, frame 3', at(50, 50));
    d.changed();
    d.note('priest', 'walking, frame 3', at(50, 49));
    expect(d.changed()).toEqual([at(50, 50), at(50, 49)]);
  });

  it('is where something stands, when only its look has changed', () => {
    const d = new Damage();
    d.note('priest', 'walking, frame 3', at(50, 50));
    d.changed();
    d.note('priest', 'walking, frame 4', at(50, 50));
    expect(d.changed()).toEqual([at(50, 50), at(50, 50)]);
  });

  it('is where something has come, and where something has gone', () => {
    const d = new Damage();
    d.note('priest', 'kneeling', at(50, 50));
    d.changed();
    d.note('priest', 'kneeling', at(50, 50));
    d.note('candle', 'unlit', [200, 80, 7, 12]);
    expect(d.changed()).toEqual([[200, 80, 7, 12]]);
    d.note('candle', 'unlit', [200, 80, 7, 12]);
    expect(d.changed()).toEqual([at(50, 50)]);
    // And once gone it is forgotten: nothing more to paint for it.
    d.note('candle', 'unlit', [200, 80, 7, 12]);
    expect(d.changed()).toEqual([]);
  });

  it('compares each frame with the one before, not with the first', () => {
    const d = new Damage();
    for (let y = 100; y > 90; y--) {
      d.note('priest', 'walking', at(50, y));
      const changed = d.changed();
      if (y < 100) expect(changed).toEqual([at(50, y + 1), at(50, y)]);
    }
  });
});

describe('the parts of the picture to paint', () => {
  const W = 640;
  const H = 664;

  it('are none when nothing changed, or when what changed is off the picture', () => {
    expect(partsToPaint([], W, H)).toEqual([]);
    expect(partsToPaint([[-50, 10, 40, 40]], W, H)).toEqual([]);
    expect(partsToPaint([[10, H, 40, 40]], W, H)).toEqual([]);
  });

  it('are cut to the picture and lie on whole pixels', () => {
    expect(partsToPaint([[-10.5, 20.25, 30, 30.5]], W, H)).toEqual([[0, 20, 20, 31]]);
    expect(partsToPaint([[W - 10, H - 10, 50, 50]], W, H)).toEqual([[W - 10, H - 10, 10, 10]]);
  });

  it('join where a figure was to where it is, one step on', () => {
    const parts = partsToPaint(
      [
        [100, 200, 36, 36],
        [100, 199, 36, 36],
      ],
      W,
      H,
    );
    expect(parts).toEqual([[100, 199, 36, 37]]);
  });

  it('stay apart when they are far apart, and never overlap', () => {
    const changed: Box[] = [
      [10, 10, 36, 36],
      [400, 500, 36, 36],
      [20, 20, 36, 36],
      [300, 40, 80, 50],
    ];
    const parts = partsToPaint(changed, W, H);
    expect(parts).not.toBe('all');
    const list = parts as Box[];
    expect(list).toHaveLength(3);
    for (const c of changed) expect(list.some((p) => inside(c, p))).toBe(true);
    for (const a of list) for (const b of list) if (a !== b) expect(touches(a, b)).toBe(false);
    // Little is painted that did not change.
    expect(list.reduce((n, b) => n + area(b), 0)).toBeLessThan(changed.reduce((n, b) => n + area(b), 0) + 1200);
  });

  it('are the whole picture when most of it changed, or it changed in a great many places', () => {
    expect(partsToPaint([[0, 0, W, H * 0.6]], W, H)).toBe('all');
    // (Far enough apart that none is worth joining to its neighbour.)
    const scattered: Box[] = Array.from({ length: 20 }, (_, i) => [(i % 4) * 150, Math.floor(i / 4) * 130, 30, 30]);
    expect(partsToPaint(scattered, W, H)).toBe('all');
    expect(partsToPaint(scattered.slice(0, 8), W, H)).toHaveLength(8);
  });
});
