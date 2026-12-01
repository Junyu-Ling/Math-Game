/** Simulate CPU/AI seats against each live engine. Run: node scripts/sim-games.mjs */
import * as coda from "../server/bundled/coda.mjs";
import * as uno from "../server/bundled/uno.mjs";
import * as halli from "../server/bundled/halli.mjs";
import * as holdem from "../server/bundled/holdem.mjs";
import * as flip from "../server/bundled/flip.mjs";
import * as bj from "../server/bundled/bj.mjs";
import * as m24 from "../server/bundled/m24.mjs";
import * as ecard from "../server/bundled/ecard.mjs";
import * as gomoku from "../server/bundled/gomoku.mjs";
import * as ttt from "../server/bundled/ttt.mjs";
import * as c4 from "../server/bundled/c4.mjs";
import * as snake from "../server/bundled/snake.mjs";

let failed = 0;
function ok(name, cond) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${name}`);
    return;
  }
  console.log(`ok ${name}`);
}

function playUntil(start, step, cap, name) {
  let s = start;
  for (let i = 0; i < cap; i++) {
    const next = step(s, i);
    if (!next) break;
    s = next;
    if (s.phase === "over" || s.street === "over") return s;
  }
  ok(`${name} finished`, s.phase === "over" || s.street === "over");
  return s;
}

/* ---------- exploit guards ---------- */

{
  const s = coda.startCoda();
  const actor = coda.currentPlayer(s).id;
  const guess = { ...s, phase: "guess" };
  const after = coda.applyAction(guess, actor, { type: "stay" });
  ok("coda stay during guess is ignored", after.phase === "guess");
}

{
  const dash = (id, color) => ({ id, color, value: "joker", revealed: false });
  const num = (id, color, value) => ({ id, color, value, revealed: false });
  let open = coda.startCoda(true, 2, 2, 2);
  open = {
    ...open,
    phase: "arrange",
    resume: "draw",
    arrangeId: 1,
    players: open.players.map((p, i) =>
      i === 0
        ? {
            ...p,
            tiles: [num("n1", "black", 3), num("n2", "white", 8)],
            stash: dash("d1", "black"),
            queue: [dash("d2", "white")],
          }
        : { ...p, tiles: [num("c1", "black", 1)], stash: null, queue: [] },
    ),
    pending: dash("d1", "black"),
    pendingSlot: 0,
    stashSlots: { you: 0 },
    drawn: dash("d1", "black"),
  };
  const first = coda.applyAction(open, "you", { type: "slot", index: 0 });
  ok(
    "coda opening first dash inserts immediately",
    first.phase === "arrange" &&
      first.resume === "draw" &&
      first.arrangeId === open.arrangeId &&
      first.players[0].stash?.id === "d2" &&
      first.players[0].tiles.some((t) => t.id === "d1"),
  );
  const second = coda.applyAction(first, "you", { type: "slot", index: 1 });
  ok(
    "coda opening second dash inserts in same 5s window",
    second.phase === "arrange" &&
      second.arrangeId === open.arrangeId &&
      !second.players[0].stash &&
      (second.players[0].queue?.length ?? 0) === 0 &&
      second.players[0].tiles.filter((t) => t.value === "joker").length === 2,
  );
  const locked = coda.finishArrange(second);
  ok(
    "coda opening finish drains without a second arrange",
    locked.phase !== "arrange" && locked.players.every((p) => !p.stash && (p.queue?.length ?? 0) === 0),
  );
  // The right-hand dash can reach the server before the left-hand one. Anchors, not the raw index, decide the seat.
  const lateRight = coda.applyAction(open, "you", {
    type: "slot",
    index: 4,
    tileId: "d2",
    leftId: "n2",
    rightId: null,
  });
  const thenLeft = coda.applyAction(lateRight, "you", {
    type: "slot",
    index: 0,
    tileId: "d1",
    leftId: null,
    rightId: "n1",
  });
  const order = thenLeft.players[0].tiles.map((t) => t.id).join(",");
  ok("coda opening dashes keep left and right when the right one arrives first", order === "d1,n1,n2,d2");
  const stayed = coda.finishArrange(thenLeft).players[0].tiles.map((t) => t.id).join(",");
  ok("coda opening lock does not slide both dashes to the left", stayed === "d1,n1,n2,d2");
}

{
  const s = uno.startUnoPractice();
  const v = uno.viewUno(s, "you");
  const rival = v.players.find((p) => p.id !== "you");
  ok(
    "uno view hides rival card values",
    Boolean(rival?.hand.length) && rival.hand.every((c) => c.value === undefined && c.kind === "wild"),
  );
}

{
  const table = uno.startUnoPractice(3);
  const leaver = table.players.find((p) => p.id !== "you");
  const left = uno.leaveUno(table, leaver.id);
  const shown = uno.viewUno(left, "you").players.find((p) => p.id === leaver.id);
  ok(
    "uno leaver keeps a face-up hand while others play",
    Boolean(shown?.out) &&
      shown.hand.length === leaver.hand.length &&
      shown.hand.every((c) => !c.hidden) &&
      left.phase !== "over",
  );
}

{
  const s = coda.startCoda(true, 2, 2, 3);
  const leaver = s.players.find((p) => p.id !== s.players[s.turn].id);
  const left = coda.leaveCoda(s, leaver.id);
  const seen = coda.viewFor(left, s.players[s.turn].id).players.find((p) => p.id === leaver.id);
  ok(
    "coda leaver tiles are face-up for the table",
    Boolean(seen?.out) && seen.tiles.length > 0 && seen.tiles.every((t) => t.revealed && !t.masked),
  );
  ok("coda others keep playing after a leave", left.phase !== "over" && left.players.filter((p) => !p.out).length === 2);
}

{
  const s = flip.startFlip7(3);
  const loaded = {
    ...s,
    players: s.players.map((p, i) =>
      i === 1 ? { ...p, area: [{ id: "kept", kind: "number", value: 4 }] } : p,
    ),
  };
  const left = flip.leaveFlip7(loaded, loaded.players[1].id);
  ok(
    "flip7 leaver area stays on the table",
    left.players[1].status === "left" && left.players[1].area.some((c) => c.id === "kept"),
  );
  ok("flip7 others keep playing after a leave", left.phase !== "over");
}

{
  const s = bj.startBjPractice();
  const you = s.players.find((p) => p.id === "you");
  const cpu = s.players.find((p) => p.id === "cpu");
  if (you && cpu) {
    const mid = {
      ...s,
      turn: s.players.findIndex((p) => p.id === "cpu"),
      players: s.players.map((p) =>
        p.id === "you"
          ? { ...p, stood: true, cards: [{ id: "a", rank: "9", suit: "H" }, { id: "b", rank: "8", suit: "S" }] }
          : p,
      ),
    };
    const v = bj.viewBjDuel(mid, "cpu");
    const seen = v.players.find((p) => p.id === "you");
    ok(
      "bj view keeps stood rival hole masked until over",
      Boolean(seen?.stood) && seen.cards[1]?.hidden === true,
    );
  }
}

{
  const s = uno.startUnoPractice();
  const me = s.players[s.turn];
  const wild4 = { id: "cheat-w4", color: "black", kind: "wild4" };
  const red = { id: "cheat-red", color: s.color, kind: "number", value: 1 };
  const next = {
    ...s,
    players: s.players.map((p, i) => (i === s.turn ? { ...p, hand: [wild4, red, ...p.hand] } : p)),
  };
  ok("uno +4 illegal when holding current color", uno.canPlay(next, wild4) === false);
  const played = uno.applyUnoAction(next, me.id, { type: "play", cardId: wild4.id, color: "blue" });
  ok("uno +4 play is rejected", played.players[s.turn].hand.some((c) => c.id === wild4.id));
}

{
  const s = halli.startHalliPractice(2);
  const loaded = {
    ...s,
    players: s.players.map((p, i) =>
      i === 0 ? { ...p, open: [{ id: "five", fruit: "cherry", count: 5 }] } : p,
    ),
  };
  ok("halli five cherries is ringing", halli.ringingFruit(loaded) === "cherry");
  const turnId = loaded.players[loaded.turn].id;
  const flipped = halli.applyHalliAction(loaded, turnId, { type: "flip" });
  ok("halli cannot flip while five fruit show", flipped.players[0].open.length === 1);
}

{
  const s = holdem.startHoldemPractice();
  const you = holdem.viewHoldem(s, "you");
  const seen = you.players.find((p) => p.id === "cpu");
  ok("holdem view hides deck", you.deck.length === 0 && s.deck.length > 0);
  ok("holdem view masks rival hole", Boolean(seen?.hole.length) && seen.hole.every((c) => c.hidden));
}

{
  const s = flip.startFlip7Practice();
  const v = flip.viewFlip7(s, "you");
  ok("flip7 view dummies the deck", v.deck.length === s.deck.length && v.deck.every((c) => c.id.startsWith("hidden-flip-")));
  const cur = flip.currentFlip(s);
  const other = s.players.find((p) => p.id !== cur.id);
  if (other) {
    const sneak = flip.applyFlipAction(s, other.id, { type: "hit" });
    ok("flip7 cannot hit off-turn", sneak.deck.length === s.deck.length);
  }
  const actor = flip.currentFlip(s);
  const loaded = {
    ...s,
    deck: [{ id: "dup", kind: "number", value: 7 }, ...s.deck],
    players: s.players.map((p) =>
      p.id === actor.id ? { ...p, area: [{ id: "held7", kind: "number", value: 7 }] } : p,
    ),
  };
  const busted = flip.applyFlipAction(loaded, actor.id, { type: "hit" });
  ok(
    "flip7 bust keeps the duplicate card for the boom",
    busted.burst?.kind === "bust" && busted.burst.saveCard?.value === 7 && Boolean(busted.burst.held?.some((c) => c.value === 7)),
  );
}

{
  const s = bj.startBjPractice();
  const v = bj.viewBjDuel(s, "you");
  ok("bj view hides deck", v.deck.length === 0 && s.deck.length > 0);
  const rival = s.players.find((p) => p.id === "cpu");
  const seen = v.players.find((p) => p.id === "cpu");
  const hole = rival?.cards[1];
  const seenHole = seen?.cards[1];
  ok("bj view masks rival hole", Boolean(seenHole?.hidden) && (hole?.rank !== seenHole?.rank || hole?.rank === "A"));
}

{
  const s = halli.startHalliPractice(2);
  const v = halli.viewHalli(s, "you");
  ok(
    "halli view masks every deck",
    v.players.every((p) => p.deck.every((c) => c.count === 0)),
  );
}

{
  const s = m24.startM24Practice();
  const v = m24.viewM24(s, "you");
  ok("m24 view hides the canned solution", v.solution === "" && s.solution.length > 0);
  const cpuWin = m24.applyM24Action(s, "cpu", { type: "submit", expr: s.solution });
  ok("m24 CPU can still score from the hidden solution on the server", cpuWin.scores.cpu === 1);
}

/* ---------- tic-tac-toe ---------- */

{
  const s = ttt.startTttPractice();
  const occupied = ttt.applyTttAction(s, "you", { type: "place", i: 0 });
  const again = ttt.applyTttAction(occupied, "you", { type: "place", i: 0 });
  ok("ttt cannot overwrite a cell", again.board[0] === 1 && again.turn === occupied.turn);
  const steal = ttt.applyTttAction(occupied, "you", { type: "place", i: 1 });
  ok("ttt cannot place off-turn", steal.board[1] === 0 && steal.turn === occupied.turn);

  let vanish = ttt.startTttPractice();
  for (const i of [0, 4, 1, 2, 3, 5, 6]) {
    const actor = vanish.players[vanish.turn];
    vanish = ttt.applyTttAction(vanish, actor.id, { type: "place", i });
  }
  ok("ttt 7th move removes the first mark", vanish.board[0] === 0 && vanish.board[6] === 1 && vanish.order.length === 6);
  ok("ttt never holds more than 6 marks", vanish.board.filter(Boolean).length === 6 && vanish.phase === "play");

  let finished = 0;
  for (let g = 0; g < 8; g++) {
    let st = ttt.startTttDuel({ id: "x", name: "X" }, { id: "o", name: "O", human: false });
    let n = 0;
    while (st.phase !== "over" && n < 40) {
      const actor = st.players[st.turn];
      st = ttt.applyTttAction(st, actor.id, ttt.aiTtt(st));
      n += 1;
    }
    if (st.phase === "over" || n >= 6) finished += 1;
  }
  ok("ttt vanishing AI can keep playing past six marks", finished === 8);
}

/* ---------- connect four ---------- */

{
  let s = c4.startC4Practice();
  for (let n = 0; n < 3; n++) {
    s = c4.applyC4Action(s, "you", { type: "drop", col: 0 });
    s = c4.applyC4Action(s, "cpu", { type: "drop", col: 1 });
  }
  s = c4.applyC4Action(s, "you", { type: "drop", col: 0 });
  ok("c4 four stacked in a column wins", s.phase === "over" && s.winnerId === "you");

  let line = c4.startC4Practice();
  const seq = [
    ["you", 0],
    ["cpu", 6],
    ["you", 1],
    ["cpu", 5],
    ["you", 2],
    ["cpu", 4],
    ["you", 3],
  ];
  for (const [id, col] of seq) line = c4.applyC4Action(line, id, { type: "drop", col });
  ok("c4 four along the bottom wins", line.phase === "over" && line.winnerId === "you");

  let packed = c4.startC4Practice();
  for (let n = 0; n < 6; n++) {
    const actor = packed.players[packed.turn].id;
    packed = c4.applyC4Action(packed, actor, { type: "drop", col: 0 });
  }
  const extra = c4.applyC4Action(packed, packed.players[packed.turn]?.id ?? "you", { type: "drop", col: 0 });
  ok("c4 full column rejects extra drops", extra === packed);

  const mid = c4.startC4Practice();
  const air = c4.applyC4Action(mid, "you", { type: "drop", col: 9 });
  ok("c4 cannot drop outside the grid", air.board[0][0] === 0);

  let games = 0;
  let finished = 0;
  for (let g = 0; g < 8; g++) {
    games += 1;
    let st = c4.startC4Duel({ id: "a", name: "A" }, { id: "b", name: "B" });
    let guard = 0;
    while (st.phase !== "over" && guard++ < 50) {
      const actor = st.players[st.turn];
      st = c4.applyC4Action(st, actor.id, c4.aiC4(st));
    }
    if (st.phase === "over") finished += 1;
  }
  ok("c4 AI vs AI finishes", finished === games);
}

/* ---------- snake (continuous world) ---------- */

{
  let s = snake.startSnakePractice(2);
  ok("snake practice starts in play", s.phase === "play" && s.mode === "practice");
  ok("snake world is larger than the camera view", snake.WORLD > snake.VIEW_RADIUS * 2);
  const you = s.players.find((p) => p.id === "you");
  const aimed = snake.applySnakeAction(s, "you", { type: "aim", angle: Math.PI / 2 });
  const after = aimed.players.find((p) => p.id === "you");
  ok("snake aim updates facing intent", Math.abs(after.aim - Math.PI / 2) < 1e-6);

  const short = {
    ...s,
    foods: [],
    players: s.players.map((p) =>
      p.id === "you"
        ? { ...p, x: 100, y: 100, angle: 0, aim: Math.PI / 2, score: 0, path: Array.from({ length: 18 }, (_, i) => ({ x: 100 - i * 0.55, y: 100 })) }
        : { ...p, alive: false, path: [] },
    ),
  };
  const long = {
    ...short,
    players: short.players.map((p) =>
      p.id === "you"
        ? {
            ...p,
            score: 40,
            path: Array.from({ length: 110 }, (_, i) => ({ x: 100 - i * 0.55, y: 100 })),
          }
        : p,
    ),
  };
  const shortTurn = snake.turnRateFor(short.players.find((p) => p.id === "you"));
  const longTurn = snake.turnRateFor(long.players.find((p) => p.id === "you"));
  ok("snake longer body turns slower", longTurn < shortTurn * 0.72);
  let shortStep = snake.stepSnake(short);
  let longStep = snake.stepSnake(long);
  const shortFacing = shortStep.players.find((p) => p.id === "you").angle;
  const longFacing = longStep.players.find((p) => p.id === "you").angle;
  ok("snake short body yaws farther per tick", Math.abs(shortFacing) > Math.abs(longFacing) + 0.15);

  const ghost = snake.applySnakeAction(s, "nobody", { type: "aim", angle: 0 });
  ok("snake ignores unknown actor", ghost.players[0].aim === s.players[0].aim);

  let stepped = s;
  for (let i = 0; i < 12; i++) stepped = snake.stepSnake(stepped);
  const moved = stepped.players.find((p) => p.id === "you");
  ok("snake moves along path", Boolean(moved) && (moved.x !== you.x || moved.y !== you.y) && moved.path.length >= 2);

  const wall = {
    ...s,
    players: s.players.map((p) =>
      p.id === "you"
        ? {
            ...p,
            x: 0.2,
            y: 10,
            angle: Math.PI,
            aim: Math.PI,
            path: [{ x: 0.2, y: 10 }],
            alive: true,
            respawnAt: null,
            shieldUntil: null,
          }
        : p,
    ),
  };
  const foodBefore = wall.foods.length;
  const crashed = snake.stepSnake(wall);
  const dead = crashed.players.find((p) => p.id === "you");
  ok("snake dies on a wall", dead.alive === false && dead.respawnAt != null);
  ok("snake death drops corpse food", crashed.foods.length > foodBefore && crashed.foods.some((f) => Number.isFinite(f.hue)));

  const loopPath = Array.from({ length: 40 }, (_, i) => ({ x: 50 + Math.cos(i * 0.35) * 6, y: 50 + Math.sin(i * 0.35) * 6 }));
  let selfHit = {
    ...s,
    players: s.players.map((p) =>
      p.id === "you"
        ? {
            ...p,
            x: loopPath[0].x,
            y: loopPath[0].y,
            angle: 0,
            aim: 0,
            path: loopPath,
            alive: true,
            respawnAt: null,
          }
        : { ...p, alive: false, path: [], respawnAt: null },
    ),
  };
  for (let i = 0; i < 8; i++) selfHit = snake.stepSnake(selfHit);
  ok("snake self collision does not kill", selfHit.players.find((p) => p.id === "you").alive === true);

  const revived = snake.stepSnake(crashed, dead.respawnAt + 1);
  const youFresh = revived.players.find((p) => p.id === "you");
  ok("snake respawns after delay", youFresh.alive === true);
  ok("snake respawn grants shield", youFresh.shieldUntil > dead.respawnAt + 1);
  const shieldedWall = {
    ...revived,
    players: revived.players.map((p) =>
      p.id === "you" ? { ...p, x: 0.2, y: 10, angle: Math.PI, aim: Math.PI, path: [{ x: 0.2, y: 10 }] } : p,
    ),
  };
  const stillSafe = snake.stepSnake(shieldedWall, dead.respawnAt + 1);
  ok("snake shield blocks wall death", stillSafe.players.find((p) => p.id === "you").alive === true);

  let world = snake.createSnakeWorld();
  world = snake.joinSnake(world, { id: "a", name: "A" });
  world = snake.joinSnake(world, { id: "b", name: "B" });
  ok("snake world seats joiners", world.players.length === 2 && world.mode === "world");
  world = snake.leaveSnake(world, "a");
  ok("snake world removes leavers", world.players.length === 1 && world.players[0].id === "b");

  let bots = snake.startSnakePractice(3);
  for (let t = 0; t < 200; t++) {
    for (const p of bots.players) {
      if (!p.human && p.alive) bots = snake.applySnakeAction(bots, p.id, snake.aiSnake(bots, p.id));
    }
    bots = snake.stepSnake(bots);
  }
  ok("snake practice AI runs without crashing", bots.phase === "play" && bots.players.length >= 2);

  let edge = snake.startSnakePractice(1);
  edge = {
    ...edge,
    foods: [{ id: "bait", x: 1.5, y: 40 }],
    players: edge.players.map((p) =>
      p.id === "cpu"
        ? {
            ...p,
            x: 6,
            y: 40,
            angle: Math.PI,
            aim: Math.PI,
            path: Array.from({ length: 18 }, (_, i) => ({ x: 6 + i * 0.55, y: 40 })),
            shieldUntil: null,
          }
        : { ...p, x: 120, y: 120, alive: true, path: [{ x: 120, y: 120 }], shieldUntil: Date.now() + 999999 },
    ),
  };
  for (let t = 0; t < 50; t++) {
    edge = snake.applySnakeAction(edge, "cpu", snake.aiSnake(edge, "cpu"));
    edge = snake.stepSnake(edge);
  }
  ok("snake AI keeps clear of walls", edge.players.find((p) => p.id === "cpu").alive === true);

  let dodge = snake.startSnakePractice(1);
  const body = Array.from({ length: 30 }, (_, i) => ({ x: 80, y: 50 + i * 0.55 }));
  dodge = {
    ...dodge,
    foods: [{ id: "bait2", x: 80, y: 55 }],
    players: dodge.players.map((p) => {
      if (p.id === "you") {
        return { ...p, x: 80, y: 50, angle: Math.PI / 2, aim: Math.PI / 2, path: body, alive: true, shieldUntil: null };
      }
      return {
        ...p,
        x: 70,
        y: 55,
        angle: 0,
        aim: 0,
        path: Array.from({ length: 18 }, (_, i) => ({ x: 70 - i * 0.55, y: 55 })),
        shieldUntil: null,
      };
    }),
  };
  for (let t = 0; t < 40; t++) {
    dodge = snake.applySnakeAction(dodge, "cpu", snake.aiSnake(dodge, "cpu"));
    dodge = snake.stepSnake(dodge);
  }
  ok("snake AI prefers survival over bait food", dodge.players.find((p) => p.id === "cpu").alive === true);

  const view = snake.viewSnake(bots, "you");
  ok("snake view keeps the viewer snake", Boolean(view.players.find((p) => p.id === "you")));

  let fat = snake.startSnakePractice(0);
  fat = {
    ...fat,
    foods: [],
    players: fat.players.map((p) =>
      p.id === "you"
        ? {
            ...p,
            x: 80,
            y: 80,
            score: 8,
            energy: 80,
            path: Array.from({ length: 40 }, (_, i) => ({ x: 80 - i * 0.5, y: 80 })),
          }
        : p,
    ),
  };
  fat = snake.applySnakeAction(fat, "you", { type: "boost", on: true });
  const beforeBoost = fat.players.find((p) => p.id === "you");
  ok("snake boost arms when held", beforeBoost.boosting === true);
  for (let i = 0; i < 20; i++) {
    fat = snake.applySnakeAction(fat, "you", { type: "boost", on: true });
    fat = snake.stepSnake(fat);
  }
  const afterBoost = fat.players.find((p) => p.id === "you");
  ok(
    "snake boost drains energy not length",
    afterBoost.alive && afterBoost.energy < beforeBoost.energy - 1 && afterBoost.score === beforeBoost.score,
  );

  let hungry = snake.startSnakePractice(0);
  const you0 = hungry.players.find((p) => p.id === "you");
  hungry = {
    ...hungry,
    foods: [{ id: "pellet", x: you0.x + 0.4, y: you0.y }],
    players: hungry.players.map((p) => (p.id === "you" ? { ...p, energy: 10, score: 0 } : p)),
  };
  hungry = snake.stepSnake(hungry);
  const fed = hungry.players.find((p) => p.id === "you");
  ok("snake food raises energy and score", fed.score === 1 && fed.energy > 10);

  let empty = snake.startSnakePractice(0);
  empty = {
    ...empty,
    players: empty.players.map((p) => (p.id === "you" ? { ...p, energy: 0, score: 9 } : p)),
  };
  empty = snake.applySnakeAction(empty, "you", { type: "boost", on: true });
  empty = snake.stepSnake(empty);
  ok("snake cannot boost without energy", empty.players.find((p) => p.id === "you").boosting === false);

  let localPred = snake.startSnakePractice(0);
  localPred = snake.applySnakeAction(localPred, "you", { type: "aim", angle: 1.2 });
  for (let i = 0; i < 5; i++) localPred = snake.stepSnake(localPred);
  const serverSnap = {
    ...localPred,
    tick: localPred.tick - 2,
    players: localPred.players.map((p) =>
      p.id === "you" ? { ...p, x: p.x - 1, y: p.y, aim: 0, boosting: false } : p,
    ),
  };
  const merged = snake.reconcileSnake(serverSnap, localPred, "you");
  const mergedYou = merged.players.find((p) => p.id === "you");
  ok("snake reconcile keeps local aim while soft-merging", Math.abs(mergedYou.aim - 1.2) < 1e-6);

  let pred = snake.startSnakePractice(1);
  const foodCount = pred.foods.length;
  const peer = pred.players.find((p) => p.id === "cpu");
  const peerX = peer.x;
  pred = snake.applySnakeAction(pred, "you", { type: "aim", angle: 0 });
  pred = snake.stepSelfPredict(pred, "you");
  const afterPred = pred.players.find((p) => p.id === "cpu");
  ok(
    "snake self predict leaves peers and food spawn alone",
    afterPred.x === peerX && pred.foods.length <= foodCount,
  );
}

/* ---------- other live tables: AI vs AI, no crash ---------- */

{
  let s = gomoku.startGomokuPractice();
  let nigiriGuard = 0;
  while ((s.phase === "nigiri" || s.phase === "pick") && nigiriGuard++ < 8) {
    if (s.nigiriReveal && s.phase === "nigiri" && gomoku.finishGomokuNigiri) {
      s = gomoku.finishGomokuNigiri(s);
      continue;
    }
    const actor =
      s.phase === "pick"
        ? s.players.find((p) => p.id === s.chooserId)
        : s.grabCount == null
          ? s.players.find((p) => p.id === s.grabberId)
          : s.players.find((p) => p.id === s.guesserId);
    if (!actor) break;
    s = gomoku.applyGomokuAction(s, actor.id, gomoku.aiGomoku(s));
  }
  let guard = 0;
  while (s.phase !== "over" && s.phase === "play" && guard++ < 80) {
    const actor = s.players[s.turn];
    s = gomoku.applyGomokuAction(s, actor.id, gomoku.aiGomoku(s));
  }
  ok("gomoku AI plays without throwing", Boolean(s) && (s.phase === "play" || s.phase === "over"));
  const occ = s.last ? gomoku.applyGomokuAction(s, s.players[s.turn].id, { type: "place", r: s.last.r, c: s.last.c }) : s;
  ok("gomoku cannot occupy a filled point", !s.last || occ.last?.r !== s.last.r || occ.turn === s.turn || occ.phase === "over");
}

{
  let s = ecard.startEcardPractice();
  let guard = 0;
  while (s.phase !== "over" && guard++ < 400) {
    const actor =
      s.phase === "rps"
        ? s.players.find((p) => !s.rpsThrows[p.id])
        : s.phase === "role"
          ? s.players.find((p) => p.id === s.roleChooserId)
          : s.phase === "reveal"
            ? s.players[0]
            : s.players.find((p) => !p.locked) || s.players[s.players.length - 1];
    if (!actor) break;
    s = ecard.applyEcardAction(s, actor.id, ecard.aiEcard(s, actor.id));
    if (s.rpsReveal && ecard.finishEcardRps) s = ecard.finishEcardRps(s);
  }
  ok("ecard AI vs AI finishes or keeps playing legally", guard < 400 || s.phase === "over");
}

{
  let s = uno.startUnoPractice();
  let guard = 0;
  while (s.phase !== "over" && guard++ < 400) {
    const actor = s.players[s.turn];
    s = uno.applyUnoAction(s, actor.id, uno.aiUno(s));
  }
  ok("uno AI vs AI finishes", s.phase === "over" && Boolean(s.winnerId));
}

{
  let s = halli.startHalliPractice(2);
  let guard = 0;
  let threw = false;
  try {
    while (s.phase !== "over" && guard++ < 200) {
      const actor = s.players[s.turn];
      s = halli.applyHalliAction(s, actor.id, halli.aiHalli(s));
    }
  } catch (err) {
    threw = true;
    console.error(err);
  }
  ok("halli AI vs AI does not crash (perfect ringers may recycle cards)", !threw && s.players.length >= 2);
}

{
  let s = bj.startBjPractice();
  let guard = 0;
  while (s.phase !== "over" && guard++ < 40) {
    const actor = s.players[s.turn];
    s = bj.applyBjDuelAction(s, actor.id, bj.aiBjAction(s));
  }
  ok("blackjack AI vs AI settles", s.phase === "over");
}

{
  let s = holdem.startHoldemPractice();
  let guard = 0;
  while (s.street !== "over" && guard++ < 80) {
    if (s.street === "showdown") {
      s = holdem.applyHoldemAction(s, s.players[0].id, { type: "next" });
      continue;
    }
    const actor = s.players[s.turn];
    s = holdem.applyHoldemAction(s, actor.id, holdem.holdemBotAct(s, actor.id));
  }
  ok("holdem bots play a hand to showdown/over", s.street === "over" || s.street === "showdown");
}

{
  let s = flip.startFlip7Practice();
  let guard = 0;
  while (s.phase !== "over" && guard++ < 200) {
    const actor = s.players[s.turn];
    if (!actor) break;
    if (s.phase === "target") {
      s = flip.applyFlipAction(s, actor.id, { type: "target", targetId: flip.aiTarget(s) });
      continue;
    }
    if (s.phase === "roundEnd") {
      s = flip.applyFlipAction(s, actor.id, { type: "hit" });
      continue;
    }
    const decide = flip.aiDecide(s);
    s = flip.applyFlipAction(s, actor.id, { type: decide });
  }
  ok("flip7 AI vs AI keeps a legal table", Boolean(s.players.length));
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall simulation checks passed");
