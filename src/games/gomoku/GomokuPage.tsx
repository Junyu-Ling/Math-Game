import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  GRAB_MAX,
  GRAB_MIN,
  NIGIRI_REVEAL_MS,
  SIZE,
  aiGomoku,
  applyGomokuAction,
  finishGomokuNigiri,
  foulLabel,
  startGomokuPractice,
  type GAction,
  type GState,
  type Parity,
} from "./engine";
import { ClickPop, RulesButton } from "../../components/GameRules";
import { lessonGomoku } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { forfeitText } from "../../lib/forfeit";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";

type NigiriPose = "idle" | "scoop" | "fist" | "open";

const BOWL_STONES = 16;

function bowlPos(i: number) {
  const t = i * 2.399963;
  const ring = 0.22 + (i % 5) * 0.16;
  return {
    x: Math.cos(t) * 46 * ring,
    y: Math.sin(t) * 24 * ring + 4,
    rot: (i * 41) % 56 - 28,
  };
}

function spillPos(i: number) {
  const t = (i * 2.513) % (Math.PI * 1.15) - Math.PI * 0.55;
  const r = 22 + (i % 6) * 9;
  return {
    x: Math.sin(t) * r * 1.55,
    y: 28 + Math.abs(Math.cos(t)) * 22 + (i % 4) * 7,
    rot: (i * 29) % 70 - 35,
  };
}

function GrabHand() {
  return (
    <svg className="nigiri-hand-svg" viewBox="0 0 200 200" aria-hidden>
      <defs>
        <linearGradient id="nigiri-skin" x1="0.2" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor="#fbe0c8" />
          <stop offset="55%" stopColor="#e8b394" />
          <stop offset="100%" stopColor="#c47d5c" />
        </linearGradient>
        <linearGradient id="nigiri-sleeve" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3f3b37" />
          <stop offset="100%" stopColor="#161412" />
        </linearGradient>
        <linearGradient id="nigiri-nail" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff3ea" />
          <stop offset="100%" stopColor="#e6c2ae" />
        </linearGradient>
      </defs>
      <ellipse className="nigiri-hand-shadow" cx="100" cy="186" rx="46" ry="9" />
      <g className="nigiri-hand-live" fill="url(#nigiri-skin)" stroke="#b87555" strokeWidth="2.2" strokeLinejoin="round">
        <g className="nigiri-sleeve" stroke="none">
          <path d="M76 2h50l-7 40H84z" fill="url(#nigiri-sleeve)" />
          <rect x="82" y="30" width="38" height="8" rx="2.5" fill="#d4af37" />
        </g>
        <g className="nigiri-hand-open">
          <path d="M72 62c2-14 16-20 30-20 15 0 28 7 30 20 4 12 2 28-8 36H80c-10-8-12-24-8-36z" />
          <rect x="74" y="92" width="13" height="42" rx="6.5" transform="rotate(-8 80.5 113)" />
          <rect x="90" y="94" width="14" height="46" rx="7" transform="rotate(-2 97 117)" />
          <rect x="107" y="94" width="14" height="44" rx="7" transform="rotate(3 114 116)" />
          <rect x="123" y="92" width="12" height="38" rx="6" transform="rotate(10 129 111)" />
          <rect x="76" y="126" width="9" height="8" rx="3" fill="url(#nigiri-nail)" stroke="none" transform="rotate(-8 80.5 130)" />
          <rect x="92.5" y="132" width="9" height="8" rx="3" fill="url(#nigiri-nail)" stroke="none" />
          <rect x="109.5" y="130" width="9" height="8" rx="3" fill="url(#nigiri-nail)" stroke="none" />
          <rect x="125" y="122" width="8" height="7" rx="3" fill="url(#nigiri-nail)" stroke="none" transform="rotate(10 129 125)" />
          <ellipse cx="66" cy="90" rx="11" ry="17" transform="rotate(-42 66 90)" />
          <ellipse cx="58" cy="100" rx="6" ry="5" fill="url(#nigiri-nail)" stroke="none" transform="rotate(-42 58 100)" />
        </g>
        <g className="nigiri-hand-fist">
          <ellipse cx="100" cy="96" rx="30" ry="24" />
          <ellipse cx="84" cy="82" rx="8" ry="9" />
          <ellipse cx="98" cy="78" rx="8.5" ry="10" />
          <ellipse cx="112" cy="80" rx="8" ry="9" />
          <ellipse cx="124" cy="88" rx="7" ry="8" />
          <ellipse cx="72" cy="98" rx="12" ry="11" transform="rotate(-16 72 98)" />
          <path d="M80 106c10 8 24 12 38 8" fill="none" stroke="#b87555" strokeWidth="1.8" />
        </g>
      </g>
    </svg>
  );
}

function NigiriStage({ pose, count }: { pose: NigiriPose; count: number }) {
  const take = Math.min(BOWL_STONES, Math.max(1, count));
  const spillN = pose === "open" ? take : 0;
  return (
    <div className={`nigiri-stage is-${pose}`} aria-hidden>
      <div className="nigiri-felt" />
      <div className="nigiri-bowl">
        <div className="nigiri-bowl-lip" />
        <div className="nigiri-bowl-well">
          {Array.from({ length: BOWL_STONES }, (_, i) => {
            const p = bowlPos(i);
            const taken = i < take;
            return (
              <span
                key={i}
                className={`gomoku-stone white nigiri-dot${taken ? " is-take" : ""}`}
                style={
                  {
                    "--i": String(i),
                    "--x": `${p.x}px`,
                    "--y": `${p.y}px`,
                    "--rot": `${p.rot}deg`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      </div>
      <div className="nigiri-spill">
        {Array.from({ length: spillN }, (_, i) => {
          const p = spillPos(i);
          return (
            <span
              key={i}
              className="gomoku-stone white nigiri-dot nigiri-spill-dot"
              style={
                {
                  "--i": String(i),
                  "--x": `${p.x}px`,
                  "--y": `${p.y}px`,
                  "--rot": `${p.rot}deg`,
                } as CSSProperties
              }
            />
          );
        })}
      </div>
      <div className="nigiri-hand">
        <GrabHand />
      </div>
    </div>
  );
}

/** Red strike that grows along the five winning stones. */
function WinStrike({ line }: { line: Array<{ r: number; c: number }> }) {
  const pathRef = useRef<SVGLineElement | null>(null);
  const a = line[0]!;
  const b = line[line.length - 1]!;
  // Extend a bit past the end stones so the tip sits over the stones.
  const dx = b.c - a.c;
  const dy = b.r - a.r;
  const len = Math.hypot(dx, dy) || 1;
  const pad = 0.12;
  const x1 = a.c + 0.5 - (dx / len) * pad;
  const y1 = a.r + 0.5 - (dy / len) * pad;
  const x2 = b.c + 0.5 + (dx / len) * pad;
  const y2 = b.r + 0.5 + (dy / len) * pad;

  useEffect(() => {
    const el = pathRef.current;
    if (!el) return;
    const total = el.getTotalLength();
    el.style.strokeDasharray = `${total}`;
    el.style.strokeDashoffset = `${total}`;
    // Force layout so the transition starts from the hidden state.
    void el.getBoundingClientRect();
    el.style.transition = "stroke-dashoffset 0.95s ease-out";
    el.style.strokeDashoffset = "0";
  }, [x1, y1, x2, y2]);

  return (
    <svg className="gomoku-win-svg" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden>
      <line ref={pathRef} className="gomoku-win-stroke" x1={x1} y1={y1} x2={x2} y2={y2} />
    </svg>
  );
}

export function GomokuPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "gomoku" ? lobby.room : null;
  const [local, setLocal] = useState<GState | null>(null);
  const [grabN, setGrabN] = useState(7);
  const [scooping, setScooping] = useState(false);
  const [pendingGrab, setPendingGrab] = useState(false);
  const scoopedOnce = useRef(false);
  const scoopTimer = useRef(0);
  const prevGrabCount = useRef<number | null>(null);
  const held = (!room && lobby.settlement?.game === "gomoku" ? lobby.settlement.view : null) as GState | null;
  const state = (room?.view as GState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const me = state?.players.find((p) => String(p.id) === youId);
  const rival = state?.players.find((p) => String(p.id) !== youId);
  const waiting = Boolean(state?.phase === "lobby");
  const myTurn = Boolean(state && me && state.players[state.turn]?.id === me.id && state.phase === "play");
  const teaching = useRule().game === "gomoku";
  const lesson = teaching ? lessonGomoku(state) : null;
  useRuleLesson("gomoku", lesson);
  useRulePractice("gomoku", Boolean(room), () => setLocal(startGomokuPractice()));

  useEffect(() => {
    if (room) setLocal(null);
  }, [room]);

  useEffect(() => {
    if (!practice || !local?.nigiriReveal || local.phase !== "nigiri") return;
    const t = window.setTimeout(() => {
      setLocal((s) => (s?.nigiriReveal && s.phase === "nigiri" ? finishGomokuNigiri(s) : s));
    }, NIGIRI_REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [practice, local?.nigiriReveal, local?.phase]);

  useEffect(() => {
    if (!practice || !local || local.phase === "over") return;
    if (local.phase === "nigiri" && local.nigiriReveal) return;
    let stop = false;
    void (async () => {
      if (local.phase === "nigiri" || local.phase === "pick") {
        const cpu = local.players.find((p) => !p.human);
        if (!cpu) return;
        const mine =
          local.phase === "nigiri"
            ? (local.grabCount == null && cpu.id === local.grabberId) ||
              (local.grabCount != null && !local.guessParity && cpu.id === local.guesserId)
            : String(cpu.id) === String(local.chooserId);
        if (!mine) return;
        await wait(CPU_THINK_MS);
        if (stop) return;
        setLocal((s) => {
          if (!s || (s.phase !== "nigiri" && s.phase !== "pick")) return s;
          if (s.phase === "nigiri" && s.nigiriReveal) return s;
          const c = s.players.find((p) => !p.human);
          return c ? applyGomokuAction(s, c.id, aiGomoku(s)) : s;
        });
        return;
      }
      if (local.phase !== "play") return;
      const actor = local.players[local.turn];
      if (!actor || actor.human) return;
      await wait(CPU_THINK_MS);
      if (stop) return;
      setLocal((s) => {
        if (!s || s.phase !== "play") return s;
        const cur = s.players[s.turn];
        return cur && !cur.human ? applyGomokuAction(s, cur.id, aiGomoku(s)) : s;
      });
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  function act(action: GAction) {
    if (room) {
      void lobby.sendAction(action);
      return;
    }
    setLocal((s) => (s ? applyGomokuAction(s, "you", action) : s));
  }

  const grabber = state?.players.find((p) => String(p.id) === String(state.grabberId));
  const guesser = state?.players.find((p) => String(p.id) === String(state.guesserId));
  const chooser = state?.players.find((p) => String(p.id) === String(state.chooserId));
  const iGrab = Boolean(me && String(state?.grabberId) === String(me.id));
  const iGuess = Boolean(me && String(state?.guesserId) === String(me.id));
  const iPick = Boolean(me && String(state?.chooserId) === String(me.id));
  const grabbed = pendingGrab || state?.grabCount != null;
  const shownCount =
    state?.nigiriReveal?.count ??
    (state && state.grabCount != null && state.grabCount >= 0 ? state.grabCount : grabbed && iGrab ? grabN : null);
  const reveal = state?.nigiriReveal ?? null;
  const nigiriPose: NigiriPose = reveal ? "open" : scooping ? "scoop" : grabbed ? "fist" : "idle";

  useEffect(() => {
    const cur = state?.grabCount ?? null;
    if (cur != null) setPendingGrab(false);
    else if (prevGrabCount.current != null) {
      setPendingGrab(false);
      scoopedOnce.current = false;
      setScooping(false);
    }
    prevGrabCount.current = cur;
  }, [state?.grabCount]);

  useEffect(() => {
    if (!grabbed) {
      scoopedOnce.current = false;
      setScooping(false);
      return;
    }
    if (reveal || scoopedOnce.current) return;
    scoopedOnce.current = true;
    setScooping(true);
    const t = window.setTimeout(() => setScooping(false), 920);
    return () => window.clearTimeout(t);
  }, [grabbed, reveal]);

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">09 / GOMOKU · Duel</p>
          <h1>Gomoku</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="gomoku" />
          {state ? (
            <ClickPop label="Log">
              <h3>LOG</h3>
              <div className="log">
                {[...state.log].reverse().slice(0, 12).map((l) => (
                  <div key={l.id}>{l.text}</div>
                ))}
              </div>
            </ClickPop>
          ) : null}
          {practice ? (
            <button className="btn btn-ghost" type="button" onClick={() => setLocal(null)}>
              RESET
            </button>
          ) : null}
          <button className="btn btn-ghost" type="button" onClick={() => void lobby.leaveHome()}>
            LEAVE
          </button>
        </div>
      </div>
      <div className="game-layout">
        <div className="table table-gomoku">
          {!state || !me || waiting ? (
            <div className="coda-deal">
              <p className="kicker">{waiting ? "TABLE" : "GOMOKU"}</p>
              <h2>{waiting ? `Table ${state?.players.length ?? 0}/2` : "Five in a row"}</h2>
              <p>
                {waiting
                  ? "Add a CPU or invite one friend, then everyone Ready. Nigiri decides who picks black or white."
                  : "15×15 Renju. Practice vs CPU, or open a table. Black fouls: double live three, double live four, overline."}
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
              <MixedCpuBar game="gomoku" onPractice={() => setLocal(startGomokuPractice())} />
              <div className="row-actions" style={{ justifyContent: "center" }}>
                <TableReadyControls
                  waiting={waiting}
                  game="gomoku"
                  players={state?.players ?? []}
                  youId={youId}
                  readyIds={(state as { readyIds?: string[] } | null)?.readyIds}
                  matched={(state as { matched?: boolean } | null)?.matched}
                  onReady={() => act({ type: "ready" })}
                />
              </div>
            </div>
          ) : state.phase === "nigiri" || state.phase === "pick" ? (
            <div className="coda-deal coda-rps nigiri-deal">
              <p className="kicker">Nigiri</p>
              <h2>Guess first</h2>
              <p className="status-line">
                {state.phase === "pick"
                  ? reveal
                    ? `${reveal.count} stone${reveal.count === 1 ? "" : "s"} — ${reveal.odd ? "odd" : "even"}. ${
                        reveal.correct ? `${guesser?.name || "Guesser"} guessed right` : `${grabber?.name || "Grabber"} keeps the choice`
                      }. ${iPick ? "Pick black or white." : `Wait — ${chooser?.name || "the chooser"} picks.`}`
                    : iPick
                      ? "Pick black or white."
                      : `Wait — ${chooser?.name || "the chooser"} picks black or white.`
                  : reveal
                    ? `${reveal.count} white stone${reveal.count === 1 ? "" : "s"} — ${reveal.odd ? "odd" : "even"}.`
                    : grabbed
                      ? iGuess
                        ? "Guess odd or even."
                        : `Waiting for ${guesser?.name || "the other player"} to guess odd or even.`
                      : iGrab
                        ? "Grab any number of white stones. The other player will guess odd or even."
                        : `${grabber?.name || "The other player"} is grabbing white stones.`}
              </p>
              <NigiriStage pose={nigiriPose} count={shownCount ?? (iGrab ? grabN : 9)} />
              {reveal ? (
                <p className="nigiri-count" aria-live="polite">
                  {reveal.count} · {reveal.odd ? "odd" : "even"} · guessed {reveal.guess}
                  {reveal.correct ? " — hit" : " — miss"}
                </p>
              ) : grabbed && shownCount != null && shownCount >= 0 && iGrab ? (
                <p className="nigiri-count">You hold {shownCount}. Waiting for the guess.</p>
              ) : null}
              {state.phase === "nigiri" && iGrab && !grabbed ? (
                <div className="row-actions" style={{ justifyContent: "center" }}>
                  <div className="deal-step cpu-count" role="group" aria-label="White stones">
                    <button type="button" disabled={grabN <= GRAB_MIN} onClick={() => setGrabN((n) => Math.max(GRAB_MIN, n - 1))}>
                      −
                    </button>
                    <b>
                      {grabN} stone{grabN === 1 ? "" : "s"}
                    </b>
                    <button type="button" disabled={grabN >= GRAB_MAX} onClick={() => setGrabN((n) => Math.min(GRAB_MAX, n + 1))}>
                      +
                    </button>
                  </div>
                  <button
                    className={mark(teaching, lesson?.aim, "nigiri-grab", "btn")}
                    type="button"
                    disabled={pendingGrab}
                    onClick={() => {
                      act({ type: "grab", count: grabN });
                      scoopedOnce.current = true;
                      setPendingGrab(true);
                      setScooping(true);
                      window.clearTimeout(scoopTimer.current);
                      scoopTimer.current = window.setTimeout(() => setScooping(false), 920);
                    }}
                  >
                    Grab
                  </button>
                </div>
              ) : null}
              {state.phase === "nigiri" && iGuess && grabbed && !reveal ? (
                <div className="rps-row">
                  {(["odd", "even"] as Parity[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={mark(teaching, lesson?.aim, `nigiri-${p}`, "rps-pick")}
                      onClick={() => act({ type: "guess", parity: p })}
                    >
                      <b>{p === "odd" ? "Odd" : "Even"}</b>
                    </button>
                  ))}
                </div>
              ) : null}
              {(state.phase === "pick" || Boolean(reveal)) && iPick ? (
                <div className="rps-row">
                  <button
                    type="button"
                    className={mark(teaching, lesson?.aim, "nigiri-black", "rps-pick")}
                    onClick={() => act({ type: "pick", stone: 1 })}
                  >
                    <span className="gomoku-stone black" />
                    <b>Black</b>
                  </button>
                  <button
                    type="button"
                    className="rps-pick"
                    onClick={() => act({ type: "pick", stone: 2 })}
                  >
                    <span className="gomoku-stone white" />
                    <b>White</b>
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="kaiji-board-wrap">
              <div className="board-talk">
                {rival ? (
                  <SeatTalk playerId={rival.id} name={rival.name} />
                ) : null}
                <SeatTalk playerId={me.id} name={me.name} />
              </div>
              <p className="status-line">
                {state.phase === "over"
                  ? forfeitText(state) ||
                    (state.foul
                      ? `Black foul (${foulLabel(state.foul.kind)}) — ${state.players.find((p) => p.id === state.winnerId)?.name || "White"} wins. Black cannot make two live threes, two live fours, or six in a row.`
                      : state.winnerId
                        ? `${state.players.find((p) => p.id === state.winnerId)?.name} gets exactly five in a row and wins.`
                        : "Draw — the board filled with no five.")
                  : myTurn
                    ? `Your turn (${me.stone === 1 ? "black" : "white"}). Place one stone. First exact five in a row wins.${me.stone === 1 ? " Black cannot make two live threes, two live fours, or an overline (six+)." : " White has no fouls."}`
                    : `Wait — ${state.players[state.turn]?.name} places a stone. You are ${me.stone === 1 ? "black" : "white"}.`}
              </p>
              {state.foul ? (
                <p className="gomoku-foul-tip" role="alert">
                  Foul loss: Black played <strong>{foulLabel(state.foul.kind)}</strong> at (
                  {state.foul.r + 1},{state.foul.c + 1}). Forbidden: double live three, double live four,
                  overline. A blocked line is not live.
                </p>
              ) : null}
              <div className="gomoku-board" role="grid" aria-label="15 by 15 goban">
                {Array.from({ length: SIZE }, (_, r) =>
                  Array.from({ length: SIZE }, (_, c) => {
                    const v = state.board[r]![c]!;
                    const hoshi =
                      (r === 3 && (c === 3 || c === 11)) ||
                      (r === 11 && (c === 3 || c === 11)) ||
                      (r === 7 && c === 7);
                    const last = state.last?.r === r && state.last?.c === c;
                    const foulCell = state.foul?.r === r && state.foul?.c === c;
                    const onWin = Boolean(state.winLine?.some((p) => p.r === r && p.c === c));
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        className={mark(teaching, lesson?.aim, `g-${r}-${c}`, `gomoku-cell${hoshi ? " star" : ""}${v ? " filled" : ""}${last ? " last" : ""}${foulCell ? " foul" : ""}${onWin ? " win" : ""}${!myTurn && state.phase === "play" && !v ? " waiting" : ""}`)}
                        disabled={Boolean(v) || state.phase !== "play"}
                        onClick={() => {
                          if (!myTurn) return;
                          act({ type: "place", r, c });
                        }}
                      >
                        {hoshi && !v ? <span className="gomoku-hoshi" /> : null}
                        {v ? <span className={`gomoku-stone ${v === 1 ? "black" : "white"}`} /> : null}
                      </button>
                    );
                  }),
                )}
                {state.winLine && state.winLine.length >= 2 ? <WinStrike line={state.winLine} /> : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
