// Three.js view for Jelly Stack: a glass-front tank, glossy translucent jelly pieces with a spring
// soft-body (squash, shear, per-cell wobble), contact shadows, and pop-and-burst clears.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { COLS, ROWS, VISIBLE, KINDS, type Cell, type Kind } from "./engine";
import { buildJelly, type JellyData } from "./jellyMesh";
import { buildDecor, type Decor } from "./decor";
import { hexToNumber, loadColors, type JellyColors } from "./colors";

const saved = loadColors();
export const KIND_COLOR: Record<Kind, number> = {
  I: hexToNumber(saved.I),
  O: hexToNumber(saved.O),
  T: hexToNumber(saved.T),
  S: hexToNumber(saved.S),
  Z: hexToNumber(saved.Z),
  J: hexToNumber(saved.J),
  L: hexToNumber(saved.L),
};

export function setKindColors(colors: JellyColors) {
  for (const kind of KINDS) KIND_COLOR[kind] = hexToNumber(colors[kind]);
}

const WALL_TOP = VISIBLE + 3.4;

export const worldX = (col: number) => col - (COLS - 1) / 2;
export const worldY = (row: number) => ROWS - 1 - row + 0.5;

const materials = new Map<number, THREE.MeshPhysicalMaterial>();
function jellyMaterial(color: number) {
  let m = materials.get(color);
  if (!m) {
    const c = new THREE.Color(color);
    m = new THREE.MeshPhysicalMaterial({
      color: c,
      roughness: 0.14,
      metalness: 0,
      transmission: 0.78,
      thickness: 1.7,
      ior: 1.38,
      attenuationColor: c,
      attenuationDistance: 0.55,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      specularIntensity: 1,
      envMapIntensity: 1.25,
      sheen: 0.35,
      sheenColor: c.clone().lerp(new THREE.Color(0xffffff), 0.5),
      sheenRoughness: 0.4,
    });
    materials.set(color, m);
  }
  return m;
}

type Piece = {
  kind: Kind;
  cells: Cell[];
  data: JellyData;
  mesh: THREE.Mesh;
  pos: THREE.Vector2;
  vel: THREE.Vector2;
  target: THREE.Vector2;
  // soft body
  s: number;
  sv: number;
  l: number;
  lv: number;
  rz: number;
  rzv: number;
  off: Float32Array;
  offv: Float32Array;
  awake: boolean;
  /** Active piece with a wall or other jelly within one cell: no spin, shear or bulge, so it cannot clip into them. */
  tight: boolean;
  active: boolean;
  /** Free fall (gravity) after a clear or a hard drop; value = seconds of delay left. */
  fall: number;
  falling: boolean;
  drop: boolean;
  /** Set while the player is fast-dropping: the jelly follows its cell closely instead of trailing behind. */
  chase: boolean;
  /** Hard drop whose landing jolt is still owed. */
  landing: number;
  settle: boolean;
  /** Vertices already match the undeformed shape, so a resting frame can skip the buffer upload. */
  restMesh: boolean;
};

type Fx = {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  max: number;
  base: number;
  squash: boolean;
};

const cellCentroid = (cells: Cell[]) => ({
  x: cells.reduce((s, c) => s + c.x, 0) / cells.length,
  y: cells.reduce((s, c) => s + c.y, 0) / cells.length,
});

/** The site's warm paper tone with a few soft pastel jelly glows, so the page matches the rest of the site. */
function backdropTexture() {
  const c = document.createElement("canvas");
  c.width = 1536;
  c.height = 1195;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4f2ee";
  g.fillRect(0, 0, c.width, c.height);
  const glow = (x: number, y: number, r: number, rgb: string, a: number) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${rgb},${a})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  glow(200, 230, 380, "255,196,214", 0.55);
  glow(1360, 300, 420, "190,225,255", 0.55);
  glow(260, 960, 420, "255,233,170", 0.5);
  glow(1300, 980, 400, "205,240,215", 0.55);
  glow(768, 600, 360, "255,255,255", 0.6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function signTexture() {
  const c = document.createElement("canvas");
  c.width = 1536;
  c.height = 384;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = "#111";
  g.lineWidth = 14;
  g.strokeRect(24, 24, c.width - 48, c.height - 48);
  g.fillStyle = "#151515";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 190px 'Trebuchet MS', Verdana, sans-serif";
  g.fillText("JELLY STACK", c.width / 2, 150);
  g.font = "800 62px 'Trebuchet MS', Verdana, sans-serif";
  g.fillText("Please don't eat my jelly :P", c.width / 2, 288);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function gridTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f3f3f1";
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "rgba(20,60,70,0.10)";
  g.lineWidth = 2;
  g.strokeRect(1, 1, 62, 62);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(COLS, VISIBLE);
  t.anisotropy = 8;
  return t;
}

function glassTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 256, 512);
  const grad = g.createLinearGradient(0, 0, 256, 512);
  grad.addColorStop(0.08, "rgba(255,255,255,0)");
  grad.addColorStop(0.16, "rgba(255,255,255,0.20)");
  grad.addColorStop(0.24, "rgba(255,255,255,0)");
  grad.addColorStop(0.42, "rgba(255,255,255,0)");
  grad.addColorStop(0.47, "rgba(255,255,255,0.10)");
  grad.addColorStop(0.52, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class JellyView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.5, 200);
  private host: HTMLElement;
  private pieces: Piece[] = [];
  private activePiece: Piece | null = null;
  private ghost: THREE.Mesh | null = null;
  private ghostKey = "";
  private ghostKind: Kind | null = null;
  private grid: (Piece | null)[][] = [];
  private fx: Fx[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private ro: ResizeObserver;
  private blob = new THREE.IcosahedronGeometry(1, 4);
  private decor!: Decor;
  private bumpAt = -9;
  private shakeT = 0;
  /** Highest pixel ratio this machine should ask for. Transmission redraws the scene at this size, with MSAA. */
  private ratioCap = 1;
  private ratio = 1;
  private slowFrames = 0;
  private fastFrames = 0;

  constructor(host: HTMLElement) {
    this.host = host;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    // Safari on Mac pays for a full extra scene pass, at 4x MSAA, whenever jelly transmission is on.
    // Retina pixel ratio 2 makes that pass four times as large, which is the usual source of dropped frames.
    const mac = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel";
    const renderer = new THREE.WebGLRenderer({
      antialias: !coarse && !mac,
      alpha: false,
      powerPreference: mac ? "default" : "high-performance",
    });
    this.renderer = renderer;
    const dpr = window.devicePixelRatio || 1;
    this.ratioCap = Math.min(dpr, coarse ? 1.25 : mac ? 1.25 : 2);
    this.ratio = this.ratioCap;
    renderer.setPixelRatio(this.ratio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !coarse;
    renderer.shadowMap.type = mac ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    host.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.background = new THREE.Color(0xf4f2ee);
    this.scene.environmentIntensity = 0.9;

    this.buildSet();
    for (let r = 0; r < ROWS; r++) this.grid.push(Array<Piece | null>(COLS).fill(null));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.last = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      if (document.hidden) {
        this.last = t;
        return;
      }
      const raw = (t - this.last) / 1000;
      const dt = Math.min(0.05, raw);
      this.last = t;
      this.frame(dt);
      this.adapt(raw);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Drop resolution when frames keep missing, and ease it back once the machine is steady. */
  private adapt(raw: number) {
    if (!(raw > 0) || raw > 0.1) return;
    if (raw > 0.022) {
      this.slowFrames++;
      this.fastFrames = 0;
    } else if (raw < 0.0175) {
      this.fastFrames++;
      this.slowFrames = 0;
    }
    if (this.slowFrames >= 40 && this.ratio > 1) {
      this.ratio = Math.max(1, Math.round((this.ratio - 0.25) * 100) / 100);
      this.renderer.setPixelRatio(this.ratio);
      this.resize();
      this.slowFrames = 0;
    } else if (this.fastFrames >= 180 && this.ratio < this.ratioCap) {
      this.ratio = Math.min(this.ratioCap, Math.round((this.ratio + 0.25) * 100) / 100);
      this.renderer.setPixelRatio(this.ratio);
      this.resize();
      this.fastFrames = 0;
    }
  }

  // ---- set dressing -------------------------------------------------------------------------

  private buildSet() {
    const { scene } = this;
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf6f6f4, roughness: 0.55, clearcoat: 0.5, clearcoatRoughness: 0.3 });

    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 70),
      new THREE.MeshBasicMaterial({ map: backdropTexture(), toneMapped: false }),
    );
    backdrop.position.set(0, 12, -5);
    scene.add(backdrop);

    this.decor = buildDecor();
    scene.add(this.decor.group);

    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(COLS, VISIBLE),
      new THREE.MeshStandardMaterial({ map: gridTexture(), roughness: 0.9 }),
    );
    grid.position.set(0, VISIBLE / 2, -0.615);
    grid.receiveShadow = true;
    scene.add(grid);

    const floor = new THREE.Mesh(new THREE.BoxGeometry(COLS + 1.3, 0.5, 1.5), white);
    floor.position.set(0, -0.25, 0.1);
    floor.receiveShadow = true;
    scene.add(floor);

    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, WALL_TOP + 0.9, 1.5), white);
      post.position.set(sx * (COLS / 2 + 0.21), (WALL_TOP + 0.9) / 2 - 0.5, 0.1);
      post.castShadow = true;
      post.receiveShadow = true;
      scene.add(post);
    }

    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(COLS - 1.6, (COLS - 1.6) / 4),
      new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.7 }),
    );
    sign.position.set(0, VISIBLE + 2.15, -0.58);
    scene.add(sign);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(COLS, VISIBLE + 4),
      new THREE.MeshBasicMaterial({ map: glassTexture(), transparent: true, depthWrite: false }),
    );
    glass.position.set(0, (VISIBLE + 4) / 2, 0.72);
    glass.renderOrder = 20;
    scene.add(glass);

    const key = new THREE.DirectionalLight(0xfff4e6, 2.6);
    key.position.set(-8, 30, 16);
    key.target.position.set(0, 9, 0);
    key.castShadow = true;
    const mac = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel";
    key.shadow.mapSize.set(mac ? 1024 : 2048, mac ? 1024 : 2048);
    const sc = key.shadow.camera;
    sc.left = -12;
    sc.right = 12;
    sc.top = 20;
    sc.bottom = -8;
    sc.near = 5;
    sc.far = 70;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = mac ? 2 : 6;
    (key.shadow as unknown as { intensity: number }).intensity = 0.42;
    scene.add(key, key.target);

    const fill = new THREE.DirectionalLight(0xdbe9ff, 0.8);
    fill.position.set(9, 10, 18);
    scene.add(fill);
  }

  resize() {
    const w = Math.max(10, this.host.clientWidth);
    const h = Math.max(10, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    // Phones crop the side decorations so the well itself stays large enough to play.
    const tight = w < 560 || h < 560;
    const needH = tight ? VISIBLE + 2.6 : WALL_TOP + 1.6;
    const needW = tight ? COLS + 0.7 : COLS + 1.9;
    const dist = Math.max(needH / 2 / Math.tan(fov / 2), needW / 2 / (Math.tan(fov / 2) * aspect));
    this.camera.position.set(0, needH / 2 - 0.9 + 1.4, dist);
    this.camera.lookAt(0, needH / 2 - 0.9 - 0.4, 0);
    this.camera.updateProjectionMatrix();
  }

  // ---- pieces -------------------------------------------------------------------------------

  private makeMesh(kind: Kind, data: JellyData) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(data.positions), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
    geom.boundingBox = new THREE.Box3(new THREE.Vector3(-4, -4, -2), new THREE.Vector3(4, 4, 2));
    const mesh = new THREE.Mesh(geom, jellyMaterial(KIND_COLOR[kind]));
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  private makePiece(kind: Kind, cells: Cell[], active: boolean): Piece {
    const data = buildJelly(cells);
    const mesh = this.makeMesh(kind, data);
    const c = cellCentroid(cells);
    const target = new THREE.Vector2(worldX(c.x), worldY(c.y));
    const n = data.centers.length;
    const piece: Piece = {
      kind,
      cells: cells.map((q) => ({ ...q })),
      data,
      mesh,
      pos: target.clone(),
      vel: new THREE.Vector2(),
      target,
      s: 0,
      sv: 0,
      l: 0,
      lv: 0,
      rz: 0,
      rzv: 0,
      off: new Float32Array(n * 3),
      offv: new Float32Array(n * 3),
      awake: true,
      tight: false,
      active,
      fall: 0,
      falling: false,
      drop: false,
      chase: false,
      landing: 0,
      settle: false,
      restMesh: false,
    };
    mesh.position.set(target.x, target.y, 0);
    this.scene.add(mesh);
    this.pieces.push(piece);
    this.writeMesh(piece);
    return piece;
  }

  private retarget(p: Piece, cells: Cell[]) {
    p.cells = cells.map((q) => ({ ...q }));
    const c = cellCentroid(cells);
    p.target.set(worldX(c.x), worldY(c.y));
  }

  private swapShape(p: Piece, cells: Cell[]) {
    const data = buildJelly(cells);
    p.data = data;
    const geom = p.mesh.geometry as THREE.BufferGeometry;
    geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(data.positions), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
    const n = data.centers.length;
    p.off = new Float32Array(n * 3);
    p.offv = new Float32Array(n * 3);
    p.restMesh = false;
  }

  private dispose(p: Piece) {
    this.scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    this.pieces = this.pieces.filter((q) => q !== p);
  }

  /** Show / move the piece the player is steering. */
  setActive(kind: Kind, cells: Cell[], opts: { spawn?: boolean; rotate?: 1 | -1 | 0; drop?: boolean; fast?: boolean } = {}) {
    let p = this.activePiece;
    if (!p || p.kind !== kind || opts.spawn) {
      if (p) this.dispose(p);
      p = this.makePiece(kind, cells, true);
      this.activePiece = p;
      p.pos.copy(p.target);
      // Spawn drops in with a gentle squash.
      p.sv += 1.2;
      p.tight = this.isTight(cells);
    } else {
      const before = shapeSig(p.cells);
      this.retarget(p, cells);
      p.tight = this.isTight(cells);
      if (opts.rotate || before !== shapeSig(cells)) {
        this.swapShape(p, cells);
        if (opts.rotate) {
          // Spinning the whole jelly would sweep it through its neighbours, so only spin in open space.
          p.rz = p.tight ? 0 : (opts.rotate > 0 ? 1 : -1) * Math.PI * 0.5;
          p.rzv = 0;
        }
        p.sv += p.tight ? 0.25 : 0.9;
      }
    }
    if (opts.drop) {
      p.drop = true;
      p.vel.y = Math.min(p.vel.y, 0);
    }
    p.chase = Boolean(opts.fast);
    p.awake = true;
    this.updateGridLookup();
  }

  discardActive() {
    if (this.activePiece) {
      this.puff(this.activePiece.mesh.position.x, this.activePiece.mesh.position.y, this.activePiece.kind, 5);
      this.dispose(this.activePiece);
      this.activePiece = null;
    }
  }

  /** Swap every live jelly, the drop shadow, and in-flight bits onto the current colours. */
  recolor() {
    for (const p of this.pieces) p.mesh.material = jellyMaterial(KIND_COLOR[p.kind]);
    if (this.ghost && this.ghostKind) {
      (this.ghost.material as THREE.MeshBasicMaterial).color.set(KIND_COLOR[this.ghostKind]);
    }
  }

  setGhost(kind: Kind | null, cells: Cell[]) {
    if (!kind) {
      if (this.ghost) this.ghost.visible = false;
      this.ghostKind = null;
      return;
    }
    this.ghostKind = kind;
    const key = kind + "|" + shapeSig(cells);
    if (this.ghost && this.ghostKey === key) {
      const c = cellCentroid(cells);
      this.ghost.position.set(worldX(c.x), worldY(c.y), 0);
      this.ghost.visible = true;
      return;
    }
    const data = buildJelly(cells);
    if (!this.ghost || this.ghostKey !== key) {
      if (this.ghost) {
        this.scene.remove(this.ghost);
        this.ghost.geometry.dispose();
        (this.ghost.material as THREE.Material).dispose();
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
      geom.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
      const mat = new THREE.MeshBasicMaterial({ color: KIND_COLOR[kind], transparent: true, opacity: 0.2, depthWrite: false });
      this.ghost = new THREE.Mesh(geom, mat);
      this.ghost.scale.set(0.94, 0.94, 0.5);
      this.ghost.frustumCulled = false;
      this.ghost.renderOrder = 5;
      this.scene.add(this.ghost);
      this.ghostKey = kind + "|" + shapeSig(cells);
    }
    const c = cellCentroid(cells);
    this.ghost.position.set(worldX(c.x), worldY(c.y), 0);
    this.ghost.visible = true;
  }

  /** The active piece lands and becomes part of the stack. */
  lockActive(impact: number, cells: Cell[]) {
    const p = this.activePiece;
    if (!p) return;
    // The board is the truth: the jelly takes exactly the cells the rules locked it into.
    if (shapeSig(p.cells) !== shapeSig(cells)) this.swapShape(p, cells);
    this.retarget(p, cells);
    this.activePiece = null;
    p.active = false;
    p.chase = false;
    p.settle = true;
    this.updateGridLookup();
    if (p.drop) {
      p.landing = 1; // the jolt happens when the falling jelly really hits the stack
    } else {
      this.kick(p, impact, 1);
      // a little rebound off whatever it landed on
      p.vel.y += Math.min(5, 1 + impact * 0.09);
      this.shakeT = Math.min(0.25, 0.04 + impact * 0.006);
    }
  }

  /** The piece pushed sideways into a wall or another jelly: it boings back and the neighbour wobbles. */
  bump(dx: number) {
    const p = this.activePiece;
    if (!p || this.time - this.bumpAt < 0.16) return;
    this.bumpAt = this.time;
    p.vel.x = dx * 1.8;
    p.lv = -dx * 2.4;
    p.sv += 0.55;
    p.awake = true;
    const seen = new Set<Piece>();
    for (const c of p.cells) {
      const q = this.grid[c.y]?.[c.x + dx];
      if (q && !q.active && !seen.has(q)) {
        seen.add(q);
        this.jolt(q, 6, true);
        q.awake = true;
      }
    }
  }

  /** The falling piece touches down on the stack: squash, a tiny hop, and the jelly beneath shivers. */
  touch(power: number) {
    const p = this.activePiece;
    if (!p) return;
    p.sv += 0.8 + power * 0.1;
    p.vel.y += 1.4 + power * 0.25;
    p.awake = true;
    const seen = new Set<Piece>();
    for (const c of p.cells) {
      const q = this.grid[c.y + 1]?.[c.x];
      if (q && !q.active && !seen.has(q)) {
        seen.add(q);
        this.jolt(q, 4 + power * 0.8, true);
        q.awake = true;
      }
    }
  }

  /** True when any cell touches (even diagonally) a wall, the floor, or settled jelly. */
  private isTight(cells: Cell[]) {
    for (const c of cells) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = c.x + dx;
          const ny = c.y + dy;
          if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
          if (this.grid[ny]?.[nx]) return true;
        }
      }
    }
    return false;
  }

  private updateGridLookup() {
    for (const row of this.grid) row.fill(null);
    for (const p of this.pieces) {
      if (p.active) continue;
      for (const c of p.cells) if (this.grid[c.y]) this.grid[c.y]![c.x] = p;
    }
  }

  /** Give a piece (and, weaker, the pieces it rests on) a jolt. */
  private kick(p: Piece, impact: number, spread: number) {
    const amount = Math.min(impact, 34);
    const seen = new Set<Piece>([p]);
    let frontier: { piece: Piece; k: number }[] = [{ piece: p, k: 1 }];
    for (let depth = 0; depth < 4 && frontier.length; depth++) {
      const next: { piece: Piece; k: number }[] = [];
      for (const { piece, k } of frontier) {
        this.jolt(piece, amount * k, depth === 0);
        if (spread <= 0) continue;
        for (const c of piece.cells) {
          for (const [dx, dy] of [[0, 1], [-1, 0], [1, 0], [0, -1]] as const) {
            const q = this.grid[c.y + dy]?.[c.x + dx];
            if (q && !seen.has(q) && !q.active) {
              seen.add(q);
              next.push({ piece: q, k: k * (dy === 1 ? 0.62 : 0.4) });
            }
          }
        }
      }
      frontier = next;
    }
  }

  private jolt(p: Piece, amount: number, direct: boolean) {
    if (amount < 0.2) return;
    p.sv += Math.min(6, amount * 0.21) * (direct ? 1 : 0.8);
    p.lv += (Math.random() - 0.5) * Math.min(4, amount * 0.12);
    for (let i = 0; i < p.data.centers.length; i++) {
      p.offv[i * 3] = (p.offv[i * 3] ?? 0) + (Math.random() - 0.5) * amount * 0.075;
      p.offv[i * 3 + 1] = (p.offv[i * 3 + 1] ?? 0) - amount * 0.07 * (0.6 + Math.random() * 0.5);
      p.offv[i * 3 + 2] = (p.offv[i * 3 + 2] ?? 0) + (Math.random() - 0.5) * amount * 0.03;
    }
    p.awake = true;
  }

  /** Clear full rows: pieces are cut, burst, and the rest falls into the gap. */
  clearRows(rows: number[]) {
    const cleared = new Set(rows);
    const below = (y: number) => rows.filter((r) => r > y).length;
    const old = [...this.pieces].filter((p) => !p.active);
    const delay = 0.34;
    for (const p of old) {
      const gone = p.cells.filter((c) => cleared.has(c.y));
      const kept = p.cells.filter((c) => !cleared.has(c.y));
      for (const c of gone) this.burst(worldX(c.x), worldY(c.y), p.kind);
      if (!gone.length && kept.every((c) => below(c.y) === 0)) continue;
      const shift = (c: Cell) => below(c.y);
      if (!gone.length) {
        const s = shift(kept[0]!);
        this.retarget(p, kept.map((c) => ({ x: c.x, y: c.y + s })));
        p.fall = delay;
        p.falling = true;
        p.settle = false;
        p.awake = true;
        continue;
      }
      // Cut piece: rebuild each connected fragment.
      const comps = components(kept);
      const ox = p.mesh.position.x;
      const oy = p.mesh.position.y;
      const startOff = { x: ox - p.target.x, y: oy - p.target.y };
      this.dispose(p);
      for (const comp of comps) {
        const s = shift(comp[0]!);
        const np = this.makePiece(p.kind, comp, false);
        const c = cellCentroid(comp);
        np.pos.set(worldX(c.x) + startOff.x, worldY(c.y) + startOff.y);
        np.mesh.position.set(np.pos.x, np.pos.y, 0);
        this.retarget(np, comp.map((q) => ({ x: q.x, y: q.y + s })));
        np.fall = delay;
        np.falling = true;
        np.sv += 1.6;
        np.lv += (Math.random() - 0.5) * 6;
        np.settle = false;
      }
    }
    // Row indices changed; resolve the lookup once everything has its new cells.
    this.updateGridLookup();
  }

  private burst(x: number, y: number, kind: Kind) {
    const mat = jellyMaterial(KIND_COLOR[kind]);
    // The cell itself squashes flat and fades into the burst.
    const core = new THREE.Mesh(this.blob, mat);
    core.scale.set(0.5, 0.5, 0.42);
    core.position.set(x, y, 0);
    core.castShadow = false;
    this.scene.add(core);
    this.fx.push({ mesh: core, vel: new THREE.Vector3(0, 0.2, 0.4), spin: new THREE.Vector3(), life: 0.32, max: 0.32, base: 0.55, squash: true });
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(this.blob, mat);
      const r = 0.1 + Math.random() * 0.14;
      m.scale.setScalar(r);
      m.position.set(x + (Math.random() - 0.5) * 0.6, y + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.4);
      m.castShadow = false;
      this.scene.add(m);
      this.fx.push({
        mesh: m,
        vel: new THREE.Vector3((Math.random() - 0.5) * 7, 3 + Math.random() * 6, 1 + Math.random() * 5),
        spin: new THREE.Vector3(),
        life: 1.3,
        max: 1.3,
        base: r,
        squash: false,
      });
    }
  }

  private puff(x: number, y: number, kind: Kind, n: number) {
    const mat = jellyMaterial(KIND_COLOR[kind]);
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.blob, mat);
      const r = 0.08 + Math.random() * 0.1;
      m.scale.setScalar(r);
      m.position.set(x, y, 0);
      this.scene.add(m);
      this.fx.push({
        mesh: m,
        vel: new THREE.Vector3((Math.random() - 0.5) * 4, 1 + Math.random() * 3, Math.random() * 2),
        spin: new THREE.Vector3(),
        life: 0.5,
        max: 0.5,
        base: r,
        squash: false,
      });
    }
  }

  /** True while a hard-dropped piece is still in the air (clears wait for the landing). */
  dropping() {
    return this.pieces.some((p) => p.drop || p.falling);
  }

  /** True once the steered jelly has visually reached the cell it is resting in. */
  landed() {
    const p = this.activePiece;
    if (!p) return true;
    return Math.abs(p.pos.y - p.target.y) < 0.1 && Math.abs(p.pos.x - p.target.x) < 0.1 && Math.abs(p.vel.y) < 1.5;
  }

  /** True once every locked jelly sits in its cell (rows are only cleared after this). */
  settled() {
    return this.pieces.every(
      (p) => p.active || (!p.falling && !p.drop && Math.abs(p.pos.y - p.target.y) < 0.08 && Math.abs(p.pos.x - p.target.x) < 0.08 && Math.abs(p.vel.y) < 0.8),
    );
  }

  /**
   * Make the settled jelly match the board cell for cell: drop any jelly cell the board does not have,
   * and grow jelly for any board cell that has none. Runs only while nothing is in the air.
   */
  reconcile(board: (Kind | null)[][]) {
    if (this.dropping()) return;
    const key = (c: Cell) => c.x + "," + c.y;
    const covered = new Set<string>();
    let changed = false;
    for (const p of [...this.pieces]) {
      if (p.active) continue;
      const keep: Cell[] = [];
      const drop: Cell[] = [];
      for (const c of p.cells) {
        if (board[c.y]?.[c.x] === p.kind && !covered.has(key(c))) keep.push(c);
        else drop.push(c);
      }
      for (const c of keep) covered.add(key(c));
      if (!drop.length) continue;
      changed = true;
      for (const c of drop) this.burst(worldX(c.x), worldY(c.y), p.kind);
      this.dispose(p);
      for (const comp of components(keep)) {
        const np = this.makePiece(p.kind, comp, false);
        np.sv += 0.8;
      }
    }
    const missing = new Map<Kind, Cell[]>();
    for (let y = 0; y < board.length; y++) {
      for (let x = 0; x < COLS; x++) {
        const k = board[y]![x];
        if (!k || covered.has(x + "," + y)) continue;
        const list = missing.get(k) ?? [];
        list.push({ x, y });
        missing.set(k, list);
      }
    }
    for (const [k, cells] of missing) {
      changed = true;
      for (const comp of components(cells)) {
        const np = this.makePiece(k, comp, false);
        np.sv += 0.8;
      }
    }
    if (changed) this.updateGridLookup();
    return changed;
  }

  /** Everything shivers when the stack tops out. */
  shiver() {
    for (const p of this.pieces) {
      this.jolt(p, 18, true);
    }
  }

  reset() {
    for (const p of [...this.pieces]) this.dispose(p);
    this.pieces = [];
    this.activePiece = null;
    for (const f of this.fx) this.scene.remove(f.mesh);
    this.fx = [];
    if (this.ghost) this.ghost.visible = false;
    for (const row of this.grid) row.fill(null);
  }

  // ---- simulation ---------------------------------------------------------------------------

  private frame(dt: number) {
    this.time += dt;
    this.decor.update(this.time);
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (const p of this.pieces) {
      if (!p.awake) continue;
      for (let i = 0; i < steps; i++) this.step(p, h);
      this.writeMesh(p);
    }
    this.stepFx(dt);
    if (this.shakeT > 0) {
      this.shakeT = Math.max(0, this.shakeT - dt);
      const a = this.shakeT * 0.35;
      this.camera.position.x = (Math.random() - 0.5) * a;
    } else this.camera.position.x = 0;
    this.renderer.render(this.scene, this.camera);
  }

  private step(p: Piece, dt: number) {
    // translation
    if (p.falling) {
      if (p.fall > 0) p.fall -= dt;
      else {
        p.vel.y -= 62 * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.x += (p.target.x - p.pos.x) * Math.min(1, dt * 14);
        if (p.pos.y <= p.target.y) {
          const speed = -p.vel.y;
          p.pos.y = p.target.y;
          p.vel.set(0, 0);
          p.falling = false;
          p.settle = true;
          this.kick(p, speed * 0.9, 1);
        }
      }
    } else if (p.drop) {
      p.vel.y -= 300 * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.x += (p.target.x - p.pos.x) * Math.min(1, dt * 30);
      if (p.pos.y <= p.target.y) {
        p.pos.y = p.target.y;
        const speed = -p.vel.y;
        p.vel.set(0, 0);
        p.drop = false;
        if (p.landing) {
          p.landing = 0;
          this.kick(p, speed * 0.32, 1);
          this.shakeT = Math.min(0.28, 0.05 + speed * 0.0018);
        }
      }
    } else if (p.active || p.settle) {
      const k = p.active ? (p.chase ? 2600 : 520) : 360;
      const c = 2 * Math.sqrt(k) * (p.active ? 0.92 : 0.62);
      const ax = (p.target.x - p.pos.x) * k - p.vel.x * c;
      const ay = (p.target.y - p.pos.y) * k - p.vel.y * c;
      p.vel.x += ax * dt;
      p.vel.y += ay * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      if (!p.active && Math.abs(p.target.x - p.pos.x) < 0.002 && Math.abs(p.target.y - p.pos.y) < 0.002 && p.vel.lengthSq() < 1e-4) {
        p.pos.copy(p.target);
        p.vel.set(0, 0);
        p.settle = false;
      }
    } else {
      p.pos.copy(p.target);
    }

    // soft body: squash (volume-ish preserving), lean, twist, and per-cell wobble
    const leanTarget = p.active && !p.tight ? THREE.MathUtils.clamp(-p.vel.x * 0.05, -0.4, 0.4) : 0;
    p.sv += (-260 * p.s - 4.2 * p.sv) * dt;
    p.s += p.sv * dt;
    p.lv += (-190 * (p.l - leanTarget) - 3.8 * p.lv) * dt;
    p.l += p.lv * dt;
    p.rzv += (-260 * p.rz - 10 * p.rzv) * dt;
    p.rz += p.rzv * dt;
    // Mashing keys must not stack up impulses into wild stretches.
    p.s = THREE.MathUtils.clamp(p.s, -0.55, 0.5);
    p.l = THREE.MathUtils.clamp(p.l, -0.5, 0.5);
    if (p.active) p.vel.x = THREE.MathUtils.clamp(p.vel.x, -14, 14);
    if (p.active && p.tight) {
      p.rz = 0;
      p.rzv = 0;
    }
    // y-stretch from vertical speed while steering
    const n = p.data.centers.length;
    for (let i = 0; i < n * 3; i++) {
      p.offv[i] = p.offv[i]! + (-170 * p.off[i]! - 3 * p.offv[i]!) * dt;
      p.off[i] = p.off[i]! + p.offv[i]! * dt;
    }
    let energy = Math.abs(p.s) + Math.abs(p.sv) * 0.05 + Math.abs(p.l - leanTarget) + Math.abs(p.lv) * 0.05 + Math.abs(p.rz) + Math.abs(p.rzv) * 0.05;
    for (let i = 0; i < n * 3; i++) energy += Math.abs(p.off[i]!) + Math.abs(p.offv[i]!) * 0.05;
    p.awake = p.active || p.falling || p.drop || p.settle || energy > 0.004;
    if (!p.awake) {
      p.s = p.sv = p.l = p.lv = p.rz = p.rzv = 0;
      p.off.fill(0);
      p.offv.fill(0);
    }
  }

  private writeMesh(p: Piece) {
    p.mesh.position.set(p.pos.x, p.pos.y, 0);
    p.mesh.rotation.z = p.rz;
    const geom = p.mesh.geometry as THREE.BufferGeometry;
    const attr = geom.getAttribute("position") as THREE.BufferAttribute;
    const out = attr.array as Float32Array;
    const base = p.data.positions;
    const w = p.data.weights;
    const n = p.data.centers.length;
    const minY = p.data.minY;
    const sq = p.active && p.tight ? Math.min(p.s, 0.03) : p.s;
    const sy = 1 - sq;
    const sx = 1 + sq * 0.5;
    const shear = p.active && p.tight ? 0 : p.l;
    const off = p.off;
    const offK = p.active && p.tight ? 0.25 : 1;
    let bent = Math.abs(sq) > 0.0008 || Math.abs(shear) > 0.0008;
    if (!bent) {
      for (let i = 0; i < off.length; i++) {
        if (Math.abs(off[i]!) > 0.0008) {
          bent = true;
          break;
        }
      }
    }
    if (!bent && p.restMesh) return;
    for (let v = 0, vi = 0; v < p.data.vertexCount; v++, vi += 3) {
      const ry = base[vi + 1]! - minY;
      let x = base[vi]! * sx + shear * ry;
      let y = minY + ry * sy;
      let z = base[vi + 2]! * sx;
      for (let i = 0; i < n; i++) {
        const wi = w[v * n + i]!;
        x += wi * off[i * 3]! * offK;
        y += wi * off[i * 3 + 1]! * offK;
        z += wi * off[i * 3 + 2]! * offK;
      }
      out[vi] = x;
      out[vi + 1] = y;
      out[vi + 2] = z;
    }
    attr.needsUpdate = true;
    p.restMesh = !bent;
  }

  private stepFx(dt: number) {
    for (const f of this.fx) {
      f.life -= dt;
      const t = Math.max(0, f.life / f.max);
      if (f.squash) {
        const k = 1 - t;
        f.mesh.scale.set(f.base * (0.9 + k * 1.1), f.base * (0.9 - k * 0.8) * t + 0.01, f.base * 0.8);
        continue;
      }
      f.vel.y -= 24 * dt;
      const m = f.mesh.position;
      m.addScaledVector(f.vel, dt);
      const r = f.base;
      // Blobs bounce around inside the tank instead of falling through the floor.
      if (m.y < r) {
        m.y = r;
        f.vel.y = Math.abs(f.vel.y) * 0.42;
        f.vel.x *= 0.82;
        f.vel.z *= 0.82;
      }
      const wall = COLS / 2 - r;
      if (Math.abs(m.x) > wall) {
        m.x = Math.sign(m.x) * wall;
        f.vel.x *= -0.5;
      }
      if (m.z > 0.55 - r) {
        m.z = 0.55 - r;
        f.vel.z *= -0.4;
      } else if (m.z < -0.5 + r) {
        m.z = -0.5 + r;
        f.vel.z *= -0.4;
      }
      f.mesh.scale.setScalar(Math.max(0.001, f.base * Math.min(1, t * 2.2)));
    }
    const dead = this.fx.filter((f) => f.life <= 0);
    for (const f of dead) this.scene.remove(f.mesh);
    if (dead.length) this.fx = this.fx.filter((f) => f.life > 0);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.reset();
    if (this.ghost) {
      this.scene.remove(this.ghost);
      this.ghost.geometry.dispose();
    }
    this.decor.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function shapeSig(cells: Cell[]) {
  const minX = Math.min(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y));
  return cells
    .map((c) => `${c.x - minX},${c.y - minY}`)
    .sort()
    .join("|");
}

function components(cells: Cell[]): Cell[][] {
  const left = new Set(cells.map((c) => `${c.x},${c.y}`));
  const out: Cell[][] = [];
  while (left.size) {
    const first = left.values().next().value as string;
    left.delete(first);
    const [fx, fy] = first.split(",").map(Number) as [number, number];
    const comp: Cell[] = [{ x: fx, y: fy }];
    for (let i = 0; i < comp.length; i++) {
      const c = comp[i]!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const key = `${c.x + dx},${c.y + dy}`;
        if (left.has(key)) {
          left.delete(key);
          comp.push({ x: c.x + dx, y: c.y + dy });
        }
      }
    }
    out.push(comp);
  }
  return out;
}
