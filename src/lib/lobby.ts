const apiBase = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

/** Account Username (`name`), then GitHub/Google login, then email local-part. */
export function displayUsername(
  person?: { name?: string; login?: string; email?: string } | null,
  fallback = "PLAYER",
) {
  const name = String(person?.name || "").trim();
  if (name && name !== "YOU" && name !== "PLAYER") return name;
  const login = String(person?.login || "").trim();
  if (login) return login;
  const email = String(person?.email || "").trim();
  const at = email.indexOf("@");
  const local = at > 0 ? email.slice(0, at) : email;
  if (local) return local;
  return fallback;
}

export type OnlinePlayer = {
  id: string;
  name: string;
  login?: string;
  avatar?: string;
  email?: string;
  online?: boolean;
  roomId?: string | null;
  matching?: boolean;
};

export type QueueSnap = {
  game: string;
  waiting: number;
  /** Unix ms when this search started (survives re-queue / heartbeat). */
  since?: number;
};

export function formatMatchClock(since?: number, now = Date.now()) {
  if (!since) return "0:00";
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

export type Invite = {
  id: string;
  game: string;
  fromId: string;
  fromName: string;
  fromAvatar?: string;
  toId: string;
  toName: string;
  toAvatar?: string;
  meta?: Record<string, unknown>;
};

export type TapeFrame = {
  t: number;
  seq: number;
  phase: string;
  view: unknown;
  /** One rendered table per seat, plus `watch` for the neutral table. */
  views?: Record<string, unknown>;
};

export type HistoryRow = {
  id: string;
  game: string;
  at: number;
  names: string[];
  winnerId: string | null;
  winnerIds?: string[];
  forfeitId?: string | null;
  you: string;
};

export type GameStat = { played: number; wins: number; draws: number };

export function matchResult(row: HistoryRow, userId?: string) {
  const you = String(userId || row.you || "");
  if (row.forfeitId && String(row.forfeitId) === you) return "loss" as const;
  const winners = [row.winnerId, ...(row.winnerIds || [])].filter(Boolean).map(String);
  if (winners.includes(you)) return "win" as const;
  if (!winners.length) return "draw" as const;
  return "loss" as const;
}

export function tallyStats(rows: HistoryRow[], userId?: string): Record<string, GameStat> {
  const out: Record<string, GameStat> = {};
  for (const row of rows) {
    const game = String(row.game || "");
    if (!game || game === "snake" || game === "roulette" || game === "slots") continue;
    const result = matchResult(row, userId);
    const cur = out[game] || { played: 0, wins: 0, draws: 0 };
    cur.played += 1;
    if (result === "win") cur.wins += 1;
    if (result === "draw") cur.draws += 1;
    out[game] = cur;
  }
  return out;
}

export function winRatePct(stat: GameStat | undefined) {
  if (!stat || !stat.played) return null;
  return Math.round((stat.wins / stat.played) * 100);
}

export type RoomSnap = {
  id: string;
  game: string;
  seats: string[];
  endsAt: number | null;
  /** Server clock when this snapshot was built (aligns client countdowns). */
  serverNow?: number;
  seq?: number;
  seekingMatch?: boolean;
  spectate?: boolean;
  tape?: TapeFrame[];
  view: unknown;
};

export type Settlement = { game: string; view: unknown };

export type LobbySnap = {
  online: OnlinePlayer[];
  invites: Invite[];
  room: RoomSnap | null;
  store?: "redis" | "memory";
  light?: boolean;
  /** Bumps when anyone comes online, goes away, or changes table/queue. */
  presence?: number;
  settlement?: Settlement | null;
  queue?: QueueSnap | null;
};

function callSignal(ms: number, parent?: AbortSignal | null): AbortSignal {
  const timeout = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : null;
  if (timeout && parent && typeof AbortSignal.any === "function") return AbortSignal.any([parent, timeout]);
  if (timeout && !parent) return timeout;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  parent?.addEventListener("abort", () => ctrl.abort(), { once: true });
  ctrl.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return ctrl.signal;
}

async function call(token: string, path: string, init: RequestInit = {}, ms = 20000): Promise<LobbySnap & Record<string, unknown>> {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    signal: init.signal ? callSignal(ms, init.signal) : callSignal(ms),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as LobbySnap & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const GAME_LABEL: Record<string, string> = {
  coda: "Coda",
  flip7: "Flip 7",
  bj: "Blackjack",
  // Deferred — Make 24
  // m24: "Make 24",
  holdem: "Hold’em",
  uno: "UNO",
  halli: "Halli Galli",
  ecard: "E-Card",
  gomoku: "Gomoku",
  ttt: "Tic-tac-toe",
  c4: "Connect Four",
  snake: "Snake",
  cop: "Cop & Thief",
  // Deferred — Werewolf
  // werewolf: "Werewolf",
  roulette: "European Roulette",
  slots: "Slot Machine",
  // Deferred — Flying Chess
  // ludo: "Flying Chess",
  // Deferred
  // animal: "Animal Chess",
  // army: "Army Chess",
};

/** Competitive tables shown on the account win-rate board. */
export const STAT_GAMES = Object.keys(GAME_LABEL).filter((g) => g !== "roulette" && g !== "slots" && g !== "snake");

/** Soft seat cap for open tables. Flip 7 is effectively unlimited. */
export function tableMax(game: string) {
  if (game === "flip7") return 16;
  if (game === "werewolf") return 8;
  if (game === "gomoku" || game === "ecard" || game === "bj" || game === "m24" || game === "holdem" || game === "ttt" || game === "c4")
    return 2;
  return 4;
}

export function minStart(game?: string) {
  if (game === "werewolf") return 4;
  return 2;
}

/** Players pulled from the match queue before the table starts. */
export function matchNeed(game?: string) {
  if (game === "werewolf") return 4;
  return 2;
}

export function isCpuId(id: string) {
  return /^(cpu|bot|ai)/i.test(id);
}

export const lobbyApi = {
  sync(token: string, href = "", light = false) {
    const q = `href=${encodeURIComponent(href)}${light ? "&light=1" : ""}`;
    return call(token, `/api/lobby?${q}`);
  },
  watch(token: string, seq: number, invites: number, href = "", queue = 0, signal?: AbortSignal, presence = -1) {
    const q = `watch=1&seq=${encodeURIComponent(String(seq))}&invites=${encodeURIComponent(String(invites))}&href=${encodeURIComponent(href)}&queue=${encodeURIComponent(String(queue))}&presence=${encodeURIComponent(String(presence))}`;
    // The server holds a watch for up to 8s. Give it room to answer, then drop a hung request.
    return call(token, `/api/lobby?${q}`, { signal }, 24000);
  },
  invite(token: string, toId: string, game: string, meta: Record<string, unknown> = {}) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "invite", toId, game, meta }) });
  },
  respond(token: string, id: string, accept: boolean) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "respond", id, accept }) });
  },
  action(token: string, roomId: string, action: object) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "action", roomId, action }) });
  },
  cpu(token: string, game: string, mode: "add" | "remove" | "fill" | "open", meta: Record<string, unknown> = {}) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "cpu", game, mode, meta }) });
  },
  queue(token: string, game: string, meta: Record<string, unknown> = {}) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "queue", game, meta }) });
  },
  snakeJoin(token: string, hue?: number) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "snakeJoin", hue }) });
  },
  unqueue(token: string) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "unqueue" }) });
  },
  spectate(token: string, targetId: string) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "spectate", targetId }) });
  },
  history(token: string) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "history" }) });
  },
  tape(token: string, matchId: string) {
    return call(token, "/api/lobby", { method: "POST", body: JSON.stringify({ op: "tape", matchId }) });
  },
  /** Logged-in practice quit. Lobby / finished games are ignored by the server. */
  practiceLoss(token: string, game: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
    void fetch(`${apiBase}/api/lobby`, {
      method: "POST",
      headers,
      body: JSON.stringify({ op: "practiceLoss", game }),
      keepalive: true,
    });
  },
  leave(token: string, roomId?: string | null) {
    return call(token, "/api/lobby", {
      method: "POST",
      body: JSON.stringify({ op: "leave", roomId: roomId || undefined }),
    });
  },
  /** Best-effort leave when the tab closes (does not await a JSON body). */
  leaveKeepalive(token: string, roomId?: string | null) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
    void fetch(`${apiBase}/api/lobby`, {
      method: "POST",
      headers,
      body: JSON.stringify({ op: "leave", roomId: roomId || undefined }),
      keepalive: true,
    });
  },
  unqueueKeepalive(token: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
    void fetch(`${apiBase}/api/lobby`, {
      method: "POST",
      headers,
      body: JSON.stringify({ op: "unqueue" }),
      keepalive: true,
    });
  },
  /** Best-effort: drop the online dot as the tab closes. Does not leave a seat. */
  awayKeepalive(token: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
    void fetch(`${apiBase}/api/lobby`, {
      method: "POST",
      headers,
      body: JSON.stringify({ op: "away" }),
      keepalive: true,
    });
  },
};

export const GAME_PATH: Record<string, string> = {
  coda: "/play/davinci",
  flip7: "/play/flip7",
  bj: "/play/blackjack",
  // Deferred — Make 24
  // m24: "/play/24",
  holdem: "/play/holdem",
  uno: "/play/uno",
  halli: "/play/halli",
  ecard: "/play/ecard",
  gomoku: "/play/gomoku",
  ttt: "/play/ttt",
  c4: "/play/c4",
  snake: "/play/snake",
  cop: "/play/cop",
  // Deferred — Werewolf
  // werewolf: "/play/werewolf",
  roulette: "/play/roulette",
  slots: "/play/slots",
  // Deferred — Flying Chess
  // ludo: "/play/ludo",
  // Deferred
  // animal: "/play/animal",
  // army: "/play/army",
};
