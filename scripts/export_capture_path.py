#!/usr/bin/env python3
"""
export_capture_path.py
======================
Reads aligned Nerfstudio transforms.json (output of pipeline/align_scene.py),
extracts the EYE-LEVEL camera pass (Pass 1, frames <= pass_split in capture order),
projects to the floor plane (x, z), smooths the trajectory, removes duplicates,
and detects corners (Douglas-Peucker) to label waypoints A, B, C, D, ...

Validates samples every 5 cm against occupancy.json using exact isPointBlocked
and isCircleBlocked logic matching viewer/src/collision.ts. Repairs any blocked
stretch using 8-connected A* + 5 cm circle-verified string pulling between its
nearest free neighbours, and lists every repaired stretch.

Outputs:
  viewer/public/scene/capture_path.json  -- polyline + waypoints + headings for viewer
  docs/capture_path_map.png              -- top-down walking-guide map

Usage:
  python scripts/export_capture_path.py --help
  python scripts/export_capture_path.py --scene home

AGENTS.md compliance:
  - argparse CLI, parameters read from configs/default.yaml (--config overrides)
  - ASCII-only console output
  - Never guess CLI flags; read --help
"""

import argparse
import heapq
import json
import math
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

try:
    import numpy as np
    import yaml
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    HAS_DEPS = True
    _MISSING = ""
except ImportError as _imp_err:
    HAS_DEPS = False
    _MISSING = str(_imp_err)

Point2D = Tuple[float, float]
LABEL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def _waypoint_label(rank: int) -> str:
    if rank < len(LABEL_ALPHABET):
        return LABEL_ALPHABET[rank]
    first = (rank // 26) - 1
    second = rank % 26
    return LABEL_ALPHABET[first] + LABEL_ALPHABET[second]


def _load_yaml(config_path: Path) -> dict:
    with open(config_path, "r", encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def _load_transforms(transforms_path: Path) -> dict:
    with open(transforms_path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def _load_occupancy(occ_path: Path) -> Optional[dict]:
    if not occ_path.exists():
        return None
    with open(occ_path, "r", encoding="utf-8") as fh:
        return json.load(fh)


# ---------------------------------------------------------------------------
# Camera pose extraction
# ---------------------------------------------------------------------------

def _camera_world_pos(frame: dict) -> Tuple[float, float, float]:
    """
    Returns (x, y, z) camera centre in metric Y-up scene frame.
    transforms.json uses Nerfstudio OpenGL convention (floor y=0, Y-up).
    Camera position is the translation column of 4x4 transform_matrix.
    """
    m = frame["transform_matrix"]
    return float(m[0][3]), float(m[1][3]), float(m[2][3])


def _frame_sort_key(frame: dict) -> int:
    """Sort key: numeric suffix of file_path stem."""
    stem = Path(frame["file_path"]).stem
    digits = "".join(c for c in stem if c.isdigit())
    return int(digits) if digits else 0


def extract_eye_level_frames(
    transforms: dict,
    eye_level_height_m: float,
    height_tolerance_m: float,
    pass_split: Optional[int],
    use_height_filter: bool = False,
) -> List[dict]:
    """
    Selects frames belonging to the eye-level pass (Pass 1), ordered by frame index.
    """
    frames = transforms.get("frames", [])
    frames_sorted = sorted(frames, key=_frame_sort_key)

    if pass_split is not None and not use_height_filter:
        result = [f for f in frames_sorted if _frame_sort_key(f) <= pass_split]
        print(f"  Pass split <= {pass_split}: selected {len(result)} / {len(frames_sorted)} frames")
        return result

    lo = eye_level_height_m - height_tolerance_m
    hi = eye_level_height_m + height_tolerance_m
    result = [
        f for f in frames_sorted
        if lo <= _camera_world_pos(f)[1] <= hi
    ]
    print(
        f"  Height filter [{lo:.2f} m, {hi:.2f} m]: "
        f"selected {len(result)} / {len(frames_sorted)} frames"
    )
    return result


# ---------------------------------------------------------------------------
# Smoothing, deduplication, and RDP corner detection
# ---------------------------------------------------------------------------

def smooth_path(pts: np.ndarray, window: int) -> np.ndarray:
    """Running-mean smoothing preserving start and end anchors."""
    if window <= 1 or len(pts) < window:
        return pts.copy()
    kernel = np.ones(window, dtype=np.float64) / float(window)
    xs = np.convolve(pts[:, 0], kernel, mode="same")
    zs = np.convolve(pts[:, 1], kernel, mode="same")
    half = window // 2
    if half > 0:
        xs[:half] = pts[:half, 0]
        xs[-half:] = pts[-half:, 0]
        zs[:half] = pts[:half, 1]
        zs[-half:] = pts[-half:, 1]
    return np.column_stack([xs, zs])


def remove_duplicates(pts: np.ndarray, min_step_m: float) -> np.ndarray:
    """Remove consecutive samples closer than min_step_m while keeping final endpoint."""
    if len(pts) <= 1:
        return pts.copy()
    keep = [0]
    for i in range(1, len(pts) - 1):
        d = math.hypot(pts[i, 0] - pts[keep[-1], 0], pts[i, 1] - pts[keep[-1], 1])
        if d >= min_step_m:
            keep.append(i)
    last_idx = len(pts) - 1
    if last_idx != keep[-1]:
        d_last = math.hypot(pts[last_idx, 0] - pts[keep[-1], 0], pts[last_idx, 1] - pts[keep[-1], 1])
        if d_last >= 1e-4 or len(keep) == 1:
            keep.append(last_idx)
    return pts[keep]


def _point_line_dist(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
    ab = b - a
    ab_sq = float(np.dot(ab, ab))
    if ab_sq < 1e-12:
        return float(np.linalg.norm(p - a))
    t = max(0.0, min(1.0, float(np.dot(p - a, ab)) / ab_sq))
    proj = a + t * ab
    return float(np.linalg.norm(p - proj))


def _rdp(pts: np.ndarray, eps: float, out: List[int], lo: int, hi: int) -> None:
    if hi <= lo + 1:
        return
    max_d = 0.0
    max_i = lo
    for i in range(lo + 1, hi):
        d = _point_line_dist(pts[i], pts[lo], pts[hi])
        if d > max_d:
            max_d = d
            max_i = i
    if max_d >= eps:
        _rdp(pts, eps, out, lo, max_i)
        out.append(max_i)
        _rdp(pts, eps, out, max_i, hi)


def detect_corners(pts: np.ndarray, rdp_epsilon_m: float) -> List[int]:
    """
    Detect corner indices via Ramer-Douglas-Peucker simplification.
    Always includes start (0) and end (len - 1).
    """
    if len(pts) < 2:
        return list(range(len(pts)))
    out: List[int] = [0]
    _rdp(pts, rdp_epsilon_m, out, 0, len(pts) - 1)
    out.append(len(pts) - 1)
    return sorted(set(out))


def path_length(pts: np.ndarray) -> float:
    if len(pts) < 2:
        return 0.0
    diffs = np.diff(pts, axis=0)
    return float(np.sum(np.hypot(diffs[:, 0], diffs[:, 1])))


def compute_headings(pts: np.ndarray) -> List[float]:
    """
    Compute yaw heading in radians per sample matching viewer/src/controls.ts:
      yawToDirection(yaw) = (-sin(yaw), 0, -cos(yaw))
      => yaw = atan2(-dx, -dz)
    """
    n = len(pts)
    if n == 0:
        return []
    if n == 1:
        return [0.0]
    hdgs: List[float] = []
    for i in range(n):
        if i < n - 1:
            dx = float(pts[i + 1, 0] - pts[i, 0])
            dz = float(pts[i + 1, 1] - pts[i, 1])
        else:
            dx = float(pts[-1, 0] - pts[-2, 0])
            dz = float(pts[-1, 1] - pts[-2, 1])
        if abs(dx) < 1e-9 and abs(dz) < 1e-9:
            hdgs.append(hdgs[-1] if hdgs else 0.0)
        else:
            hdgs.append(math.atan2(-dx, -dz))
    return hdgs


# ---------------------------------------------------------------------------
# Occupancy helpers (exact match to viewer/src/collision.ts)
# ---------------------------------------------------------------------------

def is_cell_blocked(occ: dict, col: int, row: int) -> bool:
    """Matches collision.ts isBlocked(grid, col, row, limitToWalkable=false, allowUnknown=false)."""
    w = occ["width"]
    h = occ["height"]
    if col < 0 or col >= w or row < 0 or row >= h:
        return True
    idx = row * w + col
    state = occ.get("state")
    if state is not None:
        s = state[idx]
        # 1 = free, 0 = unknown, 2 = occupied, 3 = inflated
        return s != 1
    return occ["data"][idx] == 1


def is_point_blocked(occ: dict, x: float, z: float) -> bool:
    """Matches collision.ts isPointBlocked."""
    ox, oz = occ["origin"][0], occ["origin"][1]
    cs = occ["cell_size"]
    col = int(math.floor((x - ox) / cs))
    row = int(math.floor((z - oz) / cs))
    return is_cell_blocked(occ, col, row)


def is_circle_blocked(occ: dict, cx: float, cz: float, radius: float) -> bool:
    """Matches collision.ts isCircleBlocked (nearest-point-on-cell test)."""
    ox, oz = occ["origin"][0], occ["origin"][1]
    cs = occ["cell_size"]
    r_sq = radius * radius

    min_col = int(math.floor((cx - radius - ox) / cs))
    max_col = int(math.floor((cx + radius - ox) / cs))
    min_row = int(math.floor((cz - radius - oz) / cs))
    max_row = int(math.floor((cz + radius - oz) / cs))

    for row in range(min_row, max_row + 1):
        cell_min_z = oz + row * cs
        cell_max_z = cell_min_z + cs
        nearest_z = max(cell_min_z, min(cell_max_z, cz))
        dz = cz - nearest_z
        for col in range(min_col, max_col + 1):
            if not is_cell_blocked(occ, col, row):
                continue
            cell_min_x = ox + col * cs
            cell_max_x = cell_min_x + cs
            nearest_x = max(cell_min_x, min(cell_max_x, cx))
            dx = cx - nearest_x
            if (dx * dx + dz * dz) < r_sq:
                return True
    return False


def _cell_center(occ: dict, col: int, row: int) -> Point2D:
    ox, oz = occ["origin"][0], occ["origin"][1]
    cs = occ["cell_size"]
    return (ox + (col + 0.5) * cs, oz + (row + 0.5) * cs)


def _world_to_cell(occ: dict, x: float, z: float) -> Tuple[int, int]:
    ox, oz = occ["origin"][0], occ["origin"][1]
    cs = occ["cell_size"]
    return (int(math.floor((x - ox) / cs)), int(math.floor((z - oz) / cs)))


def _is_walkable_cell(occ: dict, col: int, row: int, player_radius: float) -> bool:
    w = occ["width"]
    h = occ["height"]
    if col < 0 or col >= w or row < 0 or row >= h:
        return False
    idx = row * w + col
    walkable = occ.get("walkable")
    if walkable is not None and walkable[idx] != 1:
        return False
    if is_cell_blocked(occ, col, row):
        return False
    cx, cz = _cell_center(occ, col, row)
    return not is_circle_blocked(occ, cx, cz, player_radius)


def _snap_to_free(occ: dict, x: float, z: float, player_radius: float, max_dist_m: float = 2.0) -> Optional[Point2D]:
    if not is_circle_blocked(occ, x, z, player_radius):
        return (x, z)
    sc, sr = _world_to_cell(occ, x, z)
    cs = occ["cell_size"]
    max_cells = int(math.ceil(max_dist_m / cs))
    best_pt: Optional[Point2D] = None
    best_d2 = float("inf")
    for r_ring in range(max_cells + 1):
        for dr in range(-r_ring, r_ring + 1):
            for dc in range(-r_ring, r_ring + 1):
                if abs(dr) != r_ring and abs(dc) != r_ring:
                    continue
                nc, nr = sc + dc, sr + dr
                if _is_walkable_cell(occ, nc, nr, player_radius):
                    wx, wz = _cell_center(occ, nc, nr)
                    d2 = (wx - x) ** 2 + (wz - z) ** 2
                    if d2 < best_d2:
                        best_d2 = d2
                        best_pt = (wx, wz)
        if best_pt is not None:
            return best_pt
    return None


def _is_segment_circle_free(
    occ: dict,
    p1: Point2D,
    p2: Point2D,
    player_radius: float,
    sample_step_m: float = 0.05,
) -> bool:
    dist = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    if dist < 1e-6:
        return not is_circle_blocked(occ, p1[0], p1[1], player_radius)
    steps = max(1, int(math.ceil(dist / sample_step_m)))
    for s in range(steps + 1):
        t = s / float(steps)
        sx = p1[0] + t * (p2[0] - p1[0])
        sz = p1[1] + t * (p2[1] - p1[1])
        if is_circle_blocked(occ, sx, sz, player_radius):
            return False
    return True


def astar_repair_segment(
    occ: dict,
    start_pt: Point2D,
    goal_pt: Point2D,
    player_radius: float = 0.08,
    sample_step_m: float = 0.05,
) -> Optional[List[Point2D]]:
    """
    8-connected A* + 5 cm circle-verified string-pulling matching pathfinder.ts.
    Returns list of repaired waypoints [start_pt, ..., goal_pt] or None if unreachable.
    """
    start = _snap_to_free(occ, start_pt[0], start_pt[1], player_radius)
    goal = _snap_to_free(occ, goal_pt[0], goal_pt[1], player_radius)
    if start is None or goal is None:
        return None

    sc, sr = _world_to_cell(occ, start[0], start[1])
    gc, gr = _world_to_cell(occ, goal[0], goal[1])
    if (sc, sr) == (gc, gr):
        return [start, goal]

    w = occ["width"]
    h = occ["height"]
    cs = occ["cell_size"]
    clearance = occ.get("clearance_m")
    sqrt2 = math.sqrt(2.0)
    octile_k = sqrt2 - 1.0

    def h_cost(c: int, r: int) -> float:
        dc = abs(c - gc)
        dr = abs(r - gr)
        return cs * (max(dc, dr) + octile_k * min(dc, dr))

    g_score: Dict[Tuple[int, int], float] = {(sc, sr): 0.0}
    came_from: Dict[Tuple[int, int], Tuple[int, int]] = {}
    heap: List[Tuple[float, float, int, int]] = [(h_cost(sc, sr), 0.0, sc, sr)]

    found = False
    while heap:
        _, g, c, r = heapq.heappop(heap)
        if (c, r) == (gc, gr):
            found = True
            break
        if g > g_score.get((c, r), float("inf")) + 1e-6:
            continue

        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dc == 0 and dr == 0:
                    continue
                nc, nr = c + dc, r + dr
                if not _is_walkable_cell(occ, nc, nr, player_radius):
                    continue
                if dc != 0 and dr != 0:
                    if not _is_walkable_cell(occ, nc, r, player_radius) or not _is_walkable_cell(occ, c, nr, player_radius):
                        continue

                step = (sqrt2 if (dc != 0 and dr != 0) else 1.0) * cs
                penalty = 1.0
                if clearance is not None:
                    clr = clearance[nr * w + nc]
                    if clr < 0.45:
                        penalty = 1.0 + 0.25 * (0.45 - clr) / 0.45

                ng = g + step * penalty
                if ng < g_score.get((nc, nr), float("inf")):
                    g_score[(nc, nr)] = ng
                    came_from[(nc, nr)] = (c, r)
                    heapq.heappush(heap, (ng + h_cost(nc, nr), ng, nc, nr))

    if not found:
        return None

    # Reconstruct raw cell centers
    raw_cells: List[Tuple[int, int]] = []
    cur = (gc, gr)
    while cur != (sc, sr):
        raw_cells.append(cur)
        cur = came_from[cur]
    raw_cells.reverse()

    raw_pts: List[Point2D] = [start]
    for c, r in raw_cells[:-1]:
        raw_pts.append(_cell_center(occ, c, r))
    if len(raw_cells) > 0:
        raw_pts.append(goal)

    # Greedy string pulling verified at 5 cm circle sampling
    smoothed: List[Point2D] = [raw_pts[0]]
    anchor = 0
    while anchor < len(raw_pts) - 1:
        furthest = anchor + 1
        for j in range(len(raw_pts) - 1, anchor, -1):
            if _is_segment_circle_free(occ, raw_pts[anchor], raw_pts[j], player_radius, sample_step_m):
                furthest = j
                break
        smoothed.append(raw_pts[furthest])
        anchor = furthest

    return smoothed


# ---------------------------------------------------------------------------
# Path validation (5 cm sampling) + A* stretch repair
# ---------------------------------------------------------------------------

def _resample_for_check(pts: np.ndarray, sample_step_m: float) -> List[Tuple[float, float, int]]:
    """Returns list of (x, z, source_vertex_idx) spaced at <= sample_step_m."""
    samples: List[Tuple[float, float, int]] = []
    for seg in range(len(pts) - 1):
        p1 = pts[seg]
        p2 = pts[seg + 1]
        dx = float(p2[0] - p1[0])
        dz = float(p2[1] - p1[1])
        seg_len = math.hypot(dx, dz)
        if seg_len < 1e-6:
            continue
        n_steps = max(1, int(math.ceil(seg_len / sample_step_m)))
        for k in range(n_steps):
            t = k / float(n_steps)
            samples.append((float(p1[0]) + t * dx, float(p1[1]) + t * dz, seg))
    if len(pts) > 0:
        samples.append((float(pts[-1, 0]), float(pts[-1, 1]), len(pts) - 1))
    return samples


def validate_path(
    pts: np.ndarray,
    occ: dict,
    sample_step_m: float = 0.05,
    player_radius_m: float = 0.08,
) -> dict:
    """
    Samples the path every `sample_step_m` and checks both isPointBlocked and
    isCircleBlocked(player_radius_m).
    Returns detailed metrics dict including contiguous blocked stretches.
    """
    samples = _resample_for_check(pts, sample_step_m)
    total = len(samples)
    pt_free = 0
    circle_free = 0
    blocked_runs: List[Tuple[int, int]] = []
    in_blocked = False
    run_start = -1

    for i, (sx, sz, _) in enumerate(samples):
        pt_blk = is_point_blocked(occ, sx, sz)
        cir_blk = is_circle_blocked(occ, sx, sz, player_radius_m)
        if not pt_blk:
            pt_free += 1
        if not cir_blk:
            circle_free += 1

        if pt_blk or cir_blk:
            if not in_blocked:
                in_blocked = True
                run_start = i
        else:
            if in_blocked:
                blocked_runs.append((run_start, i - 1))
                in_blocked = False

    if in_blocked:
        blocked_runs.append((run_start, total - 1))

    return {
        "total_samples": total,
        "point_free": pt_free,
        "circle_free": circle_free,
        "point_free_pct": (100.0 * pt_free / total) if total > 0 else 100.0,
        "circle_free_pct": (100.0 * circle_free / total) if total > 0 else 100.0,
        "blocked_runs": blocked_runs,
        "samples": samples,
    }


def repair_blocked_stretches(
    pts: np.ndarray,
    occ: dict,
    sample_step_m: float = 0.05,
    player_radius_m: float = 0.08,
) -> Tuple[np.ndarray, List[str], dict]:
    """
    Checks every 5 cm sample against occupancy grid. For every contiguous blocked
    stretch, finds the nearest free vertex/sample before and after the stretch
    and splices an A* + circle-verified string-pulled path between them.
    """
    val = validate_path(pts, occ, sample_step_m, player_radius_m)
    blocked_runs: List[Tuple[int, int]] = val["blocked_runs"]
    if not blocked_runs:
        return pts, [], val

    samples = val["samples"]
    n_samples = len(samples)

    # Map blocked stretches into vertex spans on pts
    repaired_pts: List[Point2D] = []
    reports: List[str] = []
    cur_vertex = 0

    for run_start, run_end in blocked_runs:
        # Nearest free sample strictly before run_start, and strictly after run_end
        before_idx = max(0, run_start - 1)
        while before_idx > 0 and is_circle_blocked(occ, samples[before_idx][0], samples[before_idx][1], player_radius_m):
            before_idx -= 1

        after_idx = min(n_samples - 1, run_end + 1)
        while after_idx < n_samples - 1 and is_circle_blocked(occ, samples[after_idx][0], samples[after_idx][1], player_radius_m):
            after_idx += 1

        v_start = samples[before_idx][2]
        v_end = min(len(pts) - 1, samples[after_idx][2] + 1)

        if v_start < cur_vertex:
            # Overlaps already repaired span; merge from previous tail
            start_pt = repaired_pts[-1]
        else:
            for vi in range(cur_vertex, v_start + 1):
                repaired_pts.append((float(pts[vi, 0]), float(pts[vi, 1])))
            start_pt = (samples[before_idx][0], samples[before_idx][1])

        goal_pt = (samples[after_idx][0], samples[after_idx][1])
        astar_pts = astar_repair_segment(occ, start_pt, goal_pt, player_radius_m, sample_step_m)

        if astar_pts and len(astar_pts) >= 2:
            # Splice A* path (avoid duplicating start_pt)
            for ap in astar_pts[1:]:
                if math.hypot(ap[0] - repaired_pts[-1][0], ap[1] - repaired_pts[-1][1]) > 1e-4:
                    repaired_pts.append(ap)
            rep_len = sum(
                math.hypot(astar_pts[k + 1][0] - astar_pts[k][0], astar_pts[k + 1][1] - astar_pts[k][1])
                for k in range(len(astar_pts) - 1)
            )
            reports.append(
                f"  Repaired stretch samples [{run_start}..{run_end}]: "
                f"({start_pt[0]:.3f}, {start_pt[1]:.3f}) -> ({goal_pt[0]:.3f}, {goal_pt[1]:.3f}) "
                f"via A* ({len(astar_pts)} pts, {rep_len:.2f} m)"
            )
        else:
            reports.append(
                f"  [WARN] Could not find A* repair for samples [{run_start}..{run_end}]: "
                f"({start_pt[0]:.3f}, {start_pt[1]:.3f}) -> ({goal_pt[0]:.3f}, {goal_pt[1]:.3f})"
            )
            for vi in range(max(cur_vertex, v_start + 1), v_end + 1):
                repaired_pts.append((float(pts[vi, 0]), float(pts[vi, 1])))

        cur_vertex = max(cur_vertex, v_end + 1)

    for vi in range(cur_vertex, len(pts)):
        repaired_pts.append((float(pts[vi, 0]), float(pts[vi, 1])))

    out_arr = np.array(repaired_pts, dtype=np.float64)
    post_val = validate_path(out_arr, occ, sample_step_m, player_radius_m)
    return out_arr, reports, post_val


# ---------------------------------------------------------------------------
# Map rendering (top-down over occupancy grid, +Z pointing down like minimap)
# ---------------------------------------------------------------------------

def render_map(
    pts: np.ndarray,
    waypoint_indices: List[int],
    occ: Optional[dict],
    output_png: Path,
    rdp_epsilon_m: float,
) -> None:
    fig, ax = plt.subplots(1, 1, figsize=(10, 8), dpi=140)
    ax.set_facecolor("#0d1117")
    fig.patch.set_facecolor("#0b0d12")

    if occ is not None:
        w = occ["width"]
        h = occ["height"]
        ox, oz = occ["origin"][0], occ["origin"][1]
        cs = occ["cell_size"]
        extent = [ox, ox + w * cs, oz + h * cs, oz]  # top=oz, bottom=oz+h*cs so +Z points down

        state = occ.get("state")
        if state is not None:
            st_arr = np.array(state, dtype=np.int32).reshape(h, w)
            # Color map RGBA: 0=unknown (#161b22), 1=free (#e2e8f0), 2=occupied (#11141a), 3=inflated (#334155)
            rgb = np.zeros((h, w, 3), dtype=np.float32)
            rgb[st_arr == 0] = [0.10, 0.12, 0.16]
            rgb[st_arr == 1] = [0.85, 0.89, 0.94]
            rgb[st_arr == 2] = [0.06, 0.07, 0.10]
            rgb[st_arr == 3] = [0.22, 0.27, 0.35]
            ax.imshow(rgb, origin="upper", extent=extent, interpolation="nearest", alpha=0.92, zorder=1)
        else:
            data = np.array(occ["data"], dtype=np.float32).reshape(h, w)
            # data: 1=occupied (dark), 0=free (light)
            ax.imshow(1.0 - data, origin="upper", extent=extent, cmap="gray", vmin=0, vmax=1, alpha=0.85, zorder=1)

    xs = pts[:, 0]
    zs = pts[:, 1]
    ax.plot(xs, zs, color="#0284c7", linewidth=2.6, alpha=0.95, zorder=3, label="Capture path (Forward A -> ...)")
    ax.plot(xs, zs, color="#00e5ff", linewidth=1.3, alpha=0.95, zorder=4)

    # Arrows every ~0.8 m
    cum = 0.0
    next_arrow = 0.4
    for i in range(len(pts) - 1):
        dx = pts[i + 1, 0] - pts[i, 0]
        dz = pts[i + 1, 1] - pts[i, 1]
        seg_len = math.hypot(dx, dz)
        if seg_len < 1e-4:
            continue
        cum += seg_len
        if cum >= next_arrow:
            mx = 0.5 * (pts[i, 0] + pts[i + 1, 0])
            mz = 0.5 * (pts[i, 1] + pts[i + 1, 1])
            ax.annotate(
                "",
                xy=(mx + dx / seg_len * 0.12, mz + dz / seg_len * 0.12),
                xytext=(mx - dx / seg_len * 0.12, mz - dz / seg_len * 0.12),
                arrowprops=dict(arrowstyle="-|>", color="#0f172a", facecolor="#00e5ff", lw=1.5, mutation_scale=13),
                zorder=5,
            )
            next_arrow = cum + 0.8

    colors_wp = ["#16a34a", "#ea580c", "#9333ea", "#dc2626", "#ca8a04", "#0891b2", "#db2777", "#65a30d"]
    for rank, idx in enumerate(waypoint_indices):
        label = _waypoint_label(rank)
        px, pz = pts[idx, 0], pts[idx, 1]
        col = colors_wp[rank % len(colors_wp)]
        ax.scatter([px], [pz], s=180, color=col, zorder=6, edgecolors="white", linewidths=1.5)
        ax.text(
            px, pz, label,
            fontsize=10, fontweight="bold", color="white",
            ha="center", va="center", zorder=7,
        )

    ax.set_xlabel("X (metres, +East)", color="#e2e8f0", fontsize=10)
    ax.set_ylabel("Z (metres, +South / Down)", color="#e2e8f0", fontsize=10)
    ax.tick_params(colors="#cbd5e1")
    for spine in ax.spines.values():
        spine.set_edgecolor("#334155")

    last_lbl = _waypoint_label(len(waypoint_indices) - 1) if waypoint_indices else "?"
    ax.set_title(
        f"Capture Path Walking Guide (Forward A -> {last_lbl}, Reverse {last_lbl} -> A)",
        color="white", fontsize=12, fontweight="bold",
    )
    ax.set_aspect("equal")
    ax.grid(True, color="#475569", linewidth=0.5, alpha=0.35)
    ax.legend(facecolor="#1e293b", edgecolor="#475569", labelcolor="white", loc="upper right", fontsize=9)

    total_len = path_length(pts)
    ax.text(
        0.01, 0.01,
        f"Length: {total_len:.2f} m | Waypoints: {len(waypoint_indices)} | RDP eps: {rdp_epsilon_m:.2f} m",
        transform=ax.transAxes,
        va="bottom", ha="left",
        color="#cbd5e1", fontsize=8.5,
        bbox=dict(boxstyle="round,pad=0.3", facecolor="#0f172a", edgecolor="#334155", alpha=0.85),
    )

    output_png.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(str(output_png), bbox_inches="tight", facecolor=fig.get_facecolor())
    plt.close(fig)
    print(f"  Map saved: {output_png}")


# ---------------------------------------------------------------------------
# JSON output builder
# ---------------------------------------------------------------------------

def build_capture_path_json(
    pts: np.ndarray,
    headings: List[float],
    waypoint_indices: List[int],
    total_length_m: float,
) -> dict:
    samples = [
        {"x": round(float(pts[i, 0]), 5), "z": round(float(pts[i, 1]), 5), "heading_rad": round(float(headings[i]), 5)}
        for i in range(len(pts))
    ]
    waypoints = [
        {
            "label": _waypoint_label(rank),
            "sample_index": int(idx),
            "x": round(float(pts[idx, 0]), 5),
            "z": round(float(pts[idx, 1]), 5),
        }
        for rank, idx in enumerate(waypoint_indices)
    ]
    return {
        "version": 1,
        "total_length_m": round(float(total_length_m), 4),
        "samples": samples,
        "waypoints": waypoints,
    }


def main(argv=None):
    if not HAS_DEPS:
        print(f"[ERROR] Missing Python dependency: {_MISSING}")
        print("  Activate venv or install missing package before re-running.")
        sys.exit(1)

    repo_root = Path(__file__).resolve().parent.parent
    default_config = repo_root / "configs" / "default.yaml"

    ap = argparse.ArgumentParser(
        description="Export aligned eye-level capture path to viewer/public/scene/capture_path.json and docs/capture_path_map.png."
    )
    ap.add_argument("--config", default=str(default_config), help="Path to YAML config (default: configs/default.yaml)")
    ap.add_argument("--scene", default=None, help="Scene name (default: home)")
    ap.add_argument("--transforms", default=None, help="Path to aligned transforms.json")
    ap.add_argument("--occupancy", default=None, help="Path to occupancy.json")
    ap.add_argument("--out-json", default=None, help="Output JSON path (default: viewer/public/scene/capture_path.json)")
    ap.add_argument("--out-map", default=None, help="Output map PNG path (default: docs/capture_path_map.png)")
    ap.add_argument("--smooth-window", type=int, default=None, help="Running-mean smoothing window (frames)")
    ap.add_argument("--min-step-m", type=float, default=None, help="Min distance between deduplicated samples (m)")
    ap.add_argument("--rdp-epsilon-m", type=float, default=None, help="Douglas-Peucker tolerance for corners (m)")
    ap.add_argument("--sample-step-m", type=float, default=None, help="Validation & repair sampling step (m)")
    ap.add_argument("--player-radius-m", type=float, default=None, help="Circle collision radius (m)")
    ap.add_argument("--pass-split", type=int, default=None, help="Max frame index for Pass 1 eye-level pass")
    ap.add_argument("--use-height-filter", action="store_true", help="Filter eye-level frames by camera height Y instead of pass_split")
    args = ap.parse_args(argv)

    cfg = {}
    if Path(args.config).exists():
        cfg = _load_yaml(Path(args.config)) or {}
    else:
        print(f"  [WARN] Config not found at {args.config}; using built-in defaults.")

    capture_cfg = cfg.get("capture_path", {})
    align_cfg = cfg.get("align", cfg.get("alignment", {}))
    occ_cfg = cfg.get("occupancy", {})

    scene = args.scene or (cfg.get("scene") if cfg.get("scene") not in (None, "sample") else "home")
    smooth_window = args.smooth_window if args.smooth_window is not None else int(capture_cfg.get("smooth_window", 7))
    min_step_m = args.min_step_m if args.min_step_m is not None else float(capture_cfg.get("min_step_m", 0.05))
    rdp_epsilon_m = args.rdp_epsilon_m if args.rdp_epsilon_m is not None else float(capture_cfg.get("rdp_epsilon_m", 0.35))
    sample_step_m = args.sample_step_m if args.sample_step_m is not None else float(capture_cfg.get("sample_step_m", 0.05))
    player_radius_m = args.player_radius_m if args.player_radius_m is not None else float(capture_cfg.get("player_radius_m", occ_cfg.get("player_radius_m", 0.08)))
    eye_level_height_m = float(align_cfg.get("eye_level_height_m", 1.45))
    height_tolerance_m = float(capture_cfg.get("height_tolerance_m", 0.40))
    pass_split = args.pass_split if args.pass_split is not None else int(capture_cfg.get("pass_split", 201))

    transforms_path = Path(args.transforms) if args.transforms else (repo_root / "data" / scene / "colmap_aligned" / "transforms.json")
    occ_path = Path(args.occupancy) if args.occupancy else (repo_root / "viewer" / "public" / "scene" / "occupancy.json")
    out_json = Path(args.out_json) if args.out_json else (repo_root / "viewer" / "public" / "scene" / "capture_path.json")
    out_map = Path(args.out_map) if args.out_map else (repo_root / "docs" / "capture_path_map.png")

    print("=" * 60)
    print("export_capture_path.py")
    print("=" * 60)
    print(f"  Scene          : {scene}")
    print(f"  transforms.json: {transforms_path}")
    print(f"  occupancy.json : {occ_path}")
    print(f"  out JSON       : {out_json}")
    print(f"  out map        : {out_map}")
    print(f"  smooth window  : {smooth_window}")
    print(f"  min step       : {min_step_m:.3f} m")
    print(f"  RDP epsilon    : {rdp_epsilon_m:.3f} m")
    print(f"  sample step    : {sample_step_m:.3f} m")
    print(f"  player radius  : {player_radius_m:.3f} m")
    print(f"  pass split     : {pass_split}")
    print()

    if not transforms_path.exists():
        print(f"[ERROR] transforms.json not found: {transforms_path}")
        print("  Place aligned transforms.json at data/<scene>/colmap_aligned/transforms.json or pass --transforms <path>.")
        sys.exit(1)

    print("Step 1: Loading transforms.json ...")
    transforms = _load_transforms(transforms_path)
    print(f"  Total frames in transforms.json: {len(transforms.get('frames', []))}")

    print("Step 2: Extracting eye-level pass frames (Pass 1) ...")
    eye_frames = extract_eye_level_frames(
        transforms, eye_level_height_m, height_tolerance_m, pass_split, args.use_height_filter
    )
    if len(eye_frames) < 2:
        print(f"[ERROR] Only {len(eye_frames)} eye-level frame(s) found -- cannot build capture path.")
        sys.exit(1)

    print("Step 3: Projecting camera centres to floor plane (x, z) ...")
    raw_pts = np.array([[_camera_world_pos(f)[0], _camera_world_pos(f)[2]] for f in eye_frames], dtype=np.float64)
    ys = [_camera_world_pos(f)[1] for f in eye_frames]
    print(f"  Raw points: {len(raw_pts)}, Y height mean={np.mean(ys):.3f} m (min={np.min(ys):.3f}, max={np.max(ys):.3f})")

    print(f"Step 4: Smoothing (window={smooth_window}) and deduplicating (min_step={min_step_m} m) ...")
    smoothed = smooth_path(raw_pts, smooth_window)
    deduped = remove_duplicates(smoothed, min_step_m)
    print(f"  After smoothing & dedup: {len(deduped)} points")

    occ = _load_occupancy(occ_path)
    repair_reports: List[str] = []
    if occ is None:
        print(f"  [WARN] occupancy.json not found at {occ_path} -- skipping occupancy validation & repair.")
        final_pts = deduped
        pre_val = None
        post_val = None
    else:
        print(f"Step 5: Validating 5 cm samples against occupancy.json (isPointBlocked & isCircleBlocked r={player_radius_m} m) ...")
        pre_val = validate_path(deduped, occ, sample_step_m, player_radius_m)
        print(
            f"  Pre-repair: {pre_val['total_samples']} samples | "
            f"point-free {pre_val['point_free']}/{pre_val['total_samples']} ({pre_val['point_free_pct']:.2f}%) | "
            f"circle-free {pre_val['circle_free']}/{pre_val['total_samples']} ({pre_val['circle_free_pct']:.2f}%) | "
            f"blocked stretches={len(pre_val['blocked_runs'])}"
        )
        final_pts, repair_reports, post_val = repair_blocked_stretches(
            deduped, occ, sample_step_m, player_radius_m
        )
        if repair_reports:
            print("  Repaired blocked stretches (A* + 5 cm string pulling):")
            for r in repair_reports:
                print(r)
            print(
                f"  Post-repair: {post_val['total_samples']} samples | "
                f"point-free {post_val['point_free']}/{post_val['total_samples']} ({post_val['point_free_pct']:.2f}%) | "
                f"circle-free {post_val['circle_free']}/{post_val['total_samples']} ({post_val['circle_free_pct']:.2f}%)"
            )
        else:
            print("  All 5 cm samples are free -- no repairs needed.")

    print(f"Step 6: Detecting corners (RDP epsilon={rdp_epsilon_m} m) ...")
    corner_indices = detect_corners(final_pts, rdp_epsilon_m)
    labels_str = " -> ".join(_waypoint_label(i) for i in range(len(corner_indices)))
    print(f"  Waypoints ({len(corner_indices)}): {labels_str}")

    headings = compute_headings(final_pts)
    total_len = path_length(final_pts)
    print(f"  Total length: {total_len:.3f} m")

    print("Step 7: Writing capture_path.json and capture_path_map.png ...")
    path_data = build_capture_path_json(final_pts, headings, corner_indices, total_len)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    with open(out_json, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(path_data, fh, indent=2)
    print(f"  Written: {out_json}")

    render_map(final_pts, corner_indices, occ, out_map, rdp_epsilon_m)

    print()
    print("=" * 60)
    print("DONE")
    print(f"  capture_path.json : {out_json}")
    print(f"  capture_path_map  : {out_map}")
    print(f"  Total length      : {total_len:.3f} m")
    print(f"  Waypoints         : {labels_str}")
    if post_val is not None:
        print(f"  Free samples      : {post_val['circle_free']}/{post_val['total_samples']} ({post_val['circle_free_pct']:.2f}%)")
    print("=" * 60)


if __name__ == "__main__":
    main()
