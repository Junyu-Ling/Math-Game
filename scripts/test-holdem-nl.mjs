import assert from "node:assert/strict";
import {
  applyHoldemAction,
  raiseBounds,
  startHoldemPractice,
} from "../server/bundled/holdem.mjs";

function you(s) {
  return applyHoldemAction.bind(null, s, "you");
}

let s = startHoldemPractice();
assert.equal(s.currentBet, 10);
assert.equal(s.lastRaise, 10);
assert.equal(s.players[0].id, "you");
assert.equal(s.turn, 0);

const pre = raiseBounds(s, "you");
assert.equal(pre.unit, 10);
assert.equal(pre.minFull, 20);
assert.equal(pre.canFullRaise, true);

s = you(s)({ type: "raise", amount: 999 });
assert.equal(s.players[0].bet, 20, "preflop raise is a fixed 10 on top of the 10");
assert.equal(s.currentBet, 20);
assert.equal(s.lastRaise, 10);
assert.match(s.message, /raises 10/);

s = applyHoldemAction(s, "cpu", { type: "call" });
assert.equal(s.street, "flop");
assert.equal(s.currentBet, 0);

const flopActor = s.players[s.turn].id;
const flop = raiseBounds(s, flopActor);
assert.equal(flop.unit, 10);
assert.equal(flop.minFull, 10);

s = applyHoldemAction(s, flopActor, { type: "raise", amount: 50 });
assert.match(s.message, /bets 10/);
assert.equal(s.currentBet, 10);

const otherId = s.players.find((p) => p.id !== flopActor).id;
s = applyHoldemAction(s, otherId, { type: "raise", amount: 1 });
assert.equal(s.currentBet, 20, "flop raise adds a fixed 10");
assert.match(s.message, /raises 10/);

console.log("holdem limit ok");
