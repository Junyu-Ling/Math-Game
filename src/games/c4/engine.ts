import { uid } from "../../lib/shuffle";

export const COLS = 7;
export const ROWS = 6;

export type Stone = 0 | 1 | 2;

export type C4Player = {
  id: string;
  name: string;
  human: boolean;
  stone: 1 | 2 | null;
};

export type C4State = {
  /** board[col][row], row 0 is the floor. */
  board: Stone[][];
  players: C4Player[];
  turn: number;
  phase: "lobby" | "play" | "over";
  winnerId: string | null;
  winLine: Array<{ col: number; row: number }> | null;
  last: { col: number; row: number } | null;
  log: Array<{ id: string; text: string }>;
};

export type C4Action = { type: "start" } | { type: "ready" } | { type: "drop"; col: number };

const DIRS: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

function inBoard(col: number, row: number) {
  return col >= 0 && col < COLS && row >= 0 && row < ROWS;
}

function emptyBoard(): Stone[][] {
  return Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => 0 as Stone));
}

function seat(p: { id: string; name: string; human?: boolean }, i: number): C4Player {
  return { id: p.id, name: p.name, human: p.human !== false, stone: i === 0 ? 1 : i === 1 ? 2 : null };
}

export function dropRow(board: Stone[][], col: number): number {
  if (col < 0 || col >= COLS) return -1;
  for (let row = 0; row < ROWS; row++) {
    if (!board[col]![row]) return row;
  }
  return -1;
}

function walk(board: Stone[][], col: number, row: number, dc: number, dr: number, stone: Stone) {
  const cells: Array<{ col: number; row: number }> = [];
  for (let s = -3; s <= 3; s++) {
    const nc = col + dc * s;
    const nr = row + dr * s;
    if (!inBoard(nc, nr) || board[nc]![nr] !== stone) {
      if (cells.length >= 4) return cells;
      cells.length = 0;
      continue;
    }
    cells.push({ col: nc, row: nr });
  }
  return cells.length >= 4 ? cells.slice(0, 4) : null;
}

export function winLineAt(board: Stone[][], col: number, row: number): Array<{ col: number; row: number }> | null {
  const stone = board[col]![row];
  if (!stone) return null;
  for (const [dc, dr] of DIRS) {
    const line = walk(board, col, row, dc, dr, stone);
    if (line) return line;
  }
  return null;
}

function beginMatch(people: Array<{ id: string; name: string; human?: boolean }>): C4State {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    players,
    turn: 0,
    phase: "play",
    winnerId: null,
    winLine: null,
    last: null,
    log: [{ id: uid("l"), text: `${players[0]?.name} drops first. Four in a row wins.` }],
  };
}

export function startC4Lobby(people: Array<{ id: string; name: string; human?: boolean }>): C4State {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    players,
    turn: 0,
    phase: "lobby",
    winnerId: null,
    winLine: null,
    last: null,
    log: [
      {
        id: uid("l"),
        text: `Table ${players.length}/2. Open a table, add a CPU or invite, then start.`,
      },
    ],
  };
}

export function startC4Duel(
  a: { id: string; name: string; human?: boolean },
  b: { id: string; name: string; human?: boolean },
): C4State {
  return beginMatch([a, b]);
}

export function startC4Practice(): C4State {
  return startC4Duel({ id: "you", name: "YOU" }, { id: "cpu", name: "CPU", human: false });
}

function cloneBoard(board: Stone[][]): Stone[][] {
  return board.map((col) => col.slice() as Stone[]);
}

function applyDrop(board: Stone[][], col: number, stone: Stone): { board: Stone[][]; row: number } | null {
  const row = dropRow(board, col);
  if (row < 0) return null;
  const next = cloneBoard(board);
  next[col]![row] = stone;
  return { board: next, row };
}

function actionCol(action: C4Action): number {
  if (action.type !== "drop") return -1;
  const raw = action as { type: "drop"; col?: number; x?: number };
  const col = Number.isFinite(raw.col) ? Number(raw.col) : Number(raw.x);
  return Number.isFinite(col) ? col : -1;
}

export function applyC4Action(state: C4State, actorId: string, action: C4Action): C4State {
  if (state.phase === "over") return state;
  if (state.phase === "lobby") {
    if (action.type === "start" && state.players[0]?.id === actorId && state.players.length >= 2) {
      return beginMatch(state.players);
    }
    return state;
  }
  if (state.phase !== "play" || action.type !== "drop") return state;
  const me = state.players[state.turn];
  if (!me || me.id !== actorId || !me.stone) return state;
  const col = actionCol(action);
  const placed = applyDrop(state.board, col, me.stone);
  if (!placed) return state;
  const { board, row } = placed;
  const line = winLineAt(board, col, row);
  if (line) {
    return {
      ...state,
      board,
      phase: "over",
      winnerId: me.id,
      winLine: line,
      last: { col, row },
      log: [...state.log, { id: uid("l"), text: `${me.name} connects four and wins.` }],
    };
  }
  const full = board.every((shaft) => shaft.every((cell) => cell !== 0));
  if (full) {
    return {
      ...state,
      board,
      phase: "over",
      winnerId: null,
      winLine: null,
      last: { col, row },
      log: [...state.log, { id: uid("l"), text: "Draw — the grid is full." }],
    };
  }
  return {
    ...state,
    board,
    turn: (state.turn + 1) % 2,
    last: { col, row },
    log: [...state.log, { id: uid("l"), text: `${me.name} drops in column ${col + 1}.` }],
  };
}

export function viewC4(state: C4State, _viewerId: string): C4State {
  return state;
}

const COL_ORDER = [3, 2, 4, 1, 5, 0, 6];

// ---- CPU: iterative-deepening negamax with alpha-beta, on a bitboard ------------------------
// Two 49-bit boards (7 columns x 7 rows, the 7th row is a sentinel that is never filled).
const H = ROWS + 1;
const WIN_SCORE = 1_000_000;
const bit = (col: number, row: number) => 1n << BigInt(col * H + row);

function heightsOf(board: Stone[][]) {
  const h: number[] = [];
  for (let c = 0; c < COLS; c++) {
    let r = 0;
    while (r < ROWS && board[c]![r]) r++;
    h.push(r);
  }
  return h;
}

function connected(pos: bigint) {
  for (const d of [1, H, H - 1, H + 1]) {
    const dd = BigInt(d);
    const m = pos & (pos >> dd);
    if (m & (m >> (2n * dd))) return true;
  }
  return false;
}

/** Static worth of a position for the side that owns `pos`: open lines, and threats that can still be completed. */
function worth(pos: bigint, other: bigint, heights: number[]) {
  let score = 0;
  // centre columns are worth more
  for (let r = 0; r < ROWS; r++) {
    if (pos & bit(3, r)) score += 4;
    if (pos & bit(2, r) || pos & bit(4, r)) score += 2;
  }
  const dirs: Array<[number, number]> = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      for (const [dc, dr] of dirs) {
        const ec = c + dc * 3;
        const er = r + dr * 3;
        if (ec < 0 || ec >= COLS || er < 0 || er >= ROWS) continue;
        let mine = 0;
        let theirs = 0;
        let playable = 0;
        for (let k = 0; k < 4; k++) {
          const cc = c + dc * k;
          const rr = r + dr * k;
          const b = bit(cc, rr);
          if (pos & b) mine++;
          else if (other & b) theirs++;
          else if (heights[cc] === rr) playable++;
        }
        if (theirs) continue;
        if (mine === 3) score += playable ? 60 : 25;
        else if (mine === 2) score += 8 + playable * 2;
        else if (mine === 1) score += 1;
      }
    }
  }
  return score;
}

type Search = { nodes: number; limit: number; deadline: number; aborted: boolean };

function negamax(me: bigint, foe: bigint, heights: number[], depth: number, alpha: number, beta: number, ply: number, s: Search): number {
  if ((++s.nodes & 1023) === 0 && Date.now() > s.deadline) s.aborted = true;
  if (s.aborted) return 0;
  const moves = COL_ORDER.filter((c) => heights[c]! < ROWS);
  if (!moves.length) return 0;
  if (depth === 0) return worth(me, foe, heights) - worth(foe, me, heights);
  let best = -Infinity;
  for (const c of moves) {
    const r = heights[c]!;
    const next = me | bit(c, r);
    heights[c] = r + 1;
    let v: number;
    if (connected(next)) v = WIN_SCORE - ply;
    else v = -negamax(foe, next, heights, depth - 1, -beta, -alpha, ply + 1, s);
    heights[c] = r;
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/** Time budget for one CPU move, in milliseconds. */
export const C4_THINK_MS = 450;

export function aiC4(state: C4State): C4Action {
  const me = state.players[state.turn];
  const stone = me?.stone ?? 1;
  const foeStone = (stone === 1 ? 2 : 1) as Stone;
  const heights = heightsOf(state.board);
  let mine = 0n;
  let theirs = 0n;
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      if (state.board[c]![r] === stone) mine |= bit(c, r);
      else if (state.board[c]![r] === foeStone) theirs |= bit(c, r);
    }
  }
  const options = COL_ORDER.filter((col) => heights[col]! < ROWS);
  if (!options.length) return { type: "drop", col: 3 };

  // Take a win now, and never hand the opponent one.
  for (const c of options) {
    if (connected(mine | bit(c, heights[c]!))) return { type: "drop", col: c };
  }
  const threats = options.filter((c) => connected(theirs | bit(c, heights[c]!)));
  if (threats.length >= 2) return { type: "drop", col: threats[0]! };
  const pool = threats.length === 1 ? threats : options;

  let bestCol = pool[0]!;
  const deadline = Date.now() + C4_THINK_MS;
  const empties = heights.reduce((n, h) => n + (ROWS - h), 0);
  const maxDepth = Math.min(empties, 14);
  for (let depth = 2; depth <= maxDepth; depth++) {
    const s: Search = { nodes: 0, limit: 0, deadline, aborted: false };
    let alpha = -Infinity;
    let roundBest = pool[0]!;
    let roundScore = -Infinity;
    // search the previous best first
    const order = [bestCol, ...pool.filter((c) => c !== bestCol)];
    for (const c of order) {
      const r = heights[c]!;
      const next = mine | bit(c, r);
      heights[c] = r + 1;
      const v = connected(next) ? WIN_SCORE : -negamax(theirs, next, heights, depth - 1, -Infinity, -alpha, 1, s);
      heights[c] = r;
      if (s.aborted) break;
      if (v > roundScore) {
        roundScore = v;
        roundBest = c;
      }
      if (v > alpha) alpha = v;
    }
    if (s.aborted) break;
    bestCol = roundBest;
    // a forced win is found; no need to look deeper
    if (roundScore > WIN_SCORE - 100) break;
    if (Date.now() > deadline) break;
  }
  return { type: "drop", col: bestCol };
}
