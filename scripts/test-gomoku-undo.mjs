/** Takeback consent and touch confirm — run via esbuild (see bottom of this file's header). */
import {
  applyGomokuAction,
  gomokuUndoPlan,
  startGomokuPractice,
} from "../src/games/gomoku/engine.ts";
import { confirmPlace } from "../src/games/gomoku/placement.ts";

function assert(name, cond) {
  if (!cond) throw new Error(`FAIL ${name}`);
  console.log(`ok ${name}`);
}

function playing() {
  const base = startGomokuPractice();
  return {
    ...base,
    phase: "play",
    turn: 0,
    foul: null,
    winnerId: null,
    winLine: null,
    history: [],
    undoRequest: null,
    undoNotice: null,
    players: [
      { id: "you", name: "YOU", human: true, stone: 1 },
      { id: "cpu", name: "CPU", human: false, stone: 2 },
    ],
  };
}

function stones(state) {
  let n = 0;
  for (const row of state.board) for (const cell of row) if (cell) n += 1;
  return n;
}

// One stone, opponent has not answered: accept removes it and returns the turn.
{
  let s = playing();
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 7 });
  assert("black played one stone", stones(s) === 1 && s.turn === 1);
  assert("cannot take back before you have played", gomokuUndoPlan(playing(), "you") == null);
  assert("white cannot take back black's stone alone", gomokuUndoPlan(s, "cpu") == null);
  const asked = applyGomokuAction(s, "you", { type: "undo-request" });
  assert("request does not move the stone", stones(asked) === 1 && asked.undoRequest && asked.board[7][7] === 1);
  const declined = applyGomokuAction(asked, "cpu", { type: "undo-answer", accept: false });
  assert("decline keeps the stone", stones(declined) === 1 && declined.undoRequest == null && declined.board[7][7] === 1);
  const again = applyGomokuAction(s, "you", { type: "undo-request" });
  const cancelled = applyGomokuAction(again, "you", { type: "undo-cancel" });
  assert("cancel keeps the stone", stones(cancelled) === 1 && cancelled.undoRequest == null);
  const pending = applyGomokuAction(s, "you", { type: "undo-request" });
  const blocked = applyGomokuAction(pending, "cpu", { type: "place", r: 7, c: 8 });
  assert("no stone while a takeback is waiting", blocked === pending || blocked.board[7][8] === 0);
  const agreed = applyGomokuAction(pending, "cpu", { type: "undo-answer", accept: true });
  assert("agree removes the unanswered stone", stones(agreed) === 0 && agreed.phase === "play" && agreed.turn === 0);
  assert("agree clears a stale foul flag", agreed.foul == null && agreed.winLine == null && agreed.winnerId == null);
  assert("notice says the opponent agreed", /agrees/i.test(agreed.undoNotice || ""));
}

// Opponent already answered: both stones come off, turn returns to the requester.
{
  let s = playing();
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 7 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 7, c: 8 });
  s.foul = { kind: "double-three", r: 0, c: 0 };
  s.winLine = [{ r: 0, c: 0 }];
  s.winnerId = "cpu";
  const asked = applyGomokuAction(s, "you", { type: "undo-request" });
  const agreed = applyGomokuAction(asked, "cpu", { type: "undo-answer", accept: true });
  assert("agree removes the reply and the previous stone", stones(agreed) === 0 && agreed.turn === 0 && agreed.phase === "play");
  assert("restored board drops the stale foul and win", agreed.foul == null && agreed.winLine == null && agreed.winnerId == null);
}

// Only the requester's last stone, not an older reply, when they have just played again.
{
  let s = playing();
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 7 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 7, c: 8 });
  s = applyGomokuAction(s, "you", { type: "place", r: 8, c: 8 });
  const asked = applyGomokuAction(s, "you", { type: "undo-request" });
  const agreed = applyGomokuAction(asked, "cpu", { type: "undo-answer", accept: true });
  assert("latest stone comes off and the earlier reply stays", stones(agreed) === 2 && agreed.board[8][8] === 0 && agreed.board[7][8] === 2 && agreed.turn === 0);
}

// Finished game cannot be rewound.
{
  let s = playing();
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 3 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 8, c: 3 });
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 4 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 8, c: 4 });
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 5 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 8, c: 5 });
  s = applyGomokuAction(s, "you", { type: "place", r: 7, c: 6 });
  s = applyGomokuAction(s, "cpu", { type: "place", r: 8, c: 6 });
  const won = applyGomokuAction(s, "you", { type: "place", r: 7, c: 7 });
  assert("five ends the game", won.phase === "over" && won.winnerId === "you");
  const asked = applyGomokuAction(won, "you", { type: "undo-request" });
  assert("no takeback after the game is over", asked.phase === "over" && asked.undoRequest == null && stones(asked) === stones(won));
}

// Touch confirm.
{
  const a = confirmPlace(false, null, { r: 1, c: 1 }, 1000, 0);
  assert("mouse with no touch places on one click", a.place && a.preview == null);
  const b = confirmPlace(true, null, { r: 2, c: 2 }, 1000, 0);
  assert("first tap only previews", !b.place && b.preview && b.preview.r === 2 && b.preview.c === 2);
  const ghost = confirmPlace(true, b.preview, { r: 2, c: 2 }, 1010, b.at);
  assert("a second fire within 40ms does not place", !ghost.place && ghost.preview && ghost.preview.r === 2);
  const moved = confirmPlace(true, b.preview, { r: 3, c: 4 }, 1200, b.at);
  assert("a different point moves the preview", !moved.place && moved.preview.r === 3 && moved.preview.c === 4);
  const placed = confirmPlace(true, moved.preview, { r: 3, c: 4 }, 1400, moved.at);
  assert("second tap on the same point places", placed.place && placed.preview == null);
}

console.log("gomoku undo ok");
