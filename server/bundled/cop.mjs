// src/lib/shuffle.ts
function uid(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

// src/games/cop/engine.ts
var ROUND_MS = 7e4;
var LANES = 3;
var MAX_OUT = 3;
var ESCAPE_GRACE = 180;
var CPU_REACT_MS = 900;
var CPU_LETTER_MS = 280;
var REFILL_MS = 420;
var RAW_WORDS = [
  "apple",
  "river",
  "stone",
  "plane",
  "cloud",
  "bread",
  "tiger",
  "house",
  "music",
  "light",
  "green",
  "brown",
  "water",
  "horse",
  "train",
  "plant",
  "smile",
  "dream",
  "beach",
  "storm",
  "glass",
  "chair",
  "table",
  "phone",
  "mouse",
  "grape",
  "lemon",
  "peach",
  "berry",
  "maple",
  "cedar",
  "olive",
  "coral",
  "amber",
  "flint",
  "frost",
  "flame",
  "spark",
  "crane",
  "robin",
  "eagle",
  "whale",
  "shark",
  "otter",
  "panda",
  "zebra",
  "camel",
  "moose",
  "sheep",
  "goose",
  "honey",
  "candy",
  "pizza",
  "pasta",
  "salad",
  "toast",
  "juice",
  "cider",
  "cocoa",
  "cream",
  "flour",
  "dough",
  "grill",
  "spoon",
  "knife",
  "brick",
  "fence",
  "bridge",
  "tower",
  "castle",
  "garden",
  "forest",
  "meadow",
  "island",
  "ocean",
  "valley",
  "canyon",
  "desert",
  "prairie",
  "rocket",
  "compass",
  "lantern",
  "pencil",
  "marker",
  "button",
  "pocket",
  "zipper",
  "wallet",
  "ticket",
  "camera",
  "violin",
  "trumpet",
  "drum",
  "flute",
  "singer",
  "dancer",
  "painter",
  "sailor",
  "pilot",
  "doctor",
  "farmer",
  "baker",
  "artist",
  "writer",
  "reader",
  "runner"
];
function usableWords(words) {
  const sorted = [...new Set(words.map((w) => w.toLowerCase()))].sort();
  return sorted.filter((w) => !sorted.some((other) => other !== w && other.startsWith(w)));
}
var WORDS = usableWords(RAW_WORDS);
function seat(p) {
  return {
    id: p.id,
    name: p.name,
    human: p.human !== false,
    catches: 0,
    chars: 0,
    aimId: null,
    aimAt: 0
  };
}
function lifeMs(word) {
  return 5400 + word.length * 380;
}
function nextRng(rng) {
  return Math.imul(rng, 1664525) + 1013904223 >>> 0;
}
function pickWord(rng, avoid) {
  let cursor = rng;
  for (let i = 0; i < 16; i++) {
    cursor = nextRng(cursor);
    const word = WORDS[cursor % WORDS.length] || "apple";
    if (!avoid.has(word)) return { word, rng: cursor };
  }
  cursor = nextRng(cursor);
  return { word: WORDS[cursor % WORDS.length] || "apple", rng: cursor };
}
function pushLog(state, text) {
  return [...state.log, { id: uid("l"), text }].slice(-12);
}
function award(state, actorId, thief, now) {
  const actor = state.players.find((p) => p.id === actorId);
  const players = state.players.map((p) => {
    if (p.aimId !== thief.id) return p.id === actorId ? { ...p, catches: p.catches + 1, chars: p.chars + thief.word.length } : p;
    const cleared = { ...p, aimId: null, aimAt: 0 };
    if (p.id !== actorId) return cleared;
    return { ...cleared, catches: p.catches + 1, chars: p.chars + thief.word.length };
  });
  const name = actor?.name || "Cop";
  return {
    ...state,
    players,
    thieves: state.thieves.filter((t) => t.id !== thief.id),
    nextSpawn: Math.min(state.nextSpawn || now + REFILL_MS, now + REFILL_MS),
    flash: { id: uid("f"), name, word: thief.word, kind: "catch", at: now },
    log: pushLog(state, `${name} caught ${thief.word}.`)
  };
}
function spawnOne(state, now) {
  if (state.thieves.length >= MAX_OUT) return state;
  const used = new Set(state.thieves.map((t) => t.lane));
  let lane = 0;
  for (let i = 0; i < LANES; i++) {
    if (!used.has(i)) {
      lane = i;
      break;
    }
  }
  const picked = pickWord(state.rng, new Set(state.thieves.map((t) => t.word)));
  const born = now;
  const thief = {
    id: uid("t"),
    word: picked.word,
    lane,
    born,
    until: born + lifeMs(picked.word)
  };
  return {
    ...state,
    rng: picked.rng,
    thieves: [...state.thieves, thief],
    nextSpawn: now + REFILL_MS
  };
}
function assignAims(state, now) {
  const aimed = new Set(state.players.filter((p) => !p.human && p.aimId && state.thieves.some((t) => t.id === p.aimId)).map((p) => p.aimId));
  let changed = false;
  const players = state.players.map((p) => {
    if (p.human) return p;
    const live = p.aimId && state.thieves.some((t) => t.id === p.aimId);
    if (live && p.aimAt > now) return p;
    const open = state.thieves.filter((t) => !aimed.has(t.id)).sort((a, b) => a.until - b.until);
    const target = open[0];
    if (!target) {
      if (!p.aimId) return p;
      changed = true;
      return { ...p, aimId: null, aimAt: 0 };
    }
    aimed.add(target.id);
    changed = true;
    return { ...p, aimId: target.id, aimAt: now + CPU_REACT_MS + target.word.length * CPU_LETTER_MS };
  });
  return changed ? { ...state, players } : state;
}
function finish(state) {
  const ranked = [...state.players].sort((a, b) => b.catches - a.catches || b.chars - a.chars || a.name.localeCompare(b.name));
  const best = ranked[0];
  const draw = !best || best.catches === 0;
  const winners = draw ? [] : ranked.filter((p) => p.catches === best.catches && p.chars === best.chars);
  const names = winners.map((p) => p.name).join(", ");
  return {
    ...state,
    phase: "over",
    thieves: [],
    nextSpawn: 0,
    winnerId: winners.length === 1 ? winners[0].id : null,
    winnerIds: winners.map((p) => p.id),
    flash: null,
    log: pushLog(state, draw ? "Nobody caught a thief." : winners.length === 1 ? `${names} wins.` : `${names} tie.`)
  };
}
function stepOnce(state, now) {
  if (state.phase !== "play") return state;
  if (now >= state.roundEnds) return finish(state);
  const escaped = state.thieves.filter((t) => t.until + ESCAPE_GRACE <= now);
  let next = state;
  if (escaped.length) {
    const gone = new Set(escaped.map((t) => t.id));
    const last = escaped[escaped.length - 1];
    next = {
      ...state,
      thieves: state.thieves.filter((t) => !gone.has(t.id)),
      players: state.players.map((p) => p.aimId && gone.has(p.aimId) ? { ...p, aimId: null, aimAt: 0 } : p),
      flash: { id: uid("f"), name: "", word: last.word, kind: "escape", at: now },
      log: pushLog(state, escaped.map((t) => `${t.word} got away.`).join(" "))
    };
  }
  const cpu = next.players.find((p) => !p.human && p.aimAt > 0 && p.aimAt <= now);
  if (cpu) {
    const thief = next.thieves.find((t) => t.id === cpu.aimId);
    if (thief) return assignAims(award(next, cpu.id, thief, now), now);
    return assignAims(
      { ...next, players: next.players.map((p) => p.id === cpu.id ? { ...p, aimId: null, aimAt: 0 } : p) },
      now
    );
  }
  if (next.thieves.length < MAX_OUT && next.nextSpawn > 0 && next.nextSpawn <= now) {
    return assignAims(spawnOne(next, now), now);
  }
  return assignAims(next, now);
}
function stepCop(state, now) {
  let next = state;
  for (let i = 0; i < 8; i++) {
    if (next.phase !== "play") return next;
    const wake = copWakeAt(next, now);
    if (wake == null || wake > now) return next === state ? state : next;
    const stepped = stepOnce(next, now);
    if (stepped === next) return next;
    next = stepped;
  }
  return next;
}
function copWakeAt(state, now) {
  if (state.phase !== "play") return null;
  let soon = state.roundEnds;
  for (const t of state.thieves) soon = Math.min(soon, t.until + ESCAPE_GRACE);
  for (const p of state.players) {
    if (!p.human && p.aimAt > 0) soon = Math.min(soon, p.aimAt);
  }
  if (state.thieves.length < MAX_OUT && state.nextSpawn > 0) soon = Math.min(soon, state.nextSpawn);
  return Math.max(soon, now);
}
function beginRound(state, now) {
  let next = {
    ...state,
    phase: "play",
    players: state.players.map((p) => ({ ...p, catches: 0, chars: 0, aimId: null, aimAt: 0 })),
    thieves: [],
    roundEnds: now + ROUND_MS,
    nextSpawn: now,
    flash: null,
    winnerId: null,
    winnerIds: [],
    log: [{ id: uid("l"), text: "Thieves are running. Type the word to catch one." }]
  };
  for (let i = 0; i < MAX_OUT; i++) next = spawnOne(next, now + i);
  next = { ...next, nextSpawn: now + REFILL_MS };
  return assignAims(next, now);
}
function startCopLobby(people) {
  const players = people.slice(0, 4).map(seat);
  return {
    players,
    phase: "lobby",
    thieves: [],
    roundEnds: 0,
    nextSpawn: 0,
    rng: (Date.now() ^ players.length * 997) >>> 0 || 1,
    flash: null,
    winnerId: null,
    winnerIds: [],
    log: [{ id: uid("l"), text: `Table ${players.length}/4. Invite or add a CPU, then everyone Ready.` }]
  };
}
function startCopDuel(a, b) {
  return beginRound(startCopLobby([a, b]), Date.now());
}
function startCopPractice(now = Date.now()) {
  return beginRound(
    startCopLobby([
      { id: "you", name: "YOU", human: true },
      { id: "cpu", name: "CPU", human: false }
    ]),
    now
  );
}
function applyCopAction(state, actorId, action, now = Date.now()) {
  if (state.phase === "over") return state;
  if (state.phase === "lobby") {
    if (action.type === "start" && state.players.length >= 2) return beginRound(state, now);
    return state;
  }
  let next = stepCop(state, now);
  if (next.phase !== "play" || action.type !== "catch") return next;
  const me = next.players.find((p) => p.id === actorId);
  if (!me || !me.human) return next;
  const typed = String(action.word || "").toLowerCase();
  const matches = next.thieves.filter((t) => t.id === action.id && t.word === typed);
  const thief = matches[0];
  if (!thief) return next;
  next = award(next, actorId, thief, now);
  return stepCop(assignAims(next, now), now);
}
function viewCop(state, _viewerId) {
  return { ...state, serverNow: Date.now() };
}
export {
  LANES,
  MAX_OUT,
  ROUND_MS,
  WORDS,
  applyCopAction,
  copWakeAt,
  startCopDuel,
  startCopLobby,
  startCopPractice,
  stepCop,
  viewCop
};
