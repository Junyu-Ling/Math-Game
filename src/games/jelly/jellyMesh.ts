// Builds a smooth, plump "jelly" surface for a set of grid cells: a rounded-box signed distance field
// (neighbouring cells joined, concave corners filleted) polygonised with marching cubes.
import { edgeTable as edgeTableRaw, triTable as triTableRaw } from "three/examples/jsm/objects/MarchingCubes.js";

const edgeTable = edgeTableRaw as unknown as Int32Array;
const triTable = triTableRaw as unknown as Int32Array;

export type GridCell = { x: number; y: number };

export type JellyData = {
  /** Cell centres in local space (x right, y up), centred on the shape's centroid. */
  centers: { x: number; y: number }[];
  positions: Float32Array;
  normals: Float32Array;
  /** vertexCount * cells.length blend weights (rows sum to 1). */
  weights: Float32Array;
  vertexCount: number;
  /** Local y of the lowest point, used as the squash pivot. */
  minY: number;
};

const GAP = 0.03; // visible seam between neighbouring pieces
const HALF = 0.5 - GAP;
const HALF_Z = 0.44;
const ROUND = 0.2;
const STEP = 1 / 10;

function sdRoundBox(px: number, py: number, pz: number, hx: number, hy: number, hz: number, r: number) {
  const qx = Math.abs(px) - (hx - r);
  const qy = Math.abs(py) - (hy - r);
  const qz = Math.abs(pz) - (hz - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const oz = Math.max(qz, 0);
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

type Box = { x: number; y: number; hx: number; hy: number };

function makeBoxes(centers: { x: number; y: number }[]): Box[] {
  const boxes: Box[] = centers.map((c) => ({ x: c.x, y: c.y, hx: HALF, hy: HALF }));
  for (let i = 0; i < centers.length; i++) {
    for (let j = i + 1; j < centers.length; j++) {
      const dx = centers[j]!.x - centers[i]!.x;
      const dy = centers[j]!.y - centers[i]!.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1) continue;
      // A bar spanning both cells keeps the shared face flat (no groove between cells of one jelly).
      boxes.push({
        x: (centers[i]!.x + centers[j]!.x) / 2,
        y: (centers[i]!.y + centers[j]!.y) / 2,
        hx: dx !== 0 ? 0.5 + HALF : HALF,
        hy: dy !== 0 ? 0.5 + HALF : HALF,
      });
    }
  }
  return boxes;
}

function sdf(boxes: Box[], x: number, y: number, z: number) {
  let d = Infinity;
  for (const b of boxes) {
    const v = sdRoundBox(x - b.x, y - b.y, z, b.hx, b.hy, HALF_Z, ROUND);
    d = d === Infinity ? v : Math.min(d, v);
  }
  return d;
}

// Marching-cubes corner layout used by three's tables.
const CORNER: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];
const EDGE: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

const cache = new Map<string, JellyData>();

export function shapeKey(cells: GridCell[]): string {
  const minX = Math.min(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y));
  return cells
    .map((c) => `${c.x - minX},${c.y - minY}`)
    .sort()
    .join("|");
}

export function buildJelly(input: GridCell[]): JellyData {
  const cells = [...input].sort((a, b) => a.y - b.y || a.x - b.x);
  const key = shapeKey(cells);
  const hit = cache.get(key);
  if (hit) return hit;

  const cx = cells.reduce((s, c) => s + c.x, 0) / cells.length;
  const cy = cells.reduce((s, c) => s + c.y, 0) / cells.length;
  // Local space: x right, y UP (board rows grow downward).
  const centers = cells.map((c) => ({ x: c.x - cx, y: -(c.y - cy) }));
  const boxes = makeBoxes(centers);

  const pad = 0.2;
  const minX = Math.min(...centers.map((c) => c.x)) - 0.5 - pad;
  const maxX = Math.max(...centers.map((c) => c.x)) + 0.5 + pad;
  const minY = Math.min(...centers.map((c) => c.y)) - 0.5 - pad;
  const maxY = Math.max(...centers.map((c) => c.y)) + 0.5 + pad;
  const minZ = -HALF_Z - pad;
  const maxZ = HALF_Z + pad;
  const nx = Math.ceil((maxX - minX) / STEP);
  const ny = Math.ceil((maxY - minY) / STEP);
  const nz = Math.ceil((maxZ - minZ) / STEP);
  const sx = nx + 1;
  const sy = ny + 1;
  const field = new Float32Array(sx * sy * (nz + 1));
  const at = (i: number, j: number, k: number) => i + j * sx + k * sx * sy;
  for (let k = 0; k <= nz; k++) {
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        // Positive inside, like three's own marching cubes tables expect.
        field[at(i, j, k)] = -sdf(boxes, minX + i * STEP, minY + j * STEP, minZ + k * STEP);
      }
    }
  }

  // Blur the field a little: flat faces stay flat, concave corners get a soft fillet, and there are no
  // seams between the cells of one jelly.
  {
    const tmp = new Float32Array(field.length);
    const pass = (stride: number, count: number, outerA: number, strideA: number, outerB: number, strideB: number) => {
      for (let a = 0; a < outerA; a++) {
        for (let b = 0; b < outerB; b++) {
          const base = a * strideA + b * strideB;
          for (let i = 0; i < count; i++) {
            const c = field[base + i * stride]!;
            const l = i > 0 ? field[base + (i - 1) * stride]! : c;
            const r = i < count - 1 ? field[base + (i + 1) * stride]! : c;
            tmp[base + i * stride] = (l + 2 * c + r) * 0.25;
          }
        }
      }
      field.set(tmp);
    };
    for (let n = 0; n < 5; n++) {
      pass(1, sx, sy, sx, nz + 1, sx * sy);
      pass(sx, sy, sx, 1, nz + 1, sx * sy);
      pass(sx * sy, nz + 1, sx, 1, sy, sx);
    }
  }
  const sample = (x: number, y: number, z: number) => {
    const fx = Math.min(Math.max((x - minX) / STEP, 0), nx - 1e-6);
    const fy = Math.min(Math.max((y - minY) / STEP, 0), ny - 1e-6);
    const fz = Math.min(Math.max((z - minZ) / STEP, 0), nz - 1e-6);
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    const tx = fx - i;
    const ty = fy - j;
    const tz = fz - k;
    const g = (a: number, b: number, c: number) => field[at(i + a, j + b, k + c)]!;
    const x00 = g(0, 0, 0) * (1 - tx) + g(1, 0, 0) * tx;
    const x10 = g(0, 1, 0) * (1 - tx) + g(1, 1, 0) * tx;
    const x01 = g(0, 0, 1) * (1 - tx) + g(1, 0, 1) * tx;
    const x11 = g(0, 1, 1) * (1 - tx) + g(1, 1, 1) * tx;
    return (x00 * (1 - ty) + x10 * ty) * (1 - tz) + (x01 * (1 - ty) + x11 * ty) * tz;
  };
  const pos: number[] = [];
  const cv = new Float32Array(8);
  const ev: [number, number, number][] = Array.from({ length: 12 }, () => [0, 0, 0]);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let idx = 0;
        for (let c = 0; c < 8; c++) {
          const o = CORNER[c]!;
          cv[c] = field[at(i + o[0], j + o[1], k + o[2])]!;
          if (cv[c]! < 0) idx |= 1 << c;
        }
        const edges = edgeTable[idx]!;
        if (!edges) continue;
        for (let e = 0; e < 12; e++) {
          if (!(edges & (1 << e))) continue;
          const [a, b] = EDGE[e]!;
          const fa = cv[a]!;
          const fb = cv[b]!;
          const t = fa === fb ? 0.5 : (0 - fa) / (fb - fa);
          const ca = CORNER[a]!;
          const cb = CORNER[b]!;
          ev[e]![0] = minX + (i + ca[0] + (cb[0] - ca[0]) * t) * STEP;
          ev[e]![1] = minY + (j + ca[1] + (cb[1] - ca[1]) * t) * STEP;
          ev[e]![2] = minZ + (k + ca[2] + (cb[2] - ca[2]) * t) * STEP;
        }
        for (let t = idx * 16; triTable[t]! !== -1; t += 3) {
          for (let n = 0; n < 3; n++) pos.push(...ev[triTable[t + n]!]!);
        }
      }
    }
  }

  const vertexCount = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(positions.length);
  const eps = STEP * 0.6;
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    const z = positions[v * 3 + 2]!;
    // field is positive inside, so the outward normal is minus its gradient
    let gx = sample(x - eps, y, z) - sample(x + eps, y, z);
    let gy = sample(x, y - eps, z) - sample(x, y + eps, z);
    let gz = sample(x, y, z - eps) - sample(x, y, z + eps);
    const l = Math.hypot(gx, gy, gz) || 1;
    gx /= l;
    gy /= l;
    gz /= l;
    normals[v * 3] = gx;
    normals[v * 3 + 1] = gy;
    normals[v * 3 + 2] = gz;
  }

  // Make triangle winding agree with the outward normals (the tables' orientation depends on field sign).
  let agree = 0;
  for (let v = 0; v + 2 < vertexCount && v < 600; v += 3) {
    const p = (n: number) => [positions[(v + n) * 3]!, positions[(v + n) * 3 + 1]!, positions[(v + n) * 3 + 2]!] as const;
    const a = p(0);
    const b = p(1);
    const c = p(2);
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const wx = c[0] - a[0];
    const wy = c[1] - a[1];
    const wz = c[2] - a[2];
    const fx = uy * wz - uz * wy;
    const fy = uz * wx - ux * wz;
    const fz = ux * wy - uy * wx;
    agree += fx * normals[v * 3]! + fy * normals[v * 3 + 1]! + fz * normals[v * 3 + 2]!;
  }
  if (agree < 0) {
    for (let v = 0; v + 2 < vertexCount; v += 3) {
      for (let q = 0; q < 3; q++) {
        const a = positions[(v + 1) * 3 + q]!;
        positions[(v + 1) * 3 + q] = positions[(v + 2) * 3 + q]!;
        positions[(v + 2) * 3 + q] = a;
        const na = normals[(v + 1) * 3 + q]!;
        normals[(v + 1) * 3 + q] = normals[(v + 2) * 3 + q]!;
        normals[(v + 2) * 3 + q] = na;
      }
    }
  }

  const n = centers.length;
  const weights = new Float32Array(vertexCount * n);
  const sigma2 = 2 * 0.62 * 0.62;
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(-((x - centers[i]!.x) ** 2 + (y - centers[i]!.y) ** 2) / sigma2);
      weights[v * n + i] = w;
      sum += w;
    }
    for (let i = 0; i < n; i++) weights[v * n + i] = weights[v * n + i]! / (sum || 1);
  }

  let lowest = Infinity;
  for (let v = 0; v < vertexCount; v++) lowest = Math.min(lowest, positions[v * 3 + 1]!);

  const data: JellyData = { centers, positions, normals, weights, vertexCount, minY: lowest };
  cache.set(key, data);
  return data;
}
