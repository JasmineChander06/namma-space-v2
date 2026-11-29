# Round 2 Codebase Audit -- Namma Space v2

> Generated: 2026-11-28  
> Branch: `round2-backward-path`  
> Last updated: Phase 12 housekeeping (post-merge with `upstream/round2-poi-navigation`)

---

## 1. File-by-File Map

### 1.1 `viewer/` — Web Viewer (Vite + TypeScript, vanilla)

| File | Role |
|------|------|
| `viewer/index.html` | App shell: canvas, crosshair, HUD, minimap, joystick, stats-panel (F3), start-overlay, loading/error overlays, quality buttons, full controls modal (updated Phase 12). Badge: **Phase 12**. |
| `viewer/src/main.ts` | Entry: Three.js `Scene` / `PerspectiveCamera` / `WebGLRenderer` / `SparkRenderer` / `FirstPersonControls` / `Minimap`; loads `scene.json`, `occupancy.json`, `poi.json`, splat; runs POI overlay, POI card, search bar, route renderer, guidance HUD, navigation controller, stats HUD, quality presets. |
| `viewer/src/controls.ts` | `FirstPersonControls`: WASD/arrows, pointer-lock mouse-look, touch virtual joystick, head-bob (`H`), explore-unknown (`U`), walkable-limit toggle, spawn reset (`R`), collision/sliding. |
| `viewer/src/collision.ts` | Pure TS 2D collision (`OccupancyGrid`, `SceneBounds`): `worldToCell`, `isBlocked`, `isCircleBlocked`, `resolveMovement`, `fixSpawnPosition`, `clampToBounds`. Zero Three.js imports. |
| `viewer/src/minimap.ts` | `Minimap`: offscreen canvas cache of occupancy grid, 220 px, player dot + heading arrow, POI pins, authoring mode, category filter, POI click/drag callbacks. `B` toggle. |
| `viewer/src/style.css` | Complete UI CSS (start overlay, loading, error card, stats, minimap, joystick, crosshair, POI card, search bar, guidance HUD, chevron colours). |
| `viewer/src/vite-env.d.ts` | Vite ambient type reference. |
| `viewer/vite.config.ts` | Vite config (`base: "/"`, `root: path.resolve(__dirname)`) with `clean-splats-from-dist` plugin (strips `.ply`/`.splat` from `dist/scene`). |
| `viewer/tsconfig.json` | TypeScript options (`ES2020`, `bundler` resolution, `strict`). |
| `viewer/package.json` | Dependencies: `@sparkjsdev/spark ^2.4.0`, `three ^0.186.1`; DevDeps: `vite ^5.4`, `typescript`, `vitest`, `@types/three`. |
| `viewer/public/_headers` | Cloudflare Pages response headers — **Phase 12 added `/*` COOP/COEP block** (see §4). |
| `viewer/public/scene/scene.json` | Runtime manifest (439 824 splats, `scene.v1.spz`). |
| `viewer/public/scene/occupancy.json` | 2D occupancy grid JSON (gitignored). |
| `viewer/public/scene/poi.json` | 9 real POIs (gitignored). |
| `viewer/public/scene/scene.v1.spz` | Compressed SPZ splat (~8.64 MB, gitignored). |

#### `viewer/src/poi/`

| File | Role |
|------|------|
| `poi_types.ts` | `POI`, `POICategory`, `POIAnchor` interfaces |
| `loader.ts` | `loadPOIs()` — validates + loads POI JSON; `resolvePOIDataSource()` — server vs localStorage draft priority |
| `spatial_index.ts` | `SpatialIndex`: bucket-grid nearest-POI lookup for click hit-testing |
| `search.ts` | Fuzzy/substring POI search and category filter logic |
| `jump_math.ts` | `DistanceFieldGate`: caches Dijkstra distance field, invalidates when player moves > threshold |

#### `viewer/src/nav/`

| File | Role |
|------|------|
| `navgrid.ts` | `NavGrid`: wraps `OccupancyGrid`, `worldToCell`, `isCellWalkable`, `isValidCell`, neighbour enumeration |
| `distanceField.ts` | `dijkstraFrom(navGrid, startCell)` — full BFS/Dijkstra distance field from one cell |
| `pathfinder.ts` | A\* pathfinding on 8-connected grid with clearance penalty and line-of-sight string-pulling smoothing |
| `astar.ts` | Unused re-export wrapper (`export * from "./pathfinder"`) |
| `smoother.ts` | Unused re-export wrapper (`export * from "./pathfinder"`) |
| `index.ts` | Barrel re-export (`navgrid`, `pathfinder`, `distanceField`; currently unused) |
| `route_state.ts` | `RouteState`: manages active route, progress tracking, next-waypoint logic |
| `instructions.ts` | Turn-by-turn instruction generation from waypoints (direction, distance, landmark) |
| ~~`nav_grid.ts`~~ | **Deleted Phase 12** (was a re-export wrapper; `main.ts` already imports `navgrid.ts`) |
| ~~`distance_field.ts`~~ | **Deleted Phase 12** (was a re-export wrapper; `main.ts` switched to `distanceField.ts`) |

#### `viewer/src/ui/`

| File | Role |
|------|------|
| `poi_overlay.ts` | `POIOverlay`: Three.js billboard group for 3D POI labels, hit-testing, pulse animation, authoring mode |
| `poi_card.ts` | `POICard`: DOM info card shown on POI click (name, category, distance, Jump / Navigate / Edit / Delete buttons) |
| `poi_authoring.ts` | `POIAuthoring`: drop-new-pin, drag, edit, delete POIs; persists drafts in `localStorage`; `P` toggle |
| `search_bar.ts` | `SearchBar`: spatial search overlay (`/` / `Ctrl+K`), fuzzy results, Jump / Navigate actions, toast notifications |
| `jump_controller.ts` | `JumpController`: animated teleport to POI anchor (0.8 s smooth camera glide along Dijkstra path) |
| `navigation_controller.ts` | `NavigationController`: A\* route planning, auto-walk, waypoint tracking, `G` / `C` / `O` key handlers |
| `route_renderer.ts` | `RouteRenderer`: Three.js `InstancedMesh` floor chevrons at `y=0.03`, `depthTest: false`, `transparent: true`, `opacity: 0.90`, `renderOrder: 9999`; destination beacon `renderOrder: 9998` |
| `guidance_hud.ts` | `GuidanceHUD`: DOM overlay showing next instruction, distance, Follow Route / Clear / Debug buttons |

#### `viewer/test/`

6 Vitest test suites — 140 tests, 140 passing:

| Suite | Tests | Covers |
|-------|------:|--------|
| `collision.test.ts` | 20 | 2D collision math, spawn fix, occupancy grid |
| `controls.test.ts` | 15 | First-person movement math |
| `nav.test.ts` | 17 | A\*, Dijkstra, NavGrid, 200 random walkable pairs |
| `poi.test.ts` | 32 | POI loading, search, spatial index, jump math |
| `search_ui.test.ts` | 24 | Search bar logic, category filter, toast |
| `navigation_guidance.test.ts` | 32 | Turn guidance, auto-walk stability, hysteresis |

---

### 1.2 `pipeline/` — Python Processing Pipeline

| File | Stage | Role |
|------|------:|------|
| `extract_frames.py` | 1 | Frame extraction + blur/duplicate filter |
| `run_sfm.py` | 2 | COLMAP CLI pipeline + quality gate |
| `align_scene.py` | 3 | Metric Y-up alignment (SVD + RANSAC floor) |
| `train_splat.py` | 4 | 3DGS training (Brush / Nerfstudio) |
| `postprocess_scene.py` | 5 | Crop/prune/compress → `scene.json` + assets |
| `build_occupancy.py` | 5b | Voxel ray-carving → 2D `occupancy.json` |
| `utils/config.py` | — | YAML config loader |
| `utils/point_cloud.py` | — | Open3D / NumPy fallback for point cloud ops |

### 1.3 `scripts/` — Deployment, Diagnostics, Experiments

| Group | Key Files | Role |
|-------|-----------|------|
| **Deployment** | `deploy_v2.ps1` *(new Phase 12)*, `common.ps1`, `build_and_deploy_pages.ps1` *(deprecated, guarded)*, `start_viewer.ps1`, `swap_assets.ps1` | `deploy_v2.ps1` is the **canonical deploy script** — builds viewer, audits 25 MiB limit, deploys to `namma-space-v2` only, refuses Round 1 / `namma-ml-viewer-r2` targets. `build_and_deploy_pages.ps1` now exits immediately with a pointer to `deploy_v2.ps1`. |
| **Env / Capture** | `check_env.py`, `validate_capture.py`, `check_sweep_parallax.py` | Env checks, video validation |
| **SfM / Alignment / Training** | `check_alignment.py`, `make_topview.py`, `verify_splat_frame.py`, `ply_stats.py`, `train_v2.ps1`, `eval_v2_metrics.py` | Alignment plots, training status, eval |
| **Occupancy** | `build_occupancy_v3.py`, `build_occupancy_v3_1.py` | Dense ray-carved occupancy variants |

### 1.4 `configs/`

| File | Role |
|------|------|
| `configs/default.yaml` | Single config for all pipeline stages + deployment (`pages_project_name: namma-space-v2`) |
| `configs/measurements.template.json` | Physical room measurement template |

---

## 2. How Assets Are Loaded

### 2.1 Base URL
```typescript
const ASSET_BASE = (import.meta.env.VITE_ASSET_BASE || "/scene").replace(/\/+$/, "");
```
Defaults to `/scene` (same-origin). No Round 1 URLs in source.

### 2.2 `scene.json` Schema
```json
{
  "scene": "home",
  "splat_count": 439824,
  "floor_y": 0.0,
  "ceiling_y": 4.1,
  "bounds": { "min": [-5.825, -0.299, -4.415], "max": [3.957, 2.987, 7.074] },
  "spawn_position": [1.771, 1.45, 3.523],
  "spawn_yaw": -0.0426,
  "splat_rotation_euler": [0.0, 0.0, 0.0],
  "splat_files": { "spz": "scene.v1.spz", "splat": "scene.splat" }
}
```

### 2.3 Splat Loading
1. Fetch `scene.json` → extract bounds, spawn, splat filenames.
2. `new SplatMesh({ url: spzUrl, onProgress })` → await `mesh.initialized`.
3. Local dev only: fallback to `.splat` if `.spz` fails.
4. Apply `splat_rotation_euler` as Euler XYZ.

### 2.4 Collision Proxy & Occupancy Grid
- No `.glb` collision proxy. Collision uses 2D `occupancy.json`.
- `controls.setGrid(occData)` → `collision.ts` checks `grid.data` (1 = blocked, 0.12 m inflation) + `grid.walkable`.
- `PLAYER_COLLISION_RADIUS_M = 0.08 m`. Anti-tunneling via `resolveMovement()`.

### 2.5 POIs (post-merge)
- `poi.json` fetched at `${ASSET_BASE}/poi.json`.
- `loadPOIs(rawData, navGrid)` validates schema → `activePOIs: POI[]` (9 POIs).
- `SpatialIndex(activePOIs, 1.0)` for click hit-test.
- `POIOverlay` renders 3D billboard labels; click → `POICard` shows Jump / Navigate actions.

### 2.6 Path / Route (post-merge)
- **Search**: `/` or `Ctrl+K` → `SearchBar.open()` → fuzzy results → Jump or Navigate.
- **Routing**: `NavigationController.startNavigation(poi)` → A\* via `pathfinder.ts` → `RouteState`.
- **Route visual**: `RouteRenderer` — `THREE.InstancedMesh` floor chevrons.
  - `y = 0.03`, `depthTest: false`, `transparent: true`, `opacity: 0.90`, `renderOrder: 9999`.
  - Destination beacon: `MeshBasicMaterial`, `depthTest: false`, `renderOrder: 9998`.
- **Auto-walk**: `G` toggles `NavigationController.toggleAutoWalk()`.
- **Clear route**: `C` calls `NavigationController.clearRoute()`.

---

## 3. Render Settings

| Setting | Value |
|---------|-------|
| `WebGLRenderer` | `antialias: false`, `powerPreference: "high-performance"` |
| `toneMapping` | Three.js default (not overridden) |
| Pixel ratio | `Math.min(devicePixelRatio, 1.5) × resScale` (Low=0.5×, Med=0.75× [default], High=1.0×) |
| SparkRenderer — Med | `maxStdDev: 2.45`, `lodSplatScale: 0.75`, `lodRenderScale: 1.5` |
| SparkRenderer — High | `maxStdDev: √8 ≈ 2.83`, `lodSplatScale: 1.0`, `lodRenderScale: 1.0` |
| Stats panel | F3 key; shows FPS, splat count, file, load time, position, yaw, quality, walkable, collision, headbob, minimap, explore-mode, POI count |

---

## 4. How Deployment Sets COOP / COEP

Deployment: `scripts/deploy_v2.ps1` → `npx wrangler pages deploy viewer/dist --project-name namma-space-v2 --branch main`.

Vite copies `viewer/public/_headers` verbatim into `viewer/dist/_headers`.

**Current `viewer/public/_headers` (Phase 12)**:
```
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp

/scene/scene.json
  Cache-Control: public, max-age=60
/scene/poi.json
  Cache-Control: public, max-age=60
/scene/*.spz
  Cache-Control: public, max-age=31536000, immutable
```

> [!IMPORTANT]
> Local preview with `wrangler pages dev viewer/dist` confirmed `/*` COOP/COEP headers + Cache-Control rules parse (`4 valid header rules`) and apply cleanly: in headless Chrome, `window.crossOriginIsolated === true`, `SharedArrayBuffer` is defined, `scene.json`, `occupancy.json`, `poi.json`, `scene.v1.spz` (`439,824` splats in `874.8 ms`), and Spark blob workers all loaded with HTTP 200 and zero errors or COEP blocks. Fonts use OS system stacks (`system-ui`, `ui-monospace`) with no external font requests. Live `namma-space-v2.pages.dev` deploy has not yet been run.

---

## 5. What Is Still Missing (Round 2 Gaps)

| Item | Status |
|------|--------|
| **Backward-path feature** (original branch goal) | Not implemented; branch merged POI/nav from upstream instead |
| **COOP/COEP live Pages verification** | Verified locally via `wrangler pages dev` (`crossOriginIsolated === true`); live Pages deploy not yet run |
| **Blur diagnosis** | Not done — `docs/reference/viewer_blur.png` does not exist; reference images need user confirmation (see `docs/reference/viewer_blur.png` etc.) |
| **README update** | `README.md` does not reflect Round 2 POI/nav/search features |
| **controls.ts `L` key** | Modal now correct (toggles POI labels). Pre-Phase 12 modal said "walkable boundary" — fixed. |
| **`deploy_v2.ps1` live test** | Script written but not run; Cloudflare auth required outside sandbox |
| **`docs/reference/` untracked files** | 5 files untracked (PDF, 3 PNGs, `Namma_Space.pdf`); `namma spcae.pdf` deletion unstaged — needs clean-up commit |
