/* Noon's candles in 3D (three.js), modelled from the product photos. Their forms come from
   candles-shapes.js, which runs in the background; this file gives them wax, gel and glass, lights them
   and puts them on the page.

   Three places use them, found by data-candles:
   - "window" (the footer): the scene renders into the back canvas, behind the card; the top part of the
     same frame is copied to the front canvas, clipped above the oval's middle, so the candles appear to
     pass through the window.
   - "float" (the big statement): candles drift beside the photo on one see-through canvas.
   - "field" (the photo grid's headline): flower and fruit candles drift round the words. */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const V2 = (x, y) => new THREE.Vector2(x, y);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

/* ---------- The forms, built off the main thread ---------- */

const forms = new Map();
let loading = null;
function keep({ name, shape }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(shape.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(shape.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(shape.color, 3));
  if (shape.occ) g.setAttribute('aOcc', new THREE.BufferAttribute(shape.occ, 4));
  g.setIndex(new THREE.BufferAttribute(shape.index, 1));
  forms.set(name, g);
}
function loadForms(src) {
  loading = loading || new Promise((resolve, reject) => {
    const url = new URL(src, document.baseURI).href;
    // no module workers in this browser: build them here, one at a time
    const here = () => import(url).then(async ({ names, build }) => {
      for (const name of names) {
        if (!forms.has(name)) keep({ name, shape: build(name) });
        await new Promise((next) => setTimeout(next));
      }
      resolve();
    }).catch(reject);
    let worker;
    try {
      const boot = URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' }));
      worker = new Worker(boot, { type: 'module' });
    } catch (err) {
      here();
      return;
    }
    worker.onmessage = ({ data }) => {
      if (!data.done) return keep(data);
      worker.terminate();
      return resolve();
    };
    worker.onerror = () => {
      worker.terminate();
      here();
    };
  });
  return loading;
}

/* ---------- Wax ----------
   Light soaks into wax, wraps round it and comes back out of the folds tinted. color is the open
   surface, deep is the wax at the bottom of a fold, scatter is how far red, green and blue light wrap
   past the edge of the shade. flame is where a lit wick warms it from. */

const WAX_NOISE = `
  float h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float n3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }`;

function wax({ color, deep, scatter = [0.45, 0.28, 0.2], roughness = 0.5, clearcoat = 0.18, shadow = 0.85, mottled, ribs, bump = 0.5, flame, glow = 1 }) {
  const m = new THREE.MeshPhysicalMaterial({ color, vertexColors: true, roughness, clearcoat, clearcoatRoughness: 0.42 });
  const u = {
    uDeep: { value: new THREE.Color(deep ?? 0) },
    uOwnDeep: { value: deep === undefined ? 1 : 0 }, // no colour given for the folds: a darker version of its own
    uScatter: { value: V3(...scatter) },
    uShadow: { value: shadow },
    uMottle: { value: new THREE.Color(mottled ? mottled.color : 0xffffff) },
    uMottleK: { value: mottled ? mottled.amount : 0 },
    uRib: { value: new THREE.Vector4(...(ribs || [0, 0, 0, 0])) }, // centre x and z, how many, how deep
    uBump: { value: bump },
    uFlame: { value: new THREE.Vector4(...(flame || [0, 0, 0]), 0) } // position, and how brightly it burns now
  };
  m.userData.lit = flame ? (v) => { u.uFlame.value.w = v * glow; } : null;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = `attribute vec4 aOcc; varying vec4 vOcc; varying vec3 vObj;\n${sh.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vOcc = vec4(normalMatrix * aOcc.xyz, aOcc.w); vObj = position;');
    const lights = THREE.ShaderChunk.lights_physical_pars_fragment
      .replace('reflectedLight.directSpecular += irradiance * BRDF_GGX', `float wVis = waxVis(directLight.direction);
        reflectedLight.directSpecular += wVis * irradiance * BRDF_GGX`)
      .replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert', 'reflectedLight.directDiffuse += mix(1.0, wVis, uShadow) * waxWrap(dot(geometryNormal, directLight.direction)) * directLight.color * BRDF_Lambert');
    sh.fragmentShader = `
      varying vec4 vOcc; varying vec3 vObj;
      uniform vec3 uDeep, uScatter, uMottle; uniform float uOwnDeep, uShadow, uMottleK, uBump; uniform vec4 uRib, uFlame;
      float gAO; vec3 gBent;
      ${WAX_NOISE}
      // is this light blocked by the rest of the candle?
      float waxVis(vec3 l) { float c = sqrt(max(0.0, 1.0 - gAO)); return smoothstep(c - 0.5, c + 0.32, dot(gBent, l)); }
      vec3 waxWrap(float d) { vec3 w = clamp((vec3(d) + uScatter) / (1.0 + uScatter), 0.0, 1.0); return mix(w, w * w * (3.0 - 2.0 * w), 0.35); }
      // the fine ribs that run out along a petal
      float waxRib(vec3 p) {
        vec2 d = p.xz - uRib.xy; float a = atan(d.y, d.x), r = length(d); vec3 s = vec3(cos(a), sin(a), 0.0) * uRib.z;
        return (0.6 * n3(vec3(s.xy * 0.5 + 7.0, r * 1.6 + p.y)) + 0.4 * n3(vec3(s.xy * 1.1, r * 3.0))) * smoothstep(0.1, 0.35, r);
      }
      float waxHeight(vec3 p) {
        float px = length(fwidth(p)); // details finer than a pixel would only sparkle
        float h = (n3(p * 22.0) * smoothstep(0.02, 0.007, px) + 0.5 * n3(p * 51.0) * smoothstep(0.009, 0.003, px)) * 0.0024 * uBump;
        return uRib.w > 0.0 ? h + uRib.w * waxRib(p) * smoothstep(0.03, 0.008, px) : h;
      }
      ${sh.fragmentShader}`
      .replace('#include <lights_physical_pars_fragment>', lights)
      .replace('#include <color_fragment>', `#include <color_fragment>
        gAO = pow(clamp(vOcc.w * 1.04, 0.0, 1.0), 1.25);
        float cloud = n3(vObj * 5.0) * 0.6 + n3(vObj * 13.0) * 0.4;
        diffuseColor.rgb = mix(diffuseColor.rgb, uMottle * vColor, uMottleK * smoothstep(0.35, 0.75, cloud) * smoothstep(0.95, 0.35, gAO));
        diffuseColor.rgb = mix(mix(uDeep, diffuseColor.rgb * 0.42, uOwnDeep), diffuseColor.rgb, smoothstep(0.0, 0.62, gAO));
        if (uRib.w > 0.0) diffuseColor.rgb *= 0.86 + 0.24 * waxRib(vObj);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + 0.03 * (1.0 - uOwnDeep), smoothstep(0.62, 0.98, gAO));
        diffuseColor.rgb *= 0.965 + 0.07 * cloud;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + 0.16 * (n3(vObj * 34.0) - 0.5) * smoothstep(0.016, 0.005, length(fwidth(vObj))), 0.05, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float H = waxHeight(vObj);
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(H) * r1 + dFdy(H) * r2) * 2.4);
        }
        gBent = dot(vOcc.xyz, vOcc.xyz) > 0.01 ? normalize(vOcc.xyz) : normal;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uFlame.w > 0.0) totalEmissiveRadiance += (diffuseColor.rgb * 0.8 + vec3(0.2, 0.08, 0.03)) * vec3(1.0, 0.62, 0.3) * uFlame.w * exp(-length(vObj - uFlame.xyz) * 4.6);`)
      .replace('#include <aomap_fragment>', `
        {
          // light that bounced off coloured wax before it got here
          vec3 al = material.diffuseColor;
          vec3 a = 2.0404 * al - 0.3324, b = -4.7951 * al + 0.6417, c = 2.7552 * al + 0.6903;
          reflectedLight.indirectDiffuse *= max(vec3(gAO), ((gAO * a + b) * gAO + c) * gAO);
          reflectedLight.indirectSpecular *= mix(gAO * gAO, 1.0, 0.1) * (0.35 + 0.65 * gAO);
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= gAO * gAO;
          #endif
        }`);
  };
  m.customProgramCacheKey = () => 'noon-wax';
  return m;
}

/* ---------- Gel wax ----------
   Light enters, bends, is coloured by how far it travels inside, and catches the bubbles trapped there.
   The inside is followed ray by ray, so the bubbles sit at their own depth as the candle turns. */

function gelWax({ flame }) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0x160103, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.03, ior: 1.4, specularIntensity: 0.2, envMapIntensity: 0.78 });
  const u = { uFlame: { value: new THREE.Vector4(...flame, 0) } };
  m.userData.lit = (v) => { u.uFlame.value.w = v; };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = `varying vec3 vObj, vObjN, vObjCam;\n${sh.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vObj = position; vObjN = normal; vObjCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;');
    sh.fragmentShader = `
      varying vec3 vObj, vObjN, vObjCam; uniform vec4 uFlame; uniform mat4 modelMatrix;
      vec3 hash33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
      // how deep inside the gel a point is (below 0: outside)
      float inside(vec3 p) {
        float y = clamp(p.y, 0.0, 1.0), k = (y - 0.2) / 0.86;
        float r = 0.03 + (y > 0.4 ? 0.84 * sqrt(max(0.0, 1.0 - k * k * 0.62)) : mix(1.0, 0.82, smoothstep(0.03, 0.36, y)));
        return min(r - length(p.xz), min(p.y, 1.02 - p.y));
      }
      float bubbles(vec3 ro, vec3 rd, float scale, float size, float share, float far) {
        float glow = 0.0, t = 0.004;
        for (int i = 0; i < 7; i++) {
          vec3 c = floor((ro + rd * t) * scale), h = hash33(c + 11.0);
          if (h.x < share) {
            float rad = size * (0.45 + 0.75 * h.y) / scale;
            vec3 w = (c + 0.2 + 0.6 * hash33(c + 47.0)) / scale - ro;
            float b = dot(w, rd), d = length(w - rd * b) / rad;
            if (b > 0.0 && b < far && d < 1.0) {
              float rim = smoothstep(0.35, 0.95, d) * (1.0 - smoothstep(0.95, 1.0, d));
              float spark = smoothstep(0.55, 0.0, length((rd * b - w) / rad - vec3(-0.18, 0.39, 0.1)));
              glow += exp(-b * 5.5) * (0.55 * rim + 1.3 * spark + 0.14);
            }
          }
          t += 0.5 / scale;
        }
        return glow;
      }
      ${sh.fragmentShader}`
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 R = refract(normalize(vObj - vObjCam), normalize(vObjN), 1.0 / 1.42);
          float depth = 0.0, st = 0.045;
          vec3 p = vObj;
          for (int i = 0; i < 16; i++) {
            p += R * st;
            if (i > 1 && inside(p) < 0.0) { depth += st * 0.4; break; }
            depth += st;
            st *= 1.12;
          }
          vec3 behind = vec3(0.0);
          #ifdef ENVMAP_TYPE_CUBE_UV
            behind = textureCubeUV(envMap, normalize((modelMatrix * vec4(R, 0.0)).xyz), 0.32).rgb * 0.9 + textureCubeUV(envMap, vec3(0.0, 1.0, 0.0), 0.9).rgb * 0.16;
          #endif
          vec3 light = behind * 0.78 * exp(-vec3(1.15, 6.2, 5.2) * (depth + 0.07));
          light += vec3(0.068, 0.003, 0.004) * (1.0 - exp(-depth * 3.0)) + vec3(0.1, 0.022, 0.034) * exp(-depth * 6.0);
          float thin = smoothstep(0.16, 0.0, vObj.y);
          light += vec3(0.15, 0.085, 0.105) * thin;
          float share = mix(0.5, 0.95, smoothstep(0.55, 0.05, vObj.y));
          float b = bubbles(vObj, R, 46.0, 0.21, share * 0.62, 0.34) + 0.8 * bubbles(vObj + 3.7, R, 74.0, 0.24, share * 0.6, 0.2);
          light += mix(vec3(0.62, 0.26, 0.26), vec3(0.85, 0.62, 0.66), thin) * b * 0.17 * mix(0.45, 1.0, smoothstep(0.014, 0.005, length(fwidth(vObj))));
          light += vec3(1.0, 0.16, 0.06) * uFlame.w * exp(-length(vObj - uFlame.xyz) * 2.6) * 0.8;
          totalEmissiveRadiance += light;
        }`);
  };
  m.customProgramCacheKey = () => 'noon-gel';
  return m;
}

/* ---------- Clear glass: nothing but what it reflects, and an edge where it turns away ---------- */

function glass({ edge = 0.5, body = 0.035, shine = 1 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.04, transparent: true, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.2 * shine });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      float turn = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.6);
      float tint = ${body.toFixed(3)} + turn * ${edge.toFixed(3)};
      float a = clamp(tint + max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b)) * 0.85, 0.0, 0.96);
      gl_FragColor = vec4((vec3(0.46, 0.39, 0.33) * tint + totalSpecular) / max(a, 0.001), a);`);
  };
  m.customProgramCacheKey = () => `noon-glass-${edge}-${body}`;
  return m;
}

/* ---------- The candles ---------- */

const CREAM = { color: 0xe9e0ce, deep: 0xcbb084, scatter: [0.6, 0.52, 0.4], roughness: 0.6, clearcoat: 0.06, bump: 0.7, shadow: 0.6 };
const BERRY = { color: 0x820b1c, deep: 0x3c0410, scatter: [0.42, 0.12, 0.14], roughness: 0.46, clearcoat: 0.22 };
const RASPBERRY = { color: 0xb63545, deep: 0x7a1622, scatter: [0.5, 0.22, 0.22], roughness: 0.62, clearcoat: 0.05, bump: 0.9 };
const COTTON = { color: 0xd9d0c0, deep: 0x8f7d66, roughness: 0.8, clearcoat: 0, bump: 4 };
const PETALS = {
  peach: { color: 0xca875f, deep: 0x86462d, scatter: [0.5, 0.32, 0.22] },
  lavender: { color: 0x8a88c3, deep: 0x5557a6, scatter: [0.4, 0.38, 0.5] },
  red: { color: 0x8c3f3b, deep: 0x32110f, scatter: [0.36, 0.14, 0.12], mottled: { color: 0x5c4030, amount: 0.8 } }
};
const COL = { mango: 0xd2560c, yellow: 0xe39a14, matchaDark: 0x3f6e22, matchaPale: 0xa4c583, pink: 0xd27490, vanilla: 0xf0e2cd, matcha: 0x5b8c3c, lime: 0xc3da8c, crumb: 0xc83242 };

const mesh = (form, material) => new THREE.Mesh(typeof form === 'string' ? forms.get(form) : form, material);
const at = (o, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => {
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  o.scale.setScalar(s);
  return o;
};
const white = (geo) => geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));

// A candle: its parts, how tall it is, where its middle is, and where the flame sits (if it is lit)
function candle(parts, { height, mid = height / 2, flame, flameScale = 1 }) {
  const group = new THREE.Group();
  group.add(...parts);
  const lit = [];
  group.traverse((o) => { if (o.material && o.material.userData.lit) lit.push(o.material.userData.lit); });
  let anchor = null;
  if (flame) {
    anchor = new THREE.Object3D();
    anchor.position.set(...flame);
    group.add(anchor);
  }
  return { group, height, mid, anchor, flameScale, glow: (v) => lit.forEach((f) => f(v)) };
}

function smoothProfile(points, steps) {
  const pts = new THREE.SplineCurve(points).getPoints(steps);
  pts[0].copy(points[0]);
  pts[steps].copy(points[points.length - 1]);
  return pts;
}
// a turned form whose radius is adjusted point by point, with its seam welded
function turned(profile, segments, radius) {
  const geo = new THREE.LatheGeometry(profile, segments);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-6) continue;
    const k = radius(Math.atan2(z, x), pos.getY(i), r) / r;
    pos.setXYZ(i, x * k, pos.getY(i), z * k);
  }
  geo.computeVertexNormals();
  const n = geo.attributes.normal;
  const rows = profile.length;
  for (let j = 0; j < rows; j++) {
    const b = j + segments * rows;
    const v = V3(n.getX(j) + n.getX(b), n.getY(j) + n.getY(b), n.getZ(j) + n.getZ(b)).normalize();
    n.setXYZ(j, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
  white(geo);
  return geo;
}

const RIBS = 46;
const ribbed = (from, to) => (th, y, r) => {
  if (y < from || y > to) return r;
  const k = smooth(from, from + 0.06, y) * (1 - smooth(to - 0.03, to, y));
  return r * (1 + 0.02 * k * (Math.pow(Math.abs(Math.cos((RIBS * th) / 2)), 0.4) - 0.6));
};
let coupeGeo = null;
// Strawberry whipped coupe: ribbed coupe glass on a slim stem and domed foot, white wax, a piped
// rosette and two cone strawberries standing tip-up like ears
function strawberryCoupe() {
  const RIM = 1.86;
  coupeGeo = coupeGeo || {
    glass: turned(smoothProfile([
      V2(0, 0), V2(0.52, 0), V2(0.545, 0.015), V2(0.53, 0.035), V2(0.42, 0.055), V2(0.27, 0.085), V2(0.15, 0.13),
      V2(0.09, 0.19), V2(0.068, 0.27), V2(0.06, 0.4), V2(0.058, 0.6), V2(0.06, 0.78), V2(0.068, 0.88), V2(0.09, 0.94),
      V2(0.2, 0.975), V2(0.45, 0.995), V2(0.64, 1.025), V2(0.75, 1.07), V2(0.795, 1.14), V2(0.81, 1.28), V2(0.825, 1.5),
      V2(0.84, 1.72), V2(0.845, 1.85), V2(0.84, RIM)
    ], 110), RIBS * 6, ribbed(1, 1.83)),
    fill: turned(smoothProfile([V2(0, 1.01), V2(0.42, 1.02), V2(0.62, 1.045), V2(0.73, 1.09), V2(0.775, 1.16), V2(0.79, 1.3), V2(0.805, 1.52), V2(0.815, 1.72), V2(0.82, 1.82), V2(0, 1.83)], 64), RIBS * 6, ribbed(1.05, 1.82))
  };
  const flame = [0, RIM + 0.84, 0];
  return candle([
    mesh(coupeGeo.fill, wax({ ...CREAM, roughness: 0.42, flame })),
    mesh('coupeCream', wax({ ...CREAM, flame })),
    mesh('coupeBerries', wax({ ...BERRY, flame })),
    at(mesh('wickShort', wax(COTTON)), 0, RIM + 0.66, 0, 0, 0, 0, 0.7),
    mesh(coupeGeo.glass, glass({ edge: 0.72, body: 0.05 }))
  ], { height: RIM + 0.95, flame });
}

const JAR_H = 1.6;
// layers: [[from, colour], ...] by height (0–1), with optional drips into the layer below
function layeredWax(layers, drips) {
  const geo = forms.get('jar').clone();
  const stops = layers.map(([h, c]) => [h, new THREE.Color(c)]);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const th = Math.atan2(pos.getZ(i), pos.getX(i));
    let h = y / JAR_H;
    if (drips) h += drips(th, h);
    let k = 0;
    while (k < stops.length - 1 && stops[k + 1][0] <= h) k++;
    const next = stops[Math.min(k + 1, stops.length - 1)];
    c.copy(stops[k][1]).lerp(next[1], next === stops[k] ? 0 : smooth(next[0] - 0.025, next[0] + 0.015, h));
    c.multiplyScalar(0.96 + 0.04 * Math.sin(th * 13 + y * 31) * Math.sin(th * 7 - y * 17)); // poured, not painted
    c.toArray(col, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
// bubble glass with rows of round lobes, its rim standing just above the wax
function bubbleJar(layers, flame) {
  const shell = at(mesh('jar', glass({ edge: 0.2, body: 0.01, shine: 0.9 })), 0, 0, 0);
  shell.scale.set(1.025, 1.03, 1.025);
  return [
    mesh(layers, wax({ color: 0xffffff, scatter: [0.36, 0.3, 0.2], roughness: 0.34, clearcoat: 0.3, bump: 0.3, shadow: 0.6, flame })),
    shell,
    at(mesh(new THREE.TorusGeometry(0.572, 0.012, 8, 96), glass({ edge: 0.5, body: 0.12 })), 0, JAR_H * 1.03, 0, Math.PI / 2)
  ];
}

// Mango matcha jar: mango, yellow and matcha layers with matcha drips, a whipped top and mango cubes
let mangoLayers = null;
function mangoMatchaJar() {
  const drips = (th, h) => {
    if (h < 0.34 || h > 0.54) return 0;
    const d = 0.1 * Math.pow(Math.max(0, Math.sin(5 * th + 0.7)), 7) + 0.06 * Math.pow(Math.max(0, Math.sin(9 * th + 2.1)), 9);
    return d * smooth(0.34, 0.44, h);
  };
  mangoLayers = mangoLayers || layeredWax([[0, COL.mango], [0.22, COL.mango], [0.3, COL.yellow], [0.5, COL.matchaDark], [0.74, COL.matchaPale]], drips);
  const flame = [0, JAR_H + 0.43, 0];
  return candle([
    ...bubbleJar(mangoLayers, flame),
    mesh('mangoTop', wax({ color: COL.matchaPale, scatter: [0.4, 0.4, 0.25], roughness: 0.62, clearcoat: 0.05, flame })),
    mesh('mangoCubes', wax({ color: COL.mango, scatter: [0.5, 0.25, 0.1], roughness: 0.34, clearcoat: 0.4, flame })),
    at(mesh('wickShort', wax(COTTON)), 0, JAR_H + 0.22, 0, 0, 0, 0, 0.85)
  ], { height: JAR_H + 0.5, flame, flameScale: 0.9 });
}

// Strawberry matcha jar: pink, cream and matcha layers, a lime top with strawberry crumbs and a berry
let matchaLayers = null;
function strawberryMatchaJar() {
  matchaLayers = matchaLayers || layeredWax([[0, COL.pink], [0.24, COL.pink], [0.32, COL.vanilla], [0.47, COL.matcha], [0.76, COL.lime]]);
  const flame = [0.12, JAR_H + 0.34, 0];
  const crumbGeo = new THREE.DodecahedronGeometry(0.03, 0);
  white(crumbGeo);
  const crumbs = new THREE.InstancedMesh(crumbGeo, wax({ color: COL.crumb, roughness: 0.75, clearcoat: 0, bump: 2 }), 46);
  const m = new THREE.Object3D();
  for (let i = 0; i < 46; i++) {
    const r = 0.12 + 0.38 * Math.sqrt((i + 0.5) / 46);
    at(m, Math.cos(i * 2.39996) * r, JAR_H + 0.08 + 0.02 * Math.sin(i), Math.sin(i * 2.39996) * r, i, i * 1.7, i * 0.3);
    const s = 0.7 + ((i * 37) % 10) / 14;
    m.scale.set(s, s * 0.6, s);
    m.updateMatrix();
    crumbs.setMatrixAt(i, m.matrix);
  }
  return candle([
    ...bubbleJar(matchaLayers, flame),
    mesh('matchaTop', wax({ color: COL.lime, scatter: [0.42, 0.42, 0.25], roughness: 0.6, clearcoat: 0.05, flame })),
    crumbs,
    at(mesh('berry', wax(BERRY)), -0.1, JAR_H + 0.05, 0.05, 0.05, 0.3, 0.08, 0.4),
    at(mesh('wickShort', wax(COTTON)), 0.12, JAR_H + 0.08, 0)
  ], { height: JAR_H + 0.45, flame, flameScale: 0.85 });
}

function strawberryCandle() {
  const flame = [0, 1.1, 0];
  const c = candle([
    mesh('berry', wax({ ...BERRY, flame })),
    at(mesh('wickShort', wax(COTTON)), 0, 0.95, 0, 0, 0, 0, 0.62)
  ], { height: 1.12, flame, flameScale: 0.8 });
  return c;
}

// Jelly bundt: bubbled gel wax, a piped ring and plug of whipped wax, moulded raspberries and a tall wick
function jellyBundt() {
  const flame = [0.07, 2.12, 0];
  return candle([
    mesh('gel', gelWax({ flame: [0, 1.5, 0] })),
    mesh('jellyCream', wax({ ...CREAM, flame })),
    ...[[-0.4, 1.26, 0.2, 0.3, 0.2, 0.42, 0.74], [0.42, 1.24, 0.16, 0.2, -0.9, -0.5, 0.82], [0.02, 1.27, -0.42, -0.5, 2, -0.2, 0.76]].map(([x, y, z, rx, ry, rz, s]) => {
      const b = at(mesh('raspberry', wax({ ...RASPBERRY })), x, y, z, 0, 0, 0, s);
      b.rotation.set(rx, ry, rz, 'YXZ');
      return b;
    }),
    at(mesh('wickTall', wax({ ...COTTON, color: 0xe4ddd0, deep: 0xb8a78c, bump: 2 })), 0, 1.68, 0)
  ], { height: 2.2, flame });
}

// Moulded flowers, shown unlit as they are in the photos; they are seen from above
const flower = (form, tint, wick, ribs) => () => candle([
  mesh(form, wax({ ...PETALS[tint], ribs })),
  at(mesh('wickShort', wax(COTTON)), ...wick, 0, 0, -0.18)
], { height: 1.9, mid: 0.27 });
const heartPeony = (tint) => flower('heart', tint, [0.006, 0.34, 0]);
const roundPeony = (tint) => flower('peony', tint, [0.064, 0.38, 0.127], [0.0195, 0.12, 30, 0.0105]);

/* ---------- Light & environment ---------- */

function flameTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 178, 4, 64, 150, 120);
  grad.addColorStop(0, 'rgba(255,255,246,1)');
  grad.addColorStop(0.18, 'rgba(255,244,200,1)');
  grad.addColorStop(0.42, 'rgba(255,196,96,0.95)');
  grad.addColorStop(0.7, 'rgba(255,128,40,0.45)');
  grad.addColorStop(1, 'rgba(255,100,30,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(64, 8);
  g.bezierCurveTo(78, 70, 112, 120, 104, 180);
  g.bezierCurveTo(98, 228, 30, 228, 24, 180);
  g.bezierCurveTo(16, 120, 50, 70, 64, 8);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,214,150,0.55)');
  grad.addColorStop(0.35, 'rgba(255,170,90,0.18)');
  grad.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// A studio made of real light sources (far brighter than white), so glass, gel and wax get true highlights
function studio(renderer) {
  const room = new THREE.Scene();
  const walls = new THREE.BoxGeometry(20, 12, 20);
  const tones = [];
  for (let i = 0; i < walls.attributes.position.count; i++) {
    const v = lerp(0.2, 0.78, (walls.attributes.position.getY(i) + 6) / 12);
    tones.push(v * 1.02, v * 0.985, v * 0.94);
  }
  walls.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3));
  room.add(new THREE.Mesh(walls, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true })));
  // [place, size, strength, colour]: a softbox, a strip, an overhead, a warm light behind, a cool edge
  [
    [[-5.5, 5.2, 5], [5, 3.4], 5.2, 0xfffaf2],
    [[6.8, 2.6, 4.2], [1.3, 6], 3.4, 0xfff1e0],
    [[0.5, 5.7, -2], [8, 3], 2.4, 0xffffff],
    [[5, 1, -8], [5, 3], 2.2, 0xffe0bd],
    [[-7.5, 0.5, -4], [1, 6], 2.2, 0xf0f4ff]
  ].forEach(([pos, size, power, color]) => {
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    lamp.position.set(...pos);
    lamp.lookAt(0, 0, 0);
    room.add(lamp);
  });
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, 0.025).texture;
  pmrem.dispose();
  return env;
}

/* ---------- Scene ---------- */

// Most candles turn slowly. A heart only sways, so it always reads as a heart.
const turnOf = (it, t, i) => {
  if (it.sway) return reduceMotion ? 0 : Math.sin(t * 0.45 + i * 1.3) * it.sway;
  return (reduceMotion ? 0.6 : t * it.spin) + i * 1.3;
};
const flicker = (t, seed) => Math.sin(t * 9.1 + seed) * 0.5 + Math.sin(t * 15.7 + seed * 2) * 0.3 + Math.sin(t * 3.3 + seed) * 0.2;
const tmp = new THREE.Vector3();
const VIEW_H = 2 * 10 * Math.tan(THREE.MathUtils.degToRad(15)); // world units the camera sees top to bottom

// A lit, transparent stage on one canvas. Returns null where the browser can't draw 3D.
function createStage(canvas, configs, { exposure = 0.85 } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    return null;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;

  const scene = new THREE.Scene();
  scene.environment = studio(renderer);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  scene.add(new THREE.HemisphereLight(0xfffaf2, 0xb89a90, 0.35));
  const key = new THREE.DirectionalLight(0xfffaf4, 2.1);
  key.position.set(-3, 5, 3);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffd9b8, 0.7);
  rim.position.set(4, -1, -3);
  scene.add(rim);

  const flameTex = flameTexture();
  const haloTex = haloTexture();
  const rig = new THREE.Group();
  scene.add(rig);

  const items = configs.map((cfg) => {
    const obj = cfg.make();
    // centre vertically around the middle of the object
    const holder = new THREE.Group();
    obj.group.position.y = -obj.mid;
    holder.add(obj.group);
    rig.add(holder);
    let flame = null;
    let halo = null;
    let light = null;
    if (obj.anchor) {
      flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, blending: cfg.flameBlend || THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      light = new THREE.PointLight(0xffb066, 2, 3.2, 2);
      scene.add(flame, halo, light);
    }
    const box = new THREE.Box3().setFromObject(obj.group).getSize(new THREE.Vector3());
    obj.half = Math.max(box.x, box.z) / 2 / obj.height; // how far it reaches to each side, in its own heights
    const show = (on) => [holder, flame, halo, light].forEach((o) => { if (o) o.visible = on; });
    return { ...cfg, obj, holder, flame, halo, light, show, at: cfg.pos || [0, 0, 0] };
  });

  function size(w, h, dpr) {
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // flame, halo and light follow the wick
  function burn(it, i, t, intro) {
    it.holder.updateMatrixWorld();
    if (!it.flame) return;
    it.obj.anchor.getWorldPosition(tmp);
    const f = reduceMotion ? 0 : flicker(t, i * 3.7);
    const s = it.holder.scale.x * rig.scale.x * (it.obj.flameScale || 1);
    const sx = 0.22 * s * (1 + f * 0.05);
    const sy = 0.54 * s * (1 + f * 0.09);
    it.flame.position.set(tmp.x, tmp.y + sy * 0.32, tmp.z);
    it.flame.scale.set(sx, sy, 1);
    it.flame.material.opacity = intro * (0.9 + f * 0.1);
    it.halo.position.copy(it.flame.position);
    it.halo.scale.setScalar(1.15 * s * (1 + f * 0.04));
    it.halo.material.opacity = intro * (it.haloOpacity ?? 0.7);
    it.light.position.copy(it.flame.position);
    it.light.intensity = intro * (1.5 + f * 0.3) * s * s;
    it.obj.glow(intro * (0.85 + f * 0.12));
  }

  // materials are prepared before the first frame, so the page doesn't stutter when the candles appear
  const ready = () => (renderer.compileAsync ? renderer.compileAsync(scene, camera) : Promise.resolve());
  return { scene, camera, rig, items, size, burn, ready, render: () => renderer.render(scene, camera) };
}

// Runs the stage only while it is on screen, and plays the entrance the first time it is reached
function run(root, { resize, frame, onSeen }) {
  let running = false;
  let seen = false;
  let raf = 0;
  const loop = (now) => {
    if (!document.documentElement.classList.contains('motion-paused')) frame(now);
    if (running) raf = requestAnimationFrame(loop);
  };
  const io = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !seen) {
      seen = true;
      root.classList.add('is-in');
      if (onSeen) onSeen();
    }
    if (entry.isIntersecting && !running && !reduceMotion) {
      running = true;
      raf = requestAnimationFrame(loop);
    } else if (!entry.isIntersecting) {
      running = false;
      cancelAnimationFrame(raf);
    }
  });
  io.observe(root);
  resize();
  frame(performance.now());
  new ResizeObserver(() => { resize(); frame(performance.now()); }).observe(root);
  if (reduceMotion) window.addEventListener('scroll', () => requestAnimationFrame(frame), { passive: true });
}

const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
window.addEventListener('pointermove', (e) => {
  pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
}, { passive: true });

/* ---------- The footer: candles passing through the card's oval ---------- */

async function initWindow(root) {
  const back = root.querySelector('[data-c3-back]');
  const front = root.querySelector('[data-c3-front]');
  const card = root.querySelector('[data-c3-card]');
  // pos = centre of the object; tilt = lean on screen; lean = towards you; spin = turns per second (radians);
  // rise = how far it moves up while the footer scrolls by (the low ones stay below the cut);
  // m = the portrait (phone) placement, in world units
  const stage = createStage(back, [
    { make: strawberryCoupe, scale: 1.0, pos: [0.2, 0.36, 0], m: { scale: 0.66, pos: [0, 0.56, 0] }, tilt: -0.16, lean: 0.2, spin: 0.3, rise: 0.7, delay: 0, flameBlend: THREE.NormalBlending, haloOpacity: 0.3 },
    { make: jellyBundt, scale: 0.62, pos: [2.6, -1.38, -0.6], m: { scale: 0.36, pos: [0.68, -0.66, -0.2] }, tilt: 0.2, lean: 0.24, spin: -0.24, rise: 0.1, delay: 0.25 },
    { make: mangoMatchaJar, scale: 0.7, pos: [-2.45, -1.42, -0.8], m: { scale: 0.4, pos: [-0.7, -0.64, 0] }, tilt: -0.24, lean: 0.1, spin: 0.26, rise: 0.1, delay: 0.4 },
    { make: roundPeony('red'), scale: 0.56, pos: [-2.5, 1.62, 0.5], m: { scale: 0.34, pos: [-0.74, 1.56, 0.4] }, tilt: 0.14, lean: 1, spin: 0.16, rise: 0.9, delay: 0.5 },
    { make: heartPeony('lavender'), scale: 0.5, pos: [2.55, 1.6, 0.7], m: { scale: 0.31, pos: [0.76, 1.54, 0.5] }, tilt: -0.12, lean: 1.15, sway: 0.4, rise: 1.1, delay: 0.55 },
    { make: strawberryCandle, scale: 0.46, pos: [-3.5, -0.98, 0], m: null, tilt: -0.3, lean: 0.2, spin: 0.36, rise: 0.2, delay: 0.6 },
    { make: strawberryMatchaJar, scale: 0.36, pos: [3.6, -0.98, 0.2], m: null, tilt: 0.26, lean: 0.12, spin: -0.4, rise: 0.2, delay: 0.65 }
  ]);
  if (!stage) {
    root.classList.add('is-nogl', 'is-in');
    return;
  }
  const ctx2d = front.getContext('2d');
  const { rig, items } = stage;
  let dpr = 1;
  let cut = 0;
  function resize() {
    const W = root.clientWidth;
    const H = root.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    stage.size(W, H, dpr);
    front.width = Math.round(W * dpr);
    front.height = Math.round(H * dpr);
    const aspect = W / H;
    const portrait = aspect < 1;
    const fit = portrait ? 1 : clamp(aspect / 1.55, 0.5, 1);
    rig.scale.setScalar(fit);
    const spread = clamp(aspect / 0.46, 1, 1.5);
    items.forEach((it) => {
      const c = portrait ? it.m : it;
      it.show(!!c);
      if (!c) return;
      // on narrower screens everything shrinks and draws in, but keeps its height on the stage: the flowers
      // stay above the card's cut, and the others below it
      const low = W > 749 && c.pos[1] < 0 ? 0.28 : 0; // the card reaches further down on tablets than on phones
      it.at = portrait ? [c.pos[0] * spread, c.pos[1] - low, c.pos[2]] : [c.pos[0], c.pos[1] / fit, c.pos[2]];
      it.holder.scale.setScalar(c.scale);
    });
    const r = card.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    cut = r.top - rr.top + r.height * 0.49;
    root.style.setProperty('--fs-cut', cut + 'px');
  }
  let start = performance.now();
  function frame(now) {
    const t = (now - start) / 1000;
    const rect = root.getBoundingClientRect();
    const q = clamp(-rect.top / Math.max(1, rect.height));
    pointer.x += (pointer.tx - pointer.x) * 0.05;
    pointer.y += (pointer.ty - pointer.y) * 0.05;
    rig.rotation.y = pointer.x * 0.12;
    rig.rotation.x = pointer.y * 0.06;
    items.forEach((it, i) => {
      const intro = reduceMotion ? 1 : easeOut(clamp((t - 0.25 - it.delay) / 1.6));
      it.holder.position.set(it.at[0], it.at[1] + (1 - intro) * 3.2 + q * it.rise + Math.sin(t * 0.8 + i) * 0.06, it.at[2]);
      it.holder.rotation.set(it.lean, turnOf(it, t, i) + (1 - intro) * 1.4, it.tilt + q * 0.14 * (i % 2 ? -1 : 1));
      stage.burn(it, i, t, intro);
    });
    stage.render();
    // only the part above the cut is ever visible on the front canvas
    const ch = Math.min(front.height, Math.max(1, Math.round(cut * dpr)));
    ctx2d.clearRect(0, 0, front.width, ch);
    ctx2d.drawImage(back, 0, 0, front.width, ch, 0, 0, front.width, ch);
  }
  resize(); // decides which candles and lights are in use, which the materials depend on
  await stage.ready();
  run(root, { resize, frame, onSeen: () => { start = performance.now(); } });
}

/* ---------- The statement: candles floating beside a photo ---------- */

// Places are measured from the photo (data-c3-around): x runs 0–1 from the edge of the section to the
// photo, h is the candle's height as a share of the photo, y its centre (0 = photo's top, 1 = its foot).
// On narrow screens the candles hang over the photo's edges instead (m: x, y in photo widths/heights).
const FLOATERS = [
  { make: strawberryCoupe, side: -1, x: 0.6, y: 0.5, h: 0.8, m: { x: -0.06, y: 0.86, h: 0.52 }, tilt: 0.12, lean: 0.16, spin: 0.26, drift: 1, delay: 0.05 },
  { make: jellyBundt, side: 1, x: 0.44, y: 0.58, h: 0.62, m: { x: 1.04, y: 0.89, h: 0.385 }, tilt: -0.1, lean: 0.26, spin: -0.2, drift: 0.8, delay: 0.18 },
  { make: roundPeony('peach'), side: 1, x: 0.78, y: 0.08, h: 0.34, m: { x: 1.04, y: 0.13, h: 0.27 }, tilt: 0.12, lean: 0.92, spin: 0.14, drift: 1.6, delay: 0.32 },
  { make: heartPeony('lavender'), side: -1, x: 0.2, y: 0.1, h: 0.3, m: { x: -0.05, y: 0.12, h: 0.26 }, tilt: -0.1, lean: 1.15, sway: 0.45, drift: 1.8, delay: 0.4 },
  { make: strawberryMatchaJar, side: -1, x: 0.16, y: 0.96, h: 0.34, m: null, tilt: -0.24, lean: 0.12, spin: -0.3, drift: 1.4, delay: 0.42 },
  { make: mangoMatchaJar, side: 1, x: 0.83, y: 1.0, h: 0.33, m: null, tilt: 0.2, lean: 0.14, spin: 0.26, drift: 1.3, delay: 0.5 }
];

// The photo grid's headline. x and y are shares of the canvas, w the candle's size as a share of its width.
const FIELD = [
  { make: roundPeony('red'), x: 0.13, y: 0.76, w: 0.185, m: { x: 0.2, y: 0.81, w: 0.28 }, tilt: 0.16, lean: 0.92, spin: 0.13, drift: 1, delay: 0.05 },
  { make: heartPeony('peach'), x: 0.87, y: 0.75, w: 0.17, m: { x: 0.79, y: 0.805, w: 0.27 }, tilt: -0.14, lean: 1.15, sway: 0.4, drift: 1.2, delay: 0.15 },
  { make: heartPeony('lavender'), x: 0.145, y: 0.13, w: 0.115, m: { x: 0.13, y: 0.075, w: 0.17 }, tilt: 0.2, lean: 1.15, sway: 0.5, drift: 1.2, delay: 0.3 },
  { make: roundPeony('lavender'), x: 0.86, y: 0.13, w: 0.125, m: { x: 0.87, y: 0.075, w: 0.17 }, tilt: -0.2, lean: 0.95, spin: -0.15, drift: 1.2, delay: 0.38 },
  { make: strawberryCandle, x: 0.345, y: 0.575, w: 0.058, m: { x: 0.495, y: 0.82, w: 0.11 }, tilt: -0.24, lean: 0.2, spin: 0.3, drift: 1.8, delay: 0.45 },
  { make: strawberryCandle, x: 0.655, y: 0.58, w: 0.048, m: null, tilt: 0.3, lean: 0.16, spin: -0.34, drift: 2, delay: 0.5 }
];

// Candles on one see-through canvas: "float" hangs them round a photo, "field" spreads them over the canvas
async function initFloat(root, list) {
  const canvas = root.querySelector('[data-c3-float]');
  const around = root.querySelector('[data-c3-around]');
  const field = list === FIELD;
  if (!canvas || (!around && !field)) return;
  // on a pale background the flame is drawn as it is; on a dark one it adds its light, as a real one does
  const dark = root.classList.contains('bigs--dark');
  const stage = createStage(canvas, list.map((f) => ({ ...f, flameBlend: dark ? THREE.AdditiveBlending : THREE.NormalBlending, haloOpacity: dark ? 0.85 : 0.35 })));
  if (!stage) {
    root.classList.add('is-nogl');
    return;
  }
  const { rig, items } = stage;
  let unit = 1; // world units per CSS pixel
  let H = 1;
  let amp = 1;
  function resize() {
    const W = canvas.clientWidth;
    H = canvas.clientHeight;
    // a tall section at full sharpness would be too many pixels
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(4200000 / (W * H)));
    stage.size(W, H, dpr);
    unit = VIEW_H / H;
    const narrow = window.matchMedia('(max-width: 989px)').matches; // as in home-sky.css
    const r = canvas.getBoundingClientRect();
    const p = (around || canvas).getBoundingClientRect();
    const left = p.left - r.left;
    const top = p.top - r.top;
    amp = field ? (narrow ? 0.3 : 0.7) : clamp(p.height / 560, 0.45, 1);
    items.forEach((it) => {
      const c = narrow ? it.m : it;
      it.show(!!c);
      if (!c) return;
      if (field) {
        it.at = [(c.x - 0.5) * W * unit, (0.5 - c.y) * H * unit, 0];
        it.holder.scale.setScalar((c.w * W * unit) / it.obj.height);
        return;
      }
      const zone = it.side < 0 ? left : W - left - p.width;
      let px = p.height * c.h;
      let x;
      if (narrow) {
        x = left + c.x * p.width;
      } else {
        px = Math.min(px, zone * 1.05 * (c.h / 0.86) + zone * 0.08);
        x = it.side < 0 ? zone * c.x : left + p.width + zone * c.x;
        x = clamp(x, px * it.obj.half + 14, W - px * it.obj.half - 14); // whole candles, clear of the screen's edge
      }
      it.at = [(x - W / 2) * unit, (H / 2 - (top + c.y * p.height)) * unit, 0];
      it.holder.scale.setScalar((px * unit) / it.obj.height);
    });
  }
  let start = performance.now();
  function frame(now) {
    const t = (now - start) / 1000;
    const rect = root.getBoundingClientRect();
    // -1 as the section comes up from below, 1 as it leaves at the top
    const p = clamp((window.innerHeight / 2 - (rect.top + rect.height / 2)) / ((window.innerHeight + rect.height) / 2), -1, 1);
    pointer.x += (pointer.tx - pointer.x) * 0.05;
    pointer.y += (pointer.ty - pointer.y) * 0.05;
    items.forEach((it, i) => {
      const intro = reduceMotion ? 1 : easeOut(clamp((t - it.delay) / 1.7));
      const bob = reduceMotion ? 0 : Math.sin(t * 0.7 + i * 1.9) * 12 * amp;
      const sway = reduceMotion ? 0 : Math.sin(t * 0.43 + i * 2.6) * 7 * amp;
      const rise = reduceMotion ? 0 : p * 34 * amp * it.drift;
      const look = pointer.x * 10 * amp * it.drift;
      it.holder.position.set(it.at[0] + (sway + look) * unit, it.at[1] + (bob + rise - (1 - intro) * 260 * amp) * unit, it.at[2]);
      it.holder.rotation.set(
        it.lean + pointer.y * 0.08,
        turnOf(it, t, i) + (1 - intro) * 1.6,
        it.tilt + (reduceMotion ? 0 : Math.sin(t * 0.5 + i) * 0.05)
      );
      // the object grows in as it rises
      stage.burn(it, i, t, intro);
    });
    canvas.style.opacity = reduceMotion ? 1 : clamp(t / 0.5);
    stage.render();
  }
  resize(); // decides which candles and lights are in use, which the materials depend on
  await stage.ready();
  run(root, { resize, frame, onSeen: () => { start = performance.now(); } });
}

// build the models only once the section is about a screen away
const near = new IntersectionObserver((entries) => entries.forEach((en) => {
  if (!en.isIntersecting) return;
  near.unobserve(en.target);
  if (en.target.__c3) return;
  en.target.__c3 = true;
  const { candles: kind, shapes } = en.target.dataset;
  loadForms(shapes)
    .then(() => (kind === 'window' ? initWindow(en.target) : initFloat(en.target, kind === 'field' ? FIELD : FLOATERS)))
    .catch(() => en.target.classList.add('is-nogl', 'is-in'));
}), { rootMargin: '120% 0px' });
const watch = (root) => root.querySelectorAll('[data-candles]').forEach((el) => near.observe(el));
watch(document);
document.addEventListener('shopify:section:load', (e) => watch(e.target));

// for the model checker page
export { strawberryCoupe, mangoMatchaJar, strawberryMatchaJar, strawberryCandle, jellyBundt, heartPeony, roundPeony, studio, loadForms };
