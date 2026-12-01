/** Nigiri opening — run: node scripts/test-gomoku-nigiri.mjs */
import {
  applyGomokuAction,
  finishGomokuNigiri,
  startGomokuDuel,
  viewGomoku,
} from "../server/bundled/gomoku.mjs";

function assert(name, cond) {
  if (!cond) throw new Error(`FAIL ${name}`);
  console.log(`ok ${name}`);
}

const a = { id: "a", name: "Ada" };
const b = { id: "b", name: "Bea" };
let s = startGomokuDuel(a, b);
assert("opens in nigiri", s.phase === "nigiri" && s.grabberId && s.guesserId && s.grabberId !== s.guesserId);

const grabber = s.grabberId;
const guesser = s.guesserId;
s = applyGomokuAction(s, guesser, { type: "grab", count: 7 });
assert("only grabber can grab", s.grabCount == null);
s = applyGomokuAction(s, grabber, { type: "grab", count: 7 });
assert("seven stones held", s.grabCount === 7);

const hidden = viewGomoku(s, guesser);
assert("guesser does not see the count", hidden.grabCount === -1);
const shown = viewGomoku(s, grabber);
assert("grabber sees the count", shown.grabCount === 7);

s = applyGomokuAction(s, grabber, { type: "guess", parity: "odd" });
assert("only guesser can call", !s.nigiriReveal);
s = applyGomokuAction(s, guesser, { type: "guess", parity: "odd" });
assert("odd is a hit on 7", Boolean(s.nigiriReveal?.correct) && String(s.chooserId) === String(guesser));
assert("winner of the guess may pick at once", s.phase === "pick");
s = finishGomokuNigiri(s);
assert("already in pick", s.phase === "pick");
s = applyGomokuAction(s, grabber, { type: "pick", stone: 1 });
assert("only chooser picks", s.phase === "pick");
s = applyGomokuAction(s, guesser, { type: "pick", stone: 2 });
assert("guesser took white so grabber is black", s.phase === "play");
const black = s.players.find((p) => p.stone === 1);
assert("black is the grabber", black?.id === grabber);

let miss = startGomokuDuel(a, b);
const g2 = miss.grabberId;
const u2 = miss.guesserId;
miss = applyGomokuAction(miss, g2, { type: "grab", count: 8 });
miss = applyGomokuAction(miss, u2, { type: "guess", parity: "odd" });
assert("even handful is a miss", miss.nigiriReveal && !miss.nigiriReveal.correct && String(miss.chooserId) === String(g2));
assert("miss still lets the grabber pick", miss.phase === "pick");
miss = applyGomokuAction(miss, g2, { type: "pick", stone: 1 });
assert("grabber took black after a miss", miss.players.find((p) => p.id === g2)?.stone === 1);

console.log("gomoku nigiri ok");
