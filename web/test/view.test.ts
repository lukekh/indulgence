import { describe, expect, it } from 'vitest';
import { C } from '../../shared/constants';
import { cameraFor, panLimit, panToKeep, project, viewportFor, MIN_VIEW_H_PX, MIN_VIEW_W_PX, TW } from '../src/view';
import { keepOnDisplay, textSize, MIN_TEXT_CSS_PX } from '../src/text';
import { altarStandX, ALTAR_STAND } from '../src/motion';

const CENTRE = C.AISLE_CENTRE_X;
/** Phones held upright: device px across and down, and device px to a CSS px. */
const PHONES: [string, number, number, number][] = [
  ['iPhone 14', 1170, 1992, 3],
  ['iPhone 15 Pro Max', 1290, 2217, 3],
  ['iPhone SE', 750, 1106, 2],
  ['iPhone 11', 828, 1500, 2],
  ['Galaxy S', 1080, 1920, 3],
  ['Pixel', 1081, 2100, 2.625],
];

describe('the viewport on a phone', () => {
  it('draws the art a CSS pixel to each of its own, where a whole bay would be a third of that', () => {
    const vp = viewportFor(1170, 1992, 3);
    expect(vp.scale).toBe(3);
    expect(vp.baseW).toBe(390);
    expect(vp.baseH).toBe(664);
    // Without the pixel density, the same screen is drawn as small as it ever was.
    expect(viewportFor(1170, 1992).scale).toBe(1);
  });

  it('always shows the pews and both side aisles, at a whole scale above one', () => {
    for (const [name, w, h, dpr] of PHONES) {
      const vp = viewportFor(w, h, dpr);
      expect(vp.scale, name).toBeGreaterThan(1);
      expect(Number.isInteger(vp.scale), name).toBe(true);
      expect(vp.baseW, name).toBeGreaterThanOrEqual(MIN_VIEW_W_PX);
      expect(vp.baseH, name).toBeGreaterThanOrEqual(MIN_VIEW_H_PX);
      const cam = cameraFor(CENTRE, vp);
      for (const x of C.SIDE_AISLE_X) {
        const [sx] = project(cam, x, C.ROW_Y[0]!);
        expect(sx, name).toBeGreaterThan(0);
        expect(sx, name).toBeLessThan(vp.baseW);
      }
    }
  });

  it('shows every row of seats when held on its side', () => {
    const vp = viewportFor(2250, 1026, 3);
    expect(vp.scale).toBe(3);
    const [, feet] = project(cameraFor(CENTRE, vp), CENTRE, C.ROW_Y.at(-1)!);
    expect(feet).toBeLessThan(vp.baseH);
  });

  it('leaves a desktop as it was, whatever its pixel density', () => {
    expect(viewportFor(1440, 900).scale).toBe(2);
    expect(viewportFor(1920, 1080).scale).toBe(3);
    expect(viewportFor(2880, 1800, 2).scale).toBe(4);
    expect(viewportFor(1920, 1080, 1.25).scale).toBe(3);
    expect(viewportFor(1536, 1908, 2).scale).toBe(2); // a tablet, upright
  });
});

describe('dragging the view', () => {
  const phone = viewportFor(1170, 1992, 3);

  it('reaches as far as a wide screen shows, and a wide screen is not dragged at all', () => {
    expect(phone.baseW + 2 * panLimit(phone)).toBe(C.BASE_W_PX);
    expect(panLimit(viewportFor(1440, 900))).toBe(0);
    expect(panLimit(viewportFor(2250, 1026, 3))).toBe(0);
  });

  it('brings either votive stand wholly into view, and keeps your bay your own', () => {
    const limit = panLimit(phone);
    // At rest both stands are off the screen.
    expect(project(cameraFor(CENTRE, phone), C.STAND_X[1]! + 0.5, 0)[0]).toBeLessThan(0);
    const left = cameraFor(CENTRE, phone, -limit);
    expect(project(left, C.STAND_X[0]! - 0.5, 0)[0]).toBeGreaterThanOrEqual(0);
    const right = cameraFor(CENTRE, phone, limit);
    expect(project(right, C.BAY_W + C.STAND_X[1]! + 0.5, 0)[0]).toBeLessThanOrEqual(phone.baseW);
    expect(left.bay).toBe(0);
    expect(right.bay).toBe(0);
  });

  it('goes back to your priest no further than it must', () => {
    const limit = panLimit(phone);
    const margin = 0.5 * TW;
    // In the middle of the pews: the camera stays where it is.
    expect(panToKeep(CENTRE, CENTRE, phone, 0, limit, margin)).toBe(0);
    expect(panToKeep(CENTRE, CENTRE, phone, 40, limit, margin)).toBe(40);
    // In its side aisle, or before either stand beside the altar: in view already, on any phone.
    for (const [, w, h, dpr] of PHONES) {
      const vp = viewportFor(w, h, dpr);
      for (const x of [...C.SIDE_AISLE_X, altarStandX(0, false) - ALTAR_STAND.half, altarStandX(1, true) + ALTAR_STAND.half]) {
        expect(panToKeep(x, CENTRE, vp, 0, panLimit(vp), margin)).toBe(0);
      }
    }
    // Dragged right across to the far arcade, it comes back until the priest is a margin inside the screen.
    const aisle = C.SIDE_AISLE_X[0]!;
    const pan = panToKeep(aisle, CENTRE, phone, limit, limit, margin);
    expect(pan).toBeLessThan(limit);
    expect(pan).toBeGreaterThanOrEqual(0);
    expect(project(cameraFor(CENTRE, phone, pan), aisle, 0)[0]).toBeGreaterThanOrEqual(Math.floor(margin));
    // And never past the limit.
    expect(panToKeep(C.BAY_W + 10, CENTRE, phone, 0, limit, margin)).toBe(limit);
    expect(panToKeep(-10, CENTRE, phone, 0, limit, margin)).toBe(-limit);
  });

  it('knows a narrow screen, where the stands are drawn beside the altar, from a wide one', () => {
    for (const [, w, h, dpr] of PHONES) expect(cameraFor(CENTRE, viewportFor(w, h, dpr)).narrow).toBe(true);
    expect(cameraFor(CENTRE, viewportFor(1440, 900)).narrow).toBe(false);
    expect(cameraFor(CENTRE, viewportFor(2250, 1026, 3)).narrow).toBe(false); // a phone on its side
    expect(cameraFor(CENTRE, viewportFor(1536, 1908, 2)).narrow).toBe(false); // a tablet
    expect(cameraFor(CENTRE, phone, 60).narrow).toBe(true);
  });
});

describe('text size', () => {
  it('is nine base pixels high on a desktop, as it was', () => {
    expect(textSize(2)).toBe(18);
    expect(textSize(3)).toBe(27);
    expect(textSize(1)).toBe(16);
    expect(textSize(4, 2)).toBe(36);
  });

  it('is never too small to read on a dense screen', () => {
    for (const [name, w, h, dpr] of PHONES) {
      const { scale } = viewportFor(w, h, dpr);
      expect(textSize(scale, dpr) / dpr, name).toBeGreaterThanOrEqual(MIN_TEXT_CSS_PX - 0.5);
    }
    // A tablet upright used to get 9 CSS px.
    expect(textSize(2, 2) / 2).toBe(MIN_TEXT_CSS_PX);
  });
});

describe('a name at the edge of the screen', () => {
  it('stays under its priest where there is room', () => {
    expect(keepOnDisplay(600, 180, 1170, 6)).toBe(600);
  });

  it('moves in no further than it must to be whole', () => {
    // Your priest in the right-hand side aisle of an upright phone, and in the left.
    expect(keepOnDisplay(1113, 180, 1170, 6)).toBe(1170 - 90 - 6);
    expect(keepOnDisplay(57, 180, 1170, 6)).toBe(96);
  });

  it('is left alone when its priest is off the screen, and centred if it is wider than the screen', () => {
    expect(keepOnDisplay(1300, 180, 1170, 6)).toBe(1300);
    expect(keepOnDisplay(-40, 180, 1170, 6)).toBe(-40);
    expect(keepOnDisplay(100, 400, 390)).toBe(195);
  });
});
