// Static 2D dessert illustrations painted behind the 3D tank: strawberry cake, jelly, ice cream and pudding.
// Everything is drawn once (per resize) on a canvas that fills the screen, so it stays crisp and does not move.

type G = CanvasRenderingContext2D;

const OUT = "#8a5a48";
const INK = "#4a2c22";

function outline(g: G, w = 2.2) {
  g.lineWidth = w;
  g.strokeStyle = OUT;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.stroke();
}

function lin(g: G, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}

function rr(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function ellipse(g: G, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient, stroke = true, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) outline(g);
}

function shadow(g: G, y = 45, rx = 36) {
  g.beginPath();
  g.ellipse(0, y, rx, 6, 0, 0, Math.PI * 2);
  g.fillStyle = "rgba(120, 82, 60, 0.16)";
  g.fill();
}

function plate(g: G) {
  shadow(g, 46, 46);
  ellipse(g, 0, 40, 46, 9, lin(g, 0, 31, 0, 49, [[0, "#ffffff"], [1, "#efe3d8"]]));
  ellipse(g, 0, 39, 33, 5.5, "rgba(236, 220, 205, 0.7)", false);
}

function face(g: G, x: number, y: number, gap = 10) {
  for (const sx of [-1, 1]) {
    ellipse(g, x + sx * gap, y, 2.9, 3.8, INK, false);
    g.beginPath();
    g.arc(x + sx * gap + 0.9, y - 1.3, 1.1, 0, 7);
    g.fillStyle = "#fff";
    g.fill();
    ellipse(g, x + sx * (gap + 8), y + 5, 4.6, 2.8, "rgba(255, 120, 140, 0.5)", false);
  }
  g.beginPath();
  g.arc(x, y + 3.6, 3.4, 0.15 * Math.PI, 0.85 * Math.PI);
  g.strokeStyle = INK;
  g.lineWidth = 1.7;
  g.lineCap = "round";
  g.stroke();
}

function cherry(g: G, x: number, y: number, r = 6) {
  g.beginPath();
  g.moveTo(x, y - r + 1);
  g.quadraticCurveTo(x + 3, y - r - 9, x + 9, y - r - 10);
  g.strokeStyle = "#4f8a2c";
  g.lineWidth = 1.8;
  g.lineCap = "round";
  g.stroke();
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = lin(g, x - r, y - r, x + r, y + r, [[0, "#ff6a74"], [1, "#d3202f"]]);
  g.fill();
  outline(g, 1.8);
  g.beginPath();
  g.ellipse(x - r * 0.35, y - r * 0.4, r * 0.28, r * 0.18, -0.6, 0, 7);
  g.fillStyle = "rgba(255,255,255,0.8)";
  g.fill();
}

function strawberry(g: G, x: number, y: number, s = 1) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(0, 12);
  g.bezierCurveTo(-15, 5, -13, -11, -2, -10);
  g.quadraticCurveTo(0, -9, 2, -10);
  g.bezierCurveTo(13, -11, 15, 5, 0, 12);
  g.fillStyle = lin(g, -12, -10, 10, 12, [[0, "#ff6b78"], [1, "#e0283c"]]);
  g.fill();
  outline(g, 1.9);
  g.fillStyle = "#ffe9a8";
  for (const [dx, dy] of ([[-5, -3], [3, -4], [-1, 2], [6, 2], [-7, 3], [1, 7]] as [number, number][])) {
    g.beginPath();
    g.ellipse(dx, dy, 0.9, 1.4, 0, 0, 7);
    g.fill();
  }
  g.fillStyle = "#5fb04a";
  for (const a of [-0.9, 0, 0.9]) {
    g.save();
    g.translate(0, -10);
    g.rotate(a);
    g.beginPath();
    g.ellipse(0, -3.4, 2.3, 4.6, 0, 0, 7);
    g.fill();
    outline(g, 1.3);
    g.restore();
  }
  g.restore();
}

// ---- the four desserts (each fits roughly a 100 x 100 box centred on the origin) --------------------

function cake(g: G) {
  plate(g);
  const x0 = -29;
  g.save();
  rr(g, x0, -14, 58, 52, 9);
  g.clip();
  const layers: [number, number, string][] = [
    [28, 38, "#f2c47c"],
    [22, 28, "#fffaf1"],
    [6, 22, "#f7d392"],
    [0, 6, "#fffaf1"],
    [-14, 0, "#f2c47c"],
  ];
  for (const [a, b, c] of layers) {
    g.fillStyle = c;
    g.fillRect(x0, a, 58, b - a);
  }
  g.fillStyle = lin(g, x0, 0, x0 + 58, 0, [[0, "rgba(255,255,255,0.35)"], [0.45, "rgba(255,255,255,0)"], [1, "rgba(150,90,40,0.16)"]]);
  g.fillRect(x0, -14, 58, 52);
  // jam line
  g.fillStyle = "#ff8798";
  g.fillRect(x0, 3, 58, 2.6);
  g.restore();
  rr(g, x0, -14, 58, 52, 9);
  outline(g);
  // pink frosting + drips
  g.fillStyle = lin(g, 0, -28, 0, -6, [[0, "#ffd3de"], [1, "#ffa9c0"]]);
  rr(g, -32, -27, 64, 19, 9.5);
  g.fill();
  outline(g);
  for (const [dx, len] of [[-23, 13], [-8, 8], [9, 15], [24, 9]] as const) {
    rr(g, dx - 4.5, -14, 9, len + 4, 4.5);
    g.fillStyle = "#ffb2c7";
    g.fill();
    outline(g, 1.9);
  }
  // cover the join of frosting and drips
  g.fillStyle = lin(g, 0, -28, 0, -6, [[0, "#ffd3de"], [1, "#ffa9c0"]]);
  rr(g, -31, -26, 62, 12, 6);
  g.fill();
  // whipped dollops
  for (const dx of [-22, 22]) {
    ellipse(g, dx, -29, 8, 6.5, "#fffdf7");
  }
  ellipse(g, -11, -28, 6, 5, "#fffdf7");
  ellipse(g, 11, -28, 6, 5, "#fffdf7");
  strawberry(g, 0, -37, 1.05);
  face(g, 0, 14, 10);
}

function jelly(g: G) {
  plate(g);
  const body = () => {
    g.beginPath();
    g.moveTo(-35, 37);
    g.bezierCurveTo(-37, 20, -28, 6, -24, -6);
    g.bezierCurveTo(-22, -22, -14, -34, 0, -34);
    g.bezierCurveTo(14, -34, 22, -22, 24, -6);
    g.bezierCurveTo(28, 6, 37, 20, 35, 37);
    g.quadraticCurveTo(0, 46, -35, 37);
    g.closePath();
  };
  body();
  g.fillStyle = lin(g, 0, -34, 0, 44, [[0, "#d9c8ff"], [0.55, "#b69bff"], [1, "#8f6cf0"]]);
  g.fill();
  g.save();
  body();
  g.clip();
  // glowing core
  const core = g.createRadialGradient(8, 8, 2, 8, 8, 44);
  core.addColorStop(0, "rgba(255,255,255,0.45)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = core;
  g.fillRect(-45, -40, 90, 90);
  // ridges
  g.lineWidth = 2;
  for (const [tx, bx] of ([[-14, -22], [-5, -8], [5, 8], [14, 22]] as [number, number][])) {
    g.beginPath();
    g.moveTo(tx, -30);
    g.quadraticCurveTo(tx * 1.7, 4, bx * 1.4, 40);
    g.strokeStyle = "rgba(95, 62, 190, 0.22)";
    g.stroke();
    g.beginPath();
    g.moveTo(tx + 1.8, -30);
    g.quadraticCurveTo(tx * 1.7 + 1.8, 4, bx * 1.4 + 1.8, 40);
    g.strokeStyle = "rgba(255, 255, 255, 0.34)";
    g.stroke();
  }
  g.restore();
  body();
  outline(g, 2.3);
  // glossy highlights
  g.beginPath();
  g.moveTo(-18, -20);
  g.quadraticCurveTo(-25, -4, -28, 14);
  g.strokeStyle = "rgba(255,255,255,0.85)";
  g.lineWidth = 4.5;
  g.lineCap = "round";
  g.stroke();
  g.beginPath();
  g.arc(-12, -27, 2.2, 0, 7);
  g.fillStyle = "rgba(255,255,255,0.85)";
  g.fill();
  // mint leaves + raspberry
  g.fillStyle = "#79c97a";
  for (const a of [-0.8, 0.8]) {
    g.save();
    g.translate(0, -34);
    g.rotate(a);
    g.beginPath();
    g.ellipse(0, -6, 4, 9, 0, 0, 7);
    g.fill();
    outline(g, 1.5);
    g.restore();
  }
  g.beginPath();
  g.arc(0, -36, 6.4, 0, 7);
  g.fillStyle = lin(g, -6, -42, 6, -30, [[0, "#ff7b8d"], [1, "#d52a4a"]]);
  g.fill();
  outline(g, 1.8);
  g.fillStyle = "rgba(255,255,255,0.55)";
  for (const [dx, dy] of ([[-2.4, -38], [1.8, -38.5], [-0.4, -34.4], [3, -34.5]] as [number, number][])) {
    g.beginPath();
    g.arc(dx, dy, 1.1, 0, 7);
    g.fill();
  }
  face(g, 0, 8, 10);
}

function iceCream(g: G) {
  shadow(g, 49, 20);
  // waffle cone
  g.beginPath();
  g.moveTo(-21, 6);
  g.lineTo(21, 6);
  g.lineTo(0, 49);
  g.closePath();
  g.fillStyle = lin(g, -21, 0, 21, 0, [[0, "#f6cf8c"], [1, "#e7a95a"]]);
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = "rgba(190, 120, 50, 0.55)";
  g.lineWidth = 1.7;
  for (let i = -60; i < 60; i += 11) {
    g.beginPath();
    g.moveTo(i, 4);
    g.lineTo(i + 50, 52);
    g.moveTo(i + 50, 4);
    g.lineTo(i, 52);
    g.stroke();
  }
  g.restore();
  g.beginPath();
  g.moveTo(-21, 6);
  g.lineTo(21, 6);
  g.lineTo(0, 49);
  g.closePath();
  outline(g);
  // lower scoop with melted skirt
  const pink = lin(g, 0, -26, 0, 14, [[0, "#ffc9de"], [1, "#ff9dc0"]]);
  g.beginPath();
  g.arc(0, -4, 24, Math.PI * 0.92, Math.PI * 2.08);
  g.bezierCurveTo(30, 6, 28, 12, 22, 11);
  g.bezierCurveTo(18, 16, 13, 12, 10, 12);
  g.bezierCurveTo(7, 19, 1, 16, -2, 12);
  g.bezierCurveTo(-7, 17, -12, 14, -14, 11);
  g.bezierCurveTo(-20, 15, -26, 10, -26, 4);
  g.closePath();
  g.fillStyle = pink;
  g.fill();
  outline(g);
  g.beginPath();
  g.moveTo(-17, -16);
  g.quadraticCurveTo(-23, -6, -20, 2);
  g.strokeStyle = "rgba(255,255,255,0.7)";
  g.lineWidth = 3.4;
  g.lineCap = "round";
  g.stroke();
  // upper scoop
  ellipse(g, 0, -28, 17, 15.5, lin(g, 0, -44, 0, -12, [[0, "#d8f6ea"], [1, "#a9e4cd"]]));
  g.beginPath();
  g.moveTo(-10, -37);
  g.quadraticCurveTo(-14, -31, -12, -26);
  g.strokeStyle = "rgba(255,255,255,0.75)";
  g.lineWidth = 2.6;
  g.stroke();
  const sp = ["#ff7aa0", "#6db8ff", "#ffd34d", "#9d7bff"];
  [[-7, -30, 0.6], [5, -35, -0.5], [9, -26, 1.1], [-2, -22, -0.9], [-11, -22, 0.2]].forEach(([x, y, a], i) => {
    g.save();
    g.translate(x!, y!);
    g.rotate(a!);
    g.fillStyle = sp[i % sp.length]!;
    rr(g, -2.6, -0.9, 5.2, 1.9, 0.9);
    g.fill();
    g.restore();
  });
  cherry(g, 1, -46, 5.8);
  face(g, 0, -2, 10);
}

function pudding(g: G) {
  plate(g);
  g.beginPath();
  g.moveTo(-28, -14);
  g.bezierCurveTo(-36, 6, -40, 24, -39, 34);
  g.quadraticCurveTo(-39, 40, -31, 40);
  g.lineTo(31, 40);
  g.quadraticCurveTo(39, 40, 39, 34);
  g.bezierCurveTo(40, 24, 36, 6, 28, -14);
  g.closePath();
  g.fillStyle = lin(g, 0, -14, 0, 40, [[0, "#ffe486"], [1, "#ffbd2a"]]);
  g.fill();
  outline(g, 2.3);
  g.beginPath();
  g.moveTo(-26, -4);
  g.quadraticCurveTo(-33, 14, -33, 30);
  g.strokeStyle = "rgba(255,255,255,0.7)";
  g.lineWidth = 4.2;
  g.lineCap = "round";
  g.stroke();
  // caramel cap and drips
  const car = lin(g, 0, -26, 0, 10, [[0, "#c47a38"], [1, "#7c4217"]]);
  for (const [dx, len] of [[-23, 15], [-7, 21], [10, 12], [25, 17]] as const) {
    rr(g, dx - 4.6, -14, 9.2, len + 6, 4.6);
    g.fillStyle = car;
    g.fill();
    outline(g, 1.9);
  }
  rr(g, -33, -27, 66, 17, 8.5);
  g.fillStyle = car;
  g.fill();
  outline(g, 2.2);
  g.fillStyle = "rgba(255, 220, 160, 0.55)";
  rr(g, -22, -24, 20, 3.2, 1.6);
  g.fill();
  // whipped cream + cherry
  ellipse(g, 0, -29, 15, 7, "#fffdf6");
  ellipse(g, 0, -36, 10, 6, "#fffdf6");
  ellipse(g, 0, -42, 5.8, 4.6, "#fffdf6");
  cherry(g, 3, -50, 5.6);
  face(g, 0, 12, 11);
}

// ---- small decorations ------------------------------------------------------------------------------

function sparkle(g: G, x: number, y: number, r: number, color: string) {
  g.save();
  g.translate(x, y);
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 ? r * 0.28 : r;
    g.lineTo(Math.cos(a - Math.PI / 2) * rad, Math.sin(a - Math.PI / 2) * rad);
  }
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.restore();
}

function heart(g: G, x: number, y: number, r: number, color: string) {
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(0, r * 0.9);
  g.bezierCurveTo(-r * 1.5, -r * 0.1, -r * 0.7, -r * 1.2, 0, -r * 0.4);
  g.bezierCurveTo(r * 0.7, -r * 1.2, r * 1.5, -r * 0.1, 0, r * 0.9);
  g.fillStyle = color;
  g.fill();
  g.restore();
}

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Paints the whole page background. `tankHalf` is the half width of the tank on screen, in CSS pixels. */
export function paintBackdrop(g: G, w: number, h: number, tankHalf: number) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = "#f4f2ee";
  g.fillRect(0, 0, w, h);
  const glow = (x: number, y: number, r: number, rgb: string, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${rgb},${a})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const m = Math.max(40, w / 2 - tankHalf);
  const big = Math.max(w, h);
  glow(w * 0.12, h * 0.2, big * 0.38, "255,200,216", 0.5);
  glow(w * 0.9, h * 0.28, big * 0.4, "255,232,176", 0.5);
  glow(w * 0.1, h * 0.85, big * 0.38, "206,232,255", 0.5);
  glow(w * 0.9, h * 0.85, big * 0.36, "212,240,222", 0.5);
  glow(w / 2, h * 0.5, big * 0.34, "255,255,255", 0.55);

  const S = Math.min(Math.max(62, Math.min(m * 0.84, h * 0.28)), 250);
  const draw = (fn: (g: G) => void, x: number, y: number, size: number, tilt = 0) => {
    g.save();
    g.translate(x, y);
    g.rotate(tilt);
    g.scale(size / 100, size / 100);
    fn(g);
    g.restore();
  };

  const lx = m * 0.6;
  const rx = w - m * 0.6;
  const R = rng(7);
  // sparkles and hearts near the dessert groups
  const palette = ["#ffd34d", "#ff9fbd", "#8fc9ff", "#b9a3ff", "#9fe0b8"];
  const spots: [number, number][] = [
    [lx, h * 0.52],
    [lx + m * 0.04, h * 0.84],
    [rx, h * 0.3],
    [rx - m * 0.06, h * 0.72],
  ];
  for (const [sx, sy] of spots) {
    for (let i = 0; i < 5; i++) {
      const a = R() * Math.PI * 2;
      const d = S * (0.62 + R() * 0.4);
      const x = sx + Math.cos(a) * d;
      const y = sy + Math.sin(a) * d * 0.9;
      if (x < 6 || x > w - 6 || y < 6 || y > h - 6) continue;
      const c = palette[Math.floor(R() * palette.length)]!;
      if (i % 3 === 0) heart(g, x, y, 4 + R() * 4, c);
      else if (i % 3 === 1) sparkle(g, x, y, 5 + R() * 6, c);
      else {
        g.beginPath();
        g.arc(x, y, 2.2 + R() * 2, 0, 7);
        g.fillStyle = c;
        g.fill();
      }
    }
  }

  draw(cake, lx, h * 0.52, S, -0.04);
  draw(jelly, lx + m * 0.04, h * 0.84, S * 0.96, 0.03);
  draw(iceCream, rx, h * 0.3, S * 1.02, 0.05);
  draw(pudding, rx - m * 0.06, h * 0.72, S * 0.96, -0.03);

  // on wide screens there is room for a second, smaller column
  if (m > S * 2.4) {
    const s2 = S * 0.62;
    draw(pudding, m * 0.14 + s2 * 0.5, h * 0.5, s2, 0.04);
    draw(cake, w - m * 0.14 - s2 * 0.5, h * 0.52, s2, -0.04);
  }
}
