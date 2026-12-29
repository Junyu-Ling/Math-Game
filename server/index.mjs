import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { WebSocketServer } from "ws";
import { applyAction, ARRANGE_MS, finishArrange, startCodaMatch, viewFor } from "./coda-engine.mjs";
import {
  fetchGithubIdentity,
  exchangeGithubCode,
  createOauthState,
  githubAuthorizeUrl,
  githubReady,
  oauthUrls,
  setOauthStateCookie,
  verifyOauthState,
} from "./github-auth.mjs";
import { beginGoogleLogin, fetchGoogleIdentity, googleReady, googleStateOk, googleUrls } from "./google-auth.mjs";
import { mailConfigured, sendCodeMail } from "./mail.mjs";
import {
  adjustCpu,
  applyRoomAction,
  createInvite,
  enqueueMatch,
  heartbeat,
  joinSnakeWorld,
  leaveQueue,
  leaveRoom,
  recordPracticeLoss,
  spectateUser,
  listHistory,
  listStats,
  loadHistoryTape,
  lobbyStoreKind,
  findAccountByEmail,
  findAccountById,
  rememberPlayer,
  respondInvite,
  saveAccount,
  updateAccountProfile,
  setGodView,
  readLawnSave,
  writeLawnSave,
  snapshot,
  markAway,
  watchLobby,
  purgeRetiredAccounts,
  claimCodeSend,
  upsertLinkedAccount,
  resolveSignedUser,
} from "./lobby.mjs";
import { accountForEmailCode, consumeEmailCode, requestEmailCode } from "./email-login.mjs";
import { loadMods } from "./game-mods.mjs";
import { withAdminFlags } from "./admin.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 8787);
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const DATA = path.join(__dirname, "data", "users.json");

fs.mkdirSync(path.dirname(DATA), { recursive: true });
if (!fs.existsSync(DATA)) fs.writeFileSync(DATA, "[]");

const redis = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379", {
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  connectTimeout: 4000,
  retryStrategy(times) {
    return Math.min(4000, 400 * times);
  },
  reconnectOnError(err) {
    return /ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|NR_CLOSED/i.test(String(err?.message || ""));
  },
});
let redisReady = false;
const memKv = new Map();
const memQueue = [];

redis.on("ready", () => {
  redisReady = true;
  console.log("Redis 已连接，验证码与匹配走 Redis。");
});
redis.on("close", () => {
  redisReady = false;
});
redis.on("error", (err) => {
  redisReady = false;
  const msg = String(err?.message || err || "");
  if (msg.includes("ECONNREFUSED") || msg.includes("ENOTFOUND")) return;
  console.error("Redis：", msg);
});

function memSet(key, value, ttlSec) {
  memKv.set(key, { value, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
}
function memGet(key) {
  const hit = memKv.get(key);
  if (!hit) return null;
  if (hit.exp && Date.now() > hit.exp) {
    memKv.delete(key);
    return null;
  }
  return hit.value;
}

async function cacheSet(key, value, ttlSec = 600) {
  if (redisReady) {
    try {
      await redis.set(key, value, "EX", ttlSec);
      return;
    } catch {
      redisReady = false;
    }
  }
  memSet(key, value, ttlSec);
}

async function cacheGet(key) {
  if (redisReady) {
    try {
      return await redis.get(key);
    } catch {
      redisReady = false;
    }
  }
  return memGet(key);
}

async function cacheDel(key) {
  if (redisReady) {
    try {
      await redis.del(key);
      return;
    } catch {
      redisReady = false;
    }
  }
  memKv.delete(key);
}

const app = express();
app.use(cors());
app.use(express.json());

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

function readUsers() {
  return JSON.parse(fs.readFileSync(DATA, "utf8"));
}

function writeUsers(users) {
  try {
    fs.writeFileSync(DATA, JSON.stringify(users, null, 2));
  } catch (err) {
    console.error("无法写入用户文件（Vercel 上属正常）：", err.message);
  }
}

function signUser(user) {
  return jwt.sign(publicUser(user), JWT_SECRET, { expiresIn: "30d" });
}

function publicUser(u) {
  return {
    id: u.id == null ? u.id : String(u.id),
    email: u.email,
    chips: u.chips,
    createdAt: u.createdAt,
    provider: u.provider || (u.githubId ? "github" : "email"),
    login: u.login || "",
    name: u.name || "",
    avatar: u.avatar || "",
    gender: u.gender === "male" || u.gender === "female" || u.gender === "private" ? u.gender : "",
    githubId: u.githubId || "",
    googleId: u.googleId || "",
    ...withAdminFlags(u),
  };
}

async function upsertGithubUser(identity) {
  const user = await upsertLinkedAccount(identity);
  const users = readUsers();
  const idx = users.findIndex((u) => String(u.id) === String(user.id) || (user.email && u.email === user.email));
  if (idx >= 0) users[idx] = { ...users[idx], ...user };
  else users.push(user);
  writeUsers(users);
  return user;
}

async function upsertGoogleUser(identity) {
  const user = await upsertLinkedAccount(identity);
  const users = readUsers();
  const idx = users.findIndex((u) => String(u.id) === String(user.id) || (user.email && u.email === user.email));
  if (idx >= 0) users[idx] = { ...users[idx], ...user };
  else users.push(user);
  writeUsers(users);
  return user;
}

function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { ...payload, id: String(payload.id) };
    resolveSignedUser(req.user)
      .then((user) => {
        req.user = user;
        next();
      })
      .catch(() => next());
  } catch {
    res.status(401).json({ error: "Not signed in" });
  }
}

app.get("/api/health", async (_req, res) => {
  res.json({
    ok: true,
    redis: redisReady ? "PONG" : "memory",
    smtp: mailConfigured(),
    github: githubReady(),
    google: googleReady(),
    match: true,
    lobby: true,
    lobbyStore: lobbyStoreKind(),
    ws: "",
  });
});

app.get("/api/auth/github/start", (req, res) => {
  if (!githubReady()) {
    return res.status(503).send("GitHub login is not configured. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in server/.env.");
  }
  const { callbackUrl } = oauthUrls(req);
  const state = createOauthState();
  setOauthStateCookie(req, res, state);
  res.redirect(githubAuthorizeUrl(state, callbackUrl));
});

app.get("/api/auth/github/callback", async (req, res) => {
  const { frontend, callbackUrl } = oauthUrls(req);
  const fail = (code) => res.redirect(`${frontend}/login?gh_error=${encodeURIComponent(code)}`);
  if (!githubReady()) return fail("config");
  if (req.query.error) return fail(req.query.error === "access_denied" ? "denied" : "server");
  const code = String(req.query.code || "");
  const state = String(req.query.state || "");
  if (!code) return fail("missing_code");
  if (!verifyOauthState(req, state)) return fail("bad_state");
  try {
    const access = await exchangeGithubCode(code, callbackUrl);
    const identity = await fetchGithubIdentity(access);
    const user = await upsertGithubUser(identity);
    const token = signUser(user);
    res.redirect(`${frontend}/auth/callback#token=${encodeURIComponent(token)}`);
  } catch (err) {
    console.error("[auth/github]", err.message);
    return fail("server");
  }
});

app.get("/api/auth/google/start", (req, res) => {
  if (!googleReady()) {
    return res
      .status(503)
      .send("Google login is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server/.env.");
  }
  res.redirect(beginGoogleLogin(req, res));
});

app.get("/api/auth/google/callback", async (req, res) => {
  const { frontend, callbackUrl } = googleUrls(req);
  const fail = (code) => res.redirect(`${frontend}/login?google_error=${encodeURIComponent(code)}`);
  if (!googleReady()) return fail("config");
  if (req.query.error) return fail(req.query.error === "access_denied" ? "denied" : "server");
  const code = String(req.query.code || "");
  const state = String(req.query.state || "");
  if (!code) return fail("missing_code");
  if (!googleStateOk(req, state)) return fail("bad_state");
  try {
    const identity = await fetchGoogleIdentity(code, callbackUrl);
    const user = await upsertGoogleUser(identity);
    const token = signUser(user);
    res.redirect(`${frontend}/auth/callback#token=${encodeURIComponent(token)}`);
  } catch (err) {
    console.error("[auth/google]", err.message);
    return fail("server");
  }
});

app.post("/api/auth/register", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Invalid email" });
  }
  if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });
  if (readUsers().some((u) => u.email === email)) {
    return res.status(400).json({ error: "That email is already registered" });
  }
  if (await findAccountByEmail(email)) {
    return res.status(400).json({ error: "That email is already registered" });
  }
  const claim = await claimCodeSend("register", email);
  if (!claim.ok) {
    return res.status(429).json({ error: `Wait ${claim.wait}s before asking for another code` });
  }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const hash = bcrypt.hashSync(password, 10);
  await cacheSet(`verify:${email}`, JSON.stringify({ hash, code, sentAt: claim.sentAt || Date.now() }), 600);
  const sent = await sendCodeMail(email, code, "Your Verification Code – Welcome to BiteByte");
  if (sent) {
    res.json({
      needCode: true,
      cooldownSec: 60,
      hint: "A code was sent to your email. It expires in 10 minutes. You can request another in 60 seconds.",
    });
    return;
  }
  console.log(`[mock mail] ${email} code = ${code}`);
  res.json({ needCode: true, cooldownSec: 60, hint: `未配置 SMTP，验证码是 ${code}` });
});

app.post("/api/auth/verify", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const code = String(req.body?.code || "");
  const raw = await cacheGet(`verify:${email}`);
  if (!raw) return res.status(400).json({ error: "验证码不存在或已过期" });
  const pending = JSON.parse(raw);
  if (pending.code !== code) return res.status(400).json({ error: "验证码不正确" });
  const users = readUsers();
  const user = {
    id: `u_${Date.now()}`,
    email,
    passwordHash: pending.hash,
    chips: 1000,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  writeUsers(users);
  await cacheDel(`verify:${email}`);
  await saveAccount(user);
  const token = signUser(user);
  res.json({ token, user: publicUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = readUsers().find((u) => u.email === email);
  if (!user) return res.status(400).json({ error: "邮箱或密码错误" });
  if (!user.passwordHash) {
    return res.status(400).json({
      error: user.githubId
        ? "该账号请用 GitHub 登录"
        : user.googleId
          ? "该账号请用 Google 登录"
          : "该账号请用邮箱验证码登录",
    });
  }
  if (!bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(400).json({ error: "邮箱或密码错误" });
  }
  await rememberPlayer(user);
  const token = signUser(user);
  res.json({ token, user: publicUser(user) });
});

app.post("/api/auth/email-code", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "邮箱格式不对" });
    }
    res.json(await requestEmailCode(email));
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || "发送失败" });
  }
});

app.post("/api/auth/email-login", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const code = String(req.body?.code || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "邮箱格式不对" });
    }
    await consumeEmailCode(email, code);
    let user = readUsers().find((u) => String(u.email || "").toLowerCase() === email);
    if (!user) user = await findAccountByEmail(email);
    if (user) await saveAccount(user);
    else user = await accountForEmailCode(email);
    const users = readUsers();
    const idx = users.findIndex((u) => u.id === user.id || String(u.email || "").toLowerCase() === email);
    const { passwordHash, ...rest } = user;
    if (idx >= 0) {
      const prev = users[idx];
      users[idx] = { ...prev, ...rest, passwordHash: passwordHash || prev.passwordHash };
    } else {
      users.push(passwordHash ? { ...rest, passwordHash } : rest);
    }
    writeUsers(users);
    const signed = users[idx >= 0 ? idx : users.length - 1];
    const token = signUser(signed);
    res.json({ token, user: publicUser(signed) });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || "登录失败" });
  }
});

app.get("/api/me", auth, async (req, res) => {
  let stored = null;
  try {
    stored = readUsers().find((u) => String(u.id) === String(req.user.id)) || null;
  } catch {
    stored = null;
  }
  if (!stored) {
    try {
      stored = await Promise.race([
        findAccountById(String(req.user.id)).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
    } catch {
      stored = null;
    }
  }
  const user = publicUser(stored || req.user);
  const exp = Number(req.user.exp || 0) * 1000;
  const refresh = !exp || exp - Date.now() < 14 * 24 * 3600 * 1000;
  res.json(refresh ? { user, token: signUser(user) } : { user });
});

function dropDemoUsers() {
  const users = readUsers().filter((u) => {
    const email = String(u.email || "").toLowerCase();
    return email !== "player1@axiom.local" && email !== "player2@axiom.local";
  });
  if (users.length !== readUsers().length) writeUsers(users);
  return users;
}

dropDemoUsers();
void purgeRetiredAccounts()
  .then(() => Promise.all(readUsers().map((u) => saveAccount(u))))
  .catch(() => {});

const QUEUE = "queue:coda";
const ENQUEUE = `
redis.call('LPUSH', KEYS[1], ARGV[1])
if redis.call('LLEN', KEYS[1]) >= 2 then
  return { redis.call('RPOP', KEYS[1]), redis.call('RPOP', KEYS[1]) }
end
return nil
`;

const rooms = new Map();
const sockets = new Map();
const userRoom = new Map();

function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function displayName(email) {
  return String(email || "PLAYER").split("@")[0].toUpperCase();
}

function persistRoom(room) {
  return cacheSet(
    `room:${room.id}`,
    JSON.stringify({ id: room.id, seats: room.seats, state: room.state }),
    7200,
  );
}

function broadcast(room) {
  for (const uid of room.seats) {
    send(sockets.get(uid), {
      type: "state",
      roomId: room.id,
      view: viewFor(room.state, uid),
      arrangeEndsAt: room.endsAt ?? null,
    });
  }
}

function scheduleArrange(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.endsAt = null;
  if (room.state.phase !== "arrange") return;
  room.endsAt = Date.now() + ARRANGE_MS;
  room.timer = setTimeout(() => {
    room.state = finishArrange(room.state);
    persistRoom(room);
    scheduleArrange(room);
    broadcast(room);
  }, ARRANGE_MS);
}

async function createMatch(a, b) {
  const id = `coda_${Date.now().toString(36)}`;
  const state = startCodaMatch(
    Boolean(a.useJokers && b.useJokers),
    { id: a.userId, name: displayName(a.email), black: a.black, white: a.white },
    { id: b.userId, name: displayName(b.email), black: b.black, white: b.white },
  );
  const room = { id, seats: [a.userId, b.userId], state, timer: null, endsAt: null };
  rooms.set(id, room);
  userRoom.set(a.userId, id);
  userRoom.set(b.userId, id);
  scheduleArrange(room);
  await persistRoom(room);
  send(sockets.get(a.userId), { type: "matched", roomId: id, youId: a.userId });
  send(sockets.get(b.userId), { type: "matched", roomId: id, youId: b.userId });
  broadcast(room);
}

async function enqueuePlayer(ticket) {
  await leaveCodaQueue(ticket.userId);
  if (redisReady) {
    try {
      const pair = await redis.eval(ENQUEUE, 1, QUEUE, JSON.stringify(ticket));
      if (!pair) return false;
      const [rawA, rawB] = pair;
      if (!rawA || !rawB) return false;
      await createMatch(JSON.parse(rawA), JSON.parse(rawB));
      return true;
    } catch {
      redisReady = false;
    }
  }
  memQueue.push(ticket);
  if (memQueue.length < 2) return false;
  const a = memQueue.shift();
  const b = memQueue.shift();
  await createMatch(a, b);
  return true;
}

async function leaveCodaQueue(userId) {
  for (let i = memQueue.length - 1; i >= 0; i--) {
    if (memQueue[i].userId === userId) memQueue.splice(i, 1);
  }
  if (!redisReady) return;
  try {
    const items = await redis.lrange(QUEUE, 0, -1);
    for (const raw of items) {
      try {
        if (JSON.parse(raw).userId === userId) await redis.lrem(QUEUE, 0, raw);
      } catch {
        /* skip */
      }
    }
  } catch {
    redisReady = false;
  }
}

app.patch("/api/me", auth, async (req, res) => {
  try {
    const saved = await updateAccountProfile(req.user, req.body || {});
    const users = readUsers();
    const idx = users.findIndex((u) => String(u.id) === String(saved.id));
    if (idx >= 0) {
      const prev = users[idx];
      users[idx] = { ...prev, ...saved, passwordHash: saved.passwordHash || prev.passwordHash };
    } else {
      users.push(saved);
    }
    writeUsers(users);
    const user = publicUser(users[idx >= 0 ? idx : users.length - 1]);
    res.json({ user, token: signUser(user) });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not save" });
  }
});

app.get("/api/me/lawn", auth, async (req, res) => {
  try {
    res.json({ save: await readLawnSave(req.user) });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not load" });
  }
});

app.put("/api/me/lawn", auth, async (req, res) => {
  try {
    res.json({ save: await writeLawnSave(req.user, req.body || {}) });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not save" });
  }
});

app.patch("/api/me/god", auth, async (req, res) => {
  try {
    const saved = await setGodView(req.user, Boolean(req.body?.on));
    const users = readUsers();
    const idx = users.findIndex((u) => String(u.id) === String(saved.id));
    if (idx >= 0) users[idx] = { ...users[idx], ...saved, passwordHash: saved.passwordHash || users[idx].passwordHash };
    else users.push(saved);
    writeUsers(users);
    const user = publicUser(saved);
    res.json({ user, token: signUser(user) });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not save" });
  }
});

app.patch("/api/me/chips", auth, (req, res) => {
  const chips = Number(req.body?.chips);
  if (!Number.isFinite(chips) || chips < 0) {
    return res.status(400).json({ error: "筹码不合法" });
  }
  const users = readUsers();
  const user = users.find((u) => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "用户不存在" });
  user.chips = Math.floor(chips);
  writeUsers(users);
  res.json({ user: publicUser(user) });
});

app.get("/api/lobby", auth, async (req, res) => {
  try {
    const href = String(req.query.href || "");
    if (String(req.query.watch || "") === "1") {
      return res.json(
        await watchLobby(
          req.user,
          Number(req.query.seq || 0),
          Number(req.query.invites ?? -1),
          href,
          8000,
          Number(req.query.queue || -1),
          Number(req.query.presence ?? -1),
        ),
      );
    }
    res.json(await heartbeat(req.user, href, String(req.query.light || "") === "1"));
  } catch (err) {
    if (err?.message === "Lobby store unavailable") {
      return res.status(503).json({ error: "Lobby store unavailable" });
    }
    res.status(400).json({ error: err.message || "失败" });
  }
});

app.post("/api/lobby", auth, async (req, res) => {
  try {
    const op = String(req.body?.op || "");
    if (op === "invite") {
      const invite = await createInvite(req.user, String(req.body.toId || ""), String(req.body.game || ""), req.body.meta || {});
      return res.json({ invite, ...(await snapshot(req.user.id)) });
    }
    if (op === "respond") {
      const mods = await loadMods();
      const result = await respondInvite(req.user, String(req.body.id || ""), Boolean(req.body.accept), mods);
      return res.json({ ...(await snapshot(req.user.id)), ...result });
    }
    if (op === "action") {
      const room = await applyRoomAction(req.user, String(req.body.roomId || ""), req.body.action);
      return res.json({ room });
    }
    if (op === "cpu") {
      const mods = await loadMods();
      const result = await adjustCpu(req.user, String(req.body.game || ""), String(req.body.mode || "add"), mods, req.body.meta || {});
      return res.json({ ...(await snapshot(req.user.id)), ...result });
    }
    if (op === "leave") {
      return res.json(await leaveRoom(req.user.id, req.body?.roomId || null));
    }
    if (op === "practiceLoss") {
      return res.json(await recordPracticeLoss(req.user, String(req.body?.game || "")));
    }
    if (op === "spectate") {
      return res.json(await spectateUser(req.user, String(req.body.targetId || "")));
    }
    if (op === "history") {
      const history = await listHistory(req.user.id);
      const stats = await listStats(req.user.id);
      return res.json({ history, stats });
    }
    if (op === "tape") {
      return res.json(await loadHistoryTape(req.user, String(req.body.matchId || "")));
    }
    if (op === "queue") {
      return res.json(await enqueueMatch(req.user, String(req.body.game || ""), req.body.meta || {}));
    }
    if (op === "snakeJoin") {
      return res.json(await joinSnakeWorld(req.user, req.body?.hue));
    }
    if (op === "unqueue") {
      await leaveQueue(req.user.id);
      return res.json(await snapshot(req.user.id, true));
    }
    if (op === "away") {
      await markAway(req.user);
      return res.json({ ok: true });
    }
    res.status(400).json({ error: "未知操作" });
  } catch (err) {
    if (err?.message === "Lobby store unavailable") {
      return res.status(503).json({ error: "Lobby store unavailable" });
    }
    res.status(400).json({ error: err.message || "失败" });
  }
});

const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url || "/", "http://localhost");
  let user;
  try {
    user = jwt.verify(url.searchParams.get("token") || "", JWT_SECRET);
  } catch {
    send(ws, { type: "error", error: "未登录，无法匹配。" });
    ws.close();
    return;
  }
  const account = readUsers().find((u) => String(u.id) === String(user.id)) || (user.githubId || user.id ? user : null);
  if (!account) {
    send(ws, { type: "error", error: "用户不存在" });
    ws.close();
    return;
  }

  const prev = sockets.get(user.id);
  if (prev && prev !== ws) prev.close();
  sockets.set(user.id, ws);

  const existing = userRoom.get(user.id);
  if (existing && rooms.get(existing)) {
    const room = rooms.get(existing);
    send(ws, { type: "matched", roomId: room.id, youId: user.id });
    send(ws, { type: "state", roomId: room.id, view: viewFor(room.state, user.id), arrangeEndsAt: room.endsAt ?? null });
  }

  ws.on("message", async (buf) => {
    let msg;
    try {
      msg = JSON.parse(String(buf));
    } catch {
      return;
    }
    if (msg.type === "queue") {
      if (userRoom.get(user.id) && rooms.get(userRoom.get(user.id))) {
        send(ws, { type: "error", error: "你已在一局中。" });
        return;
      }
      const ticket = {
        userId: user.id,
        email: account.email,
        black: Math.max(0, Math.min(4, Number(msg.black) || 2)),
        white: Math.max(0, Math.min(4, Number(msg.white) || 2)),
        useJokers: Boolean(msg.useJokers),
      };
      if (ticket.black + ticket.white !== 4) {
        ticket.white = 4 - ticket.black;
      }
      send(ws, { type: "queued" });
      await enqueuePlayer(ticket);
      return;
    }
    if (msg.type === "leave") {
      await leaveCodaQueue(user.id);
      const rid = userRoom.get(user.id);
      if (rid) {
        const room = rooms.get(rid);
        if (room && room.state.phase !== "over") {
          room.state = {
            ...room.state,
            phase: "over",
            winnerId: room.seats.find((id) => id !== user.id) || null,
            log: [...room.state.log, { id: `l-${Date.now()}`, text: `${displayName(account.email)} 离开，对手获胜。` }],
          };
          broadcast(room);
        }
        userRoom.delete(user.id);
      }
      send(ws, { type: "left" });
      return;
    }
    if (msg.type === "action") {
      const room = rooms.get(msg.roomId);
      if (!room || !room.seats.includes(user.id)) return;
      const before = room.state;
      room.state = applyAction(room.state, user.id, msg.action);
      if (room.state === before) return;
      if (room.state.phase === "arrange" && before.phase !== "arrange") scheduleArrange(room);
      await persistRoom(room);
      broadcast(room);
    }
  });

  ws.on("close", () => {
    if (sockets.get(user.id) === ws) sockets.delete(user.id);
    leaveCodaQueue(user.id);
  });
});

httpServer.listen(PORT, () => {
  console.log(`AXIOM API  http://localhost:${PORT}`);
  console.log(`WebSocket  ws://localhost:${PORT}/ws`);
  console.log(mailConfigured() ? "SMTP 已配置" : "未配置 SMTP：验证码会显示在注册页，并打印在本终端");
  console.log(githubReady() ? "GitHub 登录已配置" : "未配置 GitHub：在 server/.env 填写 GITHUB_CLIENT_ID / SECRET");
  console.log(googleReady() ? "Google 登录已配置" : "未配置 Google：在 server/.env 填写 GOOGLE_CLIENT_ID / SECRET");
});
