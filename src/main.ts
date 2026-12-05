import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Board, D, H, HS, idx, W } from './game';
import { buildScript, Color, type Step } from './script';

const params = new URLSearchParams(location.search);
const INTERVAL = Number(params.get('interval') ?? 5);
const SPEED = Number(params.get('speed') ?? 1);
const START = Number(params.get('start') ?? 0);
/** Shared wall-clock start (ms) so separately opened windows play the run in lockstep. */
const EPOCH = params.has('epoch') ? Number(params.get('epoch')) : null;
const VIEW = params.get('view'); // front | right | back | left; all four side by side when absent
if (params.has('clean')) document.body.classList.add('clean');

let seed = Number(params.get('seed') ?? 2612) >>> 0;
/** Seeded so a render of the run is identical every time. */
function rand() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const GRAVITY = 7.5; // cells / s^2
const SPAWN_Y = H + 6;
const CELL = 0.95;

// ---------- renderer & scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

scene.background = canvasTexture(4, 256, (g) => {
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#12162b');
  grad.addColorStop(0.55, '#1d2444');
  grad.addColorStop(1, '#232d4a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
});

// Depth cue for the flat views: the back of the well softens into twilight.
const DIST = 30;
scene.fog = new THREE.Fog('#1c2442', DIST - D / 2 - 0.5, DIST + D / 2 + 22);

scene.add(new THREE.HemisphereLight('#fff7eb', '#4c3654', 1.35));
const key = new THREE.DirectionalLight('#fff0da', 1.85);
key.position.set(8, 19, 11);
key.target.position.set(0, 4, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 60 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.035;
key.shadow.radius = 5;
scene.add(key, key.target);

const fill = new THREE.DirectionalLight('#d8e6ff', 0.55);
fill.position.set(-10, 8, -9);
scene.add(fill);

// ---------- cameras (orthographic, no perspective) ----------
/** Visible height: the 10×10 face plus a hairline margin. */
const FRAME = H + 0.3;
const CY = H / 2;
/** The four faces of the LED cube, each looking straight in at the well. */
const SIDES = [
  { name: 'front', dir: [0, 1] },
  { name: 'right', dir: [1, 0] },
  { name: 'back', dir: [0, -1] },
  { name: 'left', dir: [-1, 0] },
].map(({ name, dir: [dx, dz] }, i) => {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
  cam.position.set(dx * DIST, CY, dz * DIST);
  cam.lookAt(0, CY, 0);
  cam.layers.enable(i + 1);
  return { name, cam, dx, dz, layer: i + 1 };
});

// ---------- materials (custom Three.js plush / velvet fleece shader) ----------
const candy = canvasTexture(128, 128, (g) => {
  g.fillStyle = '#fff5ea';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#e8485c';
  g.lineWidth = 20;
  for (let i = -128; i < 256; i += 48) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 128, 128);
    g.stroke();
  }
});
candy.wrapS = candy.wrapT = THREE.RepeatWrapping;

function plushMaterial(
  color: string,
  fuzzHex: string,
  extra: THREE.MeshPhysicalMaterialParameters = {},
) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.94,
    metalness: 0,
    clearcoat: 0,
    sheen: 1,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color(fuzzHex),
    ...extra,
  });
  const fuzzColor = new THREE.Color(fuzzHex);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFuzzColor = { value: fuzzColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlushPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlushPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFuzzColor;
        varying vec3 vPlushPos;
        float plushHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float plushNoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(plushHash(i + vec3(0,0,0)), plushHash(i + vec3(1,0,0)), f.x),
                mix(plushHash(i + vec3(0,1,0)), plushHash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(plushHash(i + vec3(0,0,1)), plushHash(i + vec3(1,0,1)), f.x),
                mix(plushHash(i + vec3(0,1,1)), plushHash(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // Procedural fleece nap + downy Fresnel rim fuzz + cozy subsurface wrap lift.
        float nap = plushNoise(vPlushPos * 34.0) * 0.65 + plushNoise(vPlushPos * 78.0) * 0.35;
        float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.1);
        float microFuzz = (nap - 0.5) * 0.095;
        gl_FragColor.rgb *= (1.0 + microFuzz);
        gl_FragColor.rgb += uFuzzColor * rim * (0.28 + 0.16 * nap);
        gl_FragColor.rgb += diffuseColor.rgb * 0.08;
        #include <dithering_fragment>
        `,
      );
  };
  mat.customProgramCacheKey = () => `plush-v1-${fuzzHex}`;
  return mat;
}

const MATERIALS: THREE.MeshPhysicalMaterial[] = [];
MATERIALS[Color.Red] = plushMaterial('#e84558', '#ffb3bd');
MATERIALS[Color.Gold] = plushMaterial('#f5bf56', '#fff0c4', { roughness: 0.78 });
MATERIALS[Color.Green] = plushMaterial('#38a875', '#a8f0c8');
MATERIALS[Color.Candy] = plushMaterial('#ffffff', '#ffe5e9', { map: candy });
MATERIALS[Color.Ice] = plushMaterial('#8bcce8', '#e3f7ff');
MATERIALS[Color.Berry] = plushMaterial('#d96890', '#ffc4da');
MATERIALS[Color.Cream] = plushMaterial('#fff3e4', '#ffffff');
MATERIALS[Color.Pine] = plushMaterial('#2b7d6d', '#96e0cf');

// ---------- set dressing ----------
const floor = new THREE.Mesh(
  new RoundedBoxGeometry(W + 0.9, 0.7, D + 0.9, 4, 0.3),
  new THREE.MeshPhysicalMaterial({ color: '#f3f1f7', roughness: 0.94, sheen: 1, sheenColor: new THREE.Color('#ffffff') }),
);
floor.position.y = -0.35;
floor.receiveShadow = true;
scene.add(floor);

const frame = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D)),
  new THREE.LineBasicMaterial({ color: '#ffe5b4', transparent: true, opacity: 0.18 }),
);
frame.position.y = H / 2;
scene.add(frame);

/** Faint grid on the far wall of each face, seen only by that face's camera. */
for (const { dx, dz, layer } of SIDES) {
  const pts: number[] = [];
  const wall = (u: number, y: number) =>
    dz ? [u, y, -dz * D / 2] : [-dx * W / 2, y, u];
  for (let i = 0; i <= W; i++) pts.push(...wall(i - W / 2, 0), ...wall(i - W / 2, H));
  for (let y = 0; y <= H; y++) pts.push(...wall(-W / 2, y), ...wall(W / 2, y));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#b8cff0', transparent: true, opacity: 0.05 }));
  grid.layers.set(layer);
  scene.add(grid);
}

const dot = canvasTexture(64, 64, (g) => {
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
});

// ---------- particles: snow + sparkles ----------
interface Snow { points: THREE.Points; speed: Float32Array; phase: Float32Array; scale: number }
function makeSnow(count: number, scale: number, opacity: number): Snow {
  const pos = new Float32Array(count * 3);
  const speed = new Float32Array(count);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rand() - 0.5) * 24;
    pos[i * 3 + 1] = rand() * 20 - 2;
    pos[i * 3 + 2] = (rand() - 0.5) * 24;
    speed[i] = 0.4 + rand() * 0.6;
    phase[i] = rand() * 100;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(
    g,
    new THREE.PointsMaterial({ map: dot, color: '#ffffff', transparent: true, opacity, depthWrite: false }),
  );
  scene.add(points);
  return { points, speed, phase, scale };
}
const snows = [makeSnow(700, 1, 0.75), makeSnow(260, 1.9, 0.9)];

const SPARKS = 900;
const spark = {
  pos: new Float32Array(SPARKS * 3),
  col: new Float32Array(SPARKS * 3),
  vel: new Float32Array(SPARKS * 3),
  life: new Float32Array(SPARKS),
  base: new Float32Array(SPARKS * 3),
  next: 0,
};
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(spark.pos, 3));
sparkGeo.setAttribute('color', new THREE.BufferAttribute(spark.col, 3));
const sparkMat = new THREE.PointsMaterial({
  map: dot,
  vertexColors: true,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  fog: false,
});
scene.add(new THREE.Points(sparkGeo, sparkMat));
const SPARK_COLORS = ['#ffd166', '#fff3d6', '#ff5a6e', '#8ff0b0'].map((c) => new THREE.Color(c));

function burst(x: number, y: number, z: number, count: number, spread: number) {
  for (let n = 0; n < count; n++) {
    const i = spark.next++ % SPARKS;
    const a = rand() * Math.PI * 2;
    const v = 1.5 + rand() * 3;
    spark.pos.set([x + (rand() - 0.5) * spread, y, z + (rand() - 0.5) * spread], i * 3);
    spark.vel.set([Math.cos(a) * v, 1.5 + rand() * 3.5, Math.sin(a) * v], i * 3);
    const c = SPARK_COLORS[n % SPARK_COLORS.length];
    spark.base.set([c.r, c.g, c.b], i * 3);
    spark.life[i] = 0.8 + rand() * 0.9;
  }
}

// ---------- cushions ----------
type Vec3 = [number, number, number];
interface Spring { t0: number; amp: number; delay: number; sink: number }
/** One connected cushion: a piece, or what is left of it after a plane clear. */
interface Blob {
  mesh: THREE.Mesh;
  color: number;
  cells: Vec3[];
  phase: number;
  springs: Spring[];
  fall?: { drop: number; t0: number; dur: number };
  pop?: { t0: number };
}

const R = 0.34;
const geometryCache = new Map<string, THREE.BufferGeometry>();

/** Builds one plump, marshmallow-like pillow cell with domed faces and softly rounded corners. */
function makePillowCell(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 14, 14, 14);
  const pos = g.attributes.position;
  const n = 3.0; // superellipsoid exponent: plump squircle cushion
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i) * 2;
    const uy = pos.getY(i) * 2;
    const uz = pos.getZ(i) * 2;
    const r = Math.pow(Math.abs(ux) ** n + Math.abs(uy) ** n + Math.abs(uz) ** n, 1 / n);
    const s = (CELL * 0.525) / Math.max(r, 1e-5);
    // Gentle outward puff on the middle of each face so it never reads as a flat box.
    const puff = 1 + 0.055 * (1 - ux * ux * 0.5) * (1 - uy * uy * 0.5) * (1 - uz * uz * 0.5);
    pos.setXYZ(i, ux * s * puff, uy * s * puff, uz * s * puff);
  }
  g.computeVertexNormals();
  return g.toNonIndexed();
}

const basePillow = makePillowCell();

/**
 * Fuses the cells of a 3D piece into one connected plush cushion: plump pillow lobes per cell
 * joined by slightly pinched soft bridges so seams read like stitched stuffed-toy compartments.
 */
function blobGeometry(cells: Vec3[]) {
  const mx = Math.min(...cells.map((c) => c[0]));
  const my = Math.min(...cells.map((c) => c[1]));
  const mz = Math.min(...cells.map((c) => c[2]));
  const rel = cells.map(([x, y, z]) => [x - mx, y - my, z - mz] as Vec3);
  const key = rel.map((c) => c.join(',')).sort().join(';');
  let geo = geometryCache.get(key);
  if (geo) return geo;
  const has = new Set(rel.map((c) => c.join(',')));
  const at = (c: Vec3, o: Vec3) => has.has(`${c[0] + o[0]},${c[1] + o[1]},${c[2] + o[2]}`);
  const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const parts: THREE.BufferGeometry[] = [];
  for (const c of rel) {
    parts.push(basePillow.clone().translate(c[0] + 0.5, c[1] + 0.5, c[2] + 0.5));
    axes.forEach((a, i) => {
      if (!at(c, a)) return;
      const size: Vec3 = [0.76, 0.76, 0.76];
      size[i] = 0.88;
      const bridge = new RoundedBoxGeometry(...size, 5, R * 0.85)
        .translate(c[0] + a[0] / 2 + 0.5, c[1] + a[1] / 2 + 0.5, c[2] + a[2] / 2 + 0.5);
      parts.push(bridge);
    });
  }
  const ex = Math.max(...rel.map((c) => c[0])) + 1;
  const ez = Math.max(...rel.map((c) => c[2])) + 1;
  geo = mergeGeometries(parts)!.translate(-ex / 2, 0, -ez / 2);
  parts.forEach((g) => g.dispose());
  geometryCache.set(key, geo);
  return geo;
}

const board = new Board();
let blobs: Blob[] = [];
let grid: (Blob | null)[] = [];
const popping: Blob[] = [];

function rebuildGrid() {
  grid = new Array(W * HS * D).fill(null);
  for (const b of blobs) for (const [x, y, z] of b.cells) grid[idx(x, y, z)] = b;
}

function newBlob(color: number, cells: Vec3[], phase = rand() * 6.28, springs: Spring[] = []): Blob {
  const mesh = new THREE.Mesh(blobGeometry(cells), MATERIALS[color]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  const b: Blob = { mesh, color, cells, phase, springs: springs.slice() };
  placeBlob(b, 0);
  return b;
}

function placeBlob(b: Blob, yOffset: number) {
  const mx = Math.min(...b.cells.map((c) => c[0]));
  const my = Math.min(...b.cells.map((c) => c[1]));
  const mz = Math.min(...b.cells.map((c) => c[2]));
  const ex = Math.max(...b.cells.map((c) => c[0])) + 1 - mx;
  const ez = Math.max(...b.cells.map((c) => c[2])) + 1 - mz;
  b.mesh.position.set(mx + ex / 2 - W / 2, my + yOffset, mz + ez / 2 - D / 2);
}

/** Damped spring: starts by compressing, overshoots once or twice, settles. */
function springValue(s: Spring, t: number) {
  const e = t - s.t0 - s.delay;
  if (e <= 0) return 0;
  return -s.amp * Math.exp(-4.2 * e) * Math.sin(11 * e);
}

function updateBlob(b: Blob, t: number) {
  let offset = 0;
  if (b.fall) {
    const e = (t - b.fall.t0) / b.fall.dur;
    if (e >= 1) {
      b.fall = undefined;
      b.springs.push({ t0: t, amp: 0.2, delay: 0, sink: 0.45 });
    } else if (e > 0) offset = b.fall.drop * (1 - e * e);
    else offset = b.fall.drop;
  }
  let d = 0;
  let sink = 0;
  b.springs = b.springs.filter((s) => t - s.t0 - s.delay < 2);
  for (const s of b.springs) {
    const v = springValue(s, t);
    d += v;
    sink += v * s.sink;
  }
  const breathe = 1 + 0.012 * Math.sin(t * 1.6 + b.phase);
  let sy = (1 + d) * breathe;
  let sxz = (1 - d * 0.5) * breathe;
  if (b.pop && t >= b.pop.t0) {
    const e = (t - b.pop.t0) / 0.7;
    const s = e < 0.3 ? 1 + 0.3 * Math.sin((e / 0.3) * Math.PI * 0.5) : 1.3 * Math.max(0, 1 - (e - 0.3) / 0.7) ** 2;
    sy = sxz = Math.max(0, s);
    (b.mesh.material as THREE.MeshPhysicalMaterial).emissiveIntensity = Math.max(0, 1 - Math.abs(e - 0.3) * 2) * 1.6;
  }
  placeBlob(b, offset + sink);
  b.mesh.scale.set(sxz, sy, sxz);
}

function popBlob(b: Blob, t: number, delay = 0) {
  const m = (b.mesh.material as THREE.MeshPhysicalMaterial).clone();
  m.emissive.set('#fff1c9');
  m.emissiveIntensity = 0;
  b.mesh.material = m;
  b.pop = { t0: t + delay };
  popping.push(b);
}

function components(cells: Vec3[]): Vec3[][] {
  const left = new Map(cells.map((c) => [c.join(','), c]));
  const out: Vec3[][] = [];
  for (const start of cells) {
    if (!left.delete(start.join(','))) continue;
    const comp = [start];
    for (let i = 0; i < comp.length; i++)
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const k = `${comp[i][0] + dx},${comp[i][1] + dy},${comp[i][2] + dz}`;
        const n = left.get(k);
        if (n) {
          left.delete(k);
          comp.push(n);
        }
      }
    out.push(comp);
  }
  return out;
}

/** Removes full planes: their cells pop, cut pieces split, and everything above drops. */
function clearPlanes(full: number[], t: number | null) {
  const tClear = (t ?? 0) + 0.45;
  const next: Blob[] = [];
  for (const b of blobs) {
    const cut = b.cells.filter((c) => full.includes(c[1]));
    let parts = [b];
    if (cut.length) {
      scene.remove(b.mesh);
      if (t !== null)
        for (const c of cut) popBlob(newBlob(b.color, [c], b.phase, b.springs), tClear, Math.hypot(c[0] - 4.5, c[2] - 4.5) * 0.03);
      parts = components(b.cells.filter((c) => !full.includes(c[1]))).map((cells) =>
        newBlob(b.color, cells, b.phase, b.springs),
      );
    }
    for (const p of parts) {
      const drop = full.filter((y) => y < p.cells[0][1]).length;
      if (drop) {
        p.cells = p.cells.map(([x, y, z]) => [x, y - drop, z]);
        if (t !== null) p.fall = { drop, t0: tClear + 0.55, dur: Math.sqrt((2 * drop) / GRAVITY) };
      }
      next.push(p);
    }
  }
  blobs = next;
  rebuildGrid();
  board.removePlanes(full);
}

// ---------- the run ----------
const script = buildScript();
type Phase = 'play' | 'over';
let phase: Phase = 'play';
let stepIndex = 0;
let nextSpawn = 0.6;
let overAt = 0;

interface Falling { step: Step; blob: Blob; t0: number; v0: number }
/** In spawn order; pieces land in that order so plane clears match the script. */
const falling: Falling[] = [];

const stepCells = (s: Step) => s.shape.map(([cx, cy, cz]) => [s.x + cx, s.y + cy, s.z + cz] as Vec3);

function spawn(t: number) {
  const step = script[stepIndex++];
  const blob = newBlob(step.color, stepCells(step));
  placeBlob(blob, SPAWN_Y - step.y);
  falling.push({ step, blob, t0: t, v0: 0.6 });
}

function updateFalling(t: number) {
  for (const f of [...falling]) {
    const { step, blob, t0, v0 } = f;
    const e = t - t0;
    const drop = v0 * e + 0.5 * GRAVITY * e * e;
    const y = Math.max(step.y, SPAWN_Y - drop);
    placeBlob(blob, y - step.y);
    if (y <= step.y && f === falling[0]) {
      // Exact touchdown time, so every window lands on the same instant whatever its frame rate.
      const hit = (-v0 + Math.sqrt(v0 * v0 + 2 * GRAVITY * (SPAWN_Y - step.y))) / GRAVITY;
      land(t0 + hit, v0 + GRAVITY * hit);
    }
  }
}

function land(t: number, speed: number) {
  const { step, blob } = falling.shift()!;
  const amp = Math.min(0.3, 0.08 + speed * 0.016);
  board.place(step.shape, step.x, step.y, step.z, step.color);
  // The impact travels down into the cushions underneath and fades with depth.
  const hit = new Map<Blob, number>();
  for (const [x, y, z] of blob.cells)
    for (let yy = y - 1, depth = 1; yy >= 0; yy--) {
      const below = grid[idx(x, yy, z)];
      if (!below) break;
      if (below === blob) continue;
      if (!hit.has(below) || hit.get(below)! > depth) hit.set(below, depth);
      if (yy > 0 && grid[idx(x, yy - 1, z)] !== below) depth++;
    }
  for (const [b, depth] of hit) b.springs.push({ t0: t, amp: amp * 0.65 ** depth, delay: depth * 0.04, sink: 0.4 });
  blob.springs.push({ t0: t, amp, delay: 0, sink: 0.6 });
  blobs.push(blob);
  rebuildGrid();

  const full = board.fullPlanes();
  if (full.length) {
    for (const y of full) burst(0, y + 0.5, 0, 260, 10);
    clearPlanes(full, t);
  }

  if (Math.max(...board.heights()) > H) {
    phase = 'over';
    overAt = t + 4;
  }
}

function restart(t: number) {
  for (const b of blobs) popBlob(b, t, (HS - Math.max(...b.cells.map((c) => c[1]))) * 0.12 + rand() * 0.25);
  for (let y = 0; y < H + 2; y += 2) burst(0, y, 0, 70, 9);
  blobs = [];
  rebuildGrid();
  board.clear();
  stepIndex = 0;
  phase = 'play';
  nextSpawn = t + 3.5;
}

function reset(t: number) {
  for (const f of falling.splice(0)) scene.remove(f.blob.mesh);
  restart(t);
}

/** Jumps ahead in the run by placing the first steps instantly. */
function skipTo(n: number) {
  rebuildGrid();
  for (stepIndex = 0; stepIndex < Math.min(n, script.length - 1); stepIndex++) {
    const step = script[stepIndex];
    board.place(step.shape, step.x, step.y, step.z, step.color);
    blobs.push(newBlob(step.color, stepCells(step)));
    const full = board.fullPlanes();
    if (full.length) clearPlanes(full, null);
  }
  rebuildGrid();
}
skipTo(START);

// ---------- loop ----------
interface View { cam: THREE.OrthographicCamera; name: string; x: number; y: number; w: number; h: number }
let views: View[] = [];
const hud = document.getElementById('hud')!;

function layout() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h);
  hud.querySelectorAll('.label').forEach((l) => l.remove());
  const single = SIDES.find((side) => side.name === VIEW);
  if (single) {
    // Always a square, so the well touches the edges; a non-square window gets plain bars.
    const s = Math.min(w, h);
    views = [{ cam: single.cam, name: single.name, x: (w - s) / 2, y: (h - s) / 2, w: s, h: s }];
  }
  else {
    const s = Math.min(w / SIDES.length, h);
    const x0 = (w - SIDES.length * s) / 2;
    const y0 = (h - s) / 2;
    views = SIDES.map((side, i) => ({ cam: side.cam, name: side.name, x: x0 + i * s, y: y0, w: s, h: s }));
  }
  for (const v of views) {
    const a = v.w / v.h;
    const half = FRAME / 2;
    Object.assign(v.cam, { left: -half * Math.max(1, a), right: half * Math.max(1, a), top: half / Math.min(1, a), bottom: -half / Math.min(1, a) });
    v.cam.updateProjectionMatrix();
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = v.name;
    label.style.left = `${v.x}px`;
    label.style.top = `${h - v.y - v.h}px`;
    hud.appendChild(label);
  }
  const px = Math.min(...views.map((v) => Math.min(v.w, v.h))) * renderer.getPixelRatio();
  for (const s of snows) (s.points.material as THREE.PointsMaterial).size = (px / 260) * s.scale;
  sparkMat.size = px / 150;
}
addEventListener('resize', layout);
layout();

let paused = false;
addEventListener('keydown', (e) => {
  if (e.key === ' ' && EPOCH === null) paused = !paused;
  else if ((e.key === 'r' || e.key === 'R') && EPOCH === null) reset(gameTime);
  else if (e.key === 'f' || e.key === 'F') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  } else if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('clean');
});

const clock = new THREE.Clock();
let gameTime = 0;

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (EPOCH !== null) gameTime = Math.max(0, ((Date.now() - EPOCH) / 1000) * SPEED);
  else if (!paused) gameTime += dt * SPEED;
  const t = gameTime;

  if (!paused) {
    while (phase === 'play' && t >= nextSpawn && stepIndex < script.length) {
      spawn(nextSpawn);
      nextSpawn += INTERVAL;
    }
    updateFalling(t);
    if (phase === 'over' && t >= overAt) restart(overAt);

    for (const b of blobs) updateBlob(b, t);
    for (let i = popping.length - 1; i >= 0; i--) {
      const b = popping[i];
      updateBlob(b, t);
      if (t - b.pop!.t0 > 0.7) {
        scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        popping.splice(i, 1);
      }
    }

    for (const s of snows) {
      const p = s.points.geometry.attributes.position as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      for (let i = 0; i < s.speed.length; i++) {
        a[i * 3 + 1] -= s.speed[i] * dt * SPEED;
        a[i * 3] += Math.sin(t * 0.7 + s.phase[i]) * 0.004;
        if (a[i * 3 + 1] < -1.5) a[i * 3 + 1] += 21;
      }
      p.needsUpdate = true;
    }

    for (let i = 0; i < SPARKS; i++) {
      if (spark.life[i] <= 0) {
        spark.col.fill(0, i * 3, i * 3 + 3);
        continue;
      }
      spark.life[i] -= dt * SPEED;
      spark.vel[i * 3 + 1] -= 4 * dt * SPEED;
      for (let k = 0; k < 3; k++) {
        spark.pos[i * 3 + k] += spark.vel[i * 3 + k] * dt * SPEED;
        spark.vel[i * 3 + k] *= 0.985;
      }
      const f = Math.min(1, spark.life[i]);
      for (let k = 0; k < 3; k++) spark.col[i * 3 + k] = spark.base[i * 3 + k] * f * (0.7 + 0.3 * Math.sin(t * 30 + i));
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  renderer.shadowMap.needsUpdate = true;
  for (const v of views) {
    renderer.setViewport(v.x, v.y, v.w, v.h);
    renderer.setScissor(v.x, v.y, v.w, v.h);
    renderer.render(scene, v.cam);
  }
  requestAnimationFrame(tick);
}
tick();
