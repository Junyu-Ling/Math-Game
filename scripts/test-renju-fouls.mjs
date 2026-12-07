/** Black foul checks — run: node scripts/test-renju-fouls.mjs */
import { aiGomoku, applyGomokuAction, blackFoulAt, blackMoveFoul, startGomokuPractice } from "../src/games/gomoku/engine.ts";

function empty() {
  return Array.from({ length: 15 }, () => Array(15).fill(0));
}

function place(b, cells, stone = 1) {
  for (const [r, c] of cells) b[r][c] = stone;
}

function assert(name, cond) {
  if (!cond) throw new Error(`FAIL ${name}`);
  console.log(`ok ${name}`);
}

// Classic double live three: cross `_●●●_` × `_●●●_`
{
  const b = empty();
  place(b, [
    [7, 5],
    [7, 6],
    [5, 7],
    [6, 7],
  ]);
  b[7][7] = 1;
  assert("classic 双活三", blackFoulAt(b, 7, 7) === "double-three");
}

// Jump live threes: `●●_●` × `●●_●`, each gap fills into `_●●●●_`
{
  const b = empty();
  place(b, [
    [7, 4],
    [7, 5],
    [4, 7],
    [5, 7],
  ]);
  b[7][7] = 1;
  assert("跳活三 双活三", blackFoulAt(b, 7, 7) === "double-three");
}

// Sleeping three + live three is not 双活三 (horizontal can only become 冲四)
{
  const b = empty();
  place(b, [
    [5, 7],
    [6, 7],
    [7, 5],
    [7, 6],
  ]);
  b[7][4] = 2;
  b[7][7] = 1;
  assert("眠三+活三 not 三三", blackFoulAt(b, 7, 7) === null);
}

// Two rush fours (one end blocked by white) are not a foul
{
  const b = empty();
  place(b, [
    [7, 4],
    [7, 5],
    [7, 6],
    [4, 7],
    [5, 7],
    [6, 7],
  ]);
  b[7][3] = 2;
  b[3][7] = 2;
  b[7][7] = 1;
  assert("冲四×冲四 not 四四", blackFoulAt(b, 7, 7) === null);
}

// Two true live fours: `_●●●●_` × `_●●●●_`
{
  const b = empty();
  place(b, [
    [7, 4],
    [7, 5],
    [7, 6],
    [4, 7],
    [5, 7],
    [6, 7],
  ]);
  b[7][7] = 1;
  assert("双活四", blackFoulAt(b, 7, 7) === "double-four");
}

// Live four + rush four is not double live four
{
  const b = empty();
  place(b, [
    [7, 4],
    [7, 5],
    [7, 6],
    [4, 7],
    [5, 7],
    [6, 7],
  ]);
  b[3][7] = 2;
  b[7][7] = 1;
  assert("活四+冲四 not 四四", blackFoulAt(b, 7, 7) === null);
}

// Overline
{
  const b = empty();
  place(b, [
    [7, 3],
    [7, 4],
    [7, 5],
    [7, 6],
    [7, 8],
  ]);
  b[7][7] = 1;
  assert("长连", blackFoulAt(b, 7, 7) === "overline");
}

// Exact five is a win, not a foul
{
  const b = empty();
  place(b, [
    [7, 3],
    [7, 4],
    [7, 5],
    [7, 6],
  ]);
  b[7][7] = 1;
  assert("正五非禁", blackFoulAt(b, 7, 7) === null);
}

// Exact five beats an overline on another axis
{
  const b = empty();
  place(b, [
    [7, 3],
    [7, 4],
    [7, 5],
    [7, 6],
    [2, 7],
    [3, 7],
    [4, 7],
    [5, 7],
    [6, 7],
  ]);
  b[7][7] = 1;
  assert("正五胜长连", blackFoulAt(b, 7, 7) === null);
}

// A live four elsewhere on the axis must not be credited to this stone
{
  const b = empty();
  place(b, [
    [5, 7],
    [6, 7],
    [7, 10],
    [7, 11],
    [7, 12],
  ]);
  b[7][7] = 1;
  assert("远处活四不算本子活三", blackFoulAt(b, 7, 7) === null);
}

// Practice vs CPU: the same point is a foul for Black, and the move picker will not play it.
{
  const board = empty();
  place(board, [
    [7, 5],
    [7, 6],
    [5, 7],
    [6, 7],
  ]);
  const marked = board.map((row) => row.slice());
  marked[7][7] = 1;
  assert("known 双活三 point", blackFoulAt(marked, 7, 7) === "double-three");
  assert("picker sees that point as forbidden", blackMoveFoul(board, 7, 7) === true);

  const base = startGomokuPractice();
  const human = {
    ...base,
    phase: "play",
    turn: 0,
    foul: null,
    winnerId: null,
    winLine: null,
    history: [],
    undoRequest: null,
    undoNotice: null,
    board,
    players: [
      { id: "you", name: "YOU", human: true, stone: 1 },
      { id: "cpu", name: "CPU", human: false, stone: 2 },
    ],
  };
  const settled = applyGomokuAction(human, "you", { type: "place", r: 7, c: 7 });
  assert("practice human 双活三 is a foul loss", settled.phase === "over" && settled.foul?.kind === "double-three" && settled.winnerId === "cpu");

  const cpuBlack = {
    ...human,
    players: [
      { id: "cpu", name: "CPU", human: false, stone: 1 },
      { id: "you", name: "YOU", human: true, stone: 2 },
    ],
  };
  const move = aiGomoku(cpuBlack);
  assert(
    "CPU will not play the 双活三 point",
    move.type === "resign" || (move.type === "place" && !(move.r === 7 && move.c === 7)),
  );
  if (move.type === "place") {
    const played = applyGomokuAction(cpuBlack, "cpu", move);
    assert("CPU stone is not a black foul", played.phase === "play" && played.foul == null);
  }
  const refused = applyGomokuAction(cpuBlack, "cpu", { type: "place", r: 7, c: 7 });
  assert("engine refuses a CPU 双活三", refused === cpuBlack && refused.board[7][7] === 0);

  const white = {
    ...cpuBlack,
    turn: 1,
    players: [
      { id: "cpu", name: "CPU", human: false, stone: 1 },
      { id: "you", name: "YOU", human: true, stone: 2 },
    ],
  };
  // White is to move. The same intersection is legal.
  white.turn = 1;
  const asWhite = applyGomokuAction(white, "you", { type: "place", r: 7, c: 7 });
  assert("white has no foul on that point", asWhite.phase === "play" && asWhite.board[7][7] === 2 && asWhite.foul == null);
}

{
  const packed = empty();
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) packed[r][c] = 1;
  packed[7][7] = 0;
  assert("the only empty point is an overline foul", blackMoveFoul(packed, 7, 7) === true);
  const base = startGomokuPractice();
  const stuck = {
    ...base,
    phase: "play",
    turn: 0,
    foul: null,
    winnerId: null,
    winLine: null,
    history: [],
    undoRequest: null,
    undoNotice: null,
    board: packed,
    players: [
      { id: "cpu", name: "CPU", human: false, stone: 1 },
      { id: "you", name: "YOU", human: true, stone: 2 },
    ],
  };
  const resign = aiGomoku(stuck);
  assert("CPU resigns when every point is a foul", resign.type === "resign");
  const lost = applyGomokuAction(stuck, "cpu", resign);
  assert(
    "no-move loss does not play the foul",
    lost.phase === "over" && lost.winnerId === "you" && lost.board[7][7] === 0 && lost.foul == null,
  );
}

console.log("all renju foul checks passed");
