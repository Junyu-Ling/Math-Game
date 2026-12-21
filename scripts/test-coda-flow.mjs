// Da Vinci Code over the real lobby layer (in-memory store): a correct guess followed by Hit again
// must reach the guess phase, and a slot tapped in the last moments of the arrange window must stick.
//   node scripts/test-coda-flow.mjs
delete process.env.REDIS_URL;

import assert from "node:assert/strict";
import { applyRoomAction, enqueueMatch, leaveQueue, leaveRoom, snapshot } from "../server/lobby.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const a = { id: "81001", name: "Ada", email: "a-coda-flow@t.local" };
const b = { id: "81002", name: "Bea", email: "b-coda-flow@t.local" };
const users = { [a.id]: a, [b.id]: b };

async function room(id) {
  return (await snapshot(id)).room;
}
async function act(id, action) {
  return applyRoomAction(users[id], roomId, action);
}
async function waitFor(pred, label, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const id of [a.id, b.id]) {
      const r = await room(id);
      const v = r?.view;
      if (pred(v, r, id)) return { v, r, id };
    }
    await sleep(120);
  }
  throw new Error(`timeout: ${label}`);
}

await leaveQueue(a.id);
await leaveQueue(b.id);
await leaveRoom(a.id);
await leaveRoom(b.id);
await enqueueMatch(a, "coda");
const matched = await enqueueMatch(b, "coda");
const roomId = matched.room.id;
await act(a.id, { type: "ready" });
await act(b.id, { type: "ready" });

// Opening arrange (5s): just wait it out with ticks.
let guard = 0;
for (;;) {
  const r = await room(a.id);
  const v = r.view;
  if (v.phase === "rps") break;
  if (v.phase === "draw") break;
  if (v.phase === "arrange") {
    const wait = Math.max(0, (r.endsAt || Date.now()) - Date.now());
    await sleep(wait + 60);
    await act(a.id, { type: "tick" });
  } else await sleep(100);
  if (guard++ > 60) throw new Error("opening never ended " + v.phase);
}
const rps = (await room(a.id)).view;
if (rps.phase === "rps") {
  await act(a.id, { type: "rps", throw: "rock" });
  await act(b.id, { type: "rps", throw: "scissors" });
  await sleep(3000);
  await act(a.id, { type: "tick" });
}
const drawing = await waitFor((v) => v?.phase === "draw", "draw phase");
const me = drawing.v.players[drawing.v.turn].id;
const foe = me === a.id ? b.id : a.id;
console.log("turn:", me, "phase:", drawing.v.phase);

await act(me, { type: "draw", color: "black" });
let v = (await room(me)).view;
assert.equal(v.phase, "guess");

// Find a correct guess from the other seat's own (unmasked) view.
const foeView = (await room(foe)).view;
const foeRow = foeView.players.find((p) => p.id === foe).tiles;
const idx = foeRow.findIndex((t) => !t.revealed);
const value = foeRow[idx].value;
await act(me, { type: "select", playerId: foe, index: idx });
await act(me, { type: "guess", value });
v = (await room(me)).view;
console.log("after hit:", v.phase);
assert.equal(v.phase, "continue", "a correct guess should offer Hit again / Stay");

const again = await act(me, { type: "continue" });
assert.equal(again.view.phase, "guess", "Hit again must return the guess phase in the action reply");
assert.equal(again.view.again, true);
const polled = (await room(me)).view;
assert.equal(polled.phase, "guess", "the next poll must keep the guess phase");
console.log("hit again ok");

// Hit again, hit a second tile, then Stay: the drawn tile has to be arranged inside the 5s window.
{
  const fv = (await room(foe)).view;
  const row = fv.players.find((p) => p.id === foe).tiles;
  const i2 = row.findIndex((t) => !t.revealed);
  await act(me, { type: "select", playerId: foe, index: i2 });
  await act(me, { type: "guess", value: row[i2].value });
  assert.equal((await room(me)).view.phase, "continue");
  await act(me, { type: "stay" });
  const arr = await room(me);
  assert.equal(arr.view.phase, "arrange");
  const { insertIndices, ARRANGE_MS } = await import("../server/bundled/coda.mjs");
  const mine = arr.view.humanDraft ?? arr.view.players.find((p) => p.id === me).tiles;
  const opts = insertIndices(mine, arr.view.pending);
  console.log("slot options:", opts, "default:", arr.view.pendingSlot);
  if (opts.length > 1) {
    const pick = opts.find((o) => o !== (arr.view.pendingSlot ?? opts[0]));
    const mark = arr.view.pending.id;
    // Tap lands 150ms AFTER the clock hit zero (the last-second case).
    await sleep(Math.max(0, arr.endsAt - Date.now()) + 150);
    await act(me, { type: "slot", index: pick, tileId: mark });
    await sleep(900);
    await act(me, { type: "tick" });
    const after = (await room(me)).view;
    const row2 = after.players.find((p) => p.id === me).tiles;
    assert.equal(row2.findIndex((t) => t.id === mark), pick, "late slot tap must stick, not fall back to the default");
    console.log("late slot ok");
  }
}

await leaveRoom(a.id);
await leaveRoom(b.id);
console.log("coda flow ok");
process.exit(0);
