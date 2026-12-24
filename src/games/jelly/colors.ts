import { KINDS, type Kind } from "./engine";

export type JellyColors = Record<Kind, string>;

export type Palette = {
  id: string;
  name: string;
  colors: JellyColors;
};

/** CSS / web standard colours, so every preset stays a familiar, readable hue. */
const S = {
  red: "#ff0000",
  crimson: "#dc143c",
  tomato: "#ff6347",
  coral: "#ff7f50",
  orange: "#ffa500",
  darkorange: "#ff8c00",
  gold: "#ffd700",
  yellow: "#ffff00",
  limegreen: "#32cd32",
  forest: "#228b22",
  seagreen: "#2e8b57",
  spring: "#00fa9a",
  aquamarine: "#7fffd4",
  mediumaquamarine: "#66cdaa",
  cyan: "#00ffff",
  turquoise: "#40e0d0",
  deepsky: "#00bfff",
  dodger: "#1e90ff",
  blue: "#0000ff",
  royal: "#4169e1",
  indigo: "#4b0082",
  violet: "#8a2be2",
  purple: "#800080",
  orchid: "#da70d6",
  magenta: "#ff00ff",
  hotpink: "#ff69b4",
  chocolate: "#d2691e",
  saddlebrown: "#8b4513",
  peru: "#cd853f",
  teal: "#008080",
} as const;

function set(I: string, O: string, T: string, S_: string, Z: string, J: string, L: string): JellyColors {
  return { I, O, T, S: S_, Z, J, L };
}

export const PALETTES: Palette[] = [
  {
    id: "rainbow",
    name: "Rainbow",
    colors: set(S.cyan, S.gold, S.violet, S.limegreen, S.red, S.blue, S.orange),
  },
  {
    id: "classic",
    name: "Classic",
    colors: set(S.cyan, S.yellow, S.violet, S.limegreen, S.red, S.blue, S.orange),
  },
  {
    id: "christmas",
    name: "Christmas",
    colors: set(S.cyan, S.gold, S.crimson, S.limegreen, S.red, S.forest, S.darkorange),
  },
  {
    id: "mint",
    name: "Mint chocolate",
    colors: set(S.cyan, S.aquamarine, S.chocolate, S.spring, S.peru, S.seagreen, S.saddlebrown),
  },
  {
    id: "ocean",
    name: "Ocean",
    colors: set(S.cyan, S.aquamarine, S.turquoise, S.teal, S.deepsky, S.dodger, S.royal),
  },
  {
    id: "sunset",
    name: "Sunset",
    colors: set(S.gold, S.orange, S.coral, S.magenta, S.crimson, S.red, S.darkorange),
  },
  {
    id: "candy",
    name: "Candy",
    colors: set(S.cyan, S.gold, S.orchid, S.limegreen, S.hotpink, S.dodger, S.magenta),
  },
  {
    id: "forest",
    name: "Forest",
    colors: set(S.turquoise, S.gold, S.seagreen, S.spring, S.forest, S.teal, S.chocolate),
  },
  {
    id: "berry",
    name: "Berry",
    colors: set(S.hotpink, S.orchid, S.magenta, S.crimson, S.red, S.purple, S.violet),
  },
  {
    id: "ice",
    name: "Ice",
    colors: set(S.cyan, S.aquamarine, S.deepsky, S.turquoise, S.dodger, S.royal, S.violet),
  },
  {
    id: "neon",
    name: "Neon",
    colors: set(S.cyan, S.yellow, S.magenta, S.limegreen, S.hotpink, S.blue, S.orange),
  },
  {
    id: "citrus",
    name: "Citrus",
    colors: set(S.yellow, S.gold, S.orange, S.limegreen, S.darkorange, S.spring, S.cyan),
  },
  {
    id: "aurora",
    name: "Aurora",
    colors: set(S.spring, S.aquamarine, S.violet, S.cyan, S.magenta, S.deepsky, S.limegreen),
  },
  {
    id: "harvest",
    name: "Harvest",
    colors: set(S.gold, S.peru, S.chocolate, S.limegreen, S.tomato, S.saddlebrown, S.orange),
  },
  {
    id: "twilight",
    name: "Twilight",
    colors: set(S.indigo, S.violet, S.royal, S.magenta, S.deepsky, S.purple, S.orchid),
  },
];

export const DEFAULT_COLORS: JellyColors = { ...PALETTES[0]!.colors };

const KEY = "bitefun-jelly-colors";
const HEX = /^#[0-9a-fA-F]{6}$/;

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
  return KINDS.every((kind) => a[kind].toLowerCase() === b[kind].toLowerCase());
}

export function matchingPalette(colors: JellyColors) {
  return PALETTES.find((palette) => sameColors(colors, palette.colors)) ?? null;
}
