import { KINDS, type Kind } from "./engine";

/** Softer candy jelly, still one colour per piece. */
export const DEFAULT_COLORS: Record<Kind, string> = {
  I: "#1ec8c8",
  O: "#f0b429",
  T: "#b388ff",
  S: "#3ecf8e",
  Z: "#ff6b81",
  J: "#4c8dff",
  L: "#ff8f3d",
};

const KEY = "bitefun-jelly-colors";
const HEX = /^#[0-9a-fA-F]{6}$/;

export type JellyColors = Record<Kind, string>;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

export function hexToNumber(hex: string) {
  return Number.parseInt(hex.slice(1), 16);
}

export function loadColors(): JellyColors {
  const next = { ...DEFAULT_COLORS };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return next;
    const parsed = JSON.parse(raw) as Partial<Record<Kind, unknown>>;
    for (const kind of KINDS) {
      const value = parsed[kind];
      if (isHex(value)) next[kind] = value.toLowerCase();
    }
  } catch {
    /* keep defaults */
  }
  return next;
}

export function saveColors(colors: JellyColors) {
  try {
    localStorage.setItem(KEY, JSON.stringify(colors));
  } catch {
    /* private mode */
  }
}

export function sameColors(a: JellyColors, b: JellyColors) {
  return KINDS.every((kind) => a[kind] === b[kind]);
}
