import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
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
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSeam;\nvarying vec3 vPlushPos;\nvarying float vSeam;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPlushPos = position;\nvSeam = aSeam;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFuzzColor;
        ${stripeColor ? 'uniform vec3 uStripeColor;' : ''}
        varying vec3 vPlushPos;
        varying float vSeam;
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
        // Multi-scale wool-felt fiber texture + downy Fresnel fuzz + quilted stitch crease shadow.
        float f1 = plushNoise(vPlushPos * 24.0);
        float f2 = plushNoise(vPlushPos * 58.0);
        float f3 = plushNoise(vPlushPos * 130.0);
        float felt = f1 * 0.45 + f2 * 0.35 + f3 * 0.20;
        float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.1);
        gl_FragColor.rgb *= (0.91 + 0.18 * felt);
        gl_FragColor.rgb *= (1.0 - vSeam * 0.28);
        gl_FragColor.rgb += uFuzzColor * rim * (0.26 + 0.18 * f2) * (1.0 - vSeam * 0.6);
        gl_FragColor.rgb += diffuseColor.rgb * 0.07;
        #include <dithering_fragment>
        `,
      );
  };
  mat.customProgramCacheKey = () => `felt-plush-v3-${fuzzHex}-${opts.stripeHex ?? ''}`;
  return mat;
}

const MATERIALS: THREE.MeshPhysicalMaterial[] = [];
MATERIALS[Color.Red] = plushMaterial('#e84558', '#ffb3bd');
MATERIALS[Color.Gold] = plushMaterial('#f5bf56', '#fff0c4', { extra: { roughness: 0.78 } });
MATERIALS[Color.Green] = plushMaterial('#38a875', '#a8f0c8');
MATERIALS[Color.Candy] = plushMaterial('#fff4e8', '#ffe5e9', { stripeHex: '#e8485c' });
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

const geometryCache = new Map<string, THREE.BufferGeometry>();

const FACES: { n: Vec3; o: Vec3; u: Vec3; v: Vec3 }[] = [
  { n: [1, 0, 0], o: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { n: [-1, 0, 0], o: [0, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], o: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { n: [0, -1, 0], o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], o: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], o: [0, 0, 0], u: [0, 1, 0], v: [1, 0, 0] },
];

/**
 * Builds ONE continuous stuffed-felt pillow shell for a 3D polycube:
 * 1. Extracts only exposed outer faces as a single watertight subdivided mesh.
 * 2. Applies volume-preserving Taubin smoothing to round corners and fillet inner elbows.
 * 3. Presses shallow quilted stitch seams along internal cell boundaries and puffs cell centers.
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
  const at = (x: number, y: number, z: number) => has.has(`${x},${y},${z}`);
  const SUB = 8;

  const vertMap = new Map<string, number>();
  const px: number[] = [];
  const py: number[] = [];
  const pz: number[] = [];
  const seamArr: number[] = [];
  const puffArr: number[] = [];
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
      seamArr.push(0);
      puffArr.push(0);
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
      // Check which edges of this exposed face border a coplanar neighbor cell (quilted stitch seam).
      const seamU0 = at(cx - u[0], cy - u[1], cz - u[2]) && !at(cx - u[0] + n[0], cy - u[1] + n[1], cz - u[2] + n[2]);
      const seamU1 = at(cx + u[0], cy + u[1], cz + u[2]) && !at(cx + u[0] + n[0], cy + u[1] + n[1], cz + u[2] + n[2]);
      const seamV0 = at(cx - v[0], cy - v[1], cz - v[2]) && !at(cx - v[0] + n[0], cy - v[1] + n[1], cz - v[2] + n[2]);
      const seamV1 = at(cx + v[0], cy + v[1], cz + v[2]) && !at(cx + v[0] + n[0], cy + v[1] + n[1], cz + v[2] + n[2]);

      const gridIds: number[][] = [];
      for (let i = 0; i <= SUB; i++) {
        const row: number[] = [];
        const s = i / SUB;
        for (let j = 0; j <= SUB; j++) {
          const t = j / SUB;
          const gx = (cx + o[0]) * SUB + i * u[0] + j * v[0];
          const gy = (cy + o[1]) * SUB + i * u[1] + j * v[1];
          const gz = (cz + o[2]) * SUB + i * u[2] + j * v[2];
          const id = getVert(gx, gy, gz);
          row.push(id);

          // Distance to nearest quilted stitch seam on this face.
          let d = 1;
          if (seamU0) d = Math.min(d, s);
          if (seamU1) d = Math.min(d, 1 - s);
          if (seamV0) d = Math.min(d, t);
          if (seamV1) d = Math.min(d, 1 - t);
          if (d < 0.16) {
            const w = (1 - d / 0.16) ** 2;
            if (w > seamArr[id]) seamArr[id] = w;
          }
          // Gentle pillow dome in the middle of each cell face.
          const dome = Math.sin(Math.PI * s) * Math.sin(Math.PI * t);
          if (dome > puffArr[id]) puffArr[id] = dome;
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

  // Volume-preserving Taubin smoothing: rounds outer corners & fillets inner elbows into one plush pillow.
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

  for (let pass = 0; pass < 10; pass++) {
    smoothStep(0.52);
    smoothStep(-0.495);
  }

  // Slight shrink to leave a cozy hairline between separate resting pieces, centered horizontally.
  const ex = Math.max(...rel.map((c) => c[0])) + 1;
  const ey = Math.max(...rel.map((c) => c[1])) + 1;
  const ez = Math.max(...rel.map((c) => c[2])) + 1;
  const posArr = new Float32Array(count * 3);
  const uvArr = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = (px[i] - ex / 2) * 0.97;
    const y = (py[i] - ey / 2) * 0.97 + ey / 2;
    const z = (pz[i] - ez / 2) * 0.97;
    posArr[i * 3] = x;
    posArr[i * 3 + 1] = y;
    posArr[i * 3 + 2] = z;
    // Continuous diagonal UVs so candy-cane stripes flow smoothly across the entire pillow.
    uvArr[i * 2] = (px[i] + pz[i]) * 0.65;
    uvArr[i * 2 + 1] = (py[i] + pz[i] * 0.35) * 0.65;
  }

  geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  geo.setAttribute('aSeam', new THREE.Float32BufferAttribute(seamArr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Indent quilted stitch seams & gently puff each cell's stuffed center + tiny hand-sewn wobble.
  const norm = geo.attributes.normal;
  for (let i = 0; i < count; i++) {
    const x = posArr[i * 3], y = posArr[i * 3 + 1], z = posArr[i * 3 + 2];
    const wobble = 0.009 * Math.sin(x * 7.3 + y * 5.1) * Math.cos(z * 6.7 - y * 4.3);
    const disp = puffArr[i] * 0.028 - seamArr[i] * 0.044 + wobble;
    posArr[i * 3] = x + norm.getX(i) * disp;
    posArr[i * 3 + 1] = y + norm.getY(i) * disp;
    posArr[i * 3 + 2] = z + norm.getZ(i) * disp;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();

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
