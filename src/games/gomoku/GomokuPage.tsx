import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  GRAB_MAX,
  GRAB_MIN,
  NIGIRI_REVEAL_MS,
  SIZE,
  UNDO_ANSWER_MS,
  aiGomoku,
  applyGomokuAction,
  blackMoveFoul,
  finishGomokuNigiri,
  foulLabel,
  gomokuUndoPlan,
  startGomokuPractice,
  type GAction,
  type GState,
  type Parity,
} from "./engine";
import { confirmPlace, touchPlacement, type Cell } from "./placement";
import { ClickPop, RulesButton } from "../../components/GameRules";
import { lessonGomoku } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { godReveal, useGod } from "../../components/GodPeek";
import { forfeitText } from "../../lib/forfeit";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";

function pilePos(i: number, n: number) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const span = Math.min(64, 14 + Math.sqrt(Math.max(n, 1)) * 11);
  const r = Math.sqrt((i + 0.35) / Math.max(n, 1)) * span;
  const a = i * golden;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.62 + 4, rot: (i * 47) % 60 - 30 };
}

function NigiriStage({ count, hidden }: { count: number; hidden: boolean }) {
  const n = hidden ? 0 : Math.max(0, Math.min(GRAB_MAX, Math.floor(count)));
  const size = n > 22 ? 13 : n > 12 ? 15 : 18;
  return (
    <div className={`nigiri-stage${hidden ? " is-hidden" : ""}`} aria-hidden>
      <div className="nigiri-felt" />
      <div className="nigiri-bowl">
        <div className="nigiri-bowl-lip" />
        <div className="nigiri-bowl-well">
          {Array.from({ length: n }, (_, i) => {
            const p = pilePos(i, n);
            return (
              <span
                key={i}
                className="gomoku-stone white nigiri-dot"
                style={
                  {
                    "--i": String(i),
                    "--x": `${p.x}px`,
                    "--y": `${p.y}px`,
                    "--rot": `${p.rot}deg`,
                    "--s": `${size}px`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
        {hidden ? <div className="nigiri-lid" /> : null}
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
  const [pendingGrab, setPendingGrab] = useState(false);
  const [preview, setPreview] = useState<Cell | null>(null);
  const [agreeNote, setAgreeNote] = useState<string | null>(null);
  const [touchBoard, setTouchBoard] = useState(() => touchPlacement());
  const previewRef = useRef<Cell | null>(null);
  const lastTapRef = useRef(0);
  const prevGrabCount = useRef<number | null>(null);
  const held = (!room && lobby.settlement?.game === "gomoku" ? lobby.settlement.view : null) as GState | null;
  const state = (room?.view as GState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  const god = godReveal(useGod(), practice, state as { god?: boolean } | null);
  usePracticeAbandon("gomoku", practice ? local : null);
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
    const read = () => setTouchBoard(touchPlacement());
    read();
    const mq = window.matchMedia("(pointer: coarse)");
    mq.addEventListener?.("change", read);
    return () => mq.removeEventListener?.("change", read);
  }, []);

  useEffect(() => {
    if (room) {
      setLocal(null);
      setAgreeNote(null);
    }
  }, [room]);

  useEffect(() => {
    if (!local?.undoRequest) setAgreeNote(null);
  }, [local?.undoRequest]);

  useEffect(() => {
    if (!myTurn || state?.phase !== "play" || state?.undoRequest) {
      previewRef.current = null;
      setPreview(null);
    }
  }, [myTurn, state?.phase, state?.undoRequest]);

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
      if (local.phase !== "play" || local.undoRequest) return;
      const actor = local.players[local.turn];
      if (!actor || actor.human) return;
      await wait(CPU_THINK_MS);
      if (stop) return;
      setLocal((s) => {
        if (!s || s.phase !== "play" || s.undoRequest) return s;
        const cur = s.players[s.turn];
        if (!cur || cur.human) return s;
        const action = aiGomoku(s);
        if (action.type === "place" && Number(cur.stone) === 1 && blackMoveFoul(s.board, action.r, action.c)) {
          return applyGomokuAction(s, cur.id, { type: "resign" });
        }
        return applyGomokuAction(s, cur.id, action);
      });
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  useEffect(() => {
    if (!practice || !local?.undoRequest || local.phase !== "play") return;
    const cpu = local.players.find((p) => p.human === false);
    if (!cpu || String(local.undoRequest.by) === String(cpu.id)) return;
    const name = cpu.name || "CPU";
    let stop = false;
    void (async () => {
      await wait(UNDO_ANSWER_MS);
      if (stop) return;
      setAgreeNote(`${name} agrees.`);
      await wait(450);
      if (stop) return;
      setLocal((s) => {
        if (!s?.undoRequest || s.phase !== "play") return s;
        const opp = s.players.find((p) => String(p.id) !== String(s.undoRequest?.by));
        if (!opp || opp.human !== false) return s;
        return applyGomokuAction(s, opp.id, { type: "undo-answer", accept: true });
      });
      setAgreeNote(null);
    })();
    return () => {
      stop = true;
    };
  }, [practice, local?.undoRequest, local?.phase, local?.players]);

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
  const undoReq = state?.undoRequest ?? null;
  const iAsked = Boolean(me && undoReq && String(undoReq.by) === String(me.id));
  const iAnswer = Boolean(me && undoReq && !iAsked);
  const canUndo = Boolean(state && me && state.phase === "play" && !undoReq && gomokuUndoPlan(state, me.id));
  const askerName = state?.players.find((p) => String(p.id) === String(undoReq?.by))?.name || "The other player";
  const iGrab = Boolean(me && String(state?.grabberId) === String(me.id));
  const iGuess = Boolean(me && String(state?.guesserId) === String(me.id));
  const iPick = Boolean(me && String(state?.chooserId) === String(me.id));
  const grabbed = pendingGrab || state?.grabCount != null;
  const shownCount =
    state?.nigiriReveal?.count ??
    (state && state.grabCount != null && state.grabCount >= 0 && (god || iGrab)
      ? state.grabCount
      : grabbed && iGrab
        ? grabN
        : null);
  const reveal = state?.nigiriReveal ?? null;
  const hidePile = Boolean(grabbed && !reveal && (shownCount == null || shownCount < 0));
  const pileCount = shownCount ?? (iGrab ? grabN : 0);

  useEffect(() => {
    const cur = state?.grabCount ?? null;
    if (cur != null) setPendingGrab(false);
    else if (prevGrabCount.current != null) setPendingGrab(false);
    prevGrabCount.current = cur;
  }, [state?.grabCount]);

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
                        ? "Set how many white stones to hold. The other player will guess odd or even."
                        : `${grabber?.name || "The other player"} is setting white stones.`}
              </p>
              <NigiriStage count={pileCount} hidden={hidePile} />
              {reveal ? (
                <p className="nigiri-count" aria-live="polite">
                  {reveal.count} · {reveal.odd ? "odd" : "even"} · guessed {reveal.guess}
                  {reveal.correct ? " — hit" : " — miss"}
                </p>
              ) : grabbed && shownCount != null && shownCount >= 0 && iGrab ? (
                <p className="nigiri-count">You hold {shownCount}. Waiting for the guess.</p>
              ) : god && grabbed && shownCount != null && shownCount >= 0 ? (
                <p className="nigiri-count">God view · {shownCount} white stone{shownCount === 1 ? "" : "s"}.</p>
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
                      setPendingGrab(true);
                    }}
                  >
                    Set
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
                  : undoReq && agreeNote
                    ? agreeNote
                    : iAsked
                      ? `Takeback sent. Waiting for ${rival?.name || "the opponent"} to accept.`
                      : iAnswer
                        ? `${askerName} wants to take back their last move.`
                        : myTurn
                          ? `Your turn (${me.stone === 1 ? "black" : "white"}). ${touchBoard ? "Tap an intersection to preview, then tap it again to place." : "Place one stone."} First exact five in a row wins.${me.stone === 1 ? " Black cannot make two live threes, two live fours, or an overline (six+)." : " White has no fouls."}`
                          : `Wait — ${state.players[state.turn]?.name} places a stone. You are ${me.stone === 1 ? "black" : "white"}.`}
              </p>
              {state.phase === "play" && !undoReq && state.undoNotice ? (
                <p className="status-line">{state.undoNotice}</p>
              ) : null}
              {state.phase === "play" && (canUndo || iAsked || iAnswer) ? (
                <div className="row-actions" style={{ justifyContent: "center" }}>
                  {iAnswer ? (
                    <>
                      <button className="btn" type="button" onClick={() => act({ type: "undo-answer", accept: true })}>
                        Accept
                      </button>
                      <button className="btn btn-ghost" type="button" onClick={() => act({ type: "undo-answer", accept: false })}>
                        Decline
                      </button>
                    </>
                  ) : iAsked ? (
                    <button className="btn btn-ghost" type="button" onClick={() => act({ type: "undo-cancel" })}>
                      Cancel
                    </button>
                  ) : (
                    <button className="btn btn-ghost" type="button" onClick={() => act({ type: "undo-request" })}>
                      Take back
                    </button>
                  )}
                </div>
              ) : null}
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
                    const marked = Boolean(preview && preview.r === r && preview.c === c && !v);
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        aria-pressed={marked || undefined}
                        className={mark(teaching, lesson?.aim, `g-${r}-${c}`, `gomoku-cell${hoshi ? " star" : ""}${v ? " filled" : ""}${last ? " last" : ""}${foulCell ? " foul" : ""}${onWin ? " win" : ""}${marked ? " preview" : ""}${!myTurn && state.phase === "play" && !v ? " waiting" : ""}`)}
                        disabled={Boolean(v) || state.phase !== "play" || Boolean(state.undoRequest)}
                        onClick={() => {
                          if (!myTurn || state.undoRequest || state.phase !== "play") return;
                          const now = performance.now();
                          const decision = confirmPlace(touchBoard, previewRef.current, { r, c }, now, lastTapRef.current);
                          lastTapRef.current = decision.at;
                          previewRef.current = decision.preview;
                          setPreview(decision.preview);
                          if (!decision.place) return;
                          act({ type: "place", r, c });
                        }}
                      >
                        {hoshi && !v ? <span className="gomoku-hoshi" /> : null}
                        {marked ? <span className={`gomoku-preview ${me.stone === 1 ? "black" : "white"}`} /> : null}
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
