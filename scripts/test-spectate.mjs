delete process.env.REDIS_URL;

const assert = (await import("node:assert/strict")).default;
const L = await import("../server/lobby.mjs");
const { loadMods } = await import("../server/game-mods.mjs");

const host = { id: "spec_host", name: "Host", email: "host@example.com" };
const fan = { id: "spec_fan", name: "Fan", email: "fan@example.com" };

await L.leaveRoom(host.id);
await L.leaveRoom(fan.id);
await L.touchPresence(host, "/play/ttt");
await L.touchPresence(fan, "/play/ttt");

const opened = await L.adjustCpu(host, "ttt", "open");
assert.ok(opened.room?.id, "cpu table opens");
const added = await L.adjustCpu(host, "ttt", "add");
assert.equal(added.room.seats.length, 2);
const started = await L.applyRoomAction(host, added.room.id, { type: "ready" });
assert.equal(started.view.phase, "play", "ready starts the cpu match");

await L.touchPresence(host, "/play/ttt");
const roster = await L.snapshot(fan.id);
const row = roster.online.find((p) => p.id === host.id);
assert.ok(row?.roomId, "invite list shows the host in a game");
assert.equal(row.online, true);

const watching = await L.spectateUser(fan, host.id);
assert.equal(watching.room?.spectate, true);
assert.ok((watching.room.tape?.length || 0) >= 1, "watch has a timeline");
assert.equal(watching.room.view.phase, "play");
assert.ok(watching.room.tape[0].views?.watch, "the table view is on every frame");
assert.ok(watching.room.tape[0].views[host.id], "a seat view is on every frame");

const hostStill = await L.snapshot(host.id);
assert.equal(hostStill.room?.id, added.room.id, "watching does not take the seat");
assert.equal(hostStill.room?.spectate, undefined);

const left = await L.leaveWatch(fan.id);
assert.equal(left.room, null, "exit watch is immediate");
const hostAfter = await L.snapshot(host.id);
assert.equal(hostAfter.room?.id, added.room.id, "exit watch does not forfeit the table");

async function waitCpu() {
  const cur = await L.snapshot(host.id);
  return L.watchLobby(host, cur.room?.seq || 0, -1, "", 900);
}

let guard = 0;
let view = hostAfter.room.view;
while (view.phase !== "over" && guard++ < 12) {
  const turn = view.players?.[view.turn];
  if (turn?.id === host.id) {
    const i = view.board.findIndex((cell) => !cell);
    assert.ok(i >= 0, "board has an empty cell");
    const step = await L.applyRoomAction(host, added.room.id, { type: "place", i });
    view = step.view;
  } else {
    const pumped = await waitCpu();
    view = pumped.room.view;
  }
}
assert.equal(view.phase, "over", "cpu match finishes");

const history = await L.listHistory(host.id);
assert.ok(history.some((row) => row.game === "ttt"), "the match is in the last 100");
const mine = history.find((row) => row.game === "ttt");
const tape = await L.loadHistoryTape(host, mine.id);
assert.ok(tape.tape.length >= 2, "recording can be scrubbed");
assert.equal(tape.tape[0].view.phase === "over", false);
assert.equal(tape.tape[tape.tape.length - 1].view.phase, "over");
assert.equal(tape.room.id.startsWith("replay:"), true);

const stats = await L.listStats(host.id);
assert.ok((stats.ttt?.played || 0) >= 1, "win rate is stored for the account");
assert.equal((stats.ttt?.wins || 0) + (stats.ttt?.draws || 0) <= stats.ttt.played, true);

const alpha = await L.upsertLinkedAccount({
  email: "career-a@example.com",
  githubId: "gh_career_a",
  name: "CareerA",
  login: "career-a",
});
const beta = await L.upsertLinkedAccount({
  email: "career-b@example.com",
  googleId: "gg_career_b",
  name: "CareerB",
  login: "career-b",
});
await L.touchPresence(beta, "/play/ttt");
const openedB = await L.adjustCpu(beta, "ttt", "open");
const addedB = await L.adjustCpu(beta, "ttt", "add");
const startedB = await L.applyRoomAction(beta, addedB.room.id, { type: "ready" });
assert.equal(startedB.view.phase, "play", "second account starts a match");
await L.leaveRoom(beta.id, addedB.room.id);
const betaStats = await L.listStats(beta.id);
assert.equal(betaStats.ttt?.played, 1, "a finished match counts on that login");
assert.equal(betaStats.ttt?.wins, 0, "leaving the match is a loss");
const lobbyTable = await L.adjustCpu(beta, "ttt", "open");
await L.leaveRoom(beta.id, lobbyTable.room.id);
const afterLobby = await L.listStats(beta.id);
assert.equal(afterLobby.ttt?.played, 1, "leaving the lobby is not a game");
await L.recordPracticeLoss(beta, "gomoku");
const afterPractice = await L.listStats(beta.id);
assert.equal(afterPractice.gomoku?.played, 1, "quitting practice is a loss");
assert.equal(afterPractice.gomoku?.wins, 0);
await L.saveAccount({ ...(await L.findAccountById(alpha.id)), chips: 40 });
await L.saveAccount({ ...(await L.findAccountById(beta.id)), chips: 90 });
const kept = await L.upsertLinkedAccount({
  email: "career-a@example.com",
  githubId: "gh_career_a",
  googleId: "gg_career_b",
  name: "CareerA",
  login: "career-a",
});
assert.equal(String(kept.id), String(alpha.id), "the older account is the one we keep");
assert.equal(kept.chips, 90, "chips still follow the account");
const followed = await L.listStats(alpha.id);
assert.equal(followed.ttt?.played, 1, "win rate follows the account across logins");
assert.equal(followed.gomoku?.played, 1, "practice losses follow the account too");
const fromOtherLogin = await L.listStats(beta.id);
assert.equal(fromOtherLogin.ttt?.played, 1, "the old login reads the same career");
assert.equal(fromOtherLogin.gomoku?.wins, 0);
const followedHist = await L.listHistory(alpha.id);
assert.ok(followedHist.some((row) => row.game === "ttt"), "match history follows the account too");

const stayA = await L.upsertLinkedAccount({
  email: "stay-a@example.com",
  githubId: "gh_stay_a",
  name: "StayA",
  login: "stay-a",
});
const stayB = await L.upsertLinkedAccount({
  email: "stay-b@example.com",
  googleId: "gg_stay_b",
  name: "StayB",
  login: "stay-b",
});
await L.touchPresence(stayA, "/play/c4");
await L.touchPresence(stayB, "/play/c4");
await L.adjustCpu(stayA, "c4", "open");
const mods = await loadMods();
const invite = await L.createInvite(stayA, stayB.id, "c4");
await L.respondInvite(stayB, invite.id, true, mods);
const duelId = (await L.snapshot(stayA.id)).room.id;
await L.applyRoomAction(stayA, duelId, { type: "ready" });
const duel = await L.applyRoomAction(stayB, duelId, { type: "ready" });
assert.equal(duel.view.phase, "play", "two humans start");
await L.leaveRoom(stayB.id, duelId);
const leaver = await L.listStats(stayB.id);
const stayer = await L.listStats(stayA.id);
assert.equal(leaver.c4?.played, 1, "the player who quits is recorded");
assert.equal(leaver.c4?.wins, 0, "quitting is a loss");
assert.equal(stayer.c4?.played, 1, "the player who stays is recorded");
assert.equal(stayer.c4?.wins, 1, "the player who is awarded the win gets a win");
await L.leaveRoom(stayA.id, duelId);

const flip = await L.upsertLinkedAccount({
  email: "flip-quit@example.com",
  githubId: "gh_flip_quit",
  name: "FlipQuit",
  login: "flip-quit",
});
await L.touchPresence(flip, "/play/flip7");
await L.adjustCpu(flip, "flip7", "open");
await L.adjustCpu(flip, "flip7", "add");
const flipTable = await L.adjustCpu(flip, "flip7", "add");
const flipStart = await L.applyRoomAction(flip, flipTable.room.id, { type: "ready" });
assert.notEqual(flipStart.view.phase, "lobby", "flip7 match has started");
await L.leaveRoom(flip.id, flipTable.room.id);
const flipStats = await L.listStats(flip.id);
assert.equal(flipStats.flip7?.played, 1, "leaving a game that keeps going is still a loss");
assert.equal(flipStats.flip7?.wins, 0);

console.log("ok", { frames: tape.tape.length, records: history.length, career: stats.ttt, followed: followed.ttt });
