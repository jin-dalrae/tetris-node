export const W = 10;
export const D = 10;
/** The sky line: a stack that pokes above it ends the run. */
export const H = 10;
/** Storage height, so the final piece can poke through the sky. */
export const HS = H + 4;

export type Cell = readonly [x: number, y: number, z: number];
export type Shape = readonly Cell[];

// Classic flat tetrominoes plus the three 3D pieces from Blockout.
const BASE_SHAPES: Shape[] = [
  [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], // I
  [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]], // O
  [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 0, 1]], // L
  [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 0, 1]], // T
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [2, 0, 1]], // S
  [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], // tripod
  [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]], // right screw
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [1, 1, 1]], // left screw
];

export const Kind = { I: 0, O: 1, L: 2, T: 3, S: 4, Tripod: 5, ScrewR: 6, ScrewL: 7 } as const;

function normalize(cells: Shape): Shape {
  const mx = Math.min(...cells.map((c) => c[0]));
  const my = Math.min(...cells.map((c) => c[1]));
  const mz = Math.min(...cells.map((c) => c[2]));
  return cells
    .map((c) => [c[0] - mx, c[1] - my, c[2] - mz] as const)
    .sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
}

const key = (s: Shape) => s.map((c) => c.join(',')).join(';');
const rotX = (s: Shape): Shape => s.map(([x, y, z]) => [x, -z, y] as const);
const rotY = (s: Shape): Shape => s.map(([x, y, z]) => [z, y, -x] as const);

function allOrientations(base: Shape): Shape[] {
  const seen = new Map<string, Shape>();
  const queue = [normalize(base)];
  while (queue.length) {
    const s = queue.pop()!;
    const k = key(s);
    if (seen.has(k)) continue;
    seen.set(k, s);
    queue.push(normalize(rotX(s)), normalize(rotY(s)));
  }
  return [...seen.values()];
}

export const ORIENTATIONS: Shape[][] = BASE_SHAPES.map(allOrientations);

export function extent(s: Shape): Cell {
  return [
    Math.max(...s.map((c) => c[0])) + 1,
    Math.max(...s.map((c) => c[1])) + 1,
    Math.max(...s.map((c) => c[2])) + 1,
  ];
}

export const idx = (x: number, y: number, z: number) => x + W * (z + D * y);

export class Board {
  /** 0 = empty, otherwise color + 1. */
  cells = new Uint8Array(W * HS * D);

  get(x: number, y: number, z: number) {
    return this.cells[idx(x, y, z)];
  }

  clear() {
    this.cells.fill(0);
  }

  heights(out = new Int32Array(W * D)) {
    return columnHeights(this.cells, out);
  }

  place(shape: Shape, x: number, y: number, z: number, color: number) {
    for (const [cx, cy, cz] of shape) this.cells[idx(x + cx, y + cy, z + cz)] = color + 1;
  }

  fullPlanes(): number[] {
    return fullPlanes(this.cells);
  }

  /** Removes the given planes and drops everything above them. */
  removePlanes(planes: number[]) {
    removePlanes(this.cells, planes);
  }
}

export function columnHeights(cells: Uint8Array, out: Int32Array) {
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      let h = 0;
      for (let y = HS - 1; y >= 0; y--)
        if (cells[idx(x, y, z)]) {
          h = y + 1;
          break;
        }
      out[x + W * z] = h;
    }
  return out;
}

export function fullPlanes(cells: Uint8Array): number[] {
  const planes: number[] = [];
  const n = W * D;
  for (let y = 0; y < HS; y++) {
    let full = true;
    for (let i = y * n; i < (y + 1) * n; i++)
      if (!cells[i]) {
        full = false;
        break;
      }
    if (full) planes.push(y);
  }
  return planes;
}

export function removePlanes(cells: Uint8Array, planes: number[]) {
  if (!planes.length) return;
  const n = W * D;
  const removed = new Set(planes);
  let dst = 0;
  for (let y = 0; y < HS; y++) {
    if (removed.has(y)) continue;
    if (dst !== y) cells.copyWithin(dst * n, y * n, (y + 1) * n);
    dst++;
  }
  cells.fill(0, dst * n);
}

export function landingY(heights: Int32Array, shape: Shape, x: number, z: number) {
  let y = 0;
  for (const [cx, cy, cz] of shape) y = Math.max(y, heights[x + cx + W * (z + cz)] - cy);
  return y;
}
