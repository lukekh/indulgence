// What has changed in the cathedral's picture since it was last painted.
//
// Almost nothing in the nave moves: the floor, the pews, the columns, the light, and a
// congregation on its knees. A priest walking in is a small figure crossing a still picture.
// So the viewer does not paint the picture again for every frame. It keeps the last one, and
// for each thing in it (a figure, a candle, a light) a note of how it looked and where; each
// frame it notes them again, and paints only the places where a note has changed, where
// something new has come or where something has gone. A frame in which nothing moved costs
// nothing to paint.
//
// What "how it looked" must cover is everything the thing's picture depends on, apart from
// what the whole picture depends on (the camera: when that changes, everything is painted).

/** A rectangle of the picture: left, top, width, height, in its pixels. */
export type Box = readonly [x: number, y: number, w: number, h: number];

/** Whether two boxes share any pixel. */
export function touches(a: Box, b: Box): boolean {
  return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

/** The smallest box round both. */
export function around(a: Box, b: Box): Box {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
}

const area = (b: Box) => b[2] * b[3];

/**
 * Painting two boxes as one costs the pixels between them; painting them apart costs a second
 * round of everything that is done once for each box. Boxes are joined when the pixels wasted
 * are fewer than this.
 */
const JOIN_WASTE_PX = 1200;
/** Past this share of the picture, it is cheaper to paint it all than to pick over the parts. */
const ALL_SHARE = 0.5;
/** And past this many separate parts. */
const MOST_PARTS = 12;

/**
 * The parts of a `width` × `height` picture to paint, for these changed boxes: cut to the
 * picture, on whole pixels, none overlapping another, and near neighbours joined. `'all'` if
 * they come to most of the picture, and none if nothing changed within it.
 */
export function partsToPaint(changed: readonly Box[], width: number, height: number): Box[] | 'all' {
  const parts: Box[] = [];
  for (const [bx, by, bw, bh] of changed) {
    const x = Math.max(0, Math.floor(bx));
    const y = Math.max(0, Math.floor(by));
    const w = Math.min(width, Math.ceil(bx + bw)) - x;
    const h = Math.min(height, Math.ceil(by + bh)) - y;
    if (w > 0 && h > 0) parts.push([x, y, w, h]);
  }
  // Join any two that overlap, or that waste little when painted as one, until none do.
  for (let joined = true; joined; ) {
    joined = false;
    for (let i = 0; i < parts.length && !joined; i++) {
      for (let j = i + 1; j < parts.length && !joined; j++) {
        const a = parts[i]!;
        const b = parts[j]!;
        const both = around(a, b);
        if (touches(a, b) || area(both) - area(a) - area(b) < JOIN_WASTE_PX) {
          parts[i] = both;
          parts.splice(j, 1);
          joined = true;
        }
      }
    }
  }
  const total = parts.reduce((n, b) => n + area(b), 0);
  if (parts.length > MOST_PARTS || total > ALL_SHARE * width * height) return 'all';
  return parts;
}

interface Note {
  look: string;
  box: Box;
}

const sameBox = (a: Box, b: Box) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];

/** The notes of what is in the picture: taken each frame, and compared with the frame before. */
export class Damage {
  private painted = new Map<string, Note>();
  private noted = new Map<string, Note>();

  /**
   * Something in this frame's picture. `look` is all that its picture depends on; `box` is
   * every pixel it may touch (its light too, if it casts one).
   */
  note(key: string, look: string, box: Box) {
    this.noted.set(key, { look, box });
  }

  /**
   * The boxes that differ from the last frame's: where something looks different (both where
   * it was and where it is), where something has come and where something has gone. The
   * notes taken since the last call become the picture to compare the next frame with.
   */
  changed(): Box[] {
    const out: Box[] = [];
    for (const [key, now] of this.noted) {
      const was = this.painted.get(key);
      if (!was) out.push(now.box);
      else if (was.look !== now.look || !sameBox(was.box, now.box)) out.push(was.box, now.box);
    }
    for (const [key, was] of this.painted) if (!this.noted.has(key)) out.push(was.box);
    [this.painted, this.noted] = [this.noted, this.painted];
    this.noted.clear();
    return out;
  }
}
