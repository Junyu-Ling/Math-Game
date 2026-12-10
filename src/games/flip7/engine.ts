import { shuffle, uid } from "../../lib/shuffle";

export type FlipKind = "number" | "plus" | "double" | "freeze" | "flip3" | "chance";

export type FlipCard = {
  id: string;
  kind: FlipKind;
  value?: number;
};

export type FlipPlayer = {
  id: string;
  name: string;
  human: boolean;
  total: number;
  area: FlipCard[];
  status: "active" | "stayed" | "bust" | "flip7" | "left";
  pendingFreeze: boolean;
  pendingFlip3: number;
  /** This player's next natural turn was already taken by an immediate Flip Three. */
  skipTurn: boolean;
};

export type FlipPhase = "lobby" | "action" | "target" | "roundEnd" | "over";

export type FlipLog = { id: string; text: string; tone?: "you" | "ai" | "bad" };

export type FlipDrawNote = "saved" | "bust" | "discard";

export type FlipDraw = {
  id: string;
  kind: FlipKind;
  value?: number;
  note?: FlipDrawNote;
  /** Number-card sum already held when this draw busted. Second Chance saves count too. */
  at?: number;
};

export type FlipRoundResult = "stay" | "bust" | "flip7" | "freeze";

export type FlipRoundRecord = {
  round: number;
  draws: FlipDraw[];
  result?: FlipRoundResult;
  score?: number;
};

/** Solo practice log of number cards drawn, grouped by round. */
export type FlipSoloRecord = {
  rounds: FlipRoundRecord[];
};

export type FlipState = {
  players: FlipPlayer[];
  deck: FlipCard[];
  discard: FlipCard[];
  turn: number;
  round: number;
  phase: FlipPhase;
  pendingAction: "freeze" | "flip3" | null;
  lastCard: FlipCard | null;
  winnerId: string | null;
  log: FlipLog[];
  goal: number;
  /** Increments once per accepted hit / stay / target so a double submit can be ignored. */
  ply?: number;
  /** Recent client action ids. A retry of the same id must not draw again. */
  recentActionIds?: string[];
  /** Turn indexes to restore after an immediate Flip Three sequence. */
  resume: number[];
  /** Present only in solo practice. */
  record?: FlipSoloRecord;
  burst: {
    playerId: string;
    id: string;
    kind: "bust" | "save" | "freeze" | "flip7";
    saveCard?: FlipCard;
    /** Cards that were in the area when this bust happened (shown, then the boom). */
    held?: FlipCard[];
  } | null;
};

export const FLIP_MAX = 16;

function deckBuild(): FlipCard[] {
  const cards: FlipCard[] = [];
  cards.push({ id: uid("f"), kind: "number", value: 0 });
  for (let n = 1; n <= 12; n++) {
    for (let i = 0; i < n; i++) cards.push({ id: uid("f"), kind: "number", value: n });
  }
  for (const n of [2, 4, 6, 8, 10]) {
    cards.push({ id: uid("f"), kind: "plus", value: n });
  }
  cards.push({ id: uid("f"), kind: "double" });
  for (let i = 0; i < 3; i++) {
    cards.push({ id: uid("f"), kind: "freeze" });
    cards.push({ id: uid("f"), kind: "flip3" });
    cards.push({ id: uid("f"), kind: "chance" });
  }
  return shuffle(cards);
}

export function cardLabel(card: FlipCard): string {
  if (card.kind === "number") return String(card.value);
  if (card.kind === "plus") return `+${card.value}`;
  if (card.kind === "double") return "×2";
  if (card.kind === "freeze") return "FREEZE";
  if (card.kind === "flip3") return "FLIP 3";
  return "2ND";
}

export function areaScore(area: FlipCard[]): { score: number; numbers: number; flip7: boolean } {
  const numbers = area.filter((c) => c.kind === "number");
  const plus = area.filter((c) => c.kind === "plus").reduce((s, c) => s + (c.value ?? 0), 0);
  const doubles = area.filter((c) => c.kind === "double").length;
  let score = numbers.reduce((s, c) => s + (c.value ?? 0), 0) + plus;
  for (let i = 0; i < doubles; i++) score *= 2;
  const flip7 = new Set(numbers.map((c) => c.value)).size >= 7;
  if (flip7) score += 15;
  return { score, numbers: numbers.length, flip7 };
}

/** Standing + unbanked round score for active players. */
export function liveTotal(p: FlipPlayer): number {
  if (p.status === "active") return p.total + areaScore(p.area).score;
  return p.total;
}

export function numberPower(area: FlipCard[]): number {
  return area.filter((c) => c.kind === "number").reduce((s, c) => s + (c.value ?? 0), 0);
}

function emptySeat(p: { id: string; name: string; human?: boolean }): FlipPlayer {
  return {
    id: p.id,
    name: p.name,
    human: p.human !== false,
    total: 0,
    area: [],
    status: "active",
    pendingFreeze: false,
    pendingFlip3: 0,
    skipTurn: false,
  };
}

export function startFlip7Lobby(people: Array<{ id: string; name: string; human?: boolean }>): FlipState {
  const players = people.slice(0, FLIP_MAX).map(emptySeat);
  return {
    players,
    deck: [],
    discard: [],
    turn: 0,
    round: 1,
    phase: "lobby",
    pendingAction: null,
    lastCard: null,
    winnerId: null,
    goal: 200,
    ply: 0,
    resume: [],
    burst: null,
    log: [{ id: uid("l"), text: `Table ${players.length}. Add CPUs or invite, then start with 2+ players.` }],
  };
}

export function startFlip7Table(people: Array<{ id: string; name: string; human?: boolean }>): FlipState {
  const seated = people.slice(0, FLIP_MAX);
  if (!seated.length) return startFlip7Lobby(seated);
  const players = seated.map(emptySeat);
  return {
    players,
    deck: deckBuild(),
    discard: [],
    turn: 0,
    round: 1,
    phase: "action",
    pendingAction: null,
    lastCard: null,
    winnerId: null,
    goal: 200,
    ply: 0,
    resume: [],
    burst: null,
    log: [{ id: uid("l"), text: `${players.map((p) => p.name).join(" · ")}. Hit / Stay. First to 200.` }],
  };
}

export function startFlip7Duel(a: { id: string; name: string }, b: { id: string; name: string }): FlipState {
  return startFlip7Table([a, b]);
}

const CPU_NAMES = ["CPU", "CPU 2", "CPU 3", "CPU 4", "CPU 5", "CPU 6", "CPU 7", "CPU 8", "CPU 9", "CPU 10", "CPU 11", "CPU 12", "CPU 13", "CPU 14", "CPU 15"];

export function startFlip7(seats = 2): FlipState {
  const n = Math.max(1, Math.min(FLIP_MAX, Math.floor(seats) || 2));
  return startFlip7Table(
    Array.from({ length: n }, (_, i) => ({
      id: i === 0 ? "you" : `cpu-${i}`,
      name: i === 0 ? "YOU" : CPU_NAMES[i - 1]!,
      human: i === 0,
    })),
  );
}

/** Local guest practice — you vs one CPU. */
export function startFlip7Practice(): FlipState {
  return startFlip7(2);
}

/** Local guest practice — you alone. Freeze and Flip Three land on you. */
export function startFlip7Solo(): FlipState {
  const state = startFlip7(1);
  return {
    ...state,
    record: { rounds: [{ round: 1, draws: [] }] },
    log: [{ id: uid("l"), text: "Solo practice. Hit or stay. Score keeps going past 200. An empty deck stays the round, then a new deck is dealt." }],
  };
}

function numberSum(area: FlipCard[]): number {
  return area.filter((c) => c.kind === "number").reduce((sum, c) => sum + (c.value ?? 0), 0);
}

function pushDraw(state: FlipState, card: FlipCard, note?: FlipDrawNote, at?: number): FlipState {
  if (!state.record || card.kind !== "number") return state;
  const draw: FlipDraw = {
    id: card.id,
    kind: card.kind,
    value: card.value,
    ...(note ? { note } : {}),
    ...(at != null ? { at } : {}),
  };
  const rounds = state.record.rounds;
  const last = rounds[rounds.length - 1];
  const nextRounds =
    last && !last.result
      ? rounds.map((r, i) => (i === rounds.length - 1 ? { ...r, draws: [...r.draws, draw] } : r))
      : [...rounds, { round: state.round, draws: [draw] }];
  return { ...state, record: { rounds: nextRounds } };
}

function sealRecord(state: FlipState, result: FlipRoundResult, score: number): FlipState {
  if (!state.record) return state;
  const rounds = state.record.rounds;
  if (!rounds.length) {
    return { ...state, record: { rounds: [{ round: state.round, draws: [], result, score }] } };
  }
  return {
    ...state,
    record: {
      rounds: rounds.map((r, i) => (i === rounds.length - 1 && !r.result ? { ...r, result, score } : r)),
    },
  };
}

function openRecordRound(state: FlipState): FlipState {
  if (!state.record) return state;
  const rounds = state.record.rounds;
  const last = rounds[rounds.length - 1];
  if (last && last.round === state.round && !last.result) return state;
  return { ...state, record: { rounds: [...rounds, { round: state.round, draws: [] }] } };
}

export function viewFlip7(state: FlipState, _viewerId: string): FlipState {
  return {
    ...state,
    deck: state.deck.map((_, i) => ({ id: `hidden-flip-${i}`, kind: "number" as const, value: 0 })),
  };
}

export function currentFlip(state: FlipState): FlipPlayer {
  return state.players[state.turn] ?? state.players[0]!;
}

export function activePlayers(state: FlipState): FlipPlayer[] {
  return state.players.filter((p) => p.status === "active");
}

function hasSecondChance(area: FlipCard[]): boolean {
  return area.some((c) => c.kind === "chance");
}

function solo(state: FlipState): boolean {
  return state.players.length === 1;
}

/** A row that already busted or made Flip 7 must not keep those cards and stay active. */
function areaFault(area: FlipCard[]): "bust" | "flip7" | null {
  const numbers = area.filter((c) => c.kind === "number").map((c) => c.value);
  const unique = new Set(numbers);
  if (numbers.length !== unique.size) return "bust";
  if (unique.size >= 7) return "flip7";
  return null;
}

function takeCard(state: FlipState): { state: FlipState; card: FlipCard } {
  let deck = state.deck;
  let discard = state.discard;
  if (deck.length === 0 && !solo(state)) {
    deck = shuffle(discard);
    discard = [];
  }
  const card = deck[0];
  if (!card) throw new Error("empty");
  return { state: { ...state, deck: deck.slice(1), discard }, card };
}

function withPlayer(state: FlipState, id: string, fn: (p: FlipPlayer) => FlipPlayer): FlipState {
  return { ...state, players: state.players.map((p) => (p.id === id ? fn(p) : p)) };
}

export function hit(state: FlipState): FlipState {
  if (state.phase !== "action") return state;
  const me = currentFlip(state);
  if (me.status !== "active") return handoff(state);
  // A previous hit already put a bust or Flip 7 on the table and skipped the settle.
  // Draw nothing else — finish that row first.
  if (areaFault(me.area)) return afterHit(state, me.id);
  if (solo(state) && state.deck.length === 0) return stay(state);
  // Clear prior FX so a new bust boom can mount cleanly.
  const pulled = takeCard({ ...state, burst: null });
  const card = pulled.card;
  let next = pulled.state;
  next.lastCard = card;
  const numbers = me.area.filter((c) => c.kind === "number").map((c) => c.value);
  const bust = card.kind === "number" && numbers.includes(card.value);
  const whoTone = me.human ? "you" : "ai";

  if (bust) {
    const at = numberSum(me.area);
    const chance = me.area.find((c) => c.kind === "chance");
    if (chance) {
      const area = me.area.filter((c) => c.id !== chance.id);
      next = withPlayer(next, me.id, (p) => ({ ...p, area, pendingFlip3: Math.max(0, p.pendingFlip3 - 1) }));
      next = pushDraw(next, card, "saved", at);
      next.discard = [...next.discard, chance, card];
      next.burst = { playerId: me.id, id: uid("boom"), kind: "save", saveCard: chance };
      next.log = [...next.log, { id: uid("l"), text: `${me.name} hits a duplicate ${card.value}. Second Chance saves the round.`, tone: whoTone }];
      return afterHit(next, me.id);
    }
    next = withPlayer(next, me.id, (p) => ({ ...p, area: [], status: "bust", pendingFlip3: 0 }));
    next = sealRecord(pushDraw(next, card, "bust", at), "bust", 0);
    next.discard = [...next.discard, ...me.area, card];
    next.burst = { playerId: me.id, id: uid("boom"), kind: "bust", saveCard: card, held: me.area.slice() };
    next.log = [...next.log, { id: uid("l"), text: `${me.name} busts (duplicate ${card.value}). Round scores 0.`, tone: "bad" }];
    return handoff(next);
  }

  if (card.kind === "chance" && hasSecondChance(me.area)) {
    next = withPlayer(next, me.id, (p) => ({ ...p, pendingFlip3: Math.max(0, p.pendingFlip3 - 1) }));
    next = pushDraw(next, card, "discard");
    next.discard = [...next.discard, card];
    next.log = [...next.log, { id: uid("l"), text: `${me.name} already has Second Chance. The extra is discarded.`, tone: whoTone }];
    return afterHit(next, me.id);
  }

  next = pushDraw(next, card);
  next = withPlayer(next, me.id, (p) => ({
    ...p,
    area: [...p.area, card],
    pendingFlip3: Math.max(0, p.pendingFlip3 - 1),
  }));
  next.log = [...next.log, { id: uid("l"), text: `${me.name} flips ${cardLabel(card)}.`, tone: whoTone }];

  if (card.kind === "freeze" || card.kind === "flip3") {
    const aimed: FlipState = { ...next, phase: "target", pendingAction: card.kind };
    const live = activePlayers(aimed);
    if (live.length <= 1) return applyTarget(aimed, me.id);
    return aimed;
  }
  return afterHit(next, me.id);
}

function afterHit(state: FlipState, playerId: string): FlipState {
  const me = state.players.find((p) => p.id === playerId);
  if (!me) return state;
  // Freeze-on-self has already stayed. Still hand the turn off; only an active row can bust or Flip 7.
  const numbers = me.area.filter((c) => c.kind === "number").map((c) => c.value);
  const unique = new Set(numbers);
  if (me.status === "active" && numbers.length !== unique.size) {
    const dupValue = numbers.find((n, i) => numbers.indexOf(n) !== i);
    const dupCard =
      [...me.area].reverse().find((c) => c.kind === "number" && c.value === dupValue) ?? me.area[me.area.length - 1]!;
    const held = me.area.filter((c) => c.id !== dupCard.id);
    const at = numberSum(held);
    let next = withPlayer(state, me.id, (p) => ({ ...p, area: [], status: "bust", pendingFlip3: 0 }));
    next = sealRecord(pushDraw(next, dupCard, "bust", at), "bust", 0);
    next.discard = [...next.discard, ...me.area];
    next.burst = { playerId: me.id, id: uid("boom"), kind: "bust", saveCard: dupCard, held };
    next.log = [...next.log, { id: uid("l"), text: `${me.name} busts (duplicate ${dupCard.value}). Round scores 0.`, tone: "bad" }];
    return handoff(next);
  }
  const scored = areaScore(me.area);
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (me.status === "active" && scored.flip7) {
    let next = withPlayer(state, me.id, (p) => ({
      ...p,
      status: "flip7" as const,
      total: p.total + scored.score,
      area: [],
    }));
    next.discard = [...next.discard, ...me.area];
    next.burst = { playerId: me.id, id: uid("boom"), kind: "flip7" };
    next = sealRecord(next, "flip7", scored.score);
    next.log = [...next.log, { id: uid("l"), text: `${me.name} Flip 7! +${scored.score} (includes +15 bonus).`, tone: "you" }];
    next = checkWin(next, me.id);
    if (next.phase === "over") return next;
    return handoff({ ...next, turn: idx });
  }
  const parked = { ...state, turn: Math.max(0, idx), phase: "action" as const };
  if (solo(state) && state.deck.length === 0 && me.status === "active") return stay(parked);
  if (me.pendingFlip3 > 0 && me.status === "active") return parked;
  return handoff(parked);
}

export function stay(state: FlipState): FlipState {
  if (state.phase !== "action") return state;
  const me = currentFlip(state);
  const deckEmpty = solo(state) && state.deck.length === 0;
  if (me.pendingFlip3 > 0 && !deckEmpty) return hit(state);
  const scored = areaScore(me.area).score;
  let next = withPlayer({ ...state, burst: null }, me.id, (p) => ({ ...p, area: [], status: "stayed", total: p.total + scored, pendingFlip3: 0 }));
  next = sealRecord(next, "stay", scored);
  next.discard = [...next.discard, ...me.area];
  next.log = [
    ...next.log,
    {
      id: uid("l"),
      text: deckEmpty ? `${me.name} stays. The deck is empty. Round +${scored}.` : `${me.name} stays. Round +${scored}.`,
      tone: me.human ? "you" : "ai",
    },
  ];
  next = checkWin(next, me.id);
  if (next.phase === "over") return next;
  return handoff(next);
}

/** After a forced Flip Three, go back to whoever played it, then pass the turn. */
function handoff(state: FlipState): FlipState {
  const stack = state.resume ?? [];
  if (!stack.length) return advance(state);
  const back = stack[stack.length - 1]!;
  const restored: FlipState = {
    ...state,
    turn: back,
    resume: stack.slice(0, -1),
    phase: "action",
    pendingAction: null,
  };
  const caster = restored.players[back];
  if (caster && caster.status === "active" && caster.pendingFlip3 > 0) return restored;
  return advance(restored);
}

export function applyTarget(state: FlipState, targetId: string): FlipState {
  if (state.phase !== "target" || !state.pendingAction) return state;
  const me = currentFlip(state);
  const live = activePlayers(state);
  const forced = live.length <= 1 ? me.id : targetId;
  const target = state.players.find((p) => p.id === forced);
  if (!target || target.status !== "active") return state;
  const action = state.pendingAction;
  const onSelf = target.id === me.id;
  let next = state;
  if (action === "freeze") {
    const scored = areaScore(target.area).score;
    const hadChance = hasSecondChance(target.area);
    next = withPlayer(next, target.id, (p) => ({
      ...p,
      pendingFreeze: false,
      pendingFlip3: 0,
      status: "stayed",
      total: p.total + scored,
      area: [],
    }));
    next.discard = [...next.discard, ...target.area];
    next = sealRecord(next, "freeze", scored);
    next.burst = { playerId: target.id, id: uid("boom"), kind: "freeze" };
    next.log = [
      ...next.log,
      {
        id: uid("l"),
        text: `${
          onSelf ? `${me.name} freezes themselves and banks +${scored}.` : `${me.name} freezes ${target.name} · +${scored}.`
        }${hadChance ? " Second Chance cannot block Freeze." : ""}`,
      },
    ];
    next.pendingAction = null;
    next.phase = "action";
    next = checkWin(next, target.id);
    if (next.phase === "over") return next;
    return afterHit(next, me.id);
  }
  next = withPlayer(next, target.id, (p) => ({
    ...p,
    pendingFlip3: p.pendingFlip3 + 3,
    skipTurn: onSelf ? p.skipTurn : true,
  }));
  next.log = [
    ...next.log,
    {
      id: uid("l"),
      text: onSelf
        ? `${me.name} uses Flip Three on themselves and flips three now.`
        : `${me.name} uses Flip Three on ${target.name}. ${target.name} flips three now.`,
    },
  ];
  next.pendingAction = null;
  next.phase = "action";
  if (!onSelf) {
    const targetIdx = next.players.findIndex((p) => p.id === target.id);
    const myIdx = Math.max(0, next.players.findIndex((p) => p.id === me.id));
    if (targetIdx >= 0) {
      return { ...next, turn: targetIdx, resume: [...(next.resume ?? []), myIdx] };
    }
  }
  return afterHit(next, me.id);
}

function checkWin(state: FlipState, _playerId: string): FlipState {
  return state;
}

/** After the round, the highest score of 200 or more wins. A tie plays on. */
function awardIfGoal(state: FlipState): FlipState | null {
  if (solo(state)) return null;
  const field = state.players.filter((p) => p.status !== "left");
  const qualified = field.filter((p) => p.total >= state.goal);
  if (!qualified.length) return null;
  const best = Math.max(...qualified.map((p) => p.total));
  const leaders = qualified.filter((p) => p.total === best);
  if (leaders.length !== 1) return null;
  const winner = leaders[0]!;
  return {
    ...state,
    phase: "over",
    winnerId: winner.id,
    log: [
      ...state.log,
      {
        id: uid("l"),
        text: `${winner.name} ends the round at ${winner.total}. No one overtakes. ${winner.name} wins.`,
        tone: "you",
      },
    ],
  };
}

export function leaveFlip7(state: FlipState, leaverId: string): FlipState {
  if (state.phase === "lobby" || state.phase === "over") return state;
  const leaver = state.players.find((p) => p.id === leaverId);
  if (!leaver || leaver.status === "left") return state;
  let next = withPlayer(state, leaverId, (p) => ({
    ...p,
    status: "left" as const,
    pendingFlip3: 0,
    pendingFreeze: false,
    skipTurn: false,
  }));
  next.resume = (next.resume ?? []).filter((i) => next.players[i]?.status !== "left");
  if (next.phase === "target") {
    next.phase = "action";
    next.pendingAction = null;
  }
  next.log = [...next.log, { id: uid("l"), text: `${leaver.name} left and loses.`, tone: "bad" }];
  const remain = next.players.filter((p) => p.status !== "left");
  if (remain.length <= 1) {
    const winner = remain[0];
    return {
      ...next,
      phase: "over",
      winnerId: winner?.id ?? null,
      log: [...next.log, { id: uid("l"), text: winner ? `${winner.name} wins.` : `${leaver.name} left.` }],
    };
  }
  if (currentFlip(next).status === "left" || allSettled(next)) return advance(next);
  return next;
}

function allSettled(state: FlipState) {
  return state.players.every((p) => p.status !== "active");
}

function newRound(state: FlipState): FlipState {
  const won = awardIfGoal(state);
  if (won) return won;
  const racing = state.players.filter((p) => p.status !== "left" && p.total >= state.goal);
  const best = racing.length ? Math.max(...racing.map((p) => p.total)) : 0;
  const tied = racing.filter((p) => p.total === best).length > 1;
  const renew = solo(state) && state.deck.length === 0;
  const discard = renew ? [] : [...state.discard, ...state.players.flatMap((p) => p.area)];
  const totals = state.players.map((p) => `${p.name} ${p.total}`).join(" · ");
  const players = state.players.map((p) =>
    p.status === "left"
      ? { ...p, area: [], pendingFreeze: false, pendingFlip3: 0, skipTurn: false }
      : { ...p, area: [], status: "active" as const, pendingFreeze: false, pendingFlip3: 0, skipTurn: false },
  );
  const opened = openRecordRound({
    ...state,
    players,
    deck: renew ? deckBuild() : state.deck,
    discard,
    resume: [],
    // Keep bust/freeze/flip7 FX so the UI can finish animating into the next round.
    burst: state.burst,
    round: state.round + 1,
    turn: state.round % state.players.length,
    phase: "action",
    lastCard: null,
    log: [
      ...state.log,
      { id: uid("l"), text: `Round complete. Scores kept: ${totals}.` },
      ...(tied ? [{ id: uid("l"), text: `Tied at ${best}. Another round — someone has to pull ahead.` }] : []),
      { id: uid("l"), text: renew ? `Round ${state.round + 1} starts with a new deck.` : `Round ${state.round + 1} starts.` },
    ],
  });
  if (opened.players[opened.turn]?.status === "left") return advance(opened);
  return opened;
}

function clearSkip(state: FlipState, ids: string[]): FlipState {
  if (!ids.length) return state;
  const skip = new Set(ids);
  return { ...state, players: state.players.map((p) => (skip.has(p.id) ? { ...p, skipTurn: false } : p)) };
}

/** Hold bust / Flip 7 / stay on the table until something explicitly continues the round. */
function beginRoundEnd(state: FlipState): FlipState {
  if (state.phase === "over" || state.phase === "roundEnd") return state;
  const won = awardIfGoal(state);
  if (won) return won;
  return { ...state, phase: "roundEnd", pendingAction: null };
}

export function continueFlipRound(state: FlipState): FlipState {
  if (state.phase !== "roundEnd") return state;
  return newRound({ ...state, phase: "action" });
}

export function advance(state: FlipState): FlipState {
  if (state.phase === "over") return state;
  if (allSettled(state)) return beginRoundEnd(state);
  let i = state.turn;
  const skipped: string[] = [];
  for (let n = 0; n < state.players.length; n++) {
    i = (i + 1) % state.players.length;
    const p = state.players[i];
    if (!p || p.status !== "active") continue;
    if (p.skipTurn) {
      skipped.push(p.id);
      continue;
    }
    const next = clearSkip(state, skipped);
    if (p.pendingFreeze) {
      const scored = areaScore(p.area).score;
      let frozen = withPlayer(next, p.id, (x) => ({
        ...x,
        pendingFreeze: false,
        status: "stayed" as const,
        total: x.total + scored,
      }));
      frozen.log = [...frozen.log, { id: uid("l"), text: `${p.name} is frozen and must stay +${scored}.` }];
      frozen = checkWin(frozen, p.id);
      if (frozen.phase === "over") return frozen;
      frozen.turn = i;
      return advance(frozen);
    }
    return { ...next, turn: i, phase: "action" };
  }
  const pendingSkips = state.players.filter((p) => p.status === "active" && p.skipTurn).map((p) => p.id);
  if (pendingSkips.length) return advance(clearSkip(state, pendingSkips));
  return newRound(state);
}

export function aiDecide(state: FlipState): "hit" | "stay" {
  const me = currentFlip(state);
  if (me.pendingFlip3 > 0) return "hit";
  const { score, numbers } = areaScore(me.area);
  if (numbers >= 6) return "stay";
  if (score >= 23 && numbers >= 4) return "stay";
  if (score >= 18 && numbers >= 5) return "stay";
  if (me.area.length === 0) return "hit";
  return "hit";
}

type FlipStamp = {
  /** Client id for this click. The same id must not draw a second card. */
  actionId?: string;
  atRound?: number;
  atTurn?: number;
  atPhase?: FlipPhase;
  atPly?: number;
};

export type FlipAction =
  | ({ type: "hit" } & FlipStamp)
  | ({ type: "stay" } & FlipStamp)
  | ({ type: "target"; targetId: string } & FlipStamp)
  | ({ type: "start" } & FlipStamp)
  | ({ type: "ready" } & FlipStamp)
  | ({ type: "continue" } & FlipStamp);

function snapshotOk(state: FlipState, action: FlipAction): boolean {
  if (action.atRound != null && action.atRound !== state.round) return false;
  if (action.atTurn != null && action.atTurn !== state.turn) return false;
  if (action.atPhase != null && action.atPhase !== state.phase) return false;
  if (action.atPly != null && action.atPly !== (state.ply ?? 0)) return false;
  return true;
}

function remember(next: FlipState, prev: FlipState, action: FlipAction): FlipState {
  if (next === prev) return prev;
  let stamped = next;
  if (action.type === "hit" || action.type === "stay" || action.type === "target") {
    stamped = { ...stamped, ply: (prev.ply ?? 0) + 1 };
  }
  if (action.actionId) {
    stamped = {
      ...stamped,
      recentActionIds: [...(prev.recentActionIds ?? []), action.actionId].slice(-32),
    };
  }
  return stamped;
}

export function applyFlipAction(state: FlipState, actorId: string, action: FlipAction): FlipState {
  if (!state.players.some((p) => p.id === actorId)) return state;
  if (action.actionId && (state.recentActionIds ?? []).includes(action.actionId)) return state;
  if (state.phase === "over") return state;
  if (state.phase === "lobby") {
    if (action.type === "start" && state.players[0]?.id === actorId && state.players.length >= 2) {
      return remember(startFlip7Table(state.players), state, action);
    }
    return state;
  }
  // A second hit while the bust / Flip 7 is still on the table must not draw the next round.
  if (state.phase === "roundEnd") {
    if (action.type === "continue") return remember(continueFlipRound(state), state, action);
    return state;
  }
  if (action.type === "continue") return state;
  if ((action.type === "hit" || action.type === "stay" || action.type === "target") && !snapshotOk(state, action)) {
    return state;
  }
  const cur = currentFlip(state);
  if (cur.id !== actorId) return state;
  let next = state;
  if (action.type === "hit") next = hit(state);
  else if (action.type === "stay") next = stay(state);
  else if (action.type === "target") next = applyTarget(state, action.targetId);
  else return state;
  return remember(next, state, action);
}

export function aiTarget(state: FlipState): string {
  const me = currentFlip(state);
  const live = activePlayers(state);
  if (live.length <= 1) return me.id;
  const mine = areaScore(me.area);
  const others = live.filter((p) => p.id !== me.id);
  if (state.pendingAction === "freeze") {
    // Bank yourself only when the round is already rich; otherwise freeze the leader / Second Chance.
    if (mine.score >= 20 || mine.numbers >= 6) return me.id;
    const threat = [...others].sort((a, b) => {
      const sa = liveTotal(a) + (hasSecondChance(a.area) ? 40 : 0);
      const sb = liveTotal(b) + (hasSecondChance(b.area) ? 40 : 0);
      return sb - sa || areaScore(b.area).score - areaScore(a.area).score;
    })[0];
    return threat?.id ?? me.id;
  }
  // Flip Three: self when your opening numbers are small; else hit the fattest number row.
  if (mine.numbers <= 2 && mine.score <= 10) return me.id;
  const fat = [...others].sort((a, b) => numberPower(b.area) - numberPower(a.area) || areaScore(b.area).numbers - areaScore(a.area).numbers)[0];
  if (!fat || (numberPower(fat.area) < 8 && mine.numbers < 5)) return me.id;
  return fat.id;
}
