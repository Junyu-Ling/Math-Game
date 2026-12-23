import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

function axisPad(style: CSSStyleDeclaration, vertical: boolean) {
  return vertical
    ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    : parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
}

// Room in the parent lane, not the wrapper. The wrapper hugs the zoomed cards,
// so measuring it makes the next pass see an even shorter box and zoom falls to the floor.
function laneRoom(wrap: HTMLElement, vertical: boolean) {
  const style = getComputedStyle(wrap);
  const pad = axisPad(style, vertical);
  const parent = wrap.parentElement;
  if (!parent) {
    const raw = vertical ? wrap.clientHeight : wrap.clientWidth;
    return raw - pad - 6;
  }
  const pStyle = getComputedStyle(parent);
  const pSize = (vertical ? parent.clientHeight : parent.clientWidth) - axisPad(pStyle, vertical);
  // Siblings only eat room when the parent lays them out along the same axis. A name label
  // stacked above a row of cards takes no width, and subtracting it shrank hands to nothing.
  const along = pStyle.display.includes("flex") && pStyle.flexDirection.startsWith(vertical ? "column" : "row");
  if (!along) return pSize - pad - 6;
  let siblings = 0;
  let count = 0;
  for (const el of parent.children) {
    if (!(el instanceof HTMLElement)) continue;
    count += 1;
    if (el === wrap) continue;
    siblings += vertical ? el.offsetHeight : el.offsetWidth;
  }
  const gap = parseFloat(pStyle.columnGap) || parseFloat(pStyle.gap) || 0;
  const gaps = Math.max(0, count - 1) * (Number.isFinite(gap) ? gap : 0);
  return pSize - siblings - gaps - pad - 6;
}

export function measureFit(wrap: HTMLElement, row: HTMLElement, vertical: boolean) {
  const style = getComputedStyle(wrap);
  const padCross = vertical
    ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  const alongAvail = laneRoom(wrap, vertical);
  const crossAvail = (vertical ? wrap.clientWidth : wrap.clientHeight) - padCross - 6;
  if (alongAvail < 8) return null;
  const prev = row.style.zoom;
  row.style.zoom = "1";
  const kids = row.children.length ? [...row.children] : [row];
  let min = Infinity;
  let max = -Infinity;
  for (const kid of kids) {
    const box = kid.getBoundingClientRect();
    if (vertical) {
      min = Math.min(min, box.top);
      max = Math.max(max, box.bottom);
    } else {
      min = Math.min(min, box.left);
      max = Math.max(max, box.right);
    }
  }
  const rowBox = row.getBoundingClientRect();
  const along = vertical ? Math.max(row.scrollHeight, rowBox.height) : Math.max(row.scrollWidth, rowBox.width);
  const cross = vertical ? Math.max(row.scrollWidth, rowBox.width) : Math.max(row.scrollHeight, rowBox.height);
  const need = Math.max(along, max - min) + 12;
  // Only scale the cross axis when a parent has already made the wrapper shorter than the cards.
  const crossTight = vertical ? wrap.clientWidth + 1 < row.scrollWidth : wrap.clientHeight + 1 < row.scrollHeight;
  row.style.zoom = prev;
  if (!Number.isFinite(need) || need <= 0) return 1;
  const alongScale = need > alongAvail ? alongAvail / need : 1;
  const crossScale = crossTight && crossAvail > 8 && cross > crossAvail ? crossAvail / cross : 1;
  return Math.max(0.28, Math.min(alongScale, crossScale));
}

/** Distance between card left edges: `max` when there is room, never tighter than `min`. */
export type Fan = { min: number; max?: number };

export function FitCards({
  vertical = false,
  lockSize = false,
  holdZoom = false,
  wrap: wraps = false,
  fan,
  className = "",
  children,
}: {
  vertical?: boolean;
  lockSize?: boolean;
  holdZoom?: boolean;
  /** Keep cards at full size and break onto more lines. */
  wrap?: boolean;
  /** Keep cards at full size and overlap them like a held hand. */
  fan?: Fan;
  className?: string;
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [step, setStep] = useState<number | null>(null);
  const [scroll, setScroll] = useState(false);
  const fanMin = fan?.min;
  const fanMax = fan?.max;

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const row = rowRef.current;
    if (!wrap || !row) return;
    if (wraps || lockSize) {
      setZoom((z) => (z === 1 ? z : 1));
      return;
    }
    if (fanMin != null) {
      const spread = () => {
        const first = row.firstElementChild;
        if (!(first instanceof HTMLElement || first instanceof SVGElement)) return;
        const room = laneRoom(wrap, false);
        const card = first.getBoundingClientRect().width;
        const count = row.children.length;
        if (card <= 0 || room <= 0) return;
        const widest = fanMax ?? card + 8;
        const fit = count > 1 ? (room - card) / (count - 1) : widest;
        const next = Math.min(widest, Math.max(fanMin, fit));
        setStep((s) => (s != null && Math.abs(s - next) < 0.5 ? s : next));
        setScroll(card + next * (count - 1) > room + 1);
      };
      spread();
      const ro = new ResizeObserver(() => requestAnimationFrame(spread));
      ro.observe(wrap);
      if (wrap.parentElement) ro.observe(wrap.parentElement);
      if (row.firstElementChild) ro.observe(row.firstElementChild);
      return () => ro.disconnect();
    }
    if (holdZoom) return;
    const fit = () => {
      const next = measureFit(wrap, row, vertical);
      if (next == null) return;
      setZoom((z) => (Math.abs(z - next) < 0.004 ? z : next));
    };
    fit();
    const ro = new ResizeObserver(() => requestAnimationFrame(fit));
    ro.observe(wrap);
    ro.observe(row);
    return () => ro.disconnect();
  }, [children, vertical, lockSize, holdZoom, wraps, fanMin, fanMax]);

  const mode = `${vertical ? " is-vertical" : ""}${wraps ? " is-wrap" : ""}${fan ? " is-fan" : ""}${scroll ? " is-scroll" : ""}`;
  const rowStyle = fan
    ? ({ "--fan-step": step == null ? undefined : `${step}px` } as CSSProperties)
    : { zoom };

  return (
    <div className={`cards-fit${mode} ${className}`.trim()} ref={wrapRef}>
      <div className="pcards" ref={rowRef} style={rowStyle}>
        {children}
      </div>
    </div>
  );
}

export function SideCard({ children }: { children: ReactNode }) {
  return <span className="side-card">{children}</span>;
}
