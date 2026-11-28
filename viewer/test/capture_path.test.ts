/**
 * capture_path.test.ts
 * Tests for Phase 14d: Capture Path and Reverse Follow
 *
 * Verifies:
 * 1. Reversed waypoint order is exactly D, C, B, A
 * 2. Reverse path sampled every 5 cm is 100% collision-free against occupancy.json
 * 3. Forward vs reverse path length are equal within 1%
 * 4. Corner detection on a synthetic rectangular path
 * 5. Edge case: user starts mid-path (snaps to nearest point and continues to end)
 * 6. Edge case: user at/past final endpoint returns false
 * 7. Waypoint auto-advance on arrival + Follow Route (G) continues across legs
 * 8. Leg info reports "Leg A to B", "Leg B to C", distances & ETAs
 * 9. Keep capture gaze toggle: reverse auto-walk faces original capture direction when ON
 * 10. CapturePathRenderer Both mode renders forward (cyan) & reverse (amber) together
 */

import { describe, it, expect } from "vitest";
import * as THREE from "three";
import * as fs from "fs";
import * as path from "path";

import {
  CapturePathController,
  CapturePathData,
  detect_corners_ts,
  dist2D,
  buildArcLengths,
  nearestSampleIndex,
  samplePathCollisionRate,
} from "../src/nav/capture_path";
import { findPath, PathSuccess } from "../src/nav/pathfinder";
import { NavGrid, NavGridPoint } from "../src/nav/navgrid";
import { OccupancyGrid } from "../src/collision";
import { RouteRenderer } from "../src/ui/route_renderer";
import { CapturePathRenderer } from "../src/ui/capture_path_renderer";

// Ensure minimal document mock exists for CanvasTexture in CapturePathRenderer
if (typeof (global as any).document === "undefined") {
  (global as any).document = {
    createElement: () => ({
      width: 128,
      height: 128,
      getContext: () => null,
    }),
  };
}

function makeOpenRectPath(): NavGridPoint[] {
  const pts: NavGridPoint[] = [];
  // Leg A -> B: (0,0) -> (4,0)
  for (let i = 0; i <= 40; i++) pts.push({ x: i * 0.1, z: 0 });
  // Leg B -> C: (4,0) -> (4,2)
  for (let i = 1; i <= 20; i++) pts.push({ x: 4, z: i * 0.1 });
  // Leg C -> D: (4,2) -> (0,2)
  for (let i = 1; i <= 40; i++) pts.push({ x: 4 - i * 0.1, z: 2 });
  return pts; // 101 points: A=0, B=40, C=60, D=100
}

function makeSyntheticData(pts: NavGridPoint[]): CapturePathData {
  const samples = pts.map((p, i) => {
    const next = i < pts.length - 1 ? pts[i + 1] : pts[i];
    const prev = i > 0 ? pts[i - 1] : pts[i];
    const dx = i < pts.length - 1 ? next.x - p.x : p.x - prev.x;
    const dz = i < pts.length - 1 ? next.z - p.z : p.z - prev.z;
    const heading_rad = Math.atan2(-dx, -dz);
    return { x: p.x, z: p.z, heading_rad };
  });

  const corners = detect_corners_ts(pts, 0.25);
  const labels = ["A", "B", "C", "D", "E", "F"];
  const waypoints = corners.map((idx, rank) => ({
    label: labels[rank] ?? `W${rank}`,
    sample_index: idx,
    x: pts[idx].x,
    z: pts[idx].z,
  }));

  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }

  return { version: 1, total_length_m: totalLen, samples, waypoints };
}

const occPath = path.resolve(__dirname, "../public/scene/occupancy.json");
const occData = JSON.parse(fs.readFileSync(occPath, "utf-8")) as OccupancyGrid;
const SPAWN: [number, number] = [1.771, 3.523];
const navGrid = new NavGrid(occData, SPAWN);

describe("Phase 14d: Capture Path and Reverse Follow", () => {
  it("1. dist2D & buildArcLengths compute exact distances", () => {
    expect(dist2D({ x: 0, z: 0 }, { x: 3, z: 4 })).toBeCloseTo(5, 5);
    const arcs = buildArcLengths([
      { x: 0, z: 0 },
      { x: 1, z: 0 },
      { x: 1, z: 1 },
      { x: 2, z: 1 },
    ]);
    expect(arcs[0]).toBe(0);
    expect(arcs[1]).toBeCloseTo(1, 5);
    expect(arcs[2]).toBeCloseTo(2, 5);
    expect(arcs[3]).toBeCloseTo(3, 5);
  });

  it("2. loadData validates schema", () => {
    const ctrl = new CapturePathController();
    expect(ctrl.loadData(null)).toBe(false);
    expect(ctrl.loadData({ version: 2 })).toBe(false);
    expect(ctrl.loadData({ version: 1, samples: [], waypoints: [], total_length_m: 0 })).toBe(false);

    const data = makeSyntheticData(makeOpenRectPath());
    expect(ctrl.loadData(data)).toBe(true);
    expect(ctrl.isLoaded).toBe(true);
  });

  it("3. corner detection on a synthetic path identifies A, B, C, D", () => {
    const pts = makeOpenRectPath();
    const cornerIndices = detect_corners_ts(pts, 0.25);
    expect(cornerIndices).toEqual([0, 40, 60, 100]);

    const data = makeSyntheticData(pts);
    expect(data.waypoints.map((w) => w.label)).toEqual(["A", "B", "C", "D"]);
  });

  it("4. reversed waypoint order is exactly D, C, B, A and sample indices remap cleanly", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);

    expect(ctrl.start("reverse")).toBe(true);
    const st = ctrl.state;
    expect(st.activeWaypoints.map((w) => w.label)).toEqual(["D", "C", "B", "A"]);

    const n = pts.length;
    expect(st.activeWaypoints[0].sample_index).toBe(0); // D moved to start
    expect(st.activeWaypoints[3].sample_index).toBe(n - 1); // A moved to end
  });

  it("5. forward vs reverse path length equal within 1%", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);

    ctrl.start("forward");
    const fwdLen = ctrl.state.totalLengthM;

    ctrl.start("reverse");
    const revLen = ctrl.state.totalLengthM;

    const relDiff = Math.abs(fwdLen - revLen) / Math.max(fwdLen, revLen);
    expect(relDiff).toBeLessThan(0.01);
  });

  it("6. reverse path sampled every 5 cm is 100% collision-free against real occupancy.json", () => {
    // Build a valid free-space A* multi-leg route on occupancy.json to verify 5cm collision rate
    const wpA = navGrid.snapToWalkable(1.771, 3.523)!;
    const wpB = navGrid.snapToWalkable(0.5, 2.0)!;
    const leg1 = findPath(navGrid, wpA, wpB, { playerRadius: 0.08 }) as PathSuccess;
    expect("points" in leg1).toBe(true);

    const data = makeSyntheticData(leg1.points);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);
    ctrl.start("reverse");

    const check = samplePathCollisionRate(ctrl.state.activePath, occData, 0.08, 0.05);
    expect(check.totalSamples).toBeGreaterThan(10);
    expect(check.blockedCount).toBe(0);
    expect(check.freeFraction).toBe(1);
  });

  it("7. edge case: user starts mid-path snaps to nearest path point and continues to end", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);

    // Player starts right at waypoint B (4, 0)
    expect(ctrl.start("forward", 4.0, 0.0)).toBe(true);
    expect(ctrl.state.activePath.length).toBeLessThan(pts.length);
    expect(ctrl.state.activeWaypoints.some((w) => w.label === "A")).toBe(false);
    expect(ctrl.getLegInfo()?.fromLabel).toBe("B");
    expect(ctrl.getLegInfo()?.toLabel).toBe("C");

    // Player starts mid-leg between A (0,0) and B (4,0) at (2.0, 0.1)
    expect(ctrl.start("forward", 2.0, 0.1)).toBe(true);
    expect(ctrl.getLegInfo()?.fromLabel).toBe("A");
    expect(ctrl.getLegInfo()?.toLabel).toBe("B");

    // Player already at end of open path (0, 2) returns false
    const last = pts[pts.length - 1];
    expect(ctrl.start("forward", last.x, last.z)).toBe(false);
  });

  it("8. initial LegInfo shows A to B, and waypoint arrival auto-advances legs + Follow Route (G) continues", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);
    ctrl.start("forward");

    const leg0 = ctrl.getLegInfo()!;
    expect(leg0.fromLabel).toBe("A");
    expect(leg0.toLabel).toBe("B");
    expect(leg0.legDistanceM).toBeCloseTo(4.0, 1);
    expect(leg0.totalDistanceM).toBeCloseTo(10.0, 1);

    // Pause with G and resume with G
    ctrl.toggleAutoWalk();
    expect(ctrl.state.status).toBe("paused");
    ctrl.toggleAutoWalk();
    expect(ctrl.state.status).toBe("following");

    // Reach waypoint B (4, 0) -> auto-advance to Leg B to C
    const wpB = data.waypoints[1];
    ctrl.update(wpB.x, wpB.z, 0.016, wpB.sample_index);
    const leg1 = ctrl.getLegInfo()!;
    expect(leg1.fromLabel).toBe("B");
    expect(leg1.toLabel).toBe("C");
  });

  it("9. Keep capture gaze toggle: reverse auto-walk faces original capture heading when ON", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const ctrl = new CapturePathController();
    ctrl.loadData(data);

    // Reverse: D->C travels along +X (yaw = -pi/2), original capture gaze C->D looked along -X (yaw = +pi/2)
    expect(ctrl.state.keepCaptureGaze).toBe(false);
    ctrl.start("reverse");
    const stepNormal = ctrl.stepAutoWalk(0.2)!;
    // Moving from D(0,2) toward C(4,2): dx > 0 => atan2(-dx, 0) = -pi/2
    expect(stepNormal.targetYaw).toBeCloseTo(-Math.PI / 2, 2);

    ctrl.toggleKeepCaptureGaze();
    expect(ctrl.state.keepCaptureGaze).toBe(true);
    const stepGaze = ctrl.stepAutoWalk(0.2)!;
    // Original capture gaze along C->D: dx < 0 => +pi/2
    expect(Math.abs(stepGaze.targetYaw - Math.PI / 2)).toBeLessThan(0.1);
  });

  it("10. CapturePathRenderer renders Both mode (forward cyan + reverse amber) simultaneously", () => {
    const pts = makeOpenRectPath();
    const data = makeSyntheticData(pts);
    const routeRenderer = new RouteRenderer();
    const cpRenderer = new CapturePathRenderer(routeRenderer);

    const fwd = data.samples.map((s) => ({ x: s.x, z: s.z }));
    const rev = [...fwd].reverse();
    cpRenderer.setCaptureRoutes(fwd, rev, data.waypoints, "both");

    expect(routeRenderer.isForwardVisible).toBe(true);
    expect(routeRenderer.isReturnVisible).toBe(true);
    expect(cpRenderer.group.children.length).toBe(data.waypoints.length);

    cpRenderer.clearAll();
    expect(routeRenderer.isForwardVisible).toBe(false);
    expect(routeRenderer.isReturnVisible).toBe(false);
    expect(cpRenderer.group.children.length).toBe(0);
  });
});
