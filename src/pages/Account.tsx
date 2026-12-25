import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useLobby } from "../context/LobbyContext";
import type { User } from "../lib/api";
import { GAME_LABEL, lobbyApi, matchResult, STAT_GAMES, tallyStats, winRatePct, type GameStat, type HistoryRow } from "../lib/lobby";
import { cancelQueuedRecording, queueRecording } from "../lib/recording";
import { Avatar } from "../components/Avatar";
import { GodSwitch } from "../components/GodSwitch";
import { isAdminUser } from "../lib/admin";

type Tab = "profile" | "rates" | "records";

function emptyStat(): GameStat {
  return { played: 0, wins: 0, draws: 0 };
}

function careerStat(stats: Record<string, GameStat>): GameStat {
  return STAT_GAMES.reduce((acc, game) => {
    const row = stats[game] || emptyStat();
    acc.played += row.played;
    acc.wins += row.wins;
    acc.draws += row.draws;
    return acc;
  }, emptyStat());
}
type Gender = NonNullable<User["gender"]> | "";

function readPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 96;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read that photo"));
        return;
      }
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.fillStyle = "#e7e2da";
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that photo"));
    };
    img.src = url;
  });
}

export function Account() {
  const { user, loading, token, updateProfile } = useAuth();
  const { openReplay } = useLobby();
  const [tab, setTab] = useState<Tab>("profile");
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState("");
  const [gender, setGender] = useState<Gender>("private");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [stats, setStats] = useState<Record<string, GameStat>>({});
  const [histErr, setHistErr] = useState("");

  useEffect(() => {
    if (!user) return;
    setName(user.name || user.login || user.email.split("@")[0] || "");
    setAvatar(user.avatar || "");
    setGender(user.gender === "male" || user.gender === "female" ? user.gender : "private");
  }, [user]);

  useEffect(() => {
    if (!token) return;
    let stop = false;
    lobbyApi
      .history(token)
      .then((res) => {
        if (stop) return;
        const rows = (res as { history?: HistoryRow[]; stats?: Record<string, GameStat> }).history;
        const nextRows = Array.isArray(rows) ? rows.slice(0, 100) : [];
        setHistory(nextRows);
        const saved = (res as { stats?: Record<string, GameStat> }).stats;
        const savedPlayed =
          saved && typeof saved === "object"
            ? Object.values(saved).reduce((sum, row) => sum + (Number(row?.played) || 0), 0)
            : 0;
        setStats(saved && savedPlayed > 0 ? saved : tallyStats(nextRows));
      })
      .catch((err: Error) => {
        if (!stop) setHistErr(err.message);
      });
    return () => {
      stop = true;
    };
  }, [token]);

  if (loading && !user) {
    return (
      <div className="page">
        <p className="kicker">Account</p>
        <h1>…</h1>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="page">
        <p className="kicker">Account</p>
        <h1>Not signed in</h1>
        <p className="lede">Log in to edit your profile and open your records.</p>
        <div className="row-actions">
          <Link className="btn" to="/login">
            Log in
          </Link>
        </div>
      </div>
    );
  }

  async function saveProfile() {
    setSaving(true);
    setNotice("");
    try {
      await updateProfile({
        name: name.trim(),
        avatar,
        gender: gender === "male" || gender === "female" ? gender : "private",
      });
      setNotice("Saved");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function saveFile(row: HistoryRow) {
    setHistErr("");
    queueRecording(row.id);
    try {
      await openReplay(row.id);
    } catch (err) {
      cancelQueuedRecording();
      setHistErr(err instanceof Error ? err.message : "Could not save");
    }
  }

  const joined = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";
  const signedWith = user.googleId ? "Google" : user.githubId || user.provider === "github" ? "GitHub" : "Email";
  const career = careerStat(stats);
  const careerPct = winRatePct(career);
  const careerLosses = Math.max(0, career.played - career.wins - career.draws);
  const rateRows = [...STAT_GAMES]
    .map((game) => {
      const row = stats[game] || emptyStat();
      return {
        game,
        row,
        pct: winRatePct(row),
        losses: Math.max(0, row.played - row.wins - row.draws),
      };
    })
    .sort((a, b) => b.row.played - a.row.played || (b.pct ?? -1) - (a.pct ?? -1));

  return (
    <div className="account-screen">
      <section className="account-card">
        <header className="account-id">
          <label className="account-avatar">
            <Avatar src={avatar} name={name || user.email} size={84} />
            <span>Photo</span>
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void readPhoto(file)
                  .then(setAvatar)
                  .catch((err: Error) => setNotice(err.message));
              }}
            />
          </label>
          <div>
            <p className="kicker">Account</p>
            <h1>{name || user.email}</h1>
            <p className="account-mail">{user.email}</p>
            {isAdminUser(user) ? (
              <p className="account-god">
                <GodSwitch />
                <span>Shows hidden cards, throws, and counts. Draws and casino luck also favor you.</span>
              </p>
            ) : null}
            <p className="account-meta">
              <span>{signedWith}</span>
              {joined ? <span>Joined {joined}</span> : null}
            </p>
          </div>
        </header>

        <div className="account-tabs" role="tablist" aria-label="Account">
          <button className={tab === "profile" ? "is-on" : ""} type="button" role="tab" aria-selected={tab === "profile"} onClick={() => setTab("profile")}>
            Profile
          </button>
          <button className={tab === "rates" ? "is-on" : ""} type="button" role="tab" aria-selected={tab === "rates"} onClick={() => setTab("rates")}>
            Win rates
          </button>
          <button className={tab === "records" ? "is-on" : ""} type="button" role="tab" aria-selected={tab === "records"} onClick={() => setTab("records")}>
            Records{history.length ? ` · ${history.length}` : ""}
          </button>
        </div>

        {tab === "profile" ? (
          <form
            className="profile-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveProfile();
            }}
          >
            <label className="profile-field">
              <span>Username</span>
              <input value={name} maxLength={24} autoComplete="nickname" onChange={(event) => setName(event.target.value)} />
            </label>
            <fieldset className="profile-gender">
              <legend>Gender</legend>
              <div className="profile-seg">
                {(
                  [
                    ["male", "Male"],
                    ["female", "Female"],
                    ["private", "Private"],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} type="button" className={gender === value ? "is-on" : ""} aria-pressed={gender === value} onClick={() => setGender(value)}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="profile-save">
              {avatar ? (
                <button className="btn btn-ghost" type="button" onClick={() => setAvatar("")}>
                  Remove photo
                </button>
              ) : (
                <span />
              )}
              <button className="btn" type="submit" disabled={saving || !name.trim()}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
            {notice ? <p className={notice === "Saved" ? "msg" : "msg err"}>{notice}</p> : null}
          </form>
        ) : tab === "rates" ? (
          <div className="profile-rates">
            <div className="rate-hero">
              <div className="rate-hero-main">
                <span>Career</span>
                <b>{careerPct == null ? "—" : `${careerPct}%`}</b>
                <em>{career.played ? "Wins ÷ every recorded match" : "No matches yet"}</em>
              </div>
              <ul className="rate-hero-split">
                <li>
                  <b>{career.wins}</b>
                  <span>Wins</span>
                </li>
                <li>
                  <b>{careerLosses}</b>
                  <span>Losses</span>
                </li>
                <li>
                  <b>{career.draws}</b>
                  <span>Draws</span>
                </li>
                <li>
                  <b>{career.played}</b>
                  <span>Played</span>
                </li>
              </ul>
            </div>
            <p className="account-note">Stored on this account, with your chips. Signing in on another browser keeps the same win rate.</p>
            <div className="rate-list">
              {rateRows.map(({ game, row, pct, losses }) => {
                const winW = row.played ? (row.wins / row.played) * 100 : 0;
                const drawW = row.played ? (row.draws / row.played) * 100 : 0;
                const lossW = row.played ? (losses / row.played) * 100 : 0;
                return (
                  <article key={game} className={`rate-row${row.played ? "" : " is-empty"}`}>
                    <header>
                      <strong>{GAME_LABEL[game] || game}</strong>
                      <b>{pct == null ? "—" : `${pct}%`}</b>
                    </header>
                    <div className="rate-track" aria-hidden>
                      {row.played ? (
                        <>
                          <i className="is-win" style={{ width: `${winW}%` }} />
                          <i className="is-draw" style={{ width: `${drawW}%` }} />
                          <i className="is-loss" style={{ width: `${lossW}%` }} />
                        </>
                      ) : (
                        <i className="is-void" />
                      )}
                    </div>
                    <p>
                      {row.played
                        ? `${row.wins} win${row.wins === 1 ? "" : "s"} · ${losses} loss${losses === 1 ? "" : "es"}${
                            row.draws ? ` · ${row.draws} draw${row.draws === 1 ? "" : "s"}` : ""
                          } · ${row.played} played`
                        : "Not played"}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="profile-records">
            <p className="account-note">The last 100 finished table matches, each with a recording. Watch one here, or save it as an MP4.</p>
            {histErr ? <p className="msg err">{histErr}</p> : history.length === 0 ? <p className="account-empty">No saved games yet.</p> : null}
            <div className="record-list">
              {history.map((row) => {
                const kind = matchResult(row);
                const result = kind === "draw" ? "Draw" : kind === "win" ? "Win" : "Loss";
                const when = new Date(row.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
                return (
                  <article key={row.id} className="record-row">
                    <div>
                      <strong>{GAME_LABEL[row.game] || row.game}</strong>
                      <span className={`record-result is-${result.toLowerCase()}`}>{result}</span>
                      <em>{when}</em>
                      {row.names?.length ? <em>{row.names.join(" · ")}</em> : null}
                    </div>
                    <div className="record-actions">
                      <button className="btn" type="button" onClick={() => void openReplay(row.id).catch((err: Error) => setHistErr(err.message))}>
                        Watch
                      </button>
                      <button className="btn btn-ghost" type="button" onClick={() => void saveFile(row)}>
                        Save MP4
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
