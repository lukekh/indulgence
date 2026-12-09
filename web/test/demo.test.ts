import { describe, expect, it } from 'vitest';
import { C, SPEND_TIERS, prayerTokens, seatPos, spendTier, standX } from '../../shared/constants';
import { demoCathedral, demoFromUrl, demoRows, demoTimes, DEMO } from '../src/demo';
import { candleSetDownAt, candleShown, poseAt, seatedAt, type PriestPlan } from '../src/motion';
import { congregation, seatKey } from '../src/congregation';
import { CANNED, cannedPrayer } from '../src/canned';
import { schedule, spokenAt } from '../src/recital';
import type { Candle, Priest } from '../src/module_bindings/types';

const SLOT = C.PACING_SLOT_MS;
const ms = (t: { microsSinceUnixEpoch: bigint }) => Number(t.microsSinceUnixEpoch / 1000n);
const START = 1_700_000_000_000;
/** Just below the bottom of a desktop's screen, and of a phone's held upright. */
const DESKTOP_ENTRY_Y = 45;
const PHONE_ENTRY_Y = 63;

/** The plan the viewer makes of the demo's priest (main.ts), on a wide screen or a narrow one. */
function plan(p: Priest, candle: Candle | undefined, entryY: number, atAltar: boolean): PriestPlan {
  return {
    bay: p.bay,
    row: p.row,
    half: p.half,
    seat: p.seat,
    state: p.state.tag,
    since: ms(p.stateSince),
    enteredAt: ms(p.enteredAt),
    candle: candle && p.candleId !== 0n ? { arcade: candle.arcade, slot: candle.slot } : undefined,
    atAltar,
    entryY,
  };
}

describe('the demo page link', () => {
  it('is #demo, alone or with other things, and nothing else', () => {
    expect(demoFromUrl('#demo')).toBe(true);
    expect(demoFromUrl('#demo=1')).toBe(true);
    expect(demoFromUrl('#x=1&demo')).toBe(true);
    expect(demoFromUrl('#demo&x=1')).toBe(true);
    expect(demoFromUrl('')).toBe(false);
    expect(demoFromUrl('#t=abcdefghijklmnop')).toBe(false);
    expect(demoFromUrl('#demonstration')).toBe(false);
    expect(demoFromUrl('#stream=demo')).toBe(false);
  });
});

describe('the session the demo plays', () => {
  it('begins its prayers as the priest kneels, gives each a pacing slot, and then departs', () => {
    const t = demoTimes(START, DESKTOP_ENTRY_Y);
    const { bay, row, half, seat } = DEMO;
    const kneels = seatedAt({ bay, row, half, seat, state: 'Entering', since: START, enteredAt: START, entryY: DESKTOP_ENTRY_Y })!;
    expect(kneels).toBeGreaterThan(START);
    expect(t.prayers).toEqual([kneels, kneels + SLOT]);
    expect(t.departAt).toBe(kneels + 2 * SLOT);
    expect(t.litAt).toBe(t.departAt + C.CANDLE_LIT_AFTER_MS);
    expect(t.goneAt).toBe(t.departAt + C.PRIEST_REMOVE_AFTER_MS);
  });

  it('waits for the longer walk up a taller screen', () => {
    const desk = demoTimes(START, DESKTOP_ENTRY_Y);
    const phone = demoTimes(START, PHONE_ENTRY_Y);
    const longer = ((PHONE_ENTRY_Y - DESKTOP_ENTRY_Y) / C.WALK_TILES_PER_S) * 1000;
    expect(phone.prayers[0]! - desk.prayers[0]!).toBe(longer);
    expect(phone.goneAt - desk.goneAt).toBe(longer);
  });

  it('says two of the canned prayers, each whole within its slot', () => {
    expect(DEMO.prayers).toHaveLength(2);
    expect(DEMO.prayers.map((i) => CANNED[i]!.name)).toEqual(['Ave Maria', 'Gloria Patri']);
    for (const i of DEMO.prayers) {
      const r = schedule(cannedPrayer(i), 0, SLOT);
      expect(r.lines.at(-1)!.typed).toBeLessThanOrEqual(SLOT * 0.8 + 1);
      // And its last word is still there to read a moment later.
      expect(spokenAt(r, undefined, r.lines.at(-1)!.typed + 500).current?.shown).toBe('Amen.');
    }
  });

  it('is vested and its candle sized as the default budget and those prayers would have them', () => {
    expect(SPEND_TIERS[spendTier(C.BUDGET_DEFAULT)]!.vestment).toBe(DEMO.vestment.toLowerCase());
    const spent = DEMO.prayers.reduce((n, i) => n + prayerTokens(cannedPrayer(i)), 0);
    expect(SPEND_TIERS[spendTier(spent)]!.candle).toBe(DEMO.candle.toLowerCase());
  });

  it('sits in a pew the standing congregation leaves empty', () => {
    const taken = new Set(congregation(DEMO.bay).map(seatKey));
    expect(taken.has(seatKey(DEMO))).toBe(false);
  });
});

describe('the rows the demo stands in for', () => {
  const t = demoTimes(START, DESKTOP_ENTRY_Y);

  it('has no one before the priest comes in', () => {
    expect(demoRows(t, START - 1)).toEqual({});
  });

  it('enters, prays and departs as the module would record it', () => {
    const entering = demoRows(t, START + 5000);
    expect(entering.priest!.state.tag).toBe('Entering');
    expect(ms(entering.priest!.stateSince)).toBe(START);
    expect(entering.priest!.candleId).toBe(0n);
    expect([entering.priest!.x, entering.priest!.y]).toEqual(seatPos(DEMO.bay, DEMO.row, DEMO.half, DEMO.seat));
    expect(entering.tick).toBeUndefined();
    expect(entering.candle).toBeUndefined();

    const first = demoRows(t, t.prayers[0]! + 1);
    expect(first.priest!.state.tag).toBe('Praying');
    expect(ms(first.priest!.stateSince)).toBe(t.prayers[0]);
    expect(ms(first.priest!.enteredAt)).toBe(START);
    expect(first.tick).toMatchObject({ priestId: DEMO.priestId, seq: 1, cannedIdx: DEMO.prayers[0] });
    expect(ms(first.tick!.at)).toBe(t.prayers[0]);

    const second = demoRows(t, t.prayers[1]! + 1);
    expect(second.priest!.state.tag).toBe('Praying');
    expect(second.tick).toMatchObject({ seq: 2, cannedIdx: DEMO.prayers[1] });
    expect(ms(second.tick!.at)).toBe(t.prayers[1]);
    expect(second.candle).toBeUndefined();

    const leaving = demoRows(t, t.departAt + 1);
    expect(leaving.priest!.state.tag).toBe('Departing');
    expect(ms(leaving.priest!.stateSince)).toBe(t.departAt);
    expect(leaving.priest!.candleId).toBe(DEMO.candleId);
  });

  it('lights a taper on the stand on its own side, for a day', () => {
    const { candle } = demoRows(t, t.departAt + 1);
    expect(candle).toMatchObject({ candleId: DEMO.candleId, arcade: DEMO.bay + 1, slot: DEMO.slot, label: DEMO.label });
    expect(candle!.size.tag).toBe('Taper');
    expect(candle!.x).toBe(standX(DEMO.bay + 1));
    expect(ms(candle!.litAt)).toBe(t.litAt);
    expect(ms(candle!.expiresAt) - ms(candle!.litAt)).toBe(24 * 3_600_000);
  });

  it('forgets the priest when it has gone, and leaves its candle burning', () => {
    expect(demoRows(t, t.goneAt - 1).priest).toBeDefined();
    const after = demoRows(t, t.goneAt + 60_000);
    expect(after.priest).toBeUndefined();
    expect(after.tick).toBeUndefined();
    expect(after.candle).toBeDefined();
  });
});

describe('the demo as the viewer draws it', () => {
  for (const [name, entryY, atAltar] of [
    ['a wide screen', DESKTOP_ENTRY_Y, false],
    ['a narrow screen', PHONE_ENTRY_Y, true],
  ] as const) {
    it(`walks in, kneels, lights its candle and walks out, on ${name}`, () => {
      const t = demoTimes(START, entryY);
      const poseAtTime = (now: number) => {
        const { priest, candle } = demoRows(t, now);
        return priest ? poseAt(plan(priest, candle, entryY, atAltar), now) : undefined;
      };
      const [sx, sy] = seatPos(DEMO.bay, DEMO.row, DEMO.half, DEMO.seat);

      // Up the side aisle from below the screen, and kneeling in its pew just as its first prayer begins.
      expect(poseAtTime(START + 1000)).toMatchObject({ action: 'walk', dir: 'up' });
      expect(poseAtTime(t.prayers[0]! - 500)!.action).toBe('walk');
      for (const now of [t.prayers[0]! + 1, t.prayers[1]! + 5000, t.departAt - 1]) {
        expect(poseAtTime(now)).toMatchObject({ action: 'kneel', x: sx, y: sy });
      }
      // It says nothing until it kneels, and nothing once it has stood.
      const seated = (now: number) => {
        const { priest, candle } = demoRows(t, now);
        return seatedAt(plan(priest!, candle, entryY, atAltar));
      };
      expect(seated(START + 1000)).toBe(t.prayers[0]);
      expect(seated(t.departAt + 1)).toBeUndefined();

      // To the stand, on its knees before the candle is set down, and lighting it at the end.
      expect(poseAtTime(t.departAt + 2000)!.action).toBe('walk');
      const leaving = demoRows(t, t.departAt + 1);
      const setDown = candleSetDownAt(plan(leaving.priest!, leaving.candle, entryY, atAltar))!;
      expect(setDown).toBeGreaterThan(t.departAt);
      expect(setDown).toBeLessThanOrEqual(t.litAt - C.LIGHT_CANDLE_MS);
      expect(candleShown(t.litAt, setDown - 1, setDown)).toBe(false);
      expect(candleShown(t.litAt, setDown, setDown)).toBe(true);
      expect(poseAtTime(setDown + 1)!.action).toBe('kneel');
      expect(poseAtTime(t.litAt - 1000)!.action).toBe('light');

      // Then out, and gone by the time the cathedral forgets it.
      expect(poseAtTime(t.litAt + 3000)!.action).toBe('walk');
      expect(poseAtTime(t.goneAt - 1)!.alpha).toBeLessThan(0.01);
      expect(poseAtTime(t.goneAt)).toBeUndefined();
    });
  }
});

describe('the demo as a cathedral', () => {
  it('holds whatever rows its clock has reached', () => {
    const t = demoTimes(START, DESKTOP_ENTRY_Y);
    let now = START + 1000;
    const { db } = demoCathedral(t, () => now);

    expect([...db.priest.iter()]).toHaveLength(1);
    expect(db.priest.priestId.find(DEMO.priestId)!.state.tag).toBe('Entering');
    expect(db.priest.priestId.find(99n)).toBeNull();
    expect(db.prayerTick.priestId.find(DEMO.priestId)).toBeNull();
    expect([...db.candle.iter()]).toEqual([]);
    expect(db.candle.candleId.find(DEMO.candleId)).toBeNull();

    now = t.prayers[1]! + 1;
    expect(db.prayerTick.priestId.find(DEMO.priestId)!.seq).toBe(2);
    expect(db.prayerTick.priestId.find(99n)).toBeNull();

    now = t.litAt;
    expect(db.priest.priestId.find(DEMO.priestId)!.state.tag).toBe('Departing');
    expect(db.candle.candleId.find(DEMO.candleId)!.slot).toBe(DEMO.slot);
    expect([...db.candle.iter()]).toHaveLength(1);

    now = t.goneAt;
    expect([...db.priest.iter()]).toEqual([]);
    expect(db.priest.priestId.find(DEMO.priestId)).toBeNull();
    expect([...db.candle.iter()]).toHaveLength(1);
  });

  it('names no one and writes no prayer of its own: the priest says the canned ones', () => {
    const { db } = demoCathedral(demoTimes(START, DESKTOP_ENTRY_Y), () => START + 50_000);
    expect([...db.viewerLabel.iter()]).toEqual([]);
    expect([...db.publicLabel.iter()]).toEqual([]);
    expect([...db.prayerText.iter()]).toEqual([]);
    expect([...db.publicPrayer.priest_id.filter(DEMO.priestId)]).toEqual([]);
  });
});
