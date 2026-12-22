// Jelly Stack rules: standard guideline Tetris (SRS rotation + kicks, 7-bag, hold, ghost, lock delay).
// Pure logic only; the soft-body look lives in scene.ts.

export type Kind = "I" | "O" | "T" | "S" | "Z" | "J" | "L";
export const KINDS: Kind[] = ["I", "O", "T", "S", "Z", "J", "L"];

/** Board: 10 wide, 20 visible rows + 2 hidden rows above. Row 0 is the TOP. */
export const COLS = 10;
export const VISIBLE = 20;
export const HIDDEN = 2;
export const ROWS = VISIBLE + HIDDEN;

export type Cell = { x: number; y: number };

// SRS spawn states, written in the piece's own box (I = 4x4, O = 2x2 (stored in 4x4), others 3x3).
const SHAPES: Record<Kind, string[]> = {
  I: ["....", "XXXX", "....", "...."],
  O: [".XX.", ".XX.", "....", "...."],
  T: [".X.", "XXX", "..."],
  S: [".XX", "XX.", "..."],
  Z: ["XX.", ".XX", "..."],
  J: ["X..", "XXX", "..."],
  L: ["..X", "XXX", "..."],
};

function parse(rows: string[]): Cell[] {
  const out: Cell[] = [];
  rows.forEach((r, y) => [...r].forEach((c, x) => c === "X" && out.push({ x, y })));
  return out;
}

function rotateCW(cells: Cell[], size: number): Cell[] {
  return cells.map(({ x, y }) => ({ x: size - 1 - y, y: x }));
}

const SIZE: Record<Kind, number> = { I: 4, O: 4, T: 3, S: 3, Z: 3, J: 3, L: 3 };

/** SHAPE_CELLS[kind][rot] = cells inside the piece box. */
export const SHAPE_CELLS: Record<Kind, Cell[][]> = (() => {
  const out = {} as Record<Kind, Cell[][]>;
  for (const k of KINDS) {
    const rots: Cell[][] = [parse(SHAPES[k])];
    for (let i = 1; i < 4; i++) rots.push(rotateCW(rots[i - 1]!, SIZE[k]));
    out[k] = rots;
  }
  return out;
})();

// SRS wall kicks (x right, y DOWN in our board, so the guideline's +y is flipped).
const KICKS_JLSTZ: Record<string, [number, number][]> = {
  "0>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "1>0": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "1>2": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "2>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "2>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "3>2": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "3>0": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "0>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};
const KICKS_I: Record<string, [number, number][]> = {
  "0>1": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "1>0": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "1>2": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "2>1": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "2>3": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "3>2": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "3>0": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "0>3": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

export type Active = { kind: Kind; rot: number; x: number; y: number };

/** A column standing this many cells above a neighbour is too tall for jelly and slumps. */
export const SLUMP_DROP = 6;

/** One whole jelly sliding off a cliff: every cell of the piece moves by the same offset. */
export type Slump = { kind: Kind; from: Cell[]; to: Cell[]; dx: number; dy: number };

export type LockResult = {
  kind: Kind;
  cells: Cell[]; // absolute board cells of the locked piece, as placed
  slumps: Slump[]; // whole jellies that slid off a too-tall cliff afterwards, in order
  rows: number[]; // rows cleared, ascending (top to bottom)
  points: number;
  combo: number;
  b2b: boolean;
  allClear: boolean;
};

export function cellsOf(a: Active): Cell[] {
  return SHAPE_CELLS[a.kind][a.rot]!.map((c) => ({ x: c.x + a.x, y: c.y + a.y }));
}

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Game {
  board: (Kind | null)[][] = Array.from({ length: ROWS }, () => Array<Kind | null>(COLS).fill(null));
  /** Which locked jelly owns each cell. A piece keeps its id until a clear cuts it apart. */
  ids: (number | null)[][] = Array.from({ length: ROWS }, () => Array<number | null>(COLS).fill(null));
  private nextId = 1;
  active: Active | null = null;
  hold: Kind | null = null;
  canHold = true;
  queue: Kind[] = [];
  score = 0;
  lines = 0;
  level = 1;
  combo = -1;
  b2b = false;
  over = false;
  private rng: () => number;

  constructor(seed = (Math.random() * 2 ** 31) | 0) {
    this.rng = mulberry(seed);
    this.refill();
    this.spawn();
  }

  private refill() {
    while (this.queue.length < 8) {
      const bag = [...KINDS];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
      this.queue.push(...bag);
    }
  }

  next(n = 3): Kind[] {
    return this.queue.slice(0, n);
  }

  /** Milliseconds per gravity row (guideline curve, a little gentler at the start). */
  gravityMs(): number {
    const l = Math.min(this.level, 20) - 1;
    return Math.max(40, Math.round(1000 * Math.pow(0.8 - l * 0.007, l)));
  }

  fits(a: Active): boolean {
    for (const c of cellsOf(a)) {
      if (c.x < 0 || c.x >= COLS || c.y >= ROWS) return false;
      if (c.y >= 0 && this.board[c.y]![c.x]) return false;
    }
    return true;
  }

  private place(kind: Kind) {
    const a: Active = { kind, rot: 0, x: 3, y: kind === "I" ? 0 : 1 };
    this.active = a;
    if (!this.fits(a)) {
      this.over = true;
      return;
    }
    // Guideline: a fresh piece drops one row at once if it can.
    const dropped = { ...a, y: a.y + 1 };
    if (this.fits(dropped)) this.active = dropped;
  }

  spawn() {
    this.refill();
    const kind = this.queue.shift()!;
    this.canHold = true;
    this.place(kind);
  }

  move(dx: number): boolean {
    if (!this.active || this.over) return false;
    const n = { ...this.active, x: this.active.x + dx };
    if (!this.fits(n)) return false;
    this.active = n;
    return true;
  }

  rotate(dir: 1 | -1): boolean {
    const a = this.active;
    if (!a || this.over || a.kind === "O") return false;
    const to = (a.rot + dir + 4) % 4;
    const table = a.kind === "I" ? KICKS_I : KICKS_JLSTZ;
    const kicks = table[`${a.rot}>${to}`] ?? [[0, 0]];
    for (const [kx, ky] of kicks) {
      const n: Active = { ...a, rot: to, x: a.x + kx, y: a.y + ky };
      if (this.fits(n)) {
        this.active = n;
        return true;
      }
    }
    return false;
  }

  grounded(): boolean {
    if (!this.active) return false;
    return !this.fits({ ...this.active, y: this.active.y + 1 });
  }

  softStep(): boolean {
    if (!this.active || this.over) return false;
    const n = { ...this.active, y: this.active.y + 1 };
    if (!this.fits(n)) return false;
    this.active = n;
    return true;
  }

  ghostY(): number {
    if (!this.active) return 0;
    let y = this.active.y;
    while (this.fits({ ...this.active, y: y + 1 })) y++;
    return y;
  }

  /** Drops the active piece to its resting row. Returns the number of rows fallen. */
  hardDrop(): number {
    if (!this.active) return 0;
    const y = this.ghostY();
    const dist = y - this.active.y;
    this.active = { ...this.active, y };
    this.score += dist * 2;
    return dist;
  }

  swapHold(): Kind | null {
    if (!this.active || !this.canHold || this.over) return null;
    const cur = this.active.kind;
    const had = this.hold;
    this.hold = cur;
    if (had) {
      this.place(had);
    } else {
      this.spawn();
    }
    this.canHold = false;
    return cur;
  }

  /** Writes the active piece into the board, clears full rows, scores, and spawns the next piece. */
  lock(): LockResult | null {
    if (!this.active || this.over) return null;
    const a = this.active;
    const cells = cellsOf(a);
    const id = this.nextId++;
    for (const c of cells) {
      if (c.y < 0) continue;
      this.board[c.y]![c.x] = a.kind;
      this.ids[c.y]![c.x] = id;
    }
    const fullNow = this.board.some((r) => r.every(Boolean));
    // A finished row always pops as placed; jelly only slumps on placements that clear nothing.
    const slumps = fullNow ? [] : this.slump();
    const rows: number[] = [];
    for (let y = 0; y < ROWS; y++) if (this.board[y]!.every(Boolean)) rows.push(y);
    let points = 0;
    let allClear = false;
    if (rows.length) {
      // Bottom-up, so earlier splices don't shift the indices of rows still to be removed.
      for (let i = rows.length - 1; i >= 0; i--) {
        this.board.splice(rows[i]!, 1);
        this.ids.splice(rows[i]!, 1);
      }
      for (let i = 0; i < rows.length; i++) {
        this.board.unshift(Array<Kind | null>(COLS).fill(null));
        this.ids.unshift(Array<number | null>(COLS).fill(null));
      }
      this.splitCutPieces();
      this.combo += 1;
      const base = [0, 100, 300, 500, 800][rows.length]!;
      const hard = rows.length === 4;
      points = base * this.level + (this.b2b && hard ? Math.floor((base * this.level) / 2) : 0) + 50 * this.combo * this.level;
      this.b2b = hard;
      allClear = this.board.every((r) => r.every((c) => !c));
      if (allClear) points += 1500 * this.level;
      this.lines += rows.length;
      this.level = 1 + Math.floor(this.lines / 10);
      this.score += points;
    } else {
      this.combo = -1;
    }
    this.active = null;
    const result: LockResult = { kind: a.kind, cells, slumps, rows, points, combo: this.combo, b2b: this.b2b, allClear };
    return result;
  }

  /** After a clear, a jelly that was cut into separate bits becomes separate jellies. */
  private splitCutPieces() {
    const key = (x: number, y: number) => x + "," + y;
    // The first connected bit keeps the id; any other bit of the same id becomes a new jelly.
    const claimed = new Set<number>();
    const visited = new Set<string>();
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const id = this.ids[y]![x];
        if (id == null || visited.has(key(x, y))) continue;
        const group: Cell[] = [{ x, y }];
        visited.add(key(x, y));
        for (let i = 0; i < group.length; i++) {
          const c = group[i]!;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nx = c.x + dx;
            const ny = c.y + dy;
            if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
            if (this.ids[ny]![nx] !== id || visited.has(key(nx, ny))) continue;
            visited.add(key(nx, ny));
            group.push({ x: nx, y: ny });
          }
        }
        const use = claimed.has(id) ? this.nextId++ : id;
        claimed.add(id);
        if (use !== id) for (const c of group) this.ids[c.y]![c.x] = use;
      }
    }
  }

  private cellsOfId(id: number): Cell[] {
    const cells: Cell[] = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (this.ids[y]![x] === id) cells.push({ x, y });
    return cells;
  }

  private canShift(id: number, cells: Cell[], dx: number, dy: number) {
    for (const c of cells) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (x < 0 || x >= COLS || y >= ROWS) return false;
      if (y < 0) continue;
      const occ = this.ids[y]![x];
      if (occ != null && occ !== id) return false;
    }
    return true;
  }

  private shiftId(id: number, dx: number, dy: number) {
    const cells = this.cellsOfId(id);
    const kind = this.board[cells[0]!.y]![cells[0]!.x]!;
    for (const c of cells) {
      this.board[c.y]![c.x] = null;
      this.ids[c.y]![c.x] = null;
    }
    for (const c of cells) {
      const y = c.y + dy;
      if (y < 0) continue;
      this.board[y]![c.x + dx] = kind;
      this.ids[y]![c.x + dx] = id;
    }
  }

  /**
   * Jelly can't hold a cliff: while a column stands SLUMP_DROP or more cells above a neighbour,
   * the whole jelly on top of that column slides toward the lower side and falls as one piece.
   * A jelly that is wedged in stays put; it is never split. Moves are returned in order.
   */
  private slump(): Slump[] {
    const height = (x: number) => {
      if (x < 0 || x >= COLS) return Infinity;
      for (let y = 0; y < ROWS; y++) if (this.board[y]![x]) return ROWS - y;
      return 0;
    };
    const moves: Slump[] = [];
    const stuck = new Set<number>();
    for (let guard = 0; guard < COLS * ROWS; guard++) {
      let best: { x: number; dir: number; drop: number } | null = null;
      for (let x = 0; x < COLS; x++) {
        const h = height(x);
        if (!h) continue;
        const id = this.ids[ROWS - h]![x];
        if (id == null || stuck.has(id)) continue;
        for (const dir of [-1, 1]) {
          const drop = h - height(x + dir);
          if (drop >= SLUMP_DROP && (!best || drop > best.drop)) best = { x, dir, drop };
        }
      }
      if (!best) break;
      const id = this.ids[ROWS - height(best.x)]![best.x]!;
      const from = this.cellsOfId(id);
      const kind = this.board[from[0]!.y]![from[0]!.x]!;
      if (!this.canShift(id, from, best.dir, 0)) {
        stuck.add(id);
        continue;
      }
      this.shiftId(id, best.dir, 0);
      let dy = 0;
      while (this.canShift(id, this.cellsOfId(id), 0, 1)) {
        this.shiftId(id, 0, 1);
        dy++;
      }
      stuck.clear();
      moves.push({ kind, from, to: this.cellsOfId(id), dx: best.dir, dy });
    }
    return moves;
  }
}
