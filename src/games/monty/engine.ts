export type Door = 0 | 1 | 2;

export type MontyPhase = "pick" | "offer" | "over";

export type MontyState = {
  prize: Door;
  pick: Door | null;
  opened: Door | null;
  final: Door | null;
  phase: MontyPhase;
  won: boolean | null;
  switched: boolean | null;
  message: string;
  rounds: number;
  wins: number;
};

const DOORS: Door[] = [0, 1, 2];

function randomDoor(): Door {
  return DOORS[Math.floor(Math.random() * DOORS.length)]!;
}

export function startMonty(prev?: Pick<MontyState, "rounds" | "wins">): MontyState {
  return {
    prize: randomDoor(),
    pick: null,
    opened: null,
    final: null,
    phase: "pick",
    won: null,
    switched: null,
    message: "Pick one door. One door hides the prize.",
    rounds: prev?.rounds ?? 0,
    wins: prev?.wins ?? 0,
  };
}

export function doorLabel(door: Door) {
  return `Door ${door + 1}`;
}

/** Wrong first pick ends the round. A correct first pick opens one empty door and offers a switch. */
export function pickDoor(state: MontyState, door: Door): MontyState {
  if (state.phase !== "pick") return state;
  if (door !== state.prize) {
    return {
      ...state,
      pick: door,
      final: door,
      phase: "over",
      won: false,
      switched: false,
      rounds: state.rounds + 1,
      message: `${doorLabel(door)} is empty. You lose.`,
    };
  }
  const empty = DOORS.filter((item) => item !== door);
  const opened = empty[Math.floor(Math.random() * empty.length)]!;
  return {
    ...state,
    pick: door,
    opened,
    phase: "offer",
    message: `${doorLabel(opened)} is empty. Stay with ${doorLabel(door)}, or switch to the other closed door?`,
  };
}

export function decideMonty(state: MontyState, stay: boolean, god = false): MontyState {
  if (state.phase !== "offer" || state.pick == null || state.opened == null) return state;
  const other = DOORS.find((item) => item !== state.pick && item !== state.opened)!;
  const final = stay ? state.pick : other;
  // Without god view, a stay moves the prize to the other closed door.
  const prize = stay && !god ? other : state.prize;
  const won = final === prize;
  return {
    ...state,
    prize,
    final,
    phase: "over",
    won,
    switched: !stay,
    rounds: state.rounds + 1,
    wins: state.wins + (won ? 1 : 0),
    message: won
      ? `${doorLabel(final)} holds the prize. You win.`
      : `${doorLabel(final)} is empty. The prize was behind ${doorLabel(prize)}.`,
  };
}
