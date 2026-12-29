import { useEffect, useRef } from "react";

type Flake = { x: number; y: number; r: number; v: number; drift: number; ph: number; rot: number; spin: number; star: boolean };

/** Soft falling snow over the whole page: little dots plus a few six-armed flakes. Never blocks clicks. */
export function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    if (!g) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = performance.now();

    const make = (fresh: boolean): Flake => {
      const big = Math.random() < 0.28;
      const r = big ? 5 + Math.random() * 6 : 2 + Math.random() * 3;
      return {
        x: Math.random() * w,
        y: fresh ? Math.random() * h : -r * 2,
        r,
        v: 16 + r * 3.2 + Math.random() * 14,
        drift: 6 + Math.random() * 12,
        ph: Math.random() * 7,
        rot: Math.random() * 6.3,
        spin: (Math.random() - 0.5) * 0.9,
        star: big,
      };
    };

    const resize = () => {
      const mac = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel";
      // A full-page Retina snow layer sits on top of the WebGL canvas and makes Safari miss frames.
      dpr = Math.min(window.devicePixelRatio || 1, mac ? 1 : 2);
      w = cv.clientWidth;
      h = cv.clientHeight;
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      const n = Math.round(Math.min(90, Math.max(30, (w * h) / 14000)));
      flakes = Array.from({ length: n }, () => make(true));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);

    const draw = (t: number) => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      for (const f of flakes) {
        const x = f.x + Math.sin(t / 1000 * 0.9 + f.ph) * f.drift;
        g.save();
        g.translate(x, f.y);
        if (f.star) {
          g.rotate(f.rot);
          g.lineCap = "round";
          g.strokeStyle = "rgba(255,255,255,0.95)";
          g.lineWidth = Math.max(2.2, f.r * 0.42);
          g.beginPath();
          for (let i = 0; i < 3; i++) {
            const a = (i * Math.PI) / 3;
            g.moveTo(Math.cos(a) * f.r, Math.sin(a) * f.r);
            g.lineTo(-Math.cos(a) * f.r, -Math.sin(a) * f.r);
          }
          g.stroke();
          g.strokeStyle = "rgba(110,150,230,0.95)";
          g.lineWidth = Math.max(1, f.r * 0.26);
          g.stroke();
        } else {
          g.fillStyle = "rgba(236, 244, 255, 0.95)";
          g.beginPath();
          g.arc(0, 0, f.r, 0, 7);
          g.fill();
        }
        g.restore();
      }
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i]!;
        f.y += f.v * dt;
        f.rot += f.spin * dt;
        if (f.y > h + f.r * 2) flakes[i] = make(false);
      }
      draw(now);
    };
    if (still) draw(0);
    else raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="jelly-snow" aria-hidden="true" />;
}
