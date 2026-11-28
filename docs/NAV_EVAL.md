# Navigation Evaluation Report (Phase 6)

> Generated: 2026-11-25
> Evaluation environment: 9 POIs, 72 ordered pairs across `viewer/public/scene/occupancy.json` and `poi.json`.

## 1. Executive Summary

| Metric | Target / Requirement | Measured Value | Status |
|---|---|---|---|
| **Total POI Pairs** | 72 pairs (9 POIs) | **72** | **PASS** |
| **Reachability** | 100% | **100.0%** (72/72) | **PASS** |
| **Collision-Free Rate** | 100% @ 5 cm sampling | **100.00%** (9073/9073 samples) | **PASS** |
| **Path Ratio vs Dijkstra Optimum (Mean)** | $\le 1.10$ | **0.990** | **PASS** |
| **Path Ratio vs Dijkstra Optimum (Max)** | $\le 1.10$ | **1.089** | **PASS** |
| **Path vs Straight-Line Ratio (Mean)** | Baseline documentation | **1.17x** | **PASS** |
| **Path vs Straight-Line Ratio (Max)** | Baseline documentation | **2.03x** | **PASS** |
| **Compute Time (Mean)** | $< 10$ ms | **0.38 ms** | **PASS** |
| **Compute Time (p95)** | $< 15$ ms | **1.08 ms** | **PASS** |
| **Compute Time (Max)** | $< 25$ ms | **1.45 ms** | **PASS** |
| **Expanded Nodes (Mean / Max)** | Efficient search | **331 / 1198** | **PASS** |

---

## 2. Wall Clearance Analysis: Clearance Penalty ON vs OFF

To evaluate whether clearance penalty weighting impacts wall clearance, routes were computed with the clearance penalty weight set to $0.25$ (**ON**) and $0.0$ (**OFF**). Wall clearances were evaluated at $5\text{ cm}$ intervals across all routes:

| Configuration | Mean Wall Clearance | p10 Wall Clearance (Tighter 10%) | Impact |
|---|---|---|---|
| **Clearance Penalty OFF** (`weight = 0.0`) | **0.305 m** | **0.200 m** | Baseline |
| **Clearance Penalty ON** (`weight = 0.25`) | **0.317 m** | **0.200 m** | +1.2 cm (+3.9%) mean clearance |

### Finding
Mean wall clearance is 0.305 m with the penalty off versus 0.317 m with it on (+1.2 cm); p10 clearance remains unchanged at 0.200 m; the effect of the clearance penalty is marginal. Routes in both configurations remain collision-free, near-optimal paths.

---

## 3. Turn-by-Turn Instruction Quality

Instructions were audited across all 72 routes:
- **Routes with "0.0 m" Instructions**: **0** (Zero allowed, **PASS**)
- **Routes with Duplicate/Missing "Arrive at"**: **0** (Exactly 1 per route required, **PASS**)
- **Instruction Counts per Route**: Min = **3**, Mean = **4.9**, Max = **8**

---

## 4. Top 10 Longest Routes

| Rank | From POI | To POI | Walking Length (m) | Straight-line (m) | Ratio (Walking / Straight) | Compute Time | Expanded Nodes |
|---|---|---|---|---|---|---|---|
| 1 | door | Last bench | **11.59 m** | 9.78 m | 1.18x | 1.19 ms | 1190 |
| 2 | Last bench | door | **11.50 m** | 9.78 m | 1.18x | 0.70 ms | 646 |
| 3 | measuring tape | Last bench | **10.82 m** | 8.35 m | 1.30x | 1.03 ms | 1170 |
| 4 | study table | Last bench | **10.75 m** | 7.57 m | 1.42x | 1.08 ms | 1198 |
| 5 | Last bench | measuring tape | **10.74 m** | 8.35 m | 1.29x | 0.70 ms | 588 |
| 6 | Last bench | study table | **10.59 m** | 7.57 m | 1.40x | 1.04 ms | 726 |
| 7 | door | bench | **10.56 m** | 8.95 m | 1.18x | 1.19 ms | 996 |
| 8 | bench | door | **10.52 m** | 8.95 m | 1.18x | 0.68 ms | 644 |
| 9 | bench | measuring tape | **9.45 m** | 7.38 m | 1.28x | 0.52 ms | 643 |
| 10 | measuring tape | bench | **9.28 m** | 7.38 m | 1.26x | 0.71 ms | 746 |

---

## 5. Exemplar Route Visualizations

### 1. Long Route: door -> Last bench (11.59 m)
Traverses the full diagonal span of the room around central obstacles.

![Long Route: door -> Last bench](images/route_long.png)

### 2. Detour Route: black table -> Last row middle bench (7.95 m, Ratio: 2.03x)
Navigates around obstructing tables and stages, demonstrating obstacle-aware detouring.

![Detour Route: black table -> Last row middle bench](images/route_detour.png)

### 3. Short Route: measuring tape -> study table (0.92 m)
Direct corridor navigation between adjacent POIs.

![Short Route: measuring tape -> study table](images/route_short.png)

---

## 6. Real-World Check

*The table below is reserved for manual field validation with physical measuring tape:*

| Pair | HUD distance | Tape-measured distance | Error |
|---|---|---|---|
| | | | |
| | | | |
| | | | |
| | | | |
| | | | |

---

## 7. Limitations

1. **Internal Consistency vs Independent Walkability**: The 5 cm collision-free evaluation uses the exact same occupancy circle collision model (`collision.ts`, player radius $r = 0.08\text{ m}$) that the path planner uses. This demonstrates internal mathematical consistency within the digital twin model rather than independent physical walkability.
2. **Path Ratios Below 1.0 vs Grid Dijkstra Optimum**: Certain smoothed paths achieve a ratio below 1.0 (mean 0.990) relative to the grid Dijkstra optimum because the line-of-sight smoother performs continuous string-pulling shortcuts that cut diagonal corners which the discrete 8-connected grid cannot traverse.
3. **Physical Real-World Ground Truth**: The manual Real-World Check table (tape measurements) provides the true independent physical validation and must be recorded by hand.

---

## 8. Backward Route Evaluation (Phase 13)

> Evaluation environment: 9 POIs, 72 ordered pairs (Forward $A \rightarrow B$, Return $B \rightarrow A$ fallback chain: origin $\rightarrow$ spawn).

### 8.1 Executive Summary

| Metric | Target / Requirement | Measured Value | Status |
|---|---|---|---|
| **Total Evaluated Pairs** | 72 pairs (9 POIs) | **72** | **PASS** |
| **Return Route Success Rate** | 100% | **100.0%** (72/72) | **PASS** |
| **Collision-Free Rate @ 5 cm Sampling** | 100% | **100.00%** (9073/9073 samples) | **PASS** |
| **Mean Return / Forward Length Ratio** | $\approx 1.00$ ($< 1.05$) | **1.000** | **PASS** |
| **Ratio Range (Min / Max)** | Within reasonable limits | **0.967 / 1.034** | **PASS** |
| **Pairs within $\le 10\%$ Symmetry** | High geometric consistency | **100.0%** (72/72) | **PASS** |
| **Minimum Wall Clearance** | $\ge 0.08$ m (player radius) | **0.100 m** | **PASS** |
| **Mean Return Planning Latency** | $< 5$ ms | **0.73 ms** | **PASS** |
| **Max Return Planning Latency** | $< 15$ ms | **2.51 ms** | **PASS** |

### 8.2 Symmetry and Length Analysis

Across all 72 POI pairs, the mean ratio of return path length to forward path length is **1.000**. 72 of 72 pairs (100.0%) exhibit length symmetry within 10%. Slight length differences ($< 10\%$) between forward and backward directions arise naturally from the greedy line-of-sight shortcutting order (string-pulling evaluates visibility from start to goal versus goal to start around convex obstacle corners).

### 8.3 Top 5 Longest Return Routes

| Rank | From POI | Return Target | Return Length (m) | Forward Length (m) | Ratio (Return/Forward) | Min Clearance | Compute Time |
|---|---|---|---|---|---|---|---|
| 1 | Last bench | door | **11.59 m** | 11.50 m | 1.007x | 0.140 m | 2.51 ms |
| 2 | door | Last bench | **11.50 m** | 11.59 m | 0.993x | 0.100 m | 1.39 ms |
| 3 | Last bench | measuring tape | **10.82 m** | 10.74 m | 1.008x | 0.140 m | 2.20 ms |
| 4 | Last bench | study table | **10.75 m** | 10.59 m | 1.015x | 0.140 m | 2.15 ms |
| 5 | measuring tape | Last bench | **10.74 m** | 10.82 m | 0.992x | 0.100 m | 1.44 ms |

---

## 9. Original Capture Path & Reverse Follow (Phase 14d)

> Evaluation environment: `scripts/export_capture_path.py` + `viewer/src/nav/capture_path.ts` validated against `viewer/public/scene/occupancy.json` (`99x120`, `0.1 m` cells, `r = 0.08 m`).
> Note: `data/home/colmap_aligned/transforms.json` is gitignored and absent in this sandbox, so real-pose extraction (`viewer/public/scene/capture_path.json`, `docs/capture_path_map.png`) will be populated once `transforms.json` is placed locally.

### 9.1 Verified Pipeline & Controller Capabilities

| Metric / Check | Measured / Verified Result | Status |
|---|---|---|
| **Pose File & Frame Convention** | `data/<scene>/colmap_aligned/transforms.json` (Nerfstudio OpenGL c2w, Y-up, floor `y = 0`, Pass 1 frames `<= 201`) | **VERIFIED** |
| **Synthetic Rectangular Corner Detection (RDP)** | Exact 4 corners `A, B, C, D` at indices `[0, 40, 60, 100]` (`test_export_capture_path.py`, `capture_path.test.ts`) | **PASS** |
| **Reversed Waypoint Order** | Exact reversal `["D", "C", "B", "A"]` with remapped `sample_index` | **PASS** |
| **Forward vs Reverse Length Symmetry** | `< 1%` relative difference (`0.0%` exact reversal of same polyline) | **PASS** |
| **5 cm Occupancy Validation & A\* Repair** | Synthetic blocked stretch repaired via 8-connected A\* + 5 cm string pulling to **100.0% circle-free** (`test_astar_repair_on_synthetic_obstacle`) | **PASS** |
| **Real Occupancy Collision Check (5 cm sampling)** | Reverse multi-leg route on `occupancy.json` achieves **100.0% free** (`blockedCount = 0`) | **PASS** |
| **Edge Cases** | Mid-path snap starts at nearest point (excludes past waypoints); endpoint arrival returns `false`; Keep Capture Gaze faces original heading during reverse auto-walk | **PASS** |
