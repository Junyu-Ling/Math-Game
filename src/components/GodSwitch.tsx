import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { godViewOn, isAdminUser } from "../lib/admin";

export function GodSwitch({ compact = false }: { compact?: boolean }) {
  const { user, setGodView } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!isAdminUser(user)) return null;
  const on = godViewOn(user);
  return (
    <span className={`god-switch${compact ? " compact" : ""}`}>
      <button
        type="button"
        className={on ? "is-on" : ""}
        aria-pressed={on}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setErr("");
          void setGodView(!on)
            .catch((e: Error) => setErr(e.message || "Could not save"))
            .finally(() => setBusy(false));
        }}
      >
        God view {on ? "On" : "Off"}
      </button>
      {err ? <em>{err}</em> : null}
    </span>
  );
}
