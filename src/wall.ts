import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ORIENTATIONS } from './game';
import { Color } from './script';
import { SYNC_PERIOD_MS, calibrateWorldClock, worldNow } from './worldClock';

const params = new URLSearchParams(location.search);
const WALL_ASPECT = 8640 / 2448; // 3.5294...
const H = 10;
const D = 3;
const W = H * WALL_ASPECT; // ~35.294 units wide, 10 units high, 3 units deep
const INTERVAL = Number(params.get('interval') ?? 2.5);
const SPEED = Number(params.get('speed') ?? 1);
const START = Number(params.get('start') ?? 85); // half-stacked across the full 35×3 wall
const RESTART_FILL = 20; // ~10% filled across the full 35×3 wall after a full-wall clear
const PALETTE_NAME = (params.get('palette') ?? 'c').toLowerCase();
const AUTO_SYNC = !params.has('epoch') && params.has('clean') && !params.has('nosync');
let syncWindow = AUTO_SYNC ? Math.floor(worldNow() / SYNC_PERIOD_MS) : 0;
let epochMs: number | null = params.has('epoch')
  ? Number(params.get('epoch'))
  : AUTO_SYNC
    ? syncWindow * SYNC_PERIOD_MS
    : null;
if (params.has('clean')) document.body.classList.add('clean');

const BASE_SEED = Number(params.get('seed') ?? 8640) >>> 0;
let seed = BASE_SEED;
function rand() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const GRAVITY = 10.5;
const SPAWN_Y = H + 3.2;
const FIXED_DT = 1 / 60;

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

scene.background = new THREE.Color('#000000');
scene.fog = new THREE.Fog('#000000', 28.5, 44);

scene.add(new THREE.HemisphereLight('#fff7eb', '#3b2945', 1.2));
const key = new THREE.DirectionalLight('#fff0da', 2.0);
key.position.set(10, 20, 16);
key.target.position.set(0, 4, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 1024);
Object.assign(key.shadow.camera, { left: -22, right: 22, top: 12, bottom: -4, near: 1, far: 60 });
key.shadow.camera.updateProjectionMatrix();
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.035;
key.shadow.radius = 4;
scene.add(key, key.target);

const fill = new THREE.DirectionalLight('#d8e6ff', 0.55);
fill.position.set(-14, 8, 10);
scene.add(fill);

// ---------- orthographic camera (exact 8640 × 2448 aspect, edge to edge) ----------
const FRAME_H = H;
const FRAME_W = FRAME_H * WALL_ASPECT;
const CY = H / 2;
const cam = new THREE.OrthographicCamera(-FRAME_W / 2, FRAME_W / 2, FRAME_H / 2, -FRAME_H / 2, 0.1, 80);
cam.position.set(0, CY, 30);
cam.lookAt(0, CY, 0);

// ---------- plush wool-felt shader (same as LED cube) ----------
function plushMaterial(
  color: string,
  fuzzHex: string,
  opts: { stripeHex?: string; extra?: THREE.MeshPhysicalMaterialParameters } = {},
) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.96,
    metalness: 0,
    clearcoat: 0,
    sheen: 1,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color(fuzzHex),
    ...opts.extra,
  });
  const fuzzColor = new THREE.Color(fuzzHex);
  const stripeColor = opts.stripeHex ? new THREE.Color(opts.stripeHex) : null;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFuzzColor = { value: fuzzColor };
    if (stripeColor) shader.uniforms.uStripeColor = { value: stripeColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlushPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlushPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFuzzColor;
        ${stripeColor ? 'uniform vec3 uStripeColor;' : ''}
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
        '#include <color_fragment>',
        `#include <color_fragment>
        ${
          stripeColor
            ? `float stripePhase = fract((vPlushPos.x + vPlushPos.y + vPlushPos.z) * 1.45);
               float stripeMask = smoothstep(0.42, 0.48, stripePhase) * (1.0 - smoothstep(0.88, 0.94, stripePhase));
               diffuseColor.rgb = mix(diffuseColor.rgb, uStripeColor, stripeMask);`
            : ''
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `
        float f1 = plushNoise(vPlushPos * 24.0);
        float f2 = plushNoise(vPlushPos * 58.0);
        float f3 = plushNoise(vPlushPos * 130.0);
        float felt = f1 * 0.45 + f2 * 0.35 + f3 * 0.20;
        float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.3);
        gl_FragColor.rgb *= (0.90 + 0.18 * felt);
        gl_FragColor.rgb += uFuzzColor * rim * (0.20 + 0.14 * f2);
        gl_FragColor.rgb += diffuseColor.rgb * 0.05;
        #include <dithering_fragment>
        `,
      );
  };
  mat.customProgramCacheKey = () => `felt-wall-v2-${fuzzHex}-${opts.stripeHex ?? ''}`;
  return mat;
}

type Swatch = [string, string, string?];
const PALETTES: Record<string, Record<number, Swatch>> = {
  a: {
    [Color.Red]: ['#a82438', '#f08a98'],
    [Color.Gold]: ['#c99238', '#f5d491'],
    [Color.Green]: ['#1f5c47', '#6bbf9d'],
    [Color.Candy]: ['#ece0cc', '#fff6e8', '#9e2234'],
    [Color.Ice]: ['#6b869e', '#b8d1e8'],
    [Color.Berry]: ['#7a2e4d', '#cf7fa0'],
    [Color.Cream]: ['#e6d9c3', '#fff6e8'],
    [Color.Pine]: ['#184239', '#5a9e8f'],
  },
  b: {
    [Color.Red]: ['#b84339', '#f09c92'],
    [Color.Gold]: ['#c8963e', '#f5d698'],
    [Color.Green]: ['#5c7a58', '#a8c7a3'],
    [Color.Candy]: ['#f0e4ce', '#fff7e8', '#b04238'],
    [Color.Ice]: ['#8f735b', '#d4baa3'],
    [Color.Berry]: ['#8f4a5c', '#d998aa'],
    [Color.Cream]: ['#efe3cc', '#fff8eb'],
    [Color.Pine]: ['#3b5941', '#82a889'],
  },
  c: {
    [Color.Red]: ['#9e1432', '#f26b88'],
    [Color.Gold]: ['#c9962c', '#ffdd85'],
    [Color.Green]: ['#0e6b4e', '#56cc9d'],
    [Color.Candy]: ['#f2e6d0', '#fff7e8', '#9e1432'],
    [Color.Ice]: ['#194a7a', '#6eb0eb'],
    [Color.Berry]: ['#6b215c', '#c978b8'],
    [Color.Cream]: ['#e8dcc2', '#fff7e3'],
    [Color.Pine]: ['#0f4f5c', '#58b3c4'],
  },
  d: {
    [Color.Red]: ['#c97b84', '#f7c8ce'],
    [Color.Gold]: ['#e8cf94', '#fff2cf'],
    [Color.Green]: ['#7da692', '#c4e6d5'],
    [Color.Candy]: ['#f5eee4', '#ffffff', '#cc7e88'],
    [Color.Ice]: ['#9ab8cf', '#d9ecfa'],
    [Color.Berry]: ['#b58aa8', '#ebd0e2'],
    [Color.Cream]: ['#f2ece1', '#ffffff'],
    [Color.Pine]: ['#6a8f88', '#b5d9d2'],
  },
};

const activePalette = PALETTES[PALETTE_NAME] ?? PALETTES.c;
const MATERIALS: THREE.MeshPhysicalMaterial[] = [];
for (const [k, [col, fuzz, stripe]] of Object.entries(activePalette)) {
  MATERIALS[Number(k)] = plushMaterial(col, fuzz, stripe ? { stripeHex: stripe } : {});
}

// ---------- particles: snow + sparkles ----------
const dotTex = canvasTexture(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.5, 'rgba(255,250,240,0.45)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
});

const snowCount = 340;
const snowPos = new Float32Array(snowCount * 3);
const snowSpeed = new Float32Array(snowCount);
const snowPhase = new Float32Array(snowCount);
const snowVel = new Float32Array(snowCount * 3);
const snowRest = new Float32Array(snowCount);
for (let i = 0; i < snowCount; i++) {
  snowPos[i * 3] = (rand() - 0.5) * (W + 2);
  snowPos[i * 3 + 1] = rand() * (H + 5) - 0.5;
  snowPos[i * 3 + 2] = (rand() - 0.5) * D;
  snowSpeed[i] = 0.5 + rand() * 0.7;
  snowPhase[i] = rand() * 6.28;
  snowVel[i * 3 + 1] = -snowSpeed[i];
}
const snowGeo = new THREE.BufferGeometry();
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snowMat = new THREE.PointsMaterial({
  map: dotTex,
  color: '#fffaf0',
  transparent: true,
  opacity: 0.65,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  sizeAttenuation: false,
});
scene.add(new THREE.Points(snowGeo, snowMat));

const SPARKS = 420;
const spark = {
  pos: new Float32Array(SPARKS * 3),
  vel: new Float32Array(SPARKS * 3),
  col: new Float32Array(SPARKS * 3),
  base: new Float32Array(SPARKS * 3),
  life: new Float32Array(SPARKS),
  next: 0,
};
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(spark.pos, 3));
sparkGeo.setAttribute('color', new THREE.BufferAttribute(spark.col, 3));
const sparkMat = new THREE.PointsMaterial({
  map: dotTex,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
scene.add(new THREE.Points(sparkGeo, sparkMat));

function burst(x: number, y: number, n: number, spreadX: number) {
  const cols = ['#fff6cc', '#ffd166', '#ff8598', '#9bf0c2', '#b8e8ff'];
  for (let i = 0; i < n; i++) {
    const k = spark.next++ % SPARKS;
    const c = new THREE.Color(cols[Math.floor(rand() * cols.length)]);
    spark.pos[k * 3] = x + (rand() - 0.5) * spreadX;
    spark.pos[k * 3 + 1] = y + (rand() - 0.5) * 1.4;
    spark.pos[k * 3 + 2] = (rand() - 0.5) * 1.2;
    spark.vel[k * 3] = (rand() - 0.5) * 5;
    spark.vel[k * 3 + 1] = 1.5 + rand() * 5;
    spark.vel[k * 3 + 2] = (rand() - 0.5) * 2;
    spark.base.set([c.r, c.g, c.b], k * 3);
    spark.life[k] = 0.8 + rand() * 0.9;
  }
}

// ---------- 1-deep planar stuffed-felt cushions ----------
type Vec3 = [number, number, number];
interface Spring { t0: number; amp: number }
interface Blob {
  mesh: THREE.Mesh;
  body: CANNON.Body;
  phase: number;
  spawnedAt: number;
  springs: Spring[];
  pop?: { t0: number };
}

const geometryCache = new Map<string, { geo: THREE.BufferGeometry; com: Vec3 }>();
const FACES: { n: Vec3; o: Vec3; u: Vec3; v: Vec3 }[] = [
  { n: [1, 0, 0], o: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { n: [-1, 0, 0], o: [0, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], o: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { n: [0, -1, 0], o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], o: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], o: [0, 0, 0], u: [0, 1, 0], v: [1, 0, 0] },
];

function blobGeometry(cells: readonly (readonly [number, number, number])[]) {
  const mx = Math.min(...cells.map((c) => c[0]));
  const my = Math.min(...cells.map((c) => c[1]));
  const mz = Math.min(...cells.map((c) => c[2]));
  const rel = cells.map(([x, y, z]) => [x - mx, y - my, z - mz] as Vec3);
  const key = rel.map((c) => c.join(',')).sort().join(';');
  const cached = geometryCache.get(key);
  if (cached) return cached;

  const has = new Set(rel.map((c) => c.join(',')));
  const at = (x: number, y: number, z: number) => has.has(`${x},${y},${z}`);
  const SUB = 8;

  const vertMap = new Map<string, number>();
  const px: number[] = [];
  const py: number[] = [];
  const pz: number[] = [];
  const adj: Set<number>[] = [];
  const indices: number[] = [];

  const getVert = (gx: number, gy: number, gz: number) => {
    const k = `${gx},${gy},${gz}`;
    let id = vertMap.get(k);
    if (id === undefined) {
      id = px.length;
      vertMap.set(k, id);
      px.push(gx / SUB);
      py.push(gy / SUB);
      pz.push(gz / SUB);
      adj.push(new Set());
    }
    return id;
  };

  const addEdge = (a: number, b: number) => {
    adj[a].add(b);
    adj[b].add(a);
  };

  for (const [cx, cy, cz] of rel) {
    for (const { n, o, u, v } of FACES) {
      if (at(cx + n[0], cy + n[1], cz + n[2])) continue;
      const gridIds: number[][] = [];
      for (let i = 0; i <= SUB; i++) {
        const row: number[] = [];
        for (let j = 0; j <= SUB; j++) {
          const gx = (cx + o[0]) * SUB + i * u[0] + j * v[0];
          const gy = (cy + o[1]) * SUB + i * u[1] + j * v[1];
          const gz = (cz + o[2]) * SUB + i * u[2] + j * v[2];
          row.push(getVert(gx, gy, gz));
        }
        gridIds.push(row);
      }
      for (let i = 0; i < SUB; i++) {
        for (let j = 0; j < SUB; j++) {
          const a = gridIds[i][j], b = gridIds[i + 1][j], c = gridIds[i + 1][j + 1], d = gridIds[i][j + 1];
          indices.push(a, b, c, a, c, d);
          addEdge(a, b);
          addEdge(b, c);
          addEdge(c, d);
          addEdge(d, a);
        }
      }
    }
  }

  const count = px.length;
  const tx = new Float32Array(count), ty = new Float32Array(count), tz = new Float32Array(count);
  const smoothStep = (factor: number) => {
    for (let i = 0; i < count; i++) {
      const nb = adj[i];
      let sx = 0, sy = 0, sz = 0;
      for (const j of nb) { sx += px[j]; sy += py[j]; sz += pz[j]; }
      const inv = 1 / nb.size;
      tx[i] = px[i] + factor * (sx * inv - px[i]);
      ty[i] = py[i] + factor * (sy * inv - py[i]);
      tz[i] = pz[i] + factor * (sz * inv - pz[i]);
    }
    for (let i = 0; i < count; i++) { px[i] = tx[i]; py[i] = ty[i]; pz[i] = tz[i]; }
  };
  for (let pass = 0; pass < 16; pass++) smoothStep(0.52);

  let comX = 0, comY = 0, comZ = 0;
  for (const [cx, cy, cz] of rel) { comX += cx + 0.5; comY += cy + 0.5; comZ += cz + 0.5; }
  comX /= rel.length; comY /= rel.length; comZ /= rel.length;
  const com: Vec3 = [comX, comY, comZ];

  const posArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    posArr[i * 3] = px[i] - comX;
    posArr[i * 3 + 1] = py[i] - comY;
    posArr[i * 3 + 2] = pz[i] - comZ;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  for (let i = 0; i < count; i++) {
    const x = posArr[i * 3], y = posArr[i * 3 + 1], z = posArr[i * 3 + 2];
    const wobble = 0.008 * Math.sin(x * 6.5 + y * 5.1) * Math.cos(z * 6.2 - y * 4.3);
    posArr[i * 3] = x + norm.getX(i) * wobble;
    posArr[i * 3 + 1] = y + norm.getY(i) * wobble;
    posArr[i * 3 + 2] = z + norm.getZ(i) * wobble;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();

  const entry = { geo, com };
  geometryCache.set(key, entry);
  return entry;
}

// ---------- 3D rigid-body physics inside the 3-deep wall ----------
const world = new CANNON.World({
  gravity: new CANNON.Vec3(0, -GRAVITY, 0),
  allowSleep: true,
});
world.broadphase = new CANNON.SAPBroadphase(world);
(world.solver as CANNON.GSSolver).iterations = 8;

const floorMat = new CANNON.Material('floor');
const glassMat = new CANNON.Material('glass');
const cushionMat = new CANNON.Material('cushion');
world.addContactMaterial(new CANNON.ContactMaterial(cushionMat, cushionMat, { friction: 0.36, restitution: 0.45 }));
world.addContactMaterial(new CANNON.ContactMaterial(cushionMat, floorMat, { friction: 0.45, restitution: 0.42 }));
// Frictionless side/front/back containment walls so rotating cushions never wedge above the stack.
world.addContactMaterial(new CANNON.ContactMaterial(cushionMat, glassMat, { friction: 0.0, restitution: 0.25 }));

// Front/back glass clearance exceeds the longest 4-cell cushion (3.84 u) so free 3D spin cannot jam across Z.
const Z_WALL = D / 2 + 0.55;

function addPlane(pos: [number, number, number], euler: [number, number, number], mat: CANNON.Material) {
  const b = new CANNON.Body({ mass: 0, material: mat, shape: new CANNON.Plane() });
  b.position.set(...pos);
  b.quaternion.setFromEuler(...euler);
  world.addBody(b);
}
addPlane([0, 0, 0], [-Math.PI / 2, 0, 0], floorMat);
addPlane([-W / 2, 0, 0], [0, Math.PI / 2, 0], glassMat);
addPlane([W / 2, 0, 0], [0, -Math.PI / 2, 0], glassMat);
addPlane([0, 0, -Z_WALL], [0, 0, 0], glassMat);
addPlane([0, 0, Z_WALL], [0, Math.PI, 0], glassMat);

// Same true 3D polycube cushion shapes as the LED cube.
const SHAPE_POOL: (readonly (readonly [number, number, number])[])[] = [
  ORIENTATIONS[0][0], ORIENTATIONS[1][0], ORIENTATIONS[2][0], ORIENTATIONS[3][0],
  ORIENTATIONS[4][0], ORIENTATIONS[5][0], ORIENTATIONS[6][0], ORIENTATIONS[7][0],
  ORIENTATIONS[0][0], ORIENTATIONS[1][0], ORIENTATIONS[2][0], ORIENTATIONS[5][0],
  ORIENTATIONS[8][0], ORIENTATIONS[9][0], ORIENTATIONS[10][0], ORIENTATIONS[11][0],
];
// Weighted 24-piece shuffle bag: ~8% more white/red (45.8%), ~8% less blue/green (29.2%), Gold/Berry 25%.
const COLOR_BAG_TEMPLATE = [
  Color.Red, Color.Red, Color.Red, Color.Red,
  Color.Cream, Color.Cream, Color.Cream, Color.Cream,
  Color.Candy, Color.Candy, Color.Candy,
  Color.Green, Color.Green, Color.Green,
  Color.Ice, Color.Ice,
  Color.Pine, Color.Pine,
  Color.Gold, Color.Gold, Color.Gold,
  Color.Berry, Color.Berry, Color.Berry,
];
let colorBag: number[] = [];

function nextColor(): number {
  if (colorBag.length === 0) {
    colorBag = COLOR_BAG_TEMPLATE.slice();
    for (let i = colorBag.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = colorBag[i];
      colorBag[i] = colorBag[j];
      colorBag[j] = tmp;
    }
  }
  let idx = colorBag.length - 1;
  if (colorBag[idx] === lastColor) {
    const alt = colorBag.findIndex((c) => c !== lastColor);
    if (alt >= 0) {
      const tmp = colorBag[idx];
      colorBag[idx] = colorBag[alt];
      colorBag[alt] = tmp;
    }
  }
  const color = colorBag.pop()!;
  lastColor = color;
  return color;
}

let blobs: Blob[] = [];
const popping: Blob[] = [];

type Phase = 'play' | 'over';
const INITIAL_NEXT_SPAWN = 0.5;
let phase: Phase = 'play';
let simTime = 0;
let nextSpawn = INITIAL_NEXT_SPAWN;
let overAt = 0;
let spawned = 0;
let lastColor = -1;

/** Uniform random unit quaternion (Shoemake) using our seeded RNG. */
function randomQuat() {
  const u1 = rand(), u2 = rand() * Math.PI * 2, u3 = rand() * Math.PI * 2;
  const s1 = Math.sqrt(1 - u1), s2 = Math.sqrt(u1);
  return new CANNON.Quaternion(s1 * Math.sin(u2), s1 * Math.cos(u2), s2 * Math.sin(u3), s2 * Math.cos(u3));
}

function spawnCushion(t: number, xOverride?: number, zOverride?: number) {
  const cells = SHAPE_POOL[Math.floor(rand() * SHAPE_POOL.length)];
  const color = nextColor();

  const { geo, com } = blobGeometry(cells);
  const mesh = new THREE.Mesh(geo, MATERIALS[color]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  const body = new CANNON.Body({
    mass: cells.length * 0.65,
    material: cushionMat,
    linearDamping: 0.08,
    angularDamping: 0.14,
    sleepSpeedLimit: 0.16,
    sleepTimeLimit: 1.2,
  });
  const half = new CANNON.Vec3(0.42, 0.42, 0.42);
  for (const [cx, cy, cz] of cells) {
    body.addShape(new CANNON.Box(half), new CANNON.Vec3(cx + 0.5 - com[0], cy + 0.5 - com[1], cz + 0.5 - com[2]));
  }
  const x = xOverride ?? (rand() - 0.5) * (W - 3.6);
  const z = zOverride ?? (rand() - 0.5) * (D - 1.1);
  body.position.set(x, SPAWN_Y, z);
  body.quaternion.copy(randomQuat());
  // Keep the rotated cushion clear of the front/back containment planes on spawn.
  body.updateAABB();
  const halfZ = (body.aabb.upperBound.z - body.aabb.lowerBound.z) * 0.5;
  const maxZ = Math.max(0, Z_WALL - halfZ - 0.05);
  body.position.z = Math.max(-maxZ, Math.min(maxZ, body.position.z));
  body.velocity.set((rand() - 0.5) * 1.4, -0.8, (rand() - 0.5) * 0.4);
  body.angularVelocity.set((rand() - 0.5) * 4.8, (rand() - 0.5) * 4.8, (rand() - 0.5) * 4.8);

  const b: Blob = { mesh, body, phase: rand() * 6.28, spawnedAt: t, springs: [] };
  body.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
    const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
    if (impact > 1.6 && b.springs.length < 3) {
      b.springs.push({ t0: simTime, amp: Math.min(0.16, impact * 0.018) });
    }
  });

  world.addBody(body);
  blobs.push(b);
  spawned++;
}

function springValue(s: Spring, t: number) {
  const e = t - s.t0;
  if (e <= 0) return 0;
  return -s.amp * Math.exp(-5.0 * e) * Math.sin(13 * e);
}

function popBlob(b: Blob, t: number, delay = 0) {
  world.removeBody(b.body);
  const m = (b.mesh.material as THREE.MeshPhysicalMaterial).clone();
  m.emissive.set('#fff1c9');
  m.emissiveIntensity = 0;
  b.mesh.material = m;
  b.pop = { t0: t + delay };
  popping.push(b);
}

let refillQueue: [number, number][] = [];

function restart(t: number) {
  for (const b of blobs) popBlob(b, t, Math.max(0, (H + 2 - b.body.position.y) * 0.1) + rand() * 0.25);
  for (let y = 1; y < H + 1; y += 2.5) burst(0, y, 80, W * 0.9);
  blobs = [];
  spawned = 0;
  phase = 'play';
  // Rain ~10% filled (evenly spread across the 35×3 wall) right after the pop clears, keeping UTC simTime continuous.
  refillQueue = [];
  for (let i = 0; i < RESTART_FILL; i++) {
    const u = (i + 0.5) / RESTART_FILL;
    const lane = (i % 3) - 1;
    refillQueue.push([(u - 0.5) * (W - 3.2) + (rand() - 0.5) * 1.4, lane * 0.92 + (rand() - 0.5) * 0.15]);
  }
  for (let i = refillQueue.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [refillQueue[i], refillQueue[j]] = [refillQueue[j], refillQueue[i]];
  }
  nextSpawn = t + 2.0;
}

function stepSim() {
  simTime += FIXED_DT;
  if (phase === 'play' && simTime >= nextSpawn) {
    if (refillQueue.length > 0) {
      const [px, pz] = refillQueue.pop()!;
      spawnCushion(simTime, px, pz);
      nextSpawn += refillQueue.length > 0 ? 0.12 : INTERVAL;
    } else {
      spawnCushion(simTime);
      nextSpawn += INTERVAL;
    }
  }
  world.step(FIXED_DT);
  if (phase === 'play' && spawned >= 35) {
    let settledTop = 0;
    for (const b of blobs) {
      if (simTime - b.spawnedAt > 2.8 && b.body.velocity.lengthSquared() < 0.2) {
        b.body.updateAABB();
        if (b.body.aabb.upperBound.y > settledTop) settledTop = b.body.aabb.upperBound.y;
      }
    }
    if (settledTop > H || spawned >= 220) {
      phase = 'over';
      overAt = simTime + 4.0;
    }
  } else if (phase === 'over' && simTime >= overAt) {
    restart(simTime);
  }
}

function syncBlobMesh(b: Blob, t: number) {
  b.mesh.position.set(b.body.position.x, b.body.position.y, b.body.position.z);
  b.mesh.quaternion.set(b.body.quaternion.x, b.body.quaternion.y, b.body.quaternion.z, b.body.quaternion.w);
  let d = 0;
  b.springs = b.springs.filter((s) => t - s.t0 < 1.5);
  for (const s of b.springs) d += springValue(s, t);
  const breathe = 1 + 0.01 * Math.sin(t * 1.6 + b.phase);
  let sy = (1 + d) * breathe;
  let sxz = (1 - d * 0.5) * breathe;
  if (b.pop && t >= b.pop.t0) {
    const e = (t - b.pop.t0) / 0.7;
    const s = e < 0.3 ? 1 + 0.3 * Math.sin((e / 0.3) * Math.PI * 0.5) : 1.3 * Math.max(0, 1 - (e - 0.3) / 0.7) ** 2;
    sy = sxz = Math.max(0, s);
    (b.mesh.material as THREE.MeshPhysicalMaterial).emissiveIntensity = Math.max(0, 1 - Math.abs(e - 0.3) * 2) * 1.6;
  }
  b.mesh.scale.set(sxz, sy, sxz);
}

/** Pre-fills the wide wall evenly to half-stacked on load. */
function skipTo(n: number) {
  if (n <= 0) return;
  const target = Math.min(n, 160);
  const solver = world.solver as CANNON.GSSolver;
  const prevIter = solver.iterations;
  solver.iterations = 4;
  const fastDt = FIXED_DT * 2;
  // Distribute initial X and Z across the full 35 × 3 wall so it starts evenly half-stacked in 3 layers.
  const pts: [number, number][] = [];
  for (let i = 0; i < target; i++) {
    const u = (i + 0.5) / target;
    const lane = (i % 3) - 1; // -1, 0, +1
    pts.push([(u - 0.5) * (W - 3.2) + (rand() - 0.5) * 1.4, lane * 0.92 + (rand() - 0.5) * 0.15]);
  }
  for (let i = pts.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pts[i], pts[j]] = [pts[j], pts[i]];
  }
  let idxP = 0;
  while (spawned < target && phase === 'play') {
    simTime += fastDt;
    if (simTime >= nextSpawn) {
      const [px, pz] = pts[idxP++];
      spawnCushion(simTime, px, pz);
      nextSpawn += 0.14;
    }
    world.step(fastDt);
  }
  const settleUntil = simTime + 2.0;
  while (simTime < settleUntil) {
    simTime += fastDt;
    world.step(fastDt);
  }
  solver.iterations = prevIter;
  nextSpawn = simTime + INTERVAL;
  for (const b of blobs) syncBlobMesh(b, simTime);
}
const SIM_START_SEED = seed;
skipTo(START);
let warmupTime = simTime;

function resetSimToEpochZero() {
  for (const b of blobs) {
    world.removeBody(b.body);
    scene.remove(b.mesh);
  }
  for (const b of popping) {
    scene.remove(b.mesh);
    (b.mesh.material as THREE.Material).dispose();
  }
  blobs = [];
  popping.length = 0;
  seed = SIM_START_SEED;
  simTime = 0;
  nextSpawn = INITIAL_NEXT_SPAWN;
  overAt = 0;
  spawned = 0;
  lastColor = -1;
  colorBag = [];
  refillQueue = [];
  phase = 'play';
  skipTo(START);
  warmupTime = simTime;
}

// ---------- layout & loop ----------
let viewRect = { x: 0, y: 0, w: 0, h: 0 };

function layout() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h);
  // Exact 8640:2448 viewport centered in the window (fills edge-to-edge on an 8640 × 2448 LED wall).
  let vw = w;
  let vh = w / WALL_ASPECT;
  if (vh > h) {
    vh = h;
    vw = h * WALL_ASPECT;
  }
  viewRect = { x: (w - vw) / 2, y: (h - vh) / 2, w: vw, h: vh };

  const px = vh * renderer.getPixelRatio();
  snowMat.size = px / 380;
  sparkMat.size = px / 200;
}
addEventListener('resize', layout);
layout();

let paused = false;
addEventListener('keydown', (e) => {
  if (e.key === ' ' && epochMs === null) paused = !paused;
  else if ((e.key === 'r' || e.key === 'R') && epochMs === null) restart(simTime);
  else if (e.key === 'f' || e.key === 'F') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  } else if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('clean');
});

const clock = new THREE.Clock();
let gameTime = simTime;

if (AUTO_SYNC) {
  calibrateWorldClock(() => {
    const w = Math.floor(worldNow() / SYNC_PERIOD_MS);
    syncWindow = w;
    epochMs = w * SYNC_PERIOD_MS;
    resetSimToEpochZero();
  });
}

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (AUTO_SYNC) {
    const w = Math.floor(worldNow() / SYNC_PERIOD_MS);
    if (w !== syncWindow) {
      syncWindow = w;
      epochMs = w * SYNC_PERIOD_MS;
      resetSimToEpochZero();
    }
  }
  if (epochMs !== null) gameTime = warmupTime + Math.max(0, ((worldNow() - epochMs) / 1000) * SPEED);
  else if (!paused) gameTime += dt * SPEED;

  if (AUTO_SYNC && simTime > gameTime + 0.5) resetSimToEpochZero();

  // Catch up silently when joining mid-window without rendering fast-forward frames.
  if (!paused && epochMs !== null && simTime + 0.5 < gameTime) {
    const deadline = performance.now() + 12;
    while (simTime + FIXED_DT <= gameTime && performance.now() < deadline) stepSim();
    if (simTime + 0.5 < gameTime) {
      requestAnimationFrame(tick);
      return;
    }
  }

  if (!paused) {
    let steps = 0;
    while (simTime + FIXED_DT <= gameTime && steps < 60) {
      stepSim();
      steps++;
    }
    for (const b of blobs) syncBlobMesh(b, simTime);
    for (let i = popping.length - 1; i >= 0; i--) {
      const b = popping[i];
      syncBlobMesh(b, simTime);
      if (simTime - b.pop!.t0 > 0.7) {
        scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        popping.splice(i, 1);
      }
    }

    const tmpVec = new CANNON.Vec3();
    const cellsX: number[] = [];
    const cellsY: number[] = [];
    const cellsZ: number[] = [];
    for (const b of blobs) {
      for (let j = 0; j < b.body.shapeOffsets.length; j++) {
        b.body.pointToWorldFrame(b.body.shapeOffsets[j], tmpVec);
        cellsX.push(tmpVec.x);
        cellsY.push(tmpVec.y);
        cellsZ.push(tmpVec.z);
      }
    }
    const nCells = cellsX.length;

    const sdt = dt * SPEED;
    const p = snowGeo.attributes.position as THREE.BufferAttribute;
    const a = p.array as Float32Array;
    for (let i = 0; i < snowCount; i++) {
      const i3 = i * 3;
      if (snowRest[i] > 0) {
        snowRest[i] -= sdt;
        let supported = false;
        const sx = a[i3];
        const sy = a[i3 + 1];
        const sz = a[i3 + 2];
        for (let c = 0; c < nCells; c++) {
          const dy = sy - cellsY[c];
          if (dy < 0.2 || dy > 0.65) continue;
          const dx = sx - cellsX[c];
          const dz = sz - cellsZ[c];
          if (dx * dx + dz * dz < 0.26) {
            supported = true;
            break;
          }
        }
        if (snowRest[i] <= 0) {
          a[i3] = (Math.random() - 0.5) * (W + 2);
          a[i3 + 1] = H + 1 + Math.random() * 3.5;
          a[i3 + 2] = (Math.random() - 0.5) * D;
          snowVel[i3] = 0;
          snowVel[i3 + 1] = -snowSpeed[i];
          snowVel[i3 + 2] = 0;
          snowRest[i] = 0;
        } else if (!supported) {
          snowRest[i] = 0;
          snowVel[i3 + 1] = -snowSpeed[i];
        }
        continue;
      }

      snowVel[i3] *= 0.94;
      snowVel[i3 + 2] *= 0.94;
      snowVel[i3 + 1] += (-snowSpeed[i] - snowVel[i3 + 1]) * Math.min(1, sdt * 3.5);
      a[i3] += (snowVel[i3] + Math.sin(gameTime * 0.7 + snowPhase[i]) * 0.22) * sdt;
      a[i3 + 1] += snowVel[i3 + 1] * sdt;
      a[i3 + 2] += snowVel[i3 + 2] * sdt;

      const sx = a[i3];
      const sy = a[i3 + 1];
      const sz = a[i3 + 2];
      if (snowVel[i3 + 1] < 0 && sy > 0.2 && sy < H + 0.5) {
        for (let c = 0; c < nCells; c++) {
          const dy = sy - cellsY[c];
          if (dy < 0.22 || dy > 0.56) continue;
          const dx = sx - cellsX[c];
          const dz = sz - cellsZ[c];
          const r2 = dx * dx + dz * dz;
          if (r2 < 0.23) {
            if (Math.random() < 0.58) {
              a[i3 + 1] = cellsY[c] + Math.sqrt(Math.max(0.04, 0.26 - r2));
              snowVel[i3] = snowVel[i3 + 1] = snowVel[i3 + 2] = 0;
              snowRest[i] = 2.5 + Math.random() * 3.5;
            } else {
              snowVel[i3] = (Math.random() - 0.5) * 1.4;
              snowVel[i3 + 1] = 0.75 + Math.random() * 0.85;
              snowVel[i3 + 2] = (Math.random() - 0.5) * 1.4;
            }
            break;
          }
        }
      }

      if (a[i3 + 1] < -1.0) {
        a[i3] = (Math.random() - 0.5) * (W + 2);
        a[i3 + 1] = H + 1 + Math.random() * 3.5;
        a[i3 + 2] = (Math.random() - 0.5) * D;
        snowVel[i3] = 0;
        snowVel[i3 + 1] = -snowSpeed[i];
        snowVel[i3 + 2] = 0;
      }
    }
    p.needsUpdate = true;

    for (let i = 0; i < SPARKS; i++) {
      if (spark.life[i] <= 0) { spark.col.fill(0, i * 3, i * 3 + 3); continue; }
      spark.life[i] -= dt * SPEED;
      spark.vel[i * 3 + 1] -= 4 * dt * SPEED;
      for (let k = 0; k < 3; k++) {
        spark.pos[i * 3 + k] += spark.vel[i * 3 + k] * dt * SPEED;
        spark.vel[i * 3 + k] *= 0.985;
      }
      const f = Math.min(1, spark.life[i]);
      for (let k = 0; k < 3; k++) spark.col[i * 3 + k] = spark.base[i * 3 + k] * f * (0.7 + 0.3 * Math.sin(gameTime * 30 + i));
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  renderer.shadowMap.needsUpdate = true;
  renderer.setScissor(0, 0, innerWidth, innerHeight);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
  renderer.setClearColor('#000000', 1);
  renderer.clear();

  renderer.setViewport(viewRect.x, viewRect.y, viewRect.w, viewRect.h);
  renderer.setScissor(viewRect.x, viewRect.y, viewRect.w, viewRect.h);
  renderer.render(scene, cam);
  requestAnimationFrame(tick);
}
tick();
