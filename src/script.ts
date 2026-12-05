import {
  Board,
  D,
  extent,
  H,
  HS,
  Kind,
  landingY,
  ORIENTATIONS,
  W,
  type Shape,
} from './game';

export const Color = {
  Red: 0,
  Gold: 1,
  Green: 2,
  Candy: 3,
  Ice: 4,
  Berry: 5,
  Cream: 6,
  Pine: 7,
} as const;

const PALETTE = [
  Color.Red,
  Color.Cream,
  Color.Green,
  Color.Gold,
  Color.Candy,
  Color.Berry,
  Color.Ice,
  Color.Pine,
];

export interface Step {
  shape: Shape;
  x: number;
  y: number;
  z: number;
  color: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pairs of true 3D pieces (Tripod / ScrewR / ScrewL) that interlock to fill a 2×2×2 block. */
function make2x2x2Pairs(): [Shape, Shape][] {
  const kinds = [Kind.Tripod, Kind.ScrewR, Kind.ScrewL];
  const pairs: [Shape, Shape][] = [];
  for (const k of kinds) {
    for (const a of ORIENTATIONS[k]) {
      const [ax, ay, az] = extent(a);
      if (ax > 2 || ay > 2 || az > 2) continue;
      // Must be able to rest on y=0 with no overhang below it in the empty 2x2x2.
      const aSet = new Set(a.map((c) => c.join(',')));
      const bCells: [number, number, number][] = [];
      for (let y = 0; y < 2; y++)
        for (let z = 0; z < 2; z++)
          for (let x = 0; x < 2; x++) if (!aSet.has(`${x},${y},${z}`)) bCells.push([x, y, z]);
      // Check that 'a' can land at y=0 on empty floor, and 'b' can land at y=0 after 'a' is placed.
      const h0 = new Int32Array(W * D);
      if (landingY(h0, a, 0, 0) !== 0) continue;
      const bBoard = new Board();
      bBoard.place(a, 0, 0, 0, 0);
      const h1 = bBoard.heights();
      if (landingY(h1, bCells, 0, 0) !== 0) continue;
      pairs.push([a, bCells]);
    }
  }
  return pairs;
}

/**
 * Seeded-random 3D Tetris run:
 * - True 3D shapes spanning X, Y and Z.
 * - Drops in random order across the full 10×10 well, clearing planes along the way,
 *   then naturally stacking up across the whole well until reaching the sky.
 */
export function buildScript(seed = 2612): Step[] {
  const rand = rng(seed);
  let lastColor = -1;
  const pickColor = () => {
    let c = PALETTE[Math.floor(rand() * PALETTE.length)];
    if (c === lastColor)
      c = PALETTE[(PALETTE.indexOf(c) + 1 + Math.floor(rand() * (PALETTE.length - 1))) % PALETTE.length];
    lastColor = c;
    return c;
  };

  const board = new Board();
  const steps: Step[] = [];
  const pairs = make2x2x2Pairs();
  const heights = new Int32Array(W * D);

  // Phase 1: 25 interlocking 3D pairs (50 pieces) across the 10×10 floor, dropped in random order.
  // Hold back the final partner briefly while a few upper 3D pieces land elsewhere, so when the
  // planes clear, those upper cushions visibly drop down to the ground.
  const queue: { shape: Shape; x: number; z: number; order: number }[] = [];
  for (let bz = 0; bz < D; bz += 2) {
    for (let bx = 0; bx < W; bx += 2) {
      const [a, b] = pairs[Math.floor(rand() * pairs.length)];
      const tA = rand();
      const tB = tA + 0.05 + rand() * 0.95; // b always arrives after its partner a
      queue.push({ shape: a, x: bx, z: bz, order: tA });
      queue.push({ shape: b, x: bx, z: bz, order: tB });
    }
  }
  queue.sort((u, v) => u.order - v.order);

  const shapes3D = [
    Kind.Tripod,
    Kind.ScrewR,
    Kind.ScrewL,
    Kind.Arch3D,
    Kind.Stair3D,
    Kind.BendT3D,
    Kind.TowerL3D,
    Kind.StepS3D,
  ];

  const finalPartner = queue.pop()!;
  for (const item of queue) {
    board.heights(heights);
    const y = landingY(heights, item.shape, item.x, item.z);
    const color = pickColor();
    board.place(item.shape, item.x, y, item.z, color);
    steps.push({ shape: item.shape, x: item.x, y, z: item.z, color });
    const full = board.fullPlanes();
    if (full.length) board.removePlanes(full);
  }

  // Drop 6 upper 3D pieces on top of the completed columns (avoiding finalPartner's 2×2 spot).
  for (let n = 0; n < 6; n++) {
    board.heights(heights);
    const kind = shapes3D[Math.floor(rand() * shapes3D.length)];
    const orients = ORIENTATIONS[kind];
    const shape = orients[Math.floor(rand() * orients.length)];
    const [ex, ey, ez] = extent(shape);
    for (let tries = 0; tries < 40; tries++) {
      const x = Math.floor(rand() * (W - ex + 1));
      const z = Math.floor(rand() * (D - ez + 1));
      const overlapsFinal =
        x < finalPartner.x + 2 && x + ex > finalPartner.x && z < finalPartner.z + 2 && z + ez > finalPartner.z;
      if (overlapsFinal) continue;
      const y = landingY(heights, shape, x, z);
      if (y < 2 || y + ey > HS) continue;
      const color = pickColor();
      board.place(shape, x, y, z, color);
      steps.push({ shape, x, y, z, color });
      break;
    }
  }

  // Now drop finalPartner to complete & clear planes 0 and 1, dropping the upper pieces down!
  {
    board.heights(heights);
    const y = landingY(heights, finalPartner.shape, finalPartner.x, finalPartner.z);
    const color = pickColor();
    board.place(finalPartner.shape, finalPartner.x, y, finalPartner.z, color);
    steps.push({ shape: finalPartner.shape, x: finalPartner.x, y, z: finalPartner.z, color });
    const full = board.fullPlanes();
    if (full.length) board.removePlanes(full);
  }

  // Phase 2: pure seeded-random 3D polycubes stacking naturally across all 10×10 columns until reaching the sky.

  while (steps.length < 185) {
    board.heights(heights);
    let maxH = 0;
    for (let i = 0; i < heights.length; i++) if (heights[i] > maxH) maxH = heights[i];
    if (maxH > H) break;

    const kind = shapes3D[Math.floor(rand() * shapes3D.length)];
    const orients = ORIENTATIONS[kind];
    const shape = orients[Math.floor(rand() * orients.length)];
    const [ex, ey, ez] = extent(shape);

    let bestX = 0, bestZ = 0, bestY = 0, bestScore = Infinity;
    for (let tries = 0; tries < 18; tries++) {
      const x = Math.floor(rand() * (W - ex + 1));
      const z = Math.floor(rand() * (D - ez + 1));
      const y = landingY(heights, shape, x, z);
      if (y + ey > HS) continue;
      let holes = 0;
      for (const [cx, cy, cz] of shape) {
        if (shape.some((o) => o[0] === cx && o[2] === cz && o[1] < cy)) continue;
        holes += y + cy - heights[x + cx + W * (z + cz)];
      }
      const score = y * 1.35 + holes * 0.65 + rand() * 2.0;
      if (score < bestScore) {
        bestScore = score;
        bestX = x;
        bestZ = z;
        bestY = y;
      }
    }

    const color = pickColor();
    board.place(shape, bestX, bestY, bestZ, color);
    steps.push({ shape, x: bestX, y: bestY, z: bestZ, color });
    const full = board.fullPlanes();
    if (full.length) board.removePlanes(full);
  }

  return steps;
}
