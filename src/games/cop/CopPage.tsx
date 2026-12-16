import { useEffect, useMemo, useRef, useState } from "react";
import { RulesButton } from "../../components/GameRules";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { useRulePractice } from "../../components/RuleSession";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { forfeitText } from "../../lib/forfeit";
import { usePracticeAbandon } from "../../lib/practiceExit";
import {
  applyCopAction,
  startCopPractice,
  stepCop,
  type CopAction,
  type CopState,
  type Thief,
} from "./engine";

function clockOf(state: CopState | null, frame: number, skew: number) {
  if (!state || state.phase === "lobby") return frame;
  return state.serverNow ? frame + skew : frame;
}

function progress(thief: Thief, clock: number) {
  const span = Math.max(1, thief.until - thief.born);
  return Math.min(0.98, Math.max(0, (clock - thief.born) / span));
}

function formatLeft(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function CopPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "cop" ? lobby.room : null;
  const [local, setLocal] = useState<CopState | null>(null);
  const held = (!room && lobby.settlement?.game === "cop" ? lobby.settlement.view : null) as CopState | null;
  const state = (room?.view as CopState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  usePracticeAbandon("cop", practice ? local : null);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const me = state?.players.find((p) => String(p.id) === youId);
  const waiting = Boolean(state?.phase === "lobby");
  useRulePractice("cop", Boolean(room), () => setLocal(startCopPractice()));

  const [buf, setBuf] = useState("");
  const [miss, setMiss] = useState(false);
  const [frame, setFrame] = useState(() => Date.now());
  const skewRef = useRef(0);
  const seenServer = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const missTimer = useRef(0);

  useEffect(() => {
    if (room) setLocal(null);
  }, [room]);

  useEffect(() => {
    if (!practice || local?.phase !== "play") return;
    const id = window.setInterval(() => {
      setLocal((s) => (s && s.phase === "play" ? stepCop(s, Date.now()) : s));
    }, 80);
    return () => window.clearInterval(id);
  }, [practice, local?.phase]);

  useEffect(() => {
    if (state?.phase !== "play") return;
    let raf = 0;
    const loop = () => {
      setFrame(Date.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [state?.phase]);

  useEffect(() => {
    if (state?.phase === "play") inputRef.current?.focus();
  }, [state?.phase]);

  if (state?.serverNow && state.serverNow !== seenServer.current) {
    seenServer.current = state.serverNow;
    skewRef.current = state.serverNow - Date.now();
  }

  const clock = clockOf(state, frame, skewRef.current);
  const typed = buf.toLowerCase();
  const hotId = useMemo(() => {
    if (!typed || !state) return "";
    const hits = state.thieves.filter((t) => t.word.startsWith(typed));
    hits.sort((a, b) => a.until - b.until);
    return hits[0]?.id || "";
  }, [typed, state]);

  function act(action: CopAction) {
    if (room) {
      void lobby.sendAction(action);
      return;
    }
    setLocal((s) => (s ? applyCopAction(s, "you", action, Date.now()) : s));
  }

  function noteMiss() {
    setMiss(true);
    window.clearTimeout(missTimer.current);
    missTimer.current = window.setTimeout(() => setMiss(false), 180);
  }

  function onType(raw: string) {
    if (!state || state.phase !== "play") return;
    const clean = raw.toLowerCase().replace(/[^a-z]/g, "").slice(0, 16);
    const hits = state.thieves.filter((t) => t.word.startsWith(clean));
    if (clean && hits.length === 0) {
      noteMiss();
      return;
    }
    const exact = hits.filter((t) => t.word === clean).sort((a, b) => a.until - b.until);
    if (exact[0]) {
      setBuf("");
      setMiss(false);
      act({ type: "catch", id: exact[0].id, word: exact[0].word });
      return;
    }
    setBuf(clean);
  }

  const leftMs = state?.phase === "play" ? state.roundEnds - clock : 0;
  const ranked = [...(state?.players || [])].sort((a, b) => b.catches - a.catches || b.chars - a.chars);

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">COP · Race</p>
          <h1>Cop &amp; Thief</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="cop" />
          {practice ? (
            <button className="btn btn-ghost" type="button" onClick={() => setLocal(startCopPractice())}>
              AGAIN
            </button>
          ) : null}
          <button className="btn btn-ghost" type="button" onClick={() => void lobby.leaveHome()}>
            LEAVE
          </button>
        </div>
      </div>
      <div className="game-layout">
        <div className="table table-cop" onPointerDown={() => inputRef.current?.focus()}>
          {!state || !me || waiting ? (
            <div className="coda-deal">
              <p className="kicker">{waiting ? "TABLE" : "COP & THIEF"}</p>
              <h2>{waiting ? `Table ${state?.players.length ?? 0}/4` : "Type the word. Catch the thief."}</h2>
              <p>
                {waiting
                  ? "Add a CPU or invite friends, then everyone Ready. The same thieves run for every player. First correct word catches that thief."
                  : "Words run across the street. Type one completely before it reaches the cop — and before anyone else."}
              </p>
              {waiting && state ? (
                <ul className="lobby-roster">
                  {state.players.map((p, i) => (
                    <li key={p.id}>
                      <SeatTalk playerId={p.id} name={p.name} />
                      <span>{seatTag(p, i, state.players[0]?.id, (state as { readyIds?: string[] }).readyIds)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <MixedCpuBar game="cop" onPractice={() => setLocal(startCopPractice())} />
              <div className="row-actions" style={{ justifyContent: "center" }}>
                <TableReadyControls
                  waiting={waiting}
                  game="cop"
                  players={state?.players ?? []}
                  youId={youId}
                  readyIds={(state as { readyIds?: string[] } | null)?.readyIds}
                  matched={(state as { matched?: boolean } | null)?.matched}
                  onReady={() => act({ type: "ready" })}
                />
              </div>
            </div>
          ) : (
            <div className="cop-play">
              <div className="cop-top">
                <div className="cop-timer" aria-live="polite">
                  {state.phase === "play" ? formatLeft(leftMs) : "0:00"}
                </div>
                <ul className="cop-scores">
                  {ranked.map((p) => (
                    <li key={p.id} className={String(p.id) === youId ? "is-you" : ""}>
                      <SeatTalk playerId={p.id} name={p.name} />
                      <b>{p.catches}</b>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="cop-street">
                <div className="cop-sky" aria-hidden>
                  <span className="cop-bldg" />
                  <span className="cop-bldg is-tall" />
                  <span className="cop-bldg" />
                  <span className="cop-bldg is-short" />
                </div>
                <div className="cop-road">
                  <div className="cop-officer" aria-hidden>
                    <span className="cop-cap" />
                    <span className="cop-face" />
                    <span className="cop-uniform" />
                  </div>
                  {state.thieves.map((t) => {
                    const hot = t.id === hotId;
                    const along = progress(t, clock);
                    return (
                      <div
                        key={t.id}
                        className={`cop-thief${hot ? " is-hot" : ""}`}
                        style={{ left: `${82 - along * 64}%`, top: `${4 + t.lane * 28}%` }}
                      >
                        <span className="cop-word">
                          {t.word.split("").map((ch, i) => (
                            <i key={`${t.id}-${i}`} className={hot && i < typed.length ? "is-in" : ""}>
                              {ch}
                            </i>
                          ))}
                        </span>
                        <span className="cop-figure" aria-hidden>
                          <span className="cop-mask" />
                          <span className="cop-shirt" />
                          <span className="cop-leg is-a" />
                          <span className="cop-leg is-b" />
                        </span>
                      </div>
                    );
                  })}
                  {state.flash && clock - state.flash.at < 900 ? (
                    <p className={`cop-flash is-${state.flash.kind}`}>
                      {state.flash.kind === "catch" ? `${state.flash.name} caught ${state.flash.word}` : `${state.flash.word} got away`}
                    </p>
                  ) : null}
                </div>
              </div>
              {state.phase === "over" ? (
                <div className="cop-over">
                  <h2>{forfeitText(state) || overLine(state)}</h2>
                  <ol>
                    {ranked.map((p) => (
                      <li key={p.id}>
                        {p.name} · {p.catches} caught
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <label className={`cop-type${miss ? " is-miss" : ""}`}>
                  <span>Type</span>
                  <input
                    ref={inputRef}
                    value={buf}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="the word on a thief"
                    onChange={(e) => onType(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function overLine(state: CopState) {
  if (state.winnerIds.length === 0) return "Nobody caught a thief.";
  if (state.winnerIds.length === 1) {
    const name = state.players.find((p) => p.id === state.winnerIds[0])?.name || "Cop";
    return `${name} caught the most.`;
  }
  return "Tie. Same catches.";
}
