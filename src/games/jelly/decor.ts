// Dessert scenery for Jelly Stack: little pudding flans and ice-cream cones that bob behind the tank,
// plus a drift of sprinkles. All glossy, all smiling.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Mover = { g: THREE.Group; baseY: number; s: number; ph: number; sway: number };
type Sprinkle = { mesh: THREE.InstancedMesh; index: number; dummy: THREE.Object3D; baseY: number; ph: number; spin: number };

/** Bake a bobbing dessert into one mesh per material. Transmission redraws every mesh, so fewer draws keep Mac frames steady. */
function bakeGroup(root: THREE.Group) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const mesh of meshes) {
    const src = mesh.geometry;
    const geo = src.index ? src.toNonIndexed() : src.clone();
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    if (!geo.getAttribute("uv")) {
      const count = geo.getAttribute("position").count;
      geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    const mat = mesh.material as THREE.Material;
    const list = buckets.get(mat) ?? [];
    list.push(geo);
    buckets.set(mat, list);
    mesh.parent?.remove(mesh);
  }
  const leftover: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o !== root) leftover.push(o);
  });
  for (const o of leftover) o.parent?.remove(o);

  for (const [mat, geos] of buckets) {
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (!merged) {
      for (const geo of geos) root.add(new THREE.Mesh(geo, mat));
      continue;
    }
    if (geos.length > 1) for (const geo of geos) geo.dispose();
    root.add(new THREE.Mesh(merged, mat));
  }
}

function gloss(color: number, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1, ...extra });
}

function lathe(points: [number, number][]) {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 32);
}

function waffleTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f3c883";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "#d9984a";
  g.lineWidth = 6;
  for (let i = -128; i < 256; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 128, 128);
    g.moveTo(i + 128, 0);
    g.lineTo(i, 128);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  return t;
}

export type Decor = { group: THREE.Group; update(t: number): void; dispose(): void };

export function buildDecor(): Decor {
  const group = new THREE.Group();
  const movers: Mover[] = [];
  const sprinkles: Sprinkle[] = [];

  const ink = new THREE.MeshStandardMaterial({ color: 0x3b2412, roughness: 0.4 });
  const shine = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const blushMat = new THREE.MeshBasicMaterial({ color: 0xff8fa3, transparent: true, opacity: 0.8 });
  const caramel = gloss(0x8a4a1e, { roughness: 0.14 });
  const cream = gloss(0xfffaf0, { roughness: 0.35 });
  const cherryMat = gloss(0xe3202e, { roughness: 0.12 });
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x4f7a2a, roughness: 0.6 });
  const sph = new THREE.SphereGeometry(1, 20, 14);

  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    parent.add(m);
    return m;
  };

  const face = (parent: THREE.Object3D, y: number, r: number, spread = 0.27) => {
    for (const sx of [-1, 1]) {
      const zz = Math.sqrt(Math.max(0.01, r * r - spread * spread)) - 0.02;
      add(parent, sph, ink, sx * spread, y, zz, 0.09, 0.12, 0.05);
      add(parent, sph, shine, sx * spread + 0.025, y + 0.045, zz + 0.05, 0.03);
      const bx = sx * (spread + 0.26);
      const bz = Math.sqrt(Math.max(0.01, r * r - bx * bx)) + 0.02;
      const b = add(parent, sph, blushMat, bx, y - 0.15, bz, 0.15, 0.09, 0.04);
      b.rotation.y = sx * 0.6;
    }
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 8, 16, Math.PI), ink);
    mouth.rotation.z = Math.PI;
    mouth.position.set(0, y - 0.08, r + 0.01);
    parent.add(mouth);
  };

  const cherry = (parent: THREE.Object3D, x: number, y: number) => {
    add(parent, sph, cherryMat, x, y, 0, 0.19);
    add(parent, sph, shine, x - 0.06, y + 0.07, 0.12, 0.04);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6), stemMat);
    stem.position.set(x + 0.07, y + 0.27, 0);
    stem.rotation.z = -0.4;
    parent.add(stem);
  };

  const pudding = (body: number, topping: "cherry" | "cream" | "knob") => {
    const g = new THREE.Group();
    const gel = gloss(body, { roughness: 0.18, sheen: 0.5, sheenColor: new THREE.Color(0xfff2b8) });
    add(g, lathe([[0, 0], [0.82, 0], [0.95, 0.05], [1.02, 0.18], [1.0, 0.3], [0.92, 0.7], [0.84, 1.1], [0.8, 1.3], [0.77, 1.36], [0.5, 1.39], [0, 1.4]]), gel);
    // caramel cap with drips
    add(g, sph, caramel, 0, 1.36, 0, 0.88, 0.26, 0.88);
    const drips: [number, number][] = [[-0.9, 0.34], [-0.55, 0.2], [-0.2, 0.42], [0.25, 0.26], [0.6, 0.38], [0.95, 0.22], [1.3, 0.3], [-1.3, 0.2]];
    for (const [a, len] of drips) {
      const x = Math.sin(a) * 0.82;
      const z = Math.cos(a) * 0.82;
      add(g, new THREE.CapsuleGeometry(0.085, len, 2, 6), caramel, x, 1.28 - len / 2, z);
    }
    if (topping === "cherry") {
      // whipped swirl + cherry
      add(g, sph, cream, 0, 1.55, 0, 0.44, 0.24, 0.44);
      add(g, sph, cream, 0, 1.78, 0, 0.32, 0.2, 0.32);
      add(g, sph, cream, 0, 1.95, 0, 0.19, 0.17, 0.19);
      cherry(g, 0.02, 2.14);
    } else if (topping === "cream") {
      add(g, sph, cream, -0.2, 1.55, 0, 0.36, 0.2, 0.36);
      add(g, sph, cream, 0.22, 1.55, 0.1, 0.3, 0.18, 0.3);
      cherry(g, 0.05, 1.8);
    } else {
      add(g, sph, caramel, 0, 1.72, 0, 0.2);
    }
    face(g, 0.78, 0.9);
    g.position.y = -0.8;
    const wrap = new THREE.Group();
    wrap.add(g);
    return wrap;
  };

  const waffle = waffleTexture();
  const iceCream = (low: number, high: number) => {
    const g = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.8, 24, 1), new THREE.MeshStandardMaterial({ map: waffle, roughness: 0.7 }));
    cone.rotation.x = Math.PI;
    cone.position.y = 0.9;
    g.add(cone);
    const scoopA = gloss(low, { roughness: 0.3, sheen: 0.6, sheenColor: new THREE.Color(0xffffff) });
    const scoopB = gloss(high, { roughness: 0.3, sheen: 0.6, sheenColor: new THREE.Color(0xffffff) });
    // the melting skirt
    const skirt = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.19, 10, 28), scoopA);
    skirt.rotation.x = Math.PI / 2;
    skirt.position.y = 1.78;
    skirt.scale.set(1, 1, 0.9);
    g.add(skirt);
    for (const a of [-0.9, -0.3, 0.4, 1.0]) {
      add(g, new THREE.CapsuleGeometry(0.09, 0.2 + Math.abs(a) * 0.1, 2, 6), scoopA, Math.sin(a) * 0.7, 1.64, Math.cos(a) * 0.7);
    }
    add(g, sph, scoopA, 0, 2.05, 0, 0.74, 0.7, 0.74);
    add(g, sph, scoopB, 0, 2.72, 0, 0.5, 0.46, 0.5);
    cherry(g, 0.02, 3.18);
    face(g, 2.02, 0.72, 0.26);
    g.position.y = -1.6;
    const wrap = new THREE.Group();
    wrap.add(g);
    return wrap;
  };

  // [x, y, size, builder, phase]
  const place: [number, number, number, () => THREE.Group, number][] = [
    [-10.6, 12.5, 2.5, () => pudding(0xffbd1f, "cherry"), 0],
    [-13.2, 3.2, 2.2, () => iceCream(0xffa6c8, 0xfff1d6), 1.4],
    [-8.8, 21.5, 1.5, () => pudding(0xffcc4d, "knob"), 2.2],
    [-21, 10, 2.8, () => pudding(0xffbd1f, "cream"), 3.1],
    [11.2, 17.5, 2.1, () => iceCream(0x9fe0c8, 0xffc7de), 0.7],
    [12.8, 6.8, 2.5, () => pudding(0xffbd1f, "knob"), 1.9],
    [9.4, 1.4, 1.5, () => pudding(0xffb7c9, "cream"), 2.8],
    [21, 14, 2.6, () => iceCream(0xc7b2ff, 0xfff1d6), 4.0],
  ];
  for (const [x, y, s, build, ph] of place) {
    const w = build();
    const holder = new THREE.Group();
    holder.add(w);
    holder.position.set(x, y, -3.3);
    holder.scale.setScalar(s);
    bakeGroup(holder);
    group.add(holder);
    movers.push({ g: holder, baseY: y, s, ph, sway: 0.28 });
  }

  // sprinkles: one instanced mesh per colour, so the drift stays cheap to redraw
  const colors = [0xff8fb3, 0x7cc4ff, 0xffd34d, 0xa6e3b4, 0xb89cff, 0xffa66b];
  const capGeo = new THREE.CapsuleGeometry(0.07, 0.24, 2, 5);
  const sprMats = colors.map((c) => gloss(c, { roughness: 0.3 }));
  const perColor = colors.map(() => 0);
  for (let i = 0; i < 20; i++) perColor[i % colors.length]!++;
  const batches = sprMats.map((mat, i) => {
    const mesh = new THREE.InstancedMesh(capGeo, mat, perColor[i]!);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  });
  const used = colors.map(() => 0);
  for (let i = 0; i < 20; i++) {
    const side = i % 2 ? 1 : -1;
    const color = i % colors.length;
    const dummy = new THREE.Object3D();
    const x = side * (7 + Math.random() * 15);
    const y = -1 + Math.random() * 25;
    dummy.position.set(x, y, -2.4 - Math.random() * 1.6);
    dummy.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    dummy.scale.setScalar(0.9 + Math.random() * 0.8);
    dummy.updateMatrix();
    const index = used[color]!++;
    const mesh = batches[color]!;
    mesh.setMatrixAt(index, dummy.matrix);
    sprinkles.push({ mesh, index, dummy, baseY: y, ph: Math.random() * 7, spin: (Math.random() - 0.5) * 0.8 });
  }
  for (const mesh of batches) mesh.instanceMatrix.needsUpdate = true;

  return {
    group,
    update(t: number) {
      for (const m of movers) {
        const k = t * 0.9 + m.ph;
        m.g.position.y = m.baseY + Math.sin(k) * 0.55;
        const w = Math.sin(k * 2.3) * 0.045;
        m.g.scale.set(m.s * (1 + w), m.s * (1 - w * 1.3), m.s * (1 + w));
        m.g.rotation.y = Math.sin(k * 0.6) * m.sway;
        m.g.rotation.z = Math.sin(k * 0.8 + 1) * 0.05;
      }
      for (const s of sprinkles) {
        s.dummy.position.y = s.baseY + Math.sin(t * 0.6 + s.ph) * 0.4;
        s.dummy.rotation.z += s.spin * 0.01;
        s.dummy.rotation.x += s.spin * 0.006;
        s.dummy.updateMatrix();
        s.mesh.setMatrixAt(s.index, s.dummy.matrix);
      }
      const touched = new Set<THREE.InstancedMesh>();
      for (const s of sprinkles) touched.add(s.mesh);
      for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      sph.dispose();
      waffle.dispose();
    },
  };
}
