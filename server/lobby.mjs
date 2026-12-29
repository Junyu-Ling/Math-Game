import Redis from "ioredis";
import { loadMods } from "./game-mods.mjs";
import { godViewOn, isAdminEmail } from "./admin.mjs";
import { rapfiAvailable, rapfiSuggest } from "./rapfi.mjs";
import { SOLO_GAMES, WORLD_GAMES, applyForfeit, isLiveMatchState, isLobbyState, isMatchOver, withForfeitView } from "./forfeit.mjs";

const SNAKE_WORLD_ID = "snake-world";

const ONLINE_SEC = 8;
// A live match must not end because a poll was a few seconds late. The presence record
// outlives the "online" dot, and a seated player is only forfeited after this long a gap.
const PRESENCE_TTL_SEC = 240;
const MATCH_ABSENT_MS = 180_000;
const INVITE_SEC = 60;
const ROOM_SEC = 7200;
// Heartbeats refresh this. Keep it long: background tabs throttle timers to ~1 min,
// and a 60s ticket made a long search look like you had left the queue.
const QUEUE_TTL = 6 * 3600;
const INVITE_COOLDOWN_MS = 5000;
const USER_SEC = 90 * 24 * 3600;
const PAIR_LUA = `
local needle = ARGV[4]
if needle ~= '' then
  local items = redis.call('LRANGE', KEYS[1], 0, -1)
  for _, raw in ipairs(items) do
    if string.find(raw, needle, 1, true) then
      redis.call('LREM', KEYS[1], 0, raw)
    end
  end
end
redis.call('LPUSH', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]) or 21600)
local n = tonumber(ARGV[3])
if redis.call('LLEN', KEYS[1]) >= n then
  local out = {}
  for i = 1, n do out[i] = redis.call('RPOP', KEYS[1]) end
  return out
end
return false
`;

const mem = new Map();
/** Keys whose latest write is only in memory because Redis rejected the command. */
const dirty = new Set();
/** Keys deleted locally while Redis was unreachable, so a stale GET cannot bring them back. */
const tombs = new Set();
let redis = null;
let redisTried = false;

const REDIS_TRANSIENT = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN|ENOTFOUND|NR_CLOSED|SocketClosed|Connection is closed|stream isn't writeable|Command timed out/i;

if (!globalThis.__axiomRedisGuard) {
  globalThis.__axiomRedisGuard = true;
  process.on("unhandledRejection", (err) => {
    console.error("[lobby] unhandledRejection", err);
  });
  process.on("uncaughtException", (err) => {
    console.error("[lobby] uncaughtException", err);
    if (REDIS_TRANSIENT.test(String(err?.message || err || ""))) return;
    console.error("[lobby] fatal exception, exiting");
    process.exit(1);
  });
}
let modsCache = null;

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

const CPU_NAMES = ["CPU", "CPU 2", "CPU 3", "CPU 4", "CPU 5", "CPU 6", "CPU 7", "CPU 8", "CPU 9", "CPU 10", "CPU 11", "CPU 12", "CPU 13", "CPU 14", "CPU 15"];

function tableMax(game) {
  if (game === "flip7") return 16;
  if (game === "werewolf") return 8;
  if (game === "gomoku" || game === "ecard" || game === "bj" || game === "m24" || game === "holdem" || game === "ttt" || game === "c4")
    return 2;
  return 4;
}

function minStart(game) {
  if (game === "werewolf") return 4;
  return 2;
}

function isCpuId(id) {
  return /^(cpu|bot|ai)/i.test(String(id || ""));
}

function humanSeatIds(seats) {
  return (seats || []).filter((id) => !isCpuId(id));
}

function isCpuPlayer(p) {
  return Boolean(p && (p.human === false || isCpuId(p.id)));
}

function nextCpu(seats) {
  const used = new Set((seats || []).map(String));
  let i = 1;
  while (used.has(`cpu-${i}`)) i += 1;
  const n = [...used].filter(isCpuId).length;
  return { id: `cpu-${i}`, name: CPU_NAMES[n] || `CPU ${n + 1}`, human: false };
}

function peopleFromSeats(rec, extra) {
  return (rec.seats || []).map((id) => {
    const existing = rec.state?.players?.find((p) => p.id === id);
    const cpu = isCpuId(id);
    if (existing) return { id, name: existing.name, human: !cpu && existing.human !== false };
    if (extra && extra.id === id) return { id, name: extra.name, human: extra.human !== false && !cpu };
    if (cpu) return { id, name: "CPU", human: false };
    return { id, name: "Player", human: true };
  });
}

/**
 * Circuit breaker. When Redis rejects us outright (Upstash "max requests limit exceeded", auth
 * lost, read-only…) every call used to fail one by one and silently fall back to *this process's*
 * memory — so presence, seats and queues ended up half in Redis, half in memory, and players
 * stopped seeing each other / matching. While tripped the whole lobby runs on memory consistently,
 * and Redis is probed again every REDIS_RETRY_MS.
 */
const REDIS_RETRY_MS = 60_000;
const REDIS_FATAL = /max requests limit|max daily request|NOAUTH|WRONGPASS|READONLY|OOM command|quota|exceeded/i;
let redisDownUntil = 0;
let redisDownReason = "";

function noteRedisError(err) {
  const msg = String(err?.message || err || "");
  if (!REDIS_FATAL.test(msg)) return;
  if (Date.now() >= redisDownUntil) {
    console.warn(`[lobby] Redis unavailable (${msg.slice(0, 120)}). Using in-memory lobby for ${REDIS_RETRY_MS / 1000}s.`);
  }
  redisDownUntil = Date.now() + REDIS_RETRY_MS;
  redisDownReason = msg;
}

let lastRedisLog = 0;
function noteRedisTransient(err) {
  noteRedisError(err);
  const msg = String(err?.message || err || "");
  if (!REDIS_TRANSIENT.test(msg) && !REDIS_FATAL.test(msg)) return;
  if (Date.now() - lastRedisLog < 5000) return;
  lastRedisLog = Date.now();
  console.warn(`[lobby] Redis command failed (${msg.slice(0, 160)}). Keeping the last room write.`);
}

export function redisHealthy() {
  return Boolean(process.env.REDIS_URL) && Date.now() >= redisDownUntil;
}

export function redisDownInfo() {
  return Date.now() < redisDownUntil ? redisDownReason : "";
}

export function lobbyStoreKind() {
  return redisHealthy() ? "redis" : "memory";
}

function client() {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (Date.now() < redisDownUntil) return null;
  if (!redis && !redisTried) {
    redisTried = true;
    const tls = url.startsWith("rediss://") ? { rejectUnauthorized: true } : undefined;
    redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      // A cold function fires its first command before the socket is up. With the queue off that
      // command died with "Stream isn't writeable", so matching, login codes and the roster all
      // failed on every cold start. Keep the offline queue on across reconnects so a brief
      // drop does not make the caller write the match queue into this process's memory.
      enableOfflineQueue: true,
      connectTimeout: 4000,
      lazyConnect: false,
      retryStrategy(times) {
        return Math.min(2000, 200 * times);
      },
      reconnectOnError(err) {
        return REDIS_TRANSIENT.test(String(err?.message || err || ""));
      },
      tls,
    });
    redis.on("error", (err) => noteRedisTransient(err));
    redis.on("ready", () => {
      // Keep the offline queue on. Turning it off made a brief reconnect fail the
      // in-flight match command, and the caller then wrote the queue into this
      // process's memory while the other player was still on Redis.
      if (redis) redis.options.enableOfflineQueue = true;
    });
    // Command rejections (quota, auth…) never reach the 'error' event — watch them here.
    const send = redis.sendCommand.bind(redis);
    redis.sendCommand = (cmd, stream) => {
      const p = send(cmd, stream);
      if (p && typeof p.catch === "function") p.catch((err) => noteRedisTransient(err));
      return p;
    };
  }
  return redis;
}

function memGet(key) {
  const row = mem.get(key);
  if (!row) return null;
  if (row.exp && Date.now() > row.exp) {
    mem.delete(key);
    return null;
  }
  return row.raw;
}

function memSet(key, raw, ttlSec) {
  mem.set(key, { raw, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retry a Redis command. A configured store must not silently split onto process memory. */
async function withRedis(op, tries = 3) {
  let last = null;
  const n = Math.max(1, Number(tries) || 3);
  for (let i = 0; i < n; i++) {
    const r = client();
    if (!r) return undefined;
    try {
      return await op(r);
    } catch (err) {
      last = err;
      noteRedisTransient(err);
      if (i + 1 < n) await waitMs(40 * (i + 1));
    }
  }
  if (process.env.REDIS_URL && redisHealthy()) throw new Error("Lobby store unavailable");
  void last;
  return undefined;
}

/** One Redis round trip for a batch of commands. Sequential GETs were ~160ms each. */
async function redisPipe(build) {
  if (!client()) return null;
  return withRedis(async (r) => {
    const pipe = r.pipeline();
    build(pipe);
    const rows = await pipe.exec();
    if (!rows) throw new Error("Redis pipeline failed");
    for (const row of rows) {
      if (row && row[0]) throw row[0];
    }
    return rows.map((row) => (row ? row[1] : null));
  });
}

async function kvGet(key) {
  if (dirty.has(key)) {
    const local = memGet(key);
    if (local != null) return local;
    dirty.delete(key);
  }
  if (client()) {
    const v = await withRedis((r) => r.get(key));
    if (v !== undefined) return v;
  }
  if (tombs.has(key)) return null;
  return memGet(key);
}

async function kvSet(key, value, ttlSec) {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  tombs.delete(key);
  memSet(key, raw, ttlSec);
  dirty.add(key);
  if (!client()) return;
  const wrote = await withRedis(async (r) => {
    if (ttlSec) await r.set(key, raw, "EX", ttlSec);
    else await r.set(key, raw);
    return true;
  });
  if (wrote) dirty.delete(key);
}

async function kvSetNx(key, value, ttlSec) {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  const r = client();
  if (r) {
    try {
      const ok = ttlSec ? await r.set(key, raw, "EX", ttlSec, "NX") : await r.set(key, raw, "NX");
      return ok === "OK";
    } catch (err) {
      // A failed lock must not succeed in this process's memory. Two instances would
      // both rewrite the room and the later save would throw the other player's move away.
      noteRedisTransient(err);
      throw new Error("Lobby store unavailable");
    }
  }
  if (memGet(key) != null) return false;
  memSet(key, raw, ttlSec);
  return true;
}

const waiters = new Map();
const WAKE_CH = "axiom:wakepub";
let redisSub = null;

function wakeLocal(ids) {
  for (const id of ids) {
    const list = waiters.get(id);
    if (!list?.length) continue;
    waiters.delete(id);
    for (const fn of list) fn();
  }
}

function ensureSub() {
  const r = client();
  if (!r || redisSub) return redisSub;
  try {
    // The subscriber needs its queue: subscribe() right after duplicate() runs before the socket
    // is up, and the rejection was unhandled on every poll (the function then exited).
    redisSub = r.duplicate({ enableOfflineQueue: true });
    redisSub.on("error", () => {});
    redisSub.on("message", (_ch, payload) => {
      try {
        const ids = JSON.parse(String(payload || "[]"));
        if (Array.isArray(ids)) wakeLocal(ids.map(String));
      } catch {
        wakeLocal(String(payload || "").split(",").filter(Boolean));
      }
    });
    redisSub.subscribe(WAKE_CH).catch(() => {
      // Retry on the next poll instead of keeping a dead subscriber.
      try {
        redisSub?.disconnect();
      } catch {
        /* ignore */
      }
      redisSub = null;
    });
  } catch {
    redisSub = null;
  }
  return redisSub;
}

function waitLocal(userId, timeoutMs) {
  const id = String(userId);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      const list = waiters.get(id) || [];
      waiters.set(
        id,
        list.filter((fn) => fn !== onWake),
      );
      resolve(ok);
    };
    const onWake = () => finish(true);
    const t = setTimeout(() => finish(false), Math.max(0, timeoutMs));
    const list = waiters.get(id) || [];
    list.push(onWake);
    waiters.set(id, list);
  });
}

export async function wakeUsers(ids) {
  const uniq = [...new Set((ids || []).map(String).filter(Boolean))];
  if (!uniq.length) return;
  wakeLocal(uniq);
  const r = client();
  if (!r) return;
  try {
    const pipe = r.pipeline();
    for (const id of uniq) {
      pipe.lpush(`axiom:wakeq:${id}`, "1");
      pipe.ltrim(`axiom:wakeq:${id}`, 0, 7);
      pipe.expire(`axiom:wakeq:${id}`, 30);
    }
    pipe.publish(WAKE_CH, JSON.stringify(uniq));
    await pipe.exec();
  } catch {
    /* memory */
  }
}

export async function waitWake(userId, timeoutMs) {
  const id = String(userId);
  const r = client();
  ensureSub();
  const deadline = Date.now() + Math.max(0, timeoutMs);
  // Pub/sub only reaches the instance that holds the socket. On the hosted API that is
  // rarely the watcher, so a rival's move used to sit unseen until this wait ended (up to 8s).
  // Checking the wake list often keeps presence and table moves from sitting on a long poll.
  const pull = async () => {
    if (!r) return false;
    try {
      return Boolean(await r.lpop(`axiom:wakeq:${id}`));
    } catch {
      return false;
    }
  };
  if (await pull()) return true;
  while (Date.now() < deadline) {
    const slice = Math.min(120, deadline - Date.now());
    if (slice < 20) break;
    if (await waitLocal(id, slice)) return true;
    if (await pull()) return true;
  }
  return false;
}

async function kvDel(key) {
  mem.delete(key);
  dirty.delete(key);
  if (!client()) {
    tombs.delete(key);
    return;
  }
  const wrote = await withRedis((r) => r.del(key));
  if (wrote !== undefined) {
    tombs.delete(key);
    return;
  }
  tombs.add(key);
}

async function kvDelMany(keys) {
  const list = [...new Set((keys || []).map(String).filter(Boolean))];
  if (!list.length) return;
  for (const key of list) {
    mem.delete(key);
    dirty.delete(key);
  }
  if (client()) {
    const wrote = await redisPipe((pipe) => {
      for (const key of list) pipe.del(key);
    });
    if (wrote) {
      for (const key of list) tombs.delete(key);
      return;
    }
  }
  for (const key of list) await kvDel(key);
}

async function sadd(key, member, ttlSec) {
  if (client()) {
    const wrote = await withRedis(async (r) => {
      await r.sadd(key, member);
      if (ttlSec) await r.expire(key, ttlSec);
      return true;
    });
    if (wrote) return;
  }
  const cur = JSON.parse(memGet(key) || "[]");
  if (!cur.includes(member)) cur.push(member);
  memSet(key, JSON.stringify(cur), ttlSec || 0);
}

async function srem(key, member) {
  if (client()) {
    const wrote = await withRedis((r) => r.srem(key, member));
    if (wrote !== undefined) return;
  }
  const cur = JSON.parse(memGet(key) || "[]").filter((x) => x !== member);
  memSet(key, JSON.stringify(cur), 3600);
}

async function smembers(key) {
  if (client()) {
    const rows = await withRedis((r) => r.smembers(key));
    if (rows) return rows;
  }
  return JSON.parse(memGet(key) || "[]");
}

function memList(key) {
  try {
    const rows = JSON.parse(memGet(key) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function memListSave(key, rows, ttlSec) {
  memSet(key, JSON.stringify(rows), ttlSec || 0);
}

async function lpush(key, value, ttlSec = 120) {
  if (client()) {
    const wrote = await withRedis(async (r) => {
      await r.lpush(key, value);
      if (ttlSec) await r.expire(key, ttlSec);
      return true;
    });
    if (wrote) return;
  }
  const rows = memList(key);
  rows.unshift(value);
  memListSave(key, rows, ttlSec);
}

async function rpop(key) {
  if (client()) {
    const v = await withRedis((r) => r.rpop(key));
    if (v !== undefined) return v ?? null;
  }
  const rows = memList(key);
  const v = rows.pop();
  memListSave(key, rows, String(key).startsWith("axiom:q:") ? QUEUE_TTL : 120);
  return v ?? null;
}

async function rpush(key, value, ttlSec = 120) {
  if (client()) {
    const wrote = await withRedis(async (r) => {
      await r.rpush(key, value);
      if (ttlSec) await r.expire(key, ttlSec);
      return true;
    });
    if (wrote) return;
  }
  const rows = memList(key);
  rows.push(value);
  memListSave(key, rows, ttlSec);
}

async function llen(key) {
  if (client()) {
    const n = await withRedis((r) => r.llen(key));
    if (n !== undefined) return Number(n) || 0;
  }
  return memList(key).length;
}

async function lrangeAll(key) {
  if (client()) {
    const rows = await withRedis((r) => r.lrange(key, 0, -1));
    if (rows) return rows;
  }
  return memList(key);
}

async function lpushTrim(key, value, max, ttlSec) {
  const raw = JSON.stringify(value);
  const r = client();
  if (r) {
    try {
      await r.lpush(key, raw);
      await r.ltrim(key, 0, Math.max(0, max - 1));
      if (ttlSec) await r.expire(key, ttlSec);
      return;
    } catch {
      /* memory */
    }
  }
  const rows = memList(key);
  rows.unshift(raw);
  memListSave(key, rows.slice(0, max), ttlSec);
}

async function lremValue(key, value) {
  if (value == null || value === "") return;
  if (client()) {
    const wrote = await withRedis((r) => r.lrem(key, 0, value));
    if (wrote !== undefined) return;
  }
  memListSave(
    key,
    memList(key).filter((row) => row !== value),
    120,
  );
}

async function getMods() {
  if (!modsCache) modsCache = await loadMods();
  return modsCache;
}

function playerName(user) {
  const name = String(user?.name || "").trim();
  if (name && name !== "YOU" && name !== "PLAYER") return name;
  const login = String(user?.login || "").trim();
  if (login) return login;
  const email = String(user?.email || "").trim();
  const at = email.indexOf("@");
  const local = at > 0 ? email.slice(0, at) : email;
  if (local) return local;
  return name || "PLAYER";
}

function applyUsernames(view, faces) {
  if (!view || typeof view !== "object") return view;
  const byId = new Map((faces || []).map((f) => [String(f.id), playerName(f)]));
  if (!byId.size || !Array.isArray(view.players)) return view;
  return {
    ...view,
    players: view.players.map((p) => {
      if (!p || isCpuId(p.id)) return p;
      const n = byId.get(String(p.id));
      return n && n !== p.name ? { ...p, name: n } : p;
    }),
  };
}

async function readJson(key) {
  const raw = await kvGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Presence used to decide a forfeit. A Redis error must throw, not look like "this player is gone". */
async function readJsonLive(key) {
  const r = client();
  if (!r) return readJson(key);
  try {
    const raw = await r.get(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    noteRedisError(err);
    throw new Error("Lobby store unavailable");
  }
}

async function listPresence() {
  const ids = await smembers("axiom:online");
  const now = Date.now();
  const out = [];
  const r = client();
  if (r && ids.length) {
    try {
      const keys = ids.map((id) => `axiom:p:${id}`);
      const rows = await r.mget(...keys);
      for (let i = 0; i < ids.length; i++) {
        const raw = rows[i];
        if (!raw) {
          await srem("axiom:online", ids[i]);
          continue;
        }
        let p;
        try {
          p = JSON.parse(raw);
        } catch {
          continue;
        }
        if (!p || p.away || now - p.seenAt > ONLINE_SEC * 1000) {
          await srem("axiom:online", ids[i]);
          continue;
        }
        out.push(p);
      }
      return out;
    } catch {
      /* fallback */
    }
  }
  for (const id of ids) {
    const p = await readJson(`axiom:p:${id}`);
    if (!p || p.away || now - p.seenAt > ONLINE_SEC * 1000) {
      await srem("axiom:online", id);
      continue;
    }
    out.push(p);
  }
  return out;
}

const RETIRED_EMAILS = ["player1@axiom.local", "player2@axiom.local"];
const GHOST_LABELS = new Set(["player", "reconnect", "reconnecting", "you", "cpu", "bot", "offline"]);

function isGhostAccount(rec) {
  if (!rec) return true;
  const id = String(rec.id || "");
  if (!id || isCpuId(id)) return true;
  const email = String(rec.email || "").trim().toLowerCase();
  if (RETIRED_EMAILS.includes(email) || email.endsWith("@axiom.local") || email.endsWith("@test.local")) return true;
  const name = String(rec.name || "").trim().toLowerCase();
  const login = String(rec.login || "").trim().toLowerCase();
  if (GHOST_LABELS.has(name) || GHOST_LABELS.has(login)) return true;
  if (!email && !login && (!name || GHOST_LABELS.has(name))) return true;
  return false;
}

const rememberedAt = new Map();
const accountHit = new Map();
const ACCOUNT_CACHE_MS = 15_000;

function parseStored(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function rememberPlayer(user) {
  const id = String(user.id);
  const rec = {
    id,
    name: playerName(user),
    login: user.login || "",
    avatar: user.avatar || "",
    email: user.email || "",
  };
  const stamp = JSON.stringify(rec);
  const prev = rememberedAt.get(id);
  if (prev && prev.stamp === stamp && Date.now() - prev.at < 30_000) return;
  const wrote = await redisPipe((pipe) => {
    pipe.set(`axiom:u:${id}`, stamp);
    pipe.sadd("axiom:users", id);
  });
  if (wrote) {
    memSet(`axiom:u:${id}`, stamp, 0);
    dirty.delete(`axiom:u:${id}`);
    tombs.delete(`axiom:u:${id}`);
  } else {
    await kvSet(`axiom:u:${id}`, rec);
    await sadd("axiom:users", id);
  }
  rememberedAt.set(id, { stamp, at: Date.now() });
}

export async function canonicalId(id) {
  let cur = String(id || "");
  if (!cur) return cur;
  const seen = new Set();
  for (let i = 0; i < 8; i++) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const next = await kvGet(`axiom:acctalias:${cur}`);
    if (!next || String(next) === cur) return cur;
    cur = String(next);
  }
  return cur;
}

export async function findAccountById(id) {
  const raw = String(id || "");
  if (!raw) return null;
  const cached = accountHit.get(raw);
  if (cached && Date.now() - cached.at < ACCOUNT_CACHE_MS) return cached.rec;
  let rec = null;
  const piped = await redisPipe((pipe) => {
    pipe.get(`axiom:acctalias:${raw}`);
    pipe.get(`axiom:acct:${raw}`);
    pipe.get(`axiom:acctgh:${raw}`);
    pipe.get(`axiom:acctgg:${raw}`);
  });
  if (piped) {
    const alias = piped[0] ? String(piped[0]) : "";
    if (alias && alias !== raw) rec = await readJson(`axiom:acct:${await canonicalId(raw)}`);
    else rec = parseStored(piped[1]);
    if (!rec && piped[2]) rec = await readJson(`axiom:acct:${await canonicalId(String(piped[2]))}`);
    if (!rec && piped[3]) rec = await readJson(`axiom:acct:${await canonicalId(String(piped[3]))}`);
  } else {
    const cid = await canonicalId(raw);
    rec = await readJson(`axiom:acct:${cid}`);
    if (!rec) {
      const byGh = await kvGet(`axiom:acctgh:${raw}`);
      if (byGh) rec = await readJson(`axiom:acct:${await canonicalId(byGh)}`);
    }
    if (!rec) {
      const byGg = await kvGet(`axiom:acctgg:${raw}`);
      if (byGg) rec = await readJson(`axiom:acct:${await canonicalId(byGg)}`);
    }
  }
  accountHit.set(raw, { rec, at: Date.now() });
  return rec;
}

export async function saveAccount(user) {
  const id = String(user.id);
  const prev = (await readJson(`axiom:acct:${id}`)) || {};
  const merged = { ...prev, ...user, id };
  if (prev.passwordHash && !user.passwordHash) merged.passwordHash = prev.passwordHash;
  accountHit.delete(id);
  await kvSet(`axiom:acct:${id}`, merged);
  if (merged.email) await kvSet(`axiom:acctemail:${String(merged.email).toLowerCase()}`, id);
  if (merged.githubId) await kvSet(`axiom:acctgh:${String(merged.githubId)}`, id);
  if (merged.googleId) await kvSet(`axiom:acctgg:${String(merged.googleId)}`, id);
  await rememberPlayer(merged);
}

async function remapSeat(fromId, toId) {
  fromId = String(fromId);
  toId = String(toId);
  if (!fromId || !toId || fromId === toId) return;
  const rid = await getSeat(fromId);
  if (!rid) return;
  await kvDel(`axiom:seat:${fromId}`);
  await kvSet(`axiom:seat:${toId}`, rid, ROOM_SEC);
  const rec = await getRoomRecord(rid);
  if (!rec) return;
  rec.seats = (rec.seats || []).map((s) => (String(s) === fromId ? toId : s));
  if (Array.isArray(rec.state?.players)) {
    rec.state = {
      ...rec.state,
      players: rec.state.players.map((p) => (p && String(p.id) === fromId ? { ...p, id: toId } : p)),
    };
  }
  rec.seq = (rec.seq || 0) + 1;
  await saveRoom(rec);
}

async function mergeAccountInto(keepId, dropId) {
  keepId = await canonicalId(keepId);
  dropId = await canonicalId(dropId);
  if (!dropId || keepId === dropId) return findAccountById(keepId);
  const keep = (await readJson(`axiom:acct:${keepId}`)) || { id: keepId };
  const drop = (await readJson(`axiom:acct:${dropId}`)) || { id: dropId };
  const pickName = (a, b) => {
    const n = String(a || "").trim();
    if (n && !GHOST_LABELS.has(n.toLowerCase()) && n !== "YOU") return n;
    return String(b || "").trim();
  };
  const merged = {
    ...drop,
    ...keep,
    id: keepId,
    githubId: keep.githubId || drop.githubId || "",
    googleId: keep.googleId || drop.googleId || "",
    email: keep.email || drop.email || "",
    login: keep.login || drop.login || "",
    name: pickName(keep.name, drop.name),
    avatar: keep.avatar || drop.avatar || "",
    passwordHash: keep.passwordHash || drop.passwordHash,
    chips: Math.max(Number(keep.chips) || 0, Number(drop.chips) || 0) || keep.chips,
    createdAt: keep.createdAt || drop.createdAt,
  };
  const career = await combineCareers(keepId, dropId);
  if (career?.ready) {
    merged.stats = career.stats;
    merged.statsReady = true;
    merged.careerPending = null;
  } else if (career?.pending?.length) {
    merged.careerPending = career.pending;
    if (keep.statsReady) {
      merged.stats = career.stats;
      merged.statsReady = true;
    }
  }
  await saveAccount(merged);
  await remapSeat(dropId, keepId);
  await kvSet(`axiom:acctalias:${dropId}`, keepId);
  await srem("axiom:users", dropId);
  await srem("axiom:online", dropId);
  await kvDel(`axiom:p:${dropId}`);
  await kvDel(`axiom:acct:${dropId}`);
  await kvDel(`axiom:u:${dropId}`);
  if (drop.email && String(drop.email).toLowerCase() === String(merged.email || "").toLowerCase()) {
    await kvSet(`axiom:acctemail:${String(merged.email).toLowerCase()}`, keepId);
  }
  if (drop.githubId) await kvSet(`axiom:acctgh:${String(drop.githubId)}`, keepId);
  if (drop.googleId) await kvSet(`axiom:acctgg:${String(drop.googleId)}`, keepId);
  return merged;
}

/** GitHub / Google / email with the same mailbox are one account. */
export async function upsertLinkedAccount(identity = {}) {
  const email = String(identity.email || "").trim().toLowerCase();
  const githubId = identity.githubId ? String(identity.githubId) : "";
  const googleId = identity.googleId ? String(identity.googleId) : "";
  const hits = [];
  if (email) {
    const rec = await findAccountByEmail(email);
    if (rec?.id) hits.push(rec);
  }
  if (githubId) {
    const mapped = await kvGet(`axiom:acctgh:${githubId}`);
    const rec = await findAccountById(mapped || githubId);
    if (rec?.id) hits.push(rec);
  }
  if (googleId) {
    const mapped = await kvGet(`axiom:acctgg:${googleId}`);
    const rec = await findAccountById(mapped || googleId);
    if (rec?.id) hits.push(rec);
  }
  const uniq = new Map();
  for (const rec of hits) uniq.set(String(await canonicalId(rec.id)), rec);
  let keep = [...uniq.values()].sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))[0] || null;
  for (const rec of uniq.values()) {
    if (String(rec.id) !== String(keep.id)) keep = await mergeAccountInto(keep.id, rec.id);
  }
  if (!keep) {
    keep = {
      id: githubId || googleId || `u_${Date.now()}`,
      email,
      githubId,
      googleId,
      login: identity.login || "",
      name: identity.name || "",
      avatar: identity.avatar || "",
      provider: githubId ? "github" : googleId ? "google" : identity.provider || "email",
      chips: 1000,
      createdAt: new Date().toISOString(),
    };
  } else {
    keep = {
      ...keep,
      githubId: keep.githubId || githubId,
      googleId: keep.googleId || googleId,
      email: keep.email || email,
      login: identity.login || keep.login,
      name: identity.name || keep.name,
      avatar: identity.avatar || keep.avatar,
      provider: keep.provider || (githubId ? "github" : googleId ? "google" : keep.provider),
    };
  }
  await saveAccount(keep);
  return keep;
}

export async function resolveSignedUser(user) {
  if (!user?.id) return user;
  const rec = await findAccountById(user.id);
  if (!rec?.id) return { ...user, id: String(user.id) };
  return {
    ...user,
    ...rec,
    id: String(rec.id),
    email: rec.email || user.email,
    name: rec.name || user.name,
    login: rec.login || user.login,
    avatar: rec.avatar || user.avatar,
  };
}

const PROFILE_GENDERS = new Set(["male", "female", "private"]);

export async function updateAccountProfile(user, patch) {
  const id = String(user?.id || "");
  if (!id) throw new Error("Not signed in");
  const current = (await findAccountById(id)) || { ...user, id };
  const next = { ...current, id };
  const body = patch || {};
  if (body.name != null) {
    const name = String(body.name).replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
    if (name.length < 1 || name.length > 24) throw new Error("Name must be 1 to 24 characters");
    next.name = name;
  }
  if (body.gender != null) {
    const gender = String(body.gender);
    if (!PROFILE_GENDERS.has(gender)) throw new Error("Pick male, female, or private");
    next.gender = gender;
  }
  if (body.avatar != null) {
    const avatar = String(body.avatar).trim();
    if (avatar.length > 80000) throw new Error("Photo is too large");
    const ok =
      !avatar ||
      /^https:\/\/\S+$/.test(avatar) ||
      /^data:image\/(?:jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(avatar);
    if (!ok) throw new Error("Use a photo");
    next.avatar = avatar;
  }
  if (body.godView != null) {
    if (!isAdminEmail(next.email || user.email)) throw new Error("Admin only");
    next.godView = Boolean(body.godView);
  }
  if (body.name == null && body.gender == null && body.avatar == null && body.godView == null) throw new Error("Nothing to save");
  delete next.stats;
  delete next.statsReady;
  delete next.careerPending;
  await saveAccount(next);
  if (body.godView != null) await wakeUsers([id]);
  return (await findAccountById(id)) || next;
}

export async function setGodView(user, on) {
  const saved = await updateAccountProfile(user, { godView: Boolean(on) });
  await wakeUsers([String(user.id)]);
  return saved;
}

const LAWN_RUN_LIMIT = 180000;

export function cleanLawnSave(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const bests = src.bests && typeof src.bests === "object" ? src.bests : {};
  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  let run = null;
  if (src.run && typeof src.run === "object") {
    const text = JSON.stringify(src.run);
    if (text.length <= LAWN_RUN_LIMIT) run = src.run;
  }
  return {
    v: 1,
    earned: Math.max(1, Math.min(20, Math.floor(Number(src.earned) || 1))),
    bests: { endless: num(bests.endless, 9999), fun: num(bests.fun, 9999), fast: num(bests.fast, 9999) },
    run,
    at: Math.max(0, Math.floor(Number(src.at) || Date.now())),
  };
}

export async function readLawnSave(user) {
  const id = String(user?.id || "");
  if (!id) throw new Error("Not signed in");
  const current = (await findAccountById(id)) || {};
  return cleanLawnSave(current.lawn || {});
}

export async function writeLawnSave(user, raw) {
  const id = String(user?.id || "");
  if (!id) throw new Error("Not signed in");
  const current = (await findAccountById(id)) || { ...user, id };
  const incoming = cleanLawnSave(raw);
  const prev = cleanLawnSave(current.lawn || {});
  // Campaign progress and best waves only move forward, even if an older tab saves later.
  const next = {
    v: 1,
    earned: Math.max(prev.earned, incoming.earned),
    bests: {
      endless: Math.max(prev.bests.endless, incoming.bests.endless),
      fun: Math.max(prev.bests.fun, incoming.bests.fun),
      fast: Math.max(prev.bests.fast, incoming.bests.fast),
    },
    run: incoming.at >= prev.at ? incoming.run : prev.run,
    at: Math.max(prev.at, incoming.at),
  };
  const saved = { ...current, id, lawn: next };
  delete saved.stats;
  delete saved.statsReady;
  delete saved.careerPending;
  await saveAccount(saved);
  return next;
}

export async function findAccountByEmail(email) {
  const id = await kvGet(`axiom:acctemail:${String(email).toLowerCase()}`);
  if (!id) return null;
  return findAccountById(id);
}

export async function stashVerify(email, payload) {
  await kvSet(`axiom:verify:${String(email).toLowerCase()}`, payload, 600);
}

export async function takeVerify(email) {
  return readJson(`axiom:verify:${String(email).toLowerCase()}`);
}

export async function clearVerify(email) {
  await kvDel(`axiom:verify:${String(email).toLowerCase()}`);
}

function loginCodeKey(email) {
  return `axiom:logincode:${String(email).toLowerCase()}`;
}

export async function stashLoginCode(email, payload) {
  await kvSet(loginCodeKey(email), payload, 600);
}

export async function takeLoginCode(email) {
  return readJson(loginCodeKey(email));
}

export async function clearLoginCode(email) {
  await kvDel(loginCodeKey(email));
}

const CODE_SEND_MS = 60_000;

function codeSendKey(kind, email) {
  return `axiom:codesend:${String(kind)}:${String(email).toLowerCase()}`;
}

/** Returns remaining wait seconds, or 0 if a new code may be sent. */
export async function codeSendWaitSec(kind, email) {
  const raw = await kvGet(codeSendKey(kind, email));
  if (raw == null) return 0;
  const sentAt = Number(raw);
  if (!Number.isFinite(sentAt)) return Math.ceil(CODE_SEND_MS / 1000);
  const left = CODE_SEND_MS - (Date.now() - sentAt);
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Atomically claim a 60s send window. False if another send is already in flight or cooling down. */
export async function claimCodeSend(kind, email) {
  const wait = await codeSendWaitSec(kind, email);
  if (wait > 0) return { ok: false, wait };
  const now = Date.now();
  const got = await kvSetNx(codeSendKey(kind, email), String(now), Math.ceil(CODE_SEND_MS / 1000));
  if (!got) {
    const again = await codeSendWaitSec(kind, email);
    return { ok: false, wait: Math.max(1, again || Math.ceil(CODE_SEND_MS / 1000)) };
  }
  return { ok: true, wait: 0, sentAt: now };
}

/** Give the send window back when the mail never left, so the user can retry at once. */
export async function releaseCodeSend(kind, email) {
  await kvDel(codeSendKey(kind, email));
}

export { CODE_SEND_MS };


async function scanKeys(matchPrefix) {
  const keys = [];
  const r = client();
  if (r) {
    try {
      let cursor = "0";
      do {
        const res = await r.scan(cursor, "MATCH", `${matchPrefix}*`, "COUNT", 100);
        cursor = String(res[0]);
        keys.push(...res[1]);
      } while (cursor !== "0");
    } catch {
      /* memory */
    }
  }
  for (const key of mem.keys()) {
    if (String(key).startsWith(matchPrefix) && memGet(key) != null) keys.push(key);
  }
  return [...new Set(keys)];
}

function idsFromKeys(keys, prefix) {
  return keys.map((key) => String(key).startsWith(prefix) ? String(key).slice(prefix.length) : "").filter(Boolean);
}

async function mgetRaw(keys) {
  const map = new Map();
  if (!keys.length) return map;
  if (client()) {
    const rows = await withRedis((r) => r.mget(...keys));
    if (rows) {
      for (let i = 0; i < keys.length; i++) {
        if (rows[i] != null) map.set(keys[i], rows[i]);
      }
      return map;
    }
  }
  for (const key of keys) {
    const raw = await kvGet(key);
    if (raw != null) map.set(key, raw);
  }
  return map;
}

async function mgetJson(keys) {
  const map = new Map();
  const rows = await mgetRaw(keys);
  for (const [key, raw] of rows) {
    try {
      map.set(key, JSON.parse(raw));
    } catch {
      /* skip */
    }
  }
  return map;
}

/** Resolve account aliases for many ids with one MGET per hop. */
async function canonicalMap(ids) {
  const start = [...new Set((ids || []).map(String).filter(Boolean))];
  const nextOf = new Map();
  let pending = start;
  for (let hop = 0; hop < 8 && pending.length; hop++) {
    const rows = await mgetRaw(pending.map((id) => `axiom:acctalias:${id}`));
    const following = [];
    for (const id of pending) {
      const alias = rows.get(`axiom:acctalias:${id}`);
      const next = alias && String(alias) !== id ? String(alias) : id;
      nextOf.set(id, next);
      if (next !== id && !nextOf.has(next)) following.push(next);
    }
    pending = following;
  }
  const resolved = new Map();
  for (const id of start) {
    let cur = id;
    const seen = new Set();
    while (nextOf.get(cur) && nextOf.get(cur) !== cur && !seen.has(cur)) {
      seen.add(cur);
      cur = nextOf.get(cur);
    }
    resolved.set(id, cur);
  }
  return resolved;
}

let retiredPurged = false;

export async function forgetAccount(email) {
  const needle = String(email || "").toLowerCase();
  if (!needle) return;
  const ids = new Set();
  const named = await findAccountByEmail(needle);
  if (named?.id) ids.add(String(named.id));
  ids.add(`u_demo_${needle.replace(/[^a-z0-9]/g, "_")}`);
  const roster = await smembers("axiom:users");
  const keys = roster.flatMap((id) => [`axiom:u:${id}`, `axiom:acct:${id}`]);
  const rows = await mgetJson(keys);
  for (const id of roster) {
    const rec = rows.get(`axiom:u:${id}`) || rows.get(`axiom:acct:${id}`);
    if (String(rec?.email || "").toLowerCase() === needle) ids.add(String(id));
  }
  for (const id of ids) {
    await srem("axiom:users", id);
    await srem("axiom:online", id);
    await kvDel(`axiom:u:${id}`);
    await kvDel(`axiom:acct:${id}`);
    await kvDel(`axiom:p:${id}`);
    await kvDel(`axiom:seat:${id}`);
  }
  await kvDel(`axiom:acctemail:${needle}`);
}

let lastDedupeAt = 0;

async function allStoredAccountIds() {
  const fromSet = await smembers("axiom:users");
  if (fromSet.length) return [...new Set(fromSet.map(String).filter(Boolean))];
  const fromKeys = [];
  for (const prefix of ["axiom:acct:", "axiom:u:"]) {
    const keys = await scanKeys(prefix);
    for (const key of keys) {
      if (!new RegExp(`^${prefix}[^:]+$`).test(key)) continue;
      fromKeys.push(key.slice(prefix.length));
    }
  }
  return [...new Set(fromKeys.map(String).filter(Boolean))];
}

async function dedupeAccountsByEmail() {
  if (Date.now() - lastDedupeAt < 20_000) return;
  lastDedupeAt = Date.now();
  const ids = await allStoredAccountIds();
  const aliases = await mgetRaw(ids.map((id) => `axiom:acctalias:${id}`));
  const liveIds = ids.filter((id) => !aliases.get(`axiom:acctalias:${id}`));
  const accounts = await mgetJson(liveIds.map((id) => `axiom:acct:${id}`));
  const byEmail = new Map();
  for (const rawId of liveIds) {
    const rec = accounts.get(`axiom:acct:${rawId}`);
    if (!rec) continue;
    const email = String(rec.email || "").trim().toLowerCase();
    if (!email) continue;
    const prev = byEmail.get(email);
    if (!prev) {
      byEmail.set(email, String(rec.id || rawId));
      continue;
    }
    const keep = String(prev);
    const drop = String(rec.id || rawId);
    const merged = await mergeAccountInto(keep, drop);
    if (merged?.id) byEmail.set(email, String(merged.id));
  }
}

export async function purgeRetiredAccounts() {
  if (retiredPurged) return;
  retiredPurged = true;
  for (const email of RETIRED_EMAILS) await forgetAccount(email);
}

let rosterScan = { at: 0, live: [], ids: [] };
/** Short cache only: a newly online (or just-gone) player must show up on the next watch. */
const ROSTER_CACHE_MS = 2000;
let presenceRevMem = 0;

async function getPresenceRev() {
  const raw = await kvGet("axiom:presence:rev");
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  return presenceRevMem;
}

async function bumpPresence() {
  rosterScan.at = 0;
  presenceRevMem += 1;
  const bumped = await redisPipe((pipe) => {
    pipe.incr("axiom:presence:rev");
    pipe.smembers("axiom:online");
  });
  let online = [];
  if (bumped) {
    presenceRevMem = Number(bumped[0]) || presenceRevMem;
    online = Array.isArray(bumped[1]) ? bumped[1] : [];
  } else {
    const r = client();
    if (r) {
      try {
        presenceRevMem = Number(await r.incr("axiom:presence:rev")) || presenceRevMem;
      } catch {
        await kvSet("axiom:presence:rev", String(presenceRevMem), 86400);
      }
    } else {
      await kvSet("axiom:presence:rev", String(presenceRevMem), 86400);
    }
    online = await smembers("axiom:online");
  }
  await wakeUsers(online);
  return presenceRevMem;
}

async function rosterSource() {
  if (Date.now() - rosterScan.at < ROSTER_CACHE_MS) return rosterScan;
  await dedupeAccountsByEmail();
  const live = await listPresence();
  const ids = [...(await allStoredAccountIds()), ...live.map((p) => String(p.id))];
  rosterScan = { at: Date.now(), live, ids };
  return rosterScan;
}

async function listRoster(viewerId) {
  const { live, ids } = await rosterSource();
  const viewer = String(viewerId || "");
  const canon = await canonicalMap([...live.map((p) => p.id), ...ids]);
  const liveMap = new Map();
  for (const p of live) {
    const cid = canon.get(String(p.id)) || String(p.id);
    liveMap.set(cid, { ...p, id: cid });
  }
  const unique = [];
  const seen = new Set();
  const aliases = await mgetRaw(ids.map((id) => `axiom:acctalias:${id}`));
  for (const raw of ids) {
    const id = canon.get(String(raw)) || String(raw);
    if (!id || id === viewer || seen.has(id)) continue;
    if (aliases.get(`axiom:acctalias:${raw}`)) continue;
    seen.add(id);
    unique.push(id);
  }
  const profiles = await mgetJson(unique.map((id) => `axiom:u:${id}`));
  const needAcct = unique.filter((id) => !profiles.has(`axiom:u:${id}`));
  const accounts = await mgetJson(needAcct.map((id) => `axiom:acct:${id}`));
  const out = [];
  const seenEmail = new Set();
  for (const id of unique) {
    const saved = profiles.get(`axiom:u:${id}`) || accounts.get(`axiom:acct:${id}`);
    const liveP = liveMap.get(id);
    if (!saved && !liveP) continue;
    const rec = {
      id,
      name: liveP?.name || saved?.name,
      login: liveP?.login || saved?.login || "",
      avatar: liveP?.avatar || saved?.avatar || "",
      email: liveP?.email || saved?.email || "",
    };
    if (isGhostAccount(rec)) continue;
    const emailKey = String(rec.email || "").trim().toLowerCase();
    if (emailKey) {
      if (seenEmail.has(emailKey)) continue;
      seenEmail.add(emailKey);
    }
    out.push({
      ...rec,
      name: playerName(rec),
      online: Boolean(liveP),
      roomId: liveP?.roomId || null,
      matching: Boolean(liveP?.queueGame),
    });
  }
  out.sort((a, b) => {
    const rank = (p) => (p.online ? (p.roomId ? 1 : 2) : 0);
    return rank(b) - rank(a) || a.name.localeCompare(b.name);
  });
  return out;
}

async function getSeat(userId) {
  return (await kvGet(`axiom:seat:${userId}`)) || null;
}

/** A seat key whose room is already gone must not block matchmaking for the rest of the TTL. */
async function occupiedSeat(userId) {
  const id = String(userId || "");
  if (!id) return null;
  const rid = await getSeat(id);
  if (!rid) return null;
  if (await getRoomRecord(rid)) return rid;
  await kvDel(`axiom:seat:${id}`);
  return null;
}

async function expireKey(key, ttlSec) {
  const r = client();
  if (r) {
    try {
      await r.expire(key, ttlSec);
      return;
    } catch {
      /* memory */
    }
  }
  const row = mem.get(key);
  if (!row) return;
  row.exp = ttlSec ? Date.now() + ttlSec * 1000 : 0;
}

async function getRoomRecord(roomId) {
  return readJson(`axiom:room:${roomId}`);
}

/** Test/debug only: the raw (unmasked) room record. */
export async function peekRoomRecord(roomId) {
  return getRoomRecord(roomId);
}

function tapePhase(game, state) {
  if (isMatchOver(game, state)) return "over";
  return String(state?.phase || state?.street || "");
}

function thinTape(tape, max) {
  if (tape.length <= max) return tape;
  const first = tape[0];
  const last = tape[tape.length - 1];
  const mid = tape.slice(1, -1);
  const keep = Math.max(0, max - 2);
  const out = [first];
  const step = mid.length / Math.max(1, keep);
  for (let i = 0; i < keep; i++) out.push(mid[Math.min(mid.length - 1, Math.floor(i * step))]);
  out.push(last);
  return out;
}

/** One frame per seq change. Snake is sampled; other tables keep every ply so Watch is complete. */
function noteTape(room) {
  if (!room?.state) return;
  const phase = tapePhase(room.game, room.state);
  const now = Date.now();
  const tape = Array.isArray(room.tape) ? room.tape : [];
  const last = tape[tape.length - 1];
  const gap = room.game === "snake" ? 500 : 0;
  if (last && last.phase === phase && phase !== "over" && now - last.t < gap && last.seq === (room.seq || 0)) return;
  if (last && last.phase === phase && phase !== "over" && gap === 0 && last.seq === (room.seq || 0)) return;
  let state;
  try {
    state = JSON.parse(JSON.stringify(room.state));
  } catch {
    return;
  }
  if (!room.tapeId) room.tapeId = `${room.id}:${now}`;
  tape.push({ t: now, seq: room.seq || 0, phase, state });
  room.tape = thinTape(tape, room.game === "snake" ? 240 : 8000);
}

const HIST_UI = 100;
const HIST_KEEP = 20000;
const TAPE_TTL = 60 * 60 * 24 * 45;

function matchWinners(state) {
  const ids = [];
  if (state?.winnerId) ids.push(String(state.winnerId));
  if (typeof state?.winner === "string" && state.winner) ids.push(String(state.winner));
  if (Array.isArray(state?.winnerIds)) {
    for (const id of state.winnerIds) if (id) ids.push(String(id));
  }
  return [...new Set(ids)];
}

function matchOutcome(entry, userId) {
  const you = String(userId);
  if (entry?.forfeitId && String(entry.forfeitId) === you) return "loss";
  const winners = [
    ...(entry?.winnerId ? [String(entry.winnerId)] : []),
    ...(Array.isArray(entry?.winnerIds) ? entry.winnerIds.map(String) : []),
  ];
  if (winners.includes(you)) return "win";
  if (!winners.length) return "draw";
  return "loss";
}

function parseHistRows(rows) {
  const out = [];
  const seen = new Set();
  for (const raw of rows || []) {
    try {
      const row = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!row?.id || !row?.game) continue;
      const key = `${row.game}:${row.id}:${row.you || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
    } catch {
      /* skip */
    }
  }
  return out;
}

function tallyStats(rows, userId) {
  const out = {};
  for (const row of rows || []) {
    const game = String(row?.game || "");
    if (!game || WORLD_GAMES.has(game) || SOLO_GAMES.has(game)) continue;
    const result = matchOutcome(row, row.you || userId);
    const cur = out[game] || { played: 0, wins: 0, draws: 0 };
    cur.played += 1;
    if (result === "win") cur.wins += 1;
    if (result === "draw") cur.draws += 1;
    out[game] = cur;
  }
  return out;
}

function normalizeStats(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [game, row] of Object.entries(raw)) {
    if (!game || WORLD_GAMES.has(game) || SOLO_GAMES.has(game)) continue;
    const played = Math.max(0, Math.floor(Number(row?.played) || 0));
    let wins = Math.max(0, Math.floor(Number(row?.wins) || 0));
    let draws = Math.max(0, Math.floor(Number(row?.draws) || 0));
    if (!played) continue;
    wins = Math.min(wins, played);
    draws = Math.min(draws, played - wins);
    out[game] = { played, wins, draws };
  }
  return out;
}

function mergeStatMaps(a, b) {
  const out = normalizeStats(a);
  for (const [game, row] of Object.entries(normalizeStats(b))) {
    const cur = out[game] || { played: 0, wins: 0, draws: 0 };
    out[game] = {
      played: cur.played + row.played,
      wins: cur.wins + row.wins,
      draws: cur.draws + row.draws,
    };
  }
  return out;
}

function addOutcome(stats, game, result) {
  const cur = { played: 0, wins: 0, draws: 0, ...(stats[game] || {}) };
  cur.played += 1;
  if (result === "win") cur.wins += 1;
  else if (result === "draw") cur.draws += 1;
  return { ...stats, [game]: cur };
}

async function lrangeChunked(key) {
  const r = client();
  if (!r) return { rows: memList(key), ok: true };
  const out = [];
  try {
    const step = 250;
    for (let start = 0; start < HIST_KEEP; start += step) {
      const batch = await r.lrange(key, start, start + step - 1);
      if (!Array.isArray(batch) || !batch.length) break;
      out.push(...batch);
      if (batch.length < step) break;
    }
    return { rows: out, ok: true };
  } catch {
    const mem = memList(key);
    return { rows: mem.length ? mem : out, ok: false };
  }
}

async function replaceHistList(userId, rowsNewestFirst) {
  const key = `axiom:hist:${userId}`;
  const slice = rowsNewestFirst.slice(0, HIST_KEEP).map((row) => (typeof row === "string" ? row : JSON.stringify(row)));
  const r = client();
  if (r) {
    try {
      await r.del(key);
      for (let i = slice.length - 1; i >= 0; ) {
        const pipe = r.pipeline();
        const stop = Math.max(-1, i - 400);
        for (; i > stop; i--) pipe.lpush(key, slice[i]);
        await pipe.exec();
      }
      if (slice.length) await r.persist(key);
      return;
    } catch {
      /* memory */
    }
  }
  memListSave(key, slice, 0);
}

async function foldHist(fromId, toId) {
  fromId = String(fromId || "");
  toId = String(toId || "");
  if (!fromId || !toId || fromId === toId) return;
  const from = await lrangeChunked(`axiom:hist:${fromId}`);
  if (!from.ok) return;
  if (!from.rows.length) {
    await kvDel(`axiom:hist:${fromId}`);
    return;
  }
  const to = await lrangeChunked(`axiom:hist:${toId}`);
  if (!to.ok) return;
  const merged = parseHistRows([...from.rows, ...to.rows]).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  await replaceHistList(toId, merged);
  await kvDel(`axiom:hist:${fromId}`);
}

async function renameKey(from, to) {
  const r = client();
  if (r) {
    try {
      if (await r.exists(from)) {
        if (await r.exists(to)) await r.del(from);
        else await r.rename(from, to);
      }
      mem.delete(from);
      return;
    } catch {
      /* memory */
    }
  }
  const raw = memGet(from);
  if (raw == null) return;
  if (memGet(to) == null) memSet(to, raw, 0);
  mem.delete(from);
}

async function moveTapes(fromId, toId) {
  fromId = String(fromId || "");
  toId = String(toId || "");
  if (!fromId || fromId === toId) return;
  const prefix = `axiom:tape:${fromId}:`;
  const keys = await scanKeys(prefix);
  for (const key of keys) {
    const matchId = String(key).slice(prefix.length);
    if (!matchId) continue;
    await renameKey(key, `axiom:tape:${toId}:${matchId}`);
  }
}

async function aliasedFrom(keepId) {
  const want = String(keepId || "");
  if (!want) return [];
  const keys = await scanKeys("axiom:acctalias:");
  const edges = [];
  for (const key of keys) {
    const to = String((await kvGet(key)) || "");
    const from = String(key).slice("axiom:acctalias:".length);
    if (from && to) edges.push([from, to]);
  }
  const ids = [];
  const queue = [want];
  const seen = new Set([want]);
  while (queue.length) {
    const cur = queue.pop();
    for (const [from, to] of edges) {
      if (to !== cur || seen.has(from)) continue;
      seen.add(from);
      ids.push(from);
      queue.push(from);
    }
  }
  return ids;
}

async function acquireStatLock(id) {
  const key = `axiom:statlock:${id}`;
  for (let i = 0; i < 25; i++) {
    if (await kvSetNx(key, "1", 5)) return true;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return false;
}

async function withStatLocks(ids, fn) {
  const ordered = [...new Set(ids.map((id) => String(id || "")).filter(Boolean))].sort();
  const got = [];
  try {
    for (const id of ordered) {
      try {
        if (await acquireStatLock(id)) got.push(id);
      } catch {
        return fn();
      }
    }
    return await fn();
  } finally {
    for (const id of got.reverse()) await kvDel(`axiom:statlock:${id}`);
  }
}

/** Career counters live on the account record, same place as chips. */
async function writeCareer(id, stats, pending) {
  const prev = (await readJson(`axiom:acct:${id}`)) || { id: String(id) };
  const next = { ...prev, id: String(id), stats: normalizeStats(stats), statsReady: true };
  if (pending?.length) next.careerPending = [...new Set(pending.map(String).filter(Boolean))];
  else delete next.careerPending;
  await kvSet(`axiom:acct:${id}`, next);
  if (next.email) await kvSet(`axiom:acctemail:${String(next.email).toLowerCase()}`, String(id));
  if (next.githubId) await kvSet(`axiom:acctgh:${String(next.githubId)}`, String(id));
  if (next.googleId) await kvSet(`axiom:acctgg:${String(next.googleId)}`, String(id));
  if (next.email || next.login || next.name) await rememberPlayer(next);
}

async function ensureCareerUnlocked(id, requestedId) {
  const acct = (await readJson(`axiom:acct:${id}`)) || { id };
  const pending = [...new Set((acct.careerPending || []).map(String).filter(Boolean))];
  if (acct.statsReady) {
    const stats = normalizeStats(acct.stats);
    if (!pending.length) return { id, stats, ready: true };
    let extra = {};
    const left = [];
    for (const hid of pending) {
      const got = await lrangeChunked(`axiom:hist:${hid}`);
      if (!got.ok) {
        left.push(hid);
        continue;
      }
      extra = mergeStatMaps(extra, tallyStats(parseHistRows(got.rows), hid));
      await foldHist(hid, id);
      await moveTapes(hid, id);
    }
    if (left.length === pending.length) return { id, stats, ready: false };
    const summed = mergeStatMaps(stats, extra);
    await writeCareer(id, summed, left);
    return { id, stats: summed, ready: left.length === 0 };
  }

  const ids = new Set([String(id), String(requestedId || ""), ...pending]);
  try {
    for (const old of await aliasedFrom(id)) ids.add(String(old));
  } catch {
    /* the ids already in hand are enough for this pass */
  }
  ids.delete("");
  let stats = {};
  const left = [];
  const folded = [];
  for (const hid of ids) {
    const got = await lrangeChunked(`axiom:hist:${hid}`);
    if (!got.ok) {
      if (hid !== String(id)) left.push(hid);
      else return { id, stats: normalizeStats(acct.stats), ready: false };
      continue;
    }
    stats = mergeStatMaps(stats, tallyStats(parseHistRows(got.rows), hid));
    folded.push(hid);
  }
  for (const hid of folded) {
    if (hid === String(id)) continue;
    await foldHist(hid, id);
    await moveTapes(hid, id);
  }
  await writeCareer(id, stats, left);
  return { id, stats, ready: left.length === 0 };
}

async function ensureCareer(userId) {
  const requested = String(userId || "");
  const id = await canonicalId(requested);
  if (!id) return { id: requested, stats: {}, ready: false };
  return withStatLocks([id], () => ensureCareerUnlocked(id, requested));
}

async function bumpCareerStat(userId, entry) {
  const requested = String(userId || "");
  const id = await canonicalId(requested);
  if (!id) return;
  await withStatLocks([id], async () => {
    const acct = (await readJson(`axiom:acct:${id}`)) || {};
    if (!acct.statsReady || (acct.careerPending || []).length) {
      await ensureCareerUnlocked(id, requested);
      return;
    }
    const game = String(entry?.game || "");
    if (!game || WORLD_GAMES.has(game) || SOLO_GAMES.has(game)) return;
    const stats = addOutcome(normalizeStats(acct.stats), game, matchOutcome(entry, entry.you || requested));
    await writeCareer(id, stats, []);
  });
}

/** Pull the other login's matches onto the account we keep. */
async function combineCareers(keepId, dropId) {
  return withStatLocks([keepId, dropId], async () => {
    const keepAcct = (await readJson(`axiom:acct:${keepId}`)) || {};
    const dropAcct = (await readJson(`axiom:acct:${dropId}`)) || {};
    const pending = [];
    let stats = {};
    let ready = true;
    async function take(acct, id) {
      if (acct.statsReady) {
        stats = mergeStatMaps(stats, normalizeStats(acct.stats));
        for (const extra of acct.careerPending || []) pending.push(String(extra));
        return;
      }
      const got = await lrangeChunked(`axiom:hist:${id}`);
      if (!got.ok) {
        ready = false;
        pending.push(String(id));
        return;
      }
      stats = mergeStatMaps(stats, tallyStats(parseHistRows(got.rows), id));
    }
    await take(keepAcct, keepId);
    await take(dropAcct, dropId);
    const foldIds = [...new Set([String(dropId), ...pending.map(String)].filter((hid) => hid && hid !== String(keepId)))];
    if (!ready) return { stats, ready: false, pending: foldIds };
    for (const hid of foldIds) {
      await foldHist(hid, keepId);
      await moveTapes(hid, keepId);
    }
    return { stats, ready: true, pending: [] };
  });
}

async function persistCareerHist(userId, entry) {
  const key = `axiom:hist:${userId}`;
  const raw = JSON.stringify(entry);
  const r = client();
  if (r) {
    try {
      await r.lpush(key, raw);
      await r.ltrim(key, 0, HIST_KEEP - 1);
      await r.persist(key);
      return;
    } catch {
      /* memory */
    }
  }
  const rows = memList(key);
  rows.unshift(raw);
  memListSave(key, rows.slice(0, HIST_KEEP), 0);
}

async function archiveIfOver(room) {
  if (!room?.id || room.archived) return;
  if (tapePhase(room.game, room.state) !== "over") return;
  room.archived = true;
  let frames = Array.isArray(room.tape) ? room.tape : [];
  if (!frames.length) {
    try {
      frames = [
        {
          t: Date.now(),
          seq: room.seq || 0,
          phase: "over",
          state: JSON.parse(JSON.stringify(room.state)),
        },
      ];
    } catch {
      frames = [];
    }
  }
  if (!frames.length) return;
  const matchId = String(room.tapeId || room.id);
  const names = (room.faces || []).map((f) => f?.name).filter(Boolean);
  const winnerIds = matchWinners(room.state);
  const winnerId = winnerIds[0] || null;
  const forfeitId = room.state?.forfeitId ? String(room.state.forfeitId) : null;
  for (const id of humanSeatIds(room.seats)) {
    const entry = {
      id: matchId,
      game: room.game,
      at: Date.now(),
      names,
      winnerId,
      winnerIds,
      forfeitId,
      you: id,
    };
    try {
      await kvSet(`axiom:tape:${id}:${matchId}`, {
        game: room.game,
        seats: room.seats,
        faces: room.faces || [],
        frames,
      });
      await persistCareerHist(id, entry);
      await bumpCareerStat(id, entry);
    } catch {
      /* a missed recording must not stop the table */
    }
  }
}

async function saveRoom(room, opts = {}) {
  noteTape(room);
  await archiveIfOver(room);
  const humans = humanSeatIds(room.seats);
  let faces = Array.isArray(room.faces)
    ? room.faces.filter((f) => f && humans.includes(String(f.id)))
    : [];
  if (faces.length !== humans.length) faces = await seatFaces(room.seats);
  room.faces = faces;
  const rec = {
    id: room.id,
    game: room.game,
    seats: room.seats,
    state: room.state,
    endsAt: room.endsAt,
    cpuReadyAt: room.cpuReadyAt || null,
    seq: room.seq || 0,
    faces,
    readyIds: Array.isArray(room.readyIds) ? room.readyIds.map(String) : [],
    matched: Boolean(room.matched),
    seekingMatch: Boolean(room.seekingMatch),
    tape: Array.isArray(room.tape) ? room.tape : [],
    tapeId: room.tapeId || "",
    watchers: Array.isArray(room.watchers) ? room.watchers.map(String) : [],
    archived: Boolean(room.archived),
    actionIds: Array.isArray(room.actionIds) ? room.actionIds.slice(-48) : [],
  };
  const roomKey = `axiom:room:${room.id}`;
  const raw = JSON.stringify(rec);
  const r = client();
  if (r) {
    try {
      const pipe = r.pipeline();
      pipe.set(roomKey, raw, "EX", ROOM_SEC);
      for (const id of humans) pipe.set(`axiom:seat:${id}`, room.id, "EX", ROOM_SEC);
      const rows = await pipe.exec();
      if (!rows || rows.some((row) => row && row[0])) {
        throw (rows && rows.find((row) => row && row[0])?.[0]) || new Error("Redis pipeline failed");
      }
      tombs.delete(roomKey);
      memSet(roomKey, raw, ROOM_SEC);
      dirty.delete(roomKey);
      for (const id of humans) {
        const seatKey = `axiom:seat:${id}`;
        tombs.delete(seatKey);
        memSet(seatKey, room.id, ROOM_SEC);
        dirty.delete(seatKey);
      }
    } catch (err) {
      // The room object already includes this action. A failed SET must not leave Redis's
      // older copy as the next read, or the same hit is applied twice.
      noteRedisTransient(err);
      await kvSet(roomKey, rec, ROOM_SEC);
      for (const id of humans) await kvSet(`axiom:seat:${id}`, room.id, ROOM_SEC);
    }
  } else {
    await kvSet(roomKey, rec, ROOM_SEC);
    for (const id of humans) await kvSet(`axiom:seat:${id}`, room.id, ROOM_SEC);
  }
  if (!opts.skipRemember) await rememberSeats(room);
  const wake = [...new Set([...humanSeatIds(room.seats), ...(room.watchers || []).map(String)])];
  await wakeUsers(wake);
}

async function rememberSeats(room) {
  const people = [];
  const seen = new Set();
  const take = (p) => {
    if (!p || p.id == null) return;
    const id = String(p.id);
    if (seen.has(id) || /^(cpu|bot|ai)/i.test(id)) return;
    seen.add(id);
    people.push(p);
  };
  for (const id of room.seats || []) take({ id });
  for (const p of room.state?.players || []) take(p);
  const liveRows = await mgetJson(people.map((p) => `axiom:p:${p.id}`));
  for (const p of people) {
    const live = liveRows.get(`axiom:p:${p.id}`) || {};
    await rememberPlayer({
      id: String(p.id),
      name: p.name || live.name,
      login: p.login || live.login || "",
      avatar: p.avatar || live.avatar || "",
      email: live.email || p.email || "",
    });
  }
}

async function attachMods(rec) {
  if (!rec) return null;
  return { ...rec, mods: await getMods() };
}

export async function heartbeat(user, href = "", light = false) {
  user = await resolveSignedUser(user);
  await touchPresence(user, href);
  return snapshot(String(user.id), light);
}

function presenceSig(rec, online) {
  if (!rec || !online) return "off";
  return `on|${rec.roomId || ""}|${rec.queueGame || ""}`;
}

export async function touchPresence(user, href = "", opts = {}) {
  user = await resolveSignedUser(user);
  const id = String(user.id);
  let seat = null;
  let qGame = null;
  let ticket = null;
  let prev = null;
  const piped = await redisPipe((pipe) => {
    pipe.get(`axiom:seat:${id}`);
    pipe.get(`axiom:quser:${id}`);
    pipe.get(`axiom:p:${id}`);
    pipe.get(`axiom:qt:${id}`);
  });
  if (piped) {
    seat = piped[0] || null;
    qGame = piped[1] || null;
    prev = parseStored(piped[2]);
    ticket = piped[3] || null;
  } else {
    seat = await getSeat(id);
    qGame = await kvGet(`axiom:quser:${id}`);
    prev = await readJson(`axiom:p:${id}`);
    ticket = await kvGet(`axiom:qt:${id}`);
  }
  const wasOnline = Boolean(prev && !prev.away && Date.now() - Number(prev.seenAt || 0) <= ONLINE_SEC * 1000);
  if (qGame) {
    const writes = await redisPipe((pipe) => {
      pipe.set(`axiom:quser:${id}`, qGame, "EX", QUEUE_TTL);
      if (ticket) pipe.set(`axiom:qt:${id}`, ticket, "EX", QUEUE_TTL);
    });
    if (!writes) {
      await kvSet(`axiom:quser:${id}`, qGame, QUEUE_TTL);
      if (ticket) await kvSet(`axiom:qt:${id}`, ticket, QUEUE_TTL);
    }
    if (ticket && opts.keepQueue !== false) {
      // The player list itself expires on its own. A searcher who waited past that
      // still looked "Matching" but was no longer in the list, so the next person never met them.
      await keepQueued(id, qGame, ticket);
    }
  }
  if (seat) {
    const seated = await getRoomRecord(seat);
    if (seated?.seekingMatch && String(seated.seats?.[0]) === id) {
      await registerSeekingRoom(seated.game, seated.id);
    }
  }
  const rec = {
    id,
    name: playerName(user),
    login: user.login || "",
    email: user.email || "",
    avatar: user.avatar || "",
    seenAt: Date.now(),
    href,
    roomId: seat,
    queueGame: qGame || "",
    away: false,
  };
  const presenceRaw = JSON.stringify(rec);
  const onlineTtl = ONLINE_SEC + 8;
  const wrotePresence = await redisPipe((pipe) => {
    pipe.set(`axiom:p:${id}`, presenceRaw, "EX", PRESENCE_TTL_SEC);
    pipe.sadd("axiom:online", id);
    pipe.expire("axiom:online", onlineTtl);
  });
  if (wrotePresence) {
    memSet(`axiom:p:${id}`, presenceRaw, PRESENCE_TTL_SEC);
    dirty.delete(`axiom:p:${id}`);
    tombs.delete(`axiom:p:${id}`);
  } else {
    await kvSet(`axiom:p:${id}`, rec, PRESENCE_TTL_SEC);
    await sadd("axiom:online", id, onlineTtl);
  }
  await rememberPlayer(user);
  if (presenceSig(prev, wasOnline) !== presenceSig(rec, true)) await bumpPresence();
}

/** Drop the online dot at once. Keep the presence record so a live seat is not forfeited. */
export async function markAway(user) {
  if (!user?.id) return;
  const id = String(user.id);
  const prev = await readJson(`axiom:p:${id}`);
  await srem("axiom:online", id);
  if (prev?.away) return;
  if (prev) await kvSet(`axiom:p:${id}`, { ...prev, away: true }, PRESENCE_TTL_SEC);
  rosterScan.at = 0;
  await bumpPresence();
}

export async function watchLobby(user, seq = 0, inviteCount = -1, href = "", timeoutMs = 8000, queueCount = -1, presenceRev = -1) {
  user = await resolveSignedUser(user);
  const id = String(user.id);
  const wantSeq = Number(seq) || 0;
  const wantInv = Number(inviteCount);
  const wantQueue = Number(queueCount);
  const wantPresence = Number(presenceRev);
  await touchPresence(user, href);
  ensureSub();
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    let soonest = 0;
    const rid = await getSeat(id);
    if (rid) {
      const rec = await attachMods(await getRoomRecord(rid));
      if (rec?.cpuReadyAt) {
        if (Date.now() + 40 >= rec.cpuReadyAt) await pumpCpu(rec);
        else soonest = rec.cpuReadyAt - Date.now();
      }
      if (rec?.endsAt) {
        const until = arrangeDueAt(rec) - Date.now();
        if (until > 0) soonest = soonest > 0 ? Math.min(soonest, until) : until;
      }
      // Shared snake must keep stepping. A long idle wait left the world frozen until
      // the next wake, so everyone rubber-banded when the snapshot finally landed.
      if (rec?.game === "snake") soonest = Math.max(35, Math.min(soonest > 0 ? soonest : 33, 50));
    }
    const rev = await getPresenceRev();
    const presenceChanged = wantPresence >= 0 && Number(rev) !== wantPresence;
    const snap = await snapshot(id, !presenceChanged);
    const roomSeq = snap.room?.seq || 0;
    if (presenceChanged) return snap;
    if (roomSeq !== wantSeq) return snap;
    if (wantInv >= 0 && snap.invites.length !== wantInv) return snap;
    if (wantQueue >= 0 && (snap.queue?.waiting ?? 0) !== wantQueue) return snap;
    const left = timeoutMs - (Date.now() - started);
    const slice = soonest > 0 ? Math.min(left, soonest) : left;
    if (slice < 20) break;
    await waitWake(id, slice);
  }
  const rev = await getPresenceRev();
  return snapshot(id, wantPresence >= 0 && Number(rev) === wantPresence);
}

export async function snapshot(userId, light = false) {
  await purgeRetiredAccounts();
  const id = String(userId || "");
  const online = light ? [] : await listRoster(id);
  let inviteIds = [];
  let rid = null;
  let watchRaw = "";
  let resultRaw = null;
  let qGame = null;
  let qtRaw = null;
  let presenceRaw = null;
  const piped = await redisPipe((pipe) => {
    pipe.smembers(`axiom:uinv:${id}`);
    pipe.get(`axiom:seat:${id}`);
    pipe.get(`axiom:watch:${id}`);
    pipe.get(`axiom:result:${id}`);
    pipe.get(`axiom:quser:${id}`);
    pipe.get(`axiom:qt:${id}`);
    pipe.get("axiom:presence:rev");
  });
  if (piped) {
    inviteIds = Array.isArray(piped[0]) ? piped[0] : [];
    rid = piped[1] || null;
    watchRaw = piped[2] || "";
    resultRaw = piped[3] || null;
    qGame = piped[4] || null;
    qtRaw = piped[5] || null;
    presenceRaw = piped[6];
  } else {
    inviteIds = await smembers(`axiom:uinv:${id}`);
    rid = await getSeat(id);
    watchRaw = (await kvGet(`axiom:watch:${id}`)) || "";
    resultRaw = await kvGet(`axiom:result:${id}`);
    qGame = await kvGet(`axiom:quser:${id}`);
    qtRaw = await kvGet(`axiom:qt:${id}`);
  }
  const invMap = await mgetJson(inviteIds.map((invId) => `axiom:inv:${invId}`));
  const invites = [];
  for (const invId of inviteIds) {
    const inv = invMap.get(`axiom:inv:${invId}`);
    if (inv) invites.push(inv);
  }
  const watchId = rid ? "" : String(watchRaw || "");
  let room = null;
  if (rid) {
    let rec = await attachMods(await getRoomRecord(rid));
    if (rec) {
      rec = await forfeitIfAbsent(rec, id);
      if (rec) {
        await expireArrange(rec);
        const humans = humanSeatIds(rec.seats);
        if (!Array.isArray(rec.faces) || rec.faces.length !== humans.length) {
          rec.faces = await seatFaces(rec.seats);
        }
        room = await roomFor(rec, id);
      }
    }
  } else if (watchId) {
    let rec = await attachMods(await getRoomRecord(watchId));
    const watching = (rec?.watchers || []).map(String).includes(id);
    if (rec && watching) room = spectateRoom(rec, await godActive(id));
    else await kvDel(`axiom:watch:${id}`);
  }
  const pending = parseStored(resultRaw);
  if (pending?.game) await kvDel(`axiom:result:${id}`);
  let queue = null;
  if (qGame) {
    const waiting = Math.max(1, await llen(qKey(qGame)));
    const ticket = parseTicket(qtRaw);
    queue = { game: String(qGame), waiting, since: Number(ticket?.at) || Date.now() };
  }
  const presenceNum = Number(presenceRaw);
  return {
    online,
    invites,
    room,
    store: lobbyStoreKind(),
    light: Boolean(light),
    presence: Number.isFinite(presenceNum) && presenceNum > 0 ? presenceNum : await getPresenceRev(),
    settlement: pending?.game ? pending : null,
    queue,
  };
}

const roomChains = new Map();
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Serialise every read-modify-write on one room. Without this, two watchers that both see an
 * expired arrange timer (or an action racing a CPU step) each compute their own next state —
 * with different random picks — and the loser silently overwrites the winner: players then hold
 * different tables at the same seq (cards flash/teleport and never resync).
 */
async function withRoomLock(roomId, fn, opts = {}) {
  const id = String(roomId);
  const prev = roomChains.get(id) || Promise.resolve();
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  roomChains.set(id, tail);
  await prev;
  const lockKey = `axiom:roomlock:${id}`;
  const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  let held = false;
  try {
    if (client()) {
      for (let i = 0; i < 120 && !held; i++) {
        held = await kvSetNx(lockKey, token, 4);
        if (!held) await sleepMs(20);
      }
      // The snake tick used to run anyway and save the room it had read before the join,
      // which deleted the player and the next poll put them back at the spawn.
      if (!held && opts.exclusive) return false;
    }
    // Callers that only care about the lock (the snake tick) get `true`.
    // Table actions must get the room back — returning `true` made the client
    // drop the seat and paint the white deal card until the next poll.
    const value = await fn();
    return value === undefined ? true : value;
  } finally {
    if (held) {
      try {
        if ((await kvGet(lockKey)) === token) await kvDel(lockKey);
      } catch {
        /* lock expires on its own */
      }
    }
    release();
    if (roomChains.get(id) === tail) roomChains.delete(id);
  }
}

// A tap in the last second of the Da Vinci arrange window is already on its way when the clock hits 0.
// Expiring exactly at endsAt finished the round first and the tap fell back to the default slot, so the
// server waits a short grace period (client ticks also carry the final slot choice).
const CODA_ARRANGE_GRACE_MS = 600;
function arrangeDueAt(room) {
  if (!room?.endsAt) return 0;
  const grace = room.game === "coda" && room.state?.phase === "arrange" ? CODA_ARRANGE_GRACE_MS : 0;
  return room.endsAt + grace;
}

async function expireArrange(room, force = false) {
  const skewMs = force ? 120 : 0;
  if (!room?.endsAt || Date.now() + skewMs < arrangeDueAt(room)) return;
  // Every table, snake included, steps under the room lock. The unlocked snake tick used to lose
  // steps and aims to concurrent writers (the world ran at ~60% speed, so every client drifted
  // away from the server and "ate" food the server never gave it).
  const ran = await withRoomLock(room.id, async () => {
    const fresh = await attachMods(await getRoomRecord(room.id));
    if (!fresh) return;
    fresh.mods = room.mods || fresh.mods;
    if (Array.isArray(room.faces) && room.faces.length) fresh.faces = fresh.faces ?? room.faces;
    await expireArrangeCore(fresh, force);
    Object.assign(room, fresh);
  }, { exclusive: room.game === "snake" });
  if (ran === false) return;
}

/**
 * Snake steering never touches the room record (that read-modify-write raced the tick and lost
 * aims). Clients drop their latest aim/boost into tiny per-player keys; the tick folds them in.
 */
async function applySnakeControls(room, humans) {
  const snake = room.mods.snake;
  const ids = humans.map((p) => String(p.id));
  if (!ids.length) return;
  const aimKeys = ids.map((id) => `axiom:snakeaim:${id}`);
  const boostKeys = ids.map((id) => `axiom:snakeboost:${id}`);
  const rows = await mgetJson([...aimKeys, ...boostKeys]);
  ids.forEach((id, i) => {
    const aim = rows.get(aimKeys[i]);
    if (aim && Number.isFinite(aim.angle)) {
      room.state = snake.applySnakeAction(room.state, id, { type: "aim", angle: aim.angle, n: aim.n });
    }
    const boost = rows.get(boostKeys[i]);
    if (boost) {
      room.state = snake.applySnakeAction(room.state, id, { type: "boost", on: Boolean(boost.on), n: boost.n });
    }
  });
}

async function applySnakeControl(user, action) {
  const id = String(user.id);
  if ((await getSeat(id)) !== SNAKE_WORLD_ID) throw new Error("Game not found");
  // Store the latest stick only. Ticking the world here took the room lock on every mouse
  // sample, so Enter world waited behind a queue of aims and the snake stepped with the
  // previous heading. The poll tick folds this key in before it steps.
  const n = Number(action.n);
  const seq = Number.isFinite(n) ? n : Date.now();
  if (action.type === "boost") {
    await kvSet(`axiom:snakeboost:${id}`, { on: Boolean(action.on), n: seq }, 300);
    return null;
  }
  const angle = action.type === "dir" ? Math.atan2(Number(action.y), Number(action.x)) : Number(action.angle);
  if (!Number.isFinite(angle)) return null;
  await kvSet(`axiom:snakeaim:${id}`, { angle, n: seq }, 300);
  return null;
}

async function expireArrangeCore(room, force = false) {
  // Client "tick" may run a hair early — allow a tiny skew, never skip the deadline entirely.
  const skewMs = force ? 120 : 0;
  const due = Boolean(room.endsAt && Date.now() + skewMs >= arrangeDueAt(room));
  if (!due) return;
  if (room.game === "coda") {
    if (room.state.phase === "arrange") {
      const before = room.state.arrangeId;
      room.state = room.mods.coda.finishArrange(room.state);
      if (room.state.phase === "arrange" && room.state.arrangeId !== before) {
        room.endsAt = Date.now() + (room.mods.coda.ARRANGE_MS || 5000);
        room.seq = (room.seq || 0) + 1;
        await saveRoom(room);
        return;
      }
    } else if (room.state.rpsReveal && room.mods.coda.finishRps) {
      room.state = room.mods.coda.finishRps(room.state);
    }
  } else if (room.game === "ecard" && room.state.rpsReveal && room.mods.ecard.finishEcardRps) {
    room.state = room.mods.ecard.finishEcardRps(room.state);
  } else if (room.game === "gomoku" && room.state.nigiriReveal && room.state.phase === "nigiri" && room.mods.gomoku.finishGomokuNigiri) {
    room.state = room.mods.gomoku.finishGomokuNigiri(room.state);
  } else if (room.game === "flip7" && room.state?.phase === "roundEnd" && room.mods?.flip?.continueFlipRound) {
    room.state = room.mods.flip.continueFlipRound(room.state);
    room.endsAt = null;
    armCpuThink(room);
    room.seq = (room.seq || 0) + 1;
    await saveRoom(room);
    return;
  } else if (room.game === "snake") {
    const humans = (room.state.players || []).filter((p) => p.human !== false);
    if (!humans.length) {
      room.endsAt = null;
      room.seq = (room.seq || 0) + 1;
      await saveRoom(room);
      return;
    }
    if (room.mods.snake.stepSnake) {
      await applySnakeControls(room, humans);
      const tickMs = room.mods.snake.TICK_MS || 33;
      const now = Date.now();
      let guard = 0;
      let nextAt = room.endsAt || now;
      // Catch up about 2s of real time per poll. A short cap left the server snake behind the
      // one on screen, and the next snapshot dragged it backwards.
      while (nextAt <= now + skewMs && guard++ < 60) {
        room.state = room.mods.snake.stepSnake(room.state, now);
        // Practice bots in a private room still get AI aims each tick.
        if (room.id !== SNAKE_WORLD_ID) {
          for (const p of room.state.players || []) {
            if (p.human === false && p.alive) {
              room.state = room.mods.snake.applySnakeAction(room.state, p.id, room.mods.snake.aiSnake(room.state, p.id));
            }
          }
        }
        nextAt += tickMs;
      }
      room.endsAt = nextAt <= now ? now + tickMs : nextAt; // keep the 33ms phase (max(now+tick) lost a step per call)
      room.seats = (room.state.players || []).filter((p) => p.human !== false).map((p) => String(p.id));
      armCpuThink(room);
      room.seq = (room.seq || 0) + 1;
      await saveRoom(room);
      return;
    }
    return;
  } else if (room.game === "cop" && room.mods?.cop?.stepCop) {
    const now = Date.now();
    const before = room.state;
    room.state = room.mods.cop.stepCop(room.state, now);
    room.endsAt = room.mods.cop.copWakeAt(room.state, now);
    if (room.state !== before) {
      room.seq = (room.seq || 0) + 1;
      await saveRoom(room);
    }
    return;
  } else {
    return;
  }
  room.endsAt = null;
  armCpuThink(room);
  room.seq = (room.seq || 0) + 1;
  await saveRoom(room);
}

export async function createInvite(from, toId, game, meta = {}) {
  from = await resolveSignedUser(from);
  const fromId = String(from.id);
  toId = await canonicalId(toId);
  if (String(game) === "snake") throw new Error("Snake is a shared world — open /play/snake to join everyone online");
  if (String(game) === "halli") throw new Error("Halli Galli is temporarily unavailable");
  if (fromId === toId) throw new Error("You cannot invite yourself");
  // Per-friend cooldown: same target needs 5s; other friends are independent.
  const cdKey = `axiom:invcd:${fromId}:${toId}`;
  const last = Number((await kvGet(cdKey)) || 0);
  if (last && Date.now() - last < INVITE_COOLDOWN_MS) {
    throw new Error("Wait 5 seconds before inviting this friend again");
  }
  const target = await readJson(`axiom:p:${toId}`);
  if (!target) throw new Error("They are not online");
  if (await kvGet(`axiom:quser:${fromId}`)) {
    throw new Error("Cancel match before inviting. You can still practice vs CPU.");
  }
  const fromSeat = await getSeat(fromId);
  const toSeat = await getSeat(toId);
  if (toSeat) throw new Error("Someone is already in a game");
  if (fromSeat) {
    const rec = await getRoomRecord(fromSeat);
    const lobby = rec && OPEN_TABLES.has(rec.game) && isLobbyState(rec.state);
    if (!lobby) throw new Error("Someone is already in a game");
    if (rec.seats[0] !== fromId) throw new Error("Only the host can invite");
    if (rec.seats.length >= tableMax(rec.game)) throw new Error("The table is full");
    if (rec.seats.includes(toId)) throw new Error("They are already seated");
    if (game !== rec.game) throw new Error(`This table is ${rec.game}`);
  }
  const id = uid("inv");
  const invite = {
    id,
    game,
    fromId,
    fromName: playerName(from),
    fromAvatar: from.avatar || "",
    toId,
    toName: target.name,
    toAvatar: target.avatar || "",
    meta,
    createdAt: Date.now(),
  };
  await kvSet(`axiom:inv:${id}`, invite, INVITE_SEC);
  await sadd(`axiom:uinv:${fromId}`, id, INVITE_SEC);
  await sadd(`axiom:uinv:${toId}`, id, INVITE_SEC);
  await kvSet(cdKey, String(Date.now()), 15);
  await wakeUsers([toId, fromId]);
  return invite;
}

export async function respondInvite(user, inviteId, accept, mods) {
  const invite = await readJson(`axiom:inv:${inviteId}`);
  if (!invite) throw new Error("Invite expired");
  if (invite.toId !== user.id) throw new Error("This invite is not for you");
  if (accept && (await kvGet(`axiom:quser:${user.id}`))) {
    throw new Error("Cancel match before joining a table. You can still practice vs CPU.");
  }
  await kvDel(`axiom:inv:${inviteId}`);
  await srem(`axiom:uinv:${invite.fromId}`, inviteId);
  await srem(`axiom:uinv:${invite.toId}`, inviteId);
  if (!accept) {
    // Decline: wake after cleanup so both sides drop the toast together.
    await wakeUsers([invite.fromId, invite.toId]);
    return { ok: true, declined: true };
  }
  await leaveQueue(user.id);
  await leaveQueue(invite.fromId);
  // Do not wake until the seat exists — an early wake used to return invites:[] with room:null,
  // so the host briefly thought the invite vanished and never got the table.
  if (OPEN_TABLES.has(invite.game)) {
    return joinOpenTable(user, invite, mods);
  }
  if ((await getSeat(invite.fromId)) || (await getSeat(invite.toId))) throw new Error("Someone is already in a game");
  const from = await readJson(`axiom:p:${invite.fromId}`);
  if (!from) throw new Error("They went offline");
  const room = startRoom(invite, from, user, mods);
  await saveRoom(room);
  return { ok: true, room: await roomFor({ ...room, mods }, user.id) };
}

function startRoom(invite, from, to, mods) {
  const a = { id: from.id, name: from.name };
  const b = { id: to.id, name: to.name };
  const meta = invite.meta || {};
  let state;
  let endsAt = null;
  if (invite.game === "coda") {
    const black = Math.max(0, Math.min(4, Number(meta.black) || 2));
    const white = 4 - black;
    state = mods.coda.startCodaLobby([a, b], Boolean(meta.useJokers));
  } else if (invite.game === "flip7") {
    state = mods.flip.startFlip7Lobby([a, b]);
  } else if (invite.game === "bj") {
    state = mods.bj.startBjDuel(a, b);
  } else if (invite.game === "m24") {
    state = mods.m24.startM24Duel(a, b);
  } else if (invite.game === "uno") {
    state = mods.uno.startUnoLobby([a, b]);
  } else if (invite.game === "halli") {
    state = mods.halli.startHalliLobby([a, b]);
  } else if (invite.game === "holdem") {
    state = mods.holdem.startHoldemDuel(a, b);
  } else if (invite.game === "ecard") {
    state = mods.ecard.startEcardDuel(a, b);
  } else if (invite.game === "gomoku") {
    state = mods.gomoku.startGomokuDuel(a, b);
  } else if (invite.game === "ttt") {
    state = mods.ttt.startTttDuel(a, b);
  } else if (invite.game === "c4") {
    state = mods.c4.startC4Duel(a, b);
  } else if (invite.game === "snake") {
    state = mods.snake.startSnakeDuel(a, b);
  } else if (invite.game === "cop") {
    state = mods.cop.startCopDuel(a, b);
  } else if (invite.game === "werewolf") {
    state = mods.werewolf.startWerewolfLobby([a, b]);
  } else if (invite.game === "ludo") {
    state = mods.ludo.startLudoDuel(a, b);
  } else if (invite.game === "animal") {
    state = mods.animal.startAnimalDuel(a, b);
  } else if (invite.game === "army") {
    state = mods.army.startArmyDuel(a, b);
  } else {
    throw new Error("Unknown game");
  }
  return {
    id: uid("room"),
    game: invite.game,
    seats: [a.id, b.id],
    faces: [
      { id: a.id, name: from.name, login: from.login || "", avatar: from.avatar || "" },
      { id: b.id, name: to.name || playerName(to), login: to.login || "", avatar: to.avatar || "" },
    ],
    state,
    endsAt,
    seq: 1,
  };
}

async function joinOpenTable(user, invite, mods) {
  const game = invite.game;
  const hostId = String(invite.fromId);
  const joiner = { id: String(user.id), name: playerName(user) };
  if (await getSeat(joiner.id)) throw new Error("You are already in a game");
  const hostSeat = await getSeat(hostId);
  let rec = hostSeat ? await getRoomRecord(hostSeat) : null;
  const host = await readJson(`axiom:p:${hostId}`);
  if (!host) throw new Error("They went offline");
  if (rec && rec.game === game && isLobbyState(rec.state)) {
    if (rec.seats.includes(joiner.id)) throw new Error("Already seated");
    if (rec.seats.length >= tableMax(game)) throw new Error("The table is full");
    rec.seats = [...rec.seats, joiner.id];
    rec.state = await rebuildLobby(rec, joiner, mods);
    rec.readyIds = [];
    rec.seq = (rec.seq || 0) + 1;
    rec.mods = mods;
    rec.faces = await seatFaces(rec.seats);
    await saveRoom(rec);
    return { ok: true, room: await roomFor(rec, user.id) };
  }
  if (hostSeat) throw new Error("Host is already in a game");
  const people = [{ id: hostId, name: host.name }, joiner];
  const state = newLobbyState(game, people, mods, invite.meta || {});
  const room = {
    id: uid("room"),
    game,
    seats: [hostId, joiner.id],
    faces: await seatFaces([hostId, joiner.id]),
    state,
    endsAt: null,
    seq: 1,
    mods,
  };
  await saveRoom(room);
  return { ok: true, room: await roomFor(room, user.id) };
}

function newLobbyState(game, people, mods, meta) {
  if (game === "uno") return mods.uno.startUnoLobby(people);
  if (game === "coda") return mods.coda.startCodaLobby(people, Boolean(meta?.useJokers));
  if (game === "flip7") return mods.flip.startFlip7Lobby(people);
  if (game === "halli") return mods.halli.startHalliLobby(people);
  if (game === "gomoku") return mods.gomoku.startGomokuLobby(people);
  if (game === "ttt") return mods.ttt.startTttLobby(people);
  if (game === "c4") return mods.c4.startC4Lobby(people);
  if (game === "snake") return mods.snake.startSnakeLobby(people);
  if (game === "cop") return mods.cop.startCopLobby(people);
  if (game === "ecard") return mods.ecard.startEcardLobby(people);
  if (game === "bj") return mods.bj.startBjLobby(people);
  if (game === "m24") return mods.m24.startM24Lobby(people);
  if (game === "holdem") return mods.holdem.startHoldemLobby(people);
  if (game === "werewolf") return mods.werewolf.startWerewolfLobby(people);
  if (game === "ludo") return mods.ludo.startLudoLobby(people);
  throw new Error("Unknown table game");
}

async function rebuildLobby(rec, joiner, mods) {
  const people = peopleFromSeats(rec, joiner);
  if (rec.game === "uno") return mods.uno.startUnoLobby(people);
  if (rec.game === "flip7") return mods.flip.startFlip7Lobby(people);
  if (rec.game === "halli") return mods.halli.startHalliLobby(people);
  if (rec.game === "gomoku") return mods.gomoku.startGomokuLobby(people);
  if (rec.game === "ttt") return mods.ttt.startTttLobby(people);
  if (rec.game === "c4") return mods.c4.startC4Lobby(people);
  if (rec.game === "snake") return mods.snake.startSnakeLobby(people);
  if (rec.game === "cop") return mods.cop.startCopLobby(people);
  if (rec.game === "ecard") return mods.ecard.startEcardLobby(people);
  if (rec.game === "bj") return mods.bj.startBjLobby(people);
  if (rec.game === "m24") return mods.m24.startM24Lobby(people);
  if (rec.game === "holdem") return mods.holdem.startHoldemLobby(people);
  if (rec.game === "werewolf") return mods.werewolf.startWerewolfLobby(people);
  if (rec.game === "ludo") return mods.ludo.startLudoLobby(people);
  if (rec.game === "coda") {
    const prevPlayers = rec.state?.players || [];
    rec.state = mods.coda.startCodaLobby(people, Boolean(rec.state?.useJokers));
    await stampLuck(rec);
    let state = rec.state;
    for (const p of prevPlayers) {
      if (!people.some((x) => x.id === p.id)) continue;
      state = mods.coda.applyAction(state, p.id, { type: "pick", black: p.black ?? 2, white: p.white ?? 2 });
      if (p.ready && !isCpuId(p.id)) state = mods.coda.applyAction(state, p.id, { type: "ready" });
    }
    return mixCodaCpus(state, mods);
  }
  return rec.state;
}

function mixCodaCpus(state, mods) {
  let next = state;
  for (const p of next.players || []) {
    if (!isCpuPlayer(p)) continue;
    const open = Math.max(1, (p.black ?? 0) + (p.white ?? 0) || 4);
    const black = Math.min(open, Math.max(0, p.black ?? Math.floor(open / 2)));
    next = mods.coda.applyAction(next, p.id, { type: "pick", black, white: open - black });
  }
  return next;
}

const CPU_THINK_MS = 400;
const FLIP_RESOLVE_MS = 900;

function noteFlipResolve(room, beforePhase) {
  if (room?.game !== "flip7") return;
  if (room.state?.phase === "roundEnd" && beforePhase !== "roundEnd") {
    room.endsAt = Date.now() + FLIP_RESOLVE_MS;
  } else if (beforePhase === "roundEnd" && room.state?.phase !== "roundEnd") {
    room.endsAt = null;
  }
}

function cpuIsToAct(room) {
  const s = room?.state;
  if (!s || s.phase === "over" || isLobbyState(s) || s.phase === "arrange" || s.street === "over") return false;
  if (room.game === "holdem") {
    if (s.street === "lobby" || s.street === "over" || s.street === "showdown") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "bj") {
    if (s.phase !== "play") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "m24") {
    if (s.phase !== "play") return false;
    return s.players.some((p) => isCpuPlayer(p));
  }
  if (room.game === "coda") {
    if (s.phase === "rps" && !s.rpsReveal) {
      return s.players.some((p) => isCpuPlayer(p) && !s.rpsThrows?.[p.id]);
    }
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur) && (s.phase === "draw" || s.phase === "guess" || s.phase === "continue" || s.phase === "penalty"));
  }
  if (room.game === "flip7") {
    const cur = s.players[s.turn];
    if (!cur || (s.phase !== "action" && s.phase !== "target")) return false;
    if (s.phase === "action" && cur.pendingFlip3 > 0) return true;
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "uno") {
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "halli") {
    if (s.phase !== "play") return false;
    if (room.mods?.halli?.ringingFruit?.(s)) {
      return s.players.some((p) => isCpuPlayer(p) && !p.out);
    }
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur) && !cur.out);
  }
  if (room.game === "gomoku") {
    if (s.undoRequest && s.phase === "play") {
      const opp = (s.players || []).find((p) => String(p.id) !== String(s.undoRequest.by));
      return Boolean(opp && isCpuPlayer(opp));
    }
    if (s.nigiriReveal && s.phase === "nigiri") return false;
    if (s.phase === "nigiri") {
      if (s.grabCount == null) {
        const grabber = s.players.find((p) => String(p.id) === String(s.grabberId));
        return Boolean(grabber && isCpuPlayer(grabber));
      }
      const guesser = s.players.find((p) => String(p.id) === String(s.guesserId));
      return Boolean(!s.guessParity && guesser && isCpuPlayer(guesser));
    }
    if (s.phase === "pick") {
      const chooser = s.players.find((p) => String(p.id) === String(s.chooserId));
      return Boolean(chooser && isCpuPlayer(chooser));
    }
    if (s.phase !== "play") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "ttt" || room.game === "c4") {
    if (s.phase !== "play") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "snake") {
    if (s.phase !== "play" && s.phase !== "countdown") return false;
    return s.players.some((p) => isCpuPlayer(p) && p.alive);
  }
  if (room.game === "ecard") {
    if (s.rpsReveal) return false;
    if (s.phase === "rps") {
      return s.players.some((p) => isCpuPlayer(p) && !s.rpsThrows?.[p.id]);
    }
    if (s.phase === "role") {
      const chooser = s.players.find((p) => p.id === s.roleChooserId);
      return Boolean(chooser && isCpuPlayer(chooser));
    }
    if (s.phase === "reveal") {
      return s.players.some((p) => isCpuPlayer(p));
    }
    if (s.phase === "pick") {
      return s.players.some((p) => isCpuPlayer(p) && !p.locked);
    }
  }
  if (room.game === "bj") {
    if (s.phase !== "play") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur) && !cur.stood);
  }
  if (room.game === "m24") {
    if (s.phase !== "play") return false;
    return s.players.some((p) => isCpuPlayer(p));
  }
  if (room.game === "holdem") {
    if (s.street === "lobby" || s.street === "over" || s.street === "showdown") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  if (room.game === "werewolf") {
    if (s.phase === "night_wolves") {
      return s.players.some((p) => isCpuPlayer(p) && p.alive && p.role === "werewolf" && !s.wolfVotes?.[p.id]);
    }
    if (s.phase === "night_seer") {
      return s.players.some((p) => isCpuPlayer(p) && p.alive && p.role === "seer" && !s.seerChecked);
    }
    if (s.phase === "night_witch") {
      return s.players.some((p) => isCpuPlayer(p) && p.alive && p.role === "witch" && !s.witchDone);
    }
    if (s.phase === "dawn") {
      return s.players.some((p) => isCpuPlayer(p));
    }
    if (s.phase === "vote") {
      return s.players.some((p) => isCpuPlayer(p) && p.alive && !p.voteFor);
    }
    return false;
  }
  if (room.game === "ludo") {
    if (s.phase !== "roll" && s.phase !== "move") return false;
    const cur = s.players[s.turn];
    return Boolean(isCpuPlayer(cur));
  }
  return false;
}

function armCpuThink(room) {
  if (!cpuIsToAct(room)) {
    room.cpuReadyAt = null;
    return;
  }
  // RAPFI already spends wall-clock time thinking; don't add a full extra second.
  // Make 24 races humans �?give the CPU a few seconds like local practice.
  const undoWait = room.mods?.gomoku?.UNDO_ANSWER_MS || 700;
  const delay =
    room.game === "gomoku" && room.state?.undoRequest
      ? undoWait
      : room.game === "gomoku" && rapfiAvailable()
        ? 180
        : room.game === "m24"
          ? 8000
          : room.game === "snake"
            ? 80
            : CPU_THINK_MS;
  room.cpuReadyAt = Date.now() + delay;
}

async function pumpCpu(room) {
  if (!room?.id || !room.cpuReadyAt || Date.now() + 40 < room.cpuReadyAt) return false;
  const lockTtl = room.game === "gomoku" && rapfiAvailable() ? 30 : 4;
  if (!(await kvSetNx(`axiom:cpustep:${room.id}`, "1", lockTtl))) return false;
  try {
    const step = async () => {
      const fresh = await attachMods(await getRoomRecord(room.id));
      if (!fresh) return false;
      fresh.mods = fresh.mods || room.mods;
      if (!fresh.cpuReadyAt || Date.now() + 40 < fresh.cpuReadyAt || !cpuIsToAct(fresh)) return false;
      await stampLuck(fresh);
      const ok = await playOneCpuTurn(fresh);
      if (!ok) {
        fresh.cpuReadyAt = null;
      } else {
        fresh.cpuReadyAt = cpuIsToAct(fresh) ? Date.now() + CPU_THINK_MS : null;
      }
      fresh.seq = (fresh.seq || 0) + 1;
      await saveRoom(fresh);
      Object.assign(room, fresh);
      return true;
    };
    // Engine search (RAPFI) can run for seconds; the snake world is lock-free by design.
    if (room.game === "snake" || (room.game === "gomoku" && rapfiAvailable())) return await step();
    return await withRoomLock(room.id, step);
  } finally {
    await kvDel(`axiom:cpustep:${room.id}`);
  }
}

async function playOneCpuTurn(room) {
  const mods = room.mods;
  const s = room.state;
  if (!mods || !s || !cpuIsToAct(room)) return false;

  if (room.game === "coda") {
    if (s.phase === "rps" && !s.rpsReveal) {
      const cpu = s.players.find((p) => isCpuPlayer(p) && !s.rpsThrows?.[p.id]);
      if (!cpu) return false;
      const hand = ["rock", "paper", "scissors"][Math.floor(Math.random() * 3)];
      room.state = mods.coda.applyAction(s, cpu.id, { type: "rps", throw: hand });
      return true;
    }
    const cur = s.players[s.turn];
    if (s.phase === "draw") {
      room.state = mods.coda.applyAction(s, cur.id, { type: "draw", color: mods.coda.aiDrawColor(s) });
      return true;
    }
    if (s.phase === "guess") {
      const g = mods.coda.aiGuess(s);
      if (!g) return false;
      if (!s.selected || s.selected.playerId !== g.playerId || s.selected.index !== g.index) {
        room.state = mods.coda.applyAction(s, cur.id, { type: "select", playerId: g.playerId, index: g.index });
        return true;
      }
      room.state = mods.coda.applyAction(s, cur.id, { type: "guess", value: g.value });
      return true;
    }
    if (s.phase === "continue") {
      const keep = mods.coda.aiShouldContinue(s);
      room.state = mods.coda.applyAction(s, cur.id, { type: keep ? "continue" : "stay" });
      return true;
    }
    if (s.phase === "penalty") {
      const index = mods.coda.aiPenaltyIndex(s);
      if (index < 0) return false;
      room.state = mods.coda.applyAction(s, cur.id, { type: "penalty", index });
      return true;
    }
    return false;
  }

  if (room.game === "uno") {
    const cur = s.players[s.turn];
    room.state = mods.uno.applyUnoAction(s, cur.id, mods.uno.aiUno(s));
    return true;
  }

  if (room.game === "flip7") {
    const beforePhase = s.phase;
    const cur = s.players[s.turn];
    if (s.phase === "roundEnd") {
      room.state = mods.flip.continueFlipRound(s);
      if (room.state === s) return false;
      noteFlipResolve(room, beforePhase);
      return true;
    }
    if (s.phase === "target") {
      if (!isCpuPlayer(cur)) return false;
      room.state = mods.flip.applyFlipAction(s, cur.id, { type: "target", targetId: mods.flip.aiTarget(s) });
      noteFlipResolve(room, beforePhase);
      return true;
    }
    if (s.phase === "action") {
      if (cur.pendingFlip3 > 0) {
        room.state = mods.flip.applyFlipAction(s, cur.id, { type: "hit" });
        noteFlipResolve(room, beforePhase);
        return true;
      }
      if (!isCpuPlayer(cur)) return false;
      room.state = mods.flip.applyFlipAction(s, cur.id, { type: mods.flip.aiDecide(s) });
      noteFlipResolve(room, beforePhase);
      return true;
    }
    return false;
  }

  if (room.game === "halli") {
    if (mods.halli.ringingFruit(s)) {
      const cpu = s.players.find((p) => isCpuPlayer(p) && !p.out);
      if (!cpu) return false;
      room.state = mods.halli.applyHalliAction(s, cpu.id, { type: "ring" });
      return true;
    }
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur) || cur.out) return false;
    room.state = mods.halli.applyHalliAction(s, cur.id, mods.halli.aiHalli(s));
    return true;
  }

  if (room.game === "gomoku") {
    if (s.undoRequest && s.phase === "play") {
      const opp = (s.players || []).find((p) => String(p.id) !== String(s.undoRequest.by));
      if (!opp || !isCpuPlayer(opp)) return false;
      room.state = mods.gomoku.applyGomokuAction(s, opp.id, { type: "undo-answer", accept: true });
      return true;
    }
    if (s.phase === "nigiri" && !s.nigiriReveal) {
      const cpu =
        s.grabCount == null
          ? s.players.find((p) => String(p.id) === String(s.grabberId) && isCpuPlayer(p))
          : s.players.find((p) => String(p.id) === String(s.guesserId) && isCpuPlayer(p) && !s.guessParity);
      if (!cpu) return false;
      room.state = mods.gomoku.applyGomokuAction(s, cpu.id, mods.gomoku.aiGomoku(s));
      if (room.state.nigiriReveal && !s.nigiriReveal) {
        room.endsAt = Date.now() + (mods.gomoku.NIGIRI_REVEAL_MS || mods.gomoku.RPS_REVEAL_MS || 2400);
      }
      return true;
    }
    if (s.phase === "pick") {
      const cpu = s.players.find((p) => String(p.id) === String(s.chooserId) && isCpuPlayer(p));
      if (!cpu) return false;
      room.state = mods.gomoku.applyGomokuAction(s, cpu.id, mods.gomoku.aiGomoku(s));
      return true;
    }
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur) || !cur.stone) return false;
    // Prefer RAPFI (Gomocup) when RAPFI_PATH / server/engines is configured.
    if (s.phase === "play" && rapfiAvailable()) {
      const move = await rapfiSuggest(s.board, cur.stone);
      const forbidden =
        Number(cur.stone) === 1 &&
        move &&
        typeof mods.gomoku.blackMoveFoul === "function" &&
        mods.gomoku.blackMoveFoul(s.board, move.r, move.c);
      if (move && !forbidden) {
        const next = mods.gomoku.applyGomokuAction(s, cur.id, { type: "place", r: move.r, c: move.c });
        const played = next !== s && next.last?.r === move.r && next.last?.c === move.c && !next.foul;
        const won = next !== s && next.phase === "over" && String(next.winnerId) === String(cur.id) && !next.foul;
        if (played || won) {
          room.state = next;
          return true;
        }
      }
    }
    room.state = mods.gomoku.applyGomokuAction(s, cur.id, mods.gomoku.aiGomoku(s));
    return true;
  }

  if (room.game === "ttt") {
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur)) return false;
    room.state = mods.ttt.applyTttAction(s, cur.id, mods.ttt.aiTtt(s));
    return true;
  }

  if (room.game === "c4") {
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur)) return false;
    room.state = mods.c4.applyC4Action(s, cur.id, mods.c4.aiC4(s));
    return true;
  }

  if (room.game === "snake") {
    let next = s;
    for (const p of s.players) {
      if (!isCpuPlayer(p) || !p.alive) continue;
      next = mods.snake.applySnakeAction(next, p.id, mods.snake.aiSnake(next, p.id));
    }
    if (next === s) return false;
    room.state = next;
    return true;
  }

  if (room.game === "ecard") {
    if (s.phase === "reveal") {
      const cpu = s.players.find((p) => isCpuPlayer(p));
      if (!cpu) return false;
      room.state = mods.ecard.applyEcardAction(s, cpu.id, { type: "next" });
      return true;
    }
    if (s.phase === "rps" && !s.rpsReveal) {
      const cpu = s.players.find((p) => isCpuPlayer(p) && !s.rpsThrows?.[p.id]);
      if (!cpu) return false;
      room.state = mods.ecard.applyEcardAction(s, cpu.id, mods.ecard.aiEcard(s, cpu.id));
      return true;
    }
    if (s.phase === "role") {
      const cpu = s.players.find((p) => p.id === s.roleChooserId && isCpuPlayer(p));
      if (!cpu) return false;
      room.state = mods.ecard.applyEcardAction(s, cpu.id, mods.ecard.aiEcard(s, cpu.id));
      return true;
    }
    if (s.phase === "pick") {
      const cpu = s.players.find((p) => isCpuPlayer(p) && !p.locked);
      if (!cpu) return false;
      let next = s;
      const act = mods.ecard.aiEcard(next, cpu.id);
      next = mods.ecard.applyEcardAction(next, cpu.id, act);
      const after = next.players.find((p) => p.id === cpu.id);
      if (after && after.selectedId && !after.locked) {
        next = mods.ecard.applyEcardAction(next, cpu.id, { type: "lock" });
      }
      room.state = next;
      return true;
    }
  }

  if (room.game === "bj") {
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur)) return false;
    room.state = mods.bj.applyBjDuelAction(s, cur.id, mods.bj.aiBjAction(s));
    return true;
  }

  if (room.game === "m24") {
    const cpu = s.players.find((p) => isCpuPlayer(p));
    if (!cpu || !s.solution) return false;
    room.state = mods.m24.applyM24Action(s, cpu.id, { type: "submit", expr: s.solution });
    return true;
  }

  if (room.game === "holdem") {
    const cur = s.players[s.turn];
    if (!isCpuPlayer(cur)) return false;
    try {
      room.state = mods.holdem.applyHoldemAction(s, cur.id, mods.holdem.holdemBotAct(s, cur.id));
    } catch {
      try {
        room.state = mods.holdem.applyHoldemAction(s, cur.id, { type: "call" });
      } catch {
        try {
          room.state = mods.holdem.applyHoldemAction(s, cur.id, { type: "check" });
        } catch {
          room.state = mods.holdem.applyHoldemAction(s, cur.id, { type: "fold" });
        }
      }
    }
    return true;
  }

  if (room.game === "werewolf") {
    let cpu = null;
    if (s.phase === "night_wolves") {
      cpu = s.players.find((p) => isCpuPlayer(p) && p.alive && p.role === "werewolf" && !s.wolfVotes?.[p.id]);
    } else if (s.phase === "night_seer") {
      cpu = s.players.find((p) => isCpuPlayer(p) && p.alive && p.role === "seer" && !s.seerChecked);
    } else if (s.phase === "night_witch") {
      cpu = s.players.find((p) => isCpuPlayer(p) && p.alive && p.role === "witch" && !s.witchDone);
    } else if (s.phase === "dawn") {
      cpu = s.players.find((p) => isCpuPlayer(p));
    } else if (s.phase === "vote") {
      cpu = s.players.find((p) => isCpuPlayer(p) && p.alive && !p.voteFor);
    }
    if (!cpu) return false;
    room.state = mods.werewolf.applyWerewolfAction(s, cpu.id, mods.werewolf.aiWerewolf(s, cpu.id));
    return true;
  }

  if (room.game === "ludo") {
    const cur = s.players[s.turn];
    if (!cur || !isCpuPlayer(cur)) return false;
    const next = mods.ludo.applyLudoAction(s, cur.id, mods.ludo.aiLudo(s));
    if (next === s) return false;
    room.state = next;
    return true;
  }

  return false;
}

const OPEN_TABLES = new Set([
  "coda",
  "uno",
  "flip7",
  // Deferred — Halli Galli
  // "halli",
  "gomoku",
  "ttt",
  "c4",
  "cop",
  // snake is a shared world — not an open table
  "ecard",
  "bj",
  "m24",
  "holdem",
  // Deferred — Werewolf
  // "werewolf",
  // Deferred — Flying Chess
  // "ludo",
]);

const actionFlights = new Map();

export async function applyRoomAction(user, roomId, action, mods) {
  void touchPresence(user);
  if (
    String(roomId) === SNAKE_WORLD_ID &&
    action &&
    (action.type === "aim" || action.type === "dir" || action.type === "boost")
  ) {
    return applySnakeControl(user, action);
  }
  const actionId = action && action.actionId ? String(action.actionId) : "";
  const flightKey = actionId ? `${roomId}:${user.id}:${actionId}` : "";
  if (flightKey) {
    const pending = actionFlights.get(flightKey);
    if (pending) return pending;
  }
  const run = (async () => {
    mods = mods || (await getMods());
    const peek = await getRoomRecord(roomId);
    if (!peek || !peek.seats.includes(user.id)) throw new Error("Game not found");
    // Snake world keeps its own lock-free tick loop; every other table is serialised per room.
    if (peek.game === "snake") return applyRoomActionLocked(user, roomId, action, mods);
    return withRoomLock(roomId, () => applyRoomActionLocked(user, roomId, action, mods));
  })();
  if (flightKey) {
    actionFlights.set(flightKey, run);
    void run.finally(() => {
      if (actionFlights.get(flightKey) === run) actionFlights.delete(flightKey);
    });
  }
  return run;
}

async function applyRoomActionLocked(user, roomId, action, mods) {
  const rec = await getRoomRecord(roomId);
  if (!rec || !rec.seats.includes(user.id)) throw new Error("Game not found");
  const room = { ...rec, mods };
  await expireArrangeCore(room);
  await stampLuck(room);
  if (action?.actionId && (room.actionIds || []).map(String).includes(String(action.actionId))) {
    return roomFor(room, user.id);
  }
  if (action && action.type === "tick") {
    // The ticking client reports the slot(s) it is showing, so a last-second tap that is still in flight
    // (or was lost) cannot make the table fall back to the default slot.
    if (room.game === "coda" && room.state?.phase === "arrange" && Array.isArray(action.slots) && action.slots.length) {
      const prior = room.state;
      for (const s of action.slots.slice(-8)) {
        if (!s || typeof s !== "object") continue;
        try {
          room.state = mods.coda.applyAction(room.state, user.id, {
            type: "slot",
            index: Number(s.index),
            tileId: s.tileId,
            leftId: s.leftId ?? null,
            rightId: s.rightId ?? null,
          });
        } catch {}
      }
      if (room.state !== prior) {
        room.seq = (room.seq || 0) + 1;
        await saveRoom(room, { skipRemember: true });
      }
    }
    await expireArrangeCore(room, true);
    return roomFor(room, user.id);
  }
  if (
    action &&
    (action.type === "ready" || action.type === "start") &&
    isLobbyState(room.state) &&
    room.game !== "coda"
  ) {
    const id = String(user.id);
    room.readyIds = [...new Set([...(room.readyIds || []).map(String), id])];
    const humans = humanSeatIds(room.seats);
    const need = minStart(room.game);
    const allReady =
      room.seats.length >= need &&
      humans.length >= 1 &&
      humans.every((hid) => room.readyIds.includes(String(hid)));
    if (allReady) {
      autoStartMatched(room, mods);
      room.readyIds = [];
      armCpuThink(room);
    }
    if (action?.actionId) room.actionIds = [...(room.actionIds || []), String(action.actionId)].slice(-48);
    room.seq = (room.seq || 0) + 1;
    await saveRoom(room, { skipRemember: true });
    return roomFor(room, user.id);
  }
  const before = room.state;
  if (room.game === "coda") {
    room.state = mods.coda.applyAction(room.state, user.id, action);
    if (room.state.phase === "arrange" && before.phase !== "arrange") {
      room.endsAt = Date.now() + mods.coda.ARRANGE_MS;
    } else if (room.state.rpsReveal && !before.rpsReveal) {
      room.endsAt = Date.now() + (mods.coda.RPS_REVEAL_MS || 2800);
    }
  } else if (room.game === "flip7") {
    room.state = mods.flip.applyFlipAction(room.state, user.id, action);
    noteFlipResolve(room, before.phase);
  } else if (room.game === "bj") {
    room.state = mods.bj.applyBjDuelAction(room.state, user.id, action);
  } else if (room.game === "m24") {
    room.state = mods.m24.applyM24Action(room.state, user.id, action);
  } else if (room.game === "uno") {
    room.state = mods.uno.applyUnoAction(room.state, user.id, action);
  } else if (room.game === "halli") {
    room.state = mods.halli.applyHalliAction(room.state, user.id, action);
  } else if (room.game === "holdem") {
    room.state = mods.holdem.applyHoldemAction(room.state, user.id, action);
  } else if (room.game === "ecard") {
    room.state = mods.ecard.applyEcardAction(room.state, user.id, action);
    if (room.state.rpsReveal && !before.rpsReveal) {
      room.endsAt = Date.now() + (mods.ecard.RPS_REVEAL_MS || 2800);
    }
  } else if (room.game === "gomoku") {
    room.state = mods.gomoku.applyGomokuAction(room.state, user.id, action);
    if (room.state.nigiriReveal && !before.nigiriReveal) {
      room.endsAt = Date.now() + (mods.gomoku.NIGIRI_REVEAL_MS || mods.gomoku.RPS_REVEAL_MS || 2400);
    }
  } else if (room.game === "ttt") {
    room.state = mods.ttt.applyTttAction(room.state, user.id, action);
  } else if (room.game === "c4") {
    room.state = mods.c4.applyC4Action(room.state, user.id, action);
  } else if (room.game === "cop") {
    const now = Date.now();
    room.state = mods.cop.applyCopAction(room.state, user.id, action, now);
    room.endsAt = mods.cop.copWakeAt(room.state, now);
  } else if (room.game === "snake") {
    room.state = mods.snake.applySnakeAction(room.state, user.id, action);
    const tickMs = mods.snake.TICK_MS || 33;
    const now = Date.now();
    let guard = 0;
    let nextAt = room.endsAt || now;
    while (nextAt <= now + 2 && guard++ < 24) {
      room.state = mods.snake.stepSnake(room.state, now);
      nextAt += tickMs;
    }
    room.endsAt = nextAt <= now ? now + tickMs : nextAt; // keep the 33ms phase (max(now+tick) lost a step per call)
    await syncSnakeSeats(room);
  } else if (room.game === "werewolf") {
    room.state = mods.werewolf.applyWerewolfAction(room.state, user.id, action);
  } else if (room.game === "ludo") {
    room.state = mods.ludo.applyLudoAction(room.state, user.id, action);
  } else if (room.game === "animal") {
    room.state = mods.animal.applyAnimalAction(room.state, user.id, action);
  } else if (room.game === "army") {
    room.state = mods.army.applyArmyAction(room.state, user.id, action);
  }
  armCpuThink(room);
  if (action?.actionId && room.state !== before) {
    room.actionIds = [...(room.actionIds || []), String(action.actionId)].slice(-48);
  }
  room.seq = (room.seq || 0) + 1;
  await saveRoom(room, { skipRemember: true });
  return roomFor(room, user.id);
}

async function releaseSeat(rec, userId) {
  const id = String(userId);
  await kvDel(`axiom:seat:${id}`);
  if (!rec?.id) return null;
  const loaded = await attachMods(await getRoomRecord(rec.id));
  const fresh = loaded || rec;
  if (rec.state?.forfeit && !fresh.state?.forfeit) {
    fresh.state = rec.state;
    fresh.endsAt = null;
  }
  const seats = [];
  for (const sid of fresh.seats || []) {
    if (String(sid) === id) continue;
    if (isCpuId(sid)) {
      seats.push(sid);
      continue;
    }
    if ((await getSeat(sid)) === fresh.id) seats.push(sid);
  }
  fresh.seats = seats;
  fresh.cpuReadyAt = null;
  if (!humanSeatIds(seats).length) {
    await kvDel(`axiom:room:${fresh.id}`);
    await wakeUsers(humanSeatIds(rec.seats || []));
    rec.seats = seats;
    return null;
  }
  fresh.seq = (fresh.seq || 0) + 1;
  await saveRoom(fresh);
  Object.assign(rec, fresh);
  return fresh;
}

function dropLeaver(rec, userId) {
  const mods = rec?.mods;
  const id = String(userId);
  if (!mods || !rec?.state) return null;
  if (rec.game === "flip7" && mods.flip?.leaveFlip7) return mods.flip.leaveFlip7(rec.state, id);
  if (rec.game === "uno" && mods.uno?.leaveUno) return mods.uno.leaveUno(rec.state, id);
  if (rec.game === "halli" && mods.halli?.leaveHalli) return mods.halli.leaveHalli(rec.state, id);
  if (rec.game === "ludo" && mods.ludo?.leaveLudo) return mods.ludo.leaveLudo(rec.state, id);
  if (rec.game === "coda" && mods.coda?.leaveCoda) return mods.coda.leaveCoda(rec.state, id);
  return null;
}

/** A seated human who has actually been gone for minutes loses. A late poll must not. */
async function forfeitIfAbsent(rec, exceptId) {
  if (!rec || !isLiveMatchState(rec.game, rec.state)) return rec;
  const now = Date.now();
  const humans = humanSeatIds(rec.seats);
  for (const id of humans) {
    if (id === exceptId) continue;
    let presence = null;
    try {
      presence = await readJsonLive(`axiom:p:${id}`);
    } catch {
      // A store blip is not a player leaving. Ending the hand here used to drop a live match.
      continue;
    }
    // The presence record lives for minutes. A missing one means that whole window
    // passed; a record younger than MATCH_ABSENT_MS means they are still at the table.
    // (A 20s lapse used to delete the record and forfeit the hand on the spot.)
    if (presence && now - Number(presence.seenAt || 0) <= MATCH_ABSENT_MS) continue;
    const counted = await settleLiveLeave(rec, id);
    if (!counted) continue;
    const view = (await roomFor(rec, id))?.view ?? rec.state;
    await kvSet(`axiom:result:${id}`, { game: rec.game, view: { ...view, forfeit: true, forfeitId: id, message: "You left. You lose." } }, 60);
    return releaseSeat(rec, id);
  }
  return rec;
}

async function syncSnakeSeats(rec) {
  rec.seats = (rec.state?.players || []).filter((p) => p.human !== false).map((p) => String(p.id));
  rec.faces = await seatFaces(rec.seats);
}

export async function joinSnakeWorld(user, hue) {
  const mods = await getMods();
  const userId = String(user.id);
  await touchPresence(user);
  await leaveQueue(userId);
  const seated = await getSeat(userId);
  if (seated && seated !== SNAKE_WORLD_ID) {
    const prior = await attachMods(await getRoomRecord(seated));
    if (prior) await vacateSeat(userId, prior);
    else await kvDel(`axiom:seat:${userId}`);
  }
  // A previous session's last aim/boost must not steer (or boost) the fresh snake.
  await kvDel(`axiom:snakeaim:${userId}`);
  await kvDel(`axiom:snakeboost:${userId}`);
  // Serialised with the world's tick: an unlocked join used to be overwritten by a concurrent step.
  let joined = null;
  let placed = false;
  for (let attempt = 0; attempt < 4 && !placed; attempt++) {
    placed = await withRoomLock(SNAKE_WORLD_ID, async () => {
    let rec = await attachMods(await getRoomRecord(SNAKE_WORLD_ID));
    if (!rec) {
      rec = {
        id: SNAKE_WORLD_ID,
        game: "snake",
        seats: [],
        faces: [],
        state: mods.snake.createSnakeWorld(),
        endsAt: null,
        seq: 1,
        mods,
        readyIds: [],
        matched: false,
        seekingMatch: false,
      };
    } else {
      rec = { ...rec, mods };
    }
    rec.state = mods.snake.joinSnake(rec.state, {
      id: userId,
      name: playerName(user),
      human: true,
      hue: mods.snake.cleanHue ? mods.snake.cleanHue(hue) : undefined,
    });
    await syncSnakeSeats(rec);
    if (!rec.endsAt || rec.endsAt < Date.now()) {
      rec.endsAt = Date.now() + (mods.snake.TICK_MS || 33);
    }
    rec.seq = (rec.seq || 0) + 1;
    await saveRoom(rec);
    await wakeUsers(rec.seats);
    joined = await roomFor(rec, userId);
  }, { exclusive: true });
    if (!placed) await sleepMs(40);
  }
  const snap = await snapshot(userId);
  // Prefer the seat we just wrote — a concurrent leave/forfeit poll must not blank the join reply.
  if (!snap.room && joined) return { ...snap, room: joined };
  return snap;
}

const QUIT_GAMES = new Set([
  "coda",
  "flip7",
  "bj",
  "holdem",
  "uno",
  "halli",
  "ecard",
  "gomoku",
  "ttt",
  "c4",
  "cop",
  "m24",
  "werewolf",
  "ludo",
  "animal",
  "army",
]);

function quitEntry(game, userId, matchId, names) {
  const id = String(userId);
  return {
    id: matchId,
    game,
    at: Date.now(),
    names,
    winnerId: null,
    winnerIds: [],
    forfeitId: id,
    you: id,
  };
}

/** A mid-match quit is a loss even when the table keeps playing. */
async function noteQuit(room, userId) {
  const id = await canonicalId(String(userId));
  const game = String(room?.game || "");
  if (!id || !QUIT_GAMES.has(game)) return;
  const matchId = `quit:${room.id}:${id}`;
  let claimed = true;
  try {
    claimed = await kvSetNx(`axiom:quitdone:${matchId}`, "1", TAPE_TTL);
  } catch {
    claimed = true;
  }
  if (!claimed) return;
  const names = (room.faces || []).map((f) => f?.name).filter(Boolean);
  const entry = quitEntry(game, id, matchId, names);
  await persistCareerHist(id, entry);
  await bumpCareerStat(id, entry);
}

/**
 * Count a live leave, then save.
 * If the leave ends the match, everyone still seated is archived (leaver = loss, awarded stayers = win).
 * If the table continues, only the leaver is recorded, so they are not skipped when the room later closes.
 */
async function settleLiveLeave(rec, userId) {
  const id = String(userId);
  if (!rec || !isLiveMatchState(rec.game, rec.state) || !QUIT_GAMES.has(rec.game)) return false;
  const seat = (rec.state?.players || []).find((p) => String(p.id) === id);
  if (seat?.status === "left") return false;
  const dropped = dropLeaver(rec, id);
  rec.state = dropped || applyForfeit(rec.state, rec.game, id);
  rec.endsAt = null;
  rec.cpuReadyAt = null;
  if (isMatchOver(rec.game, rec.state)) await saveRoom(rec);
  else {
    await noteQuit(rec, id);
    await saveRoom(rec);
  }
  return true;
}

/** Logged-in practice abandoned after the match started. Lobby resets do not count. */
export async function recordPracticeLoss(user, game) {
  const id = await canonicalId(String(user?.id || ""));
  const g = String(game || "");
  if (!id || !QUIT_GAMES.has(g)) return { ok: true };
  const matchId = `practice:${id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const entry = quitEntry(g, id, matchId, [playerName(user), "CPU"]);
  await persistCareerHist(id, entry);
  await bumpCareerStat(id, entry);
  return { ok: true };
}

export async function leaveRoom(userId, expectedRoomId = null) {
  const id = String(userId || "");
  const expected = expectedRoomId ? String(expectedRoomId) : null;
  const watchId = String((await kvGet(`axiom:watch:${id}`)) || "");
  if (watchId && (!expected || expected === watchId || expected.startsWith("replay:"))) {
    await dropWatcher(id, watchId);
    const seated = await getSeat(id);
    if (!seated) return snapshot(id, true);
  }
  const rid = await getSeat(id);
  // Client leave-on-navigate can race a just-finished match/invite seat claim. If the seat already
  // moved (or the expected room is already gone and we are only queued), do not cancel the queue
  // or vacate the new table.
  if (expected) {
    if (rid && rid !== expected) return snapshot(id, true);
    if (!rid) return snapshot(id, true);
  }
  await leaveQueue(id);
  if (!rid) return snapshot(id, true);
  const rec = await attachMods(await getRoomRecord(rid));
  if (!rec) {
    await kvDel(`axiom:seat:${id}`);
    return snapshot(id, true);
  }
  userId = id;

  // Shared snake world: drop the snake, keep the map alive.
  if (rec.game === "snake" && (rec.id === SNAKE_WORLD_ID || rec.state?.mode === "world" || WORLD_GAMES.has(rec.game))) {
    if (rec.mods?.snake?.leaveSnake) {
      await withRoomLock(rec.id, async () => {
        const fresh = (await attachMods(await getRoomRecord(rec.id))) || rec;
        fresh.mods = rec.mods;
        fresh.state = fresh.mods.snake.leaveSnake(fresh.state, userId);
        await syncSnakeSeats(fresh);
        if (!fresh.seats.length) fresh.endsAt = null;
        fresh.seq = (fresh.seq || 0) + 1;
        await saveRoom(fresh);
        await wakeUsers(fresh.seats);
      });
    }
    await kvDel(`axiom:seat:${userId}`);
    return snapshot(userId, true);
  }

  if (isLobbyState(rec.state)) {
    if (rec.game && OPEN_TABLES.has(rec.game)) {
      const hostLeft = rec.seats[0] === userId;
      await kvDel(`axiom:seat:${userId}`);
      const humansLeft = humanSeatIds(rec.seats).filter((id) => id !== userId);
      if (hostLeft || humansLeft.length < 1) {
        for (const id of humanSeatIds(rec.seats)) await kvDel(`axiom:seat:${id}`);
        await kvDel(`axiom:room:${rid}`);
        await wakeUsers(humanSeatIds(rec.seats));
        return snapshot(userId, true);
      }
      rec.seats = rec.seats.filter((id) => id !== userId);
      rec.state = await rebuildLobby(rec, null, rec.mods);
      rec.readyIds = [];
      await saveRoom(rec);
      return snapshot(userId, true);
    }
    await releaseSeat(rec, userId);
    return snapshot(userId, true);
  }

  // Solo casino: no opponent to award a win. Just leave.
  if (SOLO_GAMES.has(rec.game) || !isLiveMatchState(rec.game, rec.state)) {
    await releaseSeat(rec, userId);
    return snapshot(userId, true);
  }

  const outcome = await withRoomLock(rid, async () => {
    const fresh = (await attachMods(await getRoomRecord(rid))) || rec;
    fresh.mods = rec.mods || fresh.mods;
    if (!isLiveMatchState(fresh.game, fresh.state)) return { live: false };
    const seat = (fresh.state?.players || []).find((p) => String(p.id) === String(userId));
    if (seat?.status === "left") return { live: true, already: true };
    const counted = await settleLiveLeave(fresh, String(userId));
    if (!counted) return { live: true, already: true };
    const view = (await roomFor(fresh, userId))?.view ?? fresh.state;
    const settled = { ...view, forfeit: true, forfeitId: String(userId), message: "You left. You lose." };
    await kvSet(`axiom:result:${userId}`, { game: fresh.game, view: settled }, 60);
    await releaseSeat(fresh, userId);
    return { live: true, settled, game: fresh.game };
  }, { exclusive: true });
  if (outcome === false) throw new Error("Lobby store unavailable");
  if (!outcome || outcome.live === false) {
    const again = await attachMods(await getRoomRecord(rid));
    if (again) await releaseSeat(again, userId);
    return snapshot(userId, true);
  }
  const snap = await snapshot(userId, true);
  if (outcome.settled) return { ...snap, settlement: { game: outcome.game, view: outcome.settled } };
  return snap;
}

async function godActive(userId) {
  const id = String(userId || "");
  if (!id || id === "watch") return false;
  const acct = await findAccountById(id).catch(() => null);
  if (acct) return godViewOn(acct);
  const live = (await readJson(`axiom:p:${id}`).catch(() => null)) || {};
  return godViewOn(live);
}

const LUCK_GAMES = new Set(["coda", "bj", "holdem"]);

async function luckySeatIds(seats) {
  const ids = [];
  for (const id of humanSeatIds(seats)) {
    if (await godActive(id)) ids.push(String(id));
  }
  return ids;
}

/** God view seats get luck on the next deal, draw, or hit. Clients cannot set this. */
async function stampLuck(room) {
  if (!room?.state || typeof room.state !== "object" || !LUCK_GAMES.has(room.game)) return room;
  const luckyIds = await luckySeatIds(room.seats);
  const prev = Array.isArray(room.state.luckyIds) ? room.state.luckyIds.map(String) : [];
  if (prev.length === luckyIds.length && prev.every((id, i) => id === luckyIds[i])) return room;
  room.state = { ...room.state, luckyIds };
  return room;
}

function stripLuck(view) {
  if (!view || typeof view !== "object" || !("luckyIds" in view)) return view;
  const { luckyIds, ...rest } = view;
  void luckyIds;
  return rest;
}

async function roomFor(room, userId) {
  return publicRoom(room, userId, await godActive(userId));
}

function godState(room) {
  const mods = room.mods;
  let state = room.state;
  if (room.game === "gomoku" && typeof mods?.gomoku?.normalizeGomoku === "function") {
    state = mods.gomoku.normalizeGomoku(state);
  }
  if (!state || typeof state !== "object") return state;
  const view = stripLuck({ ...state, god: true });
  if (room.game === "coda" && Array.isArray(view.deck)) {
    view.leftByColor = {
      black: view.deck.filter((tile) => tile.color === "black").length,
      white: view.deck.filter((tile) => tile.color === "white").length,
    };
  }
  return view;
}

function publicRoom(room, viewerId, god = false) {
  if (!room) return null;
  let view = room.state;
  const mods = room.mods;
  if (god) {
    view = godState(room);
  } else if (mods) {
    try {
      if (room.game === "coda") view = mods.coda.viewFor(room.state, viewerId);
      else if (room.game === "bj") view = mods.bj.viewBjDuel(room.state, viewerId);
      else if (room.game === "m24") view = mods.m24.viewM24(room.state, viewerId);
      else if (room.game === "uno") view = mods.uno.viewUno(room.state, viewerId);
      else if (room.game === "flip7") view = mods.flip.viewFlip7(room.state, viewerId);
      else if (room.game === "halli") view = mods.halli.viewHalli(room.state, viewerId);
      else if (room.game === "holdem") view = mods.holdem.viewHoldem(room.state, viewerId);
      else if (room.game === "ecard") view = mods.ecard.viewEcard(room.state, viewerId);
      else if (room.game === "gomoku") {
        const st = typeof mods.gomoku.normalizeGomoku === "function" ? mods.gomoku.normalizeGomoku(room.state) : room.state;
        view = mods.gomoku.viewGomoku(st, viewerId);
      } else if (room.game === "ttt") view = mods.ttt.viewTtt(room.state, viewerId);
      else if (room.game === "c4") view = mods.c4.viewC4(room.state, viewerId);
      else if (room.game === "cop") view = mods.cop.viewCop(room.state, viewerId);
      else if (room.game === "snake") view = mods.snake.viewSnake(room.state, viewerId);
      else if (room.game === "werewolf") view = mods.werewolf.viewWerewolf(room.state, viewerId);
      else if (room.game === "ludo") view = mods.ludo.viewLudo(room.state, viewerId);
      else if (room.game === "animal") view = mods.animal.viewAnimal(room.state, viewerId);
      else if (room.game === "army") view = mods.army.viewArmy(room.state, viewerId);
    } catch (err) {
      console.error(`publicRoom view failed (${room.game}):`, err?.message || err);
      view = room.state;
    }
  }
  view = stripLuck(withForfeitView(view, room.state, room.game, viewerId));
  view = applyUsernames(view, room.faces);
  if (view && typeof view === "object") {
    view = {
      ...view,
      faces: Array.isArray(room.faces) ? room.faces : [],
      readyIds: Array.isArray(room.readyIds) ? room.readyIds.map(String) : [],
      matched: Boolean(room.matched),
      seekingMatch: Boolean(room.seekingMatch),
    };
  }
  return {
    id: room.id,
    game: room.game,
    seats: room.seats,
    endsAt: room.endsAt,
    /** Server clock so clients can align countdowns (a skewed local clock made inserts fire early/late). */
    serverNow: Date.now(),
    seq: room.seq || 0,
    seekingMatch: Boolean(room.seekingMatch),
    view,
  };
}

function viewsForState(room, state) {
  const base = { ...room, state };
  const views = { watch: publicRoom(base, "watch")?.view ?? state };
  for (const seat of room.seats || []) {
    const id = String(seat || "");
    if (!id || views[id]) continue;
    views[id] = publicRoom(base, id)?.view ?? views.watch;
  }
  return views;
}

function spectateRoom(room, god = false) {
  const pub = publicRoom(room, "watch", god);
  if (!pub) return null;
  const tape = (Array.isArray(room.tape) ? room.tape : []).map((frame) => {
    const views = viewsForState(room, frame.state);
    if (god) {
      const open = publicRoom({ ...room, state: frame.state }, "watch", true)?.view ?? frame.state;
      views.watch = open;
      views.god = open;
    }
    return {
      t: frame.t,
      seq: frame.seq,
      phase: frame.phase,
      view: god ? views.watch : views.watch,
      views,
    };
  });
  return { ...pub, spectate: true, tape };
}

async function dropWatcher(userId, roomId) {
  const id = String(userId);
  await kvDel(`axiom:watch:${id}`);
  if (!roomId) return;
  const rec = await getRoomRecord(roomId);
  if (!rec) return;
  rec.watchers = (rec.watchers || []).map(String).filter((w) => w !== id);
  await saveRoom(rec, { skipRemember: true });
}

export async function spectateUser(user, targetId) {
  const id = String(user.id);
  const target = String(targetId || "");
  if (!target || target === id) throw new Error("Pick someone who is in a game");
  if (await getSeat(id)) throw new Error("Leave your table before watching");
  const rid = await getSeat(target);
  if (!rid) throw new Error("They are not in a game");
  const rec = await attachMods(await getRoomRecord(rid));
  if (!rec) throw new Error("That table has ended");
  rec.watchers = [...new Set([...(rec.watchers || []).map(String), id])];
  await kvSet(`axiom:watch:${id}`, rec.id, ROOM_SEC);
  await saveRoom(rec, { skipRemember: true });
  return snapshot(id);
}

export async function leaveWatch(userId) {
  const id = String(userId || "");
  const rid = String((await kvGet(`axiom:watch:${id}`)) || "");
  if (rid) await dropWatcher(id, rid);
  return snapshot(id);
}

export async function listHistory(userId) {
  const { id } = await ensureCareer(userId);
  const got = await lrangeChunked(`axiom:hist:${id}`);
  return parseHistRows(got.rows).slice(0, HIST_UI);
}

export async function listStats(userId) {
  const { stats } = await ensureCareer(userId);
  return stats;
}

export async function loadHistoryTape(user, matchId) {
  const id = String(user.id);
  const key = `axiom:tape:${id}:${String(matchId || "")}`;
  const saved = await readJson(key);
  if (!saved?.frames?.length) throw new Error("Recording not found");
  const mods = await getMods();
  const room = {
    id: String(matchId),
    game: saved.game,
    seats: saved.seats || [],
    faces: saved.faces || [],
    state: saved.frames[saved.frames.length - 1].state,
    mods,
    tape: saved.frames,
  };
  const pub = spectateRoom(room, await godActive(id));
  return { game: saved.game, tape: pub?.tape || [], room: { ...pub, id: `replay:${matchId}` } };
}

async function seatFaces(seats) {
  const ids = (seats || []).map(String).filter((id) => id && !isCpuId(id));
  const keys = ids.flatMap((id) => [`axiom:p:${id}`, `axiom:u:${id}`, `axiom:acct:${id}`]);
  const rows = await mgetJson(keys);
  const out = [];
  for (const id of ids) {
    const live = rows.get(`axiom:p:${id}`) || {};
    const saved = rows.get(`axiom:u:${id}`) || rows.get(`axiom:acct:${id}`) || {};
    out.push({
      id,
      name: playerName({
        name: live.name || saved.name,
        login: live.login || saved.login,
        email: live.email || saved.email,
      }),
      login: live.login || saved.login || "",
      avatar: live.avatar || saved.avatar || "",
      email: live.email || saved.email || "",
    });
  }
  return out;
}

/** Drop this user from a seat; close the room if they were host or last human. */
async function vacateSeat(userId, rec) {
  if (!rec) return;
  const id = String(userId);
  await kvDel(`axiom:seat:${id}`);
  if (rec.game === "snake") {
    // Shared world: only this snake goes away. Treating "first seat" as host used to delete the
    // whole map and kick everyone whenever that player opened another game.
    const mods = rec.mods || (await getMods());
    await withRoomLock(rec.id, async () => {
      const fresh = (await attachMods(await getRoomRecord(rec.id))) || rec;
      fresh.mods = mods;
      fresh.state = mods.snake.leaveSnake(fresh.state, id);
      await syncSnakeSeats(fresh);
      if (!fresh.seats.length) fresh.endsAt = null;
      fresh.seq = (fresh.seq || 0) + 1;
      await saveRoom(fresh);
      await wakeUsers(fresh.seats);
    });
    return;
  }
  const hostLeft = rec.seats[0] === id;
  const humansLeft = humanSeatIds(rec.seats).filter((x) => x !== id);
  if (hostLeft || humansLeft.length < 1) {
    for (const hid of humanSeatIds(rec.seats)) await kvDel(`axiom:seat:${hid}`);
    await unregisterSeekingRoom(rec.game, rec.id);
    await kvDel(`axiom:room:${rec.id}`);
    await wakeUsers(humanSeatIds(rec.seats));
    return;
  }
    rec.seats = rec.seats.filter((x) => x !== id);
    rec.state = await rebuildLobby(rec, null, rec.mods);
    rec.readyIds = [];
    rec.seq = (rec.seq || 0) + 1;
    rec.faces = await seatFaces(rec.seats);
    await saveRoom(rec);
}

export async function adjustCpu(user, game, mode, mods, meta = {}) {
  mods = mods || (await getMods());
  game = String(game || "");
  if (game === "snake") return joinSnakeWorld(user);
  if (!OPEN_TABLES.has(game)) throw new Error("This game has no open table");
  const userId = String(user.id);
  const hostSeat = await getSeat(userId);
  let rec = hostSeat ? await getRoomRecord(hostSeat) : null;
  if (rec) rec = { ...rec, mods };

  const add = mode === "add" || mode === "fill";
  const fill = mode === "fill";
  const open = mode === "open";
  const inLobbyHere = Boolean(rec && rec.game === game && isLobbyState(rec.state));
  const queued = await kvGet(`axiom:quser:${userId}`);
  if (queued && (open || !inLobbyHere)) {
    throw new Error("Cancel match before opening a table. Practice vs CPU is still available.");
  }

  // Open table / start fresh: leave any stuck finished/other-game seat first.
  if (open) {
    if (inLobbyHere && rec.seats[0] === userId) {
      return { ok: true, room: await roomFor(rec, userId) };
    }
    if (rec) await vacateSeat(userId, rec);
    const host = { id: userId, name: playerName(user), human: true };
    const fresh = {
      id: uid("room"),
      game,
      seats: [host.id],
      faces: await seatFaces([host.id]),
      state: newLobbyState(game, [host], mods, meta),
      endsAt: null,
      seq: 1,
      mods,
    };
    armCpuThink(fresh);
    await saveRoom(fresh);
    return { ok: true, room: await roomFor(fresh, userId) };
  }

  if (!rec || !inLobbyHere) {
    if (!add) throw new Error("Open a table first");
    // Add CPU with no lobby �?open table then seat one CPU.
    if (rec) await vacateSeat(userId, rec);
    const host = { id: userId, name: playerName(user), human: true };
    rec = {
      id: uid("room"),
      game,
      seats: [host.id],
      faces: await seatFaces([host.id]),
      state: newLobbyState(game, [host], mods, meta),
      endsAt: null,
      seq: 1,
      mods,
    };
    const cpu = nextCpu(rec.seats);
    rec.seats = [...rec.seats, cpu.id];
    rec.state = await rebuildLobby(rec, cpu, mods);
    armCpuThink(rec);
    await saveRoom(rec);
    return { ok: true, room: await roomFor(rec, userId) };
  }

  if (rec.seats[0] !== userId) throw new Error("Only the host can add CPUs");

  if (add) {
    const max = tableMax(game);
    const target = fill
      ? game === "flip7"
        ? Math.min(max, rec.seats.length + 3)
        : max
      : Math.min(max, rec.seats.length + 1);
    while (rec.seats.length < target) {
      const cpu = nextCpu(rec.seats);
      rec.seats = [...rec.seats, cpu.id];
      rec.state = await rebuildLobby(rec, cpu, mods);
    }
  } else {
    const lastCpu = [...rec.seats].reverse().find((id) => isCpuId(id));
    if (!lastCpu) throw new Error("No CPU to remove");
    rec.seats = rec.seats.filter((id) => id !== lastCpu);
    rec.state = await rebuildLobby(rec, null, mods);
  }
  rec.readyIds = [];
  armCpuThink(rec);
  rec.seq = (rec.seq || 0) + 1;
  await saveRoom(rec);
  return { ok: true, room: await roomFor(rec, userId) };
}

function qKey(game) {
  return `axiom:q:${game}`;
}

function seekKey(game) {
  return `axiom:qseek:${game}`;
}

function matchNeed(game) {
  if (game === "werewolf") return 4;
  return 2;
}

function openSlots(rec) {
  if (!rec) return 0;
  return Math.max(0, tableMax(rec.game) - (rec.seats?.length || 0));
}

async function registerSeekingRoom(game, roomId) {
  await sadd(seekKey(game), String(roomId), QUEUE_TTL + 30);
}

async function unregisterSeekingRoom(game, roomId) {
  await srem(seekKey(game), String(roomId));
}

async function clearRoomSeeking(rec) {
  if (!rec?.seekingMatch) return rec;
  rec.seekingMatch = false;
  await unregisterSeekingRoom(rec.game, rec.id);
  return rec;
}

async function seatTicketIntoRoom(rec, ticket, mods) {
  const joinerId = String(ticket.userId);
  if (!joinerId || rec.seats.includes(joinerId) || openSlots(rec) <= 0) return false;
  if (await occupiedSeat(joinerId)) return false;
  const joiner = {
    id: joinerId,
    name: ticket.name || "PLAYER",
    human: true,
  };
  await touchPresence({
    id: joinerId,
    name: ticket.name,
    login: ticket.login,
    avatar: ticket.avatar,
  });
  rec.seats = [...rec.seats, joiner.id];
  rec.state = await rebuildLobby(rec, joiner, mods);
  rec.readyIds = [];
  rec.matched = true;
  rec.seq = (rec.seq || 0) + 1;
  rec.mods = mods;
  rec.faces = await seatFaces(rec.seats);
  // A heartbeat may have put them back on the list a moment before this seat landed.
  await dropUserFromQueue(rec.game, joinerId);
  await kvDel(`axiom:quser:${joinerId}`);
  await kvDel(`axiom:qt:${joinerId}`);
  return true;
}

async function fillSeekingRoom(rec, mods) {
  if (!rec?.id) return rec;
  const filled = await withRoomLock(
    rec.id,
    async () => {
      const fresh = await attachMods(await getRoomRecord(rec.id));
      if (!fresh || !isLobbyState(fresh.state)) return fresh || rec;
      fresh.mods = mods || fresh.mods;
      return fillSeekingCore(fresh, fresh.mods);
    },
    { exclusive: true },
  );
  if (filled === false) return rec;
  return filled || rec;
}

async function fillSeekingCore(rec, mods) {
  if (!rec || !isLobbyState(rec.state)) return rec;
  let want = openSlots(rec);
  if (want <= 0) {
    await clearRoomSeeking(rec);
    return rec;
  }
  const taken = [];
  while (taken.length < want) {
    const raw = await rpop(qKey(rec.game));
    if (!raw) break;
    const t = parseTicket(raw);
    if (!t?.userId) continue;
    if (t.role === "host" || t.roomId) continue;
    if (await occupiedSeat(t.userId)) continue;
    const still = await kvGet(`axiom:quser:${t.userId}`);
    if (!still || still !== rec.game) continue;
    taken.push(t);
  }
  for (const t of taken) {
    const ok = await seatTicketIntoRoom(rec, t, mods);
    if (!ok) await rpush(qKey(rec.game), JSON.stringify(t), QUEUE_TTL);
  }
  if (openSlots(rec) <= 0) {
    await clearRoomSeeking(rec);
    const hostId = String(rec.seats[0] || "");
    if (hostId) {
      await kvDel(`axiom:quser:${hostId}`);
      await kvDel(`axiom:qt:${hostId}`);
    }
  } else {
    rec.seekingMatch = true;
    await registerSeekingRoom(rec.game, rec.id);
  }
  rec.seq = (rec.seq || 0) + 1;
  await saveRoom(rec);
  await wakeUsers(humanSeatIds(rec.seats));
  await wakeQueue(rec.game);
  return rec;
}

async function tryJoinSeekingRoom(user, game, mods) {
  const roomIds = await smembers(seekKey(game));
  for (const roomId of roomIds) {
    const joined = await withRoomLock(
      roomId,
      async () => {
        const rec = await attachMods(await getRoomRecord(roomId));
        if (!rec || rec.game !== game || !isLobbyState(rec.state) || !rec.seekingMatch || openSlots(rec) <= 0) {
          await unregisterSeekingRoom(game, roomId);
          return null;
        }
        const ticket = {
          userId: String(user.id),
          name: playerName(user),
          login: user.login || "",
          avatar: user.avatar || "",
        };
        const seated = await seatTicketIntoRoom(rec, ticket, mods);
        if (!seated) return null;
        if (openSlots(rec) <= 0) {
          await clearRoomSeeking(rec);
          const hostId = String(rec.seats[0] || "");
          if (hostId) {
            await kvDel(`axiom:quser:${hostId}`);
            await kvDel(`axiom:qt:${hostId}`);
          }
        } else {
          rec.seekingMatch = true;
          await registerSeekingRoom(game, rec.id);
        }
        rec.seq = (rec.seq || 0) + 1;
        await saveRoom(rec);
        await wakeUsers(humanSeatIds(rec.seats));
        await wakeQueue(game);
        return rec;
      },
      { exclusive: true },
    );
    if (joined && joined !== true) return joined;
  }
  return null;
}

async function seekRoomFill(user, rec, mods) {
  const userId = String(user.id);
  const game = rec.game;
  if (String(rec.seats[0]) !== userId) throw new Error("Only the host can find players for this table");
  if (!isLobbyState(rec.state)) throw new Error("The table already started");
  const open = openSlots(rec);
  if (open <= 0) throw new Error("The table is full");
  // "matched" means someone actually sat down. Setting it here made the host see
  // "Match found" while the other seats were still empty.
  rec = { ...rec, mods, seekingMatch: true };
  rec.seq = (rec.seq || 0) + 1;
  await saveRoom(rec);
  await registerSeekingRoom(game, rec.id);
  const ticket = JSON.stringify({
    userId,
    name: playerName(user),
    login: user.login || "",
    avatar: user.avatar || "",
    roomId: rec.id,
    role: "host",
    at: Date.now(),
  });
  await kvSet(`axiom:qt:${userId}`, ticket, QUEUE_TTL);
  await kvSet(`axiom:quser:${userId}`, game, QUEUE_TTL);
  rec = await fillSeekingRoom(rec, mods);
  return snapshot(userId, true);
}

function parseTicket(raw) {
  if (!raw) return null;
  try {
    const t = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!t?.userId) return null;
    return t;
  } catch {
    return null;
  }
}

async function queueSnap(userId) {
  const game = await kvGet(`axiom:quser:${userId}`);
  if (!game) return null;
  // List can be empty for a moment while two players are being seated.
  const waiting = Math.max(1, await llen(qKey(game)));
  const ticket = parseTicket(await kvGet(`axiom:qt:${userId}`));
  const since = Number(ticket?.at) || Date.now();
  return { game: String(game), waiting, since };
}

async function keepQueued(userId, game, ticket) {
  const parsed = parseTicket(ticket);
  if (!parsed || parsed.role === "host" || parsed.roomId) return;
  const id = String(userId);
  const key = qKey(game);
  const piped = await redisPipe((pipe) => {
    pipe.lrange(key, 0, -1);
    pipe.get(`axiom:seat:${id}`);
    pipe.get(`axiom:quser:${id}`);
  });
  const rows = piped ? piped[0] || [] : await lrangeAll(key);
  const seat = piped ? piped[1] || null : await getSeat(id);
  if (seat && (await getRoomRecord(seat))) return;
  const present = rows.some((raw) => String(parseTicket(raw)?.userId || "") === id);
  if (present) {
    await expireKey(key, QUEUE_TTL);
    return;
  }
  const still = piped ? piped[2] : await kvGet(`axiom:quser:${id}`);
  if (still !== game) return;
  if (await occupiedSeat(id)) return;
  await lpush(key, typeof ticket === "string" ? ticket : JSON.stringify(parsed), QUEUE_TTL);
}

async function wakeQueue(game) {
  const raws = await lrangeAll(qKey(game));
  const ids = [];
  for (const raw of raws) {
    const t = parseTicket(raw);
    if (t?.userId) ids.push(t.userId);
  }
  await wakeUsers(ids);
}

export async function leaveQueue(userId) {
  const id = String(userId || "");
  if (!id) return;
  const game = await kvGet(`axiom:quser:${id}`);
  const ticket = await kvGet(`axiom:qt:${id}`);
  if (game && ticket) await lremValue(qKey(game), ticket);
  await kvDel(`axiom:quser:${id}`);
  await kvDel(`axiom:qt:${id}`);
  const seat = await getSeat(id);
  if (seat) {
    const rec = await getRoomRecord(seat);
    if (rec?.seekingMatch && String(rec.seats?.[0]) === id) {
      rec.seekingMatch = false;
      await unregisterSeekingRoom(rec.game, rec.id);
      rec.seq = (rec.seq || 0) + 1;
      await saveRoom(rec);
      await wakeUsers(humanSeatIds(rec.seats));
    }
  }
  if (game) await wakeQueue(game);
}

function uniqueTickets(tickets) {
  const seen = new Set();
  const out = [];
  for (const t of tickets || []) {
    const id = String(t?.userId || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(t);
  }
  return out;
}

async function dropUserFromQueue(game, userId) {
  const id = String(userId || "");
  if (!game || !id) return;
  const raws = await lrangeAll(qKey(game));
  for (const raw of raws) {
    const t = parseTicket(raw);
    if (t?.userId === id) await lremValue(qKey(game), raw);
  }
}

async function pushAndMaybePair(game, ticket, userId, need) {
  const key = qKey(game);
  if (client()) {
    const needle = `"userId":"${String(userId)}"`;
    // Pairing pops tickets. Retrying a timed-out EVAL could seat the wrong people.
    const pair = await withRedis((r) => r.eval(PAIR_LUA, 1, key, ticket, "", String(need), needle, String(QUEUE_TTL)), 1);
    if (pair !== undefined) {
      if (Array.isArray(pair) && pair.length) {
        const uniq = uniqueTickets(pair.map(parseTicket));
        if (uniq.length >= need) return uniq;
        for (const t of uniq.reverse()) await rpush(key, JSON.stringify(t), QUEUE_TTL);
      }
      return null;
    }
  }
  await dropUserFromQueue(game, userId);
  await lpush(key, ticket, QUEUE_TTL);
  if ((await llen(key)) < need) return null;
  const taken = [];
  while (taken.length < need) {
    const raw = await rpop(key);
    if (!raw) break;
    const t = parseTicket(raw);
    if (t) taken.push(t);
  }
  const uniq = uniqueTickets(taken);
  if (uniq.length < need) {
    for (const t of uniq.reverse()) await rpush(key, JSON.stringify(t), QUEUE_TTL);
    return null;
  }
  return uniq;
}

function autoStartMatched(room, mods) {
  const hostId = String(room.seats[0]);
  const before = room.state;
  const start = { type: "start" };
  if (room.game === "coda") {
    let state = room.state;
    for (const p of state.players || []) {
      state = mods.coda.applyAction(state, p.id, { type: "ready" });
    }
    room.state = state;
    if (state.phase === "arrange" && before.phase !== "arrange") {
      room.endsAt = Date.now() + (mods.coda.ARRANGE_MS || 5000);
    }
    return;
  }
  if (room.game === "flip7") room.state = mods.flip.applyFlipAction(room.state, hostId, start);
  else if (room.game === "bj") room.state = mods.bj.applyBjDuelAction(room.state, hostId, start);
  else if (room.game === "m24") room.state = mods.m24.applyM24Action(room.state, hostId, start);
  else if (room.game === "uno") room.state = mods.uno.applyUnoAction(room.state, hostId, start);
  else if (room.game === "halli") room.state = mods.halli.applyHalliAction(room.state, hostId, start);
  else if (room.game === "holdem") room.state = mods.holdem.applyHoldemAction(room.state, hostId, start);
  else if (room.game === "ecard") room.state = mods.ecard.applyEcardAction(room.state, hostId, start);
  else if (room.game === "gomoku") room.state = mods.gomoku.applyGomokuAction(room.state, hostId, start);
  else if (room.game === "ttt") room.state = mods.ttt.applyTttAction(room.state, hostId, start);
  else if (room.game === "c4") room.state = mods.c4.applyC4Action(room.state, hostId, start);
  else if (room.game === "cop") room.state = mods.cop.applyCopAction(room.state, hostId, start, Date.now());
  else if (room.game === "snake") room.state = mods.snake.applySnakeAction(room.state, hostId, start);
  else if (room.game === "werewolf") room.state = mods.werewolf.applyWerewolfAction(room.state, hostId, start);
  else if (room.game === "ludo") room.state = mods.ludo.applyLudoAction(room.state, hostId, start);
  if (room.game === "ecard" && room.state.rpsReveal && !before.rpsReveal) {
    room.endsAt = Date.now() + (mods.ecard.RPS_REVEAL_MS || 2800);
  }
  if (room.game === "gomoku" && room.state.nigiriReveal && !before.nigiriReveal) {
    room.endsAt = Date.now() + (mods.gomoku.NIGIRI_REVEAL_MS || mods.gomoku.RPS_REVEAL_MS || 2400);
  }
  if (room.game === "cop" && room.state.phase === "play" && before.phase !== "play") {
    room.endsAt = mods.cop.copWakeAt(room.state, Date.now());
  }
  if (room.game === "snake" && room.state.phase === "countdown" && before.phase !== "countdown") {
    room.endsAt = Date.now() + (mods.snake.COUNTDOWN_MS || 3000);
  }
}

async function markMatchedPresence(tickets, roomId) {
  const ids = tickets.map((t) => String(t.userId)).filter(Boolean);
  if (!ids.length) return;
  const rows = await mgetRaw(ids.map((id) => `axiom:p:${id}`));
  const now = Date.now();
  const wrote = await redisPipe((pipe) => {
    for (const t of tickets) {
      const id = String(t.userId);
      const prev = parseStored(rows.get(`axiom:p:${id}`)) || {};
      const rec = {
        id,
        name: t.name || prev.name || "PLAYER",
        login: t.login || prev.login || "",
        email: prev.email || "",
        avatar: t.avatar || prev.avatar || "",
        seenAt: now,
        href: prev.href || "",
        roomId,
        queueGame: "",
        away: false,
      };
      pipe.set(`axiom:p:${id}`, JSON.stringify(rec), "EX", PRESENCE_TTL_SEC);
      pipe.sadd("axiom:online", id);
    }
    pipe.expire("axiom:online", ONLINE_SEC + 8);
  });
  if (!wrote) {
    for (const t of tickets) {
      await touchPresence({ id: t.userId, name: t.name, login: t.login, avatar: t.avatar });
    }
    return;
  }
  await bumpPresence();
}

async function createMatchedRoom(tickets, game, mods) {
  const people = tickets.map((t) => ({
    id: String(t.userId),
    name: t.name || "PLAYER",
    human: true,
  }));
  const meta = tickets[0]?.meta || {};
  const seats = people.map((p) => p.id);
  const room = {
    id: uid("room"),
    game,
    seats,
    faces: await seatFaces(seats),
    state: newLobbyState(game, people, mods, meta),
    endsAt: null,
    seq: 1,
    mods,
    readyIds: [],
    matched: true,
  };
  await saveRoom(room);
  await markMatchedPresence(tickets, room.id);
  return room;
}

/** Test helper: drop the player list while leaving the "still searching" flag in place. */
export async function dropMatchQueueList(game) {
  await kvDel(qKey(String(game || "")));
}

export async function enqueueMatch(user, game, meta = {}) {
  game = String(game || "");
  if (game === "snake") return joinSnakeWorld(user);
  if (!OPEN_TABLES.has(game)) throw new Error("This game has no matchmaking");
  user = await resolveSignedUser(user);
  const userId = String(user.id);
  const mods = await getMods();
  const seated = await getSeat(userId);
  if (seated) {
    const rec = await attachMods(await getRoomRecord(seated));
    if (!rec) await kvDel(`axiom:seat:${userId}`);
    else if (isLiveMatchState(rec.game, rec.state)) throw new Error("You are already in a game");
    // Host already opened a lobby: find players to fill empty seats instead of leaving.
    if (rec && rec.game === game && isLobbyState(rec.state) && String(rec.seats[0]) === userId) {
      return seekRoomFill(user, rec, mods);
    }
    if (rec) await vacateSeat(userId, rec);
  }
  // Prefer joining an open table that is already seeking players.
  const joined = await tryJoinSeekingRoom(user, game, mods);
  if (joined) return snapshot(userId, true);

  const prevGame = await kvGet(`axiom:quser:${userId}`);
  if (prevGame && prevGame !== game) await dropUserFromQueue(prevGame, userId);
  const prevTicket = parseTicket(await kvGet(`axiom:qt:${userId}`));
  const startedAt = prevGame === game && Number(prevTicket?.at) ? Number(prevTicket.at) : Date.now();
  const ticket = JSON.stringify({
    userId,
    name: playerName(user),
    login: user.login || "",
    avatar: user.avatar || "",
    meta: meta && typeof meta === "object" ? meta : {},
    at: startedAt,
  });
  const queued = await redisPipe((pipe) => {
    pipe.set(`axiom:qt:${userId}`, ticket, "EX", QUEUE_TTL);
    pipe.set(`axiom:quser:${userId}`, game, "EX", QUEUE_TTL);
  });
  if (!queued) {
    await kvSet(`axiom:qt:${userId}`, ticket, QUEUE_TTL);
    await kvSet(`axiom:quser:${userId}`, game, QUEUE_TTL);
  }
  // Publish "Matching" once the ticket is stored. The pair step writes the list,
  // so this heartbeat does not scan the queue again.
  await touchPresence(user, "", { keepQueue: false });

  // After queueing, try again in case a host started seeking while we were writing the ticket.
  const lateJoin = await tryJoinSeekingRoom(user, game, mods);
  if (lateJoin) return snapshot(userId, true);

  const need = matchNeed(game);
  const pair = await pushAndMaybePair(game, ticket, userId, need);
  if (pair && pair.length >= need) {
    const candidates = pair.filter((t) => t.role !== "host" && !t.roomId);
    const ids = candidates.map((t) => String(t.userId));
    const qrows = await mgetRaw(ids.map((id) => `axiom:quser:${id}`));
    const seats = await mgetRaw(ids.map((id) => `axiom:seat:${id}`));
    const roomIds = [...new Set(ids.map((id) => seats.get(`axiom:seat:${id}`)).filter(Boolean))];
    const rooms = await mgetRaw(roomIds.map((rid) => `axiom:room:${rid}`));
    const ready = [];
    for (const t of candidates) {
      const id = String(t.userId);
      if (qrows.get(`axiom:quser:${id}`) !== game) continue;
      const seat = seats.get(`axiom:seat:${id}`);
      if (seat && rooms.get(`axiom:room:${seat}`)) continue;
      ready.push(t);
    }
    if (ready.length >= need) {
      const paired = ready.slice(0, need);
      await kvDelMany(paired.flatMap((t) => [`axiom:quser:${t.userId}`, `axiom:qt:${t.userId}`]));
      await createMatchedRoom(paired, game, mods);
    } else {
      for (const t of ready) await rpush(qKey(game), JSON.stringify(t), QUEUE_TTL);
      await wakeQueue(game);
    }
  } else {
    // Keep filling any seeking rooms from leftover queue.
    const seeking = await smembers(seekKey(game));
    for (const roomId of seeking) {
      const rec = await attachMods(await getRoomRecord(roomId));
      if (rec?.seekingMatch) await fillSeekingRoom(rec, mods);
    }
    await wakeQueue(game);
  }
  // The matcher already seated people or left them queued. A light snapshot is enough
  // for the client, and a full roster rebuild was slow enough to miss the match.
  return snapshot(userId, true);
}
