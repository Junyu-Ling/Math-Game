import type { ReactNode } from "react";
import { useAuth } from "../context/AuthContext";
import { godViewOn } from "../lib/admin";

export function useGod() {
  const { user } = useAuth();
  return godViewOn(user);
}

/** Online tables stay closed until the server marks the view as a god view. */
export function godReveal(god: boolean, practice: boolean, state?: { god?: boolean } | null) {
  if (!god) return false;
  if (practice) return true;
  return Boolean(state?.god);
}

export function GodPeek({ children }: { children: ReactNode }) {
  const god = useGod();
  if (!god || children == null || children === false || children === "") return null;
  return <p className="god-peek">God view · {children}</p>;
}
