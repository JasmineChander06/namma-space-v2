# Render Quality & Blur Diagnosis Report (Phase 15d)

> Scene: `home` (classroom capture)  
> GPU tested: NVIDIA GeForce RTX 4060 Laptop GPU (Headless Chrome 1280x720, `use-angle=d3d11`)  
> All A/B screenshots archived under `docs/reference/quality-tests/`.

---

## 1. Summary of Changes

1. **Default quality preset changed from `2 Med (0.75x)` to `3 High (1.0x)`** (`viewer/src/quality.ts`, `viewer/src/main.ts`, `viewer/index.html`).
2. **Sharpness & resolution tuned on High** (`blurAmount: 0.15` vs prior `0.30`, `dprCap: 2.0` vs prior `1.5`, `enableLod: false` so all `439,824` splats render at full detail, `focalAdjustment: 1.0`, `preBlurAmount: 0.0`, `lodInflate: false`, `maxStdDev: sqrt(8)`).
3. **Motion quality audit**: Verified no motion-tied resolution or LOD drop exists; disabling `enableLod` on High locks full splat count even while walking (`62.01 dB` still vs walking PSNR).
4. **Brightness & in-app exposure control**: Default scene exposure (`SplatMesh.recolor`) set to `1.8x` (range `0.6x`–`2.4x`), persisted in `localStorage` (`namma_space_brightness`), with a slider + Reset button in the overlay, `-` / `=` hotkeys, and live readout in `F3` telemetry.
5. **Sustained low-FPS safety (`AutoQualityMonitor`)**: Keeps `High` default at `>= 55 FPS` (`134–138 FPS` measured at `1262x624`; `103 FPS` at `2560x1440`), and automatically steps down one preset (`High -> Med -> Low`) with a floating toast notice if FPS stays strictly `< 45 FPS` continuously for `3.0 s` past a `2.5 s` startup grace window.
6. **Splat cleanup check (`scene.v1b.spz`)**: Generated conservative candidate under `outputs/home/v1b/scene.v1b.spz` (`--max-scale 0.15 --max-aspect-ratio 20 --aspect-min-scale 0.05 --skip-crop-occupancy --skip-sor`); kept `scene.v1.spz` as the unchanged production default per user decision.

---

## 2. Motion-Tied Quality Check (Standing Still vs Walking at Same Pose)

Tested at spawn pose `[1.771, 1.45, 3.523, -0.0426, -0.05]` on High quality (`motion_still_high.png` vs `motion_walking_high.png`):
- **Still vs Walking diff**: **PSNR = `62.01 dB`**, **MAE = `0.035`** (essentially bit-identical).
- `SparkRenderer.minSortIntervalMs = 0`, `sortRadial = true`, and no dynamic `setPixelRatio` scaling occurs on `KeyW` movement.
- On `High`, `enableLod` is explicitly set to `false` (`439,824 / 439,824` splats active) so Spark LoD cannot downsample splats while moving even if LoD trees are attached.

---

## 3. Asset Format & Hash Comparison

### `viewer/public/scene/` vs `outputs/home/web_assets_deploy_src/`

| Viewer File | Size (Bytes) | Deploy Src File | Size (Bytes) | SHA256 Match |
|---|---|---|---|---|
| `scene.v1.spz` | 9,064,553 (8.64 MiB) | `scene.spz` | 9,064,553 (8.64 MiB) | Yes (`fb0c548ec0b36583...`) |
| `scene.json` | 494 | `scene.json` | 491 | Differs only in `.v1.spz` filename |
| `occupancy.json` | 406,189 (0.39 MiB) | `occupancy.json` | 406,189 (0.39 MiB) | Yes (`b00be067765eedac...`) |
| `occupancy.png` | 326,318 (0.31 MiB) | `occupancy.png` | 326,318 (0.31 MiB) | Yes (`12ed2cccfe71be6e...`) |

### Format Comparison (Same Pose `[1.771, 1.45, 3.523]`, High Quality)

| Format | File Size | Splats | SH Degree | Screenshot | PSNR vs PLY | LapVar (OpenCV) | Notes |
|---|---|---|---|---|---|---|---|
| `scene.ply` | 98.99 MiB | 439,824 | 3 | `asset_ply.png` | baseline | 47.69 | Uncompressed float32 PLY (dev-only via `/dev-assets`) |
| `scene.v1.spz` | 8.64 MiB | 439,824 | 3 (NGSP v4, 12 frac bits) | `asset_spz.png` | **42.21 dB** | 45.70 | Compressed `.spz` preserves detail & view-dependent SH; no visible softening |
| `scene.splat` | 13.42 MiB | 439,824 | 0 (32 B/splat) | `asset_splat.png` | 38.92 dB vs SPZ | 41.15 | Drops SH bands 1–3; slight color/highlight shift |

**Conclusion**: `.spz` compression (`8.64 MiB`, under the 25 MiB Pages limit) does **not** visibly soften detail relative to the 99 MiB `.ply` (`PSNR 42.21 dB`).

---

## 4. Render Settings A/B & Shimmer Measurements

### Viewport, Antialiasing & LOD A/B (Pose 1, `scene.v1.spz`, exposure `1.0x`)

| Setting Variant | Resolution / DPR | FPS | Frame Time | LapVar | PSNR vs `high_dpr15` | Decision |
|---|---|---|---|---|---|---|
| `med_baseline` (0.75x) | 946x468 (0.75) | 128 | 7.79 ms | — | — | Lower tier |
| `high_dpr15` (cap 1.5) | 1920x1080 (@2x DPR) | 130 | 7.68 ms | 27.17 | baseline | Raised cap to 2.0 |
| `high_2x_cap20` (cap 2.0) | **2560x1440** (@2x DPR) | **103** | **9.73 ms** | 19.96 | — | **Keep `dprCap: 2.0` on High** |
| `antialias_true` | 1262x624 (1.0) | 99 | — | 46.05 | 69.77 dB (MAE 0.007) | **Keep `false`** (no visual gain, costs ~25% FPS) |
| `lod_off` (`enableLod: false`) | 1262x624 (1.0) | **144** | 6.95 ms | 45.70 | 99.99 dB (MAE 0.000) | **Keep `enableLod: false` on High** |
| `SplatMesh({ lod: true })` | 1262x624 (1.0) | 130 | — | 44.78 | 54.64 dB (322,534 active) | Drops 27% splats to LoD tree — avoid on High |

### SparkRenderer Parameter Definitions & A/B Sweep

From `viewer/node_modules/@sparkjsdev/spark/dist/types/SparkRenderer.d.ts`:
- **`blurAmount`** (`default 0.3`): Scalar added to 2D projected splat covariance diagonal **with** opacity compensation (screen-space EWA anti-aliasing, ~0.5 px at `0.3`).
- **`preBlurAmount`** (`default 0.0`): Scalar added to 2D covariance diagonal **without** opacity adjustment (enlarges & brightens splats at the cost of wash-out; meant only for scenes trained without AA).
- **`focalAdjustment`** (`default 1.0`): Multiplier scaling projected splat size (`2.0` matches PlayCanvas shrink; values `> 1` narrow splats cleanly but increase edge aliasing).
- **`lodInflate`** (`default false`): Inflates LoD splats to keep opacity `<= 1.0`, creating a softer look.
- **`maxStdDev`** (`default sqrt(8) ≈ 2.83`): Cutoff radius in standard deviations per Gaussian. Lowering to `2.0` clips splat tails (`fg%` drops `37.3% -> 35.1%`) introducing gaps.

#### Micro-Pan Shimmer Sweep (Pose 2 closeup with desks, `+0.0015 rad` yaw shift, `1.5x` brightness)

| Config (`blurAmount` / `focalAdjustment`) | FPS | Frame LapVar | Shift RMS | HF Shimmer (`LapVar(A-B)`) | Assessment |
|---|---|---|---|---|---|
| `b030_f10` (`0.30 / 1.0`, prior default) | 121 | 100.86 | 5.52 | 85.75 | Smooth, overly soft |
| `b015_f10` (**`0.15 / 1.0`**, **kept on High**) | **124** | **160.35** (+59%) | 6.09 | 153.68 | **Crisp edges without sparkle/aliasing** |
| `b010_f10` (`0.10 / 1.0`) | 118 | 197.66 | 6.37 | 202.78 | Beginning high-freq shimmer |
| `b005_f10` (`0.05 / 1.0`) | 119 | 255.25 | 6.76 | 288.03 | Noticeable edge crawl |
| `b000_f10` (`0.00 / 1.0`) | 111 | 376.79 | 7.51 | **491.61** | Severe elliptical aliasing / sparkle |
| `b030_f13` (`0.30 / 1.3`) | 107 | 144.78 | 5.96 | 134.46 | Similar sharpness via scale shrink |
| `b030_f15` (`0.30 / 1.5`) | 114 | 171.24 | 6.18 | 167.57 | Thins thin chair legs |

Additional single-parameter checks at Pose 1 (`blurAmount=0.30`):
- `preBlurAmount=0.3`: bloated splats (`mean 27.1` vs `26.4`, washed highlights) — kept `0.0`.
- `lodInflate=true`: no benefit with LoD disabled — kept `false`.
- `maxStdDev=2.00`: clipped `1.8%` foreground coverage (`fg 35.1%` vs `37.3%`) — kept `Math.sqrt(8)` (`~2.83`).

---

## 5. Brightness Investigation & Exposure Control

- **Color pipeline audit**: `WebGLRenderer.outputColorSpace` is `"srgb"`, `toneMapping` is `NoToneMapping (0)`, and SparkJS automatically sets `encodeLinear = (outputColorSpace !== SRGBColorSpace) === false`. All `maxSh = 3` SH bands are active. There is **no** double-gamma or missing-SH bug.
- **Root cause of darkness**:
  1. Source video frame `source_f0.png` (at spawn view) averages `129.1 / 255` overall and `102.2 / 255` across the classroom desks ROI.
  2. In `scene.ply`, Brush trained relatively dark DC colors: raw DC luminance averages `75.9 / 255` (`64.0 / 255` opacity-weighted), so the desks ROI renders at `43.0 / 255` (~2.4x darker than video).
  3. At spawn pose, **~60–63% of viewport pixels show un-reconstructed background (`#0b0d12`, ~11/255)** where smooth walls/ceiling had no features, lowering full-frame mean further to `26.4 / 255`.
- **Fix applied (`1.5x` vs `1.8x` clipping check)**:
  - Tested `SplatMesh.recolor` scalar `1.5` vs `1.8` on High (`blurAmount: 0.15`):
    - **Pose 1 (spawn)**: `1.5` gave foreground mean `61.61` (`0.06%` any-channel `>= 250`, `0.00%` luma `>= 250`); `1.8` raised foreground mean to **`67.81`** with only **`0.18%`** any-channel `>= 250` (**`0.03%`** luma `>= 250`, full-frame `35.99`).
    - **Pose 2 (desks)**: `1.5` gave foreground mean `63.10` (`0.28%` any-channel `>= 250`, `0.00%` luma `>= 250`); `1.8` raised foreground mean to **`69.57`** with **`0.54%`** any-channel `>= 250` (**`0.05%`** luma `>= 250`, full-frame `45.73`).
  - Because highlight clipping at `1.8` stayed well below `2%` (`0.18%–0.54%`), set default `recolor` to **`1.8x`** (`exp_1.8_pose1.png`, `exp_1.8_pose2.png`).
  - Added UI slider (`0.6x`–`2.4x`) + Reset button + `-` / `=` keys + `localStorage` persistence.

---

## 6. Splat Cleanup Statistics & `scene.v1b.spz` A/B (Pending User Decision)

Inspection of `outputs/home/web_assets_deploy_src/scene.ply` (`439,824` Gaussians):
- **Sigmoid opacity**: min `0.05`, p25 `0.0745`, median `0.1146`, p75 `0.2017`, p99 `0.7438` (`29.33%` < `0.08`, `42.57%` < `0.10`).
- **Max semi-axis scale**: median `0.0161 m`, p95 `0.0576 m`, p99 `0.0770 m`, max `0.2498 m` (`276` splats `> 0.15 m`, `49` `> 0.20 m`).
- **Elongation (`max_scale / mid_scale`)**: median `4.75x`, p75 `10.36x`, p95 `42.99x`, p99 `328.8x` (`11,483` with `> 10x & scale > 0.05 m`; `7,144` with `> 15x & scale > 0.05 m`; `4,798` with `> 20x & scale > 0.05 m`).

Produced `outputs/home/v1b/scene.v1b.spz` (`8.87 MB`, `434,750` splats — **1.2% pruned**: `276` with `scale > 0.15 m` + `4,798` needles with `aspect > 20 & scale >= 0.05 m`, `--skip-sor` so sparse wall/floor surface splats are preserved; an earlier aggressive pass with `--haze-opacity 0.08` + 2nd SOR stripped 37K splats and caused visible floor/ceiling/window holes, dropping foreground coverage by ~11%):

| Pose | `scene.v1.spz` LapVar / fg% / Mean | `scene.v1b.spz` LapVar / fg% / Mean | PSNR (`v1` vs `v1b`) | Observation |
|---|---|---|---|---|
| `pose1_spawn` | 123.19 / 40.0% / 33.1 | 121.77 / 38.3% / 32.0 | 33.75 dB | Removes stray right-wall needle streak |
| `pose2_desks` | 160.35 / 55.9% / 41.5 | 155.55 / 54.1% / 40.5 | 33.34 dB | Trims far-right floating horizontal streak |
| `pose3_angle` | 95.67 / 40.7% / 30.8 | 93.47 / 38.7% / 30.0 | 35.44 dB | Trims upper-right ceiling needle |

Kept `viewer/public/scene/scene.v1.spz` as the unchanged default (`scene.v1b.spz` kept only under `outputs/home/v1b/`).

---

## 7. What Render Settings Cannot Fix

Viewer/shader tuning (`blurAmount`, DPR, brightness) **cannot** reconstruct missing geometry or fix poor capture coverage:
1. **Un-reconstructed smooth walls, ceiling, and blank floor tiles**: Textureless painted walls and uniform ceiling slabs produced few/no COLMAP/SfM points, leaving black (`#0b0d12`) voids around the perimeter and overhead (~60% of pixels at spawn). Fixing this requires recapturing with textured markers/oblique angles or re-training with stronger depth/normal priors.
2. **Dense desk-side streakiness on sparse/grazing views**: Especially on the left foreground desks (`pose1`/`pose3`), tightly packed medium-size needles (`aspect 5–15x`, `scale 2–5 cm`) form the only reconstructed surface where camera overlap was thin; pruning those aggressively creates holes instead of clean furniture.
3. **Baked low-contrast highlights/shadows**: Extreme boost (`> 2.0x`) clips already-bright chair backs (`p90`) before dark under-desk shadows lift cleanly without linear/sRGB re-training of the source 3DGS model.
