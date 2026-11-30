import { uid } from "../../lib/shuffle";

export const SIZE = 3;

export type Mark = 0 | 1 | 2;

export type TttPlayer = {
  id: string;
  name: string;
  human: boolean;
  mark: 1 | 2 | null;
};

/** After 6 marks are down, each new stone removes the oldest. Board never holds more than 6. */
export const MAX_MARKS = 6;

export type TttState = {
  board: Mark[];
  /** Cell indexes in the order they were placed. Oldest is first. */
  order: number[];
  players: TttPlayer[];
  turn: number;
  phase: "lobby" | "play" | "over";
  winnerId: string | null;
  winLine: number[] | null;
  last: number | null;
  log: Array<{ id: string; text: string }>;
};

export type TttAction = { type: "start" } | { type: "ready" } | { type: "place"; i: number };

function seat(p: { id: string; name: string; human?: boolean }, i: number): TttPlayer {
  return { id: p.id, name: p.name, human: p.human !== false, mark: i === 0 ? 1 : i === 1 ? 2 : null };
}

function emptyBoard(): Mark[] {
  return Array.from({ length: SIZE * SIZE }, () => 0 as Mark);
}

const LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function lineAt(board: Mark[]): number[] | null {
  for (const line of LINES) {
    const a = board[line[0]!];
    if (a && a === board[line[1]!] && a === board[line[2]!]) return line;
  }
  return null;
}

function beginMatch(people: Array<{ id: string; name: string; human?: boolean }>): TttState {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    order: [],
    players,
    turn: 0,
    phase: "play",
    winnerId: null,
    winLine: null,
    last: null,
    log: [{ id: uid("l"), text: `${players[0]?.name} places X. After six marks, the oldest leaves so the board stays at six. Three in a row wins.` }],
  };
}

export function startTttLobby(people: Array<{ id: string; name: string; human?: boolean }>): TttState {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    order: [],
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

export function startTttDuel(
  a: { id: string; name: string; human?: boolean },
  b: { id: string; name: string; human?: boolean },
): TttState {
  return beginMatch([a, b]);
}

export function startTttPractice(): TttState {
  return startTttDuel({ id: "you", name: "YOU" }, { id: "cpu", name: "CPU", human: false });
}

function dropOldest(board: Mark[], order: number[]): { board: Mark[]; order: number[]; gone: number | null } {
  if (order.length <= MAX_MARKS) return { board, order, gone: null };
  const nextOrder = order.slice();
  const gone = nextOrder.shift()!;
  const next = board.slice() as Mark[];
  next[gone] = 0;
  return { board: next, order: nextOrder, gone };
}

function placeMark(board: Mark[], order: number[], i: number, mark: Mark) {
  const next = board.slice() as Mark[];
  next[i] = mark;
  return dropOldest(next, [...order, i]);
}

export function applyTttAction(state: TttState, actorId: string, action: TttAction): TttState {
  if (state.phase === "over") return state;
  if (state.phase === "lobby") {
    if (action.type === "start" && state.players[0]?.id === actorId && state.players.length >= 2) {
      return beginMatch(state.players);
    }
    return state;
  }
  if (state.phase !== "play" || action.type !== "place") return state;
  const me = state.players[state.turn];
  if (!me || me.id !== actorId || !me.mark) return state;
  const i = action.i;
  if (i < 0 || i >= SIZE * SIZE || state.board[i]) return state;
  const placed = placeMark(state.board, state.order ?? [], i, me.mark);
  const line = lineAt(placed.board);
  const vanishNote = placed.gone != null ? " The oldest mark leaves." : "";
  if (line) {
    return {
      ...state,
      board: placed.board,
      order: placed.order,
      phase: "over",
      winnerId: me.id,
      winLine: line,
      last: i,
      log: [...state.log, { id: uid("l"), text: `${me.name} wins with three in a row.${vanishNote}` }],
    };
  }
  return {
    ...state,
    board: placed.board,
    order: placed.order,
    turn: (state.turn + 1) % 2,
    last: i,
    log: [...state.log, { id: uid("l"), text: `${me.name} places ${me.mark === 1 ? "X" : "O"}.${vanishNote}` }],
  };
}

export function viewTtt(state: TttState, _viewerId: string): TttState {
  return state;
}

export function aiTtt(state: TttState): TttAction {
  const me = state.players[state.turn];
  const mark = (me?.mark ?? 1) as Mark;
  const foe = (mark === 1 ? 2 : 1) as Mark;
  const order = state.order ?? [];
  const empties = state.board.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  const wins = empties.filter((i) => lineAt(placeMark(state.board, order, i, mark).board));
  if (wins[0] != null) return { type: "place", i: wins[0] };
  const blocks = empties.filter((i) => lineAt(placeMark(state.board, order, i, foe).board));
  if (blocks[0] != null) return { type: "place", i: blocks[0] };
  const pref = [4, 0, 2, 6, 8, 1, 3, 5, 7];
  const i = pref.find((n) => empties.includes(n)) ?? empties[0] ?? 0;
  return { type: "place", i };
}
