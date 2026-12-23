import { useEffect, useId, useState } from "react";
import {
  applyUnoAction,
  aiUno,
  canPlay,
  currentUno,
  legalCards,
  needsUnoCall,
  startUnoPractice,
  topCard,
  type UnoAction,
  type UnoColor,
  type UnoPlayer,
  type UnoState,
} from "./engine";
import { DeckStack, UnoColorPick, UnoFace } from "../../components/PlayingCard";
import { FitCards, SideCard } from "../../components/FitCards";
import { RulesButton } from "../../components/GameRules";
import { lessonUno } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { LobbyDecor } from "../../components/LobbyDecor";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { forfeitText } from "../../lib/forfeit";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";

function aroundYou<T extends { id: string }>(players: T[], youId: string) {
  const i = Math.max(0, players.findIndex((p) => String(p.id) === youId));
  const n = players.length;
  const at = (d: number) => players[(i + d) % n] ?? null;
  if (n <= 2) return { rival: at(1), left: null as T | null, right: null as T | null, partner: null as T | null };
  if (n === 3) return { rival: null as T | null, left: at(1), partner: null as T | null, right: at(2) };
  return { rival: null as T | null, left: at(1), partner: at(2), right: at(3) };
}

function UnoShoutButton({
  rung,
  armed,
  mine,
  onRing,
}: {
  rung: boolean;
  armed: boolean;
  mine: boolean;
  onRing?: () => void;
}) {
  if (!mine) return null;
  return (
    <button
      className={`uno-shout ${rung ? "rung" : ""} ${armed ? "armed" : ""}`}
      type="button"
      disabled={rung || !armed}
      onClick={onRing}
      aria-label={rung ? "UNO called" : "Call UNO"}
    >
      <svg viewBox="0 0 140 212" className="card-svg uno-svg" aria-hidden>
        <rect x="1.5" y="1.5" width="137" height="209" rx="16" fill="#171717" stroke="#0c0c0c" strokeWidth="3" />
        <g transform="rotate(-26 70 106)">
          <ellipse className="uno-shout-mark" cx="70" cy="106" rx="50" ry="70" fill="#111" stroke="#E8C45A" strokeWidth="5" />
          <text x="70" y="116" textAnchor="middle" fill="#fff" fontFamily="Nunito,Arial Black,sans-serif" fontWeight="900" fontSize="26" letterSpacing="1">
            UNO
          </text>
        </g>
      </svg>
    </button>
  );
}

function UnoSeat({
  player,
  className,
  hidden,
  turn,
  mine,
  vertical,
  playable,
  onPlay,
  onRing,
  hotId,
}: {
  player: UnoPlayer;
  className: string;
  hidden: boolean;
  turn: boolean;
  mine: boolean;
  vertical?: boolean;
  playable?: (id: string) => boolean;
  onPlay?: (id: string) => void;
  onRing?: () => void;
  hotId?: string | null;
}) {
  const armed = needsUnoCall(player);
  return (
    <div className={`seat ${className}${vertical ? " seat-side" : ""}${turn ? " is-turn" : ""}`}>
      <div className="seat-label">
        <SeatTalk playerId={player.id} name={player.name}>
          <span>
            {player.out ? "LEFT" : `${player.hand.length} cards`}{!player.out && turn ? " · TURN" : ""}
            {player.calledUno ? " · UNO" : ""}
          </span>
        </SeatTalk>
      </div>
      <div className={`uno-seat-row ${vertical ? "is-vertical" : ""}`}>
        <UnoShoutButton rung={player.calledUno} armed={armed} mine={mine} onRing={onRing} />
        <FitCards vertical={vertical}>
          {player.hand.map((c) => {
            const face = (
              <UnoFace
                key={c.id}
                card={hidden ? { ...c, hidden: true } : c}
                playable={Boolean(mine && playable?.(c.id))}
                onClick={mine && onPlay ? () => onPlay(c.id) : undefined}
              />
            );
            const marked = hotId === c.id ? <span className="coach-hot">{face}</span> : face;
            return vertical ? <SideCard key={c.id}>{marked}</SideCard> : marked;
          })}
        </FitCards>
      </div>
    </div>
  );
}

const DIR_INK: Record<UnoColor, { light: string; mid: string; deep: string }> = {
  red: { light: "#ff6b6b", mid: "#e23b3b", deep: "#c81818" },
  yellow: { light: "#ffe066", mid: "#f0c12e", deep: "#c49000" },
  green: { light: "#5dff88", mid: "#18e85a", deep: "#12c94c" },
  blue: { light: "#6aa8ff", mid: "#2a6fd6", deep: "#1848b0" },
};

function dirArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number, clockwise: boolean) {
  const rad = (d: number) => ((d - 90) * Math.PI) / 180;
  // Travel along the short arc in the play direction.
  const from = clockwise ? startDeg : endDeg;
  const to = clockwise ? endDeg : startDeg;
  const x1 = cx + r * Math.cos(rad(from));
  const y1 = cy + r * Math.sin(rad(from));
  const x2 = cx + r * Math.cos(rad(to));
  const y2 = cy + r * Math.sin(rad(to));
  const sweep = clockwise ? 1 : 0;
  return {
    d: `M${x1.toFixed(1)} ${y1.toFixed(1)}A${r} ${r} 0 0 ${sweep} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    // Tangent at tip: +90° for CW, -90° for CCW so the arrowhead points along travel.
    head: (() => {
      const t = rad(to + (clockwise ? 90 : -90));
      const nx = Math.cos(t);
      const ny = Math.sin(t);
      const px = -ny;
      const py = nx;
      const len = 16;
      const w = 11;
      const bx = x2 - nx * len;
      const by = y2 - ny * len;
      return `M${x2.toFixed(1)} ${y2.toFixed(1)}L${(bx + px * w).toFixed(1)} ${(by + py * w).toFixed(1)}L${(bx - px * w).toFixed(1)} ${(by - py * w).toFixed(1)}Z`;
    })(),
  };
}

function DirMark({ dir, color }: { dir: 1 | -1; color: UnoColor }) {
  // dir 1 seats left → counterclockwise on the table; dir -1 → clockwise.
  const clockwise = dir === -1;
  const ink = DIR_INK[color] ?? DIR_INK.green;
  const gradId = `unoRefresh-${useId().replace(/:/g, "")}`;
  const a = dirArc(60, 60, 44, 5, 80, clockwise);
  const b = dirArc(60, 60, 44, 185, 260, clockwise);
  return (
    <div
      className={`uno-dir-ring ${clockwise ? "cw" : "ccw"} color-${color}`}
      aria-label={clockwise ? "Clockwise" : "Counterclockwise"}
    >
      <svg viewBox="0 0 120 120" aria-hidden>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={ink.light} />
            <stop offset="100%" stopColor={ink.deep} />
          </linearGradient>
        </defs>
        <path d={a.d} fill="none" stroke={`url(#${gradId})`} strokeWidth="12" strokeLinecap="round" />
        <path d={a.head} fill={ink.mid} />
        <path d={b.d} fill="none" stroke={`url(#${gradId})`} strokeWidth="12" strokeLinecap="round" />
        <path d={b.head} fill={ink.mid} />
      </svg>
    </div>
  );
}

export function UnoPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "uno" ? lobby.room : null;
  const [local, setLocal] = useState<UnoState | null>(null);
  const [plusFx, setPlusFx] = useState<{ n: number; key: string } | null>(null);
  const held = (!room && lobby.settlement?.game === "uno" ? lobby.settlement.view : null) as UnoState | null;
  const state = (room?.view as UnoState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  usePracticeAbandon("uno", practice ? local : null);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const waiting = Boolean(state && state.phase === "lobby");
  const me = state ? state.players.find((p) => String(p.id) === youId) ?? (waiting ? state.players[0] : currentUno(state)) : null;
  const cur = state && state.phase !== "lobby" ? currentUno(state) : null;
  const myTurn = Boolean(state && me && cur?.id === me.id && state.phase !== "over" && state.phase !== "lobby");
  const seated = state && me ? aroundYou(state.players, me.id) : null;
  const top = state ? topCard(state) : undefined;
  const shoutArmed = Boolean(me && state && state.phase === "play" && needsUnoCall(me));
  const drewPlayable = Boolean(myTurn && state?.phase === "play" && state.justDrawnId);
  const canDraw = Boolean(myTurn && state?.phase === "play" && !state.justDrawnId);
  const teaching = useRule().game === "uno";
  const lesson = teaching ? lessonUno(state) : null;
  useRuleLesson("uno", lesson);
  useRulePractice("uno", Boolean(room), () => setLocal(startUnoPractice()));
  const hotCard = lesson?.aim?.startsWith("card-") ? lesson.aim.slice(5) : null;

  useEffect(() => {
    if (room) setLocal(null);
  }, [room]);

  useEffect(() => {
    const burst = state?.drawBurst;
    if (!burst) return;
    setPlusFx({ n: burst.n, key: burst.key });
    const t = window.setTimeout(() => setPlusFx((cur) => (cur?.key === burst.key ? null : cur)), 1400);
    return () => window.clearTimeout(t);
  }, [state?.drawBurst?.key, state?.drawBurst?.n]);

  useEffect(() => {
    if (!practice || !local || local.phase === "over" || local.phase === "lobby") return;
    const actor = currentUno(local);
    if (actor.human) return;
    let stop = false;
    void (async () => {
      await wait(CPU_THINK_MS);
      if (stop) return;
      setLocal((s) => {
        if (!s || currentUno(s).human) return s;
        return applyUnoAction(s, currentUno(s).id, aiUno(s));
      });
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  function act(action: UnoAction) {
    if (room) {
      void lobby.sendAction(action);
      return;
    }
    setLocal((s) => {
      if (!s || !me) return s;
      return applyUnoAction(s, me.id, action);
    });
  }

  const playing = Boolean(state && me && !waiting && state.players.length >= 2);
  const multi = Boolean(playing && state && state.players.length > 2);

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">06 / UNO · 2–4</p>
          <h1>UNO</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="uno" />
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
        <div className={`table table-uno ${multi ? "uno-multi" : ""}${state?.color ? ` color-${state.color}` : ""}`}>
          {!playing || !state || !me || !seated ? (
            <>
            <LobbyDecor game="uno" />
            <div className="coda-deal">
              <p className="kicker">{waiting ? "TABLE" : "UNO"}</p>
              <h2>{waiting ? `Table ${state?.players.length ?? 0}` : "Empty your hand"}</h2>
              <p>
                {waiting
                  ? "Open a table, add CPUs or invite, then everyone Ready with 2–4. No need to pick a seat count first."
                  : "Practice vs CPU, or open a table. Match color, number, or action. Tap UNO before one card."}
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
              <MixedCpuBar game="uno" onPractice={(cpus) => setLocal(startUnoPractice(cpus + 1))} />
              <div className="row-actions" style={{ justifyContent: "center" }}>
                <TableReadyControls
                  waiting={waiting}
                  game="uno"
                  players={state?.players ?? []}
                  youId={youId}
                  readyIds={(state as { readyIds?: string[] } | null)?.readyIds}
                  matched={(state as { matched?: boolean } | null)?.matched}
                  onReady={() => act({ type: "ready" })}
                />
              </div>
            </div>
            </>
          ) : (
            <>
              {seated.partner ? (
                <UnoSeat
                  player={seated.partner}
                  className="seat-partner"
                  hidden={!seated.partner.out}
                  turn={cur?.id === seated.partner.id}
                  mine={false}
                />
              ) : null}
              {seated.rival ? (
                <UnoSeat
                  player={seated.rival}
                  className="seat-rival"
                  hidden={!seated.rival.out}
                  turn={cur?.id === seated.rival.id}
                  mine={false}
                />
              ) : null}
              {seated.left ? (
                <UnoSeat
                  player={seated.left}
                  className="seat-left"
                  hidden={!seated.left.out}
                  vertical
                  turn={cur?.id === seated.left.id}
                  mine={false}
                />
              ) : null}
              <div className="center-well">
                <div className="center-cards">
                  <DirMark dir={state.dir} color={state.color} />
                  <span className={mark(teaching, lesson?.aim, "draw", "")}>
                    <DeckStack
                      count={state.deck.length}
                      label="Draw"
                      onClick={canDraw ? () => act({ type: "draw" }) : undefined}
                      disabled={!canDraw}
                    />
                  </span>
                  {top ? <UnoFace card={top} /> : <div className="card-ghost" aria-hidden />}
                </div>
                {state.pendingDraw > 0 ? <div className="uno-plus-flag">+{state.pendingDraw}</div> : null}
                {plusFx ? <div key={plusFx.key} className="uno-plus-burst">+{plusFx.n}</div> : null}
                <div className="uno-center-actions">
                  <div className={`uno-color-chip ${state.color}`}>{state.color.toUpperCase()}</div>
                  {drewPlayable ? (
                    <button className={mark(teaching, lesson?.aim, "keep", "btn btn-ghost")} type="button" onClick={() => act({ type: "keep" })}>
                      KEEP
                    </button>
                  ) : null}
                  {myTurn && state.phase === "color" ? (
                    <UnoColorPick hot={lesson?.aim?.startsWith("color-") ? lesson.aim.slice(6) : null} onPick={(color) => act({ type: "color", color })} />
                  ) : null}
                </div>
                <div className="status-line">
                  {state.phase === "over"
                    ? forfeitText(state) ||
                      (state.winnerId
                        ? `${state.players.find((p) => p.id === state.winnerId)?.name ?? ""} emptied their hand and wins.`
                        : state.log.at(-1)?.text || "Game over")
                    : state.pendingDraw > 0
                      ? state.stackKind === "wild4"
                        ? `Draw pile is +${state.pendingDraw}. You may stack another +4, or take the cards.`
                        : `Draw pile is +${state.pendingDraw}. Stack a +2 or +4 to pass it on, or take the cards.`
                      : shoutArmed && myTurn
                        ? drewPlayable
                          ? "You are about to have one card. Tap UNO first, then play the drawn card or keep it."
                          : "You are about to have one card. Tap UNO beside your hand, then play."
                        : drewPlayable
                          ? "You drew a card that fits. Play it now, or keep it and end your turn. You cannot draw again."
                          : myTurn
                            ? state.phase === "color"
                              ? "Wild is down. Pick the color everyone must match next."
                              : legalCards(state, me.id).length
                                ? "Your turn. Play a card that matches the color or the number/symbol on the discard."
                                : "No card matches. Draw one from the deck. If it fits you may play it or keep it."
                            : `Wait — ${cur?.name} is playing. Match color or number when it comes back to you.`}
                </div>
              </div>
              {seated.right ? (
                <UnoSeat
                  player={seated.right}
                  className="seat-right"
                  hidden={!seated.right.out}
                  vertical
                  turn={cur?.id === seated.right.id}
                  mine={false}
                />
              ) : null}
              <UnoSeat
                player={me}
                className="seat-you"
                hidden={false}
                turn={myTurn}
                mine
                playable={(id) => {
                  const card = me.hand.find((c) => c.id === id);
                  return Boolean(myTurn && state.phase === "play" && card && canPlay(state, card));
                }}
                onPlay={(cardId) => act({ type: "play", cardId })}
                onRing={() => act({ type: "uno" })}
                hotId={hotCard}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
