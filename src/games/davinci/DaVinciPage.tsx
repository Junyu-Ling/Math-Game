import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  aiDrawColor,
  aiGuess,
  aiPenaltyIndex,
  aiShouldContinue,
  ARRANGE_MS,
  cancelGuess,
  continueGuess,
  currentPlayer,
  deckCounts,
  drawCard,
  finishArrange,
  guessTile,
  insertIndices,
  selectTile,
  triedOnTile,
  setPendingSlot,
  payPenalty,
  playRps,
  finishRps,
  stay,
  applyAction,
  openingCount,
  RPS_REVEAL_MS,
  startCoda,
  type CodaAction,
  type CodaState,
  type CodaTile,
  type CodaValue,
  type RpsReveal,
  type RpsThrow,
} from "./engine";
import { MahjongTile } from "../../components/MahjongTile";
import { DeckStack } from "../../components/PlayingCard";
import { CPU_THINK_MS, wait } from "../../lib/shuffle";
import { useAuth } from "../../context/AuthContext";
import { useLobby } from "../../context/LobbyContext";
import { usePracticeAbandon } from "../../lib/practiceExit";
import { forfeitText } from "../../lib/forfeit";
import { setPlayMeta } from "../../lib/playMeta";
import { RulesButton } from "../../components/GameRules";
import { lessonCoda } from "../../components/ruleLessons";
import { mark, useRule, useRuleLesson, useRulePractice } from "../../components/RuleSession";
import { LobbyDecor } from "../../components/LobbyDecor";
import { MixedCpuBar, seatTag } from "../../components/MixedCpuBar";
import { SeatTalk } from "../../components/TableTalk";

type Flash = {
  kind: "hit" | "miss" | "win" | "lose";
  playerId?: string;
  index?: number;
};

function statusText(
  state: CodaState,
  myTurn: boolean,
  remain: number,
  matching: boolean,
  ownDash = false,
  dashLeft = 0,
): string {
  if (matching) return "Waiting for the invite to be accepted.";
  if (state.phase === "lobby") {
    const ready = state.players.filter((p) => p.ready).length;
    return `Opening mix. Ready ${ready}/${state.players.length} — game starts when everyone is ready (2–4).`;
  }
  if (state.phase === "over") {
    const forfeited = forfeitText(state);
    if (forfeited) return forfeited;
    const w = state.players.find((p) => p.id === state.winnerId);
    return w ? `Showdown — all codes revealed. ${w.name} wins.` : "Showdown — all codes revealed.";
  }
  if (state.phase === "rps") {
    return "Rock-paper-scissors. The loser has to guess first. Tap rock, paper, or scissors.";
  }
  if (state.phase === "arrange") {
    if (state.resume === "draw") {
      if (ownDash) {
        return dashLeft > 1
          ? `Opening arrange ${remain.toFixed(1)}s. Tap a gap for each dash. Each one stays in the gap you tap.`
          : `Opening arrange ${remain.toFixed(1)}s. Tap a gap. Your dash stays in the gap you tap.`;
      }
      return `Opening ${remain.toFixed(1)}s. The table always waits before the first draw. Your numbers are already in order.`;
    }
    return `Arrange ${remain.toFixed(1)}s. Insert the tile in order (small to large). The clock always runs the full 5 seconds.`;
  }
  if (state.phase === "penalty") {
    return myTurn
      ? "Wrong guess. Tap one of your own hidden tiles to knock it face-up. You drew nothing this miss."
      : `${currentPlayer(state).name} missed — they must knock down one of their hidden tiles.`;
  }
  if (state.phase === "guess" && state.again) {
    return "Guess another hidden tile, or cancel if you would rather stop.";
  }
  if (state.phase === "guess" && state.selected) {
    return myTurn
      ? "Tile locked (everyone sees the arrow). Guess its number 0–11 or dash. A hit lets you guess again; a miss knocks one of yours down."
      : "A hidden tile is locked. Wait for the guess — you will see the same arrow.";
  }
  if (!myTurn) return `Wait — ${currentPlayer(state).name} is thinking. On your turn you will draw a color, then guess a hidden tile.`;
  if (state.phase === "draw") return myTurn ? "Your turn. Pick black or white to draw that color. You cannot pick a color that is gone." : "A rival is choosing a draw color.";
  if (state.phase === "guess") {
    return state.deck.length === 0
      ? "The deck is empty. Skip the draw — tap a rival’s hidden tile, then guess its number."
      : "Tap a hidden tile on a rival’s row, then type its number. Tiles stay sorted, so use the face-up numbers around it.";
  }
  if (state.phase === "continue") {
    return state.drawn
      ? "Hit. Guess again, or stay — then insert your drawn tile in secret during the 5-second arrange."
      : "Hit. Guess another hidden tile, or end the turn.";
  }
  return "";
}

function Row({
  tiles,
  hide,
  downRevealed,
  selectedIndex,
  flash,
  playerId,
  onTile,
  onGap,
  gaps,
  ghostAt,
  reserveSlot,
  fresh,
  vertical,
  lockSize: _lockSize,
  markHidden,
  guesses,
  hotGap,
  hotTile,
}: {
  tiles: CodaTile[];
  hide: boolean;
  downRevealed?: boolean;
  selectedIndex?: number;
  flash?: Flash | null;
  playerId?: string;
  onTile?: (i: number) => void;
  onGap?: (i: number) => void;
  gaps?: number[];
  ghostAt?: number | null;
  reserveSlot?: boolean;
  fresh?: Record<string, string>;
  vertical?: boolean;
  lockSize?: boolean;
  markHidden?: boolean;
  guesses?: CodaValue[][];
  hotGap?: number | null;
  hotTile?: number | null;
}) {
  const gapSet = new Set(gaps ?? []);
  const cells: { key: string; node: ReactNode }[] = [];
  const max = tiles.length;
  for (let i = 0; i <= max; i++) {
    if (gapSet.has(i)) {
      const chosen = ghostAt === i;
      cells.push({
        key: `g-${i}`,
        node: (
          <button
            className={`gap on ${chosen ? "ghost" : ""}${hotGap === i ? " coach-hot" : ""}`}
            type="button"
            onClick={() => onGap?.(i)}
            aria-label="Insert slot"
          >
            {chosen ? <span className="mj-arrow" aria-hidden /> : null}
          </button>
        ),
      });
    }
    const tile = tiles[i];
    if (tile) {
      const aimed = selectedIndex === i;
      const fxKind = flash && flash.playerId === playerId && flash.index === i ? flash.kind : null;
      const fx = fxKind === "hit" || fxKind === "miss" ? fxKind : null;
      const face = (
        <MahjongTile
          tile={tile}
          hide={hide}
          selected={aimed}
          aimed={(aimed || Boolean(markHidden)) && !tile.revealed}
          flash={fx}
          down={Boolean(downRevealed && tile.revealed)}
          fresh={Boolean(fresh?.[tile.id])}
          tried={tile.revealed ? [] : (guesses?.[i] ?? [])}
          onClick={onTile ? () => onTile(i) : undefined}
        />
      );
      const shown = hotTile === i ? <span className="coach-hot">{face}</span> : face;
      cells.push({
        key: tile.id,
        node: vertical ? <span className="side-tile">{shown}</span> : shown,
      });
    }
  }
  if (reserveSlot && gapSet.size === 0) {
    cells.push({
      key: "reserve",
      node: <span className="gap reserve" aria-hidden />,
    });
  }
  const fitRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // Long rows used to overflow a clipped, centred box: both edge tiles ended up outside the
  // clip rect and could not be clicked. Shrink the whole row to the box so every tile stays hittable.
  useLayoutEffect(() => {
    const fit = fitRef.current;
    const row = rowRef.current;
    if (!fit || !row) return;
    const table = vertical ? fit.closest<HTMLElement>(".table-coda") : null;
    const reset = () => {
      if (row.style.transform) row.style.transform = "";
      if (row.style.transformOrigin) row.style.transformOrigin = "";
      if (fit.style.height) fit.style.height = "";
      if (fit.style.alignItems) fit.style.alignItems = "";
    };
    /** Side hands shrink to the column the table actually gave them, so the page never has to scroll. */
    const sideHeight = (): number | null => {
      const seat = fit.closest<HTMLElement>(".seat-left, .seat-right");
      if (!seat) return null;
      const plaque = seat.querySelector<HTMLElement>(".seat-plaque");
      const avail = seat.clientHeight - (plaque ? plaque.offsetHeight + 8 : 0);
      return avail > 40 ? avail : null;
    };
    const apply = () => {
      const cs = getComputedStyle(fit);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      let scale = 1;
      if (vertical) {
        const avail = sideHeight();
        const natural = row.offsetHeight;
        if (avail !== null && natural > 0) scale = Math.max(0.34, Math.min(1, (avail - padY) / natural));
      } else {
        const avail = fit.clientWidth - padX;
        const natural = row.offsetWidth;
        if (natural > 0 && avail > 0) scale = Math.max(0.3, Math.min(1, avail / natural));
      }
      if (scale >= 0.999) {
        reset();
        return;
      }
      const t = `scale(${scale.toFixed(4)})`;
      if (row.style.transform !== t) row.style.transform = t;
      row.style.transformOrigin = "top center";
      fit.style.alignItems = "flex-start";
      const h = `${Math.ceil(row.offsetHeight * scale + padY)}px`;
      if (fit.style.height !== h) fit.style.height = h;
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(fit);
    ro.observe(row);
    const seat = fit.closest<HTMLElement>(".seat");
    if (seat) ro.observe(seat);
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [vertical, tiles.length, gapSet.size]);
  return (
    <div ref={fitRef} className={`tiles-fit ${vertical ? "is-vertical" : ""}`}>
      <div ref={rowRef} className="tiles">
        {cells.map((c) => (
          <span key={c.key}>{c.node}</span>
        ))}
      </div>
    </div>
  );
}

function OrderCue({ dir }: { dir: "right" | "down" }) {
  return (
    <span className={`order-cue order-cue-${dir}`} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}

function OppSeat({
  player,
  className,
  tiles,
  opening,
  turn,
  flash,
  fresh,
  selectedIndex,
  onTile,
  lockSize,
  guesses,
  hotTile,
}: {
  player: { id: string; name: string; out: boolean };
  className: string;
  tiles: CodaTile[];
  opening: boolean;
  turn: boolean;
  flash?: Flash | null;
  fresh?: Record<string, string>;
  selectedIndex?: number;
  onTile: (i: number) => void;
  lockSize?: boolean;
  guesses?: CodaValue[][];
  hotTile?: number | null;
}) {
  const order = className === "seat-left" || className === "seat-right" ? "down" : "right";
  return (
    <div className={`seat ${className} ${opening ? "veiled" : ""}`}>
      <div className="seat-plaque">
        <SeatTalk playerId={player.id} name={player.name} />
        <span>{player.out ? (tiles.length > 0 && tiles.every((t) => t.revealed) ? "OUT" : "LEFT") : opening ? "Arrange" : turn ? "Turn" : "Wait"}</span>
      </div>
      <div className="tiles-wrap">
        <OrderCue dir={order} />
        {opening ? (
          <div className="arrange-veil" aria-hidden>
            <strong>Arranging</strong>
            <span>Order revealed in 5 seconds</span>
          </div>
        ) : null}
        <Row
          tiles={tiles}
          hide={true}
          downRevealed
          playerId={player.id}
          selectedIndex={selectedIndex}
          flash={flash}
          reserveSlot
          fresh={fresh}
          vertical={className === "seat-left" || className === "seat-right"}
          lockSize={lockSize}
          guesses={guesses}
          onTile={onTile}
          hotTile={hotTile}
        />
      </div>
    </div>
  );
}

function guessesOnRow(state: CodaState, _playerId: string, tiles: CodaTile[]): CodaValue[][] {
  return tiles.map((tile) => (tile.revealed ? [] : (state.tried?.[tile.id] ?? [])));
}

function applyGuess(state: CodaState, value: CodaValue, _youId: string): { next: CodaState; flash: Flash | null } {
  const sel = state.selected;
  const next = guessTile(state, value);
  if (!sel || next.log.length === state.log.length) return { next, flash: null };
  const added = next.log.slice(state.log.length);
  const hit = added.some((l) => l.text.includes("guessed"));
  const miss = added.some((l) => l.text.includes("missed"));
  // Win/lose overlay waits for the showdown flip; only flash the last hit/miss here.
  const kind = hit ? "hit" : miss ? "miss" : null;
  return { next, flash: kind ? { kind, playerId: sel.playerId, index: sel.index } : null };
}

const BURST: Record<Flash["kind"], { title: string; sub: string }> = {
  hit: { title: "Hit", sub: "Correct. The tile knocks down." },
  miss: { title: "Miss", sub: "Wrong. Your drawn tile is shown." },
  win: { title: "You win", sub: "The other row is fully open." },
  lose: { title: "You lose", sub: "All of your tiles are open." },
};

const RPS_CHOICES: { id: RpsThrow; label: string }[] = [
  { id: "rock", label: "Rock" },
  { id: "scissors", label: "Scissors" },
  { id: "paper", label: "Paper" },
];

function aroundYou<T extends { id: string }>(players: T[], youId: string) {
  const i = Math.max(0, players.findIndex((p) => p.id === youId));
  const n = players.length;
  const at = (d: number) => players[(i + d) % n] ?? null;
  if (n <= 2) return { rival: at(1), left: null as T | null, right: null as T | null, partner: null as T | null };
  if (n === 3) return { rival: null as T | null, left: at(1), partner: null as T | null, right: at(2) };
  return { rival: null as T | null, left: at(1), partner: at(2), right: at(3) };
}

const RPS_CHANT = ["", "Rock", "Scissors", "Paper"] as const;

function rpsWinsThrow(a: RpsThrow, b: RpsThrow): boolean {
  return (a === "rock" && b === "scissors") || (a === "paper" && b === "rock") || (a === "scissors" && b === "paper");
}

function HandShape({ kind }: { kind: "fist" | RpsThrow }) {
  const pose = kind === "fist" ? "rock" : kind;
  return (
    <svg className="rps-svg" viewBox="0 0 140 140" aria-hidden>
      {pose === "rock" ? (
        <g fill="#f3c7a8" stroke="#c48a62" strokeWidth="4" strokeLinejoin="round">
          <ellipse cx="72" cy="86" rx="36" ry="30" />
          <rect x="44" y="42" width="18" height="48" rx="9" />
          <rect x="62" y="34" width="18" height="54" rx="9" />
          <rect x="80" y="36" width="18" height="52" rx="9" />
          <rect x="98" y="46" width="16" height="42" rx="8" />
          <ellipse cx="40" cy="80" rx="16" ry="13" />
        </g>
      ) : pose === "paper" ? (
        <g fill="#f3c7a8" stroke="#c48a62" strokeWidth="4" strokeLinejoin="round">
          <rect x="38" y="58" width="64" height="52" rx="16" />
          <rect x="40" y="18" width="14" height="52" rx="7" />
          <rect x="56" y="10" width="14" height="58" rx="7" />
          <rect x="72" y="12" width="14" height="56" rx="7" />
          <rect x="88" y="20" width="14" height="50" rx="7" />
          <ellipse cx="34" cy="86" rx="14" ry="12" transform="rotate(-28 34 86)" />
        </g>
      ) : (
        <g fill="#f3c7a8" stroke="#c48a62" strokeWidth="4" strokeLinejoin="round">
          <ellipse cx="70" cy="96" rx="34" ry="26" />
          <rect x="48" y="14" width="16" height="70" rx="8" transform="rotate(-12 56 49)" />
          <rect x="76" y="14" width="16" height="70" rx="8" transform="rotate(12 84 49)" />
          <rect x="42" y="72" width="18" height="28" rx="8" />
          <rect x="80" y="72" width="16" height="26" rx="8" />
          <ellipse cx="36" cy="92" rx="14" ry="11" />
        </g>
      )}
    </svg>
  );
}

function RpsHand({
  kind,
  side,
  pose,
  won,
}: {
  kind: "fist" | RpsThrow;
  side: "you" | "rival";
  pose: "idle" | "pump" | "show";
  won?: boolean | null;
}) {
  const winClass = won === true ? " win" : won === false ? " lose" : "";
  return (
    <div className={`rps-hand ${side} ${pose}${winClass}`}>
      <HandShape kind={kind} />
    </div>
  );
}

function rpsCaption(
  reveal: RpsReveal | null,
  myThrow: RpsThrow | undefined,
  waiting: boolean,
  shown: boolean,
  youId: string,
): string {
  if (reveal && shown) {
    if (reveal.a === reveal.b) return "Tie. Throw again.";
    const youThrow = reveal.aId === youId ? reveal.a : reveal.b;
    const foeThrow = reveal.aId === youId ? reveal.b : reveal.a;
    return rpsWinsThrow(youThrow, foeThrow) ? "You win. They guess first." : "You lose. You guess first.";
  }
  if (reveal) return "Throw.";
  if (waiting && myThrow) return "Ready. Waiting for the other hand.";
  return "Throw. Loser guesses first.";
}

type Optimistic =
  | {
      kind: "slot";
      at: number;
      arrangeId: number;
      tileId: string;
      index: number;
      opening: boolean;
      leftId: string | null;
      rightId: string | null;
    }
  | { kind: "select"; at: number; playerId: string; index: number; logLen: number }
  | { kind: "again"; at: number; logLen: number };

const OPTIMISTIC_MS = 2500;

/** A dash already sitting between two tiles must stay there. A late snapshot used to lock it as the first tile. */
function keepPlacedDashes(prev: CodaState, view: CodaState, youId: string | null): CodaState {
  if (!youId || prev.phase !== "arrange" || prev.resume !== "draw") return view;
  const minePrev = prev.players.find((p) => String(p.id) === youId);
  const mineView = view.players.find((p) => String(p.id) === youId);
  if (!minePrev || !mineView) return view;
  const placed = minePrev.tiles.filter((t) => t.value === "joker");
  if (!placed.length) return view;
  if (view.phase === "arrange" && view.arrangeId === prev.arrangeId) {
    const held = new Set<string>();
    if (mineView.stash) held.add(mineView.stash.id);
    for (const tile of mineView.queue ?? []) held.add(tile.id);
    if (!placed.some((tile) => held.has(tile.id))) return view;
    return {
      ...view,
      players: view.players.map((p) =>
        String(p.id) === youId
          ? { ...p, tiles: minePrev.tiles, stash: minePrev.stash, queue: minePrev.queue ?? [] }
          : p,
      ),
    };
  }
  if (view.phase === "arrange") return view;
  let tiles = mineView.tiles.slice();
  let changed = false;
  for (const dash of placed) {
    const was = minePrev.tiles.findIndex((t) => t.id === dash.id);
    const now = tiles.findIndex((t) => t.id === dash.id);
    if (was < 0 || now < 0) continue;
    const leftId = minePrev.tiles[was - 1]?.id ?? null;
    const rightId = minePrev.tiles[was + 1]?.id ?? null;
    if ((tiles[now - 1]?.id ?? null) === leftId && (tiles[now + 1]?.id ?? null) === rightId) continue;
    const item = tiles[now]!;
    tiles = tiles.filter((t) => t.id !== item.id);
    if (leftId) {
      const at = tiles.findIndex((t) => t.id === leftId);
      if (at >= 0) tiles.splice(at + 1, 0, item);
      else tiles.splice(Math.min(was, tiles.length), 0, item);
    } else if (rightId) {
      const at = tiles.findIndex((t) => t.id === rightId);
      tiles.splice(at >= 0 ? at : 0, 0, item);
    } else tiles.splice(Math.min(was, tiles.length), 0, item);
    changed = true;
  }
  if (!changed) return view;
  return {
    ...view,
    players: view.players.map((p) => (String(p.id) === youId ? { ...p, tiles } : p)),
  };
}

/** Re-apply the player's own not-yet-confirmed taps on top of a (possibly older) server snapshot. */
function overlayOptimistic(view: CodaState, youId: string | null, pending: Optimistic[]): CodaState {
  if (!youId || pending.length === 0) return view;
  const now = Date.now();
  let v = view;
  for (const o of pending) {
    if (now - o.at > OPTIMISTIC_MS) continue;
    if (o.kind === "slot") {
      if (v.phase !== "arrange" || o.arrangeId !== v.arrangeId) continue;
      if (o.opening) {
        v = setPendingSlot(v, o.index, youId, o.tileId, o.leftId, o.rightId);
      } else if (v.pending?.id === o.tileId && v.pendingSlot !== o.index) {
        v = setPendingSlot(v, o.index, youId, o.tileId, o.leftId, o.rightId);
      }
    } else if (o.kind === "again") {
      // HIT AGAIN: an older snapshot (still "continue") must not undo the tap while the server catches up.
      if (v.phase === "continue" && v.log.length === o.logLen && currentPlayer(v).id === youId) v = continueGuess(v);
    } else if (v.phase === "guess" && v.log.length === o.logLen && currentPlayer(v).id === youId) {
      if (v.selected?.playerId !== o.playerId || v.selected.index !== o.index) {
        v = selectTile(v, o.playerId, o.index);
      }
    }
  }
  return v;
}

export function DaVinciPage() {
  const { user } = useAuth();
  const lobby = useLobby();
  const codaRoom = lobby.room?.game === "coda" ? lobby.room : null;
  const heldCoda = (!codaRoom && lobby.settlement?.game === "coda" ? lobby.settlement.view : null) as CodaState | null;
  useEffect(() => {
    setPlayMeta({ useJokers: true });
    return () => setPlayMeta({});
  }, []);
  const [blackN, setBlackN] = useState(2);
  const [whiteN, setWhiteN] = useState(2);
  const [seats, setSeats] = useState(2);
  const [state, setState] = useState<CodaState | null>(null);
  const [remain, setRemain] = useState(ARRANGE_MS / 1000);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [youId, setYouId] = useState<string | null>(null);
  const [rpsBeat, setRpsBeat] = useState(0);
  const endsAtRef = useRef<number | null>(null);
  const clockOffsetRef = useRef(0);
  const clockSamplesRef = useRef<number[]>([]);
  const optimisticRef = useRef<Optimistic[]>([]);
  /** Latest table the server confirmed, before any local optimistic overlay. */
  const serverViewRef = useRef<CodaState | null>(null);
  const prevLog = useRef(0);
  const online = Boolean(codaRoom);
  usePracticeAbandon("coda", !online && state ? state : null);
  const matching = Boolean(user && lobby.invites.some((i) => i.game === "coda" && i.fromId === user.id));

  const waiting = Boolean(state?.phase === "lobby");
  const playing = state !== null && !waiting;
  const openN = openingCount(waiting && state ? state.players.length : seats);

  function setTableSize(n: number) {
    setSeats(n);
    const next = openingCount(n);
    const black = Math.min(blackN, next);
    setBlackN(black);
    setWhiteN(next - black);
  }
  const you = state && (playing || waiting)
    ? (youId ? state.players.find((p) => String(p.id) === String(youId)) : state.players[0]) ?? state.players[0]
    : null;
  const others = playing && you ? state.players.filter((p) => p.id !== you.id) : [];
  const seated = you && state ? aroundYou(state.players, you.id) : { rival: null, left: null, right: null, partner: null };
  const rival = seated.rival ?? others[0] ?? null;
  const me = playing ? currentPlayer(state) : null;
  const arranging = Boolean(playing && state?.phase === "arrange");
  const opening = arranging && state?.resume === "draw";
  const rpsing = Boolean(playing && state?.phase === "rps");
  const myTurn = Boolean(you && me && me.id === you.id && state && state.phase !== "over" && !arranging && !rpsing);
  const humanRow = arranging && !opening && you && me?.id === you.id ? (state?.humanDraft ?? you.tiles) : (you?.tiles ?? []);
  const rivalRow = opening ? (state?.frozenRival ?? rival?.tiles ?? []) : (rival?.tiles ?? []);
  const myInsert = opening
    ? you?.stash ?? null
    : arranging && you && me?.id === you.id
      ? state?.pending ?? null
      : null;
  const insertOpts = myInsert ? insertIndices(humanRow, myInsert) : [];
  const autoSlot = myInsert
    ? opening
      ? (you && state?.stashSlots[you.id] !== undefined ? state.stashSlots[you.id]! : null)
      : (state?.pendingSlot ?? insertOpts[0] ?? 0)
    : null;
  const arrangeGaps = arranging && myInsert ? insertOpts : [];
  const teaching = useRule().game === "coda";
  const lesson = teaching ? lessonCoda(state, you?.id ?? youId) : null;
  useRuleLesson("coda", lesson);
  useRulePractice("coda", Boolean(codaRoom), () => {
    const open = openingCount(seats);
    const black = Math.floor(Math.random() * (open + 1));
    setBlackN(black);
    setWhiteN(open - black);
    setYouId("you");
    setFlash(null);
    setState(startCoda(true, black, open - black, seats));
  });
  const hotFor = (playerId: string) => {
    const aim = lesson?.aim ?? "";
    const prefix = `tile-${playerId}-`;
    return aim.startsWith(prefix) ? Number(aim.slice(prefix.length)) : null;
  };

  function dispatch(action: CodaAction) {
    if (codaRoom?.spectate) return;
    if (codaRoom) {
      // Show the player's own choice at once; the server stays the source of truth and
      // overlayOptimistic() keeps it from flickering back when an older snapshot lands.
      if (action.type === "slot" && state && you && arranging) {
        const openingNow = state.resume === "draw";
        const tile = openingNow ? you.stash : state.pending;
        if (tile) {
          optimisticRef.current.push({
            kind: "slot",
            at: Date.now(),
            arrangeId: state.arrangeId,
            tileId: action.tileId ?? tile.id,
            index: action.index,
            opening: openingNow,
            leftId: action.leftId ?? null,
            rightId: action.rightId ?? null,
          });
          setState((s) => (s ? setPendingSlot(s, action.index, you.id, action.tileId, action.leftId, action.rightId) : s));
        }
      } else if (action.type === "cancel" && state && myTurn) {
        setState((s) => (s ? cancelGuess(s) : s));
      } else if (action.type === "select" && state && myTurn && state.phase === "guess") {
        optimisticRef.current.push({
          kind: "select",
          at: Date.now(),
          playerId: action.playerId,
          index: action.index,
          logLen: state.log.length,
        });
        setState((s) => (s ? selectTile(s, action.playerId, action.index) : s));
      } else if (action.type === "continue" && state && myTurn && state.phase === "continue") {
        optimisticRef.current.push({ kind: "again", at: Date.now(), logLen: state.log.length });
        setState((s) => (s ? continueGuess(s) : s));
      }
      const send = () => lobby.sendAction(action);
      if ((action.type === "continue" || action.type === "stay") && state?.phase === "continue") {
        // HIT AGAIN / STAY are only valid in the "continue" phase, so repeating them is harmless.
        // A lost or failed request used to leave the table frozen with the button doing nothing.
        const sentLog = state.log.length;
        const sentArrange = state.arrangeId;
        const stuck = () => {
          const s = serverViewRef.current;
          return Boolean(s && s.phase === "continue" && s.log.length === sentLog && s.arrangeId === sentArrange);
        };
        const attempt = (left: number) => {
          send().catch(() => {
            if (left > 0) window.setTimeout(() => stuck() && attempt(left - 1), 400);
          });
          if (left > 0) window.setTimeout(() => stuck() && attempt(left - 1), 1500);
        };
        attempt(2);
        return;
      }
      send().catch(() => {});
      return;
    }
    if (action.type === "draw") setState((s) => (s ? drawCard(s, action.color) : s));
    else if (action.type === "select") setState((s) => (s ? selectTile(s, action.playerId, action.index) : s));
    else if (action.type === "guess") {
      if (!state || !you) return;
      const { next, flash: fx } = applyGuess(state, action.value, you.id);
      setState(next);
      if (fx) setFlash(fx);
    } else if (action.type === "continue") setState((s) => (s ? continueGuess(s) : s));
    else if (action.type === "cancel") setState((s) => (s ? cancelGuess(s) : s));
    else if (action.type === "stay") setState((s) => (s ? stay(s) : s));
    else if (action.type === "penalty") {
      if (!you) return;
      setFlash({ kind: "miss", playerId: you.id, index: action.index });
      setState((s) => (s ? payPenalty(s, action.index) : s));
    }
    else if (action.type === "slot") {
      setState((s) => (s ? setPendingSlot(s, action.index, you?.id, action.tileId, action.leftId, action.rightId) : s));
    }
    else if (action.type === "rps") setState((s) => (s ? playRps(s, action.throw, you?.id) : s));
    else if (action.type === "pick" || action.type === "ready") {
      setState((s) => (s && you ? applyAction(s, you.id, action) : s));
    }
  }

  useEffect(() => {
    if (!state?.rpsReveal) {
      setRpsBeat(0);
      return;
    }
    setRpsBeat(1);
    const t1 = window.setTimeout(() => setRpsBeat(2), 520);
    const t2 = window.setTimeout(() => setRpsBeat(3), 1040);
    const t3 = window.setTimeout(() => setRpsBeat(4), 1560);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [state?.rpsReveal]);

  useEffect(() => {
    if (!state?.rpsReveal || online) return;
    const t = window.setTimeout(() => setState((s) => (s ? finishRps(s) : s)), RPS_REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [state?.rpsReveal, online]);

  useEffect(() => {
    if (!arranging || codaRoom?.spectate) return;
    const roomEnds = online ? codaRoom?.endsAt ?? endsAtRef.current : null;
    // Never start a fresh 5s if the server deadline is missing or already past.
    const deadline = online ? (roomEnds ?? Date.now()) : Date.now() + ARRANGE_MS;
    // Online the countdown runs on the server clock, so a fast/slow device clock cannot end it early or late.
    const nowMs = () => Date.now() + (online ? clockOffsetRef.current : 0);
    const arrangeId = state?.arrangeId;
    let id = 0;
    let lastTick = 0;
    const tick = () => {
      const left = Math.max(0, deadline - nowMs());
      setRemain(left / 1000);
      if (left > 0) return;
      if (!online) {
        window.clearInterval(id);
        setState((s) => (s && s.phase === "arrange" ? finishArrange(s) : s));
        return;
      }
      // Online: never finish locally. Other players' rows are masked here, so a local guess put
      // their tile in the wrong slot and it jumped when the real table arrived. Ask the server
      // (it also wakes on its own at the deadline) and keep asking until it answers.
      const t = Date.now();
      if (t - lastTick >= 300) {
        lastTick = t;
        // Report the slot(s) this player is showing, in tap order. A last-second tap that is still in
        // flight (or arrived out of order) can then never leave the server on its default slot.
        const slots = optimisticRef.current
          .filter((o): o is Extract<Optimistic, { kind: "slot" }> => o.kind === "slot" && o.arrangeId === arrangeId)
          .map((o) => ({ index: o.index, tileId: o.tileId, leftId: o.leftId, rightId: o.rightId }));
        lobby.sendAction(slots.length ? { type: "tick", slots } : { type: "tick" }).catch(() => {});
      }
    };
    tick();
    id = window.setInterval(tick, 50);
    return () => window.clearInterval(id);
  }, [state?.arrangeId, arranging, online, codaRoom?.endsAt, codaRoom?.spectate]);

  useEffect(() => {
    if (!flash) return;
    if (flash.kind === "win" || flash.kind === "lose") return;
    const t = window.setTimeout(() => setFlash(null), 420);
    return () => window.clearTimeout(t);
  }, [flash]);

  useEffect(() => {
    if (!state || state.phase !== "over" || !state.winnerId || !you || codaRoom?.spectate) return;
    // Let the table flip every code before the win/lose banner.
    const t = window.setTimeout(() => {
      setFlash({ kind: state.winnerId === you.id ? "win" : "lose" });
    }, 2200);
    return () => window.clearTimeout(t);
  }, [state?.phase, state?.winnerId, you?.id, codaRoom?.spectate]);

  useEffect(() => {
    if (!state || online || heldCoda) return;
    if (!me || me.human || state.phase === "over" || arranging || state.phase === "rps" || state.phase === "lobby") return;
    let stop = false;
    (async () => {
      await wait(CPU_THINK_MS);
      if (stop) return;
      if (state.phase === "draw") {
        setState((s) => (s ? drawCard(s, aiDrawColor(s)) : s));
        return;
      }
      if (state.phase === "guess") {
        const g = aiGuess(state);
        if (!g) return;
        const locked =
          state.selected && state.selected.playerId === g.playerId && state.selected.index === g.index;
        if (!locked) {
          setState((s) => (s ? selectTile(s, g.playerId, g.index) : s));
          return;
        }
        await wait(220);
        if (stop) return;
        const { next, flash: fx } = applyGuess(state, g.value, you?.id ?? "");
        setState(next);
        if (fx) setFlash(fx);
        return;
      }
      if (state.phase === "continue") {
        await wait(240);
        if (stop) return;
        setState((s) => (s ? (aiShouldContinue(s) ? continueGuess(s) : stay(s)) : s));
        return;
      }
      if (state.phase === "penalty") {
        const index = aiPenaltyIndex(state);
        if (index < 0) return;
        setFlash({ kind: "miss", playerId: me.id, index });
        setState((s) => (s ? payPenalty(s, index) : s));
      }
    })();
    return () => {
      stop = true;
    };
  }, [state, me, arranging, online, heldCoda, you?.id]);

  const numbers = useMemo(() => Array.from({ length: 12 }, (_, i) => i), []);
  const openingDashLeft = you ? (you.stash ? 1 : 0) + (you.queue?.length ?? 0) : 0;
  const ownOpeningDash = Boolean(opening && you?.stash);
  const drawnTile = ownOpeningDash ? you?.stash ?? null : opening ? null : (state?.drawn ?? null);
  const showDrawn = Boolean(
    drawnTile &&
      (ownOpeningDash || myTurn || me?.id === you?.id || (arranging && drawnTile.revealed)),
  );
  const aimedRival = state?.selected && rival && state.selected.playerId === rival.id ? state.selected.index : undefined;
  const aimedYou = state?.selected && you && state.selected.playerId === you.id ? state.selected.index : undefined;
  const selectedTried = new Set(
    playing && state?.selected ? triedOnTile(state, state.selected.playerId, state.selected.index) : [],
  );
  const rpsReveal = state?.rpsReveal ?? null;
  const myRpsThrow = you ? state?.rpsThrows[you.id] : undefined;
  const rpsShown = rpsBeat >= 4 && Boolean(rpsReveal);
  const rpsPumping = rpsBeat >= 1 && rpsBeat <= 3 && Boolean(rpsReveal);
  const rpsPose = rpsPumping ? "pump" : rpsShown ? "show" : "idle";
  const youRpsKind: "fist" | RpsThrow =
    rpsShown && rpsReveal && you ? (rpsReveal.aId === you.id ? rpsReveal.a : rpsReveal.b) : "fist";
  const rivalRpsKind: "fist" | RpsThrow =
    rpsShown && rpsReveal && rival ? (rpsReveal.aId === rival.id ? rpsReveal.a : rpsReveal.b) : "fist";
  const youRpsWon =
    rpsShown && rpsReveal && rpsReveal.a !== rpsReveal.b && youRpsKind !== "fist" && rivalRpsKind !== "fist"
      ? rpsWinsThrow(youRpsKind, rivalRpsKind)
      : null;
  const rpsChant = rpsPumping ? RPS_CHANT[rpsBeat] : "vs";
  const rpsLocked = Boolean(myRpsThrow || rpsReveal);

  function setBlack(n: number) {
    const black = Math.max(0, Math.min(openN, n));
    setBlackN(black);
    setWhiteN(openN - black);
    if (waiting && you) dispatch({ type: "pick", black, white: openN - black });
  }

  function setWhite(n: number) {
    const white = Math.max(0, Math.min(openN, n));
    setWhiteN(white);
    setBlackN(openN - white);
    if (waiting && you) dispatch({ type: "pick", black: openN - white, white });
  }

  useEffect(() => {
    if (blackN + whiteN === openN) return;
    const black = Math.min(blackN, openN);
    const white = openN - black;
    setBlackN(black);
    setWhiteN(white);
    if (waiting && you) dispatch({ type: "pick", black, white });
  }, [openN]);

  function resetTable() {
    setFlash(null);
    setState(null);
    setYouId(null);
    endsAtRef.current = null;
    prevLog.current = 0;
    lobby.clearSettlement();
    if (codaRoom) void lobby.leave();
  }

  useLayoutEffect(() => {
    if (codaRoom || !heldCoda) return;
    setYouId(user?.id != null ? String(user.id) : null);
    setState(heldCoda);
  }, [codaRoom, heldCoda, user?.id]);

  useEffect(() => {
    if (!codaRoom) return;
    const view = codaRoom.view as CodaState;
    const angle = codaRoom.spectate ? lobby.playback.angle : "";
    const watched = angle && angle !== "watch" && view.players.some((p) => String(p.id) === String(angle));
    setYouId(watched ? String(angle) : user?.id != null ? String(user.id) : null);
    if (codaRoom.spectate) {
      optimisticRef.current = [];
      prevLog.current = view.log.length;
      setFlash(null);
      setState(view);
      endsAtRef.current = codaRoom.endsAt;
      return;
    }
    if (typeof codaRoom.serverNow === "number") {
      // Latency only ever makes (serverNow - local) too small, so the largest recent sample is the truest.
      const samples = clockSamplesRef.current;
      samples.push(codaRoom.serverNow - Date.now());
      if (samples.length > 8) samples.shift();
      clockOffsetRef.current = Math.max(...samples);
    }
    serverViewRef.current = view;
    const nowMs = Date.now();
    optimisticRef.current = optimisticRef.current.filter(
      (o) => nowMs - o.at <= (o.kind === "slot" ? ARRANGE_MS + 3000 : OPTIMISTIC_MS),
    );
    setState((prev) => {
      if (
        prev &&
        (prev.arrangeId > view.arrangeId ||
          (view.phase === "arrange" && prev.phase !== "arrange" && prev.arrangeId >= view.arrangeId))
      ) {
        return prev;
      }
      if (prev && view.log.length > prev.log.length) {
        const added = view.log.slice(prev.log.length);
        const sel = view.selected ?? prev.selected;
        if (added.some((l) => l.text.includes("guessed")) && sel) {
          setFlash({ kind: "hit", playerId: sel.playerId, index: sel.index });
        } else if (added.some((l) => l.text.includes("missed")) && sel) {
          setFlash({ kind: "miss", playerId: sel.playerId, index: sel.index });
        }
      }
      prevLog.current = view.log.length;
      const youKey = user?.id != null ? String(user.id) : null;
      const held = prev ? keepPlacedDashes(prev, view, youKey) : view;
      return overlayOptimistic(held, youKey, optimisticRef.current);
    });
    endsAtRef.current = codaRoom.endsAt;
  }, [codaRoom, user?.id, lobby.playback.angle]);

  return (
    <div className="page-wide coda-page">
      <div className="game-head">
        <div>
          <p className="kicker">01 / CODA</p>
          <h1>Da Vinci Code</h1>
        </div>
        <div className="row-actions">
          <RulesButton game="coda" />
          <button className="btn btn-ghost" type="button" onClick={() => resetTable()}>
            RESET
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void lobby.leaveHome()}>
            LEAVE
          </button>
        </div>
      </div>
      <div className={`game-layout${playing && state ? " coda-live" : ""}`}>
        <div
          className={`table table-coda ${flash ? `table-${flash.kind}` : ""}${
            playing && state?.phase === "over" && flash?.kind !== "win" && flash?.kind !== "lose" ? " table-showdown" : ""
          } ${playing && state && state.players.length > 2 ? "coda-multi" : ""}`}
        >
          <div className="coda-lamp" />
          <div className="coda-ring" />
          {!playing || !you || !state || others.length < 1 ? (
            <>
            <LobbyDecor game="coda" />
            <div className="coda-deal">
              <p className="kicker">{waiting ? "TABLE" : matching ? "INVITE" : "OPENING DRAW"}</p>
              <h2>{waiting ? `Table ${state?.players.length ?? 0}/4` : matching ? "Invite pending" : "Opening draw"}</h2>
              <p>
                {waiting
                  ? (state as { matched?: boolean } | null)?.matched
                    ? "Table is open. Each player picks black and white, then Ready. The game starts when everyone is ready."
                    : `Each player picks black and white (${openN} total${state && state.players.length >= 4 ? " · 4 players" : ""}), then Ready. Add CPUs or invite, then everyone Ready at 2+.`
                  : matching
                    ? "Waiting for them to accept."
                    : `Open a table, add CPUs or invite. 2–4 players. 4 players start with 3 tiles; otherwise ${openN}.`}
              </p>
              {waiting && state ? (
                <ul className="lobby-roster">
                  {state.players.map((p, i) => (
                    <li key={p.id}>
                      <SeatTalk playerId={p.id} name={p.name} />
                      <span>
                        {seatTag(p, i, state.players[0]?.id)}
                        {" · "}
                        black {p.black ?? 2} · white {p.white ?? 2}
                        {p.ready ? " · ready" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {!matching || waiting ? (
                <>
                  <div className="deal-colors">
                    <div className="deal-color black">
                      <span>BLACK</span>
                      <div className="deal-step">
                        <button type="button" disabled={blackN <= 0} onClick={() => setBlack(blackN - 1)}>
                          −
                        </button>
                        <b>{blackN}</b>
                        <button type="button" disabled={blackN >= openN} onClick={() => setBlack(blackN + 1)}>
                          +
                        </button>
                      </div>
                    </div>
                    <div className="deal-color white">
                      <span>WHITE</span>
                      <div className="deal-step">
                        <button type="button" disabled={whiteN <= 0} onClick={() => setWhite(whiteN - 1)}>
                          −
                        </button>
                        <b>{whiteN}</b>
                        <button type="button" disabled={whiteN >= openN} onClick={() => setWhite(whiteN + 1)}>
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="deal-preview" aria-hidden>
                    {Array.from({ length: blackN }, (_, i) => (
                      <MahjongTile key={`b-${i}`} tile={{ color: "black", value: 0, revealed: false }} hide mini />
                    ))}
                    {Array.from({ length: whiteN }, (_, i) => (
                      <MahjongTile key={`w-${i}`} tile={{ color: "white", value: 0, revealed: false }} hide mini />
                    ))}
                  </div>
                  {!waiting ? (
                    <div className="deal-seats" role="group" aria-label="Players">
                      {[2, 3, 4].map((n) => (
                        <button
                          key={n}
                          className={`btn ${seats === n ? "" : "btn-ghost"}`}
                          type="button"
                          onClick={() => setTableSize(n)}
                        >
                          {n}P{n === 4 ? " · 3 tiles" : ""}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <MixedCpuBar
                    game="coda"
                    meta={{ useJokers: true }}
                    cpus={seats - 1}
                    onCpus={(n) => setTableSize(n + 1)}
                    onPractice={() => {
                      setYouId("you");
                      setState(startCoda(true, blackN, whiteN, seats));
                    }}
                  />
                  <div className="row-actions" style={{ justifyContent: "center" }}>
                    {waiting ? (
                      <button className="btn" type="button" disabled={Boolean(you?.ready)} onClick={() => dispatch({ type: "ready" })}>
                        {you?.ready ? "Waiting for others" : "Ready"}
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <button className="btn btn-ghost" type="button" onClick={resetTable}>
                  Cancel invite
                </button>
              )}
            </div>
            </>
          ) : (
            <>
          {seated.partner ? (
            <OppSeat
              player={seated.partner}
              className="seat-partner"
              tiles={seated.partner.tiles}
              opening={opening}
              lockSize={Boolean(seated.left)}
              turn={me?.id === seated.partner.id}
              flash={flash}
              fresh={state.fresh}
              selectedIndex={state.selected?.playerId === seated.partner.id ? state.selected.index : undefined}
              guesses={guessesOnRow(state, seated.partner.id, seated.partner.tiles)}
              onTile={(i) => myTurn && state.phase === "guess" && dispatch({ type: "select", playerId: seated.partner!.id, index: i })}
              hotTile={hotFor(seated.partner.id)}
            />
          ) : null}
          {seated.rival ? (
            <OppSeat
              player={seated.rival}
              className="seat-rival"
              tiles={rivalRow}
              opening={opening}
              lockSize={Boolean(seated.left)}
              turn={me?.id === seated.rival.id}
              flash={flash}
              fresh={state.fresh}
              selectedIndex={aimedRival}
              guesses={guessesOnRow(state, seated.rival.id, rivalRow)}
              onTile={(i) => myTurn && state.phase === "guess" && dispatch({ type: "select", playerId: seated.rival!.id, index: i })}
              hotTile={hotFor(seated.rival.id)}
            />
          ) : null}
          {seated.left ? (
            <OppSeat
              player={seated.left}
              className="seat-left"
              tiles={seated.left.tiles}
              opening={opening}
              lockSize={Boolean(seated.left)}
              turn={me?.id === seated.left.id}
              flash={flash}
              fresh={state.fresh}
              selectedIndex={state.selected?.playerId === seated.left.id ? state.selected.index : undefined}
              guesses={guessesOnRow(state, seated.left.id, seated.left.tiles)}
              onTile={(i) => myTurn && state.phase === "guess" && dispatch({ type: "select", playerId: seated.left!.id, index: i })}
              hotTile={hotFor(seated.left.id)}
            />
          ) : null}

          <div className="center-well">
            <div className="coda-center-tools">
              <div className={`coda-tool ${arranging ? "" : "is-idle"}`}>
                <div className="arrange-clock" aria-live={arranging ? "polite" : "off"}>
                  <svg viewBox="0 0 100 100" aria-hidden="true">
                    <circle className="arrange-track" cx="50" cy="50" r="40" />
                    <circle
                      className="arrange-progress"
                      cx="50"
                      cy="50"
                      r="40"
                      strokeDasharray={2 * Math.PI * 40}
                      strokeDashoffset={2 * Math.PI * 40 * (1 - Math.max(0, Math.min(1, remain / (ARRANGE_MS / 1000))))}
                    />
                  </svg>
                  <div className="arrange-clock-face">
                    <b>{arranging ? Math.ceil(remain) : 5}</b>
                    <span>{opening ? "Opening" : "Insert"}</span>
                  </div>
                </div>
              </div>
              <div className={`coda-tool ${arranging ? "is-idle" : ""}`}>
                <div className="draw-picks">
                  <DeckStack count={state.deck.length} label="Deck" />
                  <div className="draw-colors">
                    {(["black", "white"] as const).map((color) => {
                      const n = deckCounts(state)[color];
                      const canDraw = state.phase === "draw" && myTurn && n > 0;
                      return (
                        <button
                          key={color}
                          className={mark(teaching, lesson?.aim, `draw-${color}`, `btn draw-color-btn ${color}`)}
                          type="button"
                          disabled={!canDraw}
                          onClick={() => dispatch({ type: "draw", color })}
                        >
                          Draw {color === "black" ? "black" : "white"} · {n}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
            <div className="hand-card">
              <div className="seat-label">{ownOpeningDash || (arranging && !opening) ? "To insert" : "Drawn tile"}</div>
              {showDrawn && drawnTile ? (
                <MahjongTile
                  tile={drawnTile}
                  hide={!ownOpeningDash && !drawnTile.revealed && String(me?.id) !== String(you.id)}
                />
              ) : (
                <span className="mj stand face-down black dim" aria-hidden />
              )}
            </div>
          </div>

          {seated.right ? (
            <OppSeat
              player={seated.right}
              className="seat-right"
              tiles={seated.right.tiles}
              opening={opening}
              lockSize={Boolean(seated.left)}
              turn={me?.id === seated.right.id}
              flash={flash}
              fresh={state.fresh}
              selectedIndex={state.selected?.playerId === seated.right.id ? state.selected.index : undefined}
              guesses={guessesOnRow(state, seated.right.id, seated.right.tiles)}
              onTile={(i) => myTurn && state.phase === "guess" && dispatch({ type: "select", playerId: seated.right!.id, index: i })}
              hotTile={hotFor(seated.right.id)}
            />
          ) : null}

          <div className="seat seat-you">
            <div className="seat-plaque you">
              <SeatTalk playerId={you.id} name={you.name} />
              <span>
                {you.out ? (you.tiles.length > 0 && you.tiles.every((t) => t.revealed) ? "OUT" : "LEFT") : opening ? "Arrange" : arranging ? "Insert" : me?.id === you.id ? "Turn" : "Wait"}
              </span>
            </div>
            <div className="tiles-wrap">
              <OrderCue dir="right" />
              <Row
                tiles={humanRow}
                hide={false}
                downRevealed
                playerId={you.id}
                selectedIndex={aimedYou}
                flash={flash}
                reserveSlot
                fresh={state.fresh}
                gaps={arrangeGaps}
                hotGap={lesson?.aim?.startsWith("gap-") ? Number(lesson.aim.slice(4)) : null}
                hotTile={lesson?.aim?.startsWith("penalty-") ? Number(lesson.aim.slice(8)) : null}
                ghostAt={myInsert ? autoSlot : null}
                lockSize={Boolean(seated.left)}
                markHidden={Boolean(myTurn && state.phase === "penalty")}
                guesses={guessesOnRow(state, you.id, humanRow)}
                onTile={(i) => {
                  if (!myTurn || state.phase !== "penalty") return;
                  const tile = you.tiles[i];
                  if (!tile || tile.revealed) return;
                  dispatch({ type: "penalty", index: i });
                }}
                onGap={(i) => {
                  if (!arranging || !myInsert) return;
                  dispatch({
                    type: "slot",
                    index: i,
                    tileId: myInsert.id,
                    leftId: humanRow[i - 1]?.id ?? null,
                    rightId: humanRow[i]?.id ?? null,
                  });
                }}
              />
            </div>
          </div>

          {rpsing && you && rival && state ? (
            <div className="coda-deal coda-rps">
              <p className="kicker">Rock paper scissors</p>
              <div className="rps-arena">
                <div className="rps-side rival">
                  <span className="rps-name">{rival.name}</span>
                  <RpsHand
                    key={`rival-${rpsBeat}-${rivalRpsKind}`}
                    kind={rivalRpsKind}
                    side="rival"
                    pose={rpsPose}
                    won={youRpsWon === null ? null : !youRpsWon}
                  />
                </div>
                <div key={rpsBeat} className={`rps-mid${rpsPumping ? " chant" : ""}`} aria-live="polite">
                  {rpsChant}
                </div>
                <div className="rps-side you">
                  <RpsHand
                    key={`you-${rpsBeat}-${youRpsKind}`}
                    kind={youRpsKind}
                    side="you"
                    pose={rpsPose}
                    won={youRpsWon}
                  />
                  <span className="rps-name">{you.name}</span>
                </div>
              </div>
              <p>{rpsCaption(rpsReveal, myRpsThrow, rpsLocked, rpsShown, you.id)}</p>
              <div className="rps-row">
                {RPS_CHOICES.map((c) => (
                  <button
                    key={c.id}
                    className={mark(teaching, lesson?.aim, `rps-${c.id}`, `rps-pick${myRpsThrow === c.id ? " on" : ""}`)}
                    type="button"
                    disabled={rpsLocked}
                    onClick={() => dispatch({ type: "rps", throw: c.id })}
                  >
                    <HandShape kind={c.id} />
                    <b>{c.label}</b>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {flash ? (
            <div className={`coda-burst ${flash.kind}`} aria-live="assertive">
              <div>
                <strong>{BURST[flash.kind].title}</strong>
                <span>{BURST[flash.kind].sub}</span>
                {(flash.kind === "win" || flash.kind === "lose") && (
                  <button className="btn burst-again" type="button" onClick={resetTable}>
                    Play again
                  </button>
                )}
              </div>
            </div>
          ) : null}
            </>
          )}
        </div>

        {playing && state ? <div className="coda-dock">
        <aside className="side coda-panel">
          <div>
            <h3>STATUS</h3>
            <p className="status-line">
              {matching
                ? statusText(state ?? ({} as CodaState), false, remain, true)
                : waiting && state
                  ? statusText(state, false, remain, false)
                  : playing && state
                    ? statusText(state, myTurn, remain, false, ownOpeningDash, openingDashLeft)
                    : `Opening mix: black ${blackN} · white ${whiteN}${seats > 2 ? ` · ${seats}P` : ""}`}
            </p>
          </div>
          {playing && state && (state.phase === "draw" || state.phase === "guess" || state.phase === "continue" || state.phase === "penalty") ? (
            <div className="coda-play-actions">
              <div>
                <h3>
                  {state.phase === "penalty"
                    ? "Knock down · tap one of your hidden tiles"
                    : `Guess ${state.selected ? "· locked" : "· tap a hidden tile first"}`}
                </h3>
                <div className="pad">
                  {numbers.map((n) => {
                    const used = selectedTried.has(n);
                    const canGuess = state.phase === "guess" && myTurn && Boolean(state.selected) && !used;
                    return (
                      <button
                        key={n}
                        type="button"
                        className={mark(teaching, lesson?.aim, `guess-${n}`, used ? "tried" : "")}
                        disabled={!canGuess}
                        onClick={() => dispatch({ type: "guess", value: n })}
                      >
                        {n}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={mark(teaching, lesson?.aim, "guess-joker", selectedTried.has("joker") ? "tried" : "")}
                    disabled={!(state.phase === "guess" && myTurn && state.selected) || selectedTried.has("joker")}
                    onClick={() => dispatch({ type: "guess", value: "joker" })}
                  >
                    -
                  </button>
                </div>
              </div>
              <div className="row-actions coda-continue">
                <button
                  className={mark(teaching, lesson?.aim, "continue", "btn btn-go")}
                  type="button"
                  disabled={!(state.phase === "continue" && myTurn)}
                  onClick={() => dispatch({ type: "continue" })}
                >
                  HIT AGAIN
                </button>
                {state.phase === "guess" && state.again && myTurn ? (
                  <button className="btn btn-ghost" type="button" onClick={() => dispatch({ type: "cancel" })}>
                    Cancel
                  </button>
                ) : null}
                <button
                  className={mark(teaching, lesson?.aim, "stay", "btn btn-gold")}
                  type="button"
                  disabled={!(state.phase === "continue" && myTurn)}
                  onClick={() => dispatch({ type: "stay" })}
                >
                  {state.drawn ? "STAY" : "END TURN"}
                </button>
              </div>
            </div>
          ) : null}
          <div>
            <h3>LOG</h3>
            <div className="log">
              {playing && state
                ? [...state.log].reverse().map((l) => (
                    <div key={l.id} className={l.tone}>
                      {l.text}
                    </div>
                  ))
                : null}
            </div>
          </div>
        </aside>
        </div> : null}
      </div>
    </div>
  );
}
