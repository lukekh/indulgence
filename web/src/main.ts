// /indulgence viewer: trades the ticket for a view-only token, subscribes to its field of
// view and draws the cathedral around its own priest. Opened as `#stream=<key>` it is the
// livestream instead (stream.ts): the busiest bay, with everyone named. Opened as `#demo` it
// is the demo page (demo.ts): one scripted session, with no gate and no database behind it.

import { C, seatPos, type CandleName, type VestmentName } from '../../shared/constants';
import { DbConnection } from './module_bindings';
import type { Priest, PrayerTick, Candle } from './module_bindings/types';
import { bayCentreX, cameraFor, panLimit, panToKeep, project, sortDrawables, standFacesLeft, unproject, viewportFor, visibleTiles, LAYER, TH, type Drawable, type Viewport, type Camera } from './view';
import { candleSetDownAt, candleShown, poseAt, seatedAt, type PriestPlan, type Pose, type StandSpot } from './motion';
import { AMBIENT, standViews, candleSpots, drawStatic, furniture, candleDrawable, candleFlame, addLights, lightBox, lightMap, fixedLights, drawFlame, drawRays, windowLightAt, type CandleView, type Glow, type Light, type StandView } from './scene';
import { ditherPixels } from './dither';
import { around, partsToPaint, touches, Damage, type Box } from './damage';
import { PriestSprites, figureBox, vestmentName, thuriferHand, thuribleBowl, type Side } from './sprites';
import { thurifersBetween, thuriferX, swing, NPC_LANE_Y, THURIFER_PRAYER } from './npc';
import { titleOver, cursorNote, drawLine, font, hoverText, keepOnDisplay, loadFont, measureTag, nameTag, overlaps, placeLine, plainText, textSize, CRIMSON, DIM, type Rect, type TagStyle } from './text';
import { capKey, drawKey, keyCapacity, type KeyEntry, type KeyRow } from './key';
import { streamKeyFromUrl, siteAddress, leadingBay, Director } from './stream';
import { setUpNotices } from './notices';
import { setUpMusic } from './music';
import { closeUpMirrored, mirrorX, renderFrame, renderStand, slotHit, standPlacement, standSeed, FRAME, type StandCandle } from './stand';
import { schedule, spokenAt, LINGER_MS, type Recital } from './recital';
import { cannedPrayer } from './canned';
import { ticketFromUrl, loadGrant, saveGrant, clearGrant, redeemTicket, refreshGrant, spectate, broadcastGrant, GATE_URL, type ViewerGrant } from './net';
import { setUpLanding } from './landing';
import { congregation, crowds, npcTick, seatKey, type Npc } from './congregation';
import { demoCathedral, demoFromUrl, demoTimes, DEMO, type Cathedral } from './demo';

const SLOT = C.PACING_SLOT_MS;
/**
 * Demo builds only (demo/record.ts): shifts the thurifers' procession in time so one comes
 * past just when the recording wants it, instead of waiting up to two minutes. Zero otherwise.
 */
const THURIFER_SHIFT_MS = Number(import.meta.env.VITE_DEMO_THURIFER_SHIFT_MS ?? 0) || 0;
/** Height of a priest sprite above its feet, base px (LPC sheets are drawn at half size). */
const HEAD = 30;
const RETRY_FOR_MS = 120_000;
/**
 * The standing congregation (congregation.ts). Off in the demo recordings, whose scripted
 * priests and mouse are placed for a cathedral without it (VITE_CONGREGATION=off).
 */
const CONGREGATION = import.meta.env.VITE_CONGREGATION !== 'off';
/** Strangers nearest you whose (canned) prayers are written over the scene. */
const STRANGER_PRAYERS = 2;
/** The windows are in the left-hand wall: that side of every figure catches their light. */
const WINDOW_SIDE: Side = 'left';
/** How far off the screen a candle may stand and still be drawn (its light reaches in), base px. */
const CANDLE_MARGIN_PX = 30;
/** Where the key ends on a narrow screen, CSS px above the bottom: clear of the notices' one line. */
const KEY_ABOVE_NOTICES_CSS_PX = 48;
/** How near a priest a finger must land to pick it out, CSS px: a finger is blunter than a mouse. */
const FINGER_REACH_CSS_PX = 22;
/** How far a pointer may wander between going down and coming up and still be a tap, not a drag, CSS px. */
const TAP_SLOP_CSS_PX = 8;
/**
 * On a screen too narrow to show the arcades, the stands are beside the altar, in view. If
 * you have dragged the view away when your priest leaves for one, the camera goes back with
 * it: it keeps the priest this far inside the screen, moves no faster than this, and waits
 * this long after you last dragged the view yourself.
 */
const FOLLOW_MARGIN_PX = 0.5 * C.TILE_W_PX;
const FOLLOW_PX_PER_S = 4 * C.TILE_W_PX;
const FOLLOW_AFTER_DRAG_MS = 5000;
/** A width that every dither pattern in the picture repeats in: ours (4 px), and those a browser lays over its gradients. */
const DITHER_CELL_PX = 16;

// What is written over the cathedral (prayers, names, the key, a stand close up, and the
// flames, which flicker): drawn afresh every frame, in the screen's own pixels.
const display = document.getElementById('view') as HTMLCanvasElement;
const dctx = display.getContext('2d')!;
// The cathedral itself, a pixel of its art to each pixel of this canvas; the page scales it
// up (index.html). It is not drawn afresh every frame: almost nothing in it moves, so each
// frame only the parts that have changed are painted again (damage.ts). On a screen too narrow
// to show the arcades it is as wide as the whole of what a drag can show, and a drag only
// moves it.
const nave = document.getElementById('scene') as HTMLCanvasElement;
const nctx = nave.getContext('2d')!;
// The scene before the dither: each part is drawn and lit here, then read back, dithered and
// put on the nave. Reading a canvas back is the one thing here that makes the page wait, so it
// is done once for each part painted; and this canvas and all that is drawn onto it are kept
// in ordinary memory, where it waits the least. (The nave's canvas is on the graphics card,
// which scales it up for nothing.)
const inMemory = () => document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
const bctx = inMemory();
// Floor and back wall never move (the camera is fixed on your seat): drawn once per camera.
const sctx = inMemory();
// The light that never changes, drawn once per camera like the floor: the nave's own dim
// light, the windows' and the steady flames'.
const steadyLight = inMemory();
// And the light of a part as it is painted, where a votive candle or a thurible burns: the
// steady light with theirs added. (Each light is drawn whole and in its own place, on a canvas
// the size of the nave, however small the part: a browser does not draw a gradient quite the
// same somewhere else or cut short, and the part must match what is round it.)
const light = inMemory();
// Coloured light from the vault, laid over the dither: on the graphics card, as the nave is.
const rctx = document.createElement('canvas').getContext('2d')!;
// And how much that light brightens what it falls on, for the candlelight pass.
const lctx = inMemory();

const ms = (t: { microsSinceUnixEpoch: bigint }) => Number(t.microsSinceUnixEpoch / 1000n);

type Phase = 'loading' | 'live' | 'reconnecting' | 'closing' | 'closed' | 'no-ticket';
let phase: Phase = 'loading';
/** Gold words over the scene: the title as you arrive, the dismissal as you leave. */
const TITLE = 'Indulgence';
const MOTTO = 'Mea Culpa, Pater';
const DISMISSAL = 'Ite, missa est';
const INTRO_HOLD_MS = 5000;
const INTRO_FADE_MS = 1500;
/** The dismissal's line beneath, for a priest that left a candle burning or not. */
const endLine = (candleId: bigint) => (candleId !== 0n ? 'Your votive is lit. Deo gratias.' : 'Deo gratias.');
let introAt: number | undefined;
/** Where your priest last was, so the camera stays put once it has gone. */
let lastOwnX: number | undefined;
let closingSince = 0;
let closingTitle = DISMISSAL;
let closingSubtitle = endLine(1n);
let disconnectedAt: number | undefined;

let grant: ViewerGrant | undefined;
let skew = 0;
/** The cathedral being drawn: a connection to the database, or the demo page's script. */
let conn: Cathedral | undefined;
let ownId = 0n;
let sprites: PriestSprites | undefined;
let subscribed = false;
/**
 * A visitor who came without a link: shown a bay chosen at random, with the welcome over
 * it. There is no priest of their own, so nothing is dismissed and nothing ends.
 */
let spectator = false;
/**
 * The livestream's key, if this page is the livestream (`#stream=<key>`): it shows the busiest
 * bay, names everyone, never ends, and takes no clicks.
 */
const streamKey = streamKeyFromUrl(location.hash);
const stream = streamKey !== undefined;
const director = new Director();
/** Whether this page is the demo page (`#demo`): a scripted session, played from this page's own clock. */
const demo = !stream && demoFromUrl(location.hash);
/** A still of the last frame before the stream moved, faded out over the new bay. */
const fadeStill = document.createElement('canvas');
let streamRetrying = false;

const muted = new Set<bigint>();
/** Friends picked out from the key: crimson outline, crimson name. */
const marked = new Set<bigint>();
/** The key as last drawn, for hit testing. */
let keyPanel: Rect | undefined;
let keyRows: KeyRow[] = [];
let keyHover: bigint | undefined;
/** Each priest's prayer being recited and the one before, so a new prayer can take over. */
const recitals = new Map<bigint, { key: string; cur?: Recital; prev?: Recital }>();
/**
 * Where the pointer is, display px: the mouse, or the place a finger last tapped, which stays
 * as a hover would until the next tap.
 */
let mouse: { x: number; y: number } | undefined;
/**
 * Whether the page was last touched by a finger rather than a mouse. A finger cannot hover,
 * so a tap opens a stand at once, and the first tap on a priest is its hover.
 */
let touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
type Hovered = { kind: 'priest'; id: bigint } | { kind: 'candle'; id: bigint } | { kind: 'thurifer'; id: number } | { kind: 'stand'; id: number };
let hovered: Hovered | undefined;
/** What is at a place on the display, as the last frame drew it: a name in the key, or something in the nave. */
let hitTest: (x: number, y: number) => { key?: bigint; on?: Hovered } = () => ({});
/**
 * How far the camera has been dragged to the right of your bay's altar, base px, and how far
 * it may go either way (panLimit): nowhere, unless the screen is too narrow for the arcades.
 */
let pan = 0;
let panMax = 0;
let draggedAt = 0;
/** A pointer that is down on the cathedral: a tap, unless it moves. */
let drag: { id: number; x: number; y: number; pan: number; moved: boolean } | undefined;
let lastFrameAt = 0;
let lastScale = 1;
let seatsEndSet = -1;
/** The arcade whose votive stand is open in the close-up, if any, and where it is drawn. */
let openStand: number | undefined;
let standPanel: Rect | undefined;

const now = () => Date.now() + skew;

function closeWith(title: string, subtitle: string) {
  if (spectator || stream || phase === 'closing' || phase === 'closed') return;
  phase = 'closing';
  closingSince = Date.now();
  closingTitle = title;
  closingSubtitle = subtitle;
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

async function start() {
  if (stream) return startStream();
  if (demo) return startDemo();
  // The link's ticket can be redeemed as often as it is opened, until your priest has left.
  const ticket = ticketFromUrl();
  const spritesLoading = PriestSprites.load();
  void loadFont();
  try {
    grant = ticket ? await redeemTicket(ticket) : loadGrant();
  } catch {
    grant = undefined;
  }
  if (grant) saveGrant(grant);
  if (!grant && !ticket) {
    // No link: the welcome, over whichever bay the gate picks (or over the dark, if the
    // gate cannot be reached). That grant is not kept, so a reload shows another bay.
    spectator = true;
    landing.show();
    grant = await spectate().catch(() => undefined);
  }
  sprites = await spritesLoading;
  if (!grant) {
    phase = 'no-ticket';
    closingTitle = TITLE;
    closingSubtitle = 'This link has expired: its priest has left the cathedral.';
    return;
  }
  skew = grant.server_time - grant.received_at;
  ownId = BigInt(grant.priest_id);
  connect(grant);
  setInterval(() => void keepTokenFresh(), 30 * 60_000);
}

/**
 * The demo page: a priest comes in as the page opens, and the rest follows from when it will
 * kneel (demo.ts). Nothing is asked of the gate, and nothing kept from a real visit is touched.
 */
async function startDemo() {
  void loadFont();
  sprites = await PriestSprites.load();
  resize();
  const [x] = seatPos(DEMO.bay, DEMO.row, DEMO.half, DEMO.seat);
  lastOwnX = x;
  ownId = DEMO.priestId;
  const vp = viewportFor(display.width, display.height, window.devicePixelRatio || 1);
  conn = demoCathedral(demoTimes(now(), entryYFor(bayCentreX(x), vp)), now);
  subscribed = true;
  phase = 'live';
}

/** The livestream: its grant comes from the key in the link, and is asked for until it comes. */
async function startStream() {
  document.body.classList.add('stream');
  const spritesLoading = PriestSprites.load();
  void loadFont();
  let g: ViewerGrant | 'refused' | undefined;
  while (!(g = await broadcastGrant(streamKey!).catch(() => undefined))) await new Promise((r) => setTimeout(r, 15_000));
  sprites = await spritesLoading;
  if (g === 'refused') {
    phase = 'no-ticket';
    closingTitle = TITLE;
    closingSubtitle = 'This stream link is not valid.';
    return;
  }
  grant = g;
  skew = g.server_time - g.received_at;
  connect(g);
  setInterval(() => void keepTokenFresh(), 30 * 60_000);
}

/** After the connection has given up: start again with a fresh grant, for as long as it takes. */
async function reconnectStream() {
  if (streamRetrying) return;
  streamRetrying = true;
  for (;;) {
    await new Promise((r) => setTimeout(r, 15_000));
    const g = await broadcastGrant(streamKey!).catch(() => undefined);
    if (g && g !== 'refused') {
      streamRetrying = false;
      grant = g;
      skew = g.server_time - g.received_at;
      subscribed = false;
      const old = conn;
      connect(g);
      try {
        old?.disconnect();
      } catch {
        // already closed
      }
      return;
    }
  }
}

/** A fresh grant: the livestream asks again with its key; any other viewer trades in its token. */
async function renewGrant(): Promise<ViewerGrant | undefined> {
  if (stream) {
    const g = await broadcastGrant(streamKey!).catch(() => undefined);
    return g === 'refused' ? undefined : g;
  }
  return refreshGrant(grant!.token);
}

async function keepTokenFresh() {
  if (!grant || phase === 'closing' || phase === 'closed') return;
  if (grant.expires_at - Date.now() > 90 * 60_000) return;
  const next = await renewGrant().catch(() => undefined);
  if (next) {
    grant = next;
    if (!spectator && !stream) saveGrant(next);
  }
}

function connect(g: ViewerGrant) {
  const lo = g.px - C.VIEW_HALF_WIDTH;
  const hi = g.px + C.VIEW_HALF_WIDTH;
  // The livestream may give up on a connection and make another: the old one then has no say.
  let self: DbConnection | undefined;
  const stale = () => self !== undefined && self !== conn;
  const live = DbConnection.builder()
    .withUri(g.uri)
    .withDatabaseName(g.module)
    .withToken(g.token)
    .withTokenProvider(async () => {
      const next = await renewGrant();
      if (!next) throw new Error('session ended');
      grant = next;
      if (!spectator && !stream) saveGrant(next);
      return next.token;
    })
    .withAutomaticReconnect({ minDelayMs: 1000, maxDelayMs: 15_000 })
    .onConnect(() => {
      if (stale()) return;
      disconnectedAt = undefined;
      if (phase === 'reconnecting' || phase === 'loading') phase = 'live';
    })
    .onDisconnect((_ctx, _err, nextAttempt) => {
      if (stale() || phase === 'closing' || phase === 'closed') return;
      disconnectedAt ??= Date.now();
      if (nextAttempt !== undefined) phase = 'reconnecting';
      else if (stream) {
        // The livestream never ends: it starts again with a fresh grant.
        phase = 'reconnecting';
        void reconnectStream();
      } else closeWith(DISMISSAL, 'The connection to the cathedral was lost.');
    })
    .onConnectError(() => {
      if (stale()) return;
      disconnectedAt ??= Date.now();
      if (stream) {
        if (phase === 'loading') void reconnectStream();
      } else if (phase === 'loading') closeWith(TITLE, 'Could not reach the cathedral.');
    })
    .build();
  conn = self = live;

  live.db.priest.onDelete((_ctx, p) => {
    if (p.priestId === ownId) closeWith(DISMISSAL, endLine(p.candleId));
  });

  // The field of view never changes: seated priests do not move. The livestream takes the
  // whole cathedral, to find the busiest bay and to name everyone in it. Anyone else also
  // takes the public names and prayers (people signed in with LinkedIn), which are few.
  const queries = stream
    ? ['SELECT * FROM priest', 'SELECT * FROM prayer_tick', 'SELECT * FROM candle']
    : [
        `SELECT * FROM priest WHERE x >= ${lo} AND x < ${hi}`,
        `SELECT * FROM prayer_tick WHERE x >= ${lo} AND x < ${hi}`,
        `SELECT * FROM candle WHERE x >= ${lo} AND x < ${hi}`,
        'SELECT * FROM public_label',
        'SELECT * FROM public_prayer',
      ];
  live
    .subscriptionBuilder()
    .onApplied(() => {
      if (stale()) return;
      subscribed = true;
      if (!spectator && !stream && !live.db.priest.priestId.find(ownId)) closeWith(DISMISSAL, 'Your priest has already left.');
    })
    .subscribe([...queries, 'SELECT * FROM viewer_label', 'SELECT * FROM prayer_text']);
}

/** The busiest bay, among the priests in the database (never the congregation or thurifer). */
function chooseBay(current: number | undefined): number {
  const priests = [...conn!.db.priest.iter()].map((p) => ({ bay: p.bay, departing: p.state.tag === 'Departing' }));
  const candles = [...conn!.db.candle.iter()].map((c) => ({ x: c.x, litAt: ms(c.litAt), expiresAt: ms(c.expiresAt) }));
  return leadingBay(priests, candles, now(), current);
}

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

type WindowLight = ReturnType<typeof windowLightAt>;

interface PriestView {
  row: Priest;
  pose: Pose;
  /** Where its feet are, base px. */
  feet: [number, number];
  label?: string;
  /** When it sat down in its pew (it prays only from then on); undefined once leaving. */
  seated?: number;
  /** Set for one of the standing congregation, which is not in the database. */
  npc?: Npc;
  /** An NPC too close to a real priest to pray without their words colliding: it only kneels. */
  silent?: boolean;
  /** For painting the nave: its name there, its vestment, every pixel it may touch (if it is on the canvas at all) and the window light on it. */
  key: string;
  v: VestmentName;
  box?: Box;
  lit?: WindowLight;
  /** How it looks (see `figureLook`), if that never changes: the congregation kneels where it is. */
  look?: string;
}

type CandleRow = CandleView & { row: Candle };
/** One of the places a candle is drawn: its name there and its light's, every pixel it may touch, its flame, and every pixel its light reaches. */
interface CandlePlace {
  key: string;
  lightKey: string;
  spot: StandSpot;
  hit: Box;
  flame: [number, number];
  reach: Box;
}
interface CandlePlaces {
  view: CandleRow;
  places: CandlePlace[];
}

/** The light a votive candle casts, and the coals of a thurible. */
const VOTIVE_LIGHT = { r: 30, power: 0.5 };
const THURIBLE_LIGHT = { r: 18, power: 0.3 };

// All in the nave that never changes, drawn or worked out once for each camera and kept.
let sceneKey = '';
/** The furniture, from the back. */
let fixtures: Drawable[] = [];
let stands: StandView[] = [];
let glows: Glow[] = [];
/** The steady flames, on the altars and the pew ends: where each is, and the number it flickers by. */
let steadyFlames: [number, number, number][] = [];
/** The standing congregation of the bays in view. */
let kneelers: (PriestView & { npc: Npc; seat: string })[] = [];
/** Every candle's places, kept for as long as the candle is as it was. */
let candlePlaces = new Map<bigint, CandlePlaces>();
/** The window light on each priest where it last was, which is where most of them still are. */
const lightOn = new Map<bigint, { x: number; y: number; kneels: boolean; lit: WindowLight }>();

/**
 * The window light on a figure. Where it kneels, that is the light at its seat. While it is on
 * its feet it is the light at the pixel its feet are drawn on: so the light on it changes when
 * it is drawn somewhere new, and not between, and it is painted again no more often than that.
 */
function lightAt(cam: Camera, pose: Pose, feet: [number, number]): WindowLight {
  if (pose.action === 'kneel') return windowLightAt(glows, pose.x, pose.y);
  const [x, y] = unproject(cam, feet[0], feet[1]);
  return windowLightAt(glows, x, y);
}
/** What the nave's picture holds, to tell what has changed in it. */
const damage = new Damage();

/**
 * All that a figure's picture depends on besides where it stands: its sprite, the window light
 * on its side, and whether it is ringed as a friend picked out in the key.
 */
function figureLook(v: VestmentName, pose: Pose, lit: WindowLight, ringed: boolean): string {
  return `${sprites!.look(v, pose)}|${lit ? `${lit.colour}@${lit.strength}` : ''}|${ringed ? 'ringed' : ''}`;
}

function sameCandle(a: CandleRow, c: Candle): boolean {
  return a.arcade === c.arcade && a.slot === c.slot && a.size === c.size.tag.toLowerCase() && a.litAt === ms(c.litAt) && a.expiresAt === ms(c.expiresAt) && a.row.label === c.label;
}

/** A candle and every place it is drawn on the nave's canvas (`whole`), down to yMax. */
function placesOf(c: Candle, cam: Camera, yMax: number, whole: Box): CandlePlaces {
  const view: CandleRow = {
    arcade: c.arcade,
    slot: c.slot,
    size: c.size.tag.toLowerCase() as CandleName,
    litAt: ms(c.litAt),
    expiresAt: ms(c.expiresAt),
    row: c,
  };
  const places: CandlePlace[] = [];
  candleSpots(cam, view, yMax).forEach((spot, i) => {
    const [sx, sy] = project(cam, spot.x, spot.y);
    if (sx < -CANDLE_MARGIN_PX || sx > whole[2] + CANDLE_MARGIN_PX || sy > whole[3] + CANDLE_MARGIN_PX) return;
    const flame = candleFlame(cam, view, spot);
    places.push({
      key: `c${c.candleId}:${i}`,
      lightKey: `l${c.candleId}:${i}`,
      spot,
      hit: candleDrawable(cam, view, 0, false, spot).hit,
      flame,
      reach: lightBox({ x: flame[0], y: flame[1], ...VOTIVE_LIGHT }),
    });
  });
  return { view, places };
}

/** Whether the nave is shown, and where the page has put it. */
let naveShown: boolean | undefined;
let navePlace = { x: NaN, y: NaN, w: 0, h: 0, scale: 0, dpr: 0 };

function showNave(shown: boolean) {
  if (shown === naveShown) return;
  nave.style.visibility = shown ? 'visible' : 'hidden';
  naveShown = shown;
}

/**
 * Put the nave's canvas on the page: its top left corner at (x, y) of the screen's own pixels,
 * and each of its pixels `scale` of them. (`dpr` of those make one of the page's.)
 */
function placeNave(x: number, y: number, scale: number, dpr: number) {
  const at = navePlace;
  if (at.x === x && at.y === y && at.w === nave.width && at.h === nave.height && at.scale === scale && at.dpr === dpr) return;
  if (at.w !== nave.width || at.h !== nave.height || at.scale !== scale || at.dpr !== dpr) {
    nave.style.width = `${(nave.width * scale) / dpr}px`;
    nave.style.height = `${(nave.height * scale) / dpr}px`;
  }
  nave.style.transform = `translate(${x / dpr}px, ${y / dpr}px)`;
  navePlace = { x, y, w: nave.width, h: nave.height, scale, dpr };
}

/** A still of what is on the screen: the nave as the page shows it, and what is written over it. */
function keepStill(still: HTMLCanvasElement) {
  still.width = display.width;
  still.height = display.height;
  const g = still.getContext('2d')!;
  if (naveShown) {
    g.imageSmoothingEnabled = false;
    g.drawImage(nave, navePlace.x, navePlace.y, nave.width * navePlace.scale, nave.height * navePlace.scale);
  }
  g.drawImage(display, 0, 0);
}

/** Names of friends as last known, kept for the key once your own priest is leaving. */
const knownLabels = new Map<bigint, string>();

/** Where priests appear and vanish: just below the bottom of the screen, wherever the camera looks. */
function entryYFor(centreX: number, vp: Viewport): number {
  return Math.max(C.ENTRY_Y, visibleTiles(cameraFor(centreX, vp), vp).yMax + 2);
}

function planOf(p: Priest, entryY: number, atAltar: boolean): PriestPlan {
  let candle: PriestPlan['candle'];
  if (p.state.tag === 'Departing' && p.candleId !== 0n) {
    const c = conn?.db.candle.candleId.find(p.candleId);
    if (c) candle = { arcade: c.arcade, slot: c.slot };
    else {
      // Candle outside our field of view: walk toward the stand the rules would pick.
      candle = { arcade: p.half === 0 ? p.bay : p.bay + 1, slot: 0 };
    }
  }
  return {
    bay: p.bay,
    row: p.row,
    half: p.half,
    seat: p.seat,
    state: p.state.tag as PriestPlan['state'],
    since: ms(p.stateSince),
    enteredAt: ms(p.enteredAt),
    candle,
    atAltar,
    entryY,
  };
}

function currentPrayer(p: Priest, tick: { seq: number; cannedIdx: number }): { text: string; real: boolean } {
  for (const t of conn!.db.prayerText.iter()) {
    if (t.priestId === p.priestId && t.seq === tick.seq) return { text: t.text, real: true };
  }
  // A public priest's (signed in with LinkedIn), for everyone.
  for (const t of conn!.db.publicPrayer.priest_id.filter(p.priestId)) {
    if (t.seq === tick.seq) return { text: t.text, real: true };
  }
  return { text: cannedPrayer(tick.cannedIdx), real: false };
}

function frame() {
  requestAnimationFrame(frame);
  resize();
  const t = now();
  const dpr = window.devicePixelRatio || 1;
  const vp: Viewport = viewportFor(display.width, display.height, dpr);
  const { scale, offX, offY, baseW, baseH } = vp;
  lastScale = scale;
  // Where the last row of seats ends, in CSS px down the page: on a phone the welcome begins
  // below it (index.html), so that it covers only empty pews.
  const seatsEnd = Math.round(((C.ROW_Y.at(-1)! * TH + C.VIEW_TOP_PX) * scale + offY) / dpr);
  if (seatsEnd !== seatsEndSet) {
    document.documentElement.style.setProperty('--seats-end', `${seatsEnd}px`);
    seatsEndSet = seatsEnd;
  }
  const sinceFrame = Math.min(250, performance.now() - lastFrameAt);
  lastFrameAt = performance.now();
  const textPx = textSize(scale, dpr);

  // The livestream chooses its bay; when it moves, the frame still on the screen is kept to
  // fade out over the new one.
  if (stream && conn && subscribed && director.tick(Date.now(), chooseBay)) keepStill(fadeStill);

  dctx.clearRect(0, 0, display.width, display.height);

  // Before there is a cathedral to show, the words are written on the dark.
  const ending = phase === 'closing' || phase === 'closed';
  if (phase === 'no-ticket' || !conn || !subscribed) {
    showNave(false);
    if (spectator) return; // the welcome carries the title
    if (phase === 'no-ticket' || ending) titleOver(dctx, 1, closingTitle, closingSubtitle, Date.now());
    else titleOver(dctx, 1, TITLE, MOTTO, Date.now());
    return;
  }

  const own = conn.db.priest.priestId.find(ownId);
  if (own) lastOwnX = own.x;
  // The dismissal comes as soon as your votive is lit (or, with no candle, once you have gone).
  if (own?.state.tag === 'Departing' && !ending && t - ms(own.stateSince) > (own.candleId !== 0n ? C.CANDLE_LIT_AFTER_MS : C.PRIEST_REMOVE_AFTER_MS)) {
    closeWith(DISMISSAL, endLine(own.candleId));
  }
  // Your bay's altar at the top centre of the screen (or the busiest bay's, on the
  // livestream); pews run on past the bottom.
  const centreX = bayCentreX(stream ? (director.bay ?? 0) * C.BAY_W : (lastOwnX ?? grant!.px));
  // How far down the nave is in view does not change as the camera looks from side to side.
  const entryY = entryYFor(centreX, vp);
  // A narrow screen shows the pews and the side aisles, with the votive stands beside the
  // altar, where its priests light their candles; a drag looks across to the arcades. And
  // when your priest leaves for its stand, the camera goes back to it.
  const narrow = panLimit(vp) > 0;
  panMax = stream ? 0 : panLimit(vp);
  if (panMax > 0 && own?.state.tag === 'Departing' && own.candleId !== 0n && !drag?.moved && Date.now() - draggedAt > FOLLOW_AFTER_DRAG_MS) {
    const pose = poseAt(planOf(own, entryY, narrow), t);
    if (pose.action !== 'gone') {
      const step = (FOLLOW_PX_PER_S * sinceFrame) / 1000;
      pan += Math.max(-step, Math.min(step, panToKeep(pose.x, centreX, vp, pan, panMax, FOLLOW_MARGIN_PX) - pan));
    }
  }
  pan = Math.max(-panMax, Math.min(panMax, pan));
  // The nave's canvas holds all that the screen can be dragged across: the screen's width, and
  // as far again as it may be dragged either way. Its camera looks as far left as a drag can
  // (`lead`), and stays there; the screen shows the part of it that is `shift` pixels in. So
  // a drag paints nothing: it moves the canvas. From here on, base px are this canvas's.
  // (The lead is a whole number of the dither's cells, and of the browser's own when it draws
  // a gradient: the picture is then the same as on a canvas the size of the screen.)
  const lead = DITHER_CELL_PX * Math.ceil(panMax / DITHER_CELL_PX);
  const shift = lead + Math.round(pan);
  const sceneW = baseW + lead + panMax;
  const cam = cameraFor(centreX, vp, -lead);
  const { x0, x1, yMax } = visibleTiles(cam, { baseW: sceneW, baseH });
  const toDisplay = (bx: number, by: number): [number, number] => [offX + (bx - shift) * scale, offY + by * scale];
  const whole: Box = [0, 0, sceneW, baseH];

  // --- all that never changes, drawn once for each camera --------------------------------
  const key = `${cam.ox},${cam.oy},${cam.bay},${cam.narrow},${sceneW},${baseH}`;
  const fresh = key !== sceneKey;
  if (fresh) {
    for (const c of [nave, bctx.canvas, sctx.canvas, steadyLight.canvas, light.canvas, rctx.canvas, lctx.canvas]) {
      c.width = sceneW;
      c.height = baseH;
    }
    drawStatic(sctx, cam, x0, x1, yMax, sceneW, baseH);
    fixtures = sortDrawables(furniture(cam, x0, x1, yMax).filter((d) => !d.box || touches(d.box, whole)));
    stands = standViews(cam, x0, x1, yMax);
    // The window light: it brightens what it falls on before the dither, and is laid over it
    // in colour afterwards.
    glows = drawRays(rctx, cam, x0, x1, sceneW, baseH, lctx);
    const steady = fixedLights(cam, x0, x1, yMax);
    lightMap(steadyLight, sceneW, baseH, steady, AMBIENT, lctx.canvas);
    // Each steady flame flickers by its number, counted from the first bay the screen has in
    // sight when it has not been dragged.
    const firstBay = (xa: number) => Math.floor(xa / C.BAY_W) - 1;
    const perBay = steady.length / (Math.floor(x1 / C.BAY_W) + 1 - firstBay(x0) + 1);
    const before = (firstBay(visibleTiles(cameraFor(centreX, vp), vp).x0) - firstBay(x0)) * perBay;
    steadyFlames = steady.map((s, i) => [s.x, s.y, i - before]);
    // The standing congregation, in every bay in view: they kneel where they are.
    kneelers = [];
    if (CONGREGATION) {
      for (let bay = firstBay(x0); bay <= Math.floor(x1 / C.BAY_W) + 1; bay++) {
        for (const npc of congregation(bay)) {
          const pose: Pose = { x: npc.x, y: npc.y, dir: 'up', action: 'kneel', t: 0, alpha: 1 };
          const feet = project(cam, npc.x, npc.y);
          const box = figureBox(feet[0], feet[1]);
          const v = vestmentName(npc.vestment);
          const lit = windowLightAt(glows, npc.x, npc.y);
          // Shaped like a database row, so that everything below treats it as any other stranger.
          const row = { priestId: npc.id, x: npc.x, y: npc.y, bay: npc.bay, row: npc.row, half: npc.half, seat: npc.seat, vestment: { tag: npc.vestment }, state: { tag: 'Praying' }, candleId: 0n } as unknown as Priest;
          kneelers.push({ row, pose, feet, seated: 0, npc, seat: seatKey(npc), key: `n${npc.id}`, v, box: touches(box, whole) ? box : undefined, lit, look: figureLook(v, pose, lit, false) });
        }
      }
    }
    candlePlaces.clear();
    lightOn.clear();
    sceneKey = key;
  }
  showNave(true);
  placeNave(offX - shift * scale, offY, scale, dpr);

  const labels = new Map<bigint, string>();
  for (const l of conn.db.viewerLabel.iter()) {
    labels.set(l.priestId, l.label);
    knownLabels.set(l.priestId, l.label);
  }
  for (const id of knownLabels.keys()) if (!conn.db.priest.priestId.find(id)) knownLabels.delete(id);
  // When your priest sets off to leave, the cathedral forgets who your friends are. The key
  // goes on showing them by the names it already had, for as long as they are still there.
  // So does the livestream for anyone leaving, whose name the cathedral forgets as they rise.
  if (stream || ending || own?.state.tag === 'Departing' || (!own && lastOwnX !== undefined)) {
    for (const [id, label] of knownLabels) if (!labels.has(id)) labels.set(id, label);
  }
  // Public priests (signed in with LinkedIn) are named for everyone, but are not friends: they
  // stay out of the key.
  const publicOnly = new Set<bigint>();
  if (!stream) {
    for (const l of conn.db.publicLabel.iter()) {
      if (labels.has(l.priestId)) continue;
      labels.set(l.priestId, l.label);
      publicOnly.add(l.priestId);
    }
  }

  // --- who and what is in the nave ---------------------------------------------------------
  const priests: PriestView[] = [];
  const setDownAt = new Map<bigint, number>();
  for (const p of conn.db.priest.iter()) {
    const plan = planOf(p, entryY, narrow);
    // A candle's place is kept from when its priest sets off, but it is not on the stand
    // until that priest kneels there: at the same moment on a narrow screen as on a wide one.
    const setDown = candleSetDownAt(plan);
    if (setDown !== undefined) setDownAt.set(p.candleId, setDown);
    const pose = poseAt(plan, t);
    if (pose.action === 'gone') continue;
    const feet = project(cam, pose.x, pose.y);
    const box = figureBox(feet[0], feet[1]);
    const view: PriestView = { row: p, pose, feet, label: labels.get(p.priestId), seated: seatedAt(plan), key: `p${p.priestId}`, v: vestmentName(p.vestment.tag), box: touches(box, whole) ? box : undefined };
    priests.push(view);
    if (!view.box) continue;
    // The window light on it: the same as last frame's, if it has not moved.
    let known = lightOn.get(p.priestId);
    if (!known || known.x !== feet[0] || known.y !== feet[1] || known.kneels !== (pose.action === 'kneel')) {
      lightOn.set(p.priestId, (known = { x: feet[0], y: feet[1], kneels: pose.action === 'kneel', lit: lightAt(cam, pose, feet) }));
    }
    view.lit = known.lit;
  }
  if (lightOn.size > 4096) lightOn.clear();

  // The standing congregation: not where a real priest has the seat, and silent where one sits
  // close enough for their prayers to collide.
  if (kneelers.length) {
    const real = priests.filter((p) => p.row.state.tag !== 'Departing');
    const taken = new Set(real.map((p) => seatKey(p.row)));
    for (const k of kneelers) {
      if (taken.has(k.seat)) continue;
      k.silent = real.some((p) => crowds(k.npc, p.row));
      priests.push(k);
    }
  }

  // Every candle, and every place it is drawn: its stand is repeated down its arcade, and
  // on a narrow screen stands beside the altar too.
  const candles: CandleRow[] = [];
  const candlesInView: { c: CandleRow; at: CandlePlace }[] = [];
  const places = new Map<bigint, CandlePlaces>();
  for (const c of conn.db.candle.iter()) {
    let known = candlePlaces.get(c.candleId);
    if (!known || !sameCandle(known.view, c)) known = placesOf(c, cam, yMax, whole);
    places.set(c.candleId, known);
    if (!candleShown(known.view.litAt, t, setDownAt.get(c.candleId))) continue;
    candles.push(known.view);
    for (const at of known.places) candlesInView.push({ c: known.view, at });
  }
  candlePlaces = places;

  // The thurifer processes across the front of the nave, every two minutes at any one place.
  const tn = t + THURIFER_SHIFT_MS;
  const thurifers = thurifersBetween(tn, x0, x1).map((th) => {
    const feet = project(cam, th.x, th.y);
    const pose: Pose = { x: th.x, y: th.y, dir: 'right', action: 'walk', t: t / 1000, alpha: 1 };
    const [hx, hy] = thuriferHand(sprites!, feet[0], feet[1]);
    const [bx, by] = thuribleBowl(hx, hy, swing(tn));
    const glow: Light = { x: bx, y: by, ...THURIBLE_LIGHT };
    const lit = lightAt(cam, pose, feet);
    const puffs = smokePuffs(cam, th.j, tn);
    // All it touches: the figure, the thurible on its chains, the light of its coals, its smoke.
    let box = around(around(figureBox(feet[0], feet[1]), [hx - 9, hy - 2, 19, 13]), lightBox(glow));
    for (const q of puffs) box = around(box, [q.x - q.r - 1, q.y - q.r - 1, 2 * q.r + 2, 2 * q.r + 2]);
    return { ...th, feet, pose, glow, lit, puffs, box };
  });

  // --- the nave, painted where it has changed ------------------------------------------------
  // (Each of these is noted as it looks and where it is; see damage.ts. A thurifer is never
  // twice the same: its thurible swings and its smoke drifts.)
  for (const p of priests) {
    if (p.box) damage.note(p.key, p.look ?? figureLook(p.v, p.pose, p.lit, marked.has(p.row.priestId) && !!p.label), p.box);
  }
  const pointedAt = (c: CandleRow) => hovered?.kind === 'candle' && hovered.id === c.row.candleId;
  for (const { c, at } of candlesInView) {
    damage.note(at.key, t < c.litAt ? (pointedAt(c) ? 'unlit, pointed at' : 'unlit') : pointedAt(c) ? 'pointed at' : '', at.hit);
    if (c.litAt <= t) damage.note(at.lightKey, '', at.reach);
  }
  for (const th of thurifers) damage.note(`t${th.j}`, String(t), th.box);
  const changed = damage.changed();
  const parts = fresh ? 'all' : partsToPaint(changed, sceneW, baseH);
  if (parts === 'all' || parts.length > 0) {
    const boxes = parts === 'all' ? [whole] : parts;
    const inPart = (b: Box | undefined) => !b || boxes.some((r) => touches(r, b));
    /** Keep what is drawn next to the parts being painted. */
    const within = (ctx: CanvasRenderingContext2D) => {
      ctx.save();
      if (parts === 'all') return;
      ctx.beginPath();
      for (const [x, y, w, h] of boxes) ctx.rect(x, y, w, h);
      ctx.clip();
    };
    /** Draw these parts of a canvas the size of the nave's, each in its own place. */
    const lay = (ctx: CanvasRenderingContext2D, from: HTMLCanvasElement) => {
      for (const [x, y, w, h] of boxes) ctx.drawImage(from, x, y, w, h, x, y, w, h);
    };

    // The scene, in grey: the floor, then everything standing on it, from the back.
    within(bctx);
    bctx.imageSmoothingEnabled = false;
    lay(bctx, sctx.canvas);
    const drawables: Drawable[] = fixtures.filter((d) => inPart(d.box));
    for (const p of priests) {
      if (p.box && inPart(p.box)) drawables.push({ depth: p.pose.y, layer: LAYER.priest, x: p.pose.x, draw: (ctx) => sprites!.draw(ctx, p.v, p.pose, p.feet[0], p.feet[1]) });
    }
    for (const { c, at } of candlesInView) {
      if (inPart(at.hit)) drawables.push(candleDrawable(cam, c, t, pointedAt(c), at.spot));
    }
    for (const th of thurifers) {
      if (inPart(th.box)) drawables.push({ depth: th.y, layer: LAYER.priest, x: th.x, draw: (ctx) => void sprites!.drawThurifer(ctx, th.pose, th.feet[0], th.feet[1], { swing: swing(tn) }) });
    }
    for (const d of sortDrawables(drawables)) d.draw(bctx);
    for (const th of thurifers) if (inPart(th.box)) drawSmoke(bctx, th.puffs);

    // Candlelight: each pixel is made as bright as its light. That is the light that never
    // changes, and whatever burns near this part.
    const lights: Light[] = [];
    for (const { c, at } of candlesInView) {
      if (c.litAt <= t && inPart(at.reach)) lights.push({ x: at.flame[0], y: at.flame[1], ...VOTIVE_LIGHT });
    }
    for (const th of thurifers) if (inPart(th.box)) lights.push(th.glow);
    bctx.globalCompositeOperation = 'multiply';
    for (const part of boxes) {
      const [x, y, w, h] = part;
      const near = lights.filter((s) => touches(lightBox(s), part));
      if (near.length) {
        // (Each light is drawn whole, not cut to the part: what it leaves outside the part is
        // never used, since a part's steady light is always laid afresh first.)
        light.drawImage(steadyLight.canvas, x, y, w, h, x, y, w, h);
        addLights(light, near);
      }
      bctx.drawImage(near.length ? light.canvas : steadyLight.canvas, x, y, w, h, x, y, w, h);
    }
    bctx.restore();

    // The dither, onto the nave.
    for (const [x, y, w, h] of boxes) {
      const img = bctx.getImageData(x, y, w, h);
      ditherPixels(img.data, w, h, x, y);
      nctx.putImageData(img, x, y);
    }

    // And over the dither, so that they stay crisp and keep their colour: the window light;
    // the side of each figure that faces the windows, the left (faintly everywhere, and in the
    // glass colour where it stands in a pool of light); and the crimson ring round a friend
    // picked out in the key.
    within(nctx);
    nctx.globalCompositeOperation = 'screen';
    lay(nctx, rctx.canvas);
    nctx.globalCompositeOperation = 'source-over';
    for (const p of priests) {
      if (p.box && inPart(p.box)) sprites!.litSide(nctx, p.v, p.pose, p.feet[0], p.feet[1], WINDOW_SIDE, p.lit);
    }
    for (const th of thurifers) {
      if (inPart(th.box)) sprites!.litSide(nctx, 'thurifer', th.pose, th.feet[0], th.feet[1], WINDOW_SIDE, th.lit);
    }
    for (const p of priests) {
      if (p.box && inPart(p.box) && marked.has(p.row.priestId) && p.label) sprites!.mark(nctx, p.v, p.pose, p.feet[0], p.feet[1], CRIMSON);
    }
    nctx.restore();
  }

  // The flames flicker, so they are not painted into the nave but drawn over it each frame:
  // each of its pixels as large here as the page makes the nave's.
  dctx.save();
  dctx.setTransform(scale, 0, 0, scale, offX - shift * scale, offY);
  const onScreen = (fx: number) => fx >= shift - 1 && fx <= shift + baseW + 1;
  for (const [fx, fy, seed] of steadyFlames) if (onScreen(fx)) drawFlame(dctx, fx, fy, t, seed);
  for (const { c, at } of candlesInView) {
    if (c.litAt <= t && onScreen(at.flame[0])) drawFlame(dctx, at.flame[0], at.flame[1], t, c.slot + c.arcade * 40);
  }
  dctx.restore();

  // --- hit testing ------------------------------------------------------------------
  hitTest = (mx, my) => {
    if (keyPanel && inside(keyPanel, mx, my)) return { key: keyRows.find((r) => my >= r.rect.y && my < r.rect.y + r.rect.h)?.id };
    const bx = (mx - offX) / scale + shift;
    const by = (my - offY) / scale;
    // A mouse must be on the figure, and takes the one in front. A finger is blunter: it
    // takes whichever figure it landed nearest.
    const reach = touch ? (FINGER_REACH_CSS_PX * dpr) / scale : 0;
    const nearest = <T extends { feet: [number, number] }>(list: T[]): T | undefined => {
      let best: T | undefined;
      let d = reach;
      for (const p of list) {
        const dp = Math.hypot(bx - p.feet[0], by - (p.feet[1] - HEAD / 2));
        if (dp <= d) [best, d] = [p, dp];
      }
      return best;
    };
    const hitP = reach ? nearest(priests) : [...priests].sort((a, b) => b.pose.y - a.pose.y).find((p) => Math.abs(bx - p.feet[0]) <= 7 && by <= p.feet[1] + 1 && by >= p.feet[1] - HEAD);
    if (hitP) return { on: { kind: 'priest', id: hitP.row.priestId } };
    const hitT = reach ? nearest(thurifers) : thurifers.find((th) => Math.abs(bx - th.feet[0]) <= 8 && by <= th.feet[1] + 1 && by >= th.feet[1] - HEAD);
    if (hitT) return { on: { kind: 'thurifer', id: hitT.j } };
    const within = ([rx, ry, rw, rh]: Box) => bx >= rx && bx <= rx + rw && by >= ry && by <= ry + rh;
    const hitC = candlesInView.find((s) => within(s.at.hit));
    if (hitC) return { on: { kind: 'candle', id: hitC.c.row.candleId } };
    // Wherever an arcade's stand is drawn, it is the one stand.
    const stand = stands.find((s) => within(s.rect));
    return stand ? { on: { kind: 'stand', id: stand.arcade } } : {};
  };
  hovered = undefined;
  keyHover = undefined;
  // (The close-up has the pointer while it is open: nothing behind it reacts.)
  if (mouse && openStand === undefined) ({ on: hovered, key: keyHover } = hitTest(mouse.x, mouse.y));
  const hoveredPriest = hovered?.kind === 'priest' ? hovered.id : undefined;
  const clickable = keyHover !== undefined || (hoveredPriest !== undefined && hoveredPriest !== ownId) || hovered?.kind === 'stand' || hovered?.kind === 'candle';
  display.style.cursor = clickable ? 'pointer' : 'default';

  // --- words over the scene ------------------------------------------------------------
  const ownPos = own ? [own.x, own.y] : stream ? [bayCentreX((director.bay ?? 0) * C.BAY_W), C.ROW_Y[0]!] : [lastOwnX ?? grant!.px, C.ROW_Y[0]!];
  const strangers = priests
    .filter((p) => !p.label && p.row.priestId !== ownId && !p.silent)
    .sort((a, b) => Math.abs(a.row.x - ownPos[0]!) + Math.abs(a.row.y - ownPos[1]!) - (Math.abs(b.row.x - ownPos[0]!) + Math.abs(b.row.y - ownPos[1]!)))
    // (One fewer on a narrow screen, where the words have less room.)
    .slice(0, panMax > 0 ? STRANGER_PRAYERS - 1 : STRANGER_PRAYERS)
    .map((p) => p.row.priestId);

  // Names: yours always; anyone else's only while hovered, or in crimson once picked out
  // in the key; on the livestream, everyone's. Written under the priest's feet, apart from
  // its prayers over its head, and nudged downward until they stop colliding.
  const tagStyle = (p: PriestView): TagStyle | undefined =>
    stream
      ? p.label
        ? 'plain'
        : undefined
      : p.row.priestId === ownId
        ? 'own'
        : marked.has(p.row.priestId) && p.label
          ? 'marked'
          : p.row.priestId === hoveredPriest
            ? 'plain'
            : undefined;
  const tagOrder = (p: PriestView) => (p.row.priestId === ownId ? 0 : p.row.priestId === hoveredPriest ? 1 : 2);
  // Nothing is written where the key is drawn (it was laid out last frame).
  const placed: Rect[] = keyPanel ? [keyPanel] : [];
  const tagPx = Math.round(textPx * 0.9);
  for (const p of priests.filter((x) => tagStyle(x)).sort((a, b) => tagOrder(a) - tagOrder(b))) {
    const [underX, feetY] = toDisplay(p.feet[0], p.feet[1] + 1);
    const style = tagStyle(p)!;
    // Named for its vestment: "Your friar", "Hildegard's bishop", "a cardinal".
    const kind = vestmentName(p.row.vestment.tag);
    const text = style === 'own' ? `Your ${kind}` : p.label ? `${p.label}'s ${kind}` : `a ${kind}`;
    let dy = feetY + tagPx; // nameTag takes the bottom of the text
    // Under the priest, or as near as the edge of the screen allows: a side aisle is at the
    // very edge of a narrow one.
    const dx = keepOnDisplay(underX, measureTag(dctx, underX, dy, text, tagPx).w, display.width, Math.round(tagPx * 0.3));
    let r = measureTag(dctx, dx, dy, text, tagPx);
    for (let k = 0; k < 4 && placed.some((q) => overlaps(q, r)); k++) {
      dy += tagPx * 1.1;
      r = measureTag(dctx, dx, dy, text, tagPx);
    }
    placed.push(r);
    nameTag(dctx, dx, dy, text, tagPx, style, t);
  }

  // Prayers, a clause at a time, once a priest has sat down: yours, your friends', a
  // couple of nearby strangers' and whoever is under the mouse. They are kept off the stands
  // beside the altar (display px), whose candles they would hide.
  const altarStands: Rect[] = stands
    .filter((v) => v.atAltar)
    .map(({ rect: [rx, ry, rw, rh] }) => ({ x: offX + (rx - shift) * scale, y: offY + ry * scale, w: rw * scale, h: rh * scale }));
  const present = new Set(priests.map((p) => p.row.priestId));
  for (const id of recitals.keys()) if (!present.has(id)) recitals.delete(id);
  const rank = (p: PriestView) => (p.row.priestId === ownId ? 0 : p.row.priestId === hoveredPriest ? 1 : p.label ? 2 : 3);
  for (const p of [...priests].sort((a, b) => rank(a) - rank(b))) {
    const id = p.row.priestId;
    const mine = id === ownId;
    if (muted.has(id) || p.silent || p.seated === undefined || t < p.seated) continue;
    if (!(mine || p.label || strangers.includes(id) || id === hoveredPriest)) continue;
    const dbTick = p.npc ? undefined : conn.db.prayerTick.priestId.find(id);
    const tick = p.npc ? npcTick(p.npc, t) : dbTick ? { seq: dbTick.seq, cannedIdx: dbTick.cannedIdx, at: ms(dbTick.at) } : undefined;
    if (!tick) continue;
    const key = `${tick.seq}:${tick.at}`;
    let mem = recitals.get(id);
    if (!mem || mem.key !== key) {
      mem = { key, prev: mem?.cur };
      recitals.set(id, mem);
    }
    mem.cur = schedule(p.npc ? cannedPrayer(tick.cannedIdx) : currentPrayer(p.row, tick).text, Math.max(tick.at, p.seated), SLOT);
    const spoken = spokenAt(mem.cur, mem.prev, t);
    if (!spoken.current) continue;

    const px = mine ? textPx : Math.round(textPx * 0.94);
    const [ax, ay] = toDisplay(p.feet[0], p.feet[1] - HEAD);
    const cur = placeLine(dctx, spoken.current.line.text, ax, ay - textPx * 0.25, px, mine);
    // A line that would be written over a stand beside the altar drops to just beneath it,
    // close over the kneeling priest's head; and there the line before it does not linger.
    const stand = altarStands.find((q) => overlaps(q, cur));
    if (stand) cur.y = stand.y + stand.h + scale;
    const prev = spoken.previous && !stand ? placeLine(dctx, spoken.previous.text, ax, cur.y, px, mine) : undefined;
    const block = (): Rect => (prev ? { x: Math.min(cur.x, prev.x), y: prev.y, w: Math.max(cur.x + cur.w, prev.x + prev.w) - Math.min(cur.x, prev.x), h: cur.y + cur.h - prev.y } : cur);
    const taken = (r: Rect) => placed.some((q) => overlaps(q, r)) || altarStands.some((q) => overlaps(q, r));
    for (let k = 0; k < 3 && taken(block()); k++) {
      cur.y -= cur.h;
      if (prev) prev.y -= cur.h;
    }
    if (taken(block()) && !mine) continue;
    placed.push(block());

    const voice: TagStyle = mine ? 'own' : marked.has(id) && p.label ? 'marked' : 'plain';
    drawLine(dctx, cur, spoken.current.shown, voice, t, spoken.current.alpha);
    if (prev && spoken.previous) {
      // The finished line rises above the new one at half opacity, sways a couple of
      // pixels as it drifts off, and is gone after LINGER_MS.
      const age = t - spoken.previous.since;
      const rise = Math.min(1, age / 220);
      const sway = Math.sin((age / 1000) * Math.PI * 1.3) * scale * 1.5;
      const drift = (-age / LINGER_MS) * scale * 2;
      const out = Math.max(0, Math.min(1, (LINGER_MS - age) / 350));
      drawLine(dctx, prev, spoken.previous.text, voice, t, spoken.previous.alpha * out, sway, (cur.y - prev.y) * (1 - rise) + drift);
    }
  }

  if (hovered && mouse) {
    const notePx = Math.round(textPx * 0.8);
    if (hovered.kind === 'priest') {
      const p = priests.find((x) => x.row.priestId === hovered!.id)!;
      if (p.row.priestId !== ownId) {
        const notes: string[] = [];
        if (p.row.state.tag === 'Departing') notes.push(p.row.candleId !== 0n ? 'going to light a candle' : 'leaving');
        else if (p.seated === undefined || t < p.seated) notes.push('on the way to a pew');
        if (p.silent) notes.push('praying in silence');
        else notes.push(muted.has(p.row.priestId) ? `muted · ${touch ? 'tap again' : 'click'} to unmute` : `${touch ? 'tap again' : 'click'} to mute`);
        cursorNote(dctx, mouse.x, mouse.y, notes, notePx);
      }
    } else if (hovered.kind === 'thurifer') {
      hoverText(dctx, mouse.x, mouse.y, 'the thurifer', THURIFER_PRAYER, 'passes every two minutes', notePx);
    } else if (hovered.kind === 'stand') {
      cursorNote(dctx, mouse.x, mouse.y, ['the votive stand', 'click to look closer'], notePx);
    } else {
      const c = candles.find((x) => x.row.candleId === hovered!.id)!;
      const lit = c.litAt <= t;
      const hours = Math.max(0, Math.round((c.expiresAt - t) / 3_600_000));
      hoverText(dctx, mouse.x, mouse.y, c.row.label, lit ? `A ${c.size}, burning for about ${hours} more hour${hours === 1 ? '' : 's'}.` : 'Being lit…', 'click to look closer', notePx);
    }
  }

  // --- a votive stand, close up ------------------------------------------------------------
  standPanel = undefined;
  // The close-up opens over the welcome, which comes back when it closes.
  landing.standAside(openStand !== undefined);
  if (openStand !== undefined) {
    const onStand = candles.filter((c) => c.arcade === openStand);
    const place = standPlacement(display.width, display.height);
    standPanel = { x: place.x - FRAME * place.k, y: place.y - FRAME * place.k, w: place.w + 2 * FRAME * place.k, h: place.h + 2 * FRAME * place.k };
    // Drawn as you would see it from your pews: see closeUpMirrored.
    const mirrored = closeUpMirrored(standFacesLeft(cam, openStand));
    const mx = mouse ? mirrorX((mouse.x - place.x) / place.k, mirrored) : -1;
    const my = mouse ? (mouse.y - place.y) / place.k : -1;
    // Under a mouse, the candle it is on; under a finger, the nearest one it landed by.
    const reach = touch ? (FINGER_REACH_CSS_PX * dpr) / place.k : 0;
    const off = (c: StandCandle) => {
      const [hx, hy, hw, hh] = slotHit(c);
      return Math.hypot(Math.max(hx - mx, 0, mx - hx - hw), Math.max(hy - my, 0, my - hy - hh));
    };
    const over = mouse ? onStand.filter((c) => off(c) <= reach).sort((a, b) => off(a) - off(b))[0] : undefined;
    dctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    dctx.fillRect(0, 0, display.width, display.height);
    dctx.imageSmoothingEnabled = false;
    const standImage = renderStand(onStand, t, over?.slot, standSeed(openStand, 'left'));
    if (mirrored) {
      dctx.save();
      dctx.translate(place.x + place.w, place.y);
      dctx.scale(-1, 1);
      dctx.drawImage(standImage, 0, 0, place.w, place.h);
      dctx.restore();
    } else {
      dctx.drawImage(standImage, place.x, place.y, place.w, place.h);
    }
    const fk = FRAME * place.k;
    dctx.drawImage(renderFrame(), place.x - fk, place.y - fk, place.w + 2 * fk, place.h + 2 * fk);
    const burning = onStand.filter((c) => c.litAt <= t).length;
    const count = onStand.length === 0 ? 'No candles burn here yet.' : `${burning} candle${burning === 1 ? '' : 's'} burning`;
    nameTag(dctx, display.width / 2, place.y - fk - textPx * 0.5, `The votive stand · ${count}`, textPx, 'own', t);
    nameTag(dctx, display.width / 2, place.y + place.h + fk + textPx * 1.4, touch ? 'tap outside to return to the nave' : 'click outside, or press Esc, to return to the nave', Math.round(textPx * 0.8), 'plain', t);
    if (over && mouse) {
      const lit = over.litAt <= t;
      const hours = Math.max(0, Math.round((over.expiresAt - t) / 3_600_000));
      const left = Math.round(100 * Math.max(0, Math.min(1, (over.expiresAt - t) / (over.expiresAt - over.litAt))));
      hoverText(dctx, mouse.x, mouse.y, over.row.label, lit ? `A ${over.size}, ${left}% left: about ${hours} more hour${hours === 1 ? '' : 's'}.` : 'Being lit…', '', Math.round(textPx * 0.8));
    }
    display.style.cursor = 'default';
  }

  // --- the key: friends in the cathedral with you --------------------------------------
  const keyEntries: KeyEntry[] = priests
    .filter((p) => p.label && p.row.priestId !== ownId && !publicOnly.has(p.row.priestId))
    .map((p) => ({ id: p.row.priestId, name: p.label!, leaving: p.row.state.tag === 'Departing', marked: marked.has(p.row.priestId) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // It stays while your priest leaves and after it has gone. (Not for a visitor without a link,
  // who has no friends here, nor behind the close-up.) The livestream's lists everyone in the
  // whole cathedral, as many as fit.
  if (stream) {
    const everyone: KeyEntry[] = [];
    for (const p of conn.db.priest.iter()) {
      const name = labels.get(p.priestId);
      if (name) everyone.push({ id: p.priestId, name, leaving: p.state.tag === 'Departing', marked: false });
    }
    everyone.sort((a, b) => a.name.localeCompare(b.name));
    const keyPx = Math.round(textPx * 0.85);
    const { shown, more } = capKey(everyone, keyCapacity(display.height, keyPx));
    drawKey(dctx, shown, keyPx, undefined, { emptyText: 'no one is praying', more });
    keyPanel = undefined;
    keyRows = [];
    // Where to find it, for those watching.
    const capPx = Math.round(textPx * 0.8);
    dctx.save();
    dctx.font = font(capPx, 600);
    dctx.textBaseline = 'alphabetic';
    plainText(dctx, `Indulgence · ${siteAddress(location)}`, Math.round(capPx * 0.9), display.height - Math.round(capPx * 0.8), capPx, DIM, 0.85);
    dctx.restore();
  } else if (spectator || openStand !== undefined) {
    keyPanel = undefined;
    keyRows = [];
  } else {
    // (At the bottom right on a narrow screen, above the notices: a votive stand has the top right.)
    const drawnKey = drawKey(dctx, keyEntries, Math.round(textPx * 0.85), keyHover, narrow ? { bottom: display.height - KEY_ABOVE_NOTICES_CSS_PX * dpr } : {});
    keyPanel = drawnKey.panel;
    keyRows = drawnKey.rows;
  }

  // --- status and closing ---------------------------------------------------------------
  if (phase === 'reconnecting' && disconnectedAt !== undefined) {
    if (Date.now() - disconnectedAt > RETRY_FOR_MS) closeWith(DISMISSAL, 'The connection to the cathedral was lost.');
    nameTag(dctx, display.width / 2, display.height - textPx, 'reconnecting…', textPx, 'plain', t);
  }
  // The title over the cathedral as you arrive: five seconds, then it fades.
  introAt ??= Date.now();
  const sinceIntro = Date.now() - introAt;
  if (!spectator && !stream && !ending && sinceIntro < INTRO_HOLD_MS + INTRO_FADE_MS) {
    titleOver(dctx, Math.min(1, 1 - (sinceIntro - INTRO_HOLD_MS) / INTRO_FADE_MS), TITLE, MOTTO, Date.now());
  }
  // And the dismissal as you leave, over the cathedral, which carries on behind it.
  if (ending) {
    const a = Math.min(1, (Date.now() - closingSince) / 2000);
    titleOver(dctx, a, closingTitle, closingSubtitle, Date.now());
    if (a >= 1 && phase === 'closing') {
      phase = 'closed';
      // (The demo page had no grant, and leaves alone one kept from a real visit.)
      if (!demo) clearGrant();
    }
  }
  // The livestream's old bay, fading out over the new one.
  const fade = stream ? director.fade(Date.now()) : undefined;
  if (fade !== undefined) {
    dctx.save();
    dctx.globalAlpha = fade;
    dctx.drawImage(fadeStill, 0, 0);
    dctx.restore();
  }
}

const SMOKE_EVERY_MS = 140;
const SMOKE_LIFE_S = 3.6;

interface Puff {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

/** Incense smoke: puffs released from the thurible's past positions, rising and fading. */
function smokePuffs(cam: Camera, j: number, t: number): Puff[] {
  const out: Puff[] = [];
  const last = Math.floor(t / SMOKE_EVERY_MS) * SMOKE_EVERY_MS;
  for (let te = last; te > t - SMOKE_LIFE_S * 1000; te -= SMOKE_EVERY_MS) {
    const age = (t - te) / 1000;
    const feet = project(cam, thuriferX(j, te), NPC_LANE_Y);
    const [hx, hy] = thuriferHand(sprites!, feet[0], feet[1]);
    const [bx, by] = thuribleBowl(hx, hy, swing(te));
    const seed = Math.sin(te * 12.9898) * 43758.5453;
    const wobble = Math.sin(te / 300 + age * 2) * age * 1.6;
    out.push({ x: bx + wobble - age * 1.2 + (seed - Math.floor(seed) - 0.5) * 2, y: by - age * 7.5, r: 0.8 + age * 1.3, alpha: 0.32 * (1 - age / SMOKE_LIFE_S) });
  }
  return out;
}

function drawSmoke(ctx: CanvasRenderingContext2D, puffs: Puff[]) {
  ctx.save();
  ctx.fillStyle = '#ddd6cb';
  for (const q of puffs) {
    ctx.globalAlpha = q.alpha;
    ctx.beginPath();
    ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.floor(display.clientWidth * dpr);
  const h = Math.floor(display.clientHeight * dpr);
  if (display.width !== w || display.height !== h) {
    display.width = w;
    display.height = h;
  }
}

function inside(r: Rect | undefined, x: number, y: number): boolean {
  return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** Where a pointer is on the display, in its own (device) pixels. */
function pointAt(e: PointerEvent): { x: number; y: number } {
  const dpr = window.devicePixelRatio || 1;
  const r = display.getBoundingClientRect();
  return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
}

/** A click, or a tap of a finger, at a place on the display. */
function tap(p: { x: number; y: number }) {
  // After a finger, nothing stays hovered unless the tap leaves it so.
  const settle = () => {
    if (touch) mouse = undefined;
  };
  if (openStand !== undefined) {
    // Inside the close-up, a finger shows whose candle it landed on; outside, either closes it.
    if (!inside(standPanel, p.x, p.y)) {
      openStand = undefined;
      settle();
    } else if (touch) mouse = p;
    return;
  }
  const { key, on } = hitTest(p.x, p.y);
  if (key !== undefined) {
    if (marked.has(key)) marked.delete(key);
    else marked.add(key);
    return settle();
  }
  if (on?.kind === 'stand') {
    openStand = on.id;
    return settle();
  }
  if (on?.kind === 'candle') {
    const c = conn?.db.candle.candleId.find(on.id);
    if (c) openStand = c.arcade;
    return settle();
  }
  if (touch) {
    // A finger's first tap on a figure is its hover: its name, its prayers and what a second
    // tap would do. A tap on the floor ends it.
    const again = on?.kind === 'priest' && hovered?.kind === 'priest' && hovered.id === on.id;
    mouse = on ? p : undefined;
    if (!again) return;
  }
  if (on?.kind !== 'priest' || on.id === ownId) return;
  if (muted.has(on.id)) muted.delete(on.id);
  else muted.add(on.id);
}

// The livestream takes no pointer: nothing is hovered, picked out, opened or dragged.
display.addEventListener('pointerdown', (e) => {
  if (stream || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
  touch = e.pointerType !== 'mouse';
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, pan, moved: false };
  try {
    // So that a drag which leaves the cathedral (over the notices, say) is still followed.
    display.setPointerCapture(e.pointerId);
  } catch {
    // The pointer has already gone.
  }
});
display.addEventListener('pointermove', (e) => {
  if (stream) return;
  if (e.pointerType === 'mouse') {
    touch = false;
    mouse = pointAt(e);
  }
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.hypot(dx, e.clientY - drag.y) < TAP_SLOP_CSS_PX) return;
  drag.moved = true;
  // A drag looks along the nave, where there is more of it than the screen shows (never from
  // behind the close-up).
  if (openStand !== undefined || panMax === 0) return;
  pan = Math.max(-panMax, Math.min(panMax, drag.pan - (dx * (window.devicePixelRatio || 1)) / lastScale));
  draggedAt = Date.now();
  if (touch) mouse = undefined;
});
display.addEventListener('pointerup', (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const moved = drag.moved;
  drag = undefined;
  if (!moved) tap(pointAt(e));
});
display.addEventListener('pointercancel', (e) => {
  if (drag?.id === e.pointerId) drag = undefined;
});
display.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse') mouse = undefined;
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') openStand = undefined;
});

// A browser may throw away what was on a canvas while its page was out of sight, or when the
// graphics card is taken from it. The nave is kept from frame to frame, so it is then painted
// whole again.
const paintAfresh = () => {
  sceneKey = '';
};
document.addEventListener('visibilitychange', paintAfresh);
window.addEventListener('pageshow', paintAfresh);
for (const c of [nave, bctx.canvas, sctx.canvas, steadyLight.canvas, light.canvas, rctx.canvas, lctx.canvas]) c.addEventListener('contextrestored', paintAfresh);

// The demo page is this page with `#demo` after its address. Typed into, or taken out of, the
// address of a page already open, that changes nothing by itself: so the page is loaded again.
window.addEventListener('hashchange', () => {
  if (!stream && demoFromUrl(location.hash) !== demo) location.reload();
});

setUpNotices();
const landing = setUpLanding(GATE_URL);
setUpMusic();
void start();
requestAnimationFrame(frame);
