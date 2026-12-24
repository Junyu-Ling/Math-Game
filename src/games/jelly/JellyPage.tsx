import { useEffect, useRef, useState } from "react";
import type { Action, Hud, JellyController } from "./controller";
import { KINDS, SHAPE_CELLS, type Kind } from "./engine";
import { DEFAULT_COLORS, PALETTES, loadColors, matchingPalette, sameColors, saveColors, type JellyColors } from "./colors";
import { Snow } from "./Snow";
import { useGod } from "../../components/GodPeek";

const PIECE_NAME: Record<Kind, string> = {
  I: "I",
  O: "O",
  T: "T",
  S: "S",
  Z: "Z",
  J: "J",
  L: "L",
};

const EMPTY: Hud = {
  started: false,
  paused: false,
  over: false,
  score: 0,
  lines: 0,
  level: 1,
  best: 0,
  hold: null,
  canHold: true,
  next: [],
  toast: null,
  toastId: 0,
  muted: false,
};

function Mini({ kind, dim, colors }: { kind: Kind | null; dim?: boolean; colors: JellyColors }) {
  if (!kind) return <div className="jelly-mini empty" />;
  const cells = SHAPE_CELLS[kind][0]!;
  const minX = Math.min(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y));
  const w = Math.max(...cells.map((c) => c.x)) - minX + 1;
  const h = Math.max(...cells.map((c) => c.y)) - minY + 1;
  return (
    <div className={`jelly-mini${dim ? " dim" : ""}`} style={{ ["--jc" as string]: colors[kind] }}>
      <div className="jelly-mini-grid" style={{ gridTemplateColumns: `repeat(${w}, 1fr)`, gridTemplateRows: `repeat(${h}, 1fr)`, aspectRatio: `${w} / ${h}` }}>
        {cells.map((c, i) => (
          <i key={i} style={{ gridColumn: c.x - minX + 1, gridRow: c.y - minY + 1 }} />
        ))}
      </div>
    </div>
  );
}

function Pad({ ctl, a, children, label }: { ctl: React.RefObject<JellyController | null>; a: Action; children: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        ctl.current?.press(a);
      }}
      onPointerUp={() => ctl.current?.release(a)}
      onPointerCancel={() => ctl.current?.release(a)}
    >
      {children}
    </button>
  );
}

export function JellyPage() {
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<JellyController | null>(null);
  const swipe = useRef({ id: -1, x: 0, y: 0, moved: false, axis: "" as "" | "x" | "y" });
  const [hud, setHud] = useState<Hud>(EMPTY);
  const [fail, setFail] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [colors, setColors] = useState<JellyColors>(loadColors);
  const [colorsOpen, setColorsOpen] = useState(false);
  const god = useGod();

  const applyColors = (next: JellyColors) => {
    setColors(next);
    saveColors(next);
    ctl.current?.applyColors(next);
  };

  const openColors = () => {
    ctl.current?.pause();
    setColorsOpen(true);
  };

  useEffect(() => {
    let dead = false;
    let made: JellyController | null = null;
    void import("./controller")
      .then(({ JellyController }) => {
        if (dead || !host.current) return;
        try {
          made = new JellyController(host.current, setHud);
          made.applyColors(loadColors());
          ctl.current = made;
          (window as unknown as { __jelly?: unknown }).__jelly = made;
        } catch (err) {
          setFail(err instanceof Error ? err.message : "WebGL is not available");
        }
      })
      .catch((err) => setFail(err instanceof Error ? err.message : "Could not load the 3D engine"));
    return () => {
      dead = true;
      made?.destroy();
      ctl.current = null;
    };
  }, []);

  useEffect(() => {
    if (!hud.toast) return;
    setToast(hud.toast);
    const t = window.setTimeout(() => setToast(null), 1800);
    return () => window.clearTimeout(t);
  }, [hud.toastId, hud.toast]);

  return (
    <div className="arcade-frame jelly-page">
      <div className="jelly-stage">
      <div
        className="jelly-host"
        ref={host}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse") return;
          swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, axis: "" };
        }}
        onPointerMove={(e) => {
          const s = swipe.current;
          if (s.id !== e.pointerId) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (!s.axis && Math.hypot(dx, dy) > 18) s.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
          if (s.axis === "x" && Math.abs(dx) > 28) {
            const dir = dx > 0 ? "right" : "left";
            ctl.current?.press(dir);
            ctl.current?.release(dir);
            s.x = e.clientX;
            s.moved = true;
          } else if (s.axis === "y" && dy > 36) {
            ctl.current?.press("down");
            s.moved = true;
          } else if (s.axis === "y" && dy < -42) {
            ctl.current?.press("drop");
            ctl.current?.release("drop");
            s.moved = true;
            s.id = -1;
          }
        }}
        onPointerUp={(e) => {
          const s = swipe.current;
          if (s.id !== e.pointerId) return;
          ctl.current?.release("down");
          if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 16) {
            ctl.current?.press("rotate");
            ctl.current?.release("rotate");
          }
          s.id = -1;
        }}
        onPointerCancel={() => {
          ctl.current?.release("down");
          swipe.current.id = -1;
        }}
      />
      <Snow />
      </div>
      {fail ? (
        <div className="jelly-overlay">
          <div className="jelly-card">
            <h2>3D view unavailable</h2>
            <p>{fail}. Jelly Stack needs WebGL — try another browser or enable hardware acceleration.</p>
          </div>
        </div>
      ) : null}

      <aside className="jelly-side left" aria-label="Hold and stats">
        <div className="jelly-box">
          <span>Hold</span>
          <Mini kind={hud.hold} dim={!hud.canHold} colors={colors} />
        </div>
        <div className="jelly-box stat">
          <span>Score</span>
          <b>{hud.score.toLocaleString()}</b>
        </div>
        <div className="jelly-box stat">
          <span>Lines</span>
          <b>{hud.lines}</b>
        </div>
        <div className="jelly-box stat">
          <span>Level</span>
          <b>{hud.level}</b>
        </div>
        <div className="jelly-box stat">
          <span>Best</span>
          <b>{hud.best.toLocaleString()}</b>
        </div>
      </aside>

      <aside className="jelly-side right" aria-label="Next pieces">
        <div className="jelly-box">
          <span>Next</span>
          {hud.next.slice(0, god ? 6 : 3).map((k, i) => (
            <Mini key={i + k} kind={k} colors={colors} />
          ))}
        </div>
        <button type="button" className="jelly-pause" onClick={() => ctl.current?.togglePause()}>
          {hud.paused ? "Resume" : "Pause"}
        </button>
        <button type="button" className="jelly-mute" onClick={() => ctl.current?.toggleMute()}>
          {hud.muted ? "Sound off" : "Sound on"}
        </button>
        <button type="button" className="jelly-mute" onClick={openColors}>
          Colors
        </button>
        <div className="jelly-keys">
          <b>← →</b> move · <b>↑ / X</b> rotate · <b>Z</b> rotate back
          <br />
          <b>↓</b> soft drop · <b>Space</b> fast drop
          <br />
          <b>C / Shift</b> hold · <b>P</b> pause · <b>M</b> sound
        </div>
      </aside>

      {toast ? <div className="jelly-toast" key={hud.toastId}>{toast}</div> : null}

      {!fail && !colorsOpen && (!hud.started || hud.over || hud.paused) ? (
        <div className="jelly-overlay">
          <div className="jelly-card">
            {hud.over ? (
              <>
                <h2>Splat!</h2>
                <p>
                  Final score <b>{hud.score.toLocaleString()}</b> · {hud.lines} lines
                </p>
                <button className="btn btn-go" onClick={() => ctl.current?.start()}>
                  Play again
                </button>
              </>
            ) : hud.paused ? (
              <>
                <h2>Paused</h2>
                <button className="btn btn-go" onClick={() => ctl.current?.togglePause()}>
                  Resume
                </button>
              </>
            ) : (
              <>
                <h2>Jelly Stack</h2>
                <p>Real jelly physics: every block squashes, wobbles and jiggles its neighbours. Fill rows to pop them.</p>
                <button className="btn btn-go" onClick={() => ctl.current?.start()}>
                  Start
                </button>
                <button className="btn btn-ghost" type="button" onClick={openColors}>
                  Colors
                </button>
                <small>Tap Start, or press Enter</small>
                <small className="jelly-touch-hint">Swipe to move, tap to rotate, swipe up to drop</small>
              </>
            )}
          </div>
        </div>
      ) : null}

      <div className="jelly-pad" aria-label="Touch controls">
        <Pad ctl={ctl} a="left" label="Move left">◀</Pad>
        <Pad ctl={ctl} a="rotateCcw" label="Rotate back">↺</Pad>
        <Pad ctl={ctl} a="rotate" label="Rotate">↻</Pad>
        <Pad ctl={ctl} a="right" label="Move right">▶</Pad>
        <Pad ctl={ctl} a="down" label="Soft drop">▼</Pad>
        <Pad ctl={ctl} a="drop" label="Fast drop">⤓</Pad>
        <Pad ctl={ctl} a="hold" label="Hold">HOLD</Pad>
        <button type="button" className="jelly-pad-pause" onClick={() => ctl.current?.togglePause()}>
          {hud.paused ? "▶" : "II"}
        </button>
        <button type="button" className="jelly-mute jelly-pad-mute" onClick={() => ctl.current?.toggleMute()}>
          {hud.muted ? "Off" : "On"}
        </button>
        <button type="button" className="jelly-pad-colors" onClick={openColors}>
          Color
        </button>
      </div>

      {colorsOpen ? (
        <div className="jelly-overlay" role="dialog" aria-label="Piece colors">
          <div className="jelly-card jelly-colors">
            <h2>Colors</h2>
            <p>Pick a set, or change any piece. It stays on this device.</p>
            <div className="jelly-palettes" role="listbox" aria-label="Color sets">
              {PALETTES.map((palette) => {
                const on = matchingPalette(colors)?.id === palette.id;
                return (
                  <button
                    key={palette.id}
                    type="button"
                    role="option"
                    aria-selected={on}
                    className={`jelly-palette${on ? " on" : ""}`}
                    onClick={() => applyColors({ ...palette.colors })}
                  >
                    <span className="jelly-palette-dots" aria-hidden>
                      {KINDS.map((kind) => (
                        <i key={kind} style={{ background: palette.colors[kind] }} />
                      ))}
                    </span>
                    {palette.name}
                  </button>
                );
              })}
            </div>
            <div className="jelly-color-list">
              {KINDS.map((kind) => (
                <label key={kind} className="jelly-color-row">
                  <Mini kind={kind} colors={colors} />
                  <span>{PIECE_NAME[kind]}</span>
                  <input
                    type="color"
                    value={colors[kind]}
                    aria-label={`${kind} piece color`}
                    onChange={(e) => applyColors({ ...colors, [kind]: e.target.value.toLowerCase() })}
                  />
                </label>
              ))}
            </div>
            <div className="jelly-color-actions">
              <button className="btn btn-ghost" type="button" disabled={sameColors(colors, DEFAULT_COLORS)} onClick={() => applyColors({ ...DEFAULT_COLORS })}>
                Reset
              </button>
              <button className="btn btn-go" type="button" onClick={() => setColorsOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
