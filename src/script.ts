import { columnHeights, D, H, HS, idx, Kind, ORIENTATIONS, W, type Shape } from './game';

export const Color = {
  Red: 0,
  Gold: 1,
  Green: 2,
  Candy: 3,
  Ice: 4,
  Berry: 5,
  Silver: 6,
  Holly: 7,
  Pine: 8,
  Fir: 9,
} as const;

export interface Step {
  shape: Shape;
  x: number;
  y: number;
  z: number;
  color: number;
}

type Region = (x: number, y: number, z: number) => boolean;

interface TileOptions {
  kinds: number[];
  flatOnly?: boolean;
  /** Lets a piece bridge an open hole, as long as it still rests on something. */
  allowHoles?: boolean;
  color: (kind: number, n: number) => number;
}

const LAYER_COLORS = [Color.Red, Color.Gold, Color.Green, Color.Candy, Color.Ice];

/**
 * Exact-covers a region with pieces that can each be dropped straight from the sky,
 * filling cells in reading order: bottom-up, back-to-front, left-to-right.
 */
function tile(occ: Uint8Array, region: Region, opts: TileOptions): Step[] {
  const order: number[][] = [];
  for (let y = 0; y < HS; y++)
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) if (region(x, y, z)) order.push([x, y, z]);

  const heights = new Int32Array(W * D);
  const steps: Step[] = [];
  let budget = 200_000;

  const fits = (shape: Shape, x: number, y: number, z: number) => {
    for (const [cx, cy, cz] of shape) {
      const px = x + cx, py = y + cy, pz = z + cz;
      if (px < 0 || pz < 0 || py < 0 || px >= W || pz >= D || py >= HS) return false;
      if (!region(px, py, pz) || occ[idx(px, py, pz)]) return false;
    }
    columnHeights(occ, heights);
    let resting = false;
    for (const [cx, cy, cz] of shape) {
      if (shape.some((o) => o[0] === cx && o[2] === cz && o[1] < cy)) continue;
      const h = heights[x + cx + W * (z + cz)];
      if (h > y + cy) return false; // blocked from above
      if (h === y + cy) resting = true;
      else if (!opts.allowHoles) return false;
    }
    return resting;
  };

  const solve = (from: number): boolean => {
    let i = from;
    while (i < order.length && occ[idx(order[i][0], order[i][1], order[i][2])]) i++;
    if (i === order.length) return true;
    if (--budget < 0) return false;
    const [x, y, z] = order[i];
    const n = steps.length;
    const kinds = opts.kinds.map((_, k) => opts.kinds[(k + n) % opts.kinds.length]);
    for (const kind of kinds)
      for (const shape of ORIENTATIONS[kind]) {
        if (opts.flatOnly && shape.some((c) => c[1] !== 0)) continue;
        const [ax, ay, az] = shape[0];
        const px = x - ax, py = y - ay, pz = z - az;
        if (!fits(shape, px, py, pz)) continue;
        for (const [cx, cy, cz] of shape) occ[idx(px + cx, py + cy, pz + cz)] = 1;
        steps.push({ shape, x: px, y: py, z: pz, color: opts.color(kind, n) });
        if (solve(i + 1)) return true;
        steps.pop();
        for (const [cx, cy, cz] of shape) occ[idx(px + cx, py + cy, pz + cz)] = 0;
      }
    return false;
  };

  if (!solve(0)) throw new Error('could not tile region');
  return steps;
}

const square = (y0: number, y1: number, lo: number, hi: number): Region => (x, y, z) =>
  y >= y0 && y < y1 && x >= lo && x < hi && z >= lo && z < hi;

/** Two 2x2 windows left open in the second floor, filled after the plane above clears. */
const WINDOWS = [
  [2, 2],
  [6, 6],
];
const inWindow = (x: number, z: number) => WINDOWS.some(([wx, wz]) => x >= wx && x < wx + 2 && z >= wz && z < wz + 2);

/** The whole choreographed run, played in order. */
export function buildScript(): Step[] {
  const occ = new Uint8Array(W * HS * D);
  const flat = [Kind.I, Kind.L, Kind.T, Kind.S, Kind.O];
  const layerColor = (kind: number) => LAYER_COLORS[kind];
  const clear = (y: number) => {
    occ.copyWithin(y * W * D, (y + 1) * W * D);
    occ.fill(0, (HS - 1) * W * D);
  };
  const steps: Step[] = [];

  // Stage 1: one full floor that clears.
  steps.push(...tile(occ, square(0, 1, 0, W), { kinds: flat, flatOnly: true, color: layerColor }));
  clear(0);

  // Stage 2: a windowed floor, a full plane on top that clears, then the windows close.
  steps.push(
    ...tile(occ, (x, y, z) => y === 0 && !inWindow(x, z), { kinds: flat, flatOnly: true, color: layerColor }),
  );
  steps.push(
    ...tile(occ, square(1, 2, 0, W), { kinds: flat, flatOnly: true, allowHoles: true, color: layerColor }),
  );
  clear(1);
  steps.push(
    ...tile(occ, (x, y, z) => y === 0 && inWindow(x, z), { kinds: [Kind.O], flatOnly: true, color: () => Color.Gold }),
  );
  clear(0);

  // Stage 3: a stepped tree of 2-high tiers, topped by a star that pokes through the sky.
  // The base spans the full well; a hidden 2x2 shaft in its core keeps those planes from clearing.
  const greens = [Color.Pine, Color.Fir, Color.Green, Color.Holly];
  const ornaments = [Color.Red, Color.Gold, Color.Candy, Color.Silver, Color.Berry];
  const all = [Kind.L, Kind.T, Kind.S, Kind.ScrewR, Kind.I, Kind.Tripod, Kind.ScrewL, Kind.O];
  let tier = 0;
  const core = (x: number, z: number) => Math.abs(x - (W - 1) / 2) < 1 && Math.abs(z - (D - 1) / 2) < 1;
  for (let half = W / 2; half >= 2; half--, tier++) {
    const lo = W / 2 - half;
    const box = square(tier * 2, tier * 2 + 2, lo, W / 2 + half);
    const color = (_: number, n: number) => (n % 5 === 2 ? ornaments[(n + tier) % ornaments.length] : greens[tier]);
    if (tier === 0)
      for (let y = 0; y < 2; y++)
        steps.push(...tile(occ, (x, py, z) => py === y && box(x, py, z) && !core(x, z), { kinds: flat, flatOnly: true, color }));
    else steps.push(...tile(occ, box, { kinds: all, allowHoles: tier === 1, color }));
  }
  const vertical = ORIENTATIONS[Kind.I].find((s) => s.every((c) => c[0] === 0 && c[2] === 0))!;
  steps.push({ shape: vertical, x: W / 2 - 1, y: tier * 2, z: D / 2 - 1, color: Color.Gold });
  if (tier * 2 + 4 <= H) throw new Error('the star must reach the sky');
  return steps;
}
