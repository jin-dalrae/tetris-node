# Cushion Tetris 3D

A 3D Tetris visual for the four sides of the suspended LED cube (1280×1280 each): a 10×10 well of bubbly, cushiony pieces in Christmas colors, seen from the front, right, back and left as orthographic views (no perspective). Each piece is one connected cushion; when a plane clears, pieces cut by it split into their remaining connected parts.

There is no score. A seeded-random run of 170 true 3D plush cushions plays in lockstep across all four sides, dropping one piece every 5 s with gravity. Each piece lands with a damped spring that travels down into the cushions underneath. The back of the well recedes into depth fog.

- **Plane clears:** interlocking 3D pieces fill the bottom two layers in random order while upper pieces land on top; when the full planes clear, those upper cushions drop down to the ground.
- **Stack to the sky:** true 3D shapes (tripods, screws, arches, stairs, snakes) stack naturally across the full 10×10 well until reaching the sky line, then all cushions pop in a sparkle burst and the run restarts. At 5 s per piece, a run lasts about 14 minutes.

## Run

```sh
cd tetris-node
npm install
npm run dev     # http://localhost:5173 (front page; the renderer is side.html)
npm run build   # tsc + vite build into dist/
npm run sim     # checks every step lands where planned and lists the plane clears
```

The front page (`index.html`) describes the piece and has buttons that open the four 1280×1280 side windows, or one 5120×1280 strip, all sharing one `epoch` so they play in lockstep. The renderer (`side.html`) draws the four sides as squares in a row (front, right, back, left). `?view=front|right|back|left` draws a single side full screen; without a shared `epoch`, separate pages are not time-synced.

| Query | Default | Effect |
| --- | --- | --- |
| `interval` | `5` | Seconds between pieces. |
| `speed` | `1` | Time scale for the whole run. |
| `start` | `0` | Jump ahead by placing the first N steps instantly (e.g. `135` = just before the star). |
| `view` | all four | `front`, `right`, `back` or `left` for a single side. |
| `epoch` | none | Shared start time in ms (Unix). Windows with the same epoch stay in sync; pause is disabled. |
| `seed` | `2612` | Seed for snow and sparkle placement. |
| `clean` | off | Hide the labels and key hints. |

| Key | Action |
| --- | --- |
| Space | Pause |
| R | Restart the run |
| F | Fullscreen |
| H | Toggle labels |

## Code

- `src/game.ts`: the board (sky line `H = 10`, storage `HS = 14` so the star can poke through), the 8 pieces and their 3D orientations, and plane clears.
- `src/script.ts`: builds the run. Each region is exact-covered in reading order (bottom-up, back-to-front, left-to-right) with pieces that can drop straight from the sky.
- `src/main.ts`: three.js scene, the two orthographic cameras, gravity drop, damped landing springs, plane pops, snow, sparkles and fairy lights.
