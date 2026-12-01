import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useLobby } from "../context/LobbyContext";
import { displayUsername, formatMatchClock, GAME_LABEL, isCpuId, matchNeed, minStart, tableMax } from "../lib/lobby";
import { Avatar } from "./Avatar";
import { useSeatFace } from "./TableTalk";

const MATCH_REVEAL_MS = 3000;
const MATCH_HUNT_KEY = "axiom.matchHunt";

export function useMatchClock(since?: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!since) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [since]);
  return since ? formatMatchClock(since, now) : "";
}

function readHunt() {
  try {
    return sessionStorage.getItem(MATCH_HUNT_KEY) || "";
  } catch {
    return "";
  }
}

function matchRevealKey(id: string) {
  return `axiom.matchReveal:${id}`;
}

function readRevealEnd(id: string) {
  try {
    const n = Number(sessionStorage.getItem(matchRevealKey(id)) || 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeRevealEnd(id: string, at: number) {
  try {
    sessionStorage.setItem(matchRevealKey(id), String(at));
  } catch {
    /* private mode */
  }
}

export function MixedCpuBar({
  game,
  meta,
  onPractice,
  onSolo,
  cpus: cpusProp,
  onCpus,
}: {
  game: string;
  meta?: Record<string, unknown>;
  /** Local Practice vs CPU — no login / Open table required. Argument is how many CPUs. */
  onPractice?: (cpus: number) => void;
  /** Local solo practice — no opponents. */
  onSolo?: () => void;
  /** Controlled CPU count, when the page already tracks table size. */
  cpus?: number;
  onCpus?: (cpus: number) => void;
}) {
  const { user } = useAuth();
  const { room, error, adjustCpu, queue, findMatch, cancelMatch } = useLobby();
  const [busy, setBusy] = useState(false);
  const cpuMax = Math.max(1, tableMax(game) - 1);
  const cpuMin = Math.max(1, minStart(game) - 1);
  const [ownCpus, setOwnCpus] = useState(() => (game === "werewolf" ? 5 : cpuMin));
  const cpus = Math.max(cpuMin, Math.min(cpuMax, cpusProp ?? ownCpus));
  const pickCpus = cpuMax > cpuMin;
  const here = Boolean(room && room.game === game);
  const host = Boolean(user && (!here || room?.seats[0] === user.id));
  const seats = here ? room?.seats || [] : [];
  const cpuN = seats.filter(isCpuId).length;
  const max = tableMax(game);
  const full = seats.length >= max;
  const view = here
    ? (room?.view as { phase?: string; street?: string; matched?: boolean; seekingMatch?: boolean } | undefined)
    : undefined;
  const waiting = Boolean(here && (view?.phase === "lobby" || view?.street === "lobby"));
  const matched = Boolean(view?.matched);
  const duel = max <= 2;
  const seatedHere = Boolean(here && waiting);
  /** Host-only add/remove after a live lobby table exists. */
  const atTable = seatedHere && host;
  const seekingFill = Boolean(
    atTable && (room?.seekingMatch || view?.seekingMatch || (queue && queue.game === game)),
  );
  const canOpen = Boolean(user && !busy && (!here || !waiting || host));
  const showPractice = Boolean(onPractice && !atTable && !waiting);
  const matchingAny = Boolean(queue);
  const searching = Boolean(queue && queue.game === game && !atTable);
  const clock = useMatchClock(queue?.since);
  const need = matchNeed(game);
  const openSeats = Math.max(0, max - seats.length);
  const canMatch = Boolean(user && !busy && (!seatedHere || (atTable && !full)));
  const hunting = useRef(false);
  const [found, setFound] = useState(false);
  const [remain, setRemain] = useState(3);
  const rivalId = user && room ? room.seats.find((id) => id !== user.id && !isCpuId(id)) : undefined;

  useEffect(() => {
    if (searching) hunting.current = true;
  }, [searching]);

  useLayoutEffect(() => {
    if (!here || !matched || !room) {
      setFound(false);
      return;
    }
    const now = Date.now();
    let end = readRevealEnd(room.id);
    if (end && end <= now) {
      setFound(false);
      return;
    }
    if (!end) {
      if (!hunting.current && readHunt() !== game) {
        setFound(false);
        return;
      }
      end = now + MATCH_REVEAL_MS;
      writeRevealEnd(room.id, end);
    }
    hunting.current = false;
    setFound(true);
    setRemain(Math.max(1, Math.ceil((end - now) / 1000)));
    const iv = window.setInterval(() => {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) {
        setFound(false);
        setRemain(0);
        window.clearInterval(iv);
        return;
      }
      setRemain(left);
    }, 200);
    return () => window.clearInterval(iv);
  }, [here, matched, room?.id]);

  function setCpus(next: number) {
    const n = Math.max(cpuMin, Math.min(cpuMax, next));
    onCpus?.(n);
    if (cpusProp == null) setOwnCpus(n);
  }

  function practiceLabel() {
    if (!pickCpus) return "Practice vs CPU";
    return `Practice vs ${cpus} CPU${cpus === 1 ? "" : "s"}`;
  }

  async function run(mode: "open" | "add" | "remove" | "fill") {
    if (busy) return;
    setBusy(true);
    try {
      await adjustCpu(game, mode, meta);
    } catch (ex) {
      alert(ex instanceof Error ? ex.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function search() {
    if (busy) return;
    hunting.current = true;
    setBusy(true);
    try {
      await findMatch(game, meta);
    } catch (ex) {
      hunting.current = false;
      alert(ex instanceof Error ? ex.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function stopSearch() {
    if (busy) return;
    hunting.current = false;
    setBusy(true);
    try {
      await cancelMatch();
    } catch (ex) {
      alert(ex instanceof Error ? ex.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="cpu-bar">
        <p>
          {onPractice
            ? onSolo
              ? "Practice solo or vs CPU anytime. Sign in to find a match, open a table, or invite someone."
              : "Practice vs CPU anytime. Sign in to find a match, open a table, or invite someone."
            : "Sign in to find a match, or open a table and invite someone."}
        </p>
        <div className="row-actions" style={{ justifyContent: "center" }}>
          {showPractice && pickCpus ? <CpuCount cpus={cpus} min={cpuMin} max={cpuMax} onChange={setCpus} /> : null}
          {onSolo ? (
            <button className="btn btn-ghost" type="button" onClick={onSolo}>
              Practice Solo
            </button>
          ) : null}
          {onPractice ? (
            <button className="btn btn-ghost" type="button" onClick={() => onPractice(cpus)}>
              {practiceLabel()}
            </button>
          ) : null}
          <Link className="btn" to="/login">
            Log in to find a match
          </Link>
        </div>
      </div>
    );
  }

  if (found) {
    return (
      <>
        <MatchDuel
          game={game}
          busy={busy}
          found={found}
          remain={remain}
          rivalId={rivalId}
          waitClock={clock}
          onCancel={() => void stopSearch()}
        />
        {error ? <p className="msg err">{error}</p> : null}
      </>
    );
  }

  return (
    <div className="cpu-bar">
      <p>
        {seatedHere && !host
            ? "You're at the table. Ready up when you're set."
            : matchingAny
              ? `Matching ${GAME_LABEL[queue!.game] || queue!.game} · ${clock}. Practice vs CPU is still open. A live match jumps in when found.`
            : !atTable
              ? showPractice
                ? onSolo
                  ? "Practice, find a match, or open a table to add a CPU / invite."
                  : "Practice vs CPU, find a match, or open a table to invite."
                : "Find a match, or open a table and invite from the player list."
              : seekingFill
                ? `Finding ${openSeats} more player${openSeats === 1 ? "" : "s"} for this table…`
                : matched
                  ? "Table is open. Ready up — the game starts when everyone is ready."
                  : duel
                    ? "Add a CPU, invite a friend, or Find match to fill empty seats, then everyone Ready."
                    : max >= 16
                      ? "Add CPUs, invite humans, or Find match to fill seats, then Ready with 2+."
                      : `Add CPUs, invite humans, or Find match to fill seats (${minStart(game)}–${max}), then Ready.`}
      </p>
      <div className="row-actions" style={{ justifyContent: "center" }}>
        {showPractice && pickCpus ? <CpuCount cpus={cpus} min={cpuMin} max={cpuMax} onChange={setCpus} /> : null}
        {showPractice && onSolo ? (
          <button className="btn btn-ghost" type="button" onClick={onSolo}>
            Practice Solo
          </button>
        ) : null}
        {showPractice ? (
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => {
              onPractice?.(cpus);
            }}
          >
            {practiceLabel()}
          </button>
        ) : null}
        {seatedHere && !host ? null : !atTable ? (
          matchingAny ? (
            <button className="btn" type="button" disabled={busy} onClick={() => void stopSearch()}>
              {busy ? "Canceling…" : `Cancel match · ${clock}`}
            </button>
          ) : (
          <>
            <button className="btn" type="button" disabled={!canMatch} onClick={() => void search()}>
              {busy ? "Searching…" : need > 2 ? `Find match · ${need}P` : "Find match"}
            </button>
            <button className="btn btn-ghost" type="button" disabled={!canOpen} onClick={() => void run("open")}>
              {busy ? "Opening…" : here && !waiting ? "New table" : "Open table"}
            </button>
          </>
          )
        ) : (
          <>
            {seekingFill ? (
              <button className="btn" type="button" disabled={busy} onClick={() => void stopSearch()}>
                {busy ? "Canceling…" : "Cancel match"}
              </button>
            ) : (
              <button className="btn" type="button" disabled={!canMatch} onClick={() => void search()}>
                {busy ? "Searching…" : openSeats > 0 ? `Find match · +${openSeats}` : "Find match"}
              </button>
            )}
            <button className="btn btn-ghost" type="button" disabled={busy || full || seekingFill} onClick={() => void run("add")}>
              Add CPU
            </button>
            {!duel ? (
              <button className="btn btn-ghost" type="button" disabled={busy || full || seekingFill} onClick={() => void run("fill")}>
                {max >= 16 ? "Add 3 CPUs" : "Fill with CPU"}
              </button>
            ) : null}
            <button className="btn btn-ghost" type="button" disabled={busy || cpuN < 1 || seekingFill} onClick={() => void run("remove")}>
              Remove CPU
            </button>
          </>
        )}
      </div>
      {error ? <p className="msg err">{error}</p> : null}
    </div>
  );
}

function MatchDuel({
  game,
  busy,
  found,
  remain,
  rivalId,
  waitClock,
  onCancel,
}: {
  game: string;
  busy: boolean;
  found: boolean;
  remain: number;
  rivalId?: string;
  waitClock?: string;
  onCancel: () => void;
}) {
  const { user } = useAuth();
  const { queue } = useLobby();
  const rival = useSeatFace(rivalId || "", "Player");
  const mark = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element | null>(null);

  useLayoutEffect(() => {
    setHost(mark.current?.closest(".table") ?? null);
  }, []);

  if (!found && (!queue || queue.game !== game)) return null;

  const name = displayUsername(user, "You");
  const need = matchNeed(game);
  const ui = (
    <div className={`match-duel${found ? " is-found" : ""}`} role="status" aria-live="polite">
      {found ? null : (
        <button className="match-duel-close" type="button" aria-label="Cancel search" disabled={busy} onClick={onCancel}>
          ×
        </button>
      )}
      <div className="match-duel-title">
        <p className="kicker">{found ? "Match found" : "Find match"}</p>
        <h2>{GAME_LABEL[game] || game}</h2>
      </div>
      <div className="match-duel-row">
        <div className="match-duel-slot">
          <div className="match-duel-face">
            <Avatar src={user?.avatar} name={name} size={96} />
          </div>
          <span className="match-duel-name">{name}</span>
        </div>
        <span className="match-duel-vs" aria-hidden>
          VS
        </span>
        <div className="match-duel-slot">
          {found ? (
            <>
              <div className="match-duel-face is-in">
                <Avatar src={rival.avatar} name={rival.label} size={96} />
              </div>
              <span className="match-duel-name">{rival.label}</span>
            </>
          ) : (
            <>
              <div className="match-duel-face is-wait">?</div>
              <span className="match-duel-name is-wait">Waiting</span>
            </>
          )}
        </div>
      </div>
      <p className={`match-duel-status${found ? " is-found" : ""}`}>
        {found
          ? `Match found. Entering table in ${remain}`
          : need > 2
            ? `${queue?.waiting ?? 1} of ${need} in queue · ${waitClock || "0:00"}`
            : `Looking for a player · ${waitClock || "0:00"}`}
      </p>
      {found ? null : (
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={onCancel}>
          {busy ? "Canceling…" : "Cancel"}
        </button>
      )}
    </div>
  );

  return (
    <>
      <span ref={mark} hidden />
      {host ? createPortal(ui, host) : ui}
    </>
  );
}

function CpuCount({
  cpus,
  min,
  max,
  onChange,
}: {
  cpus: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="deal-step cpu-count" role="group" aria-label="CPUs">
      <button type="button" disabled={cpus <= min} onClick={() => onChange(cpus - 1)} aria-label="Fewer CPUs">
        −
      </button>
      <b>
        {cpus} CPU{cpus === 1 ? "" : "s"}
      </b>
      <button type="button" disabled={cpus >= max} onClick={() => onChange(cpus + 1)} aria-label="More CPUs">
        +
      </button>
    </div>
  );
}

export function seatTag(
  player: { id: string; human?: boolean; ready?: boolean },
  index: number,
  hostId?: string,
  readyIds?: string[],
) {
  if (isCpuId(player.id) || player.human === false) return "cpu";
  const host = hostId ? player.id === hostId : index === 0;
  const ready = Boolean(player.ready || readyIds?.includes(player.id));
  if (ready) return host ? "host · ready" : "ready";
  if (host) return "host";
  return "seated";
}

export function TableReadyControls({
  waiting,
  game,
  players,
  youId,
  readyIds,
  matched,
  onReady,
}: {
  waiting: boolean;
  game: string;
  players: Array<{ id: string; human?: boolean; ready?: boolean }>;
  youId?: string;
  readyIds?: string[];
  matched?: boolean;
  onReady: () => void;
}) {
  if (!waiting) return null;
  const need = minStart(game);
  const humans = players.filter((p) => !isCpuId(p.id) && p.human !== false);
  if (players.length < need) {
    return <p>Need at least {need} players to start.</p>;
  }
  const marked = new Set([...(readyIds || []), ...players.filter((p) => p.ready).map((p) => p.id)]);
  const mineReady = Boolean(youId && marked.has(youId));
  const humanReady = humans.filter((p) => marked.has(p.id)).length;
  return (
    <>
      {matched ? <p>Table is open. Ready up — the game starts when everyone is ready.</p> : null}
      <button className="btn" type="button" disabled={mineReady} onClick={onReady}>
        {mineReady ? "Waiting for others" : "Ready"}
      </button>
      <p>
        {humanReady}/{humans.length} ready
      </p>
    </>
  );
}
