// src/lib/shuffle.ts
function uid(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

// src/games/ttt/engine.ts
var SIZE = 3;
var MAX_MARKS = 6;
function seat(p, i) {
  return { id: p.id, name: p.name, human: p.human !== false, mark: i === 0 ? 1 : i === 1 ? 2 : null };
}
function emptyBoard() {
  return Array.from({ length: SIZE * SIZE }, () => 0);
}
var LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];
function lineAt(board) {
  for (const line of LINES) {
    const a = board[line[0]];
    if (a && a === board[line[1]] && a === board[line[2]]) return line;
  }
  return null;
}
function beginMatch(people) {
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
    log: [{ id: uid("l"), text: `${players[0]?.name} places X. After six marks, the oldest leaves so the board stays at six. Three in a row wins.` }]
  };
}
function startTttLobby(people) {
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
        text: `Table ${players.length}/2. Open a table, add a CPU or invite, then start.`
      }
    ]
  };
}
function startTttDuel(a, b) {
  return beginMatch([a, b]);
}
function startTttPractice() {
  return startTttDuel({ id: "you", name: "YOU" }, { id: "cpu", name: "CPU", human: false });
}
function dropOldest(board, order) {
  if (order.length <= MAX_MARKS) return { board, order, gone: null };
  const nextOrder = order.slice();
  const gone = nextOrder.shift();
  const next = board.slice();
  next[gone] = 0;
  return { board: next, order: nextOrder, gone };
}
function placeMark(board, order, i, mark) {
  const next = board.slice();
  next[i] = mark;
  return dropOldest(next, [...order, i]);
}
function applyTttAction(state, actorId, action) {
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
      log: [...state.log, { id: uid("l"), text: `${me.name} wins with three in a row.${vanishNote}` }]
    };
  }
  return {
    ...state,
    board: placed.board,
    order: placed.order,
    turn: (state.turn + 1) % 2,
    last: i,
    log: [...state.log, { id: uid("l"), text: `${me.name} places ${me.mark === 1 ? "X" : "O"}.${vanishNote}` }]
  };
}
function viewTtt(state, _viewerId) {
  return state;
}
function aiTtt(state) {
  const me = state.players[state.turn];
  const mark = me?.mark ?? 1;
  const foe = mark === 1 ? 2 : 1;
  const order = state.order ?? [];
  const empties = state.board.map((v, i2) => v ? -1 : i2).filter((i2) => i2 >= 0);
  const wins = empties.filter((i2) => lineAt(placeMark(state.board, order, i2, mark).board));
  if (wins[0] != null) return { type: "place", i: wins[0] };
  const blocks = empties.filter((i2) => lineAt(placeMark(state.board, order, i2, foe).board));
  if (blocks[0] != null) return { type: "place", i: blocks[0] };
  const pref = [4, 0, 2, 6, 8, 1, 3, 5, 7];
  const i = pref.find((n) => empties.includes(n)) ?? empties[0] ?? 0;
  return { type: "place", i };
}
export {
  MAX_MARKS,
  SIZE,
  aiTtt,
  applyTttAction,
  lineAt,
  startTttDuel,
  startTttLobby,
  startTttPractice,
  viewTtt
};
