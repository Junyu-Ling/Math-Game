import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { AuthInvalid, authApi, pingServer } from "../lib/api";
import { useAuth } from "./AuthContext";
import { GAME_LABEL, GAME_PATH, lobbyApi, type Invite, type LobbySnap, type OnlinePlayer, type QueueSnap, type RoomSnap, type Settlement } from "../lib/lobby";
import { indexAtTime, tapePoints } from "../lib/tape-clock";

function mergeRoster(prev: OnlinePlayer[], next: OnlinePlayer[] | undefined): OnlinePlayer[] {
  if (!next?.length) return prev;
  const hasOffline = next.some((p) => p.online === false);
  if (hasOffline || next.length >= prev.length || !prev.length) return next;
  const map = new Map<string, OnlinePlayer>(
    prev.map((p) => [String(p.id), { ...p, online: false, matching: false, roomId: null }]),
  );
  for (const p of next) map.set(String(p.id), p);
  return [...map.values()].sort((a, b) => {
    const rank = (p: OnlinePlayer) => (p.online ? (p.roomId ? 1 : 2) : 0);
    return rank(b) - rank(a) || String(a.name || "").localeCompare(String(b.name || ""));
  });
}

type LobbyCtx = {
  online: OnlinePlayer[];
  invites: Invite[];
  room: RoomSnap | null;
  queue: QueueSnap | null;
  error: string;
  store: "redis" | "memory" | "";
  /** Remaining ms before this friend can be invited again (per-friend). */
  inviteCooldownMs: (toId: string) => number;
  invite: (toId: string, game: string, meta?: Record<string, unknown>) => Promise<void>;
  findMatch: (game: string, meta?: Record<string, unknown>) => Promise<void>;
  /** `hue`: the colour picked on the entry screen (degrees). */
  joinSnakeWorld: (hue?: number) => Promise<void>;
  cancelMatch: () => Promise<void>;
  respond: (id: string, accept: boolean) => Promise<void>;
  sendAction: (action: object) => Promise<void>;
  adjustCpu: (game: string, mode: "add" | "remove" | "fill" | "open", meta?: Record<string, unknown>) => Promise<void>;
  leave: () => Promise<void>;
  /** Leave the table (if any) and go home — use this instead of a bare Link from game pages. */
  leaveHome: () => Promise<void>;
  /** Last result kept on screen after the seat is cleared. */
  settlement: Settlement | null;
  clearSettlement: () => void;
  /** Live round-trip to the server, and the reconnect / return prompts. */
  net: NetLink;
  reconnect: () => Promise<void>;
  dismissReconnect: () => void;
  returnToTable: () => void;
  declineReturn: () => void;
  askReconnect: () => void;
  /** Scrub a live watch or a saved recording. */
  playback: { live: boolean; index: number; total: number; angle: string; playing: boolean };
  watchLive: () => void;
  watchStart: () => void;
  watchScrub: (index: number) => void;
  watchPlay: (playing: boolean) => void;
  watchAngle: (angle: string) => void;
  spectate: (targetId: string) => Promise<void>;
  openReplay: (matchId: string) => Promise<void>;
};

export type NetLink = {
  rtt: number | null;
  quality: "good" | "fair" | "slow" | "down";
  prompt: "reconnect" | "return" | null;
  paused: boolean;
  reconnecting: boolean;
  tableLabel: string | null;
};

function shownRoom(room: RoomSnap | null, play: { live: boolean; index: number; angle?: string }): RoomSnap | null {
  if (!room?.spectate || !room.tape?.length) return room;
  const index = Math.max(0, Math.min(play.index, room.tape.length - 1));
  const frame = room.tape[index];
  const angled = play.angle && play.angle !== "watch" ? frame?.views?.[play.angle] : frame?.views?.watch;
  return { ...room, view: angled ?? frame?.view ?? room.view, endsAt: play.live ? room.endsAt : null };
}

const Ctx = createContext<LobbyCtx | null>(null);
const COOLDOWN = 5000;

function viewOf(room: RoomSnap | null | undefined) {
  return (room?.view ?? null) as { phase?: string; street?: string } | null;
}

function isLobbyRoom(room: RoomSnap | null | undefined) {
  const view = viewOf(room);
  if (!room || !view) return false;
  return view.phase === "lobby" || view.street === "lobby";
}

/** Normal rules already produced a winner, a loss, or a draw. */
export function isGameOver(room: RoomSnap | null | undefined) {
  const view = viewOf(room);
  if (!room || !view) return false;
  if (room.game === "roulette" || room.game === "slots") return false;
  if (room.game === "snake") return false;
  if (room.game === "holdem") return view.street === "over";
  return view.phase === "over";
}

/** Playing (not lobby wait, not settlement). Holdem uses street, not phase. */
function isLiveMatch(room: RoomSnap | null | undefined) {
  if (!room?.view) return false;
  if (room.game === "roulette" || room.game === "slots") return false;
  // Shared snake world is not a scored match — leaving must not treat it as a forfeit bout.
  if (room.game === "snake") return false;
  if (isLobbyRoom(room) || isGameOver(room)) return false;
  return true;
}

export function LobbyProvider({ children }: { children: ReactNode }) {
  const { token, user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [snap, setSnap] = useState<LobbySnap>({ online: [], invites: [], room: null, store: "memory", queue: null });
  const [play, setPlay] = useState({ live: true, index: 0, angle: "watch", playing: false, gen: 0 });
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [error, setError] = useState("");
  const [net, setNet] = useState<NetLink>({
    rtt: null,
    quality: "good",
    prompt: null,
    paused: false,
    reconnecting: false,
    tableLabel: null,
  });
  const [inviteUntilByTo, setInviteUntilByTo] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const roomGame = useRef<string | null>(null);
  const roomSeq = useRef(0);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const playRef = useRef(play);
  playRef.current = play;
  const leavingRef = useRef(false);
  /** Room id we already auto-left, so a repeated over payload does not leave twice. */
  const settledRoom = useRef<string | null>(null);
  /** Ignore stale watch payloads for a room we just left (prevents bounce back to settlement). */
  const dismissedRoomId = useRef<string | null>(null);
  /** Seat we just claimed — stale watch/sync with `room: null` must not wipe it. */
  const expectRoomId = useRef<string | null>(null);
  /** One empty poll after Ready used to swap the board for the white deal card. Hold the table. */
  const nullHoldUntil = useRef(0);
  /** Pause the lobby poll while the player decides whether to reconnect. */
  const holdWatch = useRef(false);
  /** Don't jump back onto a table until they say they want to. */
  const holdNav = useRef(false);
  /** They stepped away after a reconnect. The seat stays; leaving the page must not forfeit it. */
  const parkedRoom = useRef<string | null>(null);
  const wakeWatch = useRef<() => void>(() => {});
  /** Bumped when a reconnect starts, so an in-flight ping cannot put the prompt back. */
  const pingGen = useRef(0);
  const pingFails = useRef(0);
  const lobbyFails = useRef(0);
  const lastLobbyOk = useRef(Date.now());
  const applySnapRef = useRef<(next: LobbySnap) => void>(() => {});

  function resumeLink(rtt: number | null) {
    pingFails.current = 0;
    lobbyFails.current = 0;
    lastLobbyOk.current = Date.now();
    holdWatch.current = false;
    setNet((prev) => ({
      ...prev,
      rtt: rtt ?? prev.rtt,
      quality:
        rtt == null
          ? prev.quality === "down"
            ? "fair"
            : prev.quality
          : rtt < 120
            ? "good"
            : rtt < 400
              ? "fair"
              : "slow",
      paused: false,
      reconnecting: false,
      prompt: prev.prompt === "return" ? "return" : null,
    }));
  }

  function considerDown() {
    const seated = isLiveMatch(snapRef.current.room);
    const lobbyStale = Date.now() - lastLobbyOk.current > 18000;
    const pingDead = pingFails.current >= 5 && lobbyStale;
    const lobbyDead = lobbyFails.current >= 6;
    if (!pingDead && !lobbyDead) {
      setNet((prev) => ({
        ...prev,
        quality: prev.quality === "good" ? "slow" : prev.quality,
      }));
      return;
    }
    setNet((prev) => ({
      ...prev,
      rtt: null,
      quality: "down",
      paused: seated,
      prompt: seated ? (prev.prompt === "return" ? "return" : "reconnect") : prev.prompt === "return" ? "return" : null,
    }));
  }

  function takeRoom(next: RoomSnap | null | undefined, prev: RoomSnap | null) {
    if (!next) return null;
    if (typeof next !== "object") return prev;
    if (dismissedRoomId.current && next.id === dismissedRoomId.current) return null;
    const seq = next.seq ?? 0;
    if (seq && seq < roomSeq.current) return prev;
    if (seq) roomSeq.current = seq;
    return next;
  }

  function acceptRoom(room: RoomSnap | null | undefined) {
    if (!room) return;
    if (dismissedRoomId.current && room.id === dismissedRoomId.current) {
      dismissedRoomId.current = null;
    }
    // Protect a freshly claimed seat from a racing watch/sync that still has room:null.
    expectRoomId.current = room.id;
    settledRoom.current = null;
  }

  useEffect(() => {
    const room = snap.room;
    if (!room?.spectate || !play.playing || play.live || !room.tape || room.tape.length < 2) return;
    const points = tapePoints(room.tape.map((frame) => frame.t));
    const started = performance.now();
    const startAt = points[Math.max(0, Math.min(play.index, points.length - 1))] ?? 0;
    let raf = 0;
    const tick = () => {
      const current = snapRef.current.room;
      const frames = current?.tape;
      if (!frames || frames.length < 2 || !playRef.current.playing || playRef.current.live) return;
      const marks = tapePoints(frames.map((frame) => frame.t));
      const at = startAt + (performance.now() - started);
      const index = indexAtTime(marks, at);
      const end = marks[marks.length - 1] ?? 0;
      const replay = Boolean(current?.id?.startsWith("replay:"));
      if (index >= frames.length - 1 && at >= end + (replay ? 700 : 0)) {
        setPlay((prev) =>
          replay
            ? { ...prev, playing: false, index: frames.length - 1 }
            : { ...prev, live: true, playing: false, index: frames.length - 1 },
        );
        return;
      }
      if (index !== playRef.current.index) {
        const apply = () => {
          setPlay((prev) => (prev.playing && !prev.live ? { ...prev, index } : prev));
        };
        const start = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;
        if (start && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          try {
            start(() => flushSync(apply));
          } catch {
            apply();
          }
        } else {
          apply();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [play.playing, play.live, play.gen, snap.room?.id]);

  useEffect(() => {
    const active = Object.values(inviteUntilByTo).some((t) => t > Date.now());
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [inviteUntilByTo]);

  useEffect(() => {
    if (!token || !user) {
      setSnap({ online: [], invites: [], room: null, store: "memory", queue: null });
      setSettlement(null);
      roomSeq.current = 0;
      dismissedRoomId.current = null;
      settledRoom.current = null;
      expectRoomId.current = null;
      return;
    }
    let stop = false;
    let timer = 0;
    let abort: AbortController | null = null;
    const applySnap = (next: LobbySnap) => {
      const watchingTape = Boolean(snapRef.current.room?.spectate || snapRef.current.room?.id?.startsWith("replay:"));
      if (next.settlement?.game && next.settlement.view && !watchingTape) setSettlement(next.settlement);
      setSnap((prev) => {
        let room: RoomSnap | null;
        // A saved recording is not a seat. A later poll must not swap it for the live table.
        if (prev.room?.id?.startsWith("replay:")) {
          room = prev.room;
        } else if (next.room) {
          room = takeRoom(next.room, prev.room);
          nullHoldUntil.current = 0;
          if (expectRoomId.current && next.room.id === expectRoomId.current) expectRoomId.current = null;
        } else if (expectRoomId.current && prev.room?.id === expectRoomId.current) {
          // Stale watch/sync with room:null racing a just-finished join — keep the seat.
          room = prev.room;
        } else if (prev.room && dismissedRoomId.current !== prev.room.id && !leavingRef.current) {
          // A missed poll after both Ready used to drop the seat. The page then painted the
          // white deal card for one round trip, and the next poll put the board back.
          // Snake stays until Leave (a dropped world bounced back to Enter world).
          // Other tables survive a short gap, then give up if the seat is really gone.
          if (prev.room.game === "snake") {
            room = prev.room;
          } else {
            if (!nullHoldUntil.current) nullHoldUntil.current = Date.now() + 2500;
            room = Date.now() < nullHoldUntil.current ? prev.room : null;
          }
        } else {
          room = null;
          nullHoldUntil.current = 0;
        }
        if (room && dismissedRoomId.current && room.id === dismissedRoomId.current) room = null;
        if (!room) roomSeq.current = 0;
        return {
          online: mergeRoster(prev.online, next.online),
          invites: next.invites,
          room,
          store: next.store || prev.store,
          queue: next.queue ?? null,
          presence: next.light && !next.online.length ? prev.presence : (next.presence ?? prev.presence),
        };
      });
      setError("");
      if (next.room?.spectate && next.room.tape?.length) {
        setPlay((prev) => (prev.live ? { ...prev, index: next.room!.tape!.length - 1 } : prev));
      }
      const incoming = next.room && !(dismissedRoomId.current && next.room.id === dismissedRoomId.current) ? next.room : null;
      // The shared snake world is entered only by opening /play/snake. A leftover seat there must
      // never yank you off another game's page (every game card used to land on the snake map).
      // A completed match jumps immediately, even if you were practicing another game.
      if (incoming?.game && incoming.game !== "snake" && !holdNav.current) {
        const jumpFound = Boolean((incoming.view as { matched?: boolean } | undefined)?.matched);
        const jumpSeat = incoming.game !== roomGame.current;
        if (jumpFound || jumpSeat) {
          const path = GAME_PATH[incoming.game];
          if (path && window.location.pathname !== path) nav(path);
        }
      }
      if (incoming) roomGame.current = incoming.game;
      else if (!next.room || (dismissedRoomId.current && next.room.id === dismissedRoomId.current)) {
        roomGame.current = null;
      }
    };
    let lastFull = 0;
    const tick = async () => {
      if (holdWatch.current) return;
      try {
        abort?.abort();
        abort = new AbortController();
        const inRoom = Boolean(snapRef.current.room);
        const queued = Boolean(snapRef.current.queue);
        if (document.hidden && !inRoom && !queued) {
          const next = await lobbyApi.sync(token, window.location.pathname, true);
          if (stop) return;
          lobbyFails.current = 0;
          lastLobbyOk.current = Date.now();
          applySnap(next);
          if (!stop) timer = window.setTimeout(tick, 2500);
          return;
        }
        // Keep the player list fresh everywhere (table lobby, queue, idle) — it used to freeze
        // while seated, so friends who came online later never appeared to invite.
        // A presence bump returns the full roster on watch; this is only a fallback.
        const rosterEvery = snapRef.current.room || snapRef.current.queue ? 8000 : 2500;
        const needRoster = Date.now() - lastFull > rosterEvery;
        const started = performance.now();
        const next = needRoster
          ? await lobbyApi.sync(token, window.location.pathname, false)
          : await lobbyApi.watch(
              token,
              snapRef.current.room?.seq ?? 0,
              snapRef.current.invites.length,
              window.location.pathname,
              snapRef.current.queue?.waiting ?? 0,
              abort.signal,
              snapRef.current.presence ?? -1,
            );
        if (stop) return;
        lobbyFails.current = 0;
        lastLobbyOk.current = Date.now();
        const rtt = Math.round(performance.now() - started);
        holdWatch.current = false;
        pingFails.current = 0;
        setNet((prev) => ({
          ...prev,
          rtt,
          quality: rtt < 120 ? "good" : rtt < 400 ? "fair" : "slow",
          paused: prev.prompt === "return" ? prev.paused : false,
          reconnecting: false,
          prompt: prev.prompt === "return" ? "return" : null,
        }));
        if (!next.light) lastFull = Date.now();
        applySnap(next);
        if (!stop) {
          const snakeWorld = snapRef.current.room?.game === "snake";
          timer = window.setTimeout(tick, document.hidden && inRoom && !snakeWorld ? 4000 : snakeWorld && document.hidden ? 80 : 0);
        }
      } catch (ex) {
        if (stop) return;
        if (ex instanceof Error && ex.name === "AbortError") return;
        if (ex instanceof Error && (ex.name === "TimeoutError" || ex.message === "Not signed in")) {
          if (ex.message === "Not signed in") {
            try {
              await authApi.me(token);
              if (!stop) setError("");
            } catch (err) {
              if (!stop && err instanceof AuthInvalid) logout();
            }
          } else {
            lobbyFails.current += 1;
            considerDown();
          }
          if (!stop) timer = window.setTimeout(tick, Math.min(5000, 500 + lobbyFails.current * 400));
          return;
        }
        const message = ex instanceof Error ? ex.message : "Lobby sync failed";
        // A timed-out or dropped poll is a retry, not a broken table. Leave the seat on screen.
        if (/Request failed \(50[234]\)|Lobby store unavailable|Failed to fetch|NetworkError|Load failed/i.test(message)) {
          lobbyFails.current += 1;
          considerDown();
          if (!stop) timer = window.setTimeout(tick, Math.min(5000, 500 + lobbyFails.current * 400));
          return;
        }
        setError(message);
        if (!stop) timer = window.setTimeout(tick, 800);
      }
    };
    applySnapRef.current = applySnap;
    wakeWatch.current = () => {
      if (!stop) void tick();
    };
    void tick();
    const onPageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) lobbyApi.awayKeepalive(token);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      stop = true;
      abort?.abort();
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [token, logout, nav]);

  useEffect(() => {
    wakeWatch.current();
  }, [user?.godView]);

  // Match already decided: show that result, drop the seat immediately. No extra wait.
  useEffect(() => {
    const room = snap.room;
    // A recording's last frame is "over", but that is the end of the tape, not a seat to settle and leave.
    if (!token || !room || room.spectate || room.id.startsWith("replay:") || !isGameOver(room) || leavingRef.current) return;
    if (settledRoom.current === room.id) return;
    settledRoom.current = room.id;
    leavingRef.current = true;
    dismissedRoomId.current = room.id;
    roomSeq.current = 0;
    roomGame.current = null;
    setSettlement({ game: room.game, view: room.view });
    setSnap((prev) => ({ ...prev, room: null }));
    void lobbyApi
      .leave(token, room.id)
      .catch(() => {})
      .finally(() => {
        leavingRef.current = false;
      });
  }, [snap.room, token]);

  useEffect(() => {
    if (snap.room && !isGameOver(snap.room)) setSettlement(null);
  }, [snap.room]);

  useEffect(() => {
    setSettlement((cur) => {
      if (!cur) return cur;
      const path = GAME_PATH[cur.game];
      if (path && loc.pathname !== path) return null;
      return cur;
    });
  }, [loc.pathname]);

  // Navigate away mid-match → forfeit on the server. Do not bounce back onto the table.
  useEffect(() => {
    if (!token) return;
    const room = snap.room;
    // The snake world is not a scored match, but its seat must not outlive the snake page either.
    if (!isLiveMatch(room) && room?.game !== "snake") return;
    const path = room?.game ? GAME_PATH[room.game] : "";
    if (!path || loc.pathname === path || leavingRef.current) return;
    // A newer seat (match/invite) already replaced this one — do not leave the new table.
    if (expectRoomId.current && expectRoomId.current !== room!.id) return;
    if (holdNav.current || parkedRoom.current === room!.id) return;
    leavingRef.current = true;
    const id = room!.id;
    dismissedRoomId.current = id;
    if (expectRoomId.current === id) expectRoomId.current = null;
    roomSeq.current = 0;
    void lobbyApi
      .leave(token, id)
      .then((next) => {
        setSnap((prev) => {
          // A re-join while leave was in flight must keep the new seat.
          if (dismissedRoomId.current !== id || (expectRoomId.current && expectRoomId.current !== id)) {
            return {
              ...next,
              online: mergeRoster(prev.online, next.online),
              room: prev.room,
              queue: next.queue ?? prev.queue,
            };
          }
          roomGame.current = null;
          return { ...next, online: mergeRoster(prev.online, next.online), room: null };
        });
      })
      .catch(() => {})
      .finally(() => {
        leavingRef.current = false;
      });
  }, [loc.pathname, token, snap.room]);

  useEffect(() => {
    const room = snap.room;
    if (room && GAME_PATH[room.game] === loc.pathname && parkedRoom.current === room.id) {
      parkedRoom.current = null;
    }
  }, [loc.pathname, snap.room]);

  useEffect(() => {
    if (!token) {
      setNet((prev) => ({ ...prev, prompt: null, paused: false, reconnecting: false }));
      holdWatch.current = false;
    }
    let stop = false;
    let inflight = false;
    const ping = async () => {
      if (stop || inflight) return;
      inflight = true;
      const gen = pingGen.current;
      try {
        const rtt = await pingServer(10000);
        if (stop || gen !== pingGen.current) return;
        pingFails.current = 0;
        setNet((prev) => ({
          ...prev,
          rtt,
          quality: rtt < 120 ? "good" : rtt < 400 ? "fair" : "slow",
        }));
        if (Date.now() - lastLobbyOk.current < 20000 || !token) {
          holdWatch.current = false;
        }
      } catch {
        if (stop || gen !== pingGen.current) return;
        pingFails.current += 1;
        // Browser "offline" and a sleepy health check are not enough. Only ask to reconnect
        // when a live seat also lost the lobby for a while.
        if (Date.now() - lastLobbyOk.current > 18000) considerDown();
      } finally {
        inflight = false;
      }
    };
    void ping();
    const id = window.setInterval(() => void ping(), 5000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [token]);

  async function unseat(): Promise<"forfeit" | "left" | "idle"> {
    if (!token) return "idle";
    const room = snapRef.current.room;
    if (!room || leavingRef.current) return "idle";
    if (room.spectate || room.id.startsWith("replay:")) {
      leavingRef.current = true;
      dismissedRoomId.current = room.id;
      try {
        if (!room.id.startsWith("replay:")) await lobbyApi.leave(token, room.id);
      } catch {
        /* leaving a watch must still clear the screen */
      } finally {
        leavingRef.current = false;
      }
      setPlay({ live: true, index: 0, angle: "watch", playing: false, gen: 0 });
      setSnap((prev) => ({ ...prev, room: null }));
      return "left";
    }
    const live = isLiveMatch(room);
    const over = isGameOver(room);
    const overView: Settlement | null = over ? { game: room.game, view: room.view } : null;
    leavingRef.current = true;
    dismissedRoomId.current = room.id;
    settledRoom.current = room.id;
    if (expectRoomId.current === room.id) expectRoomId.current = null;
    roomSeq.current = 0;
    roomGame.current = null;
    try {
      const next = await lobbyApi.leave(token, room.id);
      if (live && next.settlement) {
        setSettlement(next.settlement);
        setSnap({ ...next, room: null });
        return "forfeit";
      }
      if (overView) setSettlement(overView);
      setSnap({ ...next, room: null });
      return "left";
    } catch {
      if (live) {
        const prior = room.view;
        setSettlement({
          game: room.game,
          view: {
            ...(prior && typeof prior === "object" ? prior : {}),
            phase: "over",
            street: room.game === "holdem" ? "over" : (prior as { street?: string } | null)?.street,
            forfeit: true,
            message: "You left. You lose.",
          },
        });
        setSnap((prev) => ({ ...prev, room: null }));
        return "forfeit";
      }
      if (overView) setSettlement(overView);
      setSnap((prev) => ({ ...prev, room: null }));
      return "left";
    } finally {
      leavingRef.current = false;
    }
  }

  const value = useMemo<LobbyCtx>(
    () => ({
      online: snap.online,
      invites: snap.invites,
      room: shownRoom(snap.room, play),
      playback: {
        live: play.live,
        index: Math.max(0, Math.min(play.index, Math.max(0, (snap.room?.tape?.length || 1) - 1))),
        total: snap.room?.tape?.length || 0,
        angle: play.angle || "watch",
        playing: Boolean(play.playing) && !play.live,
      },
      queue: snap.queue ?? null,
      settlement,
      clearSettlement() {
        setSettlement(null);
      },
      error,
      net,
      store: snap.store || "",
      inviteCooldownMs(toId) {
        return Math.max(0, (inviteUntilByTo[String(toId)] || 0) - now);
      },
      async invite(toId, game, meta = {}) {
        if (!token) throw new Error("Sign in first");
        const until = inviteUntilByTo[String(toId)] || 0;
        if (Date.now() < until) throw new Error("Wait 5 seconds before inviting this friend again");
        const next = await lobbyApi.invite(token, toId, game, meta);
        setInviteUntilByTo((prev) => ({ ...prev, [String(toId)]: Date.now() + COOLDOWN }));
        setSettlement(null);
        acceptRoom(next.room);
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: takeRoom(next.room, prev.room),
          queue: next.queue ?? null,
        }));
      },
      async findMatch(game, meta = {}) {
        if (!token) throw new Error("Sign in first");
        leavingRef.current = false;
        dismissedRoomId.current = null;
        settledRoom.current = null;
        setSettlement(null);
        try {
          sessionStorage.setItem("axiom.matchHunt", game);
        } catch {
          /* private mode */
        }
        const next = await lobbyApi.queue(token, game, meta);
        acceptRoom(next.room);
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: takeRoom(next.room, prev.room),
          queue: next.queue ?? null,
        }));
        if (next.room) {
          roomSeq.current = next.room.seq || roomSeq.current;
          const path = GAME_PATH[next.room.game];
          if (path) nav(path);
        }
      },
      async joinSnakeWorld(hue) {
        if (!token) throw new Error("Sign in first");
        // Cancel any in-flight leave so it cannot wipe this seat a moment later.
        leavingRef.current = false;
        dismissedRoomId.current = null;
        settledRoom.current = null;
        roomSeq.current = 0;
        setSettlement(null);
        setError("");
        const next = await lobbyApi.snakeJoin(token, hue);
        if (!next.room || next.room.game !== "snake") {
          throw new Error((next as { error?: string }).error || "Could not enter the snake world");
        }
        acceptRoom(next.room);
        expectRoomId.current = next.room.id;
        roomSeq.current = next.room.seq || 1;
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: next.room,
          queue: next.queue ?? null,
        }));
      },
      async cancelMatch() {
        if (!token) return;
        try {
          sessionStorage.removeItem("axiom.matchHunt");
        } catch {
          /* private mode */
        }
        const next = await lobbyApi.unqueue(token);
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: takeRoom(next.room, prev.room),
          queue: next.queue ?? null,
        }));
      },
      async respond(id, accept) {
        if (!token) throw new Error("Sign in first");
        if (accept) {
          leavingRef.current = false;
          dismissedRoomId.current = null;
        }
        const next = await lobbyApi.respond(token, id, accept);
        if (accept && next.room) {
          setSettlement(null);
          acceptRoom(next.room);
        }
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: next.room ? takeRoom(next.room, prev.room) : null,
          queue: next.queue ?? null,
        }));
        if (accept && next.room) {
          roomSeq.current = next.room.seq || roomSeq.current;
          const path = GAME_PATH[next.room.game];
          if (path) nav(path);
        }
      },
      async sendAction(action) {
        const roomId = snapRef.current.room?.id;
        if (!token || !roomId || snapRef.current.room?.spectate) return;
        // Snake runs on local prediction — never await/clobber the view with a late HTTP body.
        if (snapRef.current.room?.game === "snake") {
          void lobbyApi.action(token, roomId, action).catch(() => {});
          return;
        }
        const next = await lobbyApi.action(token, roomId, action);
        if (!next.room || typeof next.room !== "object") return;
        setSnap((prev) => ({
          ...prev,
          room: takeRoom(next.room as RoomSnap, prev.room),
        }));
      },
      async adjustCpu(game, mode, meta = {}) {
        if (!token) throw new Error("Sign in first");
        // Opening / seating always accepts the returned table (ignore prior leave dismiss).
        if (mode === "open" || mode === "add" || mode === "fill") {
          dismissedRoomId.current = null;
          settledRoom.current = null;
          roomSeq.current = 0;
          setSettlement(null);
        }
        const next = await lobbyApi.cpu(token, game, mode, meta);
        acceptRoom(next.room);
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: takeRoom(next.room as RoomSnap | null | undefined, prev.room),
          queue: next.queue ?? null,
        }));
      },
      watchLive() {
        const total = snapRef.current.room?.tape?.length || 1;
        setPlay((prev) => ({ ...prev, live: true, playing: false, index: total - 1 }));
      },
      watchStart() {
        setPlay((prev) => ({ ...prev, live: false, playing: true, index: 0, gen: prev.gen + 1 }));
      },
      watchScrub(index: number) {
        setPlay((prev) => ({ ...prev, live: false, index, gen: prev.gen + 1 }));
      },
      watchPlay(playing: boolean) {
        setPlay((prev) => ({ ...prev, live: false, playing, gen: prev.gen + 1 }));
      },
      watchAngle(angle: string) {
        setPlay((prev) => ({ ...prev, angle: angle || "watch" }));
      },
      async spectate(targetId: string) {
        if (!token) throw new Error("Sign in first");
        const next = await lobbyApi.spectate(token, targetId);
        if (!next.room) throw new Error("They are not in a game");
        setPlay({ live: true, index: Math.max(0, (next.room.tape?.length || 1) - 1), angle: "watch", playing: false, gen: 0 });
        acceptRoom(next.room);
        setSnap((prev) => ({
          ...next,
          online: mergeRoster(prev.online, next.online),
          room: takeRoom(next.room as RoomSnap, prev.room),
          queue: next.queue ?? null,
        }));
        const path = GAME_PATH[next.room.game];
        if (path) nav(path);
      },
      async openReplay(matchId: string) {
        if (!token) throw new Error("Sign in first");
        const loaded = await lobbyApi.tape(token, matchId);
        const room = loaded.room as RoomSnap | undefined;
        if (!room?.game) throw new Error("Recording not found");
        setPlay({ live: false, index: 0, angle: "watch", playing: true, gen: 0 });
        dismissedRoomId.current = null;
        settledRoom.current = null;
        setSettlement(null);
        setSnap((prev) => ({ ...prev, room }));
        const path = GAME_PATH[room.game];
        if (path) nav(path);
      },
      async leave() {
        const watching = Boolean(snapRef.current.room?.spectate);
        await unseat();
        if (watching) nav("/");
      },
      async leaveHome() {
        const watching = Boolean(snapRef.current.room?.spectate);
        const live = isLiveMatch(snapRef.current.room) && !watching;
        await unseat();
        if (live) return;
        setSettlement(null);
        nav("/");
      },
      async reconnect() {
        if (!token) return;
        pingGen.current += 1;
        pingFails.current = 0;
        setNet((prev) => ({ ...prev, reconnecting: true, prompt: "reconnect" }));
        let lastErr: unknown;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const next = await lobbyApi.sync(token, window.location.pathname, false);
            const room = next.room && !isGameOver(next.room) ? next.room : null;
            holdNav.current = Boolean(room);
            holdWatch.current = false;
            lobbyFails.current = 0;
            lastLobbyOk.current = Date.now();
            applySnapRef.current(next);
            setNet((prev) => ({
              ...prev,
              reconnecting: false,
              paused: false,
              quality: "fair",
              prompt: room ? "return" : null,
              tableLabel: room ? GAME_LABEL[room.game] || room.game : null,
            }));
            wakeWatch.current();
            return;
          } catch (err) {
            lastErr = err;
            await new Promise((r) => window.setTimeout(r, 800 * (attempt + 1)));
          }
        }
        try {
          const rtt = await pingServer(10000);
          resumeLink(rtt);
          wakeWatch.current();
          return;
        } catch {
          /* still down */
        }
        void lastErr;
        holdWatch.current = false;
        setNet((prev) => ({
          ...prev,
          reconnecting: false,
          paused: true,
          quality: "down",
          rtt: null,
          prompt: "reconnect",
        }));
        wakeWatch.current();
      },
      dismissReconnect() {
        holdWatch.current = false;
        setNet((prev) => ({ ...prev, prompt: null, paused: false }));
        wakeWatch.current();
      },
      returnToTable() {
        holdNav.current = false;
        parkedRoom.current = null;
        const room = snapRef.current.room;
        setNet((prev) => ({ ...prev, prompt: null, tableLabel: null }));
        const path = room ? GAME_PATH[room.game] : "";
        if (path) nav(path);
      },
      declineReturn() {
        const room = snapRef.current.room;
        if (room) parkedRoom.current = room.id;
        holdNav.current = false;
        setNet((prev) => ({ ...prev, prompt: null }));
        nav("/");
      },
      askReconnect() {
        setNet((prev) => ({ ...prev, prompt: "reconnect" }));
      },
    }),
    [snap, play, settlement, error, net, token, nav, inviteUntilByTo, now],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLobby() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("LobbyProvider missing");
  return ctx;
}
