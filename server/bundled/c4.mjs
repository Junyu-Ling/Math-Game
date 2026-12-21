// src/lib/shuffle.ts
function uid(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

// src/games/c4/engine.ts
var COLS = 7;
var ROWS = 6;
var DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1]
];
function inBoard(col, row) {
  return col >= 0 && col < COLS && row >= 0 && row < ROWS;
}
function emptyBoard() {
  return Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => 0));
}
function seat(p, i) {
  return { id: p.id, name: p.name, human: p.human !== false, stone: i === 0 ? 1 : i === 1 ? 2 : null };
}
function dropRow(board, col) {
  if (col < 0 || col >= COLS) return -1;
  for (let row = 0; row < ROWS; row++) {
    if (!board[col][row]) return row;
  }
  return -1;
}
function walk(board, col, row, dc, dr, stone) {
  const cells = [];
  for (let s = -3; s <= 3; s++) {
    const nc = col + dc * s;
    const nr = row + dr * s;
    if (!inBoard(nc, nr) || board[nc][nr] !== stone) {
      if (cells.length >= 4) return cells;
      cells.length = 0;
      continue;
    }
    cells.push({ col: nc, row: nr });
  }
  return cells.length >= 4 ? cells.slice(0, 4) : null;
}
function winLineAt(board, col, row) {
  const stone = board[col][row];
  if (!stone) return null;
  for (const [dc, dr] of DIRS) {
    const line = walk(board, col, row, dc, dr, stone);
    if (line) return line;
  }
  return null;
}
function beginMatch(people) {
  const players = people.slice(0, 2).map(seat);
  return {
    board: emptyBoard(),
    players,
    turn: 0,
    phase: "play",
    winnerId: null,
    winLine: null,
    last: null,
    log: [{ id: uid("l"), text: `${players[0]?.name} drops first. Four in a row wins.` }]
  };
}
function startC4Lobby(people) {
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
        text: `Table ${players.length}/2. Open a table, add a CPU or invite, then start.`
      }
    ]
  };
}
function startC4Duel(a, b) {
  return beginMatch([a, b]);
}
function startC4Practice() {
  return startC4Duel({ id: "you", name: "YOU" }, { id: "cpu", name: "CPU", human: false });
}
function cloneBoard(board) {
  return board.map((col) => col.slice());
}
function applyDrop(board, col, stone) {
  const row = dropRow(board, col);
  if (row < 0) return null;
  const next = cloneBoard(board);
  next[col][row] = stone;
  return { board: next, row };
}
function actionCol(action) {
  if (action.type !== "drop") return -1;
  const raw = action;
  const col = Number.isFinite(raw.col) ? Number(raw.col) : Number(raw.x);
  return Number.isFinite(col) ? col : -1;
}
function applyC4Action(state, actorId, action) {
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
      log: [...state.log, { id: uid("l"), text: `${me.name} connects four and wins.` }]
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
      log: [...state.log, { id: uid("l"), text: "Draw \u2014 the grid is full." }]
    };
  }
  return {
    ...state,
    board,
    turn: (state.turn + 1) % 2,
    last: { col, row },
    log: [...state.log, { id: uid("l"), text: `${me.name} drops in column ${col + 1}.` }]
  };
}
function viewC4(state, _viewerId) {
  return state;
}
var COL_ORDER = [3, 2, 4, 1, 5, 0, 6];
var H = ROWS + 1;
var WIN_SCORE = 1e6;
var bit = (col, row) => 1n << BigInt(col * H + row);
function heightsOf(board) {
  const h = [];
  for (let c = 0; c < COLS; c++) {
    let r = 0;
    while (r < ROWS && board[c][r]) r++;
    h.push(r);
  }
  return h;
}
function connected(pos) {
  for (const d of [1, H, H - 1, H + 1]) {
    const dd = BigInt(d);
    const m = pos & pos >> dd;
    if (m & m >> 2n * dd) return true;
  }
  return false;
}
function worth(pos, other, heights) {
  let score = 0;
  for (let r = 0; r < ROWS; r++) {
    if (pos & bit(3, r)) score += 4;
    if (pos & bit(2, r) || pos & bit(4, r)) score += 2;
  }
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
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
function negamax(me, foe, heights, depth, alpha, beta, ply, s) {
  if ((++s.nodes & 1023) === 0 && Date.now() > s.deadline) s.aborted = true;
  if (s.aborted) return 0;
  const moves = COL_ORDER.filter((c) => heights[c] < ROWS);
  if (!moves.length) return 0;
  if (depth === 0) return worth(me, foe, heights) - worth(foe, me, heights);
  let best = -Infinity;
  for (const c of moves) {
    const r = heights[c];
    const next = me | bit(c, r);
    heights[c] = r + 1;
    let v;
    if (connected(next)) v = WIN_SCORE - ply;
    else v = -negamax(foe, next, heights, depth - 1, -beta, -alpha, ply + 1, s);
    heights[c] = r;
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}
var C4_THINK_MS = 450;
function aiC4(state) {
  const me = state.players[state.turn];
  const stone = me?.stone ?? 1;
  const foeStone = stone === 1 ? 2 : 1;
  const heights = heightsOf(state.board);
  let mine = 0n;
  let theirs = 0n;
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      if (state.board[c][r] === stone) mine |= bit(c, r);
      else if (state.board[c][r] === foeStone) theirs |= bit(c, r);
    }
  }
  const options = COL_ORDER.filter((col) => heights[col] < ROWS);
  if (!options.length) return { type: "drop", col: 3 };
  for (const c of options) {
    if (connected(mine | bit(c, heights[c]))) return { type: "drop", col: c };
  }
  const threats = options.filter((c) => connected(theirs | bit(c, heights[c])));
  if (threats.length >= 2) return { type: "drop", col: threats[0] };
  const pool = threats.length === 1 ? threats : options;
  let bestCol = pool[0];
  const deadline = Date.now() + C4_THINK_MS;
  const empties = heights.reduce((n, h) => n + (ROWS - h), 0);
  const maxDepth = Math.min(empties, 14);
  for (let depth = 2; depth <= maxDepth; depth++) {
    const s = { nodes: 0, limit: 0, deadline, aborted: false };
    let alpha = -Infinity;
    let roundBest = pool[0];
    let roundScore = -Infinity;
    const order = [bestCol, ...pool.filter((c) => c !== bestCol)];
    for (const c of order) {
      const r = heights[c];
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
    if (roundScore > WIN_SCORE - 100) break;
    if (Date.now() > deadline) break;
  }
  return { type: "drop", col: bestCol };
}
export {
  C4_THINK_MS,
  COLS,
  ROWS,
  aiC4,
  applyC4Action,
  dropRow,
  startC4Duel,
  startC4Lobby,
  startC4Practice,
  viewC4,
  winLineAt
};
