import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  aiDecide,
  aiTarget,
  applyFlipAction,
  areaScore,
  activePlayers,
  currentFlip,
  cardLabel,
  liveTotal,
  startFlip7,
  startFlip7Practice,
  startFlip7Solo,
  type FlipAction,
  type FlipDraw,
  type FlipPlayer,
  type FlipRoundRecord,
  type FlipSoloRecord,
  type FlipState,
} from "./engine";
import { DeckStack, FlipFace } from "../../components/PlayingCard";
import { FitCards, SideCard } from "../../components/FitCards";
import { ClickPop, RulesButton } from "../../components/GameRules";
import { lessonFlip } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { LobbyDecor } from "../../components/LobbyDecor";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { forfeitText } from "../../lib/forfeit";
import { CPU_THINK_MS, uid, wait } from "../../lib/shuffle";

function aroundYou<T extends { id: string }>(players: T[], youId: string) {
  const i = Math.max(0, players.findIndex((p) => String(p.id) === youId));
  const n = players.length;
  const at = (d: number) => players[(i + d) % n] ?? null;
  if (n <= 1) return { rival: null as T | null, left: null as T | null, right: null as T | null, partner: null as T | null, extras: [] as T[] };
  if (n === 2) return { rival: at(1), left: null as T | null, right: null as T | null, partner: null as T | null, extras: [] as T[] };
  if (n === 3) return { rival: null as T | null, left: at(1), partner: null as T | null, right: at(2), extras: [] as T[] };
  const shown = new Set([youId, at(1)?.id, at(2)?.id, at(3)?.id].filter(Boolean));
  const extras = players.filter((p) => !shown.has(p.id));
  return { rival: null as T | null, left: at(1), partner: at(2), right: at(3), extras };
}

/** Opponents on an ellipse; bottom ~80° arc reserved for you. Angles: 0 = top, clockwise. */
function ringOpponents<T extends { id: string }>(players: T[], youId: string) {
  const i = Math.max(0, players.findIndex((p) => String(p.id) === youId));
  const others: T[] = [];
  for (let d = 1; d < players.length; d++) others.push(players[(i + d) % players.length]!);
  const startDeg = -145;
  const endDeg = 145;
  const rx = 42;
  const ry = 36;
  return others.map((player, idx) => {
    const deg = startDeg + ((endDeg - startDeg) * (idx + 0.5)) / others.length;
    const rad = (deg * Math.PI) / 180;
    return {
      player,
      xPct: Math.sin(rad) * rx,
      yPct: -Math.cos(rad) * ry,
    };
  });
}

function FlipSeat({
  player,
  className,
  vertical,
  lockSize,
  turn,
  lead,
  burst,
  fx,
  mine,
}: {
  player: FlipPlayer;
  className: string;
  vertical?: boolean;
  lockSize?: boolean;
  turn: boolean;
  lead?: boolean;
  burst: FlipState["burst"];
  fx: { id: string; boom: boolean; spin: boolean; hold?: boolean; fade?: boolean } | null;
  mine?: boolean;
}) {
  const onBurst = Boolean(burst && burst.playerId === player.id && fx?.id === burst.id);
  const bustShow = Boolean(onBurst && burst?.kind === "bust" && (fx?.hold || fx?.boom) && (burst.saveCard || burst.held?.length));
  const shownArea = player.area.length
    ? player.area
    : bustShow
      ? [...(burst?.held ?? []), ...(burst?.saveCard ? [burst.saveCard] : [])]
      : [];
  const scored = areaScore(shownArea);
  const showFlip7 = scored.flip7 || (onBurst && burst?.kind === "flip7");
  // Boom is only for bust (and the save intro flash) — freeze / flip7 never use it.
  const showBoom = Boolean(onBurst && fx?.boom && (burst?.kind === "bust" || burst?.kind === "save"));
  const bustCardId = bustShow ? burst?.saveCard?.id : null;
  const bustShake = Boolean(bustShow && fx?.boom);
  const bustFade = Boolean(bustShow && fx?.fade);
  return (
    <div
      className={`seat ${className}${vertical ? " seat-side" : ""}${turn ? " is-turn" : ""}${lead ? " is-lead" : ""}${
        bustShake ? " is-bust-boom" : bustShow && fx?.hold ? " is-bust-hold" : ""
      }`}
    >
      {showBoom ? <FlipBoom key={`${burst!.id}-boom`} /> : null}
      {burst?.playerId === player.id && burst.kind === "save" && burst.saveCard && fx?.id === burst.id && fx.spin ? (
        <div className="flip-chance-hero" key={`${burst.id}-chance`}>
          <FlipFace card={burst.saveCard} />
        </div>
      ) : null}
      {showFlip7 ? (
        <div className="flip7-mark" aria-label="Flip 7">
          <b>FLIP 7</b>
          <span>+15</span>
        </div>
      ) : null}
      <div className={`seat-label${lead ? " is-lead" : ""}`}>
        <SeatTalk playerId={player.id} name={player.name}>
          <span>
        {mine ? `round ${scored.score} · total ${player.total}` : `${player.total} PTS · ${player.status.toUpperCase()}`}
        {player.area.some((c) => c.kind === "chance") ? " · 2ND CHANCE" : ""}
        {player.pendingFlip3 > 0 ? ` · FLIP ${player.pendingFlip3}` : ""}
        {turn ? " · TURN" : ""}
        {lead ? " · LEAD" : ""}
          </span>
        </SeatTalk>
      </div>
      <FitCards vertical={vertical} lockSize={lockSize} holdZoom={bustShow} className={bustFade ? "is-bust-fade" : ""}>
        {shownArea.map((c) => {
          const face = <FlipFace key={c.id} card={c} />;
          const node =
            bustCardId === c.id ? (
              <span className={`flip-bust-card${fx?.hold ? " is-hold" : ""}${fx?.boom ? " is-boom" : ""}`}>{face}</span>
            ) : (
              face
            );
          return vertical ? <SideCard key={c.id}>{node}</SideCard> : <span key={c.id}>{node}</span>;
        })}
      </FitCards>
    </div>
  );
}

export function Flip7Page() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "flip7" ? lobby.room : null;
  const [local, setLocal] = useState<FlipState | null>(null);
  const held = (!room && lobby.settlement?.game === "flip7" ? lobby.settlement.view : null) as FlipState | null;
  const state = (room?.view as FlipState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  usePracticeAbandon("flip7", practice ? local : null);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const waiting = Boolean(state && state.phase === "lobby");
  const me = state ? state.players.find((p) => String(p.id) === youId) ?? (waiting ? state.players[0] : currentFlip(state)) : null;
  const playerN = state?.players.length ?? 0;
  const useRing = Boolean(state && me && !waiting && playerN >= 5);
  const seated = state && me && !useRing ? aroundYou(state.players, me.id) : null;
  const ring = state && me && useRing ? ringOpponents(state.players, me.id) : null;
  const cur = state && state.phase !== "lobby" ? currentFlip(state) : null;
  const myTurn = Boolean(state && me && cur?.id === me.id && state.phase !== "over" && state.phase !== "lobby");
  const teaching = useRule().game === "flip7";
  const lesson = teaching ? lessonFlip(state) : null;
  useRuleLesson("flip7", lesson);
  useRulePractice("flip7", Boolean(room), () => setLocal(startFlip7Practice()));

  const burst = state?.burst ?? null;
  const [fx, setFx] = useState<{ id: string; boom: boolean; spin: boolean; hold?: boolean; fade?: boolean } | null>(null);
  const [fxBurst, setFxBurst] = useState<FlipState["burst"]>(null);
  const [freezeOn, setFreezeOn] = useState(false);
  const freezeTid = useRef(0);
  const fxTimers = useRef<number[]>([]);
  const viewBurst = burst ?? (fx ? fxBurst : null);
  const savePlaying = Boolean(viewBurst?.kind === "save" && fx && fx.id === viewBurst.id && (fx.boom || fx.spin));

  useEffect(() => {
    if (room) setLocal(null);
  }, [room]);

  const gameOver = state?.phase === "over";

  useEffect(() => {
    const ice = new Image();
    ice.src = "/flip7-ice.jpg";
  }, []);

  useEffect(() => {
    if (burst) setFxBurst(burst);
  }, [burst]);

  useEffect(() => {
    const clearFxTimers = () => {
      fxTimers.current.forEach((t) => window.clearTimeout(t));
      fxTimers.current = [];
    };
    if (gameOver) {
      clearFxTimers();
      setFx(null);
      setFreezeOn(false);
      window.clearTimeout(freezeTid.current);
      return;
    }
    // Keep the current animation running if the server already cleared `burst`.
    if (!burst) return;
    clearFxTimers();
    const id = burst.id;
    const later = (ms: number, fn: () => void) => {
      fxTimers.current.push(window.setTimeout(fn, ms));
    };
    if (burst.kind === "bust") {
      setFx({ id, boom: false, spin: false, hold: true });
      later(560, () => setFx({ id, boom: true, spin: false, hold: true }));
      later(1180, () => setFx({ id, boom: true, spin: false, hold: true, fade: true }));
      later(1750, () => setFx(null));
    } else if (burst.kind === "save") {
      setFx({ id, boom: true, spin: false });
      later(360, () => setFx({ id, boom: true, spin: true }));
      later(720, () => setFx({ id, boom: false, spin: true }));
      later(1480, () => setFx(null));
    } else if (burst.kind === "freeze") {
      setFx({ id, boom: false, spin: false });
      setFreezeOn(true);
      window.clearTimeout(freezeTid.current);
      freezeTid.current = window.setTimeout(() => setFreezeOn(false), 1750);
      const audio = new Audio("/flip7-freeze.mp3?v=bing");
      audio.volume = 0.85;
      void audio.play().catch(() => {});
      later(1750, () => setFx(null));
    } else if (burst.kind === "flip7") {
      setFx({ id, boom: false, spin: false });
      later(1600, () => setFx(null));
    } else {
      setFx(null);
    }
  }, [burst?.id, burst?.kind, gameOver]);

  useEffect(() => () => window.clearTimeout(freezeTid.current), []);

  const freezeFx = Boolean(!gameOver && freezeOn);
  const liveFx =
    viewBurst && (!fx || fx.id !== viewBurst.id)
      ? viewBurst.kind === "bust"
        ? { id: viewBurst.id, boom: false, spin: false, hold: true }
        : viewBurst.kind === "save"
          ? { id: viewBurst.id, boom: true, spin: false }
          : { id: viewBurst.id, boom: false, spin: false }
      : fx;
  const flip7Fx = Boolean(!gameOver && viewBurst?.kind === "flip7" && liveFx?.id === viewBurst.id);
  const leadId = state && !waiting
    ? [...state.players].sort((a, b) => liveTotal(b) - liveTotal(a) || a.name.localeCompare(b.name))[0]?.id ?? null
    : null;

  const actLock = useRef("");
  useEffect(() => {
    actLock.current = "";
  }, [state?.round, state?.turn, state?.phase, state?.ply]);

  useEffect(() => {
    if (!practice || !local || local.phase === "over" || local.phase === "lobby") return;
    let stop = false;
    const hold =
      local.phase === "roundEnd"
        ? local.burst?.kind === "bust"
          ? 1700
          : local.burst?.kind === "freeze" || local.burst?.kind === "flip7"
            ? 1650
            : 700
        : 0;
    const actor = currentFlip(local);
    const forced = local.phase === "action" && actor.pendingFlip3 > 0;
    if (local.phase !== "roundEnd" && actor.human && !forced) return;
    void (async () => {
      await wait(
        local.phase === "roundEnd"
          ? hold
          : local.burst?.kind === "save"
            ? 1550
            : local.burst?.kind === "freeze" || local.burst?.kind === "flip7"
              ? 1650
              : local.burst?.kind === "bust"
                ? 1700
                : CPU_THINK_MS,
      );
      if (stop) return;
      setLocal((s) => {
        if (!s || s.phase === "lobby" || s.phase === "over") return s;
        if (s.phase === "roundEnd") return applyFlipAction(s, currentFlip(s).id, { type: "continue" });
        const cur = currentFlip(s);
        if (s.phase === "target") {
          if (cur.human) return s;
          return applyFlipAction(s, cur.id, { type: "target", targetId: aiTarget(s) });
        }
        if (cur.pendingFlip3 > 0) return applyFlipAction(s, cur.id, { type: "hit" });
        if (cur.human) return s;
        return applyFlipAction(s, cur.id, { type: aiDecide(s) });
      });
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  function act(action: FlipAction) {
    const stamped: FlipAction = {
      ...action,
      actionId: uid("act"),
      atRound: state?.round,
      atTurn: state?.turn,
      atPhase: state?.phase,
      atPly: state?.ply ?? 0,
    };
    if (action.type === "hit" || action.type === "stay" || action.type === "target") {
      const key = `${stamped.atRound}|${stamped.atTurn}|${stamped.atPhase}|${stamped.atPly}|${action.type}|${
        action.type === "target" ? action.targetId : ""
      }`;
      if (myTurn && actLock.current === key) return;
      if (myTurn) actLock.current = key;
    }
    if (room) {
      void lobby.sendAction(stamped).catch(() => {
        actLock.current = "";
      });
      return;
    }
    setLocal((s) => {
      if (!s || !me) return s;
      // Always the seated human. Using whoever the turn just moved to dealt a second card
      // and wiped the bust / Flip 7 the first click had already earned.
      return applyFlipAction(s, me.id, stamped);
    });
  }

  const playing = Boolean(state && me && !waiting);
  const multi = Boolean(playing && !useRing && playerN > 2);
  const solo = Boolean(playing && playerN === 1);
  const cardScale = useRing ? Math.max(0.5, Math.min(0.95, 1.15 - 0.04 * playerN)) : 1;
  const ready = Boolean(playing && state && me && (useRing ? ring : seated));

  const statusText = (() => {
    if (!state || !me) return "";
    if (state.phase === "roundEnd") {
      if (flip7Fx || state.burst?.kind === "flip7") return "Flip 7! +15";
      if (state.burst?.kind === "bust") return "Bust.";
      if (freezeFx || state.burst?.kind === "freeze") return "Frozen!";
      return "Round settled.";
    }
    if (state.phase === "over") {
      return (
        forfeitText(state) ||
        (state.winnerId
          ? `${state.players.find((p) => p.id === state.winnerId)?.name ?? ""} wins`
          : state.log.at(-1)?.text || "Game over")
      );
    }
    if (freezeFx) return "Frozen!";
    if (flip7Fx) return "Flip 7! +15";
    if (savePlaying) return "Second Chance!";
    if (state.phase === "target") {
      return myTurn
        ? `Choose who gets ${state.pendingAction === "freeze" ? "Freeze (they bank this round now)" : "Flip Three (they flip three cards at once)"} — you may pick yourself.`
        : cur?.name
          ? `${cur.name} is choosing who receives the action, including themselves.`
          : "Choosing a target.";
    }
    if (cur && cur.pendingFlip3 > 0 && state.phase === "action") {
      const n = cur.pendingFlip3;
      return myTurn
        ? `Flip Three is running: ${n} card${n === 1 ? "" : "s"} still to flip. A duplicate busts unless Second Chance saves you.`
        : `${cur.name} still has ${n} Flip Three card${n === 1 ? "" : "s"} to reveal.`;
    }
    if (myTurn) {
      return playerN === 1
        ? "Hit to flip one card into your area, or Stay to bank this round. A duplicate number busts. Seven different numbers is Flip 7 (+15, bank at once)."
        : "Hit to flip one card, then the next player goes. Stay banks this round so you cannot bust later. Duplicate number busts unless you hold Second Chance.";
    }
    return `Wait — ${cur?.name} is acting. Hit flips a card; Stay banks the round.`;
  })();

  const centerWell = state && me ? (
    <div className="center-well">
      <div className="flip-center-row">
        <DeckStack count={state.deck.length} />
        <div className="status-line">
          {state.players
            .filter((p) => p.status === "left")
            .map((p) => `${p.name} left and loses.`)
            .join(" ")}
          {state.players.some((p) => p.status === "left") ? " " : ""}
          {statusText}
        </div>
      </div>
      <div className="target-slot">
        {myTurn && state.phase === "target" && !savePlaying
          ? activePlayers(state).map((p) => (
              <button key={p.id} className={mark(teaching, lesson?.aim, `target-${p.id}`, "btn")} type="button" onClick={() => act({ type: "target", targetId: p.id })}>
                {p.id === me.id ? `Use on yourself` : `Use on ${p.name}`}
              </button>
            ))
          : null}
      </div>
    </div>
  ) : null;

  const youSeat = me ? (
    <div className="seat seat-you">
      <FlipSeat
        player={me}
        className="seat-you-inner"
        turn={myTurn}
        lead={leadId === me.id}
        burst={viewBurst}
        fx={liveFx}
        mine
      />
      <div className="row-actions">
        <button
          className={mark(teaching, lesson?.aim, "hit", "btn btn-go")}
          type="button"
          disabled={!myTurn || state?.phase !== "action" || savePlaying || me.pendingFlip3 > 0}
          onClick={() => act({ type: "hit" })}
        >
          HIT
        </button>
        <button
          className={mark(teaching, lesson?.aim, "stay", "btn btn-gold")}
          type="button"
          disabled={!myTurn || state?.phase !== "action" || savePlaying || me.pendingFlip3 > 0}
          onClick={() => act({ type: "stay" })}
        >
          STAY
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">02 / FLIP7 · 2+</p>
          <h1>Flip 7</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="flip7" />
          {solo && state?.record ? (
            <ClickPop label="Record">
              <SoloRecord record={state.record} />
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
        <div
          className={`table table-flip ${multi ? "flip-multi" : ""} ${solo ? "flip-solo" : ""} ${useRing ? "flip-ring" : ""}`}
          style={useRing ? ({ ["--flip-card-scale"]: String(cardScale) } as CSSProperties) : undefined}
        >
          {!ready || !state || !me ? (
            <>
              <LobbyDecor game="flip7" />
              <div className="coda-deal">
                <p className="kicker">{waiting ? "TABLE" : "FLIP 7"}</p>
                <h2>{waiting ? `Table ${state?.players.length ?? 0}` : "First to 200"}</h2>
                <p>
                  {waiting
                    ? "Open a table, add CPUs or invite people, then everyone Ready with 2 or more. No fixed seat count."
                    : "Practice solo or vs CPU, or open a table. Hit or stay — Freeze and Flip Three can target anyone."}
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
                <MixedCpuBar
                  game="flip7"
                  onSolo={() => setLocal(startFlip7Solo())}
                  onPractice={(cpus) => setLocal(startFlip7(cpus + 1))}
                />
                <div className="row-actions" style={{ justifyContent: "center" }}>
                  <TableReadyControls
                    waiting={waiting}
                    game="flip7"
                    players={state?.players ?? []}
                    youId={youId}
                    readyIds={(state as { readyIds?: string[] } | null)?.readyIds}
                    matched={(state as { matched?: boolean } | null)?.matched}
                    onReady={() => act({ type: "ready" })}
                  />
                </div>
              </div>
            </>
          ) : useRing && ring ? (
            <>
              {freezeFx ? <FreezeSplash /> : null}
              {flip7Fx ? (
                <div className="flip7-overlay" aria-live="polite">
                  <b>FLIP 7</b>
                  <span>+15</span>
                </div>
              ) : null}
              <div className="flip-ring-arena">
                {centerWell}
                {ring.map(({ player, xPct, yPct }) => (
                  <div
                    key={player.id}
                    className="seat-ring-slot"
                    style={{ ["--x"]: `${xPct}%`, ["--y"]: `${yPct}%` } as CSSProperties}
                  >
                    <FlipSeat
                      player={player}
                      className="seat-ring"
                      turn={cur?.id === player.id}
                      lead={leadId === player.id}
                      burst={viewBurst}
                      fx={liveFx}
                    />
                  </div>
                ))}
              </div>
              {youSeat}
            </>
          ) : seated ? (
            <>
              {freezeFx ? <FreezeSplash /> : null}
              {flip7Fx ? (
                <div className="flip7-overlay" aria-live="polite">
                  <b>FLIP 7</b>
                  <span>+15</span>
                </div>
              ) : null}
              {seated.extras.length ? (
                <div className="flip-extras" aria-label="Other players">
                  {seated.extras.map((p) => (
                    <span key={p.id} className={`${cur?.id === p.id ? "on" : ""}${leadId === p.id ? " lead" : ""}`}>
                      <SeatTalk playerId={p.id} name={p.name}>
                        {p.total}
                      </SeatTalk>
                    </span>
                  ))}
                </div>
              ) : null}
              {seated.partner ? (
                <FlipSeat
                  player={seated.partner}
                  className="seat-partner"
                  turn={cur?.id === seated.partner.id}
                  lead={leadId === seated.partner.id}
                  burst={viewBurst}
                  fx={liveFx}
                />
              ) : null}
              {seated.rival ? (
                <FlipSeat
                  player={seated.rival}
                  className="seat-rival"
                  turn={cur?.id === seated.rival.id}
                  lead={leadId === seated.rival.id}
                  burst={viewBurst}
                  fx={liveFx}
                />
              ) : null}
              {seated.left ? (
                <FlipSeat
                  player={seated.left}
                  className="seat-left"
                  vertical
                  turn={cur?.id === seated.left.id}
                  lead={leadId === seated.left.id}
                  burst={viewBurst}
                  fx={liveFx}
                />
              ) : null}
              {centerWell}
              {seated.right ? (
                <FlipSeat
                  player={seated.right}
                  className="seat-right"
                  vertical
                  turn={cur?.id === seated.right.id}
                  lead={leadId === seated.right.id}
                  burst={viewBurst}
                  fx={liveFx}
                />
              ) : null}
              {youSeat}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function drawText(draw: FlipDraw): string {
  const label = cardLabel(draw);
  if (draw.note === "saved") return `${label} saved at ${draw.at ?? 0}`;
  if (draw.note === "bust") return `${label} bust at ${draw.at ?? 0}`;
  if (draw.note === "discard") return `${label} out`;
  return label;
}

function bustAvg(sums: number[]): string {
  if (!sums.length) return "—";
  const avg = sums.reduce((sum, n) => sum + n, 0) / sums.length;
  return Number.isInteger(avg) ? String(avg) : avg.toFixed(1);
}

function chanceText(chance: number): string {
  const pct = chance * 100;
  if (pct >= 99.95) return "100%";
  if (pct <= 0.05) return "0%";
  const rounded = pct.toFixed(1);
  return `${rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded}%`;
}

function resultText(round: FlipRoundRecord): string {
  if (!round.result) return "drawing";
  if (round.result === "bust") return "Bust 0";
  if (round.result === "flip7") return `Flip 7 +${round.score ?? 0}`;
  if (round.result === "freeze") return `Freeze +${round.score ?? 0}`;
  return `Stay +${round.score ?? 0}`;
}

function SoloRecord({ record }: { record: FlipSoloRecord }) {
  const rounds = [...record.rounds].reverse();
  const pops = record.rounds.flatMap((round) => round.draws).filter((draw) => draw.note === "bust" || draw.note === "saved");
  const sums = pops.map((draw) => draw.at ?? 0);
  const done = record.rounds.filter((round) => round.result);
  const flips = done.filter((round) => round.result === "flip7").length;
  return (
    <aside className="side flip-record" aria-label="Solo record">
      <div>
        <h3>Record</h3>
        <p className="flip-record-avg">
          <b>{bustAvg(sums)}</b>
          <span>avg number sum at bust</span>
        </p>
        <p className="flip-record-avg">
          <b>{done.length ? chanceText(flips / done.length) : "—"}</b>
          <span>{done.length ? `flip 7 · ${flips} of ${done.length}` : "flip 7 rounds"}</span>
        </p>
        <p>{sums.length ? sums.join(" · ") : "No bust yet. A Second Chance save counts as one."}</p>
      </div>
      <div className="flip-record-rounds">
        {rounds.map((round) => {
          const numbers = round.draws.filter((draw) => draw.kind === "number");
          return (
            <div key={round.round} className={`flip-record-round${round.result ? "" : " is-live"}`}>
              <b>R{round.round}</b>
              <span>{numbers.length ? numbers.map(drawText).join(" · ") : "—"}</span>
              <em>{resultText(round)}</em>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function FreezeSplash() {
  return (
    <div className="flip-freeze-overlay" aria-live="polite">
      <span className="flip-freeze-ice" role="img" aria-label="Freeze" />
      <b>FREEZE</b>
    </div>
  );
}

function FlipBoom() {
  return (
    <div className="flip-boom" aria-hidden>
      <span className="flip-boom-spark" />
      <span className="flip-boom-spark" />
      <span className="flip-boom-spark" />
      <span className="flip-boom-spark" />
      <span className="flip-boom-spark" />
      <span className="flip-boom-spark" />
      <svg className="flip-boom-cloud" viewBox="0 0 240 240">
        <path
          fill="#1a120c"
          d="M118 18l18 38 42-20-8 44 46 6-38 28 34 36-48-4-10 46-30-38-40 28 8-48-46-8 42-26-28-42 48 10z"
        />
        <path
          fill="#ff7a18"
          d="M120 34l14 32 36-16-6 36 38 6-32 22 28 30-40-2-8 38-26-32-34 22 8-40-38-8 36-22-24-34 40 8z"
        />
        <path
          fill="#ffd23a"
          d="M122 52l10 26 28-12-4 28 30 4-26 18 22 24-32-2-6 30-20-26-26 16 6-32-30-6 28-18-18-28 32 6z"
        />
        <ellipse cx="86" cy="128" rx="34" ry="28" fill="#fff4c8" />
        <ellipse cx="154" cy="122" rx="30" ry="26" fill="#ffe9a0" />
        <ellipse cx="120" cy="150" rx="36" ry="24" fill="#f4d27a" />
        <ellipse cx="70" cy="96" rx="18" ry="14" fill="#2b2118" opacity="0.85" />
        <ellipse cx="176" cy="88" rx="16" ry="13" fill="#2b2118" opacity="0.8" />
        <text
          x="120"
          y="138"
          textAnchor="middle"
          fill="#1a120c"
          fontFamily="Nunito,Arial Black,sans-serif"
          fontWeight="900"
          fontSize="36"
          letterSpacing="2"
        >
          BOOM
        </text>
      </svg>
    </div>
  );
}
