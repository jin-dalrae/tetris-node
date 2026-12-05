# Cushion Tetris 3D · NODE LED Cube

A generative Christmas 3D art installation built for a suspended four-sided LED cube (**NODE · Track 1 · Generative Art**).

**Live deployment:** [https://cushion-tetris.pages.dev](https://cushion-tetris.pages.dev)

![Cushion Tetris 3D preview](assets/preview.png)

## Concept & Visuals

Soft, stuffed-felt 3D polycube cushions tumble from the sky, spin freely in 3D, bounce off each other, and pile up organically inside a 10 × 10 × 10 open-top cube.

- **Stuffed-felt 3D cushions:** Each piece is built from a true 3D polycube (tripods, left/right screws, 3D arches, stairs, snakes, bends) merged into a single watertight outer shell and Laplacian-smoothed into a plump, foldless plush pillow with breathing space between pieces.
- **Custom Three.js plush shader:** Procedural multi-scale wool-felt fiber noise, downy Fresnel rim fuzz, warm bounce lighting, and continuous 3D candy-cane stripes in a cozy Christmas palette (red, holly green, pine, gold, ice blue, berry, cream, and candy-cane).
- **Four orthographic cube faces:** Four perspective-free orthographic cameras (`front`, `right`, `back`, `left`) look straight into the 10 × 10 × 10 well, framed edge-to-edge in 1280 × 1280 squares. Twilight depth fog, soft shadows, and sparse snow give depth without perspective distortion.

## Physics & Loop

- **Deterministic rigid-body simulation (`cannon-es`):** Fixed 60 Hz stepping with a seeded PRNG keeps all four LED cube faces in exact lockstep.
- **Free fall & tumble:** A cushion drops every 5 seconds with random 3D orientation and spin, bouncing with damped hops and a subtle squash-and-stretch spring on impact before settling into gaps.
- **Sky burst & restart:** Once settled cushions reach the top of the 10 × 10 × 10 cube, the pile pauses briefly, bursts into snow sparkles, and restarts from an empty well.

## Exhibition Surfaces & Launcher

The front page (`index.html`) serves as the exhibition launcher for all 5 NODE surfaces:

| Surface | Resolution | Aspect |
| --- | --- | --- |
| Entrance LED wall (`wall.html`) | 8640 × 2448 | 32:9 |
| LED cube, side 1 (`front`) | 1280 × 1280 | 1:1 |
| LED cube, side 2 (`right`) | 1280 × 1280 | 1:1 |
| LED cube, side 3 (`back`) | 1280 × 1280 | 1:1 |
| LED cube, side 4 (`left`) | 1280 × 1280 | 1:1 |

![Entrance LED wall preview](assets/wall-preview.png)

- **Open 4 LED cube windows:** Launches `front`, `right`, `back`, and `left` at 1280 × 1280 with a shared `epoch` start timestamp so all four faces play in sync. Move each window onto its LED output and press `F` for fullscreen.
- **Open Entrance LED wall (8640 × 2448):** Launches `wall.html` — a 3-deep layered wall (35.3 × 10 × 3) that starts half-stacked across the full width, with cushions tumbling down and spinning left/right only (Z-axis rotation locked to the wall plane).
- **Open one 5120 × 1280 strip:** Launches all four cube faces side by side in a single window for hardware cropping.

### URL Parameters (`side.html`)

| Parameter | Default | Description |
| --- | --- | --- |
| `view` | *(all four)* | Single face: `front`, `right`, `back`, or `left` |
| `clean` | *(off)* | Hides corner labels and keyboard hint |
| `epoch` | *(none)* | Shared Unix timestamp (ms) for multi-window sync |
| `interval` | `5` | Seconds between falling cushions |
| `speed` | `1` | Playback speed multiplier |
| `start` | `0` | Pre-fill the well with `N` settled cushions on load |
| `seed` | `2612` | Deterministic random seed |

### Keyboard Controls

- `F` — Toggle fullscreen
- `H` — Toggle HUD labels
- `Space` — Pause / resume (standalone mode)
- `R` — Burst and reset (standalone mode)

## Development & Deployment

```bash
npm install
npm run dev       # Local dev server
npm run build     # Type-check + production bundle in dist/
```

Deploy to Cloudflare Pages:

```bash
npx wrangler pages deploy dist --project-name cushion-tetris --branch main
```
