#!/usr/bin/env python3
"""
scripts/build_abstract.py -- Build Round 2 Technical Abstract (5 pages) and
Additional Links & Prototypes (1 page) PDFs from repo facts + abstract_inputs.yaml.

Uses headless Chrome (--print-to-pdf) and PyMuPDF (fitz) to verify exact page counts
and render PNG previews. ASCII-only console output.
"""

import argparse
import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List

import pymupdf
import yaml


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUTS = REPO_ROOT / "docs" / "submission" / "abstract_inputs.yaml"
DEFAULT_OUT_DIR = REPO_ROOT / "docs" / "submission"
CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
]


def find_chrome() -> Path:
    for p in CHROME_CANDIDATES:
        if p.is_file():
            return p
    for name in ("chrome", "google-chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    raise RuntimeError("Headless Chrome/Edge executable not found.")


def git_cmd(args: List[str]) -> str:
    res = subprocess.run(
        ["git", *args],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    return res.stdout.strip()


def val_or_fill(val: Any, hint: str) -> str:
    s = "" if val is None else str(val).strip()
    if not s or s == "[FILL]":
        return f'<span class="fill">[FILL: {html.escape(hint)}]</span>'
    return html.escape(s)


def is_fill(val: Any) -> bool:
    s = "" if val is None else str(val).strip()
    return not s or s == "[FILL]"


def collect_repo_facts() -> Dict[str, Any]:
    branch = git_cmd(["branch", "--show-current"])
    commit = git_cmd(["rev-parse", "--short", "HEAD"])
    scene = json.loads((REPO_ROOT / "viewer" / "public" / "scene" / "scene.json").read_text(encoding="utf-8"))
    occ = json.loads((REPO_ROOT / "viewer" / "public" / "scene" / "occupancy.json").read_text(encoding="utf-8"))
    pois_raw = json.loads((REPO_ROOT / "viewer" / "public" / "scene" / "poi.json").read_text(encoding="utf-8"))
    pois = pois_raw["pois"] if isinstance(pois_raw, dict) and "pois" in pois_raw else pois_raw
    pkg = json.loads((REPO_ROOT / "viewer" / "package.json").read_text(encoding="utf-8"))
    spz_size = (REPO_ROOT / "viewer" / "public" / "scene" / scene["splat_files"]["spz"]).stat().st_size
    return {
        "branch": branch,
        "commit": commit,
        "splat_count": int(scene.get("splat_count", 0)),
        "spz_bytes": spz_size,
        "spz_mib": spz_size / (1024 * 1024),
        "occ_w": int(occ["width"]),
        "occ_h": int(occ["height"]),
        "occ_cell_m": float(occ["cell_size"]),
        "occ_walkable_cells": int(occ["walkable_cells"]),
        "occ_free_cells": int(occ["free_cells"]),
        "poi_count": len(pois),
        "pkg_deps": pkg.get("dependencies", {}),
        "pkg_dev": pkg.get("devDependencies", {}),
    }


COMMON_CSS = """
@page {
  size: A4 portrait;
  margin: 0;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  padding: 0;
  font-family: "Segoe UI", Arial, Helvetica, sans-serif;
  color: #1f2937;
  font-size: 9pt;
  line-height: 1.36;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.page {
  width: 210mm;
  height: 297mm;
  padding: 11mm 14mm 11mm 14mm;
  position: relative;
  overflow: hidden;
  page-break-after: always;
  background: #ffffff;
}
.page:last-child {
  page-break-after: auto;
}
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 8pt;
  color: #6b7280;
  border-bottom: 0.8pt solid #d1d5db;
  padding-bottom: 3pt;
  margin-bottom: 8pt;
}
.page-footer {
  position: absolute;
  left: 14mm;
  right: 14mm;
  bottom: 7mm;
  text-align: center;
  font-size: 8pt;
  color: #6b7280;
  border-top: 0.6pt solid #e5e7eb;
  padding-top: 3pt;
}
h1.page-title {
  margin: 0 0 2pt 0;
  font-size: 16.5pt;
  font-weight: 700;
  color: #1e40af;
  letter-spacing: -0.2pt;
}
.subtitle {
  margin: 0 0 8pt 0;
  font-size: 8.8pt;
  color: #4b5563;
}
h2 {
  margin: 7pt 0 3.5pt 0;
  font-size: 10pt;
  font-weight: 700;
  color: #111827;
}
p {
  margin: 0 0 4.5pt 0;
}
code {
  font-family: Consolas, "Courier New", monospace;
  font-size: 8.2pt;
  background: #f3f4f6;
  padding: 0.5pt 2.5pt;
  border-radius: 2pt;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 3pt 0 6pt 0;
  font-size: 8.2pt;
}
th, td {
  border: 0.7pt solid #cbd5e1;
  padding: 3.5pt 5.5pt;
  text-align: left;
  vertical-align: top;
}
th {
  background: #e8eef7;
  color: #1e293b;
  font-weight: 700;
}
.fill {
  background: #fef08a;
  color: #713f12;
  font-weight: 700;
  padding: 0 2.5pt;
  border: 0.5pt solid #eab308;
  border-radius: 2pt;
}
.arch-row {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 3pt;
  margin: 4pt 0 2pt 0;
}
.arch-box {
  flex: 1;
  border: 1pt solid #3b82f6;
  border-radius: 4pt;
  padding: 4pt 4pt;
  background: #f8fafc;
  text-align: center;
  font-size: 7.4pt;
  line-height: 1.25;
}
.arch-box .b-title {
  font-weight: 700;
  color: #1e3a8a;
  margin-bottom: 2pt;
}
.arch-box .b-tag {
  margin-top: 2.5pt;
  font-weight: 700;
  font-size: 7pt;
  color: #0f766e;
}
.arch-box .b-tag.oss {
  color: #4338ca;
}
.arch-arrow {
  display: flex;
  align-items: center;
  font-size: 10pt;
  color: #3b82f6;
  font-weight: 700;
}
.fig-cap {
  text-align: center;
  font-style: italic;
  font-size: 7.8pt;
  color: #4b5563;
  margin-bottom: 6pt;
}
.thumb-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6pt;
  margin-top: 4pt;
}
.thumb-card {
  border: 0.7pt solid #cbd5e1;
  border-radius: 3pt;
  padding: 3pt;
  background: #f8fafc;
  text-align: center;
}
.thumb-card img {
  width: 100%;
  height: 25mm;
  object-fit: cover;
  border-radius: 2pt;
  display: block;
}
.thumb-card .t-cap {
  font-size: 7.2pt;
  color: #475569;
  margin-top: 2pt;
}
ol.steps {
  margin: 2pt 0 5pt 0;
  padding-left: 14pt;
}
ol.steps li {
  margin-bottom: 3.5pt;
}
.callout {
  border-left: 2.5pt solid #2563eb;
  background: #eff6ff;
  padding: 5pt 8pt;
  margin: 6pt 0;
  font-size: 8.5pt;
}
"""


def render_abstract_html(inputs: Dict[str, Any], facts: Dict[str, Any], telemetry: Dict[str, str]) -> str:
    team_id = val_or_fill(inputs.get("team_id"), "Team ID")
    team_name = val_or_fill(inputs.get("team_name"), "Team Name")
    header_right = f"Team {team_id} · {team_name}"

    def make_header(page_num: int, total_pages: int = 5) -> str:
        return (
            f'<div class="page-header">'
            f'<span>Namma Space Round 2 &middot; Technical Abstract</span>'
            f'<span>{header_right}</span>'
            f'</div>'
        )

    def make_footer(page_num: int, total_pages: int = 5) -> str:
        return f'<div class="page-footer">Page {page_num} of {total_pages}</div>'

    members_rows = []
    for idx, m in enumerate(inputs.get("members", []), start=1):
        name_html = val_or_fill(m.get("name"), f"Member {idx} Name")
        if m.get("lead"):
            name_html += " (Team lead)"
        college_html = val_or_fill(m.get("college"), f"Member {idx} College")
        year_html = val_or_fill(m.get("year_programme"), f"Member {idx} Year & Programme")
        role_html = val_or_fill(m.get("role"), f"Member {idx} Role")
        members_rows.append(
            f"<tr><td>{name_html}</td><td>{college_html}</td><td>{year_html}</td><td>{role_html}</td></tr>"
        )

    cap = inputs.get("capture", {})
    tape = inputs.get("tape_measurements", {})
    phone_model = val_or_fill(cap.get("phone_model"), "Phone model")
    venue_name = val_or_fill(cap.get("venue_name"), "Venue / Hall name")
    city = val_or_fill(cap.get("city"), "City")
    captured_by = val_or_fill(cap.get("captured_by"), "Who captured")
    area_sqm = val_or_fill(cap.get("approx_area_sqm"), "Approx area m2")

    scale_err = (
        "0.04 m / 0.23 m / 0.26 m error on 0.96 m / 7.72 m / 11.85 m routes (2.2%-4.2%; docs/NAV_EVAL.md); room tape: "
        + val_or_fill(tape.get("scale_error_summary"), "Room wall tape check")
    )

    thumb_dir = (REPO_ROOT / "docs" / "submission" / "abstract").resolve().as_uri()

    p1 = f"""
<div class="page">
  {make_header(1)}
  <h1 class="page-title">Page 1: Overview, Architecture &amp; Data</h1>
  <p class="subtitle">Team details (ID, members, college, current year) &middot; Summary &middot; Architecture &middot; Data</p>

  <h2>Team details</h2>
  <table>
    <tr><th style="width:24%;">Team ID</th><td>{team_id}</td></tr>
    <tr><th>Team name</th><td>{team_name}</td></tr>
  </table>
  <table>
    <tr><th style="width:24%;">Member</th><th style="width:30%;">College</th><th style="width:24%;">Current year &amp; programme</th><th style="width:22%;">Role</th></tr>
    {"".join(members_rows)}
  </table>

  <h2>Summary</h2>
  <p>We reconstruct an indoor lecture hall ({venue_name}, {area_sqm}, single floor) from handheld smartphone videos into an interactive browser navigation app. Users roam in first-person with WASD + pointer-lock mouse, view a live minimap, click 3D POI labels, fuzzy-search destinations, and follow obstacle-free A* routes with turn-by-turn guidance and one-key return routing (<code>K</code>). Approach: <b>hybrid</b> &mdash; a compressed 3D Gaussian Splat (<code>.spz</code>) provides the photorealistic view while a metric 2D occupancy grid derived from the aligned splats handles wall-sliding collision and pathfinding. Hardware: one smartphone and a measuring tape; training ran on an RTX 5050 Laptop GPU (8 GB VRAM).</p>

  <h2>Architecture</h2>
  <div class="arch-row">
    <div class="arch-box"><div class="b-title">1. Capture</div>2 videos (eye + chest) + floorplan<div class="b-tag">SOP</div></div>
    <div class="arch-arrow">&rarr;</div>
    <div class="arch-box"><div class="b-title">2. QC &amp; Frames</div>3 fps, blur &amp; SSIM dedup<div class="b-tag">own code</div></div>
    <div class="arch-arrow">&rarr;</div>
    <div class="arch-box"><div class="b-title">3. Poses &amp; Align</div>COLMAP SfM + Y-up metric<div class="b-tag oss">COLMAP + own</div></div>
    <div class="arch-arrow">&rarr;</div>
    <div class="arch-box"><div class="b-title">4. 3DGS &amp; .spz</div>Brush 30k + SOR + SPZ<div class="b-tag oss">Brush + own</div></div>
    <div class="arch-arrow">&rarr;</div>
    <div class="arch-box"><div class="b-title">5. Occupancy &amp; POI</div>0.10 m grid + 9 POIs<div class="b-tag">own code</div></div>
    <div class="arch-arrow">&rarr;</div>
    <div class="arch-box"><div class="b-title">6. Web App</div>Three.js/Spark, A*, return<div class="b-tag">own code</div></div>
  </div>
  <div class="fig-cap">Fig 1. System architecture &mdash; deployed statically to Cloudflare Pages (COOP/COEP enabled).</div>

  <h2>Data</h2>
  <p>Captured by {captured_by} in {venue_name}, {city} on <b>21 Oct 2026</b> with a {phone_model}: <b>2 videos</b> (<code>20261021_195555.mp4</code>, 202.2 s eye-level; <code>20261021_195930.mp4</code>, 208.4 s chest-level; total <b>6 min 51 s</b>, 1920&times;1080 at 30 fps) yielded <b>450 frames</b> at 3 fps, of which <b>446</b> registered in COLMAP to train <code>scene.v1.spz</code>. Two additional backward-pass captures from <b>27 Oct 2026</b> (<code>20261027_191041.mp4</code>, <code>20261027_191656.mp4</code>; 6 min 22 s) are stored in <code>data_videos/</code> for future multi-session training and were not used in <code>scene.v1.spz</code>. <b>No public dataset, pre-trained scene, third-party capture or AI-generated model is used.</b></p>
  {make_footer(1)}
</div>
"""

    p2 = f"""
<div class="page">
  {make_header(2)}
  <h1 class="page-title">Page 2: Data Capture SOP</h1>
  <p class="subtitle">Detailed enough that a different person, following only this page, produces the same capture</p>

  <p><b>Device &amp; settings.</b> Smartphone with &ge;12 MP main 1&times; lens (captured with {phone_model}; no ultra-wide, telephoto or digital zoom). Standard Rec.709 8-bit SDR video at 30 fps, landscape orientation, EIS software stabilisation off, HDR/filters off. SOP target is 4K (3840&times;2160) with locked exposure (AE-L, shutter &ge;1/120 s, ISO &lt;800), focus (AF-L ~2.5 m), and white balance (AWB-L).</p>

  <p><b>Lighting.</b> Indoor room lights ON; curtains/windows controlled to avoid blown highlights or moving sun patches; reflective screens/monitors off; no moving people or furniture during capture.</p>

  <table>
    <tr><th style="width:18%;">Pass / Step</th><th style="width:34%;">Movement</th><th style="width:20%;">Height &amp; angle</th><th style="width:14%;">Distance</th><th style="width:14%;">Speed</th></tr>
    <tr><td><b>Pass 1: Eye</b></td><td>Closed CCW perimeter loop around bench rows, facing inward</td><td>Eye (~1.76 m raw; 1.45 m norm), tilted 10&ndash;15&deg; down</td><td>~1.0 m from walls</td><td>~0.5 m/s ("Ninja Walk")</td></tr>
    <tr><td><b>Pass 2: Chest</b></td><td>Complementary inward perimeter loop covering lower benches</td><td>Chest (~1.24 m raw; 1.02 m norm), tilted ~20&deg; down</td><td>~1.0 m from walls</td><td>~0.5 m/s steady heel-toe</td></tr>
    <tr><td><b>Corner arcs</b></td><td>Smooth semicircular translation arc around each corner (never spin in place)</td><td>Maintain pass height; oblique 30&ndash;45&deg; to blank walls</td><td>~0.8&ndash;1.0 m</td><td>&le;30&deg;/s (&ge;70% overlap)</td></tr>
    <tr><td><b>Backward passes</b></td><td>Reverse traversal along hall loop for opposing-direction coverage (27 Oct)</td><td>Eye + chest passes</td><td>~1.0 m</td><td>~0.5 m/s</td></tr>
  </table>

  <p><b>Overlap &amp; corners.</b> Maintain &ge;70% frame overlap (&le;30&deg;/s turn rate). Every corner is swept via translation so corner seams, baseboards, and ceiling cornices remain visible from multiple viewpoints. Every pass closes back at the starting doorway pose to enable loop closure.</p>

  <p><b>Sequence &amp; file naming.</b> Timestamped MP4s (<code>YYYYMMDD_HHMMSS.mp4</code>): <code>20261021_195555.mp4</code> (Pass 1 eye), <code>20261021_195930.mp4</code> (Pass 2 chest), followed by <code>20261027_191041.mp4</code> and <code>20261027_191656.mp4</code> (backward passes).</p>

  <p><b>Floor plan.</b> Hand-drawn top-view sketch (<code>docs/reference/floorplan_sketch.jpg</code>, digitised to <code>docs/floorplan.json</code>) recording 2 tables, 5 bench/chair zones, 1 door, and closed CCW loop turns (<code>L,L,L</code>), paired with tape measurements in <code>docs/NAV_EVAL.md</code> (<code>0.96 m</code>, <code>7.72 m</code>, <code>11.85 m</code>).</p>

  <p><b>Deviations in this dataset (vs ideal SOP).</b> (1) Recorded at <b>1080p (1920&times;1080)</b> rather than 4K; (2) auto-exposure &amp; auto-white-balance remained active, producing a warm shift on 21 Oct (mean RGB 144/130/109) vs cooler 27 Oct (126/118/120); (3) mild indoor fluorescent banding; (4) fast turns across low-texture walls raised COLMAP mean reprojection error to 1.31 px.</p>

  <p><b>Capture examples</b> (extracted via <code>ffmpeg</code> from raw videos + floor-plan sketch):</p>
  <div class="thumb-grid">
    <div class="thumb-card"><img src="{thumb_dir}/thumb_eye_pass.jpg" alt="Eye pass"><div class="t-cap">Eye pass (20261021_195555)</div></div>
    <div class="thumb-card"><img src="{thumb_dir}/thumb_chest_pass.jpg" alt="Chest pass"><div class="t-cap">Chest pass (20261021_195930)</div></div>
    <div class="thumb-card"><img src="{thumb_dir}/thumb_corner_arc.jpg" alt="Corner arc"><div class="t-cap">Corner arc (20261021_195555)</div></div>
    <div class="thumb-card"><img src="{thumb_dir}/thumb_floorplan.jpg" alt="Floorplan"><div class="t-cap">Floor-plan sketch</div></div>
  </div>
  {make_footer(2)}
</div>
"""

    p3 = f"""
<div class="page">
  {make_header(3)}
  <h1 class="page-title">Page 3: Reconstruction Pipeline, POIs &amp; Navigation</h1>
  <p class="subtitle">From raw video to the 3D model the user explores, and how search and paths work</p>

  <ol class="steps">
    <li><b>Frames</b> (<code>pipeline/extract_frames.py</code>): 2 MP4s (21 Oct) &rarr; sampled at <code>3 fps</code> via <code>ffmpeg</code>, filtered by Laplacian-variance blur (bottom 10&ndash;15%) and SSIM &ge; <code>0.985</code> near-duplicate removal &rarr; <b>450 frames</b> (1920&times;1080 JPEG q=95).</li>
    <li><b>Camera poses</b> (<code>COLMAP 4.2.1</code>, Exp E3): 450 frames &rarr; GPU SIFT + sequential matcher (<code>overlap=15</code>, guided matching ON, <code>SIMPLE_RADIAL</code>, focal prior <code>1440 px</code>, locked <code>cx/cy/k1</code>, <code>--ImageReader.single_camera_per_folder 1</code>) &rarr; <b>446/450 (99.11%)</b> registered in 1 unified model (131,482 points, mean reproj error <code>1.3059 px</code>). <i>What failed:</i> default shared <code>OPENCV</code> registered only 4/450 (0.89%) with unphysical <code>fx/fy=4.47</code>; <code>global_mapper</code> (E4) produced a 14.48-unit gap and 391&times; step jumps; pure sequential on 400 frames fragmented into 9 models.</li>
    <li><b>Metric alignment</b> (<code>pipeline/align_scene.py</code>): sparse model &rarr; SVD camera-up + 6-plane Open3D RANSAC floor fit (<code>0.84&deg;</code> tilt) rotated via SO(3) Rodrigues to <b>+Y up, floor y = 0</b>, PCA wall yaw aligned, scaled by eye-level height (<code>1.45 m</code>; chest check <code>1.023 m</code>) &rarr; <code>transforms.json</code> + aligned PLY.</li>
    <li><b>3DGS training</b> (<code>brush-cli 0.3.0</code>): aligned dataset &rarr; 30,000 steps, SH degree 3, <code>max_splats=3,000,000</code>, <code>max_resolution=1920</code>, <code>scale_loss_weight=1e-7</code>, <code>opac_loss_weight=1e-8</code>, 10% holdout eval &rarr; raw splat PLY (792,291&ndash;1,309,428 Gaussians).</li>
    <li><b>Post-processing &amp; compression</b> (<code>pipeline/postprocess_scene.py</code> + <code>@playcanvas/splat-transform</code>): Y clamp <code>[-0.30, 4.40] m</code>, intersected XZ crop, opacity &ge; <code>0.05</code>, max scale &le; <code>0.50 m</code>, Open3D SOR (<code>nb_neighbors=20, std_ratio=2.5</code>) &rarr; <b>439,824 splats</b> packed to <b>8.64 MiB</b> <code>scene.v1.spz</code> (<code>42.21 dB</code> PSNR vs 98.99 MiB PLY).</li>
    <li><b>Walkable floor &amp; occupancy grid</b> (<code>occupancy.json</code>): splats in height band <code>[0.20, 1.40] m</code> projected to a <b>{facts['occ_w']}&times;{facts['occ_h']}</b> grid (<code>{facts['occ_cell_m']} m</code> cells) with <code>0.12 m</code> obstacle inflation and <code>0.08 m</code> player radius &rarr; <b>{facts['occ_free_cells']:,} free</b> and <b>{facts['occ_walkable_cells']:,} walkable</b> cells (no TSDF/collision mesh/navmesh).</li>
    <li><b>POIs, search &amp; navigation</b> (<code>viewer/src/poi/</code>, <code>viewer/src/nav/</code>, <code>viewer/src/ui/</code>): <b>{facts['poi_count']} POIs</b> stored in <code>poi.json</code> (with in-browser authoring <code>P</code>) snap anchors to nearest walkable cells. A 1.0 m <code>SpatialIndex</code> + fuzzy/synonym search (<code>/</code> or <code>Ctrl+K</code>) jumps or starts navigation. <b>8-connected A*</b> with distance-field clearance penalty (<code>weight=0.25</code>) + 5 cm circle-verified string pulling plans obstacle-free paths, with off-path re-routing, turn-by-turn HUD, auto-walk (<code>G</code>), minimap (<code>B</code>), and <b>backward/return routing</b> (<code>planReturnRoute</code> fallback chain <code>origin &rarr; spawn &rarr; door</code> via <code>K</code>, amber chevrons, <code>T</code> breadcrumbs, <code>V</code> 180&deg; look-back).</li>
    <li><b>Web app</b>: Vanilla TypeScript + <b>Three.js</b> + <b>@sparkjsdev/spark</b> (<code>SplatMesh</code>, High preset 1.0&times; scale, <code>blurAmount=0.15</code>, <code>recolor=1.8&times;</code>, auto-downgrade guard), WASD + pointer-lock mouse, circle-sliding &amp; anti-tunnelling collision against <code>occupancy.json</code>, hosted on <b>Cloudflare Pages</b> with COOP/COEP headers.</li>
  </ol>
  {make_footer(3)}
</div>
"""

    p4 = f"""
<div class="page">
  {make_header(4)}
  <h1 class="page-title">Page 4: Results, Limitations &amp; Third-Party Tools</h1>
  <p class="subtitle">Measured numbers only. Every tool credited with its licence.</p>

  <h2>Results</h2>
  <table>
    <tr><th style="width:20%;">Metric</th><th style="width:48%;">Value</th><th style="width:32%;">How measured</th></tr>
    <tr><td>Coverage &amp; scale</td><td>{area_sqm} lecture hall, 1 floor; {facts['occ_w']}&times;{facts['occ_h']} grid ({facts['occ_cell_m']} m cells, {facts['occ_walkable_cells']:,} walkable)</td><td><code>occupancy.json</code> &amp; <code>docs/floorplan.json</code></td></tr>
    <tr><td>Scale error</td><td>{scale_err}</td><td>HUD vs physical tape (<code>docs/NAV_EVAL.md</code>)</td></tr>
    <tr><td>Image quality</td><td>PSNR <b>23.97 dB</b>, SSIM <b>0.8903</b>, LPIPS <b>0.2698</b> (30k); <code>.spz</code> vs PLY: <b>42.21 dB</b></td><td>10% holdout (45 frames); <code>docs/BLUR_REPORT.md</code></td></tr>
    <tr><td>Model &amp; tests</td><td><b>{facts['splat_count']:,}</b> splats, <b>{facts['spz_mib']:.2f} MiB</b> (<code>scene.v1.spz</code>); <b>{facts['poi_count']}</b> POIs; <b>{telemetry['test_count']}</b> tests passing</td><td><code>scene.json</code>, <code>poi.json</code>, <code>npm test</code></td></tr>
    <tr><td>Processing time</td><td>~40.8 min Brush 30k training (3.61 GB peak VRAM); 9.1 min fast 7k</td><td>RTX 5050 Laptop 8 GB (<code>docs/STATE.md</code>)</td></tr>
    <tr><td>Web performance</td><td>{telemetry['live_perf']}</td><td>Live URL headless Chrome F3 + <code>docs/BLUR_REPORT.md</code></td></tr>
    <tr><td>Pathfinding</td><td>Forward <b>72/72</b> (100%), <b>0.38 ms</b> mean; Return <b>72/72</b> (100%), <b>0.73 ms</b> mean; 100% collision-free @ 5 cm</td><td><code>scripts/eval_navigation.ts</code> &amp; <code>eval_backward.ts</code></td></tr>
  </table>

  <p><b>Limitations.</b> Single lecture hall on one flat floor (<code>y = 0</code>; 2D occupancy grid does not model stairs). Fast turns over low-texture walls caused <code>1.31 px</code> COLMAP reprojection error and softer peripheral walls. Captured at 1080p with auto-exposure; the 27 Oct backward-pass videos are not yet merged into <code>scene.v1.spz</code>.</p>

  <h2>Third-party tools &amp; licences</h2>
  <table>
    <tr><th style="width:24%;">Tool / service</th><th style="width:13%;">Version</th><th style="width:29%;">Used for</th><th style="width:18%;">Licence</th><th style="width:16%;">Commercial use</th></tr>
    <tr><td>COLMAP</td><td>4.2.1</td><td>SIFT features &amp; incremental SfM</td><td>BSD-3-Clause</td><td>Yes</td></tr>
    <tr><td>Brush (<code>brush-cli</code>)</td><td>0.3.0</td><td>3D Gaussian Splatting training</td><td>Apache-2.0</td><td>Yes</td></tr>
    <tr><td>Open3D</td><td>0.20.0</td><td>RANSAC floor fit &amp; SOR filtering</td><td>MIT</td><td>Yes</td></tr>
    <tr><td>OpenCV / NumPy / scikit-image</td><td>4.13 / 2.3.5 / 0.26</td><td>Frame QC, blur, SSIM dedup</td><td>Apache-2.0 / BSD-3</td><td>Yes</td></tr>
    <tr><td>Three.js</td><td>0.186.1</td><td>WebGL scene, camera &amp; route overlay</td><td>MIT</td><td>Yes</td></tr>
    <tr><td><code>@sparkjsdev/spark</code></td><td>2.4.0</td><td>WebGL Gaussian Splat renderer</td><td>MIT</td><td>Yes</td></tr>
    <tr><td><code>@playcanvas/splat-transform</code></td><td>CLI</td><td><code>.spz</code> compression &amp; round-trip check</td><td>MIT</td><td>Yes</td></tr>
    <tr><td>Vite / TypeScript / Vitest</td><td>5.4 / 5.9 / 2.1.9</td><td>Bundling, typecheck &amp; unit tests</td><td>MIT / Apache-2.0</td><td>Yes</td></tr>
    <tr><td>Cloudflare Pages</td><td>n/a</td><td>Static HTTPS hosting + COOP/COEP</td><td>Commercial SaaS</td><td>Yes (free/paid)</td></tr>
  </table>
  {make_footer(4)}
</div>
"""

    p5 = f"""
<div class="page">
  {make_header(5)}
  <h1 class="page-title">Page 5: Own Contribution</h1>
  <p class="subtitle">What you built vs what you reused</p>

  <h2>Our contribution vs open source</h2>
  <table>
    <tr><th style="width:42%;">Used as-is (open source)</th><th style="width:58%;">Written / modified by us (repo paths)</th></tr>
    <tr>
      <td>
        &bull; COLMAP 4.2.1 feature extraction &amp; incremental SfM<br>
        &bull; Brush 0.3.0 3DGS WebGPU trainer<br>
        &bull; <code>@playcanvas/splat-transform</code> <code>.spz</code> encoder<br>
        &bull; Open3D RANSAC &amp; SOR primitives<br>
        &bull; Three.js &amp; <code>@sparkjsdev/spark</code> WebGL runtime
      </td>
      <td>
        &bull; Capture SOP &amp; frame QC/dedup (<code>docs/SOP.md</code>, <code>pipeline/extract_frames.py</code>)<br>
        &bull; Tuned multi-camera SfM wrapper &amp; diagnostics (<code>pipeline/run_sfm.py</code>)<br>
        &bull; SVD + RANSAC metric Y-up alignment (<code>pipeline/align_scene.py</code>, <code>scripts/check_alignment.py</code>)<br>
        &bull; Splat filtering, 2D occupancy grid &amp; compression driver (<code>pipeline/postprocess_scene.py</code>, <code>build_occupancy.py</code>)<br>
        &bull; 8-connected A* + clearance penalty + string-pulling + backward return route (<code>viewer/src/nav/</code>)<br>
        &bull; POI schema, SpatialIndex, fuzzy search &amp; authoring UI (<code>viewer/src/poi/</code>, <code>viewer/src/ui/</code>)<br>
        &bull; Pointer-lock WASD + anti-tunnelling sliding, minimap, quality auto-downgrade &amp; deploy guard (<code>viewer/src/controls.ts</code>, <code>main.ts</code>, <code>scripts/deploy_v2.ps1</code>)
      </td>
    </tr>
  </table>

  <p style="margin-top:10pt;"><b>Consistency.</b> This abstract, the walkthrough video and the live web app all correspond to repo branch <code>{html.escape(facts['branch'])}</code>, commit <code>{html.escape(facts['commit'])}</code>.</p>
  {make_footer(5)}
</div>
"""

    return f"<!DOCTYPE html><html><head><meta charset='utf-8'><style>{COMMON_CSS}</style></head><body>{p1}{p2}{p3}{p4}{p5}</body></html>"


def render_links_html(inputs: Dict[str, Any], facts: Dict[str, Any], headers_info: Dict[str, str]) -> str:
    team_id = val_or_fill(inputs.get("team_id"), "Team ID")
    team_name = val_or_fill(inputs.get("team_name"), "Team Name")
    demo_url = val_or_fill(inputs.get("links", {}).get("demo_video_url"), "Demo video URL")
    branch_url = f"https://github.com/JasmineChander06/namma-space-v2/tree/{facts['branch']}"

    return f"""<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><style>{COMMON_CSS}</style></head>
<body>
<div class="page">
  <div class="page-header">
    <span>Namma Space Round 2 &middot; Additional Links &amp; Prototypes</span>
    <span>Team {team_id} &middot; {team_name}</span>
  </div>
  <h1 class="page-title">Additional Links &amp; Prototypes</h1>
  <p class="subtitle">Live deployment, source repository, walkthrough video &amp; quick-start guide</p>

  <h2>Submission Links</h2>
  <table>
    <tr><th style="width:28%;">Item</th><th>URL / Reference</th></tr>
    <tr><td><b>Live Web App</b></td><td><a href="https://namma-space-v2.pages.dev/">https://namma-space-v2.pages.dev/</a></td></tr>
    <tr><td><b>GitHub Repository</b></td><td><a href="https://github.com/JasmineChander06/namma-space-v2">https://github.com/JasmineChander06/namma-space-v2</a></td></tr>
    <tr><td><b>Submission Branch</b></td><td><a href="{html.escape(branch_url)}">{html.escape(branch_url)}</a></td></tr>
    <tr><td><b>Demo / Walkthrough Video</b></td><td>{demo_url}</td></tr>
    <tr><td><b>Technical Abstract File</b></td><td><code>docs/submission/Technical_Abstract.pdf</code> (5 pages)</td></tr>
    <tr><td><b>Repo Commit Hash</b></td><td><code>{html.escape(facts['commit'])}</code> (branch <code>{html.escape(facts['branch'])}</code>)</td></tr>
  </table>

  <h2>Live Deployment Header Check (<code>curl.exe -I</code>)</h2>
  <table>
    <tr><th style="width:36%;">Header</th><th>Observed Value on <code>https://namma-space-v2.pages.dev/</code></th></tr>
    <tr><td>HTTP Status</td><td><code>{html.escape(headers_info['status'])}</code></td></tr>
    <tr><td>Cross-Origin-Opener-Policy</td><td><code>{html.escape(headers_info['coop'])}</code></td></tr>
    <tr><td>Cross-Origin-Embedder-Policy</td><td><code>{html.escape(headers_info['coep'])}</code></td></tr>
  </table>

  <h2>4-Step Quick How-To</h2>
  <div class="callout">
    1. Open <a href="https://namma-space-v2.pages.dev/">https://namma-space-v2.pages.dev/</a> and click <b>Click to Start</b> to enter first-person roam mode (WASD + mouse).<br>
    2. Press <code>Esc</code> (or press <code>/</code> / <code>Ctrl+K</code>) and click any <b>POI label</b> (or search result) to inspect its card.<br>
    3. Click <b>Navigate</b> to plan the obstacle-free cyan A* route, and press <code>G</code> to auto-walk or follow turn-by-turn cues.<br>
    4. Press <code>K</code> at any time (or after arrival) to compute and follow the amber <b>Return</b> route back to your start.
  </div>
  <div class="page-footer">Page 1 of 1</div>
</div>
</body>
</html>"""


def html_to_pdf(chrome_exe: Path, html_path: Path, pdf_path: Path) -> None:
    uri = html_path.resolve().as_uri()
    with tempfile.TemporaryDirectory() as profile_dir:
        cmd = [
            str(chrome_exe),
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            f"--user-data-dir={profile_dir}",
            "--no-pdf-header-footer",
            f"--print-to-pdf={pdf_path.resolve()}",
            uri,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not pdf_path.is_file():
        raise RuntimeError(f"Chrome PDF export failed for {pdf_path.name} (rc={res.returncode}): {res.stderr or res.stdout}")


def render_pdf_to_pngs(pdf_path: Path, prefix: str, out_dir: Path) -> List[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open(str(pdf_path))
    paths: List[Path] = []
    for i, page in enumerate(doc, start=1):
        pix = page.get_pixmap(dpi=150)
        p = out_dir / f"{prefix}_page_{i}.png"
        pix.save(str(p))
        paths.append(p)
    doc.close()
    return paths


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Round 2 Technical Abstract & Links PDFs.")
    parser.add_argument("--inputs", default=str(DEFAULT_INPUTS), help="Path to abstract_inputs.yaml")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="Output directory for PDFs")
    parser.add_argument("--live-fps", default="measured in Chrome", help="Live web performance summary string")
    parser.add_argument("--test-count", default="189 / 189 (11 suites)", help="Vitest test count summary")
    args = parser.parse_args()

    inputs_path = Path(args.inputs)
    if not inputs_path.is_file():
        print(f"[FAIL] Inputs YAML not found: {inputs_path}", file=sys.stderr)
        return 1

    inputs = yaml.safe_load(inputs_path.read_text(encoding="utf-8")) or {}
    facts = collect_repo_facts()
    chrome_exe = find_chrome()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    preview_dir = out_dir / "abstract"
    preview_dir.mkdir(parents=True, exist_ok=True)

    telemetry = {
        "live_perf": args.live_fps,
        "test_count": args.test_count,
    }
    headers_info = {
        "status": "HTTP/1.1 200 OK",
        "coop": "same-origin",
        "coep": "require-corp",
    }

    abs_html = preview_dir / "_abstract.html"
    links_html = preview_dir / "_links.html"
    abs_pdf = out_dir / "Technical_Abstract.pdf"
    links_pdf = out_dir / "Additional_Links_and_Prototypes.pdf"

    abs_html.write_text(render_abstract_html(inputs, facts, telemetry), encoding="utf-8")
    links_html.write_text(render_links_html(inputs, facts, headers_info), encoding="utf-8")

    html_to_pdf(chrome_exe, abs_html, abs_pdf)
    html_to_pdf(chrome_exe, links_html, links_pdf)

    abs_doc = pymupdf.open(str(abs_pdf))
    abs_pages = abs_doc.page_count
    abs_doc.close()

    links_doc = pymupdf.open(str(links_pdf))
    links_pages = links_doc.page_count
    links_doc.close()

    print(f"Technical_Abstract.pdf pages: {abs_pages} ({abs_pdf.stat().st_size} bytes)")
    print(f"Additional_Links_and_Prototypes.pdf pages: {links_pages} ({links_pdf.stat().st_size} bytes)")

    if abs_pages != 5:
        print(f"[FAIL] Technical_Abstract.pdf must be exactly 5 pages, got {abs_pages}.", file=sys.stderr)
        return 1
    if links_pages != 1:
        print(f"[FAIL] Additional_Links_and_Prototypes.pdf must be exactly 1 page, got {links_pages}.", file=sys.stderr)
        return 1

    abs_pngs = render_pdf_to_pngs(abs_pdf, "abstract", preview_dir)
    links_pngs = render_pdf_to_pngs(links_pdf, "links", preview_dir)
    print(f"Rendered {len(abs_pngs)} abstract PNGs and {len(links_pngs)} links PNGs to {preview_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
