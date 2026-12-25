export type EventWeek = "steam" | "math";

export type CatalogPreview =
  | "coda"
  | "flip"
  | "uno"
  | "halli"
  | "ecard"
  | "bj"
  | "hold"
  | "gomoku"
  | "ttt"
  | "c4"
  | "snake"
  | "cop"
  | "wolf"
  | "roulette"
  | "slots"
  | "monty";

export type CatalogGame = {
  to: string;
  idx: string;
  code: string;
  name: string;
  blurb: string;
  preview: CatalogPreview;
  week: EventWeek;
};

/** Both lists stay on the home page. Drop a week here if it should close later. */
export const OPEN_WEEKS: readonly EventWeek[] = ["steam", "math"];

export const STEAM_WEEK = {
  label: "STEAM Week",
  dates: "Nov 17–21",
};

export const MATH_WEEK = {
  label: "MATH Week",
  dates: "Open now",
};

export const CATALOG: CatalogGame[] = [
  {
    to: "/play/davinci",
    idx: "02",
    code: "CODA",
    name: "Da Vinci Code",
    blurb: "Black and white acrylic tiles. Choose a color to draw, then guess the numbers in your rival’s row.",
    preview: "coda",
    week: "steam",
  },
  {
    to: "/play/uno",
    idx: "03",
    code: "UNO",
    name: "UNO",
    blurb: "Classic four-color ovals. Empty your hand to win.",
    preview: "uno",
    week: "steam",
  },
  // Deferred — Halli Galli
  // {
  //   to: "/play/halli",
  //   idx: "03",
  //   code: "HALLI",
  //   name: "Halli Galli",
  //   blurb: "Flip fruit cards. When five of one fruit show, ring the bell first.",
  //   preview: "halli",
  //   week: "steam",
  // },
  // Deferred — E-Card
  // {
  //   to: "/play/ecard",
  //   idx: "04",
  //   code: "ECARD",
  //   name: "E-Card",
  //   blurb: "Kaiji’s Emperor · Citizen · Slave. Psychological duel — Slave alone can kill the Emperor.",
  //   preview: "ecard",
  //   week: "steam",
  // },
  {
    to: "/play/gomoku",
    idx: "05",
    code: "GOMOKU",
    name: "Gomoku",
    blurb: "15×15. Place stones. First five in a row wins.",
    preview: "gomoku",
    week: "steam",
  },
  {
    to: "/play/ttt",
    idx: "06",
    code: "TTT",
    name: "Tic-tac-toe",
    blurb: "3×3. After six marks the oldest vanishes. Three in a row wins.",
    preview: "ttt",
    week: "steam",
  },
  {
    to: "/play/c4",
    idx: "07",
    code: "C4",
    name: "Connect Four",
    blurb: "7×6 standing grid. Drop a disc; gravity fills from the bottom. Four in a row wins.",
    preview: "c4",
    week: "steam",
  },
  {
    to: "/play/snake",
    idx: "08",
    code: "SNAKE",
    name: "Snake",
    blurb: "Shared twisting arena. Bend, eat, boost, respawn — one map for everyone online.",
    preview: "snake",
    week: "steam",
  },
  // Deferred — Cop & Thief
  // {
  //   to: "/play/cop",
  //   idx: "14",
  //   code: "COP",
  //   name: "Cop & Thief",
  //   blurb: "Online typing chase. The same thieves run for everyone. Type the word first to catch them.",
  //   preview: "cop",
  //   week: "steam",
  // },
  // Deferred — Werewolf
  // {
  //   to: "/play/werewolf",
  //   idx: "06",
  //   code: "WOLF",
  //   name: "Werewolf",
  //   blurb: "Night and day in a small village. Wolves hunt, the Seer checks, the Witch may save or poison.",
  //   preview: "wolf",
  //   week: "steam",
  // },
  {
    to: "/play/flip7",
    idx: "09",
    code: "FLIP7",
    name: "Flip 7",
    blurb: "Number wreaths. Seven distinct values score a bonus. First to 200 wins.",
    preview: "flip",
    week: "math",
  },
  {
    to: "/play/blackjack",
    idx: "10",
    code: "BJ21",
    name: "Blackjack",
    blurb: "Head-to-head poker. The rival hole card stays down until they stand.",
    preview: "bj",
    week: "math",
  },
  {
    to: "/play/holdem",
    idx: "11",
    code: "HOLD",
    name: "Texas Hold’em",
    blurb: "Limit heads-up Hold’em. Each bet or raise is a fixed 10, then 20 on the turn and river.",
    preview: "hold",
    week: "math",
  },
  {
    to: "/play/roulette",
    idx: "12",
    code: "ROULETTE",
    name: "European Roulette",
    blurb: "Single-zero wheel 0–36. One bet per spin; the house sets the payout from how many pockets you cover.",
    preview: "roulette",
    week: "math",
  },
  {
    to: "/play/slots",
    idx: "13",
    code: "SLOTS",
    name: "Slot Machine",
    blurb: "Three-reel practice slots. Pick a bet, spin, and check the paytable.",
    preview: "slots",
    week: "math",
  },
  {
    to: "/play/monty",
    idx: "14",
    code: "MONTY",
    name: "Monty Hall",
    blurb: "Three doors, one prize. The hint explains why a classic switch wins more often than a stay.",
    preview: "monty",
    week: "math",
  },
];

export type GameCategory = "card" | "bluff" | "strategy" | "casino" | "action";

/** Home page sections, in display order. */
export const CATEGORIES: { id: GameCategory; label: string; note: string }[] = [
  { id: "card", label: "Card Games", note: "Shed your hand, push your luck, race to the target." },
  { id: "bluff", label: "Bluff & Deduction", note: "Read your rival. Hidden pieces, guesses and mind games." },
  { id: "strategy", label: "Strategy & Puzzle", note: "Perfect information. Plan ahead and outthink the board." },
  { id: "casino", label: "Casino & Chance", note: "Bets, odds and the turn of a card or a wheel." },
  { id: "action", label: "Action & Arcade", note: "Real-time and skill games. Fast hands win." },
];

const CATEGORY_BY_PATH: Record<string, GameCategory> = {
  "/play/uno": "card",
  "/play/flip7": "card",
  "/play/davinci": "bluff",
  "/play/ecard": "bluff",
  "/play/gomoku": "strategy",
  "/play/ttt": "strategy",
  "/play/c4": "strategy",
  "/play/blackjack": "casino",
  "/play/holdem": "casino",
  "/play/roulette": "casino",
  "/play/slots": "casino",
  "/play/monty": "strategy",
  "/play/snake": "action",
  "/play/cop": "action",
};

export function categoryOf(game: CatalogGame): GameCategory {
  return CATEGORY_BY_PATH[game.to] ?? "action";
}

export function isWeekOpen(week: EventWeek) {
  return OPEN_WEEKS.includes(week);
}

export function isPathOpen(path: string) {
  const game = CATALOG.find((g) => g.to === path);
  if (!game) return true;
  return isWeekOpen(game.week);
}

export function gamesFor(week: EventWeek) {
  return CATALOG.filter((g) => g.week === week);
}
