# Cushion Tetris 3D · NODE LED Cube & Entrance Wall

A generative Christmas 3D art installation built for **NODE** in Palo Alto (**Human in the Loop Hackathon · Exhibition 1**).

**Live deployment:** [https://cushion-tetris.pages.dev](https://cushion-tetris.pages.dev)

> **Come see it in person — Google folks welcome!**
> Visiting Palo Alto? Drop by **NODE** on **Sunday, December 6, 1:00–3:00 PM PST** to experience Cushion Tetris 3D live on the suspended 4-sided LED cube and the 8640 × 2448 Entrance LED wall.

![Cushion Tetris 3D preview](assets/preview.png)

## Concept & Visuals

What happens when Tetris lets go of the grid? Soft, stuffed-felt 3D cushions in jewel-tone holiday velvet tumble freely from the sky, bounce off one another, and pile into a cozy winter heap while fine snow drifts and settles across their folds.

This year's Christmas gifts are stacking here not for you to carry home, but as a reminder that you don't have to fit into a mold or clear every row. If Tetris blocks were our holiday gifts, they would spin freely, bounce softly off each other, and land wherever gravity takes them. Don't try to match them—watching the cushions stack irregularly and letting go of the urge to make everything line up, somewhere you can truly rest, is this Christmas gift from me and NODE.

- **Stuffed-felt 3D cushions:** Each piece is built from a true 3D polycube (tripods, left/right screws, 3D arches, stairs, snakes, bends) merged into a single watertight outer shell and Laplacian-smoothed into a plump, foldless plush pillow with breathing space between pieces.
- **Custom Three.js plush shader (Jewel-Tone Velvet):** Procedural multi-scale wool-felt fiber noise, downy Fresnel rim fuzz, rich shadow contrast, and continuous 3D candy-cane stripes in deep ruby, emerald, midnight teal-blue, burnished gold, plum, and warm champagne against a pure void-black `#000000` LED background with falling snow.
- **Four cube faces with subtle perspective & interactive snow:** Four cameras (`front`, `right`, `back`, `left`) look straight into the 10 × 10 × 10 well with gentle 11° perspective, light soft shadows, and subtle depth fog, framed edge-to-edge in 1280 × 1280 squares with zero HUD text. Fine snowflakes bounce off and briefly dust the tops of the cushions as they fall.

## Physics, World-Clock Sync & Loop

- **Deterministic rigid-body simulation (`cannon-es`):** Fixed 60 Hz stepping with a seeded PRNG keeps all four LED cube faces in exact lockstep.
- **Automatic UTC world-clock sync:** All five exhibition surfaces (`front`, `right`, `back`, `left`, and the Entrance wall) automatically align to the same 10-minute UTC window and calibrate against the origin's UTC `Date` header so separate exhibition machines stay locked together even if a local clock is skewed.
- **Free fall & tumble:** The 10 × 10 × 10 cube starts with 20 cushions already settled on the ground; new cushions drop every 5 seconds with random 3D orientation and spin, bouncing with damped hops and a subtle squash-and-stretch spring on impact.
- **Sky burst & restart:** Once settled cushions reach the top of the 10 × 10 × 10 cube, the pile pauses briefly, bursts into snow sparkles, and restarts cleanly.

## Exhibition Surfaces & Launcher

The front page (`index.html`) serves as the exhibition launcher for all 5 NODE surfaces, and `/live` auto-routes wide windows to the Entrance wall and square windows to the LED cube:

| Surface | Resolution | Aspect | Direct URL |
| --- | --- | --- | --- |
| Entrance LED wall (`wall.html`) | 8640 × 2448 | 32:9 | `/wall?clean` |
| LED cube, side 1 (`front`) | 1280 × 1280 | 1:1 | `/side?view=front&clean` |
| LED cube, side 2 (`right`) | 1280 × 1280 | 1:1 | `/side?view=right&clean` |
| LED cube, side 3 (`back`) | 1280 × 1280 | 1:1 | `/side?view=back&clean` |
| LED cube, side 4 (`left`) | 1280 × 1280 | 1:1 | `/side?view=left&clean` |

![Entrance LED wall preview](assets/wall-preview.png)

- **Open 4 LED cube windows:** Launches `front`, `right`, `back`, and `left` at 1280 × 1280 with a shared `epoch` start timestamp so all four faces play in sync. Move each window onto its LED output and press `F` for fullscreen.
- **Open Entrance LED wall (8640 × 2448):** Launches `wall.html` — a 3-deep layered wall (35.3 × 10 × 3) that starts half-stacked across the full width, with cushions tumbling down and spinning freely in 3D.
- **Open one 5120 × 1280 strip:** Launches all four cube faces side by side in a single window for hardware cropping.

### URL Parameters (`side.html` / `wall.html`)

| Parameter | Default | Description |
| --- | --- | --- |
| `view` | *(all four)* | Single cube face: `front`, `right`, `back`, or `left` |
| `palette` | `c` | Color palette (`a`, `b`, `c` Jewel-Tone Velvet, or `d`) |
| `epoch` | *(auto UTC)* | Explicit Unix timestamp (ms) for manual sync |
| `nosync` | *(off)* | Disable automatic 10-minute UTC world-clock sync |
| `interval` | `5` (`2.5` wall) | Seconds between falling cushions |
| `speed` | `1` | Playback speed multiplier |
| `start` | `20` (`85` wall) | Pre-fill with `N` settled cushions on load |
| `seed` | `2612` | Deterministic random seed |

### Keyboard Controls

- `F` — Toggle fullscreen
- `Space` — Pause / resume (when `?nosync` is set)
- `R` — Burst and reset (when `?nosync` is set)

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
