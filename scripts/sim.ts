import { Board, H, HS, landingY } from '../src/game';
import { buildScript } from '../src/script';

const steps = buildScript();
const board = new Board();
const events: string[] = [];
steps.forEach((s, i) => {
  const y = landingY(board.heights(), s.shape, s.x, s.z);
  if (y !== s.y) throw new Error(`step ${i}: lands at ${y}, planned ${s.y}`);
  board.place(s.shape, s.x, s.y, s.z, s.color);
  const full = board.fullPlanes();
  if (full.length) events.push(`#${i + 1} clears ${full.join(',')}`);
  board.removePlanes(full);
});
const top = Math.max(...board.heights());
console.log({ pieces: steps.length, events, top, sky: H, storage: HS, over: top > H });
