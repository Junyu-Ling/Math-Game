import { uid } from "../../lib/shuffle";
import { computeGomokuMove } from "./ai";

export const SIZE = 15;
export const NIGIRI_REVEAL_MS = 2400;
/** @deprecated Use NIGIRI_REVEAL_MS — kept so older lobby timers still resolve. */
export const RPS_REVEAL_MS = NIGIRI_REVEAL_MS;
export const GRAB_MIN = 1;
export const GRAB_MAX = 36;

export type Stone = 0 | 1 | 2; // 0 empty, 1 black, 2 white
export type Parity = "odd" | "even";
export type NigiriReveal = { count: number; guess: Parity; odd: boolean; correct: boolean };

/** Black fouls: double live three, double live four, or overline (6+). */
export type FoulKind = "double-three" | "double-four" | "overline";

export type GPlayer = {
  id: string;
  name: string;
  human: boolean;
  /** Set after nigiri — chooser picks black or white. */
  stone: 1 | 2 | null;
};

export type GState = {
  board: Stone[][];
  players: GPlayer[];
  turn: number;
  phase: "lobby" | "nigiri" | "pick" | "play" | "over";
  grabberId: string | null;
  guesserId: string | null;
  grabCount: number | null;
  guessParity: Parity | null;
  nigiriReveal: NigiriReveal | null;
  chooserId: string | null;
  winnerId: string | null;
  /** Present when Black lost by a foul. */
  foul: { kind: FoulKind; r: number; c: number } | null;
  /** Five stones that made the win (for the red line). */
  winLine: Array<{ r: number; c: number }> | null;
  last: { r: number; c: number } | null;
  log: Array<{ id: string; text: string }>;
};

export type GAction =
  | { type: "start" }
  | { type: "ready" }
  | { type: "grab"; count: number }
  | { type: "guess"; parity: Parity }
  | { type: "pick"; stone: 1 | 2 }
  | { type: "place"; r: number; c: number };

const DIRS: Array<[number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

const FOUL_LABEL: Record<FoulKind, string> = {
  "double-three": "double live three",
  "double-four": "double live four",
  overline: "overline",
};

export function foulLabel(kind: FoulKind): string {
  return FOUL_LABEL[kind];
}

function emptyBoard(): Stone[][] {
  return Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => 0 as Stone));
}

function inBoard(r: number, c: number) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

function seat(p: { id: string; name: string; human?: boolean }): GPlayer {
  return { id: p.id, name: p.name, human: p.human !== false, stone: null };
}

function emptyNigiri() {
  return {
    grabberId: null as string | null,
    guesserId: null as string | null,
    grabCount: null as number | null,
    guessParity: null as Parity | null,
    nigiriReveal: null as NigiriReveal | null,
    chooserId: null as string | null,
  };
}

export function startGomokuLobby(people: Array<{ id: string; name: string; human?: boolean }>): GState {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    players,
    turn: 0,
    phase: "lobby",
    ...emptyNigiri(),
    winnerId: null,
    foul: null,
    winLine: null,
    last: null,
    log: [
      {
        id: uid("l"),
        text: `Table ${players.length}/2. Open table, add a CPU or invite, then start. Nigiri: one player grabs white stones, the other guesses odd or even.`,
      },
    ],
  };
}

export function startGomokuDuel(
  a: { id: string; name: string; human?: boolean },
  b: { id: string; name: string; human?: boolean },
): GState {
  return beginGomokuMatch([a, b]);
}

/** Local guest practice — no lobby / Open table. */
export function startGomokuPractice(): GState {
  return startGomokuDuel({ id: "you", name: "YOU" }, { id: "cpu", name: "CPU", human: false });
}

function beginGomokuMatch(people: Array<{ id: string; name: string; human?: boolean }>): GState {
  const players = people.slice(0, 2).map(seat);
  const grabAt = Math.random() < 0.5 ? 0 : 1;
  const grabber = players[grabAt]!;
  const guesser = players[1 - grabAt]!;
  return {
    board: emptyBoard(),
    players,
    turn: 0,
    phase: "nigiri",
    grabberId: grabber.id,
    guesserId: guesser.id,
    grabCount: null,
    guessParity: null,
    nigiriReveal: null,
    chooserId: null,
    winnerId: null,
    foul: null,
    winLine: null,
    last: null,
    log: [
      {
        id: uid("l"),
        text: `${grabber.name} grabs a handful of white stones. ${guesser.name} guesses odd or even. Correct guess: guesser picks black or white. Miss: grabber picks.`,
      },
    ],
  };
}

function assignBlack(state: GState, blackId: string, note: string): GState {
  const want = String(blackId);
  const players = state.players.map((p) => ({
    ...p,
    stone: (String(p.id) === want ? 1 : 2) as 1 | 2,
  }));
  const turn = players.findIndex((p) => String(p.id) === want);
  const black = players.find((p) => p.id === blackId);
  const white = players.find((p) => p.id !== blackId);
  return {
    ...state,
    players,
    turn: turn < 0 ? 0 : turn,
    phase: "play",
    chooserId: null,
    log: [
      ...state.log,
      { id: uid("l"), text: note },
      {
        id: uid("l"),
        text: `${black?.name || "Black"} plays black · ${white?.name || "White"} plays white. Black to move.`,
      },
    ],
  };
}

export function finishGomokuNigiri(state: GState): GState {
  state = normalizeGomoku(state);
  if (!state.nigiriReveal || !state.chooserId) return state;
  if (state.phase !== "nigiri") return state;
  return { ...state, phase: "pick" };
}

/** @deprecated nigiri replaced RPS. */
export function finishGomokuRps(state: GState): GState {
  return finishGomokuNigiri(state);
}

/** Fill fields missing from older persisted rooms. */
export function normalizeGomoku(state: GState): GState {
  if (!state) return state;
  const players = (state.players || []).map((p) => ({
    ...p,
    stone: p.stone === 1 || p.stone === 2 ? p.stone : null,
  }));
  const hasColors = players.every((p) => p.stone === 1 || p.stone === 2);
  let phase = state.phase as GState["phase"] | "rps";
  if (phase === "rps") phase = hasColors ? "play" : "nigiri";
  if (phase !== "lobby" && phase !== "nigiri" && phase !== "pick" && phase !== "play" && phase !== "over") {
    phase = hasColors ? "play" : "nigiri";
  } else if (phase === "play" && !hasColors) {
    phase = state.chooserId ? "pick" : "nigiri";
  }
  let grabberId = state.grabberId || null;
  let guesserId = state.guesserId || null;
  if (phase === "nigiri" && players.length >= 2 && (!grabberId || !guesserId)) {
    grabberId = players[0]!.id;
    guesserId = players[1]!.id;
  }
  return {
    ...state,
    players,
    phase,
    grabberId,
    guesserId,
    grabCount: Number.isFinite(state.grabCount) ? Number(state.grabCount) : null,
    guessParity: state.guessParity === "odd" || state.guessParity === "even" ? state.guessParity : null,
    nigiriReveal: state.nigiriReveal ?? null,
    chooserId: state.chooserId || null,
    foul: state.foul ?? null,
    winLine: state.winLine ?? null,
    last: state.last ?? null,
    winnerId: state.winnerId ?? null,
    board: state.board || emptyBoard(),
    log: state.log || [],
    turn: Number.isFinite(state.turn) ? state.turn : 0,
  };
}

function clampGrab(n: number) {
  const x = Math.floor(Number(n));
  if (!Number.isFinite(x)) return GRAB_MIN;
  return Math.max(GRAB_MIN, Math.min(GRAB_MAX, x));
}

function sameSeat(a: string | null | undefined, b: string | null | undefined) {
  return a != null && b != null && String(a) === String(b);
}

function playGrab(state: GState, actorId: string, count: number): GState {
  if (state.phase !== "nigiri" || state.nigiriReveal || state.grabCount != null) return state;
  if (!sameSeat(actorId, state.grabberId)) return state;
  const me = state.players.find((p) => sameSeat(p.id, actorId));
  if (!me) return state;
  const n = clampGrab(count);
  return {
    ...state,
    grabCount: n,
    log: [...state.log, { id: uid("l"), text: `${me.name} held ${n} white stone${n === 1 ? "" : "s"}. Guess odd or even.` }],
  };
}

function playGuess(state: GState, actorId: string, parity: Parity): GState {
  if (state.phase !== "nigiri" || state.nigiriReveal || state.grabCount == null || state.grabCount < 0) return state;
  if (!sameSeat(actorId, state.guesserId)) return state;
  if (parity !== "odd" && parity !== "even") return state;
  const count = state.grabCount;
  const odd = count % 2 === 1;
  const correct = (parity === "odd") === odd;
  const chooserId = correct ? String(state.guesserId) : String(state.grabberId);
  const chooser = state.players.find((p) => sameSeat(p.id, chooserId));
  return {
    ...state,
    guessParity: parity,
    nigiriReveal: { count, guess: parity, odd, correct },
    chooserId,
    phase: "pick",
    log: [
      ...state.log,
      {
        id: uid("l"),
        text: `${count} white stone${count === 1 ? "" : "s"} — ${odd ? "odd" : "even"}. ${
          correct ? `${chooser?.name || "Guesser"} guessed right` : `${chooser?.name || "Grabber"} keeps the choice`
        } and picks black or white.`,
      },
    ],
  };
}

function playPick(state: GState, actorId: string, stone: 1 | 2): GState {
  if (state.phase !== "pick") return state;
  if (!sameSeat(actorId, state.chooserId)) return state;
  if (stone !== 1 && stone !== 2) return state;
  const me = state.players.find((p) => sameSeat(p.id, actorId));
  const blackId = stone === 1 ? String(actorId) : state.players.find((p) => !sameSeat(p.id, actorId))?.id;
  if (!blackId) return state;
  return assignBlack(state, String(blackId), `${me?.name || "Chooser"} takes ${stone === 1 ? "black" : "white"}.`);
}

function lineLen(board: Stone[][], r: number, c: number, dr: number, dc: number, stone: Stone) {
  let n = 0;
  let rr = r + dr;
  let cc = c + dc;
  while (inBoard(rr, cc) && board[rr]![cc] === stone) {
    n += 1;
    rr += dr;
    cc += dc;
  }
  return n;
}

function axisLen(board: Stone[][], r: number, c: number, dr: number, dc: number, stone: Stone) {
  return 1 + lineLen(board, r, c, dr, dc, stone) + lineLen(board, r, c, -dr, -dc, stone);
}

export function winsAt(board: Stone[][], r: number, c: number): boolean {
  return Boolean(winLineAt(board, r, c));
}

/** Five consecutive stones that complete a win at (r,c), or null. */
export function winLineAt(board: Stone[][], r: number, c: number): Array<{ r: number; c: number }> | null {
  const stone = board[r]![c]!;
  if (!stone) return null;
  for (const [dr, dc] of DIRS) {
    const n = axisLen(board, r, c, dr, dc, stone);
    const win = stone === 1 ? n === 5 : n >= 5;
    if (!win) continue;
    let sr = r;
    let sc = c;
    while (inBoard(sr - dr, sc - dc) && board[sr - dr]![sc - dc] === stone) {
      sr -= dr;
      sc -= dc;
    }
    const run: Array<{ r: number; c: number }> = [];
    let rr = sr;
    let cc = sc;
    while (inBoard(rr, cc) && board[rr]![cc] === stone) {
      run.push({ r: rr, c: cc });
      rr += dr;
      cc += dc;
    }
    if (run.length < 5) continue;
    const hit = run.findIndex((p) => p.r === r && p.c === c);
    const start = Math.max(0, Math.min(hit - 2, run.length - 5));
    return run.slice(start, start + 5);
  }
  return null;
}

function isOverline(board: Stone[][], r: number, c: number): boolean {
  const stone = board[r]![c]!;
  if (stone !== 1) return false;
  return DIRS.some(([dr, dc]) => axisLen(board, r, c, dr, dc, stone) >= 6);
}

function fivePointsOnAxis(
  board: Stone[][],
  r: number,
  c: number,
  dr: number,
  dc: number,
  stone: Stone,
): number {
  let ways = 0;
  for (let i = -4; i <= 4; i++) {
    if (i === 0) continue;
    const rr = r + i * dr;
    const cc = c + i * dc;
    if (!inBoard(rr, cc) || board[rr]![cc] !== 0) continue;
    board[rr]![cc] = stone;
    const n = axisLen(board, rr, cc, dr, dc, stone);
    const hits = n === 5 && onSameSegment(board, r, c, rr, cc, dr, dc, stone);
    board[rr]![cc] = 0;
    if (hits) ways += 1;
  }
  return ways;
}

function onSameSegment(
  board: Stone[][],
  r: number,
  c: number,
  rr: number,
  cc: number,
  dr: number,
  dc: number,
  stone: Stone,
): boolean {
  let a = rr;
  let b = cc;
  while (inBoard(a - dr, b - dc) && board[a - dr]![b - dc] === stone) {
    a -= dr;
    b -= dc;
  }
  let len = 0;
  let found = false;
  let tr = a;
  let tc = b;
  while (inBoard(tr, tc) && board[tr]![tc] === stone) {
    if (tr === r && tc === c) found = true;
    len += 1;
    tr += dr;
    tc += dc;
  }
  return found && len === 5;
}

/**
 * Live four (活四): unbroken four with two ways to make exactly five.
 * A rush four (冲四) has only one way, because the other end is blocked by
 * the opponent, the edge, an own stone, or would be overline (6+).
 * Broken shapes (e.g. ●●_●●) are rush fours, not live fours.
 */
function isStraightFourOnAxis(
  board: Stone[][],
  r: number,
  c: number,
  dr: number,
  dc: number,
  stone: Stone,
): boolean {
  return axisLen(board, r, c, dr, dc, stone) === 4 && fivePointsOnAxis(board, r, c, dr, dc, stone) >= 2;
}

/** Any four that can add one stone to make five (rush four or live four). */
function isFourOnAxis(
  board: Stone[][],
  r: number,
  c: number,
  dr: number,
  dc: number,
  stone: Stone,
): boolean {
  return fivePointsOnAxis(board, r, c, dr, dc, stone) >= 1;
}

/** Live fours only. Two rush fours are not a double-four foul. */
function countLiveFours(board: Stone[][], r: number, c: number, stone: Stone): number {
  let n = 0;
  for (const [dr, dc] of DIRS) {
    if (isStraightFourOnAxis(board, r, c, dr, dc, stone)) n += 1;
  }
  return n;
}

/**
 * Live three (活三), including a jump three (跳活三, e.g. ●●_●).
 * Counts only when one empty cell on this axis, filled by this stone's line,
 * becomes an unbroken live four. If every such cell makes only a rush four,
 * or cannot be played (overline, double live four, double live three), it is not live.
 */
function isThreeOnAxis(
  board: Stone[][],
  r: number,
  c: number,
  dr: number,
  dc: number,
  stone: Stone,
  depth: number,
): boolean {
  if (isFourOnAxis(board, r, c, dr, dc, stone)) return false;
  for (let i = -5; i <= 5; i++) {
    if (i === 0) continue;
    const rr = r + i * dr;
    const cc = c + i * dc;
    if (!inBoard(rr, cc) || board[rr]![cc] !== 0) continue;
    board[rr]![cc] = stone;
    const becameLiveFour = isStraightFourOnAxis(board, r, c, dr, dc, stone);
    let illegalMake = false;
    if (becameLiveFour && stone === 1) {
      if (isOverline(board, rr, cc) || countLiveFours(board, rr, cc, 1) >= 2) illegalMake = true;
      else if (depth < 4 && countThrees(board, rr, cc, 1, depth + 1) >= 2) illegalMake = true;
    }
    board[rr]![cc] = 0;
    if (becameLiveFour && !illegalMake) return true;
  }
  return false;
}

function countThrees(board: Stone[][], r: number, c: number, stone: Stone, depth = 0): number {
  let n = 0;
  for (const [dr, dc] of DIRS) {
    if (isThreeOnAxis(board, r, c, dr, dc, stone, depth)) n += 1;
  }
  return n;
}

/**
 * Black fouls after the stone is on the board at (r,c):
 * overline (6+), double live four, double live three.
 * Exact five wins and beats any foul. White is never fouled here.
 */
export function blackFoulAt(board: Stone[][], r: number, c: number): FoulKind | null {
  if (board[r]![c] !== 1) return null;
  if (winsAt(board, r, c)) return null;
  if (isOverline(board, r, c)) return "overline";
  if (countLiveFours(board, r, c, 1) >= 2) return "double-four";
  if (countThrees(board, r, c, 1) >= 2) return "double-three";
  return null;
}

export function applyGomokuAction(state: GState, actorId: string, action: GAction): GState {
  state = normalizeGomoku(state);
  if (state.phase === "over") return state;

  if (state.phase === "lobby") {
    if (action.type === "start" && state.players[0]?.id === actorId && state.players.length >= 2) {
      return beginGomokuMatch(state.players);
    }
    return state;
  }

  if (state.phase === "nigiri") {
    if (action.type === "grab") return playGrab(state, actorId, action.count);
    if (action.type === "guess") return playGuess(state, actorId, action.parity);
    return state;
  }

  if (state.phase === "pick") {
    if (action.type === "pick") return playPick(state, actorId, action.stone);
    return state;
  }

  if (state.phase !== "play" || action.type !== "place") return state;
  const me = state.players[state.turn];
  if (!me || me.id !== actorId || !me.stone) return state;
  const { r, c } = action;
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE || state.board[r]![c]) return state;
  const board = state.board.map((row) => row.slice()) as Stone[][];
  board[r]![c] = me.stone;

  if (me.stone === 1) {
    const foul = blackFoulAt(board, r, c);
    if (foul) {
      const opp = state.players.find((p) => p.id !== me.id)!;
      const tip = FOUL_LABEL[foul];
      return {
        ...state,
        board,
        phase: "over",
        winnerId: opp.id,
        foul: { kind: foul, r, c },
        winLine: null,
        last: { r, c },
        log: [
          ...state.log,
          {
            id: uid("l"),
            text: `${me.name} fouls with ${tip} at (${r + 1},${c + 1}) — ${opp.name} wins.`,
          },
        ],
      };
    }
  }

  const line = winLineAt(board, r, c);
  if (line) {
    return {
      ...state,
      board,
      phase: "over",
      winnerId: me.id,
      foul: null,
      winLine: line,
      last: { r, c },
      log: [...state.log, { id: uid("l"), text: `${me.name} wins with five in a row.` }],
    };
  }
  const full = board.every((row) => row.every((cell) => cell !== 0));
  if (full) {
    return {
      ...state,
      board,
      phase: "over",
      winnerId: null,
      foul: null,
      winLine: null,
      last: { r, c },
      log: [...state.log, { id: uid("l"), text: "Draw — board full." }],
    };
  }
  return {
    ...state,
    board,
    turn: (state.turn + 1) % 2,
    foul: null,
    winLine: null,
    last: { r, c },
    log: [...state.log, { id: uid("l"), text: `${me.name} plays (${r + 1},${c + 1}).` }],
  };
}

export function viewGomoku(state: GState, viewerId: string): GState {
  const s = normalizeGomoku(state);
  const id = String(viewerId || "");
  const showCount = Boolean(
    s.nigiriReveal || s.phase === "pick" || s.phase === "play" || s.phase === "over" || id === s.grabberId,
  );
  return {
    ...s,
    grabCount: showCount ? s.grabCount : s.grabCount != null ? -1 : null,
  };
}

export function aiGomoku(state: GState): GAction {
  const s = normalizeGomoku(state);
  if (s.phase === "nigiri") {
    if (s.grabCount == null) {
      const n = GRAB_MIN + Math.floor(Math.random() * (GRAB_MAX - GRAB_MIN + 1));
      return { type: "grab", count: n };
    }
    return { type: "guess", parity: Math.random() < 0.5 ? "odd" : "even" };
  }
  if (s.phase === "pick") return { type: "pick", stone: 1 };
  return computeGomokuMove(s);
}
