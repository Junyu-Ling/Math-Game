import { uid } from "../../lib/shuffle";

/** Continuous world size (units). */
export const WORLD = 200;
export const TICK_MS = 33;
export const VIEW_RADIUS = 42;
export const START_LEN = 18;
export const FOOD_COUNT = 80;
export const FOOD_SOFT_CAP = FOOD_COUNT + 180;
export const CORPSE_STRIDE = 2;
export const CORPSE_MAX = 52;
export const SPEED = 0.58;
export const BOOST_MULT = 1.85;
export const BOOST_DRAIN_EVERY = 4;
export const BOOST_DRAIN = 2.5;
export const ENERGY_MAX = 100;
export const ENERGY_PER_FOOD = 7;
export const ENERGY_START = 24;
/** Peak yaw rate for a short / newborn snake (rad per tick). */
export const TURN_RATE_MAX = 0.92;
/** Floor yaw rate for a very long snake — wide turning arc. */
export const TURN_RATE_MIN = 0.2;
/** Path+score mass that pulls turn rate about halfway to the floor. */
export const TURN_MASS_HALF = 48;
/** @deprecated use turnRateFor — kept as the short-snake peak. */
export const TURN_RATE = TURN_RATE_MAX;
export const HEAD_R = 1.35;
export const FOOD_R = 0.85;
export const PATH_STEP = 0.55;
/** Head-to-food distance at which a CPU eats. */
export const FOOD_PICK = HEAD_R + FOOD_R;
/**
 * Humans get a more generous reach. Online the screen runs a few ticks ahead of the server, so a
 * food you visibly ran over can be 2-4 units off the server's copy of your path; a tight radius
 * made the server skip it and the food reappeared seconds later.
 */
export const FOOD_PICK_HUMAN = FOOD_PICK * 1.8;
/** Predicted pickup: only hide a food locally when the server is certain to agree. */
export const FOOD_PICK_SURE = FOOD_PICK * 1.15;
export const RESPAWN_MS = 700;
export const SHIELD_MS = 5000;
export const SNAKE_WORLD_ID = "snake-world";

export type Point = { x: number; y: number };

export type SnakePlayer = {
  id: string;
  name: string;
  human: boolean;
  x: number;
  y: number;
  angle: number;
  /** Desired facing angle (radians). */
  aim: number;
  path: Point[];
  alive: boolean;
  score: number;
  /** Boost resource 0..ENERGY_MAX. Eating fills it; boost drains it only. */
  energy: number;
  hue: number;
  respawnAt: number | null;
  boosting: boolean;
  /** Invulnerable until this timestamp (ms). */
  shieldUntil: number | null;
  /** Sequence of the last aim applied. Separate from boost so a newer aim cannot drop the boost. */
  an?: number;
  /** Sequence of the last boost applied. */
  bn?: number;
};

/** Visual candy variety (0–7). Corpse drops keep snake hue; map candy gets its own. */
export type Food = { id: string; x: number; y: number; hue?: number; kind?: number };

const CANDY_HUES = [348, 12, 32, 48, 145, 195, 265, 300, 330];
const CANDY_KINDS = 8;

function candyHue() {
  return CANDY_HUES[Math.floor(Math.random() * CANDY_HUES.length)]!;
}

function candyKind() {
  return Math.floor(Math.random() * CANDY_KINDS);
}

function makeFood(x: number, y: number, hue?: number): Food {
  return { id: uid("f"), x, y, hue: hue ?? candyHue(), kind: candyKind() };
}

export type SnakeState = {
  mode: "world" | "practice";
  players: SnakePlayer[];
  foods: Food[];
  phase: "play" | "over";
  tick: number;
  log: Array<{ id: string; text: string }>;
};

export type SnakeAction =
  /** `n`: strictly increasing per client; the server drops anything older than what it applied. */
  /** `boost` is only set by CPU brains (humans send a separate boost action). */
  | { type: "aim"; angle: number; n?: number; boost?: boolean }
  | { type: "dir"; x: number; y: number; n?: number }
  | { type: "boost"; on: boolean; n?: number }
  | { type: "join" }
  | { type: "leave" };

const HUES = [150, 12, 210, 48, 280, 30, 190, 330];

/** Colours a player can pick before entering (hue in degrees). */
export const SNAKE_COLORS: Array<{ hue: number; name: string }> = [
  { hue: 150, name: "Emerald" },
  { hue: 8, name: "Ruby" },
  { hue: 28, name: "Orange" },
  { hue: 48, name: "Gold" },
  { hue: 95, name: "Lime" },
  { hue: 185, name: "Cyan" },
  { hue: 212, name: "Sky" },
  { hue: 255, name: "Indigo" },
  { hue: 285, name: "Violet" },
  { hue: 325, name: "Pink" },
];

export const DEFAULT_SNAKE_HUE = 150;

/** Accept only a real hue; anything else means "pick one for me". */
export function cleanHue(h: unknown): number | undefined {
  const n = typeof h === "number" ? h : typeof h === "string" && h.trim() !== "" ? Number(h) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return ((Math.round(n) % 360) + 360) % 360;
}

function hueGap(a: number, b: number) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function normAngle(a: number) {
  let x = a;
  while (x <= -Math.PI) x += Math.PI * 2;
  while (x > Math.PI) x -= Math.PI * 2;
  return x;
}

function turnToward(current: number, target: number, maxDelta: number) {
  const diff = normAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return target;
  return normAngle(current + Math.sign(diff) * maxDelta);
}

function dist2(a: Point, b: Point) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function hueFor(id: string, index: number) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return HUES[index % HUES.length] ?? h % 360;
}

function randomPoint(pad = 8): Point {
  return {
    x: pad + Math.random() * (WORLD - pad * 2),
    y: pad + Math.random() * (WORLD - pad * 2),
  };
}

function buildPath(x: number, y: number, angle: number, len: number): Point[] {
  const path: Point[] = [{ x, y }];
  let px = x;
  let py = y;
  const back = angle + Math.PI;
  for (let i = 1; i < len; i++) {
    px += Math.cos(back) * PATH_STEP;
    py += Math.sin(back) * PATH_STEP;
    path.push({ x: px, y: py });
  }
  return path;
}

export function canBoost(p: Pick<SnakePlayer, "alive" | "energy">): boolean {
  return Boolean(p.alive && p.energy > 0);
}

/** Longer body — slower yaw, like a real snake sweeping a wider arc. */
export function turnRateFor(p: Pick<SnakePlayer, "path" | "score" | "boosting">): number {
  const mass = Math.max(START_LEN, p.path.length) + Math.max(0, p.score) * 1.6;
  const agility = 1 / (1 + (mass - START_LEN) / TURN_MASS_HALF);
  let rate = TURN_RATE_MIN + (TURN_RATE_MAX - TURN_RATE_MIN) * agility;
  if (p.boosting) rate *= 0.86;
  return rate;
}

export function isShielded(p: Pick<SnakePlayer, "alive" | "shieldUntil">, now = Date.now()): boolean {
  return Boolean(p.alive && p.shieldUntil != null && now < p.shieldUntil);
}

/** Drop a new snake beside someone already on the map, facing away, still inside the camera. */
function pointBeside(anchor: Point): { pt: Point; angle: number } {
  for (let i = 0; i < 8; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 14 + Math.random() * 6;
    const pt = {
      x: clamp(anchor.x + Math.cos(ang) * dist, 16, WORLD - 16),
      y: clamp(anchor.y + Math.sin(ang) * dist, 16, WORLD - 16),
    };
    if (Math.hypot(pt.x - anchor.x, pt.y - anchor.y) >= 12) {
      return { pt, angle: Math.atan2(pt.y - anchor.y, pt.x - anchor.x) };
    }
  }
  const pt = { x: clamp(anchor.x + 16, 16, WORLD - 16), y: clamp(anchor.y, 16, WORLD - 16) };
  return { pt, angle: Math.atan2(pt.y - anchor.y, pt.x - anchor.x) };
}

function spawnPlayer(
  person: { id: string; name: string; human?: boolean; hue?: number },
  index: number,
  now = Date.now(),
  anchor?: Point,
): SnakePlayer {
  const placed = anchor ? pointBeside(anchor) : null;
  const pt = placed?.pt ?? randomPoint(12);
  const angle = placed?.angle ?? Math.random() * Math.PI * 2;
  return {
    id: person.id,
    name: person.name,
    human: person.human !== false,
    x: pt.x,
    y: pt.y,
    angle,
    aim: angle,
    path: buildPath(pt.x, pt.y, angle, START_LEN),
    alive: true,
    score: 0,
    energy: ENERGY_START,
    hue: cleanHue(person.hue) ?? hueFor(person.id, index),
    respawnAt: null,
    boosting: false,
    shieldUntil: now + SHIELD_MS,
  };
}

function seedFoods(n = FOOD_COUNT): Food[] {
  return Array.from({ length: n }, () => {
    const p = randomPoint(4);
    return makeFood(p.x, p.y);
  });
}

function emptyWorld(mode: SnakeState["mode"] = "world"): SnakeState {
  return {
    mode,
    players: [],
    foods: seedFoods(),
    phase: "play",
    tick: 0,
    log: [{ id: uid("l"), text: "Global snake arena. Steer to twist. Hold Space to boost." }],
  };
}

export function createSnakeWorld(): SnakeState {
  return emptyWorld("world");
}

export function startSnakePractice(cpus = 2, youHue?: number): SnakeState {
  const n = Math.max(0, Math.min(6, Math.floor(cpus) || 0));
  const mine = cleanHue(youHue);
  // CPUs take the palette colours that are not close to yours, so you can always tell yourself apart.
  const pool = SNAKE_COLORS.map((c) => c.hue).filter((h) => mine == null || hueGap(h, mine) >= 40);
  const people = [
    { id: "you", name: "YOU", human: true, hue: mine },
    ...Array.from({ length: n }, (_, i) => ({
      id: i === 0 ? "cpu" : `cpu-${i + 1}`,
      name: i === 0 ? "CPU" : `CPU ${i + 1}`,
      human: false,
      hue: pool.length ? pool[i % pool.length] : undefined,
    })),
  ];
  const state = emptyWorld("practice");
  state.players = people.map((p, i) => spawnPlayer(p, i));
  state.log = [{ id: uid("l"), text: "Practice arena. Same physics as the global map." }];
  return state;
}

/** @deprecated table lobby — maps to empty world for old callers */
export function startSnakeLobby(_people: Array<{ id: string; name: string; human?: boolean }>): SnakeState {
  return createSnakeWorld();
}

/** @deprecated */
export function startSnakeDuel(
  a: { id: string; name: string; human?: boolean },
  b: { id: string; name: string; human?: boolean },
): SnakeState {
  const state = createSnakeWorld();
  state.mode = "practice";
  state.players = [spawnPlayer(a, 0), spawnPlayer(b, 1)];
  return state;
}

/** @deprecated countdown no longer used */
export function finishCountdown(state: SnakeState): SnakeState {
  return { ...state, phase: "play" };
}

export function joinSnake(
  state: SnakeState,
  person: { id: string; name: string; human?: boolean; hue?: number },
): SnakeState {
  const id = String(person.id);
  const hue = cleanHue(person.hue);
  const existing = state.players.find((p) => String(p.id) === id);
  const buddy = state.players.find((p) => p.alive && String(p.id) !== id);
  const anchor = buddy ? { x: buddy.x, y: buddy.y } : undefined;
  // Re-entering must actually put you back on the map. A dead snake with no respawn, or a
  // no-op "already here", left Enter world looking like it did nothing.
  if (existing) {
    if (existing.alive) {
      if (hue == null || hue === existing.hue) return { ...state, phase: "play" };
      return {
        ...state,
        phase: "play",
        players: state.players.map((p) => (p.id === id ? { ...p, hue } : p)),
      };
    }
    const revived = respawnNow(
      { ...existing, hue: hue ?? existing.hue, name: person.name || existing.name },
      Math.max(0, state.players.findIndex((p) => String(p.id) === id)),
      Date.now(),
      anchor,
    );
    return {
      ...state,
      phase: "play",
      players: state.players.map((p) => (p.id === id ? revived : p)),
    };
  }
  const player = spawnPlayer({ ...person, id, hue }, state.players.length, Date.now(), anchor);
  return {
    ...state,
    phase: "play",
    players: [...state.players, player],
    log: [...state.log, { id: uid("l"), text: `${person.name} entered the arena.` }].slice(-40),
  };
}

export function leaveSnake(state: SnakeState, playerId: string): SnakeState {
  const id = String(playerId);
  const gone = state.players.find((p) => p.id === id);
  if (!gone) return state;
  return {
    ...state,
    players: state.players.filter((p) => p.id !== id),
    log: [...state.log, { id: uid("l"), text: `${gone.name} left.` }].slice(-40),
  };
}

function aimFromDir(x: number, y: number): number | null {
  if (!x && !y) return null;
  return Math.atan2(y, x);
}

export function applySnakeAction(state: SnakeState, actorId: string, action: SnakeAction): SnakeState {
  const id = String(actorId ?? "");
  if (action.type === "join") {
    const existing = state.players.find((p) => String(p.id) === id);
    if (existing) return state;
    return joinSnake(state, { id, name: actorId, human: true });
  }
  if (action.type === "leave") return leaveSnake(state, id);
  const me = state.players.find((p) => String(p.id) === id);
  if (!me || (!me.alive && !me.respawnAt)) return state;
  // Aim and boost each have their own sequence. They used to share one, so the aim that is sent
  // every tick (higher n) made every stored boost look stale and the server snake never sped up.
  const seq = typeof action.n === "number" && Number.isFinite(action.n) ? action.n : undefined;

  if (action.type === "boost") {
    if (seq !== undefined && me.bn !== undefined && seq <= me.bn) return state;
    return {
      ...state,
      players: state.players.map((p) =>
        String(p.id) === id ? { ...p, boosting: Boolean(action.on) && p.alive, bn: seq ?? p.bn } : p,
      ),
    };
  }
  if (seq !== undefined && me.an !== undefined && seq <= me.an) return state;

  let angle: number | null = null;
  if (action.type === "aim" && Number.isFinite(action.angle)) angle = action.angle;
  else if (action.type === "dir") angle = aimFromDir(action.x, action.y);
  if (angle == null) return state;
  const cpuBoost = action.type === "aim" && typeof action.boost === "boolean" ? action.boost : undefined;
  return {
    ...state,
    players: state.players.map((p) =>
      String(p.id) === id
        ? {
            ...p,
            aim: angle!,
            an: seq ?? p.an,
            ...(cpuBoost === undefined ? {} : { boosting: cpuBoost && p.alive && p.energy > 0 }),
          }
        : p,
    ),
  };
}

function segmentHit(head: Point, path: Point[], skip: number, radius: number): boolean {
  const r2 = radius * radius;
  for (let i = skip; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((head.x - a.x) * dx + (head.y - a.y) * dy) / len2;
    t = clamp(t, 0, 1);
    const cx = a.x + dx * t;
    const cy = a.y + dy * t;
    if (dist2(head, { x: cx, y: cy }) <= r2) return true;
  }
  return false;
}

function respawnNow(p: SnakePlayer, index: number, now: number, anchor?: Point): SnakePlayer {
  const fresh = spawnPlayer({ id: p.id, name: p.name, human: p.human }, index, now, anchor);
  return { ...fresh, score: 0, energy: ENERGY_START, hue: p.hue, boosting: false, shieldUntil: now + SHIELD_MS, an: p.an, bn: p.bn };
}

/** Scatter edible remains along the dead snake's body. */
export function scatterCorpse(path: Point[], hue: number): Food[] {
  if (!path.length) return [];
  const stride = path.length > 60 ? 3 : CORPSE_STRIDE;
  const drops: Food[] = [];
  for (let i = 0; i < path.length && drops.length < CORPSE_MAX; i += stride) {
    const pt = path[i]!;
    const x = clamp(pt.x + (Math.random() - 0.5) * 1.4, FOOD_R, WORLD - FOOD_R);
    const y = clamp(pt.y + (Math.random() - 0.5) * 1.4, FOOD_R, WORLD - FOOD_R);
    drops.push({ id: uid("c"), x, y, hue, kind: candyKind() });
  }
  if (drops.length < 3) {
    for (const pt of path.slice(0, 3)) {
      drops.push({
        id: uid("c"),
        x: clamp(pt.x, FOOD_R, WORLD - FOOD_R),
        y: clamp(pt.y, FOOD_R, WORLD - FOOD_R),
        hue,
        kind: candyKind(),
      });
    }
  }
  return drops.slice(0, CORPSE_MAX);
}

function killSnake(p: SnakePlayer, now: number): { player: SnakePlayer; drops: Food[] } {
  return {
    drops: scatterCorpse(p.path, p.hue),
    player: {
      ...p,
      alive: false,
      boosting: false,
      score: 0,
      energy: 0,
      respawnAt: now + RESPAWN_MS,
      path: p.path.slice(0, 3),
      shieldUntil: null,
    },
  };
}

export function stepSnake(state: SnakeState, now = Date.now()): SnakeState {
  if (state.phase === "over" && state.mode === "world") {
    state = { ...state, phase: "play" };
  }
  let foods = state.foods.slice();
  const tick = state.tick + 1;
  const players = state.players.map((p, index) => {
    if (!p.alive) {
      if (p.respawnAt && now >= p.respawnAt) {
        const buddy = state.players.find((q) => q.alive && q.id !== p.id);
        return respawnNow(p, index, now, buddy ? { x: buddy.x, y: buddy.y } : undefined);
      }
      return { ...p, boosting: false };
    }
    let energy = p.energy;
    const boosting = Boolean(p.boosting) && canBoost(p);
    const spd = boosting ? SPEED * BOOST_MULT : SPEED;
    const angle = turnToward(p.angle, p.aim, turnRateFor({ ...p, boosting }));
    const x = p.x + Math.cos(angle) * spd;
    const y = p.y + Math.sin(angle) * spd;
    let path = [{ x, y }, ...p.path];
    const score = p.score;
    if (boosting && tick % BOOST_DRAIN_EVERY === 0) {
      energy = Math.max(0, energy - BOOST_DRAIN);
    }
    const maxPts = START_LEN + Math.floor(score * 2.2);
    if (path.length > maxPts) path = path.slice(0, maxPts);
    return { ...p, x, y, angle, path, score, energy, boosting: boosting && energy > 0 };
  });

  const next: SnakePlayer[] = players.map((p, i) => {
    if (!p.alive) return p;
    const shielded = isShielded(p, now);
    let dead = false;
    if (p.x < HEAD_R || p.y < HEAD_R || p.x > WORLD - HEAD_R || p.y > WORLD - HEAD_R) {
      if (shielded) {
        return {
          ...p,
          x: clamp(p.x, HEAD_R, WORLD - HEAD_R),
          y: clamp(p.y, HEAD_R, WORLD - HEAD_R),
        };
      }
      dead = true;
    }
    if (!dead) {
      for (let j = 0; j < players.length; j++) {
        if (j === i) continue; // self-collision does not kill
        const other = players[j]!;
        if (!other.alive) continue;
        if (isShielded(other, now) || shielded) continue;
        if (segmentHit({ x: p.x, y: p.y }, other.path, 0, HEAD_R * 0.95)) {
          dead = true;
          break;
        }
      }
    }
    if (dead) {
      const killed = killSnake(p, now);
      foods = foods.concat(killed.drops);
      return killed.player;
    }
    let score = p.score;
    let energy = p.energy;
    let path = p.path;
    const kept: Food[] = [];
    const reachR = p.human ? FOOD_PICK_HUMAN : FOOD_PICK;
    const reach2 = reachR * reachR;
    for (const f of foods) {
      if (dist2({ x: p.x, y: p.y }, f) <= reach2) {
        score += 1;
        energy = Math.min(ENERGY_MAX, energy + ENERGY_PER_FOOD);
        const tip = path[path.length - 1] ?? { x: p.x, y: p.y };
        path = [...path, { x: tip.x, y: tip.y }];
      } else kept.push(f);
    }
    foods = kept;
    return {
      ...p,
      score,
      energy,
      path,
      boosting: p.boosting && canBoost({ alive: p.alive, energy }),
    };
  });

  while (foods.length < FOOD_COUNT) {
    const pt = randomPoint(4);
    foods.push(makeFood(pt.x, pt.y));
  }
  if (foods.length > FOOD_SOFT_CAP) foods = foods.slice(foods.length - FOOD_SOFT_CAP);

  return {
    ...state,
    players: next,
    foods,
    phase: "play",
    tick,
  };
}

/** Alias used by lobby tick. */
export const stepSnakeWorld = stepSnake;

function lerpAngle(a: number, b: number, t: number) {
  return normAngle(a + normAngle(b - a) * t);
}

/**
 * Client-side bookkeeping for online play (not part of the game state):
 * - `eaten`: foods this client already ate in prediction (id -> ms). Stale server snapshots still
 *   list them for a few ticks; showing them again is the "food flashes back" bug.
 * - `peers`: latest authoritative pose of every rival — displayed poses ease toward it every frame.
 */
export type NetMemo = {
  eaten: Map<string, number>;
  peers: Map<string, SnakePlayer>;
  /** Foods the server never confirmed eating: shown again, so the renderer can fade them back in. */
  revived: Set<string>;
};

export function newNetMemo(): NetMemo {
  return { eaten: new Map(), peers: new Map(), revived: new Set() };
}

const EATEN_TTL_MS = 1800;

function shiftPlayer(p: SnakePlayer, dx: number, dy: number): SnakePlayer {
  return { ...p, x: p.x + dx, y: p.y + dy, path: p.path.map((c) => ({ x: c.x + dx, y: c.y + dy })) };
}

/**
 * Merge a server snapshot into the locally predicted world.
 * - Only YOU are predicted. Death and respawn are decided by the server alone (a locally predicted
 *   death/respawn used a different random spawn point and snapped back and forth).
 * - Your pose is never teleported; it is only eased back if it drifts far from the server.
 * - Foods always come from the server, minus the ones you already ate locally.
 * - Rivals keep their displayed pose; `smoothPeers` eases it toward the server pose each frame.
 */
export function reconcileSnake(
  server: SnakeState,
  local: SnakeState | null,
  youId?: string,
  memo?: NetMemo,
): SnakeState {
  const now = Date.now();
  if (memo) {
    memo.peers.clear();
    for (const p of server.players) if (p.id !== youId) memo.peers.set(p.id, p);
  }
  if (!local || !youId) return server;
  // A practice board must not be blended into the shared world — that fight is the
  // snake jumping back to the practice spawn after Enter world.
  if (local.mode !== server.mode) return server;
  const mine = local.players.find((p) => p.id === youId);
  const theirs = server.players.find((p) => p.id === youId);

  // --- foods
  let foods = server.foods;
  let pending = 0;
  if (memo && memo.eaten.size) {
    const live = new Set(server.foods.map((f) => f.id));
    for (const [id, t] of memo.eaten) {
      if (!live.has(id)) memo.eaten.delete(id);
      else if (now - t > EATEN_TTL_MS) {
        memo.eaten.delete(id);
        memo.revived.add(id);
      } else pending++;
    }
    if (memo.eaten.size) foods = server.foods.filter((f) => !memo.eaten.has(f.id));
  }

  // A poll that has not caught the join yet must not wipe the snake we just spawned.
  if (!theirs) {
    return {
      ...server,
      foods,
      tick: Math.max(server.tick, local.tick),
      players: mine ? [...server.players.filter((p) => p.id !== youId), mine] : server.players,
    };
  }
  if (!mine) return { ...server, foods, tick: Math.max(server.tick, local.tick) };

  // --- you
  // Death and a fresh respawn come from the server. While both copies are alive, the local
  // pose wins: the server only steps when someone polls, and snapping back to that older
  // point is the "flash back to where I was" after Enter world.
  let self: SnakePlayer;
  const newLife = Boolean(theirs.alive && !mine.alive);
  if (!theirs.alive || newLife) {
    self = { ...theirs, aim: mine.aim, boosting: Boolean(mine.boosting && theirs.alive) };
  } else {
    self = {
      ...mine,
      id: theirs.id,
      name: theirs.name,
      human: theirs.human,
      hue: theirs.hue,
      score: theirs.score + pending,
      shieldUntil: theirs.shieldUntil,
      energy: Math.abs(mine.energy - theirs.energy) > 30 ? theirs.energy : mine.energy,
      aim: mine.aim,
      boosting: mine.boosting && mine.alive,
      alive: true,
      respawnAt: null,
    };
    const dx = self.x - theirs.x;
    const dy = self.y - theirs.y;
    const along = dx * Math.cos(self.angle) + dy * Math.sin(self.angle);
    const px = dx - Math.cos(self.angle) * along;
    const py = dy - Math.sin(self.angle) * along;
    const perp = Math.hypot(px, py);
    let cdx = 0;
    let cdy = 0;
    // A small sideways drift is corrected. A large one is latency from a late aim, not a miss.
    if (perp > 0.8 && perp < 6) {
      const pull = Math.min(0.35, (perp - 0.4) / perp);
      cdx -= px * pull;
      cdy -= py * pull;
    }
    if (along < -0.8) {
      const spd = self.boosting ? SPEED * BOOST_MULT : SPEED;
      const step = Math.min(-along * 0.55, spd * 4);
      cdx += Math.cos(self.angle) * step;
      cdy += Math.sin(self.angle) * step;
    }
    if (cdx || cdy) self = shiftPlayer(self, cdx, cdy);
  }

  // --- rivals: keep the displayed pose, refresh everything else
  const prevById = new Map(local.players.map((p) => [p.id, p]));
  const players = server.players.map((p) => {
    if (p.id === youId) return self;
    const prev = prevById.get(p.id);
    if (!prev || !prev.alive || !p.alive || !prev.path.length) return p;
    if (!p.path.length) return { ...prev, name: p.name, hue: p.hue, score: p.score, alive: p.alive };
    return {
      ...p,
      x: prev.x,
      y: prev.y,
      angle: prev.angle,
      path: prev.path,
    };
  });

  return { ...server, foods, tick: Math.max(server.tick, local.tick), players };
}

/** Ease every rival's displayed pose toward its latest server pose (call once per logic step). */
export function smoothPeers(state: SnakeState, memo: NetMemo, youId: string, k = 0.42): SnakeState {
  if (!memo.peers.size) return state;
  let changed = false;
  const players = state.players.map((p) => {
    if (p.id === youId) return p;
    const t = memo.peers.get(p.id);
    if (!t || !t.alive || !p.alive || !t.path.length || !p.path.length) return p;
    const off = Math.hypot(t.x - p.x, t.y - p.y);
    if (off < 0.02 && p.path.length === t.path.length) return p;
    changed = true;
    if (off > 14) return { ...p, x: t.x, y: t.y, angle: t.angle, path: t.path };
    const path = t.path.map((tp, i) => {
      const dp = p.path[i];
      return dp ? { x: dp.x + (tp.x - dp.x) * k, y: dp.y + (tp.y - dp.y) * k } : tp;
    });
    const head = path[0]!;
    return { ...p, x: head.x, y: head.y, angle: lerpAngle(p.angle, t.angle, k), path };
  });
  return changed ? { ...state, players } : state;
}

/**
 * Online prediction: advance only your snake. Rivals, food spawns, deaths and respawns all come
 * from the server (predicting them locally caused constant pellet/peer/teleport flicker).
 */
export function stepSelfPredict(state: SnakeState, youId: string, now = Date.now(), memo?: NetMemo): SnakeState {
  const tick = state.tick + 1;
  const me = state.players.find((p) => p.id === youId);
  if (!me) return { ...state, tick };
  if (!me.alive) {
    return { ...state, tick, players: state.players.map((p) => (p.id === youId ? { ...p, boosting: false } : p)) };
  }

  let energy = me.energy;
  const boosting = Boolean(me.boosting) && canBoost(me);
  const spd = boosting ? SPEED * BOOST_MULT : SPEED;
  const angle = turnToward(me.angle, me.aim, turnRateFor({ ...me, boosting }));
  // The server decides if the wall kills you; locally just don't draw outside the arena.
  const x = clamp(me.x + Math.cos(angle) * spd, HEAD_R * 0.5, WORLD - HEAD_R * 0.5);
  const y = clamp(me.y + Math.sin(angle) * spd, HEAD_R * 0.5, WORLD - HEAD_R * 0.5);
  let path = [{ x, y }, ...me.path];
  let score = me.score;
  if (boosting && tick % BOOST_DRAIN_EVERY === 0) energy = Math.max(0, energy - BOOST_DRAIN);
  const maxPts = START_LEN + Math.floor(score * 2.2);
  if (path.length > maxPts) path = path.slice(0, maxPts);

  const kept: Food[] = [];
  const reach2 = FOOD_PICK_SURE * FOOD_PICK_SURE;
  for (const f of state.foods) {
    if (dist2({ x, y }, f) <= reach2) {
      score += 1;
      energy = Math.min(ENERGY_MAX, energy + ENERGY_PER_FOOD);
      const tip = path[path.length - 1] ?? { x, y };
      path = [...path, { x: tip.x, y: tip.y }];
      memo?.eaten.set(f.id, now);
    } else kept.push(f);
  }

  const nextMe: SnakePlayer = { ...me, x, y, angle, path, score, energy, boosting: boosting && energy > 0 };
  return {
    ...state,
    tick,
    foods: kept.length === state.foods.length ? state.foods : kept,
    players: state.players.map((p) => (p.id === youId ? nextMe : p)),
  };
}

/** Rivals / food further than this from you are not sent (wide windows can show ~100 units). */
export const VIEW_CULL = 100;
const r2d = (n: number) => Math.round(n * 100) / 100;

export function viewSnake(state: SnakeState, viewerId: string): SnakeState {
  const vid = String(viewerId ?? "");
  const me = state.players.find((p) => String(p.id) === vid);
  const focus = me ? { x: me.x, y: me.y } : { x: WORLD / 2, y: WORLD / 2 };
  const r2 = VIEW_CULL * VIEW_CULL;
  return {
    ...state,
    foods: state.foods
      .filter((f) => dist2(f, focus) <= r2)
      .map((f) => (f.hue == null ? { id: f.id, x: r2d(f.x), y: r2d(f.y) } : { id: f.id, x: r2d(f.x), y: r2d(f.y), hue: f.hue })),
    players: state.players.map((p) => {
      if (String(p.id) === vid) return p;
      if (dist2({ x: p.x, y: p.y }, focus) > r2 && !p.path.some((c) => dist2(c, focus) <= r2)) {
        return { ...p, path: [], aim: p.angle };
      }
      return { ...p, aim: p.angle, x: r2d(p.x), y: r2d(p.y), path: p.path.map((c) => ({ x: r2d(c.x), y: r2d(c.y) })) };
    }),
  };
}
// ---------------------------------------------------------------------------
// CPU brain. Goals: (1) never fly into a wall/body, (2) always be heading for *something*
// (food, else a roaming waypoint) so a bot can't hover/spin in place, (3) stay cheap — it runs
// for every CPU on the client render thread.
// ---------------------------------------------------------------------------
const AI_LOOK = 26;
const AI_HARD_BODY = HEAD_R * 2.05;
const AI_SOFT_BODY = 8;
const AI_WALL_SOFT = 7;
const AI_SCAN = 46;

/**
 * What a CPU is doing right now. "grow" is the default (eat, stay safe). A bot only turns
 * predator after it has some body, for a few seconds, then goes back to eating — so fights
 * happen between developed snakes instead of everyone suiciding at spawn.
 */
export type AiMode = "grow" | "hunt" | "flee";

type AiMemory = {
  tick: number;
  foodId: string | null;
  bad: Map<string, number>;
  wander: Point | null;
  wanderUntil: number;
  samples: Array<{ tick: number; x: number; y: number }>;
  lastAim: number;
  lastBoost: boolean;
  mode: AiMode;
  preyId: string | null;
  modeUntil: number;
  nextHuntCheck: number;
  /** Which side of the prey's nose we are currently weaving across (+1 / -1). */
  side: number;
  sideUntil: number;
  /** 0.3 (shy) .. 0.9 (bloodthirsty), fixed per bot. */
  aggr: number;
};

const aiMemory = new Map<string, AiMemory>();

function aiAggression(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 0.3 + (((h >>> 0) % 1000) / 1000) * 0.6;
}

function aiMem(id: string, tick: number): AiMemory {
  let m = aiMemory.get(id);
  if (!m || tick < m.tick - 5) {
    m = {
      tick,
      foodId: null,
      bad: new Map(),
      wander: null,
      wanderUntil: 0,
      samples: [],
      lastAim: 0,
      lastBoost: false,
      mode: "grow",
      preyId: null,
      modeUntil: 0,
      // Stagger so a room of fresh bots doesn't all turn on each other on the same tick.
      nextHuntCheck: tick + 120 + Math.floor(Math.random() * 120),
      side: Math.random() < 0.5 ? 1 : -1,
      sideUntil: 0,
      aggr: aiAggression(id),
    };
    aiMemory.set(id, m);
  }
  m.tick = tick;
  return m;
}

/** Debug/test hook: what is this CPU doing? */
export function snakeAiMode(id: string): { mode: AiMode; preyId: string | null; aggr: number } | null {
  const m = aiMemory.get(id);
  return m ? { mode: m.mode, preyId: m.preyId, aggr: m.aggr } : null;
}

/** Test hook: forget every CPU's memory (new match / new seed). */
export function resetSnakeAi() {
  aiMemory.clear();
}

type AiObstacles = {
  /** Body samples (stride 2) of nearby rivals. */
  bodies: Point[];
  /** Rival heads with their heading so we can predict where they'll be. */
  heads: Array<{ x: number; y: number; dx: number; dy: number }>;
};

function gatherObstacles(state: SnakeState, me: SnakePlayer): AiObstacles {
  const bodies: Point[] = [];
  const heads: AiObstacles["heads"] = [];
  const r2 = (AI_SCAN + 30) * (AI_SCAN + 30);
  for (const p of state.players) {
    if (p.id === me.id || !p.alive) continue;
    if (dist2(p, me) > r2) continue;
    heads.push({ x: p.x, y: p.y, dx: Math.cos(p.angle), dy: Math.sin(p.angle) });
    for (let i = 0; i < p.path.length; i += 2) {
      const c = p.path[i]!;
      if (dist2(c, me) <= r2) bodies.push(c);
    }
  }
  return { bodies, heads };
}

function foodRisk(f: Food, obs: AiObstacles): number {
  let risk = 0;
  for (const h of obs.heads) {
    const d2 = dist2(f, h);
    if (d2 < 10 * 10) risk += (10 - Math.sqrt(d2)) * 3;
  }
  for (const b of obs.bodies) {
    const d2 = dist2(f, b);
    if (d2 < 4.5 * 4.5) {
      risk += 12;
      break;
    }
  }
  const edge = Math.min(f.x, f.y, WORLD - f.x, WORLD - f.y);
  if (edge < 3) risk += (3 - edge) * 2;
  return risk;
}

function pickTarget(me: SnakePlayer, state: SnakeState, obs: AiObstacles, mem: AiMemory): Point | null {
  if (mem.wander && mem.wanderUntil > state.tick) {
    if (dist2(me, mem.wander) < 7 * 7) {
      mem.wander = null;
      mem.wanderUntil = 0;
    } else return mem.wander;
  }
  let best: Food | null = null;
  let bestCost = Infinity;
  for (const f of state.foods) {
    const badUntil = mem.bad.get(f.id);
    if (badUntil != null && badUntil > state.tick) continue;
    const d = Math.sqrt(dist2(me, f));
    const diff = Math.abs(normAngle(Math.atan2(f.y - me.y, f.x - me.x) - me.angle));
    let cost = d + diff * 5 + foodRisk(f, obs);
    if (f.id === mem.foodId) cost -= 9; // stick with the current target
    if (f.id.startsWith("c-")) cost -= 8; // a dead snake's remains: big, fast growth
    if (cost < bestCost) {
      bestCost = cost;
      best = f;
    }
  }
  mem.foodId = best ? best.id : null;
  return best ? { x: best.x, y: best.y } : null;
}

function nearbyFoods(state: SnakeState, me: SnakePlayer): Food[] {
  const out: Food[] = [];
  const r2 = AI_SCAN * AI_SCAN;
  for (const f of state.foods) if (dist2(f, me) <= r2) out.push(f);
  return out;
}

function scoreAiHeading(
  me: SnakePlayer,
  aim: number,
  obs: AiObstacles,
  foods: Food[],
  target: Point | null,
  turn: number,
  targetWeight = 1.3,
): number {
  let x = me.x;
  let y = me.y;
  let angle = me.angle;
  let score = 0;
  const pick2 = (HEAD_R + FOOD_R) * (HEAD_R + FOOD_R);
  const hard2 = AI_HARD_BODY * AI_HARD_BODY;
  const soft2 = AI_SOFT_BODY * AI_SOFT_BODY;
  let taken: Set<string> | null = null;
  for (let step = 0; step < AI_LOOK; step++) {
    angle = turnToward(angle, aim, turn);
    x += Math.cos(angle) * SPEED;
    y += Math.sin(angle) * SPEED;

    const edge = Math.min(x, y, WORLD - x, WORLD - y);
    if (edge < HEAD_R + 0.4) return -1e6 + step * 1000 + score; // later crash is less awful
    if (edge < AI_WALL_SOFT) score -= (AI_WALL_SOFT - edge) * (AI_WALL_SOFT - edge) * 0.9;

    for (const b of obs.bodies) {
      const dx = x - b.x;
      const dy = y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < hard2) return -1e6 + step * 1000 + score;
      if (d2 < soft2) score -= AI_SOFT_BODY - Math.sqrt(d2);
    }
    if (step < 12) {
      for (const h of obs.heads) {
        const hx = h.x + h.dx * SPEED * step;
        const hy = h.y + h.dy * SPEED * step;
        const dx = x - hx;
        const dy = y - hy;
        const d2 = dx * dx + dy * dy;
        if (d2 < hard2 * 1.6) return -1e6 + step * 1000 + score;
        if (d2 < soft2 * 1.5) score -= (AI_SOFT_BODY * 1.2 - Math.sqrt(d2)) * 2;
      }
    }

    for (const f of foods) {
      const dx = x - f.x;
      const dy = y - f.y;
      if (dx * dx + dy * dy <= pick2) {
        if (!taken) taken = new Set();
        if (taken.has(f.id)) continue;
        taken.add(f.id);
        score += 14 - step * 0.2;
      }
    }
  }
  if (target) score -= Math.hypot(x - target.x, y - target.y) * targetWeight;
  return score;
}

function clampInWorld(p: Point, pad = 5): Point {
  return { x: clamp(p.x, pad, WORLD - pad), y: clamp(p.y, pad, WORLD - pad) };
}

/** Rival snakes a CPU may reason about (alive, not spawn-shielded). */
function liveRivals(state: SnakeState, me: SnakePlayer, now: number): SnakePlayer[] {
  return state.players.filter((p) => p.id !== me.id && p.alive && !isShielded(p, now));
}

/** A bigger snake bearing down on us: run (and boost if we can). */
function findThreat(me: SnakePlayer, rivals: SnakePlayer[], aggr: number): SnakePlayer | null {
  let best: SnakePlayer | null = null;
  let bestD = Infinity;
  const margin = 2 + (1 - aggr) * 3;
  for (const r of rivals) {
    if (r.score <= me.score + margin) continue;
    const d = Math.sqrt(dist2(r, me));
    if (d > 17 || d >= bestD) continue;
    // Only counts if its nose points roughly at us.
    const toMe = Math.atan2(me.y - r.y, me.x - r.x);
    if (Math.abs(normAngle(toMe - r.angle)) > 1.1) continue;
    best = r;
    bestD = d;
  }
  return best;
}

function pickPrey(me: SnakePlayer, rivals: SnakePlayer[], aggr: number): SnakePlayer | null {
  const reach = 14 + 38 * aggr;
  let best: SnakePlayer | null = null;
  let bestCost = Infinity;
  for (const r of rivals) {
    if (r.score > me.score + 3) continue; // never bully something clearly bigger
    const d = Math.sqrt(dist2(r, me));
    if (d > reach) continue;
    // Bots like fighting each other; people get left a bit more alone.
    const cost = d + (r.human ? 16 : 0) + Math.max(0, r.score - me.score) * 2;
    if (cost < bestCost) {
      bestCost = cost;
      best = r;
    }
  }
  return best;
}

/**
 * Where to steer to kill `prey`. A snake only dies by hitting someone's body, so we don't ram the
 * head: we aim *ahead* of its nose to lay our body across its path (cut-off), weaving from side to
 * side once close so the gap in front of it gets boxed in (encircle).
 */
function huntTarget(me: SnakePlayer, prey: SnakePlayer, mem: AiMemory, tick: number): Point {
  const d = Math.sqrt(dist2(me, prey));
  const dx = Math.cos(prey.angle);
  const dy = Math.sin(prey.angle);
  let lead = clamp(d * 0.75, 6, 20);
  if (prey.boosting) lead *= 1.3;
  let tx = prey.x + dx * lead;
  let ty = prey.y + dy * lead;
  if (d < 15) {
    if (tick >= mem.sideUntil) {
      mem.side = -mem.side;
      mem.sideUntil = tick + 30 + Math.floor(Math.random() * 25);
    }
    tx += -dy * mem.side * 5.5;
    ty += dx * mem.side * 5.5;
  }
  return clampInWorld({ x: tx, y: ty }, 6);
}

function updateAiMode(me: SnakePlayer, state: SnakeState, mem: AiMemory, now: number): Point | null {
  const rivals = liveRivals(state, me, now);
  const tick = state.tick;

  const threat = findThreat(me, rivals, mem.aggr);
  if (threat) {
    mem.mode = "flee";
    mem.preyId = threat.id;
    mem.modeUntil = tick + 36;
  } else if (mem.mode === "flee" && tick >= mem.modeUntil) {
    mem.mode = "grow";
    mem.preyId = null;
  }

  if (mem.mode === "hunt") {
    const prey = rivals.find((r) => r.id === mem.preyId);
    const gone = !prey || tick >= mem.modeUntil || Math.sqrt(dist2(me, prey)) > 62 || prey.score > me.score + 5;
    if (gone) {
      mem.mode = "grow";
      mem.preyId = null;
      // Go back to developing for a while before the next fight.
      mem.nextHuntCheck = tick + 70 + Math.floor((1 - mem.aggr) * 160) + Math.floor(Math.random() * 60);
    }
  }

  // Only a bot with a real body goes hunting — everyone develops first.
  const developed = me.score >= 3 + (1 - mem.aggr) * 6;
  if (mem.mode === "grow" && developed && tick >= mem.nextHuntCheck) {
    mem.nextHuntCheck = tick + 40;
    const prey = pickPrey(me, rivals, mem.aggr);
    if (prey && Math.random() < 0.3 + mem.aggr * 0.55) {
      mem.mode = "hunt";
      mem.preyId = prey.id;
      mem.modeUntil = tick + 90 + Math.floor(mem.aggr * 140);
      mem.sideUntil = 0;
    }
  }

  if (mem.mode === "hunt") {
    const prey = rivals.find((r) => r.id === mem.preyId);
    if (prey) return huntTarget(me, prey, mem, tick);
  }
  if (mem.mode === "flee") {
    const t = rivals.find((r) => r.id === mem.preyId);
    if (t) {
      const away = Math.atan2(me.y - t.y, me.x - t.x);
      return clampInWorld({ x: me.x + Math.cos(away) * 24, y: me.y + Math.sin(away) * 24 }, 10);
    }
  }
  return null;
}

export function aiSnake(state: SnakeState, cpuId: string): SnakeAction {
  const me = state.players.find((p) => p.id === cpuId);
  if (!me || !me.alive) return { type: "aim", angle: 0 };
  const mem = aiMem(cpuId, state.tick);

  // Re-plan every other tick (staggered per bot) — the heading only changes a little per tick anyway.
  let salt = 0;
  for (let i = 0; i < cpuId.length; i++) salt += cpuId.charCodeAt(i);
  if ((state.tick + salt) % 2 !== 0 && mem.samples.length) {
    return { type: "aim", angle: mem.lastAim, boost: mem.lastBoost };
  }

  // Hover / spin detector: if we've barely travelled in ~4s, drop the current food and roam elsewhere.
  const last = mem.samples[mem.samples.length - 1];
  if (!last || state.tick - last.tick >= 20) {
    mem.samples.push({ tick: state.tick, x: me.x, y: me.y });
    if (mem.samples.length > 6) mem.samples.shift();
    if (mem.samples.length >= 5) {
      const first = mem.samples[0]!;
      if (Math.hypot(me.x - first.x, me.y - first.y) < 11) {
        if (mem.foodId) mem.bad.set(mem.foodId, state.tick + 240);
        const pad = 26;
        mem.wander = {
          x: pad + Math.random() * (WORLD - pad * 2),
          y: pad + Math.random() * (WORLD - pad * 2),
        };
        mem.wanderUntil = state.tick + 150;
        mem.foodId = null;
        mem.samples = [];
      }
    }
  }
  if (mem.bad.size > 40) {
    for (const [k, v] of mem.bad) if (v <= state.tick) mem.bad.delete(k);
  }

  const obs = gatherObstacles(state, me);
  const foods = nearbyFoods(state, me);
  // Predator / prey logic first; otherwise fall back to eating (develop).
  const combatTarget = updateAiMode(me, state, mem, Date.now());
  const foodTarget = pickTarget(me, state, obs, mem);
  const target = combatTarget ?? foodTarget ?? { x: WORLD / 2, y: WORLD / 2 };
  // While fighting the goal outweighs a stray candy; while growing, food wins.
  const targetWeight = combatTarget ? (mem.mode === "flee" ? 2.2 : 2.0) : 1.3;
  const turn = turnRateFor(me);

  const candidates: number[] = [];
  for (let k = 0; k < 24; k++) candidates.push(normAngle(k * (Math.PI / 12)));
  for (let k = -3; k <= 3; k++) candidates.push(normAngle(me.angle + k * 0.12));
  candidates.push(Math.atan2(target.y - me.y, target.x - me.x));
  candidates.push(Math.atan2(WORLD / 2 - me.y, WORLD / 2 - me.x));

  let bestAngle = me.angle;
  let bestScore = -Infinity;
  for (const aim of candidates) {
    let s = scoreAiHeading(me, aim, obs, foods, target, turn, targetWeight);
    // Tiny hysteresis so near-equal headings don't dither.
    s -= Math.abs(normAngle(aim - me.angle)) * 0.4;
    if (s > bestScore) {
      bestScore = s;
      bestAngle = aim;
    }
  }

  // Sprint only with a purpose: to get ahead of prey, or to get away. Otherwise save the energy.
  let boost = false;
  if (combatTarget && bestScore > -1e5) {
    const gap = Math.hypot(combatTarget.x - me.x, combatTarget.y - me.y);
    if (mem.mode === "hunt") boost = me.energy > 38 && gap > 9;
    else if (mem.mode === "flee") boost = me.energy > 22;
  }
  mem.lastAim = bestAngle;
  mem.lastBoost = boost;
  return { type: "aim", angle: bestAngle, boost };
}
/** Camera top-left for a discrete cell UI (compat). */
export function cameraOrigin(focus: Point, view = VIEW_RADIUS): { ox: number; oy: number } {
  const ox = clamp(focus.x - view / 2, 0, Math.max(0, WORLD - view));
  const oy = clamp(focus.y - view / 2, 0, Math.max(0, WORLD - view));
  return { ox, oy };
}

// Compat exports for old constants referenced elsewhere
export const COLS = WORLD;
export const ROWS = WORLD;
export const VIEW_COLS = Math.floor(VIEW_RADIUS);
export const VIEW_ROWS = Math.floor(VIEW_RADIUS);
export const COUNTDOWN_MS = 0;
export const GOAL = 999;
