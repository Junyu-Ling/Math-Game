import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useLobby } from "../context/LobbyContext";
import { displayUsername, GAME_LABEL, tableMax } from "../lib/lobby";
import { Avatar } from "./Avatar";

export function InviteList({ game, meta }: { game: string; meta?: Record<string, unknown> }) {
  const { user } = useAuth();
  const { online, error, invite, room, store, inviteCooldownMs, spectate, queue } = useLobby();
  const view = room?.view as { phase?: string; street?: string } | undefined;
  const tableWait = Boolean(
    room &&
      ["coda", "uno", "flip7", "halli", "gomoku", "ecard", "bj", "m24", "holdem", "ttt", "c4", "snake", "cop"].includes(
        room.game,
      ) &&
      (view?.phase === "lobby" || view?.street === "lobby"),
  );
  const host = Boolean(user && room?.seats?.[0] === user.id);
  const seated = new Set(room?.seats || []);
  const max = tableMax(game);
  const canInviteMore = !queue && (!room || (tableWait && host && seated.size < max));

  if (!user) {
    return (
      <div className="invite-dock">
        <Link className="btn" to="/login">
          Log in to invite
        </Link>
      </div>
    );
  }

  return (
    <div className="invite-dock">
      {error ? <p className="msg err">{error}</p> : null}
      {store === "memory" ? (
        <p>Lobby is in-memory. Set REDIS_URL in production so accounts can see each other.</p>
      ) : null}
      {game === "coda" ? <p>Da Vinci Code is 2–4. Mix humans and CPUs, everyone picks black/white, then ready. 4 players start with 3 tiles.</p> : null}
      {game === "uno" ? <p>UNO is 2–4. Open a table, add CPUs or invite, then the host starts at 2+.</p> : null}
      {/* Deferred — Flying Chess */}
      {/* {game === "ludo" ? <p>Flying Chess is 2–4. Open a table, add CPUs or invite, then the host starts. Roll 6 to take off.</p> : null} */}
      {game === "flip7" ? <p>Flip 7 has no fixed seat count. Add CPUs or invite, then start with 2+.</p> : null}
      {game === "halli" ? <p>Halli Galli is 2–4. Open a table, add CPUs or invite, then start. Ring on five.</p> : null}
      {game === "ecard" ? (
        <p>E-Card is heads-up. Open a table, add a CPU or invite one friend, then start. Emperor beats Citizen +1 and returns. Slave beats Emperor +5.</p>
      ) : null}
      {game === "gomoku" ? (
        <p>Gomoku is heads-up. Open a table, add a CPU or invite one friend, then start. Nigiri: set white stones, guess odd or even, then pick black or white.</p>
      ) : null}
      {game === "ttt" ? (
        <p>Tic-tac-toe is heads-up. After six marks the oldest leaves. Open a table, add a CPU or invite one friend, then start.</p>
      ) : null}
      {game === "c4" ? (
        <p>Connect Four is heads-up. Open a table, add a CPU or invite one friend, then start. Drop into a column; four in a row wins.</p>
      ) : null}
      {game === "cop" ? (
        <p>Cop &amp; Thief is 2–4. Open a table, add CPUs or invite, then everyone Ready. Type the word on a thief. First correct catch takes it.</p>
      ) : null}
      {game === "snake" ? (
        <p>Snake is a shared world — no invites. Open /play/snake while signed in to join everyone else on the twisting map.</p>
      ) : null}
      {/* Deferred — Werewolf */}
      {game === "bj" ? (
        <p>Blackjack is heads-up. Open a table, add a CPU or invite one friend, then start.</p>
      ) : null}
      {game === "m24" ? (
        <p>Make 24 is heads-up. Open a table, add a CPU or invite one friend, then start. First to 3 points.</p>
      ) : null}
      {game === "holdem" ? (
        <p>Limit Hold’em is heads-up. Open a table, add a CPU or invite one friend, then start. Blinds 5 / 10. Each bet or raise is a fixed 10, then 20 on the turn and river.</p>
      ) : null}
      {tableWait ? <p>Seated {seated.size}{max < 16 ? `/${max}` : ""}.</p> : null}
      {online.length === 0 ? (
        <p>No other accounts yet. Anyone who registers or logs in will appear here, even when they are offline.</p>
      ) : (
        online
          .filter((p) => !/^(player|reconnect|reconnecting|you|cpu|bot)$/i.test(displayUsername(p).trim()))
          .map((p) => {
          const live = p.online === true;
          const inGame = live && Boolean(p.roomId);
          const matching = live && Boolean(p.matching);
          const coolMs = inviteCooldownMs(p.id);
          const cooling = coolMs > 0;
          const waitSec = Math.ceil(coolMs / 1000);
          const status = !live ? "Offline" : inGame ? "In game" : matching ? "Matching" : "Online";
          const statusClass = !live ? "off" : inGame || matching ? "busy" : "on";
          return (
          <div key={p.id} className="person-row">
            <Avatar src={p.avatar} name={displayUsername(p)} />
            <span className="person-name">
              {displayUsername(p)}
              <em className={`presence ${statusClass}`}>{status}</em>
            </span>
            {inGame ? (
              <button
                className="btn"
                type="button"
                onClick={() => void spectate(p.id).catch((ex: Error) => alert(ex.message))}
              >
                Watch
              </button>
            ) : (
              <button
                className="btn"
                type="button"
                disabled={!canInviteMore || cooling || !live || matching || seated.has(p.id)}
                onClick={() => void invite(p.id, game, meta).catch((ex) => alert(ex.message))}
              >
                {!live ? "Offline" : matching ? "Matching" : cooling ? `Invite (${waitSec})` : "Invite"}
              </button>
            )}
          </div>
          );
        })
      )}
    </div>
  );
}

export function InvitePanel({ game, meta }: { game: string; meta?: Record<string, unknown> }) {
  const { user } = useAuth();
  const { invites, room, respond, leave, queue } = useLobby();
  const incoming = invites.filter((i) => i.toId === user?.id);
  const outgoing = invites.filter((i) => i.fromId === user?.id);

  return (
    <aside className="side" id="invite-panel">
      <div>
        <h3>Players</h3>
        <InviteList game={game} meta={meta} />
      </div>
      {incoming.length > 0 ? (
        <div>
          <h3>Incoming</h3>
          {incoming.map((i) => (
            <div key={i.id} className="person-row" style={{ marginBottom: 8 }}>
              <Avatar src={i.fromAvatar} name={i.fromName} />
              <span className="person-name">
                {i.fromName} · {GAME_LABEL[i.game] || i.game}
              </span>
              <button className="btn" type="button" disabled={Boolean(queue)} onClick={() => void respond(i.id, true)}>
                {queue ? "Matching" : "Accept"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => void respond(i.id, false)}>
                Decline
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {outgoing.length > 0 ? (
        <div>
          <h3>Sent</h3>
          {outgoing.map((i) => (
            <div key={i.id} className="person-row">
              <Avatar src={i.toAvatar} name={i.toName} />
              <p>
                Waiting for {i.toName} · {GAME_LABEL[i.game] || i.game}
              </p>
            </div>
          ))}
        </div>
      ) : null}
      {room ? (
        <div className="row-actions">
          <button className="btn btn-ghost" type="button" onClick={() => void leave()}>
            Leave table
          </button>
        </div>
      ) : null}
    </aside>
  );
}
