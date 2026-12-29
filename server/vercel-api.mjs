import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  createOauthState,
  exchangeGithubCode,
  fetchGithubIdentity,
  githubAuthorizeUrl,
  githubReady,
  githubSecretLooksLikeUrl,
  oauthUrls,
  setOauthStateCookie,
  verifyOauthState,
} from "./github-auth.mjs";
import { beginGoogleLogin, fetchGoogleIdentity, googleReady, googleStateOk, googleUrls } from "./google-auth.mjs";
import {
  adjustCpu,
  applyRoomAction,
  createInvite,
  enqueueMatch,
  findAccountByEmail,
  findAccountById,
  heartbeat,
  resolveSignedUser,
  upsertLinkedAccount,
  joinSnakeWorld,
  leaveQueue,
  leaveRoom,
  recordPracticeLoss,
  spectateUser,
  listHistory,
  listStats,
  loadHistoryTape,
  lobbyStoreKind,
  rememberPlayer,
  updateAccountProfile,
  setGodView,
  readLawnSave,
  writeLawnSave,
  respondInvite,
  saveAccount,
  stashVerify,
  takeVerify,
  clearVerify,
  watchLobby,
  markAway,
  claimCodeSend,
  releaseCodeSend,
} from "./lobby.mjs";
import { accountForEmailCode, consumeEmailCode, requestEmailCode } from "./email-login.mjs";
import { mailConfigured, sendCodeMail } from "./mail.mjs";
import { loadMods } from "./game-mods.mjs";
import { withAdminFlags } from "./admin.mjs";

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const users = new Map();

function publicUser(u) {
  return {
    id: u.id == null ? u.id : String(u.id),
    email: u.email,
    chips: u.chips ?? 1000,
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

function signUser(user) {
  return jwt.sign(publicUser(user), JWT_SECRET, { expiresIn: "30d" });
}

function authFailure(err) {
  return err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError" || err?.name === "NotBeforeError";
}

function orTimeout(promise, ms, message) {
  let timer;
  let settled = false;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error(message), { status: 503 }));
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function upsertGithubUser(identity) {
  const user = await upsertLinkedAccount(identity);
  users.set(user.id, user);
  return user;
}

async function upsertGoogleUser(identity) {
  const user = await upsertLinkedAccount(identity);
  users.set(user.id, user);
  return user;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

function query(req, key) {
  const v = req.query?.[key];
  if (Array.isArray(v)) return String(v[0] || "");
  if (v != null && String(v) !== "") return String(v);
  try {
    return new URL(req.url || "/", "http://n").searchParams.get(key) || "";
  } catch {
    return "";
  }
}

async function authUser(req) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  const payload = jwt.verify(token, JWT_SECRET);
  return resolveSignedUser({ ...payload, id: String(payload.id) });
}

async function readBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

export async function handle(req, res, path) {
  if (path === "health" || path === "") {
    const matchWs = String(process.env.MATCH_WS_URL || "").trim();
    send(res, 200, {
      ok: true,
      github: githubReady(),
      google: googleReady(),
      githubSecretIsUrl: githubSecretLooksLikeUrl(),
      match: true,
      lobby: true,
      lobbyStore: lobbyStoreKind(),
      vercel: true,
      ws: matchWs,
    });
    return;
  }

  if (path === "auth/github/start") {
    if (!githubReady()) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(
        githubSecretLooksLikeUrl()
          ? "GITHUB_CLIENT_SECRET 填成了网址。请到 GitHub OAuth App 点 Generate a new client secret，把那一串字符填进 Vercel，不要填 authorize 链接。"
          : "未配置 GitHub 登录。请在 Vercel 环境变量填写 GITHUB_CLIENT_ID 和 GITHUB_CLIENT_SECRET。",
      );
      return;
    }
    const { callbackUrl } = oauthUrls(req);
    const state = createOauthState();
    setOauthStateCookie(req, res, state);
    res.statusCode = 302;
    res.setHeader("Location", githubAuthorizeUrl(state, callbackUrl));
    res.end();
    return;
  }

  if (path === "auth/github/callback") {
    const { frontend, callbackUrl } = oauthUrls(req);
    const fail = (code) => {
      res.statusCode = 302;
      res.setHeader("Location", `${frontend}/login?gh_error=${encodeURIComponent(code)}`);
      res.end();
    };
    if (!githubReady()) return fail("config");
    if (query(req, "error")) return fail(query(req, "error") === "access_denied" ? "denied" : "server");
    const code = query(req, "code");
    const state = query(req, "state");
    if (!code) return fail("missing_code");
    if (!verifyOauthState(req, state)) return fail("bad_state");
    try {
      const access = await exchangeGithubCode(code, callbackUrl);
      const identity = await fetchGithubIdentity(access);
      const user = await upsertGithubUser(identity);
      const token = signUser(user);
      res.statusCode = 302;
      res.setHeader("Location", `${frontend}/auth/callback#token=${encodeURIComponent(token)}`);
      res.end();
    } catch (err) {
      console.error("[auth/github]", err.message);
      return fail("server");
    }
    return;
  }

  if (path === "auth/google/start") {
    if (!googleReady()) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("未配置 Google 登录。请在 Vercel 环境变量填写 GOOGLE_CLIENT_ID 和 GOOGLE_CLIENT_SECRET。");
      return;
    }
    res.statusCode = 302;
    res.setHeader("Location", beginGoogleLogin(req, res));
    res.end();
    return;
  }

  if (path === "auth/google/callback") {
    const { frontend, callbackUrl } = googleUrls(req);
    const fail = (code) => {
      res.statusCode = 302;
      res.setHeader("Location", `${frontend}/login?google_error=${encodeURIComponent(code)}`);
      res.end();
    };
    if (!googleReady()) return fail("config");
    if (query(req, "error")) return fail(query(req, "error") === "access_denied" ? "denied" : "server");
    const code = query(req, "code");
    const state = query(req, "state");
    if (!code) return fail("missing_code");
    if (!googleStateOk(req, state)) return fail("bad_state");
    try {
      const identity = await fetchGoogleIdentity(code, callbackUrl);
      const user = await upsertGoogleUser(identity);
      const token = signUser(user);
      res.statusCode = 302;
      res.setHeader("Location", `${frontend}/auth/callback#token=${encodeURIComponent(token)}`);
      res.end();
    } catch (err) {
      console.error("[auth/google]", err.message);
      return fail("server");
    }
    return;
  }

  if (path === "lobby") {
    try {
      const user = await authUser(req);
      if (req.method === "GET" || req.method === "HEAD") {
        if (query(req, "watch") === "1") {
          send(
            res,
            200,
            await watchLobby(
              user,
              Number(query(req, "seq") || 0),
              Number(query(req, "invites") || -1),
              query(req, "href"),
              8000,
              Number(query(req, "queue") || -1),
              Number(query(req, "presence") === "" ? -1 : query(req, "presence")),
            ),
          );
          return;
        }
        send(res, 200, await heartbeat(user, query(req, "href"), query(req, "light") === "1"));
        return;
      }
      const body = await readBody(req);
      const op = String(body.op || "");
      if (op === "invite") {
        const invite = await createInvite(user, String(body.toId || ""), String(body.game || ""), body.meta || {});
        send(res, 200, { invite, ...(await heartbeat(user)) });
        return;
      }
      if (op === "respond") {
        const mods = await loadMods();
        const result = await respondInvite(user, String(body.id || ""), Boolean(body.accept), mods);
        send(res, 200, { ...(await heartbeat(user)), ...result });
        return;
      }
      if (op === "action") {
        const room = await applyRoomAction(user, String(body.roomId || ""), body.action);
        send(res, 200, { room });
        return;
      }
      if (op === "cpu") {
        const mods = await loadMods();
        const result = await adjustCpu(user, String(body.game || ""), String(body.mode || "add"), mods, body.meta || {});
        send(res, 200, { ...(await heartbeat(user)), ...result });
        return;
      }
      if (op === "leave") {
        send(res, 200, await leaveRoom(user.id, body?.roomId || null));
        return;
      }
      if (op === "practiceLoss") {
        send(res, 200, await recordPracticeLoss(user, String(body?.game || "")));
        return;
      }
      if (op === "spectate") {
        send(res, 200, await spectateUser(user, String(body.targetId || "")));
        return;
      }
      if (op === "history") {
        const history = await listHistory(user.id);
        const stats = await listStats(user.id);
        send(res, 200, { history, stats });
        return;
      }
      if (op === "tape") {
        send(res, 200, await loadHistoryTape(user, String(body.matchId || "")));
        return;
      }
      if (op === "queue") {
        send(res, 200, await enqueueMatch(user, String(body.game || ""), body.meta || {}));
        return;
      }
      if (op === "snakeJoin") {
        send(res, 200, await joinSnakeWorld(user, body?.hue));
        return;
      }
      if (op === "unqueue") {
        await leaveQueue(user.id);
        send(res, 200, await heartbeat(user, "", true));
        return;
      }
      if (op === "away") {
        await markAway(user);
        send(res, 200, { ok: true });
        return;
      }
      send(res, 400, { error: "Unknown operation" });
    } catch (err) {
      if (authFailure(err)) {
        send(res, 401, { error: "Not signed in" });
        return;
      }
      if (err?.message === "Lobby store unavailable") {
        send(res, 503, { error: "Lobby store unavailable" });
        return;
      }
      send(res, 400, { error: String(err.message || "Failed") });
    }
    return;
  }

  if (path === "auth/register") {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        send(res, 400, { error: "Invalid email" });
        return;
      }
      if (password.length < 6) {
        send(res, 400, { error: "Password must be at least 6 characters" });
        return;
      }
      if (await orTimeout(findAccountByEmail(email), 4000, "Sign-in is taking too long. Try again.")) {
        send(res, 400, { error: "That email is already registered" });
        return;
      }
      const claim = await claimCodeSend("register", email);
      if (!claim.ok) {
        send(res, 429, { error: `Wait ${claim.wait}s before asking for another code` });
        return;
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await stashVerify(email, { hash: bcrypt.hashSync(password, 10), code, sentAt: claim.sentAt || Date.now() });
      const sent = await sendCodeMail(email, code, "Your Verification Code – Welcome to BiteByte");
      if (!sent) {
        // Never echo the code on a deployed site: that would verify any mailbox for anyone.
        if (mailConfigured() || process.env.VERCEL || process.env.NODE_ENV === "production") {
          await releaseCodeSend("register", email);
          send(res, 502, { error: "Could not send the code. Check the address and try again." });
          return;
        }
        console.log(`[mock mail] ${email} verification code = ${code}`);
      }
      send(res, 200, {
        needCode: true,
        cooldownSec: 60,
        hint: sent
          ? "A code was sent to your email. It expires in 10 minutes. You can request another in 60 seconds."
          : `Your verification code is ${code}. It expires in 10 minutes.`,
      });
    } catch (err) {
      send(res, 400, { error: String(err.message || "Registration failed") });
    }
    return;
  }

  if (path === "auth/verify") {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const code = String(body.code || "");
      const pending = await takeVerify(email);
      if (!pending) {
        send(res, 400, { error: "Code missing or expired" });
        return;
      }
      if (pending.code !== code) {
        send(res, 400, { error: "Wrong code" });
        return;
      }
      const user = {
        id: `u_${Date.now()}`,
        email,
        passwordHash: pending.hash,
        chips: 1000,
        createdAt: new Date().toISOString(),
        provider: "email",
        name: email.split("@")[0],
      };
      await saveAccount(user);
      await clearVerify(email);
      users.set(user.id, user);
      send(res, 200, { token: signUser(user), user: publicUser(user) });
    } catch (err) {
      send(res, 400, { error: String(err.message || "Verification failed") });
    }
    return;
  }

  if (path === "auth/login") {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const user = await orTimeout(findAccountByEmail(email), 4000, "Sign-in is taking too long. Try again.");
      if (!user) {
        send(res, 400, { error: "Wrong email or password" });
        return;
      }
      if (!user.passwordHash) {
        send(res, 400, {
          error: user.githubId
            ? "Use GitHub to sign in to this account"
            : user.googleId
              ? "Use Google to sign in to this account"
              : "This account uses an email code. Request a code instead.",
        });
        return;
      }
      if (!bcrypt.compareSync(password, user.passwordHash)) {
        send(res, 400, { error: "Wrong email or password" });
        return;
      }
      await rememberPlayer(user);
      users.set(user.id, user);
      send(res, 200, { token: signUser(user), user: publicUser(user) });
    } catch (err) {
      send(res, 400, { error: String(err.message || "Login failed") });
    }
    return;
  }

  if (path === "auth/email-code") {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        send(res, 400, { error: "Invalid email" });
        return;
      }
      // Resend can take a few seconds. 4s cut the request off while the mail was still going out.
      send(res, 200, await orTimeout(requestEmailCode(email), 8500, "Sign-in is taking too long. Try again."));
    } catch (err) {
      send(res, err.status || 400, { error: String(err.message || "Could not send code") });
    }
    return;
  }

  if (path === "auth/email-login") {
    try {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const code = String(body.code || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        send(res, 400, { error: "Invalid email" });
        return;
      }
      await orTimeout(consumeEmailCode(email, code), 4000, "Sign-in is taking too long. Try again.");
      const user = await orTimeout(accountForEmailCode(email), 4000, "Sign-in is taking too long. Try again.");
      users.set(user.id, user);
      send(res, 200, { token: signUser(user), user: publicUser(user) });
    } catch (err) {
      send(res, err.status || 400, { error: String(err.message || "Login failed") });
    }
    return;
  }

  if (path === "me/lawn") {
    try {
      const actor = await authUser(req);
      if (req.method === "GET") {
        send(res, 200, { save: await readLawnSave(actor) });
        return;
      }
      if (req.method === "PUT") {
        const body = await readBody(req);
        send(res, 200, { save: await writeLawnSave(actor, body) });
        return;
      }
      send(res, 405, { error: "Method not allowed" });
    } catch (err) {
      const status = err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError" ? 401 : 400;
      send(res, status, { error: String(err.message || "Could not save") });
    }
    return;
  }

  if (path === "me/god" && req.method === "PATCH") {
    try {
      const actor = await authUser(req);
      const body = await readBody(req);
      const saved = await setGodView(actor, Boolean(body?.on));
      users.set(String(saved.id), saved);
      const user = publicUser(saved);
      send(res, 200, { user, token: signUser(user) });
    } catch (err) {
      const status = err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError" ? 401 : 400;
      send(res, status, { error: String(err.message || "Could not save") });
    }
    return;
  }

  if (path === "me" && req.method === "PATCH") {
    try {
      const actor = await authUser(req);
      const body = await readBody(req);
      const saved = await updateAccountProfile(actor, body);
      users.set(String(saved.id), saved);
      const user = publicUser(saved);
      send(res, 200, { user, token: signUser(user) });
    } catch (err) {
      const status = err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError" ? 401 : 400;
      send(res, status, { error: String(err.message || "Could not save") });
    }
    return;
  }

  if (path === "me") {
    const h = req.headers.authorization || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : "";
    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch {
      send(res, 401, { error: "Not signed in" });
      return;
    }
    // The account row is optional. A slow Redis lookup must not turn a valid token into "Not signed in".
    const id = String(payload.id);
    let stored = users.get(id) || users.get(payload.id) || null;
    if (!stored) {
      stored = await Promise.race([
        findAccountById(id).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
    }
    if (stored) stored = await resolveSignedUser(stored);
    const user = publicUser(stored || (await resolveSignedUser({ ...payload, id })));
    const exp = Number(payload.exp || 0) * 1000;
    const refresh = !exp || exp - Date.now() < 14 * 24 * 3600 * 1000;
    send(res, 200, refresh ? { user, token: signUser(user) } : { user });
    return;
  }

  send(res, 404, { error: "Not found" });
}
