// Game loop + input for Jelly Stack: engine rules on the outside, JellyView on the inside.
import { cellsOf, Game, type Kind } from "./engine";
import { JellyView, setKindColors } from "./scene";
import { type JellyColors } from "./colors";
import { JellySfx } from "./sfx";

export type Hud = {
  started: boolean;
  paused: boolean;
  over: boolean;
  score: number;
  lines: number;
  level: number;
  best: number;
  hold: Kind | null;
  canHold: boolean;
  next: Kind[];
  toast: string | null;
  toastId: number;
  muted: boolean;
};

export type Action = "left" | "right" | "down" | "rotate" | "rotateCcw" | "drop" | "hold";

const BEST_KEY = "bitefun-jelly-best";
const DAS = 0.155;
const ARR = 0.035;
/** After touching down the piece may still slide for a full second, so it can be tucked into a gap. */
const LOCK_DELAY = 1.0;
/** Seconds per row while the down key is held. */
const SOFT_DROP = 0.055;
/** Moves and spins keep refreshing the lock timer this many times; mashing keys must not lock the piece early. */
const MAX_RESETS = 120;
/** Seconds per row while a "drop" is running: a fast, constant-speed fall rather than an instant teleport. */
const FAST_FALL = 0.026;

export class JellyController {
  game = new Game();
  view: JellyView;
  private sfx = new JellySfx();
  private onHud: (h: Hud) => void;
  private raf = 0;
  private last = 0;
  private started = false;
  private paused = false;
  private phase: "idle" | "play" | "wait" | "over" = "idle";
  private waitFor = 0;
  private pendingRows: number[] | null = null;
  private pendingCombo = 0;
  private pendingAllClear = false;
  private dropAcc = 0;
  private lockT = 0;
  private fastFall = false;
  private wasGrounded = false;
  private fastDist = 0;
  private resets = 0;
  private held = { left: false, right: false, down: false };
  private dasT = 0;
  private dasDir = 0;
  private best = 0;
  private toast: string | null = null;
  private toastId = 0;
  private keydown: (e: KeyboardEvent) => void;
  private keyup: (e: KeyboardEvent) => void;
  private blur: () => void;

  constructor(host: HTMLElement, onHud: (h: Hud) => void) {
    this.onHud = onHud;
    this.view = new JellyView(host);
    try {
      this.best = Number(localStorage.getItem(BEST_KEY)) || 0;
    } catch {
      this.best = 0;
    }
    this.keydown = (e) => this.onKey(e, true);
    this.keyup = (e) => this.onKey(e, false);
    this.blur = () => {
      this.held = { left: false, right: false, down: false };
    };
    window.addEventListener("keydown", this.keydown);
    window.addEventListener("keyup", this.keyup);
    window.addEventListener("blur", this.blur);
    this.last = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - this.last) / 1000);
      this.last = t;
      this.tick(dt);
    };
    this.raf = requestAnimationFrame(loop);
    this.emit();
  }

  // ---- public controls ----------------------------------------------------------------------

  start() {
    this.view.reset();
    this.game = new Game();
    this.started = true;
    this.paused = false;
    this.phase = "play";
    this.pendingRows = null;
    this.pendingCombo = 0;
    this.pendingAllClear = false;
    this.dropAcc = 0;
    this.fastFall = false;
    this.lockT = 0;
    this.resets = 0;
    this.toast = null;
    this.syncActive(true);
    this.sfx.unlock();
    this.emit();
  }

  toggleMute() {
    this.sfx.setMuted(!this.sfx.muted);
    if (!this.sfx.muted) this.sfx.unlock();
    this.emit();
  }

  togglePause() {
    if (!this.started || this.phase === "over") return;
    this.paused = !this.paused;
    this.emit();
  }

  pause() {
    if (!this.started || this.phase === "over" || this.paused) return;
    this.paused = true;
    this.emit();
  }

  applyColors(colors: JellyColors) {
    setKindColors(colors);
    this.view.recolor();
  }

  press(a: Action) {
    this.sfx.unlock();
    this.act(a, true);
  }

  release(a: Action) {
    this.act(a, false);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.keydown);
    window.removeEventListener("keyup", this.keyup);
    window.removeEventListener("blur", this.blur);
    this.view.destroy();
    this.sfx.close();
  }

  // ---- input --------------------------------------------------------------------------------

  private onKey(e: KeyboardEvent, down: boolean) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const map: Record<string, Action | undefined> = {
      ArrowLeft: "left",
      KeyA: "left",
      ArrowRight: "right",
      KeyD: "right",
      ArrowDown: "down",
      KeyS: "down",
      ArrowUp: "rotate",
      KeyW: "rotate",
      KeyX: "rotate",
      KeyZ: "rotateCcw",
      ControlLeft: "rotateCcw",
      Space: "drop",
      KeyC: "hold",
      ShiftLeft: "hold",
      ShiftRight: "hold",
    };
    const a = map[e.code];
    if (a) {
      e.preventDefault();
      if (down) this.sfx.unlock();
      if (down && e.repeat && a !== "down") return;
      this.act(a, down);
      return;
    }
    if (!down) return;
    if (e.code === "KeyM") {
      e.preventDefault();
      this.toggleMute();
    } else if (e.code === "KeyP" || e.code === "Escape") {
      e.preventDefault();
      this.togglePause();
    } else if (e.code === "Enter" || e.code === "KeyR") {
      if (!this.started || this.phase === "over" || e.code === "KeyR") {
        e.preventDefault();
        this.start();
      }
    }
  }

  private act(a: Action, down: boolean) {
    if (a === "left" || a === "right") {
      this.held[a] = down;
      if (down) {
        this.held[a === "left" ? "right" : "left"] = false;
        this.dasDir = a === "left" ? -1 : 1;
        this.dasT = 0;
        this.shift(this.dasDir);
      } else if (this.dasDir === (a === "left" ? -1 : 1)) {
        this.dasDir = this.held.left ? -1 : this.held.right ? 1 : 0;
        this.dasT = 0;
      }
      return;
    }
    if (a === "down") {
      this.held.down = down;
      return;
    }
    if (!down || this.phase !== "play" || this.paused || !this.game.active) return;
    if (a === "rotate" || a === "rotateCcw") {
      const dir = a === "rotate" ? 1 : -1;
      if (this.game.rotate(dir)) {
        this.sfx.rotate();
        this.afterMove({ rotate: dir });
      }
    } else if (a === "drop") {
      // Not a teleport: the piece slides down at a steady, quick pace and locks when it lands.
      if (!this.fastFall) {
        this.fastFall = true;
        this.fastDist = 0;
        this.dropAcc = 0;
        this.sfx.drop();
      }
    } else if (a === "hold") {
      const swapped = this.game.swapHold();
      if (swapped) {
        this.sfx.hold();
        this.view.discardActive();
        if (this.game.over) this.finish();
        else this.syncActive(true);
        this.dropAcc = 0;
        this.fastFall = false;
        this.lockT = 0;
        this.resets = 0;
        this.emit();
      }
    }
  }

  private shift(dx: number) {
    if (this.phase !== "play" || this.paused || !this.game.active) return;
    if (this.game.move(dx)) {
      this.sfx.move();
      this.afterMove({});
    } else {
      this.sfx.bump();
      this.view.bump(dx);
    }
  }

  private afterMove(opts: { rotate?: 1 | -1 }) {
    if (this.game.grounded() && this.resets < MAX_RESETS) {
      this.lockT = 0;
      this.resets++;
    }
    this.syncActive(false, opts);
  }

  private syncActive(spawn: boolean, opts: { rotate?: 1 | -1; drop?: boolean } = {}) {
    const a = this.game.active;
    if (!a) return;
    if (spawn) this.wasGrounded = this.game.grounded();
    this.view.setActive(a.kind, cellsOf(a), { spawn, rotate: opts.rotate ?? 0, drop: opts.drop, fast: this.fastFall });
    const gy = this.game.ghostY();
    this.view.setGhost(a.kind, cellsOf({ ...a, y: gy }));
  }

  // ---- loop ---------------------------------------------------------------------------------

  private tick(dt: number) {
    if (this.paused || !this.started) return;
    if (this.phase === "wait") {
      if (this.pendingRows) {
        // Rows are only cleared once every jelly has actually come to rest in its cell.
        if (this.view.dropping() || !this.view.settled()) return;
        this.sfx.pop(this.pendingRows.length, this.pendingCombo, this.pendingAllClear);
        this.view.clearRows(this.pendingRows);
        this.pendingRows = null;
        this.pendingCombo = 0;
        this.pendingAllClear = false;
      }
      // The next piece waits until cleared jelly has finished falling into the gap.
      if (this.view.dropping()) return;
      this.view.reconcile(this.game.board);
      this.waitFor -= dt;
      if (this.waitFor <= 0) this.nextPiece();
      return;
    }
    if (this.phase !== "play" || !this.game.active) return;
    this.view.reconcile(this.game.board);

    // sideways auto-repeat
    if (this.dasDir && !this.fastFall) {
      this.dasT += dt;
      if (this.dasT >= DAS) {
        let n = Math.floor((this.dasT - DAS) / ARR) + 1;
        this.dasT -= n * ARR;
        while (n-- > 0) this.shift(this.dasDir);
      }
    }

    // gravity
    const base = this.game.gravityMs() / 1000;
    const interval = this.fastFall ? FAST_FALL : this.held.down ? Math.min(base, SOFT_DROP) : base;
    this.dropAcc += dt;
    // Time banked at the slow gravity pace must not be cashed in at the fast pace: that made a tap of
    // the down key swallow many rows in one frame.
    if (this.dropAcc > interval * 1.5) this.dropAcc = interval * 1.5;
    while (this.dropAcc >= interval) {
      this.dropAcc -= interval;
      if (this.game.softStep()) {
        if (this.fastFall) {
          this.fastDist++;
          this.game.score += 2;
        } else if (this.held.down) {
          this.game.score += 1;
        }
        this.syncActive(false);
        this.emit();
      } else {
        this.dropAcc = 0;
        if (this.fastFall) {
          // Lock only after the jelly has visibly arrived, never while it is still on its way down.
          if (this.view.landed()) this.lockNow(Math.min(34, 6 + this.fastDist * 1.4));
          return;
        }
        break;
      }
    }

    // touch-down feedback the moment the piece meets the stack
    const grounded = this.game.grounded();
    if (grounded && !this.wasGrounded) {
      this.view.touch(this.fastFall ? 10 : 3);
      this.sfx.touch(this.fastFall);
    }
    this.wasGrounded = grounded;

    // lock delay
    if (this.game.grounded()) {
      this.lockT += dt;
      if (this.lockT >= LOCK_DELAY && this.view.landed()) this.lockNow(2);
    } else this.lockT = 0;
  }

  private lockNow(impact: number) {
    const res = this.game.lock();
    if (!res) return;
    this.lockT = 0;
    this.resets = 0;
    this.dropAcc = 0;
    this.fastFall = false;
    this.sfx.lock(impact);
    this.view.lockActive(impact, res.cells);
    this.view.setGhost(null, []);
    if (res.rows.length) {
      this.pendingRows = res.rows;
      this.pendingCombo = res.combo;
      this.pendingAllClear = res.allClear;
      this.phase = "wait";
      this.waitFor = 0.62;
      const names = ["", "Single", "Double", "Triple", "JELLY QUAD"];
      const bits = [names[res.rows.length]!];
      if (res.combo > 0) bits.push(`combo ×${res.combo}`);
      if (res.allClear) bits.push("all clear!");
      this.say(bits.join(" · ") + `  +${res.points}`);
    } else {
      this.phase = "wait";
      this.waitFor = 0.1;
    }
    this.best = Math.max(this.best, this.game.score);
    this.saveBest();
    this.emit();
  }

  private nextPiece() {
    this.game.spawn();
    if (this.game.over) {
      this.finish();
      return;
    }
    this.phase = "play";
    this.syncActive(true);
    this.emit();
  }

  private finish() {
    this.phase = "over";
    this.sfx.over();
    this.view.shiver();
    this.view.setGhost(null, []);
    this.best = Math.max(this.best, this.game.score);
    this.saveBest();
    this.emit();
  }

  private saveBest() {
    try {
      localStorage.setItem(BEST_KEY, String(this.best));
    } catch {
      /* ignore */
    }
  }

  private say(text: string) {
    this.toast = text;
    this.toastId++;
  }

  private emit() {
    const g = this.game;
    this.onHud({
      started: this.started,
      paused: this.paused,
      over: this.phase === "over",
      score: g.score,
      lines: g.lines,
      level: g.level,
      best: Math.max(this.best, g.score),
      hold: g.hold,
      canHold: g.canHold,
      next: g.next(6),
      toast: this.toast,
      toastId: this.toastId,
      muted: this.sfx.muted,
    });
  }
}
