export type Cell = { r: number; c: number };

/**
 * Touch-capable devices (including touchscreen laptops) place on the second
 * tap of the same intersection. A second event within 40ms is the same tap
 * firing twice and does not confirm.
 */
export function confirmPlace(
  touch: boolean,
  preview: Cell | null,
  cell: Cell,
  now: number,
  lastAt: number,
): { preview: Cell | null; place: boolean; at: number } {
  if (lastAt > 0 && now - lastAt < 40) {
    return { preview, place: false, at: lastAt };
  }
  if (!touch) return { preview: null, place: true, at: now };
  if (preview && preview.r === cell.r && preview.c === cell.c) {
    return { preview: null, place: true, at: now };
  }
  return { preview: { r: cell.r, c: cell.c }, place: false, at: now };
}

/** maxTouchPoints covers touchscreen PCs; coarse pointers cover phones that report none. */
export function touchPlacement(): boolean {
  if (typeof navigator === "undefined") return false;
  if (navigator.maxTouchPoints > 0) return true;
  const coarse =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;
  const ontouch = typeof window !== "undefined" && "ontouchstart" in window;
  return Boolean(coarse || ontouch);
}
