# Round 2 Codebase Audit -- Namma Space v2

> Generated: 2026-11-28  
> Branch: `round2-backward-path`  
> Scope: Read-only audit prior to Round 2 feature work (**no viewer code was changed**)

---

## 1. File-by-File Map

### 1.1 `viewer/` — Web Viewer (Vite + TypeScript, vanilla)

| File | Role |
|------|------|
| `viewer/index.html` | App shell: `#canvas-container`, `#crosshair`, `#hud-unreconstructed`, `#minimap-container`, `#joystick-container`, `#stats-panel` (F3), `#start-overlay`, `#loading-overlay`, `#error-overlay`, quality preset buttons (`1 Low`, `2 Med`, `3 High`), and `/src/main.ts` entrypoint |
| `viewer/src/main.ts` | Entrypoint: initializes Three.js `Scene`, `PerspectiveCamera`, `WebGLRenderer`, `SparkRenderer`, `FirstPersonControls`, `Minimap`; loads `scene.json`, `occupancy.json`, and `SplatMesh`; runs `setAnimationLoop`, F3 telemetry HUD, and quality presets |
| `viewer/src/controls.ts` | `FirstPersonControls` class + pure movement math (`clampPitch`, `yawToDirection`, `yawToRightDirection`, `computeWishDirection`, `updateVelocity`): WASD/arrows, pointer-lock mouse-look, touch virtual joystick/drag look, head-bob (`H`), explore-unknown (`U`), walkable-limit (`L`), spawn reset (`R`), collision resolution |
| `viewer/src/collision.ts` | Pure TypeScript 2D collision utilities + types (`OccupancyGrid`, `MoveResult`, `SceneBounds`): `worldToCell`, `isBlocked`, `isPointBlocked`, `isPointInUnknownCell`, `isCircleBlocked`, `getDistanceToFree`, `isMoveAllowed`, `resolveMovement`, `fixSpawnPosition`, `clampToBounds` (zero Three.js imports) |
| `viewer/src/minimap.ts` | `Minimap` class: offscreen `<canvas>` cache of `OccupancyGrid` (dark occupied, light walkable, mid-grey non-walkable free) drawn into a 220px-wide aspect-corrected `#minimap-canvas` with player dot + heading arrow at <= 10 Hz (`B` key toggle, default OFF) |
| `viewer/src/style.css` | Complete UI CSS design system (start overlay, loading spinner/progress, error card, F3 stats panel, minimap, touch joystick, crosshair, HUD pulse badge) |
| `viewer/src/vite-env.d.ts` | Vite TypeScript ambient type reference (`/// <reference types="vite/client" />`) |
| `viewer/vite.config.ts` | Vite config (`base: "/"`) with `clean-splats-from-dist` `closeBundle()` plugin that strips `.ply` and `.splat` from `dist/scene` so only compressed `.spz` (below Cloudflare Pages 25 MiB limit) is deployed |
| `viewer/tsconfig.json` | TypeScript compiler options (`ES2020`, `bundler` resolution, `strict`) |
| `viewer/package.json` | Dependencies: `@sparkjsdev/spark` (`^2.4.0`), `three` (`^0.186.1`); DevDeps: `vite`, `typescript`, `vitest`, `@types/three` |
| `viewer/public/_headers` | Cloudflare Pages response headers (`Cache-Control` for `/scene/scene.json` and `/scene/*.spz`). **Contains no COOP/COEP headers.** |
| `viewer/public/scene/scene.json` | Deployed runtime scene manifest (`home`, `439824` splats, `scene.v1.spz`) |
| `viewer/public/scene/occupancy.json` | Deployed 2D occupancy grid JSON (gitignored runtime asset copied from `outputs/`) |
| `viewer/public/scene/occupancy.png` | Occupancy debug PNG (gitignored asset) |
| `viewer/public/scene/scene.v1.spz` | Compressed SPZ splat asset (~8.64 MB / 9,064,553 bytes, gitignored) |
| `viewer/test/collision.test.ts` | Vitest unit tests for 2D collision logic |
| `viewer/test/controls.test.ts` | Vitest unit tests for first-person movement/controls math |

### 1.2 `pipeline/` — Python Processing Pipeline

| File | Stage | Role |
|------|------:|------|
| `pipeline/__init__.py` | — | Package marker |
| `pipeline/extract_frames.py` | 1 | Extracts frames via `ffmpeg`, filters blur (Laplacian variance + sliding window) and near-duplicates (SSIM >= 0.985), resizes longest edge to 1920px, caps budget (default 450), writes contact sheet & `frames_report.json` |
| `pipeline/run_sfm.py` | 2 | COLMAP CLI pipeline (`feature_extractor`, matcher, mapper, `image_undistorter`, `model_converter` to TXT/PLY) + registration quality gate (`>= 85%`) and `sfm_report.json` |
| `pipeline/align_scene.py` | 3 | Aligns COLMAP sparse reconstruction into metric, gravity-aligned Y-up frame (`floor_y = 0`) using SVD camera-up + Open3D RANSAC floor plane + proper SO(3) Rodrigues rotation; exports `colmap_aligned/` & `transforms.json` |
| `pipeline/train_splat.py` | 4 | 3D Gaussian Splatting training launcher (Brush / Nerfstudio backends, detached runner, holdout metrics) -> `outputs/<scene>/scene_raw.ply` |
| `pipeline/postprocess_scene.py` | 5 | Crops, prunes opacity/scale outliers + Open3D SOR, exports `scene_clean.ply`, 32-byte `.splat`, compressed `.spz` (`@playcanvas/splat-transform`), builds occupancy grid, writes `scene.json`, deploys assets to `viewer/public/scene/` |
| `pipeline/build_occupancy.py` | 5b | 3D voxel ray-carving (body slab `y in [0.20, 1.40]` m, `0.10` m voxels) fusing SfM + splat occupied evidence vs camera ray free evidence; collapses to 2D `data`, `walkable`, `state`, `clearance_m`, plus PNG/JSON diagnostics |
| `pipeline/utils/__init__.py` | — | Package marker |
| `pipeline/utils/config.py` | — | `load_config(config_path)` reading YAML config (`configs/default.yaml`) |
| `pipeline/utils/point_cloud.py` | — | Open3D wrapper with pure-NumPy/SciPy `NumpyPointCloud` fallback for `segment_plane` and statistical outlier removal |

### 1.3 `scripts/` — Deployment, Diagnostics & Experiments

| Group | Files | Role |
|-------|-------|------|
| **Deployment & Viewer** | `common.ps1`, `build_and_deploy_pages.ps1`, `deploy_r2.ps1`, `start_viewer.ps1`, `swap_assets.ps1`, `wrangler_login.ps1` | Reads `deploy` config from `configs/default.yaml`, builds/tests viewer, checks Pages 25 MiB limit, runs `npx wrangler pages deploy`, swaps local scene assets |
| **Capture & Env Checks** | `check_env.py`, `validate_capture.py`, `check_sweep_parallax.py`, `create_sample_sheets.py` | Checks FFmpeg/CUDA/COLMAP/Node paths; validates video capture blur/drift/parallax |
| **SfM Diagnostics & `home3`** | `diagnose_sfm.py`, `sfm_experiment_runner.py`, `run_e1.py`..`run_e5.py`, `run_sfm_detached.py`, `wait_sfm.py`, `setup_home2.py`, `prep_home3_images.py`, `make_home3_pairs.py`, `home3_features.ps1`, `home3_matching.ps1`, `home3_mapping.ps1`, `run_home3.ps1`, `status_home3.ps1`, `prune_and_evaluate_home3.py`, `eval_pruned_ba.py`, `diagnose_home3_sources.py`, `verify_home3.py` | SfM parameter sweeps (E1-E5) and extended capture (`home3`) continuation scripts |
| **Alignment, Training & Eval** | `check_alignment.py`, `diagnose_floor.py`, `make_topview.py`, `view_sparse.py`, `train_v2.ps1`, `status_train_v2.ps1`, `eval_v2_metrics.py`, `run_stage_e.py`, `verify_splat_frame.py`, `ply_stats.py` | Alignment/top-view plots, Brush training status/eval, Stage E postprocess wrapper, coordinate frame check |
| **Occupancy & Packaging** | `build_occupancy_v3.py`, `build_occupancy_v3_1.py`, `pack_dataset.py`, `reproduce_all.py` | Dense ray-carved occupancy v3 / corridor-carved v3.1 scripts, dataset packaging, full reproduction runner |

### 1.4 `configs/`

| File | Role |
|------|------|
| `configs/default.yaml` | Single config source for all pipeline stages (`extract_frames`, `sfm`, `align`, `alignment`, `splat`, `postprocess`, `occupancy`, `convention`) and deployment (`deploy.pages_project_name: namma-space-v2`, `deploy.pages_branch: main`, `deploy.r2_bucket_name: namma-space-v2-scene`) |
| `configs/measurements.template.json` | Template for physical room/aisle ground-truth measurements |

---

## 2. How Assets Are Loaded (`viewer/src/main.ts`)

### 2.1 Base URL Resolution
```typescript
const ASSET_BASE = (import.meta.env.VITE_ASSET_BASE || "/scene").replace(/\/+$/, "");
```
- Defaults to `/scene` (same-origin static assets in `viewer/public/scene/` -> `viewer/dist/scene/`).
- No Round 1 URLs are hard-coded in viewer source.

### 2.2 `scene.json` Schema (actual `viewer/public/scene/scene.json`)
```json
{
  "scene": "home",
  "units": "metres",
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
1. `loadScene()` fetches `${ASSET_BASE}/scene.json`, extracts `bounds`, `spawn_position`, `spawn_yaw`, `floor_y`, and `splat_files`.
2. Constructs `spzUrl = ${ASSET_BASE}/${spzFileName}` (`scene.v1.spz`) and instantiates `new SplatMesh({ url: spzUrl, onProgress })` from `@sparkjsdev/spark`, awaiting `mesh.initialized`.
3. Only in local dev (`!import.meta.env.PROD && ...`), falls back to `.splat` if `.spz` fails. In production, failure shows `#error-overlay`.
4. Applies `splat_rotation_euler` (`mesh.rotation.set(euler[0], euler[1], euler[2], "XYZ")`) and adds `currentSplatMesh` to `scene`.

### 2.4 Collision Proxy & Occupancy Grid
- **No `.glb` collision proxy exists anywhere** in the viewer or `scene.json`.
- Collision and minimap both use the 2D **`occupancy.json`** grid fetched at `${ASSET_BASE}/occupancy.json`.
- `main.ts` passes `occData as OccupancyGrid` to `controls.setGrid(...)` and `minimap.setGrid(...)`.
- Pure movement math in `collision.ts` checks `grid.data` (1 = blocked: occupied + `0.12` m inflation + distant unknown), `grid.walkable` (4-neighbour flood fill from spawn), and `PLAYER_COLLISION_RADIUS_M = 0.08` m via `isCircleBlocked()` / `resolveMovement()`.

### 2.5 POIs
- **NOT IMPLEMENTED on `round2-backward-path`.**
- No `pois.json`, no POI loader, no 3D/2D POI labels, and no spatial index or search UI exist in `viewer/src/` or `viewer/public/scene/`.
- *(Note: `remotes/upstream/round2-poi-navigation` contains an upstream POI/nav implementation including `viewer/src/poi/*`, `viewer/src/nav/*`, and `viewer/src/ui/*`, which has not been merged into `round2-backward-path`.)*

---

## 3. Current Path Computation & Drawing

**There is NO pathfinding or path rendering implemented on `round2-backward-path`.**
- No A* / Dijkstra / pathfinder module exists in `viewer/src/`.
- No path geometry (`THREE.Line`, `THREE.Line2`, `THREE.InstancedMesh`, etc.), line material, `lineWidth`, `transparent`, `renderOrder`, or `depthTest` override for a path exists in `viewer/src/main.ts`, `controls.ts`, `collision.ts`, or `minimap.ts`.

### Relevant Render Settings Currently in `viewer/src/main.ts`
- **Renderer (`initGraphics`)**: `new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" })`, `scene.background = new THREE.Color(0x0b0d12)`, default Three.js `toneMapping` (not overridden).
- **SparkRenderer**: Created with `renderer`, `maxStdDev`, `lodSplatScale`, `lodRenderScale` from `QUALITY_PRESETS` (`low`: resScale `0.5`, lodSplatScale `0.5`, lodRenderScale `2.0`, maxStdDev `2.0`; `med` [default]: `0.75`, `0.75`, `1.5`, `2.45`; `high`: `1.0`, `1.0`, `1.0`, `Math.sqrt(8)`). Added to `scene` (`scene.add(spark)`).
- **Pixel Ratio (`applyQualitySettings`)**:
  ```typescript
  const baseDpr = Math.min(window.devicePixelRatio, 1.5);
  const finalPixelRatio = baseDpr * cfg.resScale;
  renderer.setPixelRatio(finalPixelRatio);
  ```
  Wait-free `setAnimationLoop` calls `controls.update(dt)`, `renderer.render(scene, camera)`, and `minimap.update(...)`.
- **Material / lineWidth / transparency / renderOrder / depthTest for path**: N/A — not yet implemented on this branch. *(Note: On `upstream/round2-poi-navigation`, `viewer/src/ui/route_renderer.ts` renders floor chevrons via `THREE.MeshBasicMaterial` with `transparent: true`, `opacity: 0.90`, `depthTest: false`, `renderOrder: 9999`.)*

---

## 4. How Deployment Sets COOP / COEP

- Deployment runs via `scripts/build_and_deploy_pages.ps1` -> `npx wrangler pages deploy viewer/dist --project-name namma-space-v2 --branch main`.
- Vite copies `viewer/public/_headers` verbatim into `viewer/dist/_headers`.
- **Current `viewer/public/_headers`**:
  ```
  /scene/scene.json
    Cache-Control: public, max-age=60
  /scene/*.spz
    Cache-Control: public, max-age=31536000, immutable
  ```
- **Gap**: Neither `Cross-Origin-Opener-Policy: same-origin` nor `Cross-Origin-Embedder-Policy: require-corp` is currently set in `viewer/public/_headers` (nor is there a `wrangler.toml`/`wrangler.jsonc`). As a result, `crossOriginIsolated` is `false` and `SharedArrayBuffer` is disabled in the deployed viewer.
