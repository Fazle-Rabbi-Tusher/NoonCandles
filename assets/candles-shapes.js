/* The forms of Noon's candles, modelled from the product photos, and how much light reaches every
   point of them. Nothing here draws: candles-3d.js asks for a shape and gets its vertices back.

   - heart, peony: each petal's lip was traced from the photo, so the folds sit where they do on the candle.
   - gel, jellyCream, raspberry: the jelly bundt, its piped wax and its moulded berries.
   - berry, coupeCream, coupeBerries, jar, mangoTop, mangoCubes, matchaTop: the coupes and bubble jars.

   The work takes about a second, so the file normally runs as a worker (see the end). */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';

const V2 = (x, y) => new THREE.Vector2(x, y);
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/* ---------- Noise (the hand in "handmade") ---------- */

const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
// smooth noise along a line, -1..1
function noise1(x, seed = 0) {
  const i = Math.floor(x);
  const f = x - i;
  return lerp(hash(i + seed * 17.3), hash(i + 1 + seed * 17.3), f * f * (3 - 2 * f)) * 2 - 1;
}
// smooth noise in space, -1..1
function noise3(x, y, z) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const s = (f) => f * f * (3 - 2 * f);
  const u = s(x - i);
  const v = s(y - j);
  const w = s(z - k);
  const at = (a, b, c) => hash(a * 1.7 + b * 57.31 + c * 113.97);
  const plane = (c) => lerp(lerp(at(i, j, c), at(i + 1, j, c), u), lerp(at(i, j + 1, c), at(i + 1, j + 1, c), u), v);
  return lerp(plane(k), plane(k + 1), w) * 2 - 1;
}

/* ---------- A mesh under construction: closed parts are added one by one ---------- */

class Build {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.idx = [];
    this.grids = [];
  }

  // A grid of rows x cols points, closed round the columns. fn(row, col) gives each point.
  // shade(row, col) is an optional brightness for that point.
  grid(rows, cols, fn, shade) {
    const base = this.pos.length / 3;
    const start = this.idx.length;
    const P = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) P.push(fn(r, c));
    const N = P.map(() => V3());
    const e1 = V3();
    const e2 = V3();
    const tri = (a, b, c) => {
      e1.subVectors(P[b], P[a]).cross(e2.subVectors(P[c], P[a]));
      N[a].add(e1);
      N[b].add(e1);
      N[c].add(e1);
      this.idx.push(base + a, base + b, base + c);
    };
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * cols + c;
        const b = r * cols + ((c + 1) % cols);
        tri(a, a + cols, b);
        tri(b, a + cols, b + cols);
      }
    }
    // whichever way round it was drawn, the outside faces out
    let volume = 0;
    for (let q = start; q < this.idx.length; q += 3) {
      e1.copy(P[this.idx[q + 1] - base]).cross(P[this.idx[q + 2] - base]);
      volume += e1.dot(P[this.idx[q] - base]);
    }
    if (volume < 0) {
      for (let q = start; q < this.idx.length; q += 3) {
        const x = this.idx[q + 1];
        this.idx[q + 1] = this.idx[q + 2];
        this.idx[q + 2] = x;
      }
      N.forEach((n) => n.negate());
    }
    // points that meet (poles, tips) share one normal, so there is no crease
    const same = new Map();
    P.forEach((p, i) => {
      const key = Math.round(p.x * 5e4) + ',' + Math.round(p.y * 5e4) + ',' + Math.round(p.z * 5e4);
      if (same.has(key)) same.get(key).push(i);
      else same.set(key, [i]);
    });
    same.forEach((list) => {
      if (list.length < 2) return;
      const sum = list.reduce((s, i) => s.add(N[i]), V3());
      list.forEach((i) => N[i].copy(sum));
    });
    P.forEach((p, i) => {
      const n = N[i].normalize();
      const s = shade ? shade((i / cols) | 0, i % cols) : 1;
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(s, s, s);
    });
    this.grids.push({ base, rows, cols });
    return this;
  }

  // adds a finished shape, moved into place
  place(shape, matrix) {
    const base = this.pos.length / 3;
    const p = V3();
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < shape.position.length; i += 3) {
      p.fromArray(shape.position, i).applyMatrix4(matrix);
      this.pos.push(p.x, p.y, p.z);
      p.fromArray(shape.normal, i).applyMatrix3(nm).normalize();
      this.nor.push(p.x, p.y, p.z);
      this.col.push(shape.color[i], shape.color[i + 1], shape.color[i + 2]);
    }
    shape.index.forEach((i) => this.idx.push(base + i));
    shape.grids.forEach((g) => this.grids.push({ ...g, base: g.base + base }));
    return this;
  }

  done() {
    return { position: new Float32Array(this.pos), normal: new Float32Array(this.nor), color: new Float32Array(this.col), index: new Uint32Array(this.idx), grids: this.grids };
  }
}

const place = (x, y, z, rx, ry, rz, s, order = 'XYZ') =>
  new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)), V3(s, s, s));

/* ---------- How much light reaches each point, and from which side ----------
   The shapes are drawn into a block of cells; from every point a dozen widening beams are followed
   outwards through it. Stored per point: the direction light mostly comes from, and the amount. */

const STEPS = [[1.9, 0, 0.9], [2.9, 0, 1], [4.4, 1, 1], [7, 1, 1], [11, 2, 1], [17, 2, 1], [27, 3, 0.9]]; // cells out, coarseness, weight
function occlude(shape, { others = [], reach = 0.7, res = 88, rays = 12 } = {}) {
  const all = [shape, ...others];
  const lo = [1e9, 1e9, 1e9];
  const hi = [-1e9, -1e9, -1e9];
  all.forEach(({ position: p }) => {
    for (let i = 0; i < p.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], p[i]);
      hi[i % 3] = Math.max(hi[i % 3], p[i]);
    }
  });
  const cell = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / (res - 6);
  const o = lo.map((v) => v - cell * 3);
  const dim = lo.map((v, i) => Math.ceil((hi[i] - v) / cell) + 6);
  const solid = new Float32Array(dim[0] * dim[1] * dim[2]);
  all.forEach(({ position: p, index: ix }) => {
    const gap = (a, b) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3;
      const b = ix[t + 1] * 3;
      const c = ix[t + 2] * 3;
      const n = Math.min(10, Math.max(1, Math.ceil(Math.max(gap(a, b), gap(a, c)) / (cell * 0.8))));
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          const u = i / n;
          const v = j / n;
          const w = 1 - u - v;
          const at = (k) => ((p[a + k] * w + p[b + k] * u + p[c + k] * v - o[k]) / cell) | 0;
          solid[at(0) + dim[0] * (at(1) + dim[1] * at(2))] = 1;
        }
      }
    }
  });
  const levels = [{ v: solid, d: dim, c: cell }];
  for (let k = 0; k < 3; k++) {
    const L = levels[k];
    const d = L.d.map((n) => (n + 1) >> 1);
    const v = new Float32Array(d[0] * d[1] * d[2]);
    for (let z = 0; z < L.d[2]; z++) for (let y = 0; y < L.d[1]; y++) for (let x = 0; x < L.d[0]; x++) v[(x >> 1) + d[0] * ((y >> 1) + d[1] * (z >> 1))] += L.v[x + L.d[0] * (y + L.d[1] * z)] * 0.25;
    for (let i = 0; i < v.length; i++) if (v[i] > 1) v[i] = 1;
    levels.push({ v, d, c: L.c * 2 });
  }
  const density = (L, x, y, z) => {
    const fx = (x - o[0]) / L.c - 0.5;
    const fy = (y - o[1]) / L.c - 0.5;
    const fz = (z - o[2]) / L.c - 0.5;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= L.d[0] - 1 || j >= L.d[1] - 1 || k >= L.d[2] - 1) return 0;
    const u = fx - i;
    const v = fy - j;
    const w = fz - k;
    const dy = L.d[0];
    const dz = L.d[0] * L.d[1];
    const q = i + dy * j + dz * k;
    const row = (r) => L.v[r] * (1 - u) + L.v[r + 1] * u;
    return (row(q) * (1 - v) + row(q + dy) * v) * (1 - w) + (row(q + dz) * (1 - v) + row(q + dy + dz) * v) * w;
  };
  const beams = [];
  for (let i = 0; i < rays; i++) {
    const up = Math.sqrt(1 - (i + 0.5) / rays);
    const side = Math.sqrt(1 - up * up);
    beams.push([Math.cos(i * 2.39996) * side, up, Math.sin(i * 2.39996) * side]);
  }
  const steps = STEPS.filter((s) => s[0] * cell <= reach * 1.2);
  const { position: p, normal } = shape;
  const count = p.length / 3;
  let occ = new Float32Array(count * 4);
  const n = V3();
  const t = V3();
  const b = V3();
  for (let i = 0; i < count; i++) {
    n.fromArray(normal, i * 3);
    if (Math.abs(n.y) < 0.9) t.set(0, 1, 0);
    else t.set(1, 0, 0);
    t.cross(n).normalize();
    b.crossVectors(n, t);
    const x = p[i * 3] + n.x * cell * 0.6;
    const y = p[i * 3 + 1] + n.y * cell * 0.6;
    const z = p[i * 3 + 2] + n.z * cell * 0.6;
    let sum = 0;
    let bx = 0;
    let by = 0;
    let bz = 0;
    for (const m of beams) {
      const dx = t.x * m[0] + n.x * m[1] + b.x * m[2];
      const dy = t.y * m[0] + n.y * m[1] + b.y * m[2];
      const dz = t.z * m[0] + n.z * m[1] + b.z * m[2];
      let open = 1;
      for (const [s, level, k] of steps) {
        open *= 1 - k * density(levels[level], x + dx * s * cell, y + dy * s * cell, z + dz * s * cell);
        if (open < 0.03) break;
      }
      sum += open;
      bx += dx * open;
      by += dy * open;
      bz += dz * open;
    }
    const q = Math.hypot(bx, by, bz) || 1;
    occ.set([bx / q, by / q, bz / q, sum / beams.length], i * 4);
  }
  // wax blurs light: each point is averaged with its neighbours on the surface
  for (let pass = 0; pass < 2; pass++) {
    const src = occ;
    occ = occ.slice();
    shape.grids.forEach(({ base, rows, cols }) => {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = (base + r * cols + c) * 4;
          const near = [(base + r * cols + ((c + 1) % cols)) * 4, (base + r * cols + ((c + cols - 1) % cols)) * 4];
          if (r) near.push(i - cols * 4);
          if (r < rows - 1) near.push(i + cols * 4);
          for (let k = 0; k < 4; k++) occ[i + k] = near.reduce((s, j) => s + src[j + k], src[i + k] * 2) / (near.length + 2);
        }
      }
    });
  }
  shape.occ = occ;
  return shape;
}

/* ---------- Petals ---------- */

const curve = (pts, n) => new THREE.CatmullRomCurve3(pts.map((p) => V3(p[0], 0, p[1])), false, 'centripetal').getSpacedPoints(n);

// A moulded petal: a sheet with thickness, rooted low and ending in a rounded lip. lip and root are
// [x, z] points seen from above; bend holds the sheet's two control points, as [share of the way from
// root to lip, share of the height].
const BEND = {
  open: [[0.3, 0.02], [0.82, 0.5]],
  closed: [[0.2, 0.32], [0.66, 0.95]],
  wall: [[0.1, 0.4], [0.75, 0.85]],
  cup: [[0.3, 0.15], [0.82, 0.72]],
  fan: [[0.3, 0.6], [0.72, 1.12]],
  skirt: [[0.3, 0.75], [0.75, 0.75]],
  flop: [[0.3, 0.5], [0.75, 0.9]]
};
function petal(B, { lip, root, yLip, yRoot, bend, thick = 0.042, nu = 34, nv = 12, wave = 0.012, waveN = 6, ribs = 0, ribA = 0.006, seed = 1, ends = 0.06, uneven = 0.03, lumpy = 0.016, drop = 0 }) {
  const L = curve(lip, nu);
  const R = curve(root, nu);
  const k = BEND[bend];
  L.forEach((p, i) => {
    const u = i / nu;
    const e = Math.sqrt(Math.max(0, Math.sin(Math.PI * Math.min(1, u * 1.02))));
    p.y = yLip - ends * (1 - e) + uneven * noise1(u * 3.3 + seed * 3.1, seed) * e + wave * 0.9 * noise1(u * waveN + seed, seed + 5) * e;
  });
  // the middle of the sheet; with a drop, its first stretch falls straight down to close the gap below
  const mid = (u, v0) => {
    const v = drop ? Math.max(0, (v0 - 0.16) / 0.84) : v0;
    const i = Math.min(nu - 1, Math.floor(clamp(u) * nu));
    const f = clamp(u) * nu - i;
    const r = R[i].clone().lerp(R[i + 1], f);
    const l = L[i].clone().lerp(L[i + 1], f);
    const dx = l.x - r.x;
    const dz = l.z - r.z;
    const q = 1 - v;
    const b1 = 3 * q * q * v;
    const b2 = 3 * q * v * v;
    const along = b1 * k[0][0] + b2 * k[1][0] + v * v * v;
    const up = b1 * k[0][1] + b2 * k[1][1] + v * v * v;
    const x = r.x + dx * along;
    const z = r.z + dz * along;
    const len = Math.hypot(dx, dz) || 1;
    const w = v * v * Math.sin(Math.PI * clamp(u)) * wave * (noise1(u * waveN * 1.3 + seed * 7, seed) + 0.7 * Math.sin(u * waveN * 3.1 + seed * 5));
    const rib = ribs ? ribA * smooth(0, 0.3, v) * (0.6 * Math.sin(u * ribs * TAU + 1.5 * noise1(u * 9, seed + 2)) + 0.5 * noise1(u * ribs * 2.3 + seed, seed + 9)) : 0;
    const lump = lumpy * Math.sin(Math.PI * v) * (noise3(x * 6 + seed * 9, seed, z * 6) + 0.5 * noise3(x * 13, seed * 3, z * 13));
    const fall = drop && v0 < 0.16 ? drop * (1 - v0 / 0.16) : 0;
    return V3(x + (dx / len) * w, yRoot + (l.y - yRoot) * up + rib + lump - fall, z + (dz / len) * w);
  };
  const vAt = (j) => Math.sin((j / nv) * Math.PI * 0.5); // closer together near the lip
  const M = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) M.push(mid(i / nu, vAt(j)));
  const at = (i, j) => M[clamp(i, 0, nu) * (nv + 1) + clamp(j, 0, nv)];
  const N = M.map((_, m) => {
    const i = (m / (nv + 1)) | 0;
    const j = m % (nv + 1);
    return V3().subVectors(at(i, j + 1), at(i, j - 1)).cross(V3().subVectors(at(i + 1, j), at(i - 1, j))).normalize();
  });
  const half = (i, j) => {
    const u = i / nu;
    const v = vAt(j);
    const e = Math.sqrt(clamp(1 - Math.pow(Math.abs(2 * u - 1), 10)));
    const tip = v > 0.86 ? Math.sqrt(clamp(1 - ((v - 0.86) / 0.14) ** 2)) : 1;
    return thick * (0.5 + 0.1 * noise1(u * 5 + seed, seed + 3)) * lerp(0.2, 1, e) * tip * lerp(1.35, 1, v);
  };
  const C = 2 * nv + 2; // once up the upper side and back down the lower one
  B.grid(nu + 1, C, (i, c) => {
    const j = c <= nv ? c : C - 1 - c;
    const m = i * (nv + 1) + j;
    return M[m].clone().addScaledVector(N[m], (c <= nv ? 1 : -1) * half(i, j));
  });
}

const trace = (cx, cz, unit) => (s) => s.split(' ').map((q) => {
  const [x, y] = q.split(',').map(Number);
  return [(x - cx) / unit, (y - cz) / unit];
});

/* ---------- Heart peony ---------- */

// [bend, root height, lip height, lip, root], in the pixels of the traced photo
const heartPx = trace(700, 600, 654);
const HEART = [
  // the outer petals open outwards
  ['open', 0.1, 0.3, '205,262 235,210 290,172 350,160 380,142 460,140 490,156 540,166 590,192 640,242 672,292 698,345', '225,345 270,280 340,255 420,245 500,245 570,255 640,300 694,365'],
  ['open', 0.08, 0.26, '178,475 160,400 168,340 208,285', '235,450 228,390 235,340 250,300'],
  ['open', 0.1, 0.31, '696,312 715,222 770,162 830,122 880,102 905,62 960,42 1015,62 1040,90 1100,100 1160,140 1178,172 1210,202 1236,252 1235,305 1212,375', '722,345 752,270 820,225 920,210 1010,212 1100,228 1160,300 1195,385'],
  ['open', 0.06, 0.26, '160,355 100,400 60,470 48,550 60,620 95,680 110,740 160,775 200,805 250,840 310,860 365,910', '195,430 180,510 188,600 215,680 260,740 310,800 340,840 385,885'],
  ['open', 0.04, 0.22, '176,790 185,840 220,900 280,945 360,975 440,1015 520,1030 600,1055 660,1085 705,1088', '270,815 340,885 400,930 480,960 560,990 640,1010 700,1040'],
  ['open', 0.08, 0.28, '1245,320 1290,370 1312,420 1310,475 1345,510 1355,560 1340,630 1310,680 1270,720 1250,750 1190,770 1158,800', '1205,400 1212,480 1215,560 1205,640 1170,700 1130,755 1115,790'],
  ['open', 0.05, 0.24, '1165,808 1168,845 1140,890 1120,940 1060,980 980,1000 910,1045 860,1080 810,1086 758,1056', '1105,830 1080,875 1025,912 955,945 880,985 800,1012 740,1050'],
  // two big petals fold over from the dip of the heart
  ['closed', 0.24, 0.6, '312,515 320,452 350,402 410,352 450,334 490,346 540,366 600,396 660,421 722,450', '296,445 332,345 395,268 478,238 560,238 622,280 682,340 706,368'],
  ['closed', 0.24, 0.6, '733,452 771,416 820,379 870,351 915,330 960,303 1012,284 1066,266', '708,368 718,308 758,248 830,208 920,212 1000,232 1062,256 1082,276'],
  // third row
  ['closed', 0.2, 0.46, '335,285 296,322 290,400 287,470 297,560 312,640 330,690', '298,282 240,330 220,390 223,470 238,560 268,650 312,695'],
  ['closed', 0.14, 0.4, '205,437 197,480 207,510 237,530 262,580 272,622 278,672 322,702 352,742 402,767 445,792', '190,440 173,510 178,600 208,675 258,725 310,755 380,785 440,808'],
  ['open', 0.24, 0.5, '940,205 962,176 1030,165 1100,200 1150,260 1195,312 1213,400 1212,480 1188,555 1130,612 1098,658', '965,235 1035,250 1082,300 1088,380 1084,470 1090,540 1094,600 1090,645'],
  ['closed', 0.28, 0.5, '335,690 370,690 430,711 500,746 570,790 630,822 660,846 700,886 748,938', '322,706 372,765 425,808 515,848 600,886 680,926 742,952'],
  ['closed', 0.16, 0.42, '285,745 300,766 350,781 410,806 470,831 530,856 590,896 650,936 704,988', '286,790 328,852 388,922 448,962 540,992 620,1012 700,1002'],
  ['closed', 0.26, 0.48, '1218,505 1196,580 1150,640 1095,686 1050,721 1000,771 940,811 918,846', '1228,535 1214,640 1165,702 1092,764 1012,805 928,855'],
  ['closed', 0.24, 0.47, '988,764 930,770 880,796 840,831 810,871 788,912 740,962 698,1012', '985,795 935,850 885,892 822,934 762,976 712,1018'],
  ['closed', 0.14, 0.4, '1132,756 1080,775 1020,801 950,851 880,891 810,941 760,991 712,1032 690,1020', '1142,788 1114,862 1052,914 982,954 900,994 820,1024 750,1062 708,1070 660,1042 634,1010'],
  // second row
  ['closed', 0.34, 0.58, '402,415 409,470 431,530 466,600 501,660 526,711 571,761 621,801 642,842', '372,412 328,478 313,560 327,625 378,688 450,748 540,798 632,850'],
  ['closed', 0.36, 0.57, '606,402 570,426 530,431 500,461 470,511 461,560 466,588', '602,382 540,372 468,398 426,440 424,500 436,562'],
  ['closed', 0.36, 0.57, '780,442 820,438 870,442 940,456 972,480 1010,500 1044,512', '778,424 850,393 940,373 1002,393 1038,440 1047,506'],
  ['closed', 0.32, 0.57, '1076,438 1062,480 1050,520 1010,571 950,621 905,671 870,711 840,761 802,821 786,861 785,892', '1088,445 1098,520 1098,600 1064,675 1002,745 932,795 852,856 802,900'],
  // the three round the middle, and the bud
  ['closed', 0.38, 0.56, '578,428 567,490 570,512 582,560 600,618 640,660 660,712 671,765 696,802', '530,438 487,490 466,560 486,632 538,704 600,764 672,815'],
  ['closed', 0.38, 0.56, '888,518 892,560 868,602 840,642 800,692 760,740 715,780 690,822 687,852', '958,520 985,580 952,644 912,684 862,744 822,804 772,854 722,884 690,868'],
  ['closed', 0.42, 0.62, '567,490 590,512 650,515 710,511 750,526 800,531 860,516 930,513 944,501', '570,472 612,446 662,441 730,451 802,448 872,451 922,476 944,492'],
  ['closed', 0.3, 0.44, '664,690 720,686 782,690 832,660', '668,744 730,752 802,726 846,684'],
  ['closed', 0.32, 0.46, '752,574 792,590 834,616', '772,560 830,568 868,592'],
  ['closed', 0.3, 0.42, '664,600 668,640 684,684', '606,560 606,630 650,690']
];
const HEART_BASE = '705,372 640,300 560,235 430,220 300,255 225,340 180,470 120,560 150,660 200,740 260,860 400,945 560,1000 705,1045 840,1010 980,940 1090,880 1170,760 1260,650 1270,540 1235,420 1200,300 1110,215 960,190 830,205 745,285';

function heart() {
  const B = new Build();
  const low = (y) => 0.06 + y * 0.72;
  HEART.forEach(([bend, y0, y1, lip, root], i) => {
    const open = bend === 'open';
    petal(B, {
      bend, lip: heartPx(lip), root: heartPx(root), yLip: low(y1), yRoot: lerp(low(y0), low(y1), open ? 0.4 : 0.34), seed: i + 1,
      thick: open ? 0.05 : 0.044, nu: lip.length > 90 ? 40 : 26, nv: 11, wave: open ? 0.014 : 0.008, waveN: 7, ends: 0.08, uneven: open ? 0.035 : 0.016, drop: open ? 0 : 0.17
    });
  });
  // the solid wax under the petals
  const ring = new THREE.CatmullRomCurve3(heartPx(HEART_BASE).map((p) => V3(p[0], 0, p[1])), true, 'centripetal').getSpacedPoints(96);
  const prof = [[0.0001, 0.36], [0.25, 0.37], [0.45, 0.35], [0.66, 0.29], [0.84, 0.2], [0.94, 0.14], [1, 0.1], [1.01, 0.05], [0.98, 0.012], [0.93, 0], [0.5, 0], [0.0001, 0]];
  B.grid(prof.length, 96, (r, c) => V3(ring[c].x * prof[r][0], prof[r][1], 0.1 + (ring[c].z - 0.1) * prof[r][0]));
  return occlude(B.done(), { reach: 0.7 });
}

/* ---------- Round peony ---------- */

const peonyPx = trace(692, 650, 667);
const PEONY = [
  { bend: 'skirt', yRoot: 0.22, yLip: 0.07, k: 0.62, ribs: 13, lips: ['255,190 295,160 345,140 400,133 440,150', '115,548 60,566 28,612 30,652 60,692 95,702', '50,700 38,770 48,830 82,900', '50,560 58,490 98,438 130,425', '80,925 96,990 140,1030 200,1060 262,1060', '298,1118 320,1165 380,1215 450,1254 500,1262 548,1232', '660,1216 676,1260 740,1255 800,1230 900,1210 980,1190 1030,1150 1062,1105', '1150,1000 1162,1026 1200,1028 1236,980 1252,936', '1290,700 1312,770 1310,810 1286,850', '1165,270 1230,330 1247,372 1240,450', '960,150 1000,165 1035,186 1055,215'] },
  { bend: 'fan', yRoot: 0.2, yLip: 0.25, k: 0.62, ribs: 15, lips: ['412,222 430,150 480,90 530,46 600,33 680,42 770,45 840,70 900,108', '480,247 540,186 600,131 660,96 740,90 800,75 870,100 920,140 970,170 1020,210 1055,270 1050,320 1005,358', '1040,206 1085,215 1120,260 1180,290 1215,340 1240,400 1235,460 1200,505 1160,515', '1158,500 1230,500 1270,530 1320,570 1358,622 1345,682 1298,714', '1160,622 1200,630 1250,670 1290,710 1296,800 1290,860 1250,920 1195,970 1145,1012', '940,1112 1060,1110 1120,1052 1155,995', '255,1012 265,1060 310,1110 370,1160 440,1190 530,1210 560,1240 620,1240 705,1212', '440,1045 460,1070 510,1120 570,1180 620,1200 700,1198 780,1170 850,1145 920,1130 955,1100', '70,740 52,790 60,840 76,900 120,960 150,1010 200,1030 255,1030', '190,608 140,592 105,552 108,500 125,450 120,400 155,350 200,310 250,280 320,245 390,226 450,238 492,272', '150,345 168,282 200,230 240,195 300,185 350,188 384,206 408,224'] },
  { bend: 'cup', yRoot: 0.27, yLip: 0.38, k: 0.74, ribs: 14, lips: ['520,242 560,230 610,200 640,170 690,130 740,125 800,140 860,155 900,190 918,230 914,256', '435,332 470,295 540,270 590,255 650,255 720,230 780,215 830,220 900,245 950,280 990,320 1000,370 1020,400 1030,440 1012,474', '252,592 225,540 225,510 250,470 250,420 270,380 320,345 390,335 450,340 510,330 545,322', '222,534 170,570 110,640 100,700 125,740 165,790 185,830 195,880 230,930 260,970 310,995 360,990 394,972', '1028,408 1060,395 1110,425 1140,470 1160,520 1155,600 1165,680 1170,740 1155,800 1130,850 1100,880 1060,930 1030,995 1008,990', '498,956 530,1000 560,1030 610,1070 660,1090 720,1105 800,1120 860,1105 900,1080 950,1060 965,1000 938,980'] },
  { bend: 'wall', yRoot: 0.33, yLip: 0.46, k: 0.8, ribs: 10, drop: 0.12, lips: ['405,982 390,940 375,870 360,800 310,755 280,740 250,700 255,640 280,600 320,560 340,520 380,470 410,440 470,410 510,398 525,378', '508,422 550,400 580,370 620,350 660,340 700,352 750,343 800,360 825,400 834,464', '758,306 820,310 860,340 900,370 930,400 960,430 990,470 1040,500 1060,530 1088,580 1070,610 1032,634', '1074,618 1080,650 1105,700 1090,750 1095,800 1085,830 1050,850 1000,865 946,894', '698,978 730,1010 780,1030 820,1055 870,1050 920,1010 945,985 960,960 1002,896', '398,866 430,905 480,920 540,950 590,970 654,982'] },
  { bend: 'wall', yRoot: 0.385, yLip: 0.505, k: 0.82, ribs: 8, drop: 0.12, lips: ['405,788 385,740 380,690 395,640 400,580 420,530 460,490 520,470 560,440 604,392', '614,958 580,930 540,880 500,840 450,820 440,790 470,760 500,710 500,660 475,610 468,576', '646,426 690,440 720,470 760,500 810,490 850,510 880,525 858,564', '868,396 890,440 930,475 980,490 1000,540 1000,600 1020,660 1025,710 1000,750 950,780 918,814', '906,486 930,540 925,600 940,650 950,700 964,744', '636,908 690,920 740,940 800,960 870,978 900,970 920,930 942,876'] },
  { bend: 'wall', yRoot: 0.42, yLip: 0.53, k: 0.8, ribs: 6, drop: 0.12, lips: ['502,542 560,520 620,505 680,515 720,530 770,550 824,584', '466,592 540,580 600,570 640,545 664,516', '858,556 880,620 895,660 880,720 850,770 830,800 800,830 796,858', '640,880 700,885 760,885 810,905 850,880 880,840 908,822', '580,668 580,700 560,730 580,780 600,830 640,855 680,840 720,810 780,815 794,822', '526,858 590,862 644,858'] }
];
const EYE = peonyPx('705,730')[0]; // the middle of the flower

function peony() {
  const B = new Build();
  let seed = 1;
  PEONY.forEach((ring, at) => {
    const outer = at < 2;
    ring.lips.forEach((s) => {
      const lip = peonyPx(s);
      const len = lip.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - lip[i - 1][0], p[1] - lip[i - 1][1]) : 0), 0);
      petal(B, {
        bend: ring.bend, lip, root: lip.map((p) => [lerp(EYE[0], p[0], ring.k), lerp(EYE[1], p[1], ring.k)]), yRoot: ring.yRoot, yLip: ring.yLip + 0.02 * noise1(seed * 1.7, 3), seed,
        thick: outer ? 0.048 : 0.042, nu: clamp(Math.round(len * 34), 16, 44), nv: at < 3 ? 10 : 8, wave: outer ? 0.012 : 0.016, waveN: 4 + len * 6,
        ribs: Math.round(ring.ribs * len), ribA: outer ? 0.0062 : 0.0045, ends: 0.1, drop: ring.drop || 0
      });
      seed++;
    });
  });
  // the petal that flops over the middle, its small neighbour, and the stamens under them
  petal(B, { bend: 'flop', yRoot: 0.47, yLip: 0.47, lip: peonyPx('522,656 560,665 600,630 640,660 670,645 700,690 740,680 762,648'), root: peonyPx('540,600 590,575 640,560 690,560 740,570 780,590'), seed: 91, thick: 0.04, nu: 22, nv: 9, wave: 0.02, waveN: 8, ribs: 8, ribA: 0.005, ends: 0.04 });
  petal(B, { bend: 'closed', yRoot: 0.42, yLip: 0.46, lip: peonyPx('750,700 800,700 834,688'), root: peonyPx('760,640 820,632 850,660'), seed: 92, thick: 0.04, nu: 14, nv: 7, waveN: 4, ends: 0.04 });
  B.grid(23, 72, (r, c) => {
    const t = r / 22;
    const a = (c / 72) * TAU;
    const x = EYE[0] + (r ? Math.cos(a) * (0.03 + 0.27 * t) : 0);
    const z = EYE[1] + (r ? Math.sin(a) * (0.03 + 0.27 * t) : 0);
    return V3(x, 0.415 - 0.02 * t * t + 0.014 * Math.abs(noise3(x * 42, 1, z * 42)) + 0.012 * noise3(x * 70, 5, z * 70), z);
  });
  const prof = [[0.15, 0.4], [0.3, 0.4], [0.42, 0.36], [0.55, 0.31], [0.68, 0.24], [0.8, 0.12], [0.86, 0.06], [0.85, 0.02], [0.8, 0], [0.4, 0], [0.0001, 0]];
  B.grid(prof.length, 80, (r, c) => {
    const a = (c / 80) * TAU;
    const w = prof[r][0] * (1 + 0.03 * Math.sin(a * 8 + 1));
    return V3(Math.cos(a) * w, prof[r][1], Math.sin(a) * w);
  });
  return occlude(B.done(), { reach: 0.6, res: 96 });
}

/* ---------- Jelly bundt (its foot has a radius of 1) ---------- */

const FLUTES = 18;
const TWIST = 0.2;
const DOME = new THREE.SplineCurve([V2(0, 0.99), V2(0.2, 1), V2(0.4, 1), V2(0.53, 0.975), V2(0.63, 0.91), V2(0.69, 0.82), V2(0.735, 0.7), V2(0.775, 0.56), V2(0.81, 0.43)]);
// how far across a flute: 0 on its crest, 1 in the groove beside it
const across = (a) => {
  const f = (a / TAU) * FLUTES;
  return [Math.abs(f - Math.round(f)) * 2, Math.round(f)];
};
function gelPoint(t, a) {
  if (t < 0.62) {
    const s = t / 0.62;
    const { x: r, y } = DOME.getPoint(s);
    const [d, k] = across(a + TWIST * (1 - y));
    const pillow = 1 - Math.pow(d, 2.6);
    const on = smooth(0.3, 0.56, r);
    return [
      r + 0.052 * on * (pillow - 0.45) * (1 + 0.18 * Math.sin(k * 2.4)),
      y + 0.024 * on * pillow * smooth(0.9, 0.55, s) - 0.05 * smooth(0.5, 0.62, t) * (1 - d) // each flute ends in a point
    ];
  }
  const u = (t - 0.62) / 0.38;
  const [d] = across(a + TWIST * 0.57);
  const y0 = 0.43 - 0.05 * (1 - d);
  const wavy = 0.028 * Math.cos(a * 11) + 0.006 * Math.sin(a * 7 + 1);
  // a step out under the flutes, two tiers with a wavy edge between them, and a thin foot
  const K = [[0, 0.81 + 0.052 * (0.55 - Math.pow(d, 2.6)), y0], [0.08, 0.8, y0 - 0.012], [0.16, 0.845, 0.335], [0.42, 0.9, 0.22 + wavy], [0.5, 0.913, 0.196 + wavy], [0.56, 0.936, 0.184 + wavy], [0.62, 0.944, 0.168 + wavy], [0.84, 0.972, 0.06], [0.9, 1, 0.035], [0.95, 1.006, 0.016], [1, 0.985, 0]];
  let i = 1;
  while (i < K.length - 1 && u > K[i][0]) i++;
  const q = clamp((u - K[i - 1][0]) / (K[i][0] - K[i - 1][0]));
  return [lerp(K[i - 1][1], K[i][1], q), lerp(K[i - 1][2], K[i][2], q)];
}
function gel() {
  const cols = FLUTES * 12;
  const rows = 88;
  return new Build().grid(rows + 2, cols, (i, c) => {
    if (i > rows) return V3();
    const a = (c / cols) * TAU;
    const [r, y] = gelPoint(i / rows, a);
    return V3(Math.cos(a) * r, y, Math.sin(a) * r);
  }).done();
}

// Wax squeezed from a star tip along a path; the ridges turn as it goes
function rope(B, path, radius, { lobes, depth, turns, rows, cols, seed, taper, sharp }) {
  const frame = path.computeFrenetFrames(rows, false);
  B.grid(rows + 1, cols, (i, c) => {
    const t = i / rows;
    const a = (c / cols) * TAU;
    const ridge = Math.pow(Math.abs(Math.cos((a * lobes + turns * t * TAU) / 2)), sharp);
    const end = Math.min(1, Math.min(t, 1 - t) / taper);
    const cap = 0.04 + 0.96 * Math.sqrt(clamp(1 - (1 - end) ** 2));
    const hand = 1 + 0.05 * noise3(Math.cos(a) * 1.4 + seed, t * 9, Math.sin(a) * 1.4) + 0.02 * noise3(Math.cos(a) * 5 + seed, t * 34, Math.sin(a) * 5);
    const r = radius(t) * cap * hand * (1 - depth * (1 - ridge));
    return path.getPointAt(t).addScaledVector(frame.normals[i], Math.cos(a) * r).addScaledVector(frame.binormals[i], Math.sin(a) * r);
  });
}
function jellyCream(base) {
  const B = new Build();
  // a fat ring round the top
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const a = 0.6 + t * TAU * 1.09;
    const r = 0.39 - 0.03 * t;
    pts.push(V3(Math.cos(a) * r, 1.13 + 0.06 * t + 0.02 * Math.sin(a * 5 + 1), Math.sin(a) * r));
  }
  rope(B, new THREE.CatmullRomCurve3(pts), (t) => 0.244 * (1 + 0.07 * noise1(t * 9, 3)), { lobes: 6, depth: 0.34, turns: 10.5, rows: 180, cols: 84, seed: 2, taper: 0.09, sharp: 0.7 });
  // and a plug in the middle, pulled straight up and torn off
  B.grid(57, 128, (i, c) => {
    const t = i / 56;
    const a = (c / 128) * TAU;
    const turn = a + 0.16 * t;
    const ridge = Math.pow(Math.abs(Math.cos(turn * 4)), 0.6);
    const k = Math.round((turn / TAU) * 8) % 8;
    const cap = t > 0.8 ? Math.sqrt(clamp(1 - ((t - 0.8) / 0.2) ** 2)) : 1;
    let r = (lerp(0.46, 0.29, smooth(0, 0.42, t)) - 0.02 * t) * (1 + 0.035 * noise1(k * 3.1 + t * 2.2, 8));
    r *= (1 - 0.27 * (1 - ridge) * smooth(1.02, 0.8, t)) * cap * (1 + 0.04 * noise3(Math.cos(a) * 3, t * 5, Math.sin(a) * 3));
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const torn = smooth(0.7, 1, t) * (0.028 * noise3(x * 34, 1, z * 34) + 0.02 * noise3(x * 70, 4, z * 70));
    return V3(x, 1.12 + (0.6 + 0.07 * noise1(k * 2.7 + 5, 2)) * Math.min(1, t / 0.94) + torn, z);
  });
  return occlude(B.done(), { others: [base], reach: 0.7, res: 80 });
}

// A moulded raspberry: drupelets packed round a hollow
function raspberry() {
  const B = new Build();
  const K = [[0, 0], [0.07, 0.02], [0.15, 0.1], [0.185, 0.2], [0.195, 0.32], [0.18, 0.44], [0.145, 0.485], [0.095, 0.48], [0.085, 0.38], [0.07, 0.26], [0, 0.2]];
  B.grid(26, 36, (i, c) => {
    const a = (c / 36) * TAU;
    const x = (i / 25) * (K.length - 1);
    const k = Math.min(K.length - 2, x | 0);
    const r = lerp(K[k][0], K[k + 1][0], x - k);
    return V3(Math.cos(a) * r, lerp(K[k][1], K[k + 1][1], x - k), Math.sin(a) * r);
  });
  // [height, radius of the ring, drupelets in it]
  [[0, 0, 1], [0.065, 0.1, 6], [0.15, 0.158, 9], [0.25, 0.188, 11], [0.35, 0.192, 11], [0.45, 0.178, 10]].forEach(([y, r, n], k) => {
    for (let j = 0; j < n; j++) {
      const a = ((j + (k % 2) * 0.5) / n) * TAU + 0.12 * noise1(j + k * 7, 1);
      const s = 0.058 + 0.006 * noise1(j * 3 + k, 4);
      const at = V3(Math.cos(a) * r * 0.97, y + 0.012 * noise1(j * 5 + k, 9), Math.sin(a) * r * 0.97);
      const out = k ? V3(Math.cos(a), (y - 0.26) * 1.1, Math.sin(a)).normalize() : V3(0, -1, 0);
      const turn = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), out);
      B.grid(9, 11, (i, c) => {
        const f = (i / 8) * Math.PI;
        const e = (c / 11) * TAU;
        return V3(Math.sin(f) * Math.cos(e) * s, Math.cos(f) * s * 0.8, Math.sin(f) * Math.sin(e) * s * 1.16).applyQuaternion(turn).add(at);
      });
    }
  });
  return occlude(B.done(), { res: 56, reach: 0.4 });
}

/* ---------- Strawberries, whipped tops and bubble jars ---------- */

// Smooth profile through a few control points
function smoothProfile(points, steps) {
  const pts = new THREE.SplineCurve(points).getPoints(steps);
  pts[0].copy(points[0]);
  pts[steps].copy(points[points.length - 1]);
  return pts;
}

// The cone strawberry: flat base, rows of dimpled seeds
let berryRaw = null;
function berryForm() {
  if (berryRaw) return berryRaw;
  const pts = smoothProfile([V2(0, 0), V2(0.22, 0), V2(0.33, 0.015), V2(0.4, 0.07), V2(0.43, 0.17), V2(0.42, 0.3), V2(0.375, 0.46), V2(0.3, 0.62), V2(0.2, 0.78), V2(0.1, 0.91), V2(0.03, 0.985), V2(0, 1)], 104);
  const radiusAt = (y) => pts.reduce((best, p) => (Math.abs(p.y - y) < Math.abs(best.y - y) ? p : best)).x;
  const ROWS = 10;
  const y0 = 0.07;
  const rowH = 0.86 / ROWS;
  const seeds = [];
  for (let k = 0; k <= ROWS; k++) seeds.push(Math.max(4, Math.round((TAU * radiusAt(y0 + k * rowH)) / 0.2)));
  // depth of the dimple at this point, 0 to 1
  const dimple = (th, y, r) => {
    if (y < y0 - 0.034 || y > 0.964 || r < 0.05) return 0;
    const v = (y - y0) / rowH;
    let best = 9;
    for (const k of [Math.floor(v), Math.floor(v) + 1]) {
      if (k < 0 || k > ROWS) continue;
      const a = (th / TAU) * seeds[k] + (k % 2 ? 0.5 : 0);
      best = Math.min(best, Math.hypot((a - Math.round(a)) * ((TAU * r) / seeds[k]), (v - k) * rowH * 1.15));
    }
    return smooth(0.034, 0, best);
  };
  const S = 168;
  const at = (r, c) => [(c / S) * TAU, pts[r].y, pts[r].x];
  berryRaw = new Build().grid(
    pts.length, S,
    (r, c) => {
      const [th, y, rad] = at(r, c);
      const q = (rad - 0.017 * dimple(th, y, rad)) * 0.93; // a touch slimmer, like the moulded candles
      return V3(Math.cos(th) * q, y, Math.sin(th) * q);
    },
    (r, c) => 1 - 0.32 * dimple(...at(r, c))
  ).done();
  return berryRaw;
}
const berry = () => occlude(new Build().place(berryForm(), new THREE.Matrix4()).done(), { res: 60, reach: 0.5 });

// Piped whipped cream: a rope coiling up a dome, with twisted star-tip grooves across it and a soft lip
// at the foot that spills over the rim
function pipedCream({ R, h, y0, power, coils, coil, grooves, twist, ridge, lip, peak, cols = 176, rows = 116 }) {
  return new Build().grid(rows + 2, cols, (i, c) => {
    if (!i) return V3(0, y0, 0);
    const t = (i - 1) / rows;
    const th = (c / cols) * TAU;
    let env = R * Math.pow(1 - t, power);
    env *= 1 - lip + lip * Math.sin(Math.min(t / 0.14, 1) * Math.PI * 0.5);
    env *= 1 + 0.045 * Math.sin(3 * th + 5 * t) * Math.sin(2 * th - 7 * t + 1);
    const u = coils * t - th / TAU;
    const cord = Math.pow(Math.abs(Math.sin(Math.PI * u)), 0.55);
    const g = Math.pow((Math.cos(grooves * th + twist * TAU * t + 2 * Math.sin(3 * u)) + 1) / 2, 0.35);
    const r = Math.max(0.001, env * (1 - coil + coil * cord - ridge * (1 - g) * (1 - smooth(0.8, 1, t))));
    return V3(Math.cos(th) * r, y0 + t * h + (t > 0.9 ? peak * smooth(0.9, 1, t) : 0), Math.sin(th) * r);
  }).done();
}

const RIM = 1.86; // the coupe's rim
const coupeBerriesForm = () => new Build().place(berryForm(), place(-0.46, RIM + 0.12, 0.14, 0.1, 0.4, 0.42, 0.62)).place(berryForm(), place(0.45, RIM + 0.1, 0.2, 0.12, -0.5, -0.4, 0.6)).done();
const coupeCreamForm = () => pipedCream({ R: 0.96, h: 0.72, y0: RIM - 0.07, power: 0.55, coils: 1.6, coil: 0.12, grooves: 26, twist: 1.2, ridge: 0.05, lip: 0.14, peak: 0.08 });

const JAR_H = 1.6;
// rows of round bubbles: [centre height (0–1), half height, bubbles around, size, phase]
const JAR_ROWS = [[0.13, 0.17, 7, 0.19, 0], [0.38, 0.16, 7, 0.16, 0.5], [0.61, 0.14, 7, 0.12, 0.08]];
function bubbleRadius(th, y) {
  const h = y / JAR_H;
  let bump = 0;
  for (const [yc, hh, n, amp, ph] of JAR_ROWS) {
    const dy = (h - yc) / hh;
    if (Math.abs(dy) > 1.2) continue;
    const a = (th / TAU) * n - ph;
    const dt = (a - Math.round(a)) * 2;
    bump = Math.max(bump, amp * Math.sqrt(Math.max(0, 1 - (dt * dt * 0.9 + dy * dy) * 0.62)));
  }
  let r = lerp(0.5 + bump, 0.555, smooth(0.68, 0.78, h));
  if (h < 0.04) r *= 0.8 + 0.2 * Math.sin((h / 0.04) * Math.PI * 0.5);
  return r;
}
let jarRaw = null;
function jarForm() {
  jarRaw = jarRaw || new Build().grid(124, 168, (r, c) => {
    if (!r) return V3();
    const y = ((r - 1) / 122) * JAR_H;
    const th = (c / 168) * TAU;
    const q = bubbleRadius(th, y);
    return V3(Math.cos(th) * q, y, Math.sin(th) * q);
  }).done();
  return jarRaw;
}
const jar = () => occlude(new Build().place(jarForm(), new THREE.Matrix4()).done(), { res: 60, reach: 0.4 });

// mango cubes: soft-edged boxes
function cubesForm() {
  const B = new Build();
  [[0.16, 0.06, 0.4, 0.1], [-0.17, 0.1, 1.9, -0.1], [0, -0.18, -0.9, 0.15]].forEach(([x, z, ry, rz]) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, ry, rz));
    const box = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.22); // a ball squared off
    B.grid(19, 32, (i, c) => {
      const f = (i / 18) * Math.PI;
      const a = (c / 32) * TAU;
      return V3(box(Math.sin(f)) * box(Math.cos(a)) * 0.082, box(Math.cos(f)) * 0.064, box(Math.sin(f)) * box(Math.sin(a)) * 0.07).applyQuaternion(q).add(V3(x, JAR_H + 0.2, z));
    });
  });
  return B.done();
}
const mangoTopForm = () => pipedCream({ R: 0.6, h: 0.26, y0: JAR_H - 0.04, power: 0.4, coils: 1.4, coil: 0.05, grooves: 16, twist: 1, ridge: 0.05, lip: 0.08, peak: 0.02, cols: 112, rows: 60 });
const matchaTopForm = () => pipedCream({ R: 0.6, h: 0.12, y0: JAR_H - 0.03, power: 0.25, coils: 1.2, coil: 0.03, grooves: 14, twist: 0.6, ridge: 0.03, lip: 0.05, peak: 0, cols: 112, rows: 48 });

// A cotton wick stiffened with wax, its tip pressed flat
function wick(h, r, lean) {
  const B = new Build().grid(13, 14, (i, c) => {
    const t = i / 12;
    const a = (c / 14) * TAU;
    const cap = t > 0.93 ? Math.sqrt(clamp(1 - ((t - 0.93) / 0.07) ** 2)) : 1;
    const q = r * cap * (1 + 0.1 * noise3(Math.cos(a) * 3, t * 9, Math.sin(a) * 3)) * (1 + 0.1 * Math.sin(a * 5 + t * 9)) * (1 + 0.16 * smooth(0.5, 0.95, t));
    return V3(Math.cos(a) * q + lean * t * t, t * h, Math.sin(a) * q * 0.85);
  });
  const shape = B.done();
  shape.occ = new Float32Array((shape.position.length / 3) * 4);
  for (let i = 0; i < shape.occ.length; i += 4) {
    const k = i / 4 * 3;
    shape.occ.set([shape.normal[k], shape.normal[k + 1], shape.normal[k + 2], 0.35 + 0.65 * smooth(0, h * 0.5, shape.position[k + 1])], i);
  }
  return shape;
}

/* ---------- The list ---------- */

const SHAPES = {
  berry,
  wickShort: () => wick(0.2, 0.044, 0.03),
  wickTall: () => wick(0.46, 0.03, 0.07),
  coupeCream: () => occlude(coupeCreamForm(), { others: [coupeBerriesForm()], res: 72 }),
  coupeBerries: () => occlude(coupeBerriesForm(), { others: [coupeCreamForm()], res: 72 }),
  jar,
  mangoTop: () => occlude(mangoTopForm(), { others: [cubesForm()], res: 64, reach: 0.4 }),
  mangoCubes: () => occlude(cubesForm(), { others: [mangoTopForm()], res: 64, reach: 0.4 }),
  matchaTop: () => occlude(matchaTopForm(), { res: 64, reach: 0.4 }),
  gel,
  jellyCream: () => jellyCream(gel()),
  raspberry,
  peony,
  heart
};

// { name: { position, normal, color, index, occ } }, typed arrays ready for the graphics card
export function build(name) {
  const { grids, ...shape } = SHAPES[name]();
  return shape;
}
export const names = Object.keys(SHAPES);

// as a worker: builds everything once, posting each shape as it is ready
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  names.forEach((name) => {
    const shape = build(name);
    self.postMessage({ name, shape }, Object.values(shape).map((a) => a.buffer));
  });
  self.postMessage({ done: true });
}
