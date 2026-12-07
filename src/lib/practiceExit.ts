import { useEffect, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { lobbyApi } from "./lobby";

type PhaseState = { phase?: string; street?: string } | null | undefined;

/** Started, and not already settled. Lobby and a finished result are not a quit. */
export function practiceInProgress(state: PhaseState) {
  if (!state) return false;
  const street = String(state.street || "");
  if (street) return street !== "lobby" && street !== "over";
  const phase = String(state.phase || "");
  return phase !== "" && phase !== "lobby" && phase !== "over";
}

function finishedMatch(state: PhaseState) {
  if (!state) return false;
  if (String(state.street || "") === "over") return true;
  return String(state.phase || "") === "over";
}

/**
 * Leaving a logged-in practice match is a loss on the account.
 * Finishing the match, or backing out of the lobby, records nothing.
 */
export function usePracticeAbandon(game: string, state: PhaseState) {
  const { token } = useAuth();
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const stateRef = useRef(state);
  const sent = useRef(false);

  function fire() {
    if (sent.current || !tokenRef.current || !practiceInProgress(stateRef.current)) return;
    sent.current = true;
    lobbyApi.practiceLoss(tokenRef.current, game);
  }

  useEffect(() => {
    const prev = stateRef.current;
    if (!practiceInProgress(prev) && practiceInProgress(state)) sent.current = false;
    if (practiceInProgress(prev) && !practiceInProgress(state) && !finishedMatch(state)) fire();
    stateRef.current = state;
  }, [state, game]);

  useEffect(() => {
    const onHide = () => fire();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      fire();
    };
  }, [game]);
}
