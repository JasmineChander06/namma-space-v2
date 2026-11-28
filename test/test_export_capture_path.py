#!/usr/bin/env python3
"""Unit tests for scripts/export_capture_path.py."""

import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import numpy as np  # noqa: E402
import export_capture_path as ecp  # noqa: E402


def _make_c2w(x: float, y: float, z: float):
    return [
        [1.0, 0.0, 0.0, x],
        [0.0, 1.0, 0.0, y],
        [0.0, 0.0, 1.0, z],
        [0.0, 0.0, 0.0, 1.0],
    ]


class TestExportCapturePath(unittest.TestCase):
    def test_help_flag(self):
        res = subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "export_capture_path.py"), "--help"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0)
        self.assertIn("--transforms", res.stdout)

    def test_corner_detection_synthetic_rectangle(self):
        pts = np.array(
            [[i * 0.1, 0.0] for i in range(41)]
            + [[4.0, i * 0.1] for i in range(1, 21)]
            + [[4.0 - i * 0.1, 2.0] for i in range(1, 41)],
            dtype=np.float64,
        )
        corners = ecp.detect_corners(pts, 0.25)
        self.assertEqual(corners, [0, 40, 60, 100])

    def test_heading_matches_viewer_yaw_convention(self):
        # Going North (-Z): dx=0, dz=-1 => yaw = atan2(0, 1) = 0
        # Going West (-X): dx=-1, dz=0 => yaw = atan2(1, 0) = +pi/2
        pts = np.array([[0.0, 0.0], [0.0, -1.0], [-1.0, -1.0]], dtype=np.float64)
        hdgs = ecp.compute_headings(pts)
        self.assertAlmostEqual(hdgs[0], 0.0, places=5)
        self.assertAlmostEqual(hdgs[1], math.pi / 2, places=5)

    def test_astar_repair_on_synthetic_obstacle(self):
        # 20x20 grid, 0.1 m cell size, origin [0, 0], center obstacle at cols 8..11, rows 8..11
        w, h = 20, 20
        state = [1] * (w * h)
        walkable = [1] * (w * h)
        data = [0] * (w * h)
        for r in range(8, 12):
            for c in range(8, 12):
                idx = r * w + c
                state[idx] = 2
                walkable[idx] = 0
                data[idx] = 1
        occ = {
            "width": w,
            "height": h,
            "cell_size": 0.1,
            "origin": [0.0, 0.0],
            "state": state,
            "walkable": walkable,
            "data": data,
        }
        # Straight path cuts straight through blocked center (0.2, 1.0) -> (1.8, 1.0)
        pts = np.array([[0.25, 1.0], [1.0, 1.0], [1.75, 1.0]], dtype=np.float64)
        pre = ecp.validate_path(pts, occ, 0.05, 0.08)
        self.assertGreater(len(pre["blocked_runs"]), 0)

        repaired, reports, post = ecp.repair_blocked_stretches(pts, occ, 0.05, 0.08)
        self.assertEqual(len(reports), 1)
        self.assertEqual(post["circle_free_pct"], 100.0)
        self.assertGreater(len(repaired), 2)

    def test_cli_end_to_end_with_real_occupancy(self):
        occ_path = REPO_ROOT / "viewer" / "public" / "scene" / "occupancy.json"
        if not occ_path.exists():
            self.skipTest("occupancy.json missing")
        occ = json.loads(occ_path.read_text(encoding="utf-8"))

        # Pick walkable cells from occupancy.json around spawn [1.771, 3.523]
        frames = []
        idx = 1
        for k in range(25):
            x = 1.771
            z = 3.523 - k * 0.06
            frames.append({"file_path": f"images/frame_{idx:06d}.jpg", "transform_matrix": _make_c2w(x, 1.65, z)})
            idx += 1
        for k in range(1, 20):
            x = 1.771 - k * 0.06
            z = 3.523 - 24 * 0.06
            frames.append({"file_path": f"images/frame_{idx:06d}.jpg", "transform_matrix": _make_c2w(x, 1.65, z)})
            idx += 1
        # Chest-level pass frames (> pass_split=201) should be excluded
        frames.append({"file_path": "images/frame_000250.jpg", "transform_matrix": _make_c2w(0.0, 1.15, 0.0)})

        with tempfile.TemporaryDirectory() as tmp:
            tmp_p = Path(tmp)
            tf_p = tmp_p / "transforms.json"
            out_json = tmp_p / "capture_path.json"
            out_map = tmp_p / "capture_path_map.png"
            tf_p.write_text(json.dumps({"frames": frames}), encoding="utf-8")

            res = subprocess.run(
                [
                    sys.executable,
                    str(REPO_ROOT / "scripts" / "export_capture_path.py"),
                    "--transforms", str(tf_p),
                    "--occupancy", str(occ_path),
                    "--out-json", str(out_json),
                    "--out-map", str(out_map),
                ],
                capture_output=True,
                text=True,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr + res.stdout)
            self.assertTrue(out_json.exists())
            self.assertTrue(out_map.exists())
            exported = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(exported["version"], 1)
            self.assertGreaterEqual(len(exported["waypoints"]), 3)
            self.assertEqual(exported["waypoints"][0]["label"], "A")
            # Confirm Pass 2 frame_000250 excluded
            self.assertLessEqual(len(exported["samples"]), len(frames) - 1)


if __name__ == "__main__":
    unittest.main()
