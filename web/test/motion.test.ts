import { describe, expect, it } from 'vitest';
import { C, seatPos } from '../../shared/constants';
import { poseAt, along, pathLength, enterPath, departPaths, approachPoint, seatedAt, slotPoint, altarSlotPoint, altarStandX, candleSetDownAt, candleShown, ALTAR_STAND, STAND_REPEAT_Y, type PriestPlan } from '../src/motion';
import { cameraFor, project, standFacesLeft, viewportFor } from '../src/view';

const seat = { bay: 0, row: 1, half: 0, seat: 3 };
const [sx, sy] = seatPos(0, 1, 0, 3);

describe('projection', () => {
  it('looks straight up the nave: pews are horizontal, the altar is at the top', () => {
    const vp = viewportFor(1440, 866);
    const cam = cameraFor(15, vp);
    // Across the nave is screen x; toward the altar is up the screen.
    const [ax, ay] = project(cam, 15, 6);
    const [bx, by] = project(cam, 26, 6);
    expect(by).toBe(ay);
    expect(bx - ax).toBe(11 * C.TILE_W_PX);
    expect(project(cam, 15, 8)[1] - ay).toBe(2 * C.TILE_H_PX);
    expect(ax).toBe(Math.round(vp.baseW / 2));
    // The altar sits just below the top of the screen.
    expect(project(cam, 17, C.ALTAR_Y[0]!)[1]).toBeLessThan(60);
  });
});

describe('votive stands', () => {
  it('face in toward your column of pews from both sides', () => {
    const cam = cameraFor(C.BAY_W * 2 + C.AISLE_CENTRE_X, viewportFor(1440, 900));
    expect(cam.bay).toBe(2);
    // Your left arcade and those beyond it face right; your right arcade and beyond face left.
    expect([1, 2, 3, 4].map((a) => standFacesLeft(cam, a))).toEqual([false, false, true, true]);
  });

  it('step their tiers back away from the front, mirrored when facing left', () => {
    const front = slotPoint(3, 2);
    const back = slotPoint(3, 32);
    expect(back.x).toBeLessThan(front.x);
    expect(back.lift).toBeGreaterThan(front.lift);
    const centre = 3 * C.BAY_W + C.STAND_CENTRE_X;
    expect(slotPoint(3, 2, true).x - centre).toBeCloseTo(centre - front.x);
    expect(slotPoint(3, 32, true).x).toBeGreaterThan(slotPoint(3, 2, true).x);
    expect(slotPoint(3, 32, true).y).toBe(back.y);
  });

  it('are the same stand again down the arcade: every slot a whole repeat further on', () => {
    for (const slot of [0, 9, 17, 39]) {
      const first = slotPoint(3, slot, true);
      expect(slotPoint(3, slot, true, 2)).toEqual({ ...first, y: first.y + 2 * STAND_REPEAT_Y });
    }
  });
});

describe('the stands beside the altar', () => {
  const altar = C.AISLE_CENTRE_X;

  it('stand one on each side of it, clear of the altar and inside the side aisles', () => {
    // Arcade 0's is to the left of bay 0's altar; arcade 1's to the right of it.
    const left = altarStandX(0, false);
    const right = altarStandX(1, true);
    expect(altar - left).toBe(right - altar);
    expect(left + ALTAR_STAND.half).toBeLessThanOrEqual(C.ALTAR_X[0]! - 0.5);
    expect(right - ALTAR_STAND.half).toBeGreaterThanOrEqual(C.ALTAR_X[1]! + 0.5);
    expect(left - ALTAR_STAND.half).toBeGreaterThan(C.SIDE_AISLE_X[0]!);
    expect(right + ALTAR_STAND.half).toBeLessThan(C.SIDE_AISLE_X[1]!);
    // The same stand seen from the bay on its other side is beside that bay's altar.
    expect(altarStandX(1, false)).toBe(C.BAY_W + left);
  });

  it('face down the nave: slots across, tiers stepping back and up toward the wall', () => {
    for (const right of [false, true]) {
      const arcade = right ? 1 : 0;
      const xs = Array.from({ length: 10 }, (_, k) => altarSlotPoint(arcade, k, right));
      for (const p of xs) {
        expect(p.y).toBe(xs[0]!.y);
        expect(Math.abs(p.x - altarStandX(arcade, right))).toBeLessThanOrEqual(ALTAR_STAND.half - ALTAR_STAND.inset + 1e-9);
      }
      // Slot 0 is the end nearest the altar, as it is the altar end in the arcade.
      xs.slice(1).forEach((p, i) => expect(Math.abs(p.x - altar)).toBeGreaterThan(Math.abs(xs[i]!.x - altar)));
      const front = altarSlotPoint(arcade, 3, right);
      const back = altarSlotPoint(arcade, 33, right);
      expect(back.x).toBeCloseTo(front.x);
      expect(back.y).toBeLessThan(front.y);
      expect(back.lift).toBeGreaterThan(front.lift);
      expect(front.y).toBeLessThan(ALTAR_STAND.front);
      expect(back.y).toBeGreaterThan(ALTAR_STAND.front - C.STAND_TIERS * ALTAR_STAND.tier);
    }
  });
});

describe('paths', () => {
  it('walks axis-aligned segments and reports heading', () => {
    const path: [number, number][] = [
      [0, 0],
      [0, -4],
      [3, -4],
    ];
    expect(pathLength(path)).toBe(7);
    expect(along(path, 2)).toEqual({ p: [0, -2], dir: 'up', done: false });
    expect(along(path, 5)).toEqual({ p: [1, -4], dir: 'right', done: false });
    expect(along(path, 99).done).toBe(true);
  });

  it('comes up its side aisle from below the screen and side-steps into the pew', () => {
    const side = C.SIDE_AISLE_X[0]!;
    expect(enterPath(seat)).toEqual([
      [side, C.ENTRY_Y],
      [side, sy],
      [sx, sy],
    ]);
    expect(enterPath({ ...seat, entryY: 40 })[0]).toEqual([side, 40]);
    // Pews span the nave between the side aisles.
    expect(C.PEW_X[0]).toBeGreaterThan(side);
    expect(C.PEW_X[1]).toBeLessThan(C.SIDE_AISLE_X[1]!);
  });

  it('departs along its pew to the side aisle and the stand beside it, then out by the door', () => {
    const plan: PriestPlan = { ...seat, state: 'Departing', since: 0, candle: { arcade: 0, slot: 4 } };
    const { toStand, toDoor, approach } = departPaths(plan);
    expect(toStand[1]).toEqual([C.SIDE_AISLE_X[0], sy]);
    expect(toStand.at(-1)).toEqual(approach);
    expect(toDoor.at(-1)![1]).toBe(C.ENTRY_Y);
    // Right-half priests go to the next arcade and approach it from the west.
    expect(approachPoint(0, 1, 0)[0]).toBeLessThan(C.BAY_W + C.STAND_CENTRE_X);
  });

  it('on a narrow screen goes up its side aisle and across the front to the stand beside the altar', () => {
    const plan: PriestPlan = { ...seat, state: 'Departing', since: 0, candle: { arcade: 0, slot: 4 }, atAltar: true };
    const { toStand, toDoor, approach } = departPaths(plan);
    const side = C.SIDE_AISLE_X[0]!;
    // It kneels before its candle's place, in the gap between the altar and the pews.
    expect(approach).toEqual([altarSlotPoint(0, 4, false).x, ALTAR_STAND.kneelY]);
    expect(approach![1]).toBeGreaterThan(ALTAR_STAND.front);
    expect(approach![1]).toBeLessThan(C.ROW_Y[0]!);
    expect(toStand).toEqual([[sx, sy], [side, sy], [side, ALTAR_STAND.kneelY], approach]);
    // And leaves by the same side aisle.
    expect(toDoor).toEqual([approach, [side, ALTAR_STAND.kneelY], [side, C.ENTRY_Y]]);
    // A right-half priest, to the stand on the right of its own altar.
    const right: PriestPlan = { ...seat, half: 1, state: 'Departing', since: 0, candle: { arcade: 1, slot: 4 }, atAltar: true };
    const r = departPaths(right);
    expect(r.approach![0]).toBe(altarSlotPoint(1, 4, true).x);
    expect(r.approach![0]).toBeGreaterThan(C.ALTAR_X[1]!);
    expect(r.approach![0]).toBeLessThan(C.BAY_W);
    expect(r.toDoor.at(-1)).toEqual([C.SIDE_AISLE_X[1], C.ENTRY_Y]);
    // One whose own stand was full crosses in front of the altar, and leaves by the nearer aisle.
    const across = departPaths({ ...plan, candle: { arcade: 1, slot: 4 } });
    expect(across.toStand[2]).toEqual([side, ALTAR_STAND.kneelY]);
    expect(across.approach![0]).toBeGreaterThan(C.ALTAR_X[1]!);
    expect(across.toDoor.at(-1)).toEqual([C.SIDE_AISLE_X[1], C.ENTRY_Y]);
  });
});

describe('poses over time', () => {
  it('walks in at WALK_TILES_PER_S (slowly), then kneels facing the altar', () => {
    const plan: PriestPlan = { ...seat, state: 'Entering', since: 1000 };
    const walkMs = (pathLength(enterPath(seat)) / C.WALK_TILES_PER_S) * 1000;
    expect(poseAt(plan, 1000)).toMatchObject({ x: C.SIDE_AISLE_X[0], y: C.ENTRY_Y, action: 'walk', dir: 'up' });
    expect(poseAt(plan, 1000 + walkMs + 10)).toMatchObject({ x: sx, y: sy, action: 'kneel', dir: 'up' });
  });

  it('comes up the aisle from behind, turns into the pew in profile, kneels facing the altar', () => {
    const plan: PriestPlan = { ...seat, state: 'Entering', since: 0 };
    const path = enterPath(seat);
    const aisleMs = (Math.abs(path[1]![1] - path[0]![1]) / C.WALK_TILES_PER_S) * 1000;
    const walkMs = (pathLength(path) / C.WALK_TILES_PER_S) * 1000;
    for (let t = 0; t < aisleMs; t += 250) expect(poseAt(plan, t).dir).toBe('up');
    // Left half: from the left side aisle, walking right along the pew.
    for (let t = aisleMs + 100; t < walkMs; t += 250) expect(poseAt(plan, t)).toMatchObject({ dir: 'right', action: 'walk' });
    expect(poseAt(plan, walkMs + 100)).toMatchObject({ dir: 'up', action: 'kneel' });
    // Right half: from the right side aisle, walking left.
    const right: PriestPlan = { ...seat, half: 1, state: 'Entering', since: 0 };
    const rp = enterPath(right);
    const rAisle = (Math.abs(rp[1]![1] - rp[0]![1]) / C.WALK_TILES_PER_S) * 1000;
    expect(poseAt(right, rAisle + 200).dir).toBe('left');
    // Leaving, it turns: along the pew in profile, and later toward the door.
    const leaving: PriestPlan = { ...seat, state: 'Departing', since: 0, candle: { arcade: 0, slot: 4 } };
    expect(poseAt(leaving, 500).dir).toBe('left');
    expect(poseAt(leaving, C.CANDLE_LIT_AFTER_MS + 2000).dir).toBe('down');
  });

  it('keeps walking after the first prayer if it has not reached its seat yet', () => {
    const plan: PriestPlan = { ...seat, state: 'Praying', since: 1500, enteredAt: 1000 };
    expect(poseAt(plan, 1600).action).toBe('walk');
  });

  it('knows when it sits down (prayers are said only from then on)', () => {
    const plan: PriestPlan = { ...seat, state: 'Praying', since: 1500, enteredAt: 1000, entryY: 40 };
    const at = seatedAt(plan)!;
    expect(at).toBe(1000 + (pathLength(enterPath(plan)) / C.WALK_TILES_PER_S) * 1000);
    expect(poseAt(plan, at - 50).action).toBe('walk');
    expect(poseAt(plan, at + 50).action).toBe('kneel');
    // Already seated before we saw it; and no longer once it is leaving.
    expect(seatedAt({ ...seat, state: 'Praying', since: 0 })).toBe(Number.NEGATIVE_INFINITY);
    expect(seatedAt({ ...seat, state: 'Departing', since: 0 })).toBeUndefined();
  });

  it('walks slowly to the stand, kneels, lights the candle before lit_at, then leaves', () => {
    const plan: PriestPlan = { ...seat, state: 'Departing', since: 0, candle: { arcade: 0, slot: 4 } };
    expect(poseAt(plan, 100).action).toBe('walk');
    const { toStand } = departPaths(plan);
    const arrive = (pathLength(toStand) / C.WALK_TILES_PER_S) * 1000;
    expect(arrive).toBeLessThan(C.CANDLE_LIT_AFTER_MS - C.LIGHT_CANDLE_MS);
    expect(poseAt(plan, arrive - 500).action).toBe('walk');
    expect(poseAt(plan, arrive + 500).action).toBe('kneel');
    const atLight = poseAt(plan, C.CANDLE_LIT_AFTER_MS - 500);
    expect(atLight.action).toBe('light');
    expect(atLight.dir).toBe('left');
    expect(poseAt(plan, C.CANDLE_LIT_AFTER_MS + 1000).action).toBe('walk');
    expect(poseAt(plan, C.PRIEST_REMOVE_AFTER_MS).action).toBe('gone');
  });

  it('walks straight out when there is no candle (forget)', () => {
    const plan: PriestPlan = { ...seat, state: 'Departing', since: 0 };
    expect(poseAt(plan, 0)).toMatchObject({ action: 'walk' });
    expect(poseAt(plan, C.PRIEST_REMOVE_AFTER_MS).action).toBe('gone');
    expect(poseAt({ ...plan, atAltar: true }, 3000)).toEqual(poseAt(plan, 3000));
  });

  it('on a narrow screen kneels before the stand beside the altar, facing it, and lights at the same time', () => {
    const plan: PriestPlan = { ...seat, state: 'Departing', since: 0, candle: { arcade: 0, slot: 4 }, atAltar: true };
    const { toStand, approach } = departPaths(plan);
    const arrive = (pathLength(toStand) / C.WALK_TILES_PER_S) * 1000;
    expect(arrive).toBeLessThan(C.CANDLE_LIT_AFTER_MS - C.LIGHT_CANDLE_MS);
    expect(poseAt(plan, 1500)).toMatchObject({ action: 'walk', dir: 'left' });
    expect(poseAt(plan, arrive - 500).action).toBe('walk');
    expect(poseAt(plan, arrive + 500)).toMatchObject({ x: approach![0], y: approach![1], action: 'kneel', dir: 'up' });
    expect(poseAt(plan, C.CANDLE_LIT_AFTER_MS - 500)).toMatchObject({ action: 'light', dir: 'up' });
    expect(poseAt(plan, C.CANDLE_LIT_AFTER_MS + 1000).action).toBe('walk');
    expect(poseAt(plan, C.PRIEST_REMOVE_AFTER_MS).action).toBe('gone');
  });

  it('hurries from the back rows, to be at either stand by the time the lighting begins', () => {
    const lightFrom = C.CANDLE_LIT_AFTER_MS - C.LIGHT_CANDLE_MS;
    for (const atAltar of [false, true]) {
      for (let row = 0; row < C.ROW_Y.length; row++) {
        for (const half of [0, 1]) {
          for (const s of [0, C.SEATS_PER_HALF_ROW - 1]) {
            for (const slot of [0, 9, 39]) {
              const plan: PriestPlan = { bay: 0, row, half, seat: s, state: 'Departing', since: 0, candle: { arcade: half, slot }, atAltar };
              const { approach } = departPaths(plan);
              // There, or on its last step, the moment before; and lighting the moment after.
              const before = poseAt(plan, lightFrom - 1);
              expect(Math.abs(before.x - approach![0]) + Math.abs(before.y - approach![1])).toBeLessThan(0.01);
              expect(poseAt(plan, lightFrom + 1)).toMatchObject({ x: approach![0], y: approach![1], action: 'light' });
            }
          }
        }
      }
    }
  });
});

describe('a candle on its stand', () => {
  const litAt = 100_000;
  const since = litAt - C.CANDLE_LIT_AFTER_MS;
  const lightFrom = litAt - C.LIGHT_CANDLE_MS;
  /** Every kind of departure: each row, both halves, near and far seats, the stand's ends and its back tier. */
  const plans: PriestPlan[] = [];
  for (let row = 0; row < C.ROW_Y.length; row++) {
    for (const half of [0, 1]) {
      for (const s of [0, 3, C.SEATS_PER_HALF_ROW - 1]) {
        for (const slot of [0, 5, 9, 39]) {
          for (const arcade of [0, 1]) plans.push({ bay: 0, row, half, seat: s, state: 'Departing', since, candle: { arcade, slot } });
        }
      }
    }
  }
  /** When a priest reaches the stand it is walking to. */
  const arrival = (p: PriestPlan) => {
    for (let t = since; t <= litAt; t += 50) if (poseAt(p, t).action !== 'walk') return t;
    throw new Error('never arrived');
  };

  it('is not there while its priest walks over, though its place is kept', () => {
    const setDown = candleSetDownAt(plans[0]!)!;
    expect(candleShown(litAt, since, setDown)).toBe(false);
    expect(candleShown(litAt, setDown - 1, setDown)).toBe(false);
  });

  it('is set down once the priest is kneeling at the stand, and stays while it is lit', () => {
    const setDown = candleSetDownAt(plans[0]!)!;
    expect(candleShown(litAt, setDown, setDown)).toBe(true);
    expect(candleShown(litAt, litAt - 1_000, setDown)).toBe(true);
  });

  it('is there once lit, whoever is or is not in view', () => {
    expect(candleShown(litAt, litAt)).toBe(true);
    expect(candleShown(litAt, litAt + 5, litAt + 60_000)).toBe(true);
    expect(candleShown(litAt, litAt + 3_600_000)).toBe(true);
  });

  it('with its priest out of view, appears as the lighting begins', () => {
    expect(candleShown(litAt, litAt - C.LIGHT_CANDLE_MS - 1)).toBe(false);
    expect(candleShown(litAt, litAt - C.LIGHT_CANDLE_MS)).toBe(true);
  });

  it('is set down at the same moment on a narrow screen as on a wide one', () => {
    for (const p of plans) {
      const wide = candleSetDownAt({ ...p, atAltar: false })!;
      const narrow = candleSetDownAt({ ...p, atAltar: true })!;
      expect(narrow).toBe(wide);
      // Nor does it depend on how far down the nave the viewer's screen reaches.
      expect(candleSetDownAt({ ...p, atAltar: true, entryY: 63 })).toBe(wide);
      expect(wide).toBeGreaterThan(since);
      expect(wide).toBeLessThanOrEqual(lightFrom);
    }
  });

  it('never appears before its priest is kneeling there, on either', () => {
    let waits = 0;
    for (const p of plans) {
      const setDown = candleSetDownAt(p)!;
      for (const atAltar of [false, true]) {
        const plan = { ...p, atAltar };
        // Just before, the candle is not shown; at that moment the priest is at the stand.
        expect(candleShown(litAt, setDown - 1, setDown)).toBe(false);
        expect(['kneel', 'light']).toContain(poseAt(plan, setDown + 1).action);
        expect(arrival(plan)).toBeLessThanOrEqual(setDown + 50);
        if (setDown - arrival(plan) > 1000) waits++;
      }
      // It is the later of the two arrivals, not later still: on one of them it is set down as the priest kneels.
      expect(Math.max(arrival({ ...p, atAltar: false }), arrival({ ...p, atAltar: true }))).toBeGreaterThanOrEqual(setDown - 50);
    }
    // (The two walks really do differ: on one screen or the other the priest has to wait.)
    expect(waits).toBeGreaterThan(0);
  });

  it('has no moment of its own for a priest that is praying, or lights none', () => {
    expect(candleSetDownAt({ ...plans[0]!, state: 'Praying' })).toBeUndefined();
    expect(candleSetDownAt({ ...plans[0]!, candle: undefined })).toBeUndefined();
  });
});
