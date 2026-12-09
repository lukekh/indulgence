// Client-side movement. The server stores only state changes (`state`, `state_since`,
// `lit_at`); every walk is animated here along fixed waypoints at a slow, solemn
// WALK_TILES_PER_S (1 tile per second).
//
// The camera looks from the back of the nave toward the altar, and the nave goes on below
// the bottom of the screen. A priest comes up the side aisle on its half from out of view,
// seen from behind, turns into its pew and walks along it in profile, then turns to kneel
// facing the altar. Leaving, it walks back along its pew in profile to the side aisle, to
// the votive stand beside the aisle, kneels, lights its candle, and walks back down out of
// view, toward the camera.
//
// A screen too narrow to show the arcades draws the stands beside the altar as well, and
// there a priest goes up its side aisle to the one on its side and kneels before it. The two
// walks are not the same length, so a candle is set down at a moment that does not depend on
// which is being watched (candleSetDownAt): a phone and a desktop side by side agree.

import { C, seatPos, standX } from '../../shared/constants';

export type Dir = 'up' | 'left' | 'down' | 'right';
export type Action = 'walk' | 'kneel' | 'light' | 'gone';
export type Pt = [number, number];

export interface PriestPlan {
  bay: number;
  row: number;
  half: number;
  seat: number;
  state: 'Entering' | 'Praying' | 'Departing';
  /** ms (server clock) when the current state began. */
  since: number;
  /** ms when it came in (the row's entered_at), so a walk can finish after the first prayer. */
  enteredAt?: number;
  /** Stand slot of the candle this priest lights on departure, if any. */
  candle?: { arcade: number; slot: number };
  /** Whether it lights that candle at the stand beside the altar (the viewer's screen is narrow), not in the arcade. */
  atAltar?: boolean;
  /** Where priests appear and vanish: just below the bottom of the viewer's screen. */
  entryY?: number;
}

export interface Pose {
  x: number;
  y: number;
  dir: Dir;
  action: Action;
  /** Seconds spent in the current action (for animation frames). */
  t: number;
  alpha: number;
}

const SPEED = C.WALK_TILES_PER_S;
const MAX_SPEED = 12;
const LIT = C.CANDLE_LIT_AFTER_MS;
const REMOVE = C.PRIEST_REMOVE_AFTER_MS;

/** Side aisle between the pews and the arcade, on a priest's half of the nave. */
export function sideAisleX(bay: number, half: number): number {
  return C.BAY_W * bay + (half === 0 ? C.SIDE_AISLE_X[0]! : C.SIDE_AISLE_X[1]!);
}

/** Where a candle stands: a point on the floor, and how far above it its tier lifts the candle, base px. */
export interface StandSpot {
  x: number;
  y: number;
  lift: number;
}

/**
 * An arcade's stand is drawn again and again down its length, this far apart (tiles), as the
 * pews and the columns are. They are all the one stand, with the same candles on each; a
 * priest lights its candle at the first.
 */
export const STAND_REPEAT_Y = 12;

/** How many times an arcade's stand is drawn down to `yMax`. */
export function standCopies(yMax: number): number {
  return Math.max(1, Math.floor((yMax - C.STAND_Y[0]!) / STAND_REPEAT_Y) + 1);
}

/**
 * Fine position of a candle slot on its stand: 4 tiers stepping back from the front, 10
 * along y. A stand facing right has its front (lowest) tier on the right; facing left, on
 * the left. `copy` is which of the stand's repeats down the arcade (0 is the first).
 */
export function slotPoint(arcade: number, slot: number, facesLeft = false, copy = 0): StandSpot {
  const tier = Math.floor(slot / C.STAND_SLOTS_PER_TIER);
  const k = slot % C.STAND_SLOTS_PER_TIER;
  const span = C.STAND_Y[1]! - C.STAND_Y[0]! + 1;
  return {
    x: C.BAY_W * arcade + (facesLeft ? C.STAND_X[0]! + tier * 0.7 : C.STAND_X[1]! - tier * 0.7),
    y: C.STAND_Y[0]! + copy * STAND_REPEAT_Y + 0.25 + (k * (span - 0.5)) / C.STAND_SLOTS_PER_TIER,
    lift: tier * 3,
  };
}

/**
 * The stands beside an altar, drawn on a screen too narrow to show the arcades: one on each
 * side, facing down the nave toward the pews. Tiles: from the altar's centre line to the
 * middle of a stand; half its length across the nave; how far in from its ends the first and
 * last candles stand; its front edge, set back a tile from the altar's so that the front
 * row's prayers can be written between it and their heads; how deep each tier is; and how
 * far down the nave a priest kneels before it.
 */
export const ALTAR_STAND = {
  offset: 7,
  half: 2.5,
  inset: 0.5,
  front: C.ALTAR_Y[1]! - 0.5,
  tier: 0.5,
  kneelY: C.FRONT_GAP_Y - 0.5,
};

/** The middle of an arcade's stand as drawn beside an altar: to the right of the altar before it, or to the left of its own. */
export function altarStandX(arcade: number, right: boolean): number {
  return C.BAY_W * (right ? arcade - 1 : arcade) + C.AISLE_CENTRE_X + (right ? ALTAR_STAND.offset : -ALTAR_STAND.offset);
}

/**
 * Fine position of a candle slot on its stand as drawn beside an altar: 10 across the nave,
 * 4 tiers stepping back toward the wall. Slot 0 is the end nearest the altar, as it is the
 * altar end of the stand in the arcade, so the close-up is the same picture of both.
 */
export function altarSlotPoint(arcade: number, slot: number, right: boolean): StandSpot {
  const tier = Math.floor(slot / C.STAND_SLOTS_PER_TIER);
  const k = slot % C.STAND_SLOTS_PER_TIER;
  const fromAltar = ALTAR_STAND.inset + (k * 2 * (ALTAR_STAND.half - ALTAR_STAND.inset)) / (C.STAND_SLOTS_PER_TIER - 1);
  return {
    x: altarStandX(arcade, right) + (right ? -1 : 1) * (ALTAR_STAND.half - fromAltar),
    y: ALTAR_STAND.front - (tier + 0.5) * ALTAR_STAND.tier,
    lift: tier * 3,
  };
}

/**
 * Whether a candle is on its stand yet. Its place is kept from the moment its priest sets
 * off, but the candle itself is only set down once the priest is kneeling at the stand:
 * `setDownAt` is when (candleSetDownAt), if its priest is in view. Without the priest to go
 * by, the candle appears as the lighting begins.
 */
export function candleShown(litAt: number, now: number, setDownAt?: number): boolean {
  if (now >= litAt) return true;
  return now >= (setDownAt ?? litAt - C.LIGHT_CANDLE_MS);
}

/**
 * Where a priest stands to light a candle. In the arcade: beside the stand, on the side
 * facing its bay. Beside the altar (`atAltar`): before the stand on its own side of its own
 * altar, in front of the candle's place.
 */
export function approachPoint(bay: number, arcade: number, slot: number, atAltar = false): Pt {
  if (atAltar) return [altarSlotPoint(arcade, slot, arcade > bay).x, ALTAR_STAND.kneelY];
  const y = Math.round(slotPoint(arcade, slot).y);
  return arcade <= bay ? [standX(arcade) + 3, y] : [standX(arcade) - 3, y];
}

export function pathLength(path: Pt[]): number {
  let L = 0;
  for (let i = 1; i < path.length; i++) L += Math.abs(path[i]![0] - path[i - 1]![0]) + Math.abs(path[i]![1] - path[i - 1]![1]);
  return L;
}

/** Point and heading `d` tiles along an axis-aligned path. */
export function along(path: Pt[], d: number): { p: Pt; dir: Dir; done: boolean } {
  let rest = Math.max(0, d);
  let dir: Dir = 'up';
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!;
    const [bx, by] = path[i]!;
    const len = Math.abs(bx - ax) + Math.abs(by - ay);
    if (len === 0) continue;
    dir = bx > ax ? 'right' : bx < ax ? 'left' : by > ay ? 'down' : 'up';
    if (rest <= len) {
      const f = rest / len;
      return { p: [ax + (bx - ax) * f, ay + (by - ay) * f], dir, done: false };
    }
    rest -= len;
  }
  return { p: path[path.length - 1]!, dir, done: true };
}

export function enterPath(p: Pick<PriestPlan, 'bay' | 'row' | 'half' | 'seat' | 'entryY'>): Pt[] {
  const [sx, sy] = seatPos(p.bay, p.row, p.half, p.seat);
  const side = sideAisleX(p.bay, p.half);
  return [
    [side, p.entryY ?? C.ENTRY_Y],
    [side, sy],
    [sx, sy],
  ];
}

export function departPaths(p: PriestPlan): { toStand: Pt[]; toDoor: Pt[]; approach?: Pt } {
  const [sx, sy] = seatPos(p.bay, p.row, p.half, p.seat);
  const side = sideAisleX(p.bay, p.half);
  const out = p.entryY ?? C.ENTRY_Y;
  if (!p.candle) {
    return { toStand: [[sx, sy]], toDoor: [[sx, sy], [side, sy], [side, out]] };
  }
  const approach = approachPoint(p.bay, p.candle.arcade, p.candle.slot, p.atAltar);
  if (p.atAltar) {
    // Up the side aisle and across the front of the nave to the stand; back the same way, or
    // down the other side aisle if that is the nearer (when its own stand was full).
    const near = sideAisleX(p.bay, approach[0] < C.BAY_W * p.bay + C.AISLE_CENTRE_X ? 0 : 1);
    return {
      approach,
      toStand: [[sx, sy], [side, sy], [side, approach[1]], approach],
      toDoor: [approach, [near, approach[1]], [near, out]],
    };
  }
  // The stand beside our own side aisle is a step away; a farther one (when ours is full)
  // is reached along the front of the nave.
  const toStand: Pt[] =
    Math.abs(approach[0] - side) <= 2
      ? [[sx, sy], [side, sy], [side, approach[1]], approach]
      : [[sx, sy], [side, sy], [side, C.FRONT_GAP_Y], [approach[0], C.FRONT_GAP_Y], approach];
  return {
    approach,
    toStand,
    toDoor: [approach, [approach[0], out]],
  };
}

/** When a departing priest begins to light its candle, and how fast it walks to be at the stand by then. */
const LIGHT_FROM = LIT - C.LIGHT_CANDLE_MS;
function paceTo(toStand: Pt[]): number {
  return Math.min(MAX_SPEED, Math.max(SPEED, pathLength(toStand) / (LIGHT_FROM / 1000)));
}

/**
 * When a departing priest's candle is set down on its stand (ms, server clock). The stand is
 * in the arcade on a wide screen and beside the altar on a narrow one, and the walk to each
 * takes a different time, so the candle is set down when the priest has reached the stand in
 * both: the later of the two arrivals. Someone watching on a phone and a desktop at once
 * sees it appear on both at the same moment, and on neither before the priest is kneeling
 * there. Undefined for a priest that is not leaving, or lights no candle.
 */
export function candleSetDownAt(p: PriestPlan): number | undefined {
  if (p.state !== 'Departing' || !p.candle) return undefined;
  const walkMs = (atAltar: boolean) => {
    const { toStand } = departPaths({ ...p, atAltar });
    return (pathLength(toStand) / paceTo(toStand)) * 1000;
  };
  return p.since + Math.min(LIGHT_FROM, Math.max(walkMs(false), walkMs(true)));
}

/**
 * When a priest coming in reaches its pew and kneels (ms, server clock): it says nothing
 * before then. -Infinity if it was already seated when we first saw it; undefined once it
 * has begun to leave.
 */
export function seatedAt(p: PriestPlan): number | undefined {
  if (p.state === 'Departing') return undefined;
  const start = p.enteredAt ?? (p.state === 'Entering' ? p.since : undefined);
  if (start === undefined) return Number.NEGATIVE_INFINITY;
  return start + (pathLength(enterPath(p)) / SPEED) * 1000;
}

/** Where a priest is, which way it faces and what it is doing at server time `now`. */
export function poseAt(p: PriestPlan, now: number): Pose {
  const [sx, sy] = seatPos(p.bay, p.row, p.half, p.seat);
  // Facing the altar, away from the camera at the entrance.
  const kneel = (t: number): Pose => ({ x: sx, y: sy, dir: 'up', action: 'kneel', t, alpha: 1 });

  if (p.state !== 'Departing') {
    const start = p.enteredAt ?? (p.state === 'Entering' ? p.since : undefined);
    if (start === undefined) return kneel((now - p.since) / 1000);
    const path = enterPath(p);
    const t = Math.max(0, now - start) / 1000;
    const a = along(path, t * SPEED);
    if (a.done) return kneel(t - pathLength(path) / SPEED);
    // Up the aisle from behind; along the pew in profile.
    return { x: a.p[0], y: a.p[1], dir: a.dir, action: 'walk', t, alpha: 1 };
  }

  const t = Math.max(0, now - p.since);
  const { toStand, toDoor, approach } = departPaths(p);
  if (approach) {
    // Walk at the slow pace (faster only if the stand is too far to reach in time), kneel
    // at the stand, then light the candle in the last LIGHT_CANDLE_MS before lit_at.
    const lightFrom = LIGHT_FROM;
    const L1 = pathLength(toStand);
    const v1 = paceTo(toStand);
    if (t < LIT) {
      const a = along(toStand, (t / 1000) * v1);
      if (!a.done) return { x: a.p[0], y: a.p[1], dir: a.dir, action: 'walk', t: t / 1000, alpha: 1 };
      // Beside the altar the stand is before it, toward the altar; in the arcade, to one side.
      const faceStand: Dir = p.atAltar ? 'up' : approach[0] > standX(p.candle!.arcade) ? 'left' : 'right';
      if (t < lightFrom) return { x: approach[0], y: approach[1], dir: faceStand, action: 'kneel', t: (t - (L1 / v1) * 1000) / 1000, alpha: 1 };
      return { x: approach[0], y: approach[1], dir: faceStand, action: 'light', t: (t - lightFrom) / 1000, alpha: 1 };
    }
  }
  const startExit = approach ? LIT : 0;
  const exitMs = REMOVE - startExit - 1000;
  const L2 = pathLength(toDoor);
  const v2 = Math.min(MAX_SPEED, Math.max(SPEED, L2 / (exitMs / 1000)));
  const te = (t - startExit) / 1000;
  const a = along(toDoor, te * v2);
  if (!a.done) return { x: a.p[0], y: a.p[1], dir: a.dir, action: 'walk', t: te, alpha: 1 };
  const fade = 1 - (te - L2 / v2);
  return { x: a.p[0], y: a.p[1], dir: 'down', action: fade > 0 ? 'walk' : 'gone', t: te, alpha: Math.max(0, fade) };
}
