delete process.env.REDIS_URL;
const assert = (await import("node:assert/strict")).default;
const L = await import("../server/lobby.mjs");

const email = `link_${Date.now()}@example.com`;
const gh = await L.upsertLinkedAccount({
  email,
  githubId: "gh_99",
  login: "octo",
  name: "Octo",
  provider: "github",
});
const gg = await L.upsertLinkedAccount({
  email,
  googleId: "gg_99",
  login: "octo.google",
  name: "Octo G",
  provider: "google",
});
assert.equal(String(gg.id), String(gh.id), "same email is one account");
const stored = await L.findAccountById("gh_99");
assert.equal(String(stored.id), String(gh.id));
assert.equal(stored.githubId, "gh_99");
assert.equal(stored.googleId, "gg_99");

const resolved = await L.resolveSignedUser({ id: "gg_99", email });
assert.equal(String(resolved.id), String(gh.id));

await L.saveAccount({ id: "ghost_1", name: "PLAYER" });
await L.saveAccount({ id: "ghost_2", name: "Reconnect", login: "reconnect" });
await L.saveAccount({ id: "real_1", email: "real@example.com", name: "Ada", login: "ada" });
const snap = await L.heartbeat({ id: gh.id, email, name: "Octo" });
const names = snap.online.map((p) => p.name);
assert.ok(!names.some((n) => /^(PLAYER|Reconnect)$/i.test(n)), "ghost labels stay off the invite list");
assert.ok(snap.online.some((p) => p.email === "real@example.com"), "real accounts appear");
console.log("ok account link");
