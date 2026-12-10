/**
 * Flip 7 double-hit must still settle a bust and a Flip 7.
 * Run: node scripts/test-flip7-race.mjs
 */
import assert from "node:assert/strict";
import * as flip from "../server/bundled/flip.mjs";

function num(id, value) {
  return { id, kind: "number", value };
}

function withRow(state, area, top) {
  const actor = flip.currentFlip(state);
  return {
    ...state,
    deck: [top, ...state.deck],
    players: state.players.map((p) => (p.id === actor.id ? { ...p, area, status: "active", pendingFlip3: 0 } : { ...p, status: "active", area: [] })),
  };
}

function settled(state, kind) {
  const status = state.players.some((p) => p.status === kind);
  const burst = state.burst?.kind === kind;
  const logged = state.log.some((line) => (kind === "bust" ? /busts \(duplicate/i.test(line.text) : /Flip 7!/i.test(line.text)));
  assert.ok(status || burst, `${kind} was not recorded on a player or the burst`);
  assert.ok(logged || status || burst, `${kind} left no settlement`);
  for (const p of state.players) {
    if (p.status !== "active") continue;
    const nums = p.area.filter((c) => c.kind === "number").map((c) => c.value);
    const unique = new Set(nums);
    assert.equal(nums.length, unique.size, "duplicate number left on an active row");
    assert.ok(unique.size < 7, "seven numbers left on an active row");
  }
}

function stamp(state) {
  const me = flip.currentFlip(state);
  return {
    me,
    action: {
      type: "hit",
      actionId: `hit-${state.round}-${state.turn}-${state.ply ?? 0}`,
      atRound: state.round,
      atTurn: state.turn,
      atPhase: state.phase,
      atPly: state.ply ?? 0,
    },
  };
}

/** Same click twice: once against the original hand, then again on the result. */
function doubleHit(state) {
  const { me, action } = stamp(state);
  const sameTickA = flip.applyFlipAction(state, me.id, action);
  const sameTickB = flip.applyFlipAction(state, me.id, action);
  const chained = flip.applyFlipAction(sameTickA, me.id, action);
  const bare = flip.applyFlipAction(sameTickA, me.id, { type: "hit" });
  // The old page bug: the second updater acted as whoever the turn had moved to.
  let moved = state;
  const first = { ...action };
  moved = flip.applyFlipAction(moved, flip.currentFlip(moved).id, first);
  moved = flip.applyFlipAction(moved, flip.currentFlip(moved).id, first);
  return { sameTickA, sameTickB, chained, bare, moved };
}

function expectOneCard(loaded, result, label) {
  assert.equal(result.deck.length, loaded.deck.length - 1, `${label} dealt more than the one settling card`);
}

function runCase(name, start, area, top, kind) {
  const loaded = withRow(start, area, top);
  const out = doubleHit(loaded);
  for (const [label, result] of Object.entries(out)) {
    settled(result, kind);
    expectOneCard(loaded, result, `${name} ${label}`);
  }
  console.log(`ok ${name}`);
}

const bustRow = [num("held-7", 7)];
const bustTop = num("dup-7", 7);
const flipRow = [1, 2, 3, 4, 5, 6].map((n) => num(`n-${n}`, n));
const flipTop = num("n-8", 8);

runCase("solo bust", flip.startFlip7Solo(), bustRow, bustTop, "bust");
runCase("practice bust", flip.startFlip7Practice(), bustRow, bustTop, "bust");
runCase("solo flip7", flip.startFlip7Solo(), flipRow, flipTop, "flip7");
runCase("practice flip7", flip.startFlip7Practice(), flipRow, flipTop, "flip7");

// A hand that was already dealt and never settled must finish without another card.
for (const [name, start] of [
  ["solo", flip.startFlip7Solo()],
  ["practice", flip.startFlip7Practice()],
]) {
  const stuckBust = withRow(start, [num("a", 4), num("b", 4)], num("should-not-draw", 1));
  const fixedBust = flip.applyFlipAction(stuckBust, flip.currentFlip(stuckBust).id, { type: "hit" });
  settled(fixedBust, "bust");
  assert.equal(fixedBust.deck.length, stuckBust.deck.length, `${name} stuck bust drew another card`);

  const stuckFlip = withRow(
    start,
    [1, 2, 3, 4, 5, 6, 9].map((n) => num(`s-${n}`, n)),
    num("should-not-draw-2", 1),
  );
  const fixedFlip = flip.applyFlipAction(stuckFlip, flip.currentFlip(stuckFlip).id, { type: "hit" });
  settled(fixedFlip, "flip7");
  assert.equal(fixedFlip.deck.length, stuckFlip.deck.length, `${name} stuck flip7 drew another card`);
  console.log(`ok ${name} already-dealt row settles without another card`);
}

console.log("flip7 race checks passed");
