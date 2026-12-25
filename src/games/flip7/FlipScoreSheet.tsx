import { useEffect, useState } from "react";

const STORE_KEY = "bytegame.flip7.soloScore";
const MAX_PLAYERS = 16;
const MAX_SCORE = 999;

type ScorePlayer = { id: string; name: string };

type ScoreSheet = {
  players: ScorePlayer[];
  /** One row per round. Each cell is the typed score, or "" if that round is still blank. */
  rounds: string[][];
};

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function blankRound(playerCount: number) {
  return Array.from({ length: playerCount }, () => "");
}

function emptySheet(): ScoreSheet {
  return {
    players: [
      { id: uid("p"), name: "Player 1" },
      { id: uid("p"), name: "Player 2" },
    ],
    rounds: [blankRound(2)],
  };
}

function cleanScore(raw: string) {
  const digits = raw.replace(/\D/g, "").slice(0, 3);
  if (!digits) return "";
  return String(Math.min(MAX_SCORE, Number(digits)));
}

function readSheet(): ScoreSheet {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptySheet();
    const parsed = JSON.parse(raw) as Partial<ScoreSheet>;
    const players = Array.isArray(parsed.players)
      ? parsed.players
          .filter((player): player is ScorePlayer => Boolean(player && typeof player.id === "string"))
          .slice(0, MAX_PLAYERS)
          .map((player, index) => ({
            id: player.id,
            name: typeof player.name === "string" && player.name.trim() ? player.name.slice(0, 24) : `Player ${index + 1}`,
          }))
      : [];
    if (!players.length) return emptySheet();
    const rounds = Array.isArray(parsed.rounds)
      ? parsed.rounds.map((row) =>
          players.map((_, index) => cleanScore(Array.isArray(row) ? String(row[index] ?? "") : "")),
        )
      : [];
    return { players, rounds: rounds.length ? rounds : [blankRound(players.length)] };
  } catch {
    return emptySheet();
  }
}

function playerTotal(sheet: ScoreSheet, index: number) {
  return sheet.rounds.reduce((sum, row) => sum + (row[index] ? Number(row[index]) : 0), 0);
}

export function FlipScoreSheet() {
  const [sheet, setSheet] = useState<ScoreSheet>(() => readSheet());

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(sheet));
    } catch {
      /* private mode */
    }
  }, [sheet]);

  function rename(index: number, name: string) {
    setSheet((current) => ({
      ...current,
      players: current.players.map((player, i) => (i === index ? { ...player, name: name.slice(0, 24) } : player)),
    }));
  }

  function setScore(round: number, player: number, value: string) {
    setSheet((current) => ({
      ...current,
      rounds: current.rounds.map((row, r) =>
        r === round ? row.map((cell, p) => (p === player ? cleanScore(value) : cell)) : row,
      ),
    }));
  }

  function addPlayer() {
    setSheet((current) => {
      if (current.players.length >= MAX_PLAYERS) return current;
      const next = current.players.length + 1;
      return {
        players: [...current.players, { id: uid("p"), name: `Player ${next}` }],
        rounds: current.rounds.map((row) => [...row, ""]),
      };
    });
  }

  function removePlayer(index: number) {
    setSheet((current) => {
      if (current.players.length <= 1) return current;
      return {
        players: current.players.filter((_, i) => i !== index),
        rounds: current.rounds.map((row) => row.filter((_, i) => i !== index)),
      };
    });
  }

  function addRound() {
    setSheet((current) => ({
      ...current,
      rounds: [...current.rounds, blankRound(current.players.length)],
    }));
  }

  function removeRound() {
    setSheet((current) => {
      if (current.rounds.length <= 1) return current;
      return { ...current, rounds: current.rounds.slice(0, -1) };
    });
  }

  const lead = Math.max(0, ...sheet.players.map((_, index) => playerTotal(sheet, index)));

  return (
    <aside className="side flip-score-sheet" aria-label="Score sheet">
      <div className="flip-score-head">
        <h3>Score sheet</h3>
        <p>Type each player’s score for every round. Totals add up as you go.</p>
      </div>
      <div className="flip-score-scroll">
        <table className="flip-score-table">
          <thead>
            <tr>
              <th scope="col">Round</th>
              {sheet.players.map((player, index) => (
                <th key={player.id} scope="col">
                  <div className="flip-score-player">
                    <input
                      value={player.name}
                      aria-label={`Player ${index + 1} name`}
                      onChange={(event) => rename(index, event.target.value)}
                    />
                    <button
                      type="button"
                      className="flip-score-remove"
                      aria-label={`Remove ${player.name || `player ${index + 1}`}`}
                      disabled={sheet.players.length <= 1}
                      onClick={() => removePlayer(index)}
                    >
                      ×
                    </button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rounds.map((row, round) => (
              <tr key={round}>
                <th scope="row">R{round + 1}</th>
                {row.map((cell, player) => (
                  <td key={sheet.players[player]?.id ?? player}>
                    <input
                      inputMode="numeric"
                      value={cell}
                      aria-label={`${sheet.players[player]?.name || `Player ${player + 1}`} round ${round + 1} score`}
                      onChange={(event) => setScore(round, player, event.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              {sheet.players.map((player, index) => {
                const total = playerTotal(sheet, index);
                return (
                  <td key={player.id} className={total > 0 && total === lead ? "is-lead" : undefined}>
                    {total}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flip-score-actions">
        <button className="btn btn-ghost" type="button" onClick={addRound}>
          Add round
        </button>
        <button className="btn btn-ghost" type="button" disabled={sheet.rounds.length <= 1} onClick={removeRound}>
          Remove round
        </button>
        <button className="btn btn-ghost" type="button" disabled={sheet.players.length >= MAX_PLAYERS} onClick={addPlayer}>
          Add player
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => setSheet(emptySheet())}>
          Clear sheet
        </button>
      </div>
    </aside>
  );
}
