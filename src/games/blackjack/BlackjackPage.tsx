import { useEffect, useState } from "react";
import {
  aiBjAction,
  applyBjDuelAction,
  hardSoft,
  startBjPractice,
  type BjDuelAction,
  type BjDuelState,
} from "./engine";
import { PokerFace } from "../../components/PlayingCard";
import { LobbyDecor } from "../../components/LobbyDecor";
import { RulesButton } from "../../components/GameRules";
import { lessonBj } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { MixedCpuBar, seatTag, TableReadyControls } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { godReveal, useGod } from "../../components/GodPeek";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";

export function BlackjackPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const room = lobby.room?.game === "bj" ? lobby.room : null;
  const [local, setLocal] = useState<BjDuelState | null>(null);
  const held = (!room && lobby.settlement?.game === "bj" ? lobby.settlement.view : null) as BjDuelState | null;
  const state = (room?.view as BjDuelState | undefined) ?? held ?? local;
  const practice = Boolean(local && !room && !held);
  const godOn = useGod();
  const god = godReveal(godOn, practice, state as { god?: boolean } | null);
  usePracticeAbandon("bj", practice ? local : null);
  const youId = practice ? "you" : user?.id != null ? String(user.id) : undefined;
  const me = state?.players.find((p) => String(p.id) === youId);
  const rival = state?.players.find((p) => String(p.id) !== youId);
  const waiting = Boolean(state?.phase === "lobby");
  const myTurn = Boolean(state && me && state.players[state.turn]?.id === me.id && state.phase === "play");
  const teaching = useRule().game === "bj";
  const lesson = teaching ? lessonBj(state) : null;
  useRuleLesson("bj", lesson);
  useRulePractice("bj", Boolean(room), () => setLocal(startBjPractice(godOn)));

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
    if (!practice || !local || local.phase === "over") return;
    const actor = local.players[local.turn];
    if (!actor || actor.id === "you") return;
    let stop = false;
    void (async () => {
      await wait(CPU_THINK_MS);
      if (stop) return;
      setLocal((s) => (s && s.players[s.turn]?.id === "cpu" ? applyBjDuelAction(s, "cpu", aiBjAction(s)) : s));
    })();
    return () => {
      stop = true;
    };
  }, [practice, local]);

  function act(action: BjDuelAction) {
    if (room) {
      void lobby.sendAction(action);
      return;
    }
    setLocal((s) => (s ? applyBjDuelAction(s, "you", action) : s));
  }

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">03 / BJ21 · Duel</p>
          <h1>Blackjack</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="bj" />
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
        <div data-fit="fluid" className="table table-bj">
          {!state || !me || waiting ? (
            <>
              <LobbyDecor game="bj" />
              <div className="coda-deal">
                <p className="kicker">{waiting ? "TABLE" : "BLACKJACK"}</p>
                <h2>{waiting ? `Table ${state?.players.length ?? 0}/2` : "Closest without going over 21"}</h2>
                <p>
                  {waiting
                    ? "Add a CPU or invite one friend, then everyone Ready. Rival hole card stays hidden until they stand."
                    : "Practice vs CPU, or open a table to invite. Rival hole card stays hidden until they stand."}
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
                <MixedCpuBar game="bj" onPractice={() => setLocal(startBjPractice(godOn))} />
                <div className="row-actions" style={{ justifyContent: "center" }}>
                  <TableReadyControls
                    waiting={waiting}
                    game="bj"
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
            <>
              <div className="seat">
                <div className="seat-label">
                  <SeatTalk playerId={rival.id} name={rival.name}>
                    <span>
                  {(god || rival.stood || state.phase === "over") && !rival.cards.some((c) => c.hidden) ? hardSoft(rival.cards).total : "-"}
                  {state.players[state.turn]?.id === rival.id ? " · TURN" : ""}
                    </span>
                  </SeatTalk>
                </div>
                <div className="pcards">
                  {rival.cards.map((c, i) => (
                    <PokerFace
                      key={c.id}
                      card={(!god && !rival.stood && state.phase !== "over" && i > 0) || c.hidden ? { ...c, hidden: true } : c}
                    />
                  ))}
                </div>
              </div>
              <div className="center-well">
                <p className="status-line">{state.message}</p>
              </div>
              <div className="seat seat-you">
                <div className="seat-label">
                  <SeatTalk playerId={me.id} name={me.name}>
                    <span>
                  {hardSoft(me.cards).total}
                  {myTurn ? " · TURN" : ""}
                    </span>
                  </SeatTalk>
                </div>
                <div className="pcards">
                  {me.cards.map((c) => (
                    <PokerFace key={c.id} card={c} />
                  ))}
                </div>
                <div className="row-actions">
                  <button className={mark(teaching, lesson?.aim, "hit", "btn btn-go")} type="button" disabled={!myTurn} onClick={() => act({ type: "hit" })}>
                    HIT
                  </button>
                  <button className={mark(teaching, lesson?.aim, "stand", "btn btn-gold")} type="button" disabled={!myTurn} onClick={() => act({ type: "stand" })}>
                    STAND
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
