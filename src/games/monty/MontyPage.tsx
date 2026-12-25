import { useState } from "react";
import { RulesButton } from "../../components/GameRules";
import { GodPeek, useGod } from "../../components/GodPeek";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { decideMonty, doorLabel, pickDoor, startMonty, type Door, type MontyState } from "./engine";
import { lessonMonty } from "../../components/ruleLessons";

const DOORS: Door[] = [0, 1, 2];

function doorFace(state: MontyState, door: Door, god: boolean) {
  const revealed = god || state.phase === "over" || state.opened === door;
  if (!revealed) return "Closed";
  return door === state.prize ? "Prize" : "Empty";
}

export function MontyPage() {
  const god = useGod();
  const [state, setState] = useState<MontyState>(() => startMonty());
  const teaching = useRule().game === "monty";
  const lesson = teaching ? lessonMonty(state) : null;
  useRuleLesson("monty", lesson);
  useRulePractice("monty", false, () => setState((s) => startMonty(s)));

  return (
    <div className="page-wide">
      <div className="game-head">
        <div>
          <p className="kicker">14 / MONTY · Solo demo</p>
          <h1>Monty Hall</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="monty" />
          <button className="btn btn-ghost" type="button" onClick={() => setState((s) => startMonty(s))}>
            RESET
          </button>
        </div>
      </div>
      <div className="game-layout monty-layout">
        <div className="table table-monty">
          <div className="monty-doors">
            {DOORS.map((door) => {
              const picked = state.pick === door;
              const opened = state.opened === door || state.phase === "over";
              const face = doorFace(state, door, god);
              return (
                <button
                  key={door}
                  type="button"
                  className={`monty-door${picked ? " is-picked" : ""}${opened ? " is-open" : ""}${face === "Prize" ? " is-prize" : ""}`}
                  disabled={state.phase !== "pick"}
                  onClick={() => setState((s) => pickDoor(s, door))}
                >
                  <span className="monty-door-name">{doorLabel(door)}</span>
                  <span className="monty-door-face">{face}</span>
                  {picked ? <span className="monty-door-tag">Your pick</span> : null}
                </button>
              );
            })}
          </div>
          <p className="status-line">{state.message}</p>
          <GodPeek>{god ? `Prize is behind ${doorLabel(state.prize)}.` : null}</GodPeek>
          {state.phase === "offer" ? (
            <div className="row-actions monty-actions">
              <button className={mark(teaching, lesson?.aim, "stay", "btn")} type="button" onClick={() => setState((s) => decideMonty(s, true))}>
                Stay
              </button>
              <button className={mark(teaching, lesson?.aim, "switch", "btn btn-ghost")} type="button" onClick={() => setState((s) => decideMonty(s, false))}>
                Switch
              </button>
            </div>
          ) : null}
          {state.phase === "over" ? (
            <div className="row-actions monty-actions">
              <button className="btn" type="button" onClick={() => setState((s) => startMonty(s))}>
                Next round
              </button>
            </div>
          ) : null}
        </div>
        <aside className="side-stack monty-side">
          <h3>Hint</h3>
          <p>
            In the classic three-door problem, switching wins more often than staying. Switching wins with probability 2/3.
            Staying wins with probability 1/3.
          </p>
          <p>
            This table is stricter. If the first pick is empty, the round ends and you lose. Only a correct first pick opens
            one empty door and asks whether you stay or switch.
          </p>
          <p className="monty-score">
            Wins {state.wins} / {state.rounds}
          </p>
        </aside>
      </div>
    </div>
  );
}
