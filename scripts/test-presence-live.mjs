import assert from "node:assert/strict";
import { heartbeat, markAway, snapshot, touchPresence } from "../server/lobby.mjs";

const A = { id: "pa", name: "Ada", email: "ada-live@example.com", login: "ada-live" };
const B = { id: "pb", name: "Bea", email: "bea-live@example.com", login: "bea-live" };

await heartbeat(A);
const before = await snapshot(A.id);
assert.equal(before.online.some((p) => p.id === B.id && p.online), false, "B starts offline");

await touchPresence(B);
const after = await snapshot(A.id);
const seen = after.online.find((p) => p.id === B.id);
assert.ok(seen?.online, "B is online on the next snapshot");
assert.notEqual(after.presence, before.presence, "presence rev moves when someone appears");

await markAway(B);
const gone = await snapshot(A.id);
const afterAway = gone.online.find((p) => p.id === B.id);
assert.ok(!afterAway?.online, "B is offline as soon as they go away");
assert.notEqual(gone.presence, after.presence, "presence rev moves when someone leaves");

console.log("presence: online and away show up on the next snapshot");
