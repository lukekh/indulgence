// The demo page: the viewer opened as `#demo`.
//
// It needs no gate, no database and no agent. One session is played from the browser's own
// clock, as the cathedral would show it: a priest walks in and kneels, says two of the canned
// prayers, a pacing slot each, then stands, lights its candle and leaves. The title is written
// over it as it arrives and the dismissal as it goes, because the viewer draws this as it
// draws any session: the script only stands in for the rows the database would send. The
// standing congregation, the thurifer and the windows are worked out by the viewer as ever.
//
// (The recordings in demo/ are another thing: they run a real cathedral, gate and all.)

import { Timestamp } from 'spacetimedb';
import { C, SPEND_TIERS, seatPos, standX } from '../../shared/constants';
import { seatedAt } from './motion';
import type { Candle, PrayerText, PrayerTick, Priest, PublicLabel, PublicPrayer, ViewerLabel } from './module_bindings/types';

/**
 * What the viewer reads of a cathedral: the rows in its field of view. A connection to the
 * database has all of this, and so does the demo's script.
 */
export interface Cathedral {
  db: {
    priest: { iter(): Iterable<Priest>; priestId: { find(id: bigint): Priest | null } };
    candle: { iter(): Iterable<Candle>; candleId: { find(id: bigint): Candle | null } };
    prayerTick: { priestId: { find(id: bigint): PrayerTick | null } };
    prayerText: { iter(): Iterable<PrayerText> };
    publicPrayer: { priest_id: { filter(id: bigint): Iterable<PublicPrayer> } };
    viewerLabel: { iter(): Iterable<ViewerLabel> };
    publicLabel: { iter(): Iterable<PublicLabel> };
  };
  disconnect(): void;
}

/** Whether a link is the demo page's: `#demo`, alone or among other things. */
export function demoFromUrl(hash: string): boolean {
  return /[#&]demo(?:[=&]|$)/.test(hash);
}

/**
 * The session the demo plays. Its priest sits near the front of bay 0, in a pew the standing
 * congregation leaves empty, on the right, where the window light falls. It is vested and its
 * candle sized as the default budget and two short prayers would have them, and the candle
 * goes in the middle of the front tier of the stand on its side.
 */
export const DEMO: {
  priestId: bigint;
  candleId: bigint;
  bay: number;
  row: number;
  half: number;
  seat: number;
  vestment: Priest['vestment']['tag'];
  candle: Candle['size']['tag'];
  slot: number;
  /** The name on the candle, as the account's name would be. */
  label: string;
  /** The canned prayers it says, in order: Ave Maria, then Gloria Patri. */
  prayers: number[];
} = {
  priestId: 1n,
  candleId: 1n,
  bay: 0,
  row: 2,
  half: 1,
  seat: 4,
  vestment: 'Priest',
  candle: 'Taper',
  slot: 4,
  label: 'you',
  prayers: [1, 2],
};

export interface DemoTimes {
  enteredAt: number;
  /** When each prayer is posted: the first as the priest kneels, the rest a pacing slot apart. */
  prayers: number[];
  /** When it stands to go: a pacing slot after its last prayer. */
  departAt: number;
  litAt: number;
  /** When the cathedral forgets it. */
  goneAt: number;
}

/**
 * When everything in the demo happens (ms), for a priest that comes in at `enteredAt` from
 * `entryY`, which is just below the bottom of the screen: a taller screen makes a longer walk,
 * and the prayers wait for it.
 */
export function demoTimes(enteredAt: number, entryY: number): DemoTimes {
  const { bay, row, half, seat } = DEMO;
  const kneels = seatedAt({ bay, row, half, seat, state: 'Entering', since: enteredAt, enteredAt, entryY })!;
  const prayers = DEMO.prayers.map((_, i) => kneels + i * C.PACING_SLOT_MS);
  const departAt = kneels + DEMO.prayers.length * C.PACING_SLOT_MS;
  return { enteredAt, prayers, departAt, litAt: departAt + C.CANDLE_LIT_AFTER_MS, goneAt: departAt + C.PRIEST_REMOVE_AFTER_MS };
}

export interface DemoRows {
  priest?: Priest;
  tick?: PrayerTick;
  candle?: Candle;
}

const at = (ms: number) => new Timestamp(BigInt(Math.round(ms)) * 1000n);

/** The rows the database would hold at `now`, had the gate driven this session. */
export function demoRows(times: DemoTimes, now: number): DemoRows {
  const { bay, row, half, seat } = DEMO;
  const [x, y] = seatPos(bay, row, half, seat);
  const out: DemoRows = {};
  const said = times.prayers.filter((t) => t <= now).length;
  const departing = now >= times.departAt;

  if (now >= times.enteredAt && now < times.goneAt) {
    // As in the module: Entering until its first prayer is posted, Praying until it departs.
    const state = departing ? 'Departing' : said > 0 ? 'Praying' : 'Entering';
    const since = departing ? times.departAt : said > 0 ? times.prayers[0]! : times.enteredAt;
    out.priest = {
      priestId: DEMO.priestId,
      x,
      y,
      bay,
      row,
      half,
      seat,
      vestment: { tag: DEMO.vestment },
      state: { tag: state },
      stateSince: at(since),
      enteredAt: at(times.enteredAt),
      candleId: departing ? DEMO.candleId : 0n,
    };
    if (said > 0) {
      out.tick = { priestId: DEMO.priestId, x, seq: said, cannedIdx: DEMO.prayers[said - 1]!, at: at(times.prayers[said - 1]!) };
    }
  }

  // Its place on the stand is kept from the moment the priest sets off, and the candle burns
  // on after the priest has gone.
  if (departing) {
    const arcade = half === 0 ? bay : bay + 1;
    const burnMs = SPEND_TIERS[0]!.burn_h * 3_600_000;
    out.candle = {
      candleId: DEMO.candleId,
      x: standX(arcade),
      y: C.STAND_Y[0]! + Math.floor(((DEMO.slot % C.STAND_SLOTS_PER_TIER) * (C.STAND_Y[1]! - C.STAND_Y[0]! + 1)) / C.STAND_SLOTS_PER_TIER),
      arcade,
      slot: DEMO.slot,
      size: { tag: DEMO.candle },
      litAt: at(times.litAt),
      expiresAt: at(times.litAt + burnMs),
      label: DEMO.label,
    };
  }
  return out;
}

/** The demo's session as the viewer reads a cathedral, at whatever time `clock` tells. */
export function demoCathedral(times: DemoTimes, clock: () => number): Cathedral {
  const rows = () => demoRows(times, clock());
  const only = <T>(row: T | undefined): T[] => (row ? [row] : []);
  const found = <T>(row: T | undefined, id: bigint, own: bigint): T | null => (row && id === own ? row : null);
  return {
    db: {
      priest: { iter: () => only(rows().priest), priestId: { find: (id) => found(rows().priest, id, DEMO.priestId) } },
      candle: { iter: () => only(rows().candle), candleId: { find: (id) => found(rows().candle, id, DEMO.candleId) } },
      prayerTick: { priestId: { find: (id) => found(rows().tick, id, DEMO.priestId) } },
      // Nothing is written for it alone and no one is named: it says the canned prayers, as a stranger does.
      prayerText: { iter: () => [] },
      publicPrayer: { priest_id: { filter: () => [] } },
      viewerLabel: { iter: () => [] },
      publicLabel: { iter: () => [] },
    },
    disconnect: () => {},
  };
}
