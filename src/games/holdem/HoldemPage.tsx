import { useEffect, useState } from "react";
import {
  applyHoldemAction,
  holdemBotAct,
  raiseBounds,
  startHoldemPractice,
  type HoldemAction,
  type HoldemState,
} from "./engine";
import { PokerFace } from "../../components/PlayingCard";
import { LobbyDecor } from "../../components/LobbyDecor";
import { RulesButton } from "../../components/GameRules";
import { lessonHoldem } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { godReveal, useGod } from "../../components/GodPeek";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";

export function HoldemPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "holdem" ? lobby.room : null;
  const [local, setLocal] = useState<HoldemState | null>(null);
  const held = (!room && lobby.settlement?.game === "holdem" ? lobby.settlement.view : null) as HoldemState | null;
  const state = (room?.view as HoldemState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  const godOn = useGod();
  const god = godReveal(godOn, practice, state as { god?: boolean } | null);
  usePracticeAbandon("holdem", practice ? local : null);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const me = state?.players.find((p) => String(p.id) === youId);
  const rival = state?.players.find((p) => String(p.id) !== youId);
  const waiting = Boolean(state?.street === "lobby");
  const myTurn = Boolean(
    state && me && state.players[state.turn]?.id === me.id && state.street !== "showdown" && state.street !== "over" && state.street !== "lobby",
  );
  const bounds = me && state ? raiseBounds(state, me.id) : null;
  const toCall = bounds?.toCall ?? 0;
  const raiseUnit = bounds?.unit ?? 10;
  const canFullRaise = Boolean(bounds?.canFullRaise);
  const openingBet = Boolean(state && state.currentBet === 0);
  const teaching = useRule().game === "holdem";
  const lesson = teaching ? lessonHoldem(state) : null;
  useRuleLesson("holdem", lesson);
  useRulePractice("holdem", Boolean(room), () => setLocal(startHoldemPractice(godOn)));

  useEffect(() => {
    if (room) setLocal(null);
  }, [room]);

  useEffect(() => {
    if (!practice) return;
    setLocal((s) => {
      if (!s) return s;
      const luckyIds = godOn ? ["you"] : [];
      const prev = s.luckyIds ?? [];
      if (prev.length === luckyIds.length && prev.every((id, i) => id === luckyIds[i])) return s;
      return { ...s, luckyIds };
    });
  }, [practice, godOn]);

  useEffect(() => {
    if (!practice || !local || local.street === "over") return;
    const actor = local.players[local.turn];
    if (local.street === "showdown") return;
    if (!actor || actor.id === "you") return;
    let stop = false;
    void (async () => {
      await wait(CPU_THINK_MS);
      if (stop) return;
      setLocal((s) => {
        if (!s || s.players[s.turn]?.id !== "cpu") return s;
        try {
          return applyHoldemAction(s, "cpu", holdemBotAct(s, "cpu"));
        } catch {
          try {
            return applyHoldemAction(s, "cpu", { type: "call" });
          } catch {
            try {
              return applyHoldemAction(s, "cpu", { type: "check" });
            } catch {
              return applyHoldemAction(s, "cpu", { type: "fold" });
            }
          }
        }
      });
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  function act(action: HoldemAction) {
    try {
      if (room) {
        void lobby.sendAction(action).catch((e) => alert(e instanceof Error ? e.message : e));
        return;
      }
      setLocal((s) => (s ? applyHoldemAction(s, "you", action) : s));
    } catch (e) {
      alert(e instanceof Error ? e.message : e);
    }
  }

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">05 / HOLD · Limit</p>
          <h1>Texas Hold’em</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="holdem" />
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
        <div data-fit="fluid" className="table table-holdem">
          {!state || !me || waiting ? (
            <>
              <LobbyDecor game="holdem" />
              <div className="coda-deal">
                <p className="kicker">{waiting ? "TABLE" : "HOLD’EM"}</p>
                <h2>{waiting ? `Table ${state?.players.length ?? 0}/2` : "Heads-up limit Hold’em"}</h2>
                <p>
                  {waiting
                    ? "Add a CPU or invite one friend, then everyone Ready. Blinds 5 / 10. Each bet or raise is a fixed 10, then 20 on the turn and river."
                    : "Limit. Each bet or raise adds a fixed amount: 10 before the flop and on the flop, 20 on the turn and river. All in is allowed if you have less."}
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
                <MixedCpuBar game="holdem" onPractice={() => setLocal(startHoldemPractice(godOn))} />
                <div className="row-actions" style={{ justifyContent: "center" }}>
                  <TableReadyControls
                    waiting={waiting}
                    game="holdem"
                    players={state?.players ?? []}
                    youId={youId}
                    readyIds={(state as { readyIds?: string[] } | null)?.readyIds}
                    matched={(state as { matched?: boolean } | null)?.matched}
                    onReady={() => act({ type: "ready" })}
                  />
                </div>
              </div>
            </>
          ) : !rival ? null : (
            <div className="holdem-felt">
              <section className="holdem-opp">
                <div className="pcards holdem-hole">
                  {rival.hole.map((c) => (
                    <PokerFace
                      key={c.id}
                      card={((!god && state.street !== "showdown" && state.street !== "over") || c.hidden) ? { ...c, hidden: true } : c}
                    />
                  ))}
                </div>
                <div className="holdem-meta">
                  <SeatTalk playerId={rival.id} name={rival.name}>
                    <span>
                      {rival.chips}
                      {rival.bet > 0 ? ` · in ${rival.bet}` : ""}
                      {rival.folded ? " · folded" : ""}
                      {state.players[state.turn]?.id === rival.id && state.street !== "over" && state.street !== "showdown" ? " · TURN" : ""}
                    </span>
                  </SeatTalk>
                </div>
              </section>
              <section className="holdem-board">
                <p className="holdem-board-label">Board</p>
                <div className="pcards community-slots">
                  {Array.from({ length: 5 }, (_, i) => {
                    const card = state.community[i];
                    return card ? <PokerFace key={card.id} card={card} /> : <div key={`slot-${i}`} className="card-ghost holdem-slot" aria-hidden />;
                  })}
                </div>
                <p className="holdem-pot">Pot {state.pot}</p>
                <p className="status-line">{state.message}</p>
                {state.street === "over" || state.street === "showdown" ? null : (
                  <p className="coach-line">
                    {!myTurn
                      ? "Wait for the other seat. Fold gives up the pot. Call matches the bet. Raise adds a fixed amount."
                      : toCall > 0
                        ? `Call ${toCall} to stay in. A raise adds a fixed ${raiseUnit}.`
                        : `Check for free, or bet a fixed ${raiseUnit}.`}
                  </p>
                )}
              </section>
              <section className="holdem-you">
                <div className="pcards holdem-hole">
                  {me.hole.map((c) => (
                    <PokerFace key={c.id} card={c} />
                  ))}
                </div>
                <div className="holdem-meta">
                  <SeatTalk playerId={me.id} name={me.name}>
                    <span>
                      {me.chips}
                      {me.bet > 0 ? ` · in ${me.bet}` : ""}
                      {myTurn ? " · TURN" : ""}
                    </span>
                  </SeatTalk>
                </div>
                {state.street === "over" ? (
                  <p className="result-note">One stack is gone, so the table is over.</p>
                ) : state.street === "showdown" ? (
                  <div className="row-actions">
                    <button className={mark(teaching, lesson?.aim, "next", "btn")} type="button" onClick={() => act({ type: "next" })}>
                      Next hand
                    </button>
                  </div>
                ) : (
                  <div className="row-actions">
                    <button className={mark(teaching, lesson?.aim, "fold", "btn btn-ghost")} type="button" disabled={!myTurn} onClick={() => act({ type: "fold" })}>
                      Fold
                    </button>
                    {toCall > 0 ? (
                      <button className={mark(teaching, lesson?.aim, "call", "btn")} type="button" disabled={!myTurn} onClick={() => act({ type: "call" })}>
                        Call {toCall}
                      </button>
                    ) : (
                      <button className={mark(teaching, lesson?.aim, "check", "btn")} type="button" disabled={!myTurn} onClick={() => act({ type: "check" })}>
                        Check
                      </button>
                    )}
                    {canFullRaise ? (
                      <button
                        className={mark(teaching, lesson?.aim, "raise", "btn")}
                        type="button"
                        disabled={!myTurn}
                        onClick={() => act({ type: "raise", amount: bounds?.minFull ?? raiseUnit })}
                      >
                        {openingBet ? `Bet ${raiseUnit}` : `Raise ${raiseUnit}`}
                      </button>
                    ) : null}
                    <button className={mark(teaching, lesson?.aim, "allin", "btn btn-ghost")} type="button" disabled={!myTurn || me.chips <= 0} onClick={() => act({ type: "allin" })}>
                      All in
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
