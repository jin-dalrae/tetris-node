import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { D, H, ORIENTATIONS, W } from './game';
import { Color } from './script';
import { SYNC_PERIOD_MS, calibrateWorldClock, worldNow } from './worldClock';

const params = new URLSearchParams(location.search);
const INTERVAL = Number(params.get('interval') ?? 5);
const SPEED = Number(params.get('speed') ?? 1);
const START = Number(params.get('start') ?? 20);
const PALETTE_NAME = (params.get('palette') ?? 'c').toLowerCase();
/** Shared wall-clock start (ms) so separately opened windows play the run in lockstep.
 *  In clean exhibition mode without an explicit epoch, align to a periodic 10-minute UTC window
 *  so independently opened or reloaded cube faces always share the same simulation state. */
const VIEW = params.get('view'); // front | right | back | left; all four side by side when absent
const AUTO_SYNC = !params.has('epoch') && (params.has('clean') || VIEW !== null) && !params.has('start') && !params.has('nosync');
let syncWindow = AUTO_SYNC ? Math.floor(worldNow() / SYNC_PERIOD_MS) : 0;
let epochMs: number | null = params.has('epoch')
  ? Number(params.get('epoch'))
  : AUTO_SYNC
    ? syncWindow * SYNC_PERIOD_MS
    : null;
if (params.has('clean')) document.body.classList.add('clean');

const BASE_SEED = Number(params.get('seed') ?? 2612) >>> 0;
let seed = BASE_SEED;
/** Seeded so a render of the run is identical every time. */
function rand() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const GRAVITY = 10.5;
const SPAWN_Y = H + 3.6;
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

// Tunable perspective camera: defaults to level 11° spanning the full 10×10 front face (zero side cropping).
// Optional query params (?fov=, ?elev=, ?lookY=, ?zoom=) or postMessage from /tune adjust the viewpoint live.
let camFov = Math.min(70, Math.max(4, Number(params.get('fov') ?? 11) || 11));
let camElev = Math.min(60, Math.max(-45, Number(params.get('elev') ?? 0) || 0));
let camLookY = Number.isFinite(Number(params.get('lookY'))) && params.has('lookY') ? Number(params.get('lookY')) : H / 2;
let camZoom = Math.min(2.5, Math.max(0.4, Number(params.get('zoom') ?? 1) || 1));

scene.add(new THREE.HemisphereLight('#fff7eb', '#3b2945', 1.18));
const key = new THREE.DirectionalLight('#fff0da', 2.0);
key.position.set(8, 19, 11);
key.target.position.set(0, 4, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 60 });
key.shadow.camera.updateProjectionMatrix();
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.035;
key.shadow.radius = 5;
scene.add(key, key.target);

const fill = new THREE.DirectionalLight('#d8e6ff', 0.48);
fill.position.set(-10, 8, -9);
scene.add(fill);

// ---------- cameras (tunable perspective for natural 3D depth inside the 10×10×10 box) ----------
/** The four faces of the LED cube, each looking straight in at the well. */
const SIDES = [
  { name: 'front', dir: [0, 1] },
  { name: 'right', dir: [1, 0] },
  { name: 'back', dir: [0, -1] },
  { name: 'left', dir: [-1, 0] },
].map(({ name, dir: [dx, dz] }, i) => {
  const cam = new THREE.PerspectiveCamera(camFov, 1, 0.1, 200);
  cam.layers.enable(i + 1);
  return { name, cam, dx, dz, layer: i + 1 };
});

function applyCameraParams() {
  const dist = (D / 2 + (H / 2) / Math.tan(THREE.MathUtils.degToRad(camFov / 2))) / camZoom;
  const rad = THREE.MathUtils.degToRad(camElev);
  const horiz = dist * Math.cos(rad);
  const vert = dist * Math.sin(rad);
  scene.fog = new THREE.Fog('#000000', Math.max(1, dist - D / 2 + 1.5), dist + D / 2 + 16);
  for (const s of SIDES) {
    s.cam.fov = camFov;
    s.cam.far = Math.max(120, dist + 60);
    s.cam.position.set(s.dx * horiz, camLookY + vert, s.dz * horiz);
    s.cam.lookAt(0, camLookY, 0);
    s.cam.updateProjectionMatrix();
  }
}
applyCameraParams();

addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  const d = e.data;
  if (!d || d.type !== 'camera') return;
  if (typeof d.fov === 'number' && Number.isFinite(d.fov)) camFov = Math.min(70, Math.max(4, d.fov));
  if (typeof d.elev === 'number' && Number.isFinite(d.elev)) camElev = Math.min(60, Math.max(-45, d.elev));
  if (typeof d.lookY === 'number' && Number.isFinite(d.lookY)) camLookY = d.lookY;
  if (typeof d.zoom === 'number' && Number.isFinite(d.zoom)) camZoom = Math.min(2.5, Math.max(0.4, d.zoom));
  applyCameraParams();
});

// ---------- materials (custom Three.js plush / wool-felt shader) ----------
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
        // Multi-scale wool-felt fiber texture + downy Fresnel fuzz + warm wrap lift.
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
  mat.customProgramCacheKey = () => `felt-plush-v5-${fuzzHex}-${opts.stripeHex ?? ''}`;
  return mat;
}

type Swatch = [string, string, string?];
const PALETTES: Record<string, Record<number, Swatch>> = {
  // A: Rich Nordic Wool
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
  // B: Vintage Holiday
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
  // C: Jewel-Tone Velvet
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
  // D: Soft Milky Winter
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

const activePalette = PALETTES[PALETTE_NAME] ?? PALETTES.a;
const MATERIALS: THREE.MeshPhysicalMaterial[] = [];
for (const [k, [col, fuzz, stripe]] of Object.entries(activePalette)) {
  MATERIALS[Number(k)] = plushMaterial(col, fuzz, stripe ? { stripeHex: stripe } : {});
}

// ---------- particles: snow + sparkles ----------
const dot = canvasTexture(64, 64, (g) => {
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
});
interface Snow {
  points: THREE.Points;
  speed: Float32Array;
  phase: Float32Array;
  vel: Float32Array;
  rest: Float32Array;
  scale: number;
}
function makeSnow(count: number, scale: number, opacity: number): Snow {
  const pos = new Float32Array(count * 3);
  const speed = new Float32Array(count);
  const phase = new Float32Array(count);
  const vel = new Float32Array(count * 3);
  const rest = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rand() - 0.5) * 14;
    pos[i * 3 + 1] = rand() * 16 - 1;
    pos[i * 3 + 2] = (rand() - 0.5) * 14;
    speed[i] = 0.45 + rand() * 0.65;
    phase[i] = rand() * 100;
    vel[i * 3 + 1] = -speed[i];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(
    g,
    new THREE.PointsMaterial({ map: dot, color: '#ffffff', transparent: true, opacity, depthWrite: false, sizeAttenuation: false }),
  );
  scene.add(points);
  return { points, speed, phase, vel, rest, scale };
}
const snows = [makeSnow(750, 1.0, 0.72), makeSnow(280, 1.55, 0.85)];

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
  sizeAttenuation: false,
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

// ---------- cushions (free-spinning 3D rigid-body pile) ----------
type Vec3 = [number, number, number];
interface Spring { t0: number; amp: number }
interface Blob {
  mesh: THREE.Mesh;
  body: CANNON.Body;
  color: number;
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

/**
 * Builds ONE smooth, continuous stuffed-felt pillow shell for a 3D polycube,
 * centered at its exact center of mass so Three.js and Cannon-es align 1:1.
 */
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
          const a = gridIds[i][j];
          const b = gridIds[i + 1][j];
          const c = gridIds[i + 1][j + 1];
          const d = gridIds[i][j + 1];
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
  const tx = new Float32Array(count);
  const ty = new Float32Array(count);
  const tz = new Float32Array(count);

  const smoothStep = (factor: number) => {
    for (let i = 0; i < count; i++) {
      const nb = adj[i];
      let sx = 0, sy = 0, sz = 0;
      for (const j of nb) {
        sx += px[j];
        sy += py[j];
        sz += pz[j];
      }
      const inv = 1 / nb.size;
      tx[i] = px[i] + factor * (sx * inv - px[i]);
      ty[i] = py[i] + factor * (sy * inv - py[i]);
      tz[i] = pz[i] + factor * (sz * inv - pz[i]);
    }
    for (let i = 0; i < count; i++) {
      px[i] = tx[i];
      py[i] = ty[i];
      pz[i] = tz[i];
    }
  };

  for (let pass = 0; pass < 16; pass++) {
    smoothStep(0.52);
  }

  let comX = 0, comY = 0, comZ = 0;
  for (const [cx, cy, cz] of rel) {
    comX += cx + 0.5;
    comY += cy + 0.5;
    comZ += cz + 0.5;
  }
  comX /= rel.length;
  comY /= rel.length;
  comZ /= rel.length;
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

// ---------- physics world (10×10 open-top cube) ----------
const world = new CANNON.World({
  gravity: new CANNON.Vec3(0, -GRAVITY, 0),
  allowSleep: true,
});
world.broadphase = new CANNON.SAPBroadphase(world);
(world.solver as CANNON.GSSolver).iterations = 8;

const wallMat = new CANNON.Material('wall');
const cushionMat = new CANNON.Material('cushion');
world.addContactMaterial(new CANNON.ContactMaterial(cushionMat, cushionMat, { friction: 0.38, restitution: 0.46 }));
world.addContactMaterial(new CANNON.ContactMaterial(cushionMat, wallMat, { friction: 0.42, restitution: 0.44 }));

function addPlane(pos: [number, number, number], euler: [number, number, number]) {
  const b = new CANNON.Body({ mass: 0, material: wallMat, shape: new CANNON.Plane() });
  b.position.set(...pos);
  b.quaternion.setFromEuler(...euler);
  world.addBody(b);
}
addPlane([0, 0, 0], [-Math.PI / 2, 0, 0]);       // floor
addPlane([-W / 2, 0, 0], [0, Math.PI / 2, 0]);    // left wall
addPlane([W / 2, 0, 0], [0, -Math.PI / 2, 0]);    // right wall
addPlane([0, 0, -D / 2], [0, 0, 0]);              // back wall
addPlane([0, 0, D / 2], [0, Math.PI, 0]);         // front wall

// Pool of true 3D shapes & Christmas palette.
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

function spawnCushion(t: number) {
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
  body.position.set((rand() - 0.5) * (W - 3.0), SPAWN_Y, (rand() - 0.5) * (D - 3.0));
  body.quaternion.copy(randomQuat());
  body.velocity.set((rand() - 0.5) * 1.1, -0.8, (rand() - 0.5) * 1.1);
  body.angularVelocity.set((rand() - 0.5) * 4.8, (rand() - 0.5) * 4.8, (rand() - 0.5) * 4.8);

  const b: Blob = { mesh, body, color, phase: rand() * 6.28, spawnedAt: t, springs: [] };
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

function restart(t: number) {
  for (const b of blobs) popBlob(b, t, Math.max(0, (H + 2 - b.body.position.y) * 0.1) + rand() * 0.25);
  for (let y = 0; y < H + 2; y += 2) burst(0, y, 0, 70, 9);
  blobs = [];
  spawned = 0;
  phase = 'play';
  nextSpawn = t + 3.0;
}

function reset(t: number) {
  restart(t);
}

/** Deterministic hard reset to t=0 at each AUTO_SYNC UTC window boundary so reloaded faces stay in lockstep. */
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
  phase = 'play';
  skipTo(START);
  warmupTime = simTime;
}

function stepSim(spawnInterval = INTERVAL) {
  simTime += FIXED_DT;
  if (phase === 'play' && simTime >= nextSpawn) {
    spawnCushion(simTime);
    nextSpawn += spawnInterval;
  }
  world.step(FIXED_DT);
  if (phase === 'play' && spawned >= 30) {
    let settledTop = 0;
    for (const b of blobs) {
      if (simTime - b.spawnedAt > 2.8 && b.body.velocity.lengthSquared() < 0.2) {
        b.body.updateAABB();
        if (b.body.aabb.upperBound.y > settledTop) settledTop = b.body.aabb.upperBound.y;
      }
    }
    if (settledTop > H || spawned >= 150) {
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

/** Fast-forwards the physics pile when ?start=N is provided. */
function skipTo(n: number) {
  if (n <= 0) return;
  const target = Math.min(n, 130);
  const solver = world.solver as CANNON.GSSolver;
  const prevIter = solver.iterations;
  solver.iterations = 4;
  const fastDt = FIXED_DT * 2;
  while (spawned < target && phase === 'play') {
    simTime += fastDt;
    if (simTime >= nextSpawn) {
      spawnCushion(simTime);
      nextSpawn += 0.55;
    }
    world.step(fastDt);
  }
  const settleUntil = simTime + 1.6;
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

// ---------- loop ----------
interface View { cam: THREE.PerspectiveCamera; name: string; x: number; y: number; w: number; h: number }
let views: View[] = [];

function layout() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h);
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
    v.cam.aspect = v.w / v.h;
    v.cam.updateProjectionMatrix();
  }
  const px = Math.min(...views.map((v) => Math.min(v.w, v.h))) * renderer.getPixelRatio();
  for (const s of snows) (s.points.material as THREE.PointsMaterial).size = (px / 480) * s.scale;
  sparkMat.size = px / 220;
}
addEventListener('resize', layout);
layout();

let paused = false;
addEventListener('keydown', (e) => {
  if (e.key === ' ' && epochMs === null) paused = !paused;
  else if ((e.key === 'r' || e.key === 'R') && epochMs === null) reset(gameTime);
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
  const t = gameTime;

  // If clock correction moved target time behind simTime, reset and catch up cleanly.
  if (AUTO_SYNC && simTime > t + 0.5) resetSimToEpochZero();

  // Catch up silently (without rendering fast-forward frames) when joining mid-window.
  if (!paused && epochMs !== null && simTime + 0.5 < t) {
    const deadline = performance.now() + 12;
    while (simTime + FIXED_DT <= t && performance.now() < deadline) stepSim();
    if (simTime + 0.5 < t) {
      requestAnimationFrame(tick);
      return;
    }
  }

  if (!paused) {
    let steps = 0;
    while (simTime + FIXED_DT <= t && steps < 60) {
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

    // Update cushion cell centers so snowflakes can softly bounce off and settle on cushions.
    const tmpVec = new CANNON.Vec3();
    const cellsX: number[] = [];
    const cellsY: number[] = [];
    const cellsZ: number[] = [];
    for (const b of blobs) {
      b.body.updateAABB();
      for (let j = 0; j < b.body.shapeOffsets.length; j++) {
        b.body.pointToWorldFrame(b.body.shapeOffsets[j], tmpVec);
        cellsX.push(tmpVec.x);
        cellsY.push(tmpVec.y);
        cellsZ.push(tmpVec.z);
      }
    }
    const nCells = cellsX.length;

    const sdt = dt * SPEED;
    for (const s of snows) {
      const p = s.points.geometry.attributes.position as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      const v = s.vel;
      const rest = s.rest;
      for (let i = 0; i < s.speed.length; i++) {
        const i3 = i * 3;
        if (rest[i] > 0) {
          rest[i] -= sdt;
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
          if (rest[i] <= 0) {
            a[i3] = (Math.random() - 0.5) * 14;
            a[i3 + 1] = H + 1.5 + Math.random() * 4;
            a[i3 + 2] = (Math.random() - 0.5) * 14;
            v[i3] = 0;
            v[i3 + 1] = -s.speed[i];
            v[i3 + 2] = 0;
            rest[i] = 0;
          } else if (!supported) {
            rest[i] = 0;
            v[i3 + 1] = -s.speed[i];
          }
          continue;
        }

        v[i3] *= 0.94;
        v[i3 + 2] *= 0.94;
        v[i3 + 1] += (-s.speed[i] - v[i3 + 1]) * Math.min(1, sdt * 3.5);
        a[i3] += (v[i3] + Math.sin(t * 0.7 + s.phase[i]) * 0.22) * sdt;
        a[i3 + 1] += v[i3 + 1] * sdt;
        a[i3 + 2] += v[i3 + 2] * sdt;

        const sx = a[i3];
        const sy = a[i3 + 1];
        const sz = a[i3 + 2];
        if (v[i3 + 1] < 0 && sy > 0.2 && sy < H + 0.5 && Math.abs(sx) < W / 2 && Math.abs(sz) < D / 2) {
          for (let c = 0; c < nCells; c++) {
            const dy = sy - cellsY[c];
            if (dy < 0.22 || dy > 0.56) continue;
            const dx = sx - cellsX[c];
            const dz = sz - cellsZ[c];
            const r2 = dx * dx + dz * dz;
            if (r2 < 0.23) {
              if (Math.random() < 0.58) {
                a[i3 + 1] = cellsY[c] + Math.sqrt(Math.max(0.04, 0.26 - r2));
                v[i3] = v[i3 + 1] = v[i3 + 2] = 0;
                rest[i] = 2.5 + Math.random() * 3.5;
              } else {
                v[i3] = (Math.random() - 0.5) * 1.4;
                v[i3 + 1] = 0.75 + Math.random() * 0.85;
                v[i3 + 2] = (Math.random() - 0.5) * 1.4;
              }
              break;
            }
          }
        }

        if (a[i3 + 1] < -1.0) {
          a[i3] = (Math.random() - 0.5) * 14;
          a[i3 + 1] = H + 1.5 + Math.random() * 4;
          a[i3 + 2] = (Math.random() - 0.5) * 14;
          v[i3] = 0;
          v[i3 + 1] = -s.speed[i];
          v[i3 + 2] = 0;
        }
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
