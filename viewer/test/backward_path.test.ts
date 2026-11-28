/**
 * backward_path.test.ts
 * Tests for backward path logic, route reversal, origin snapping, fallback chain,
 * BreadcrumbTrail ring buffer, heading flip guidance, and forward/return length symmetry.
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { NavGrid, NavGridPoint } from "../src/nav/navgrid";
import { findPath, PathSuccess } from "../src/nav/pathfinder";
import {
  reverseRoute,
  checkSpawnFree,
  planReturnRoute,
  captureLoopRoute,
} from "../src/nav/return_route";
import { BreadcrumbTrail } from "../src/nav/route_state";
import { generateInstruction, PathProjection } from "../src/nav/instructions";
import { isCircleBlocked, OccupancyGrid } from "../src/collision";
import { loadPOIs } from "../src/poi/loader";
import { POI } from "../src/poi/poi_types";

const occPath = path.resolve(__dirname, "../public/scene/occupancy.json");
const occData = JSON.parse(fs.readFileSync(occPath, "utf-8")) as OccupancyGrid;
const poiPath = path.resolve(__dirname, "../public/scene/poi.json");
const rawPoiData = JSON.parse(fs.readFileSync(poiPath, "utf-8"));

const SPAWN_COORDS: [number, number] = [1.771, 3.523];
const grid = new NavGrid(occData, SPAWN_COORDS);
const { pois } = loadPOIs(rawPoiData, grid);

describe("Phase 13: Backward Path and Return Route Logic", () => {
  // 1. BreadcrumbTrail Ring Buffer
  describe("1. BreadcrumbTrail Ring Buffer", () => {
    it("records samples when player moves >= sampleStepM (0.5m)", () => {
      const trail = new BreadcrumbTrail(60, 0.5);
      expect(trail.count).toBe(0);

      // First point is always recorded
      expect(trail.record(0, 0)).toBe(true);
      expect(trail.count).toBe(1);

      // Small movement < 0.5m is ignored
      expect(trail.record(0.2, 0.1)).toBe(false);
      expect(trail.count).toBe(1);

      // Movement >= 0.5m is recorded
      expect(trail.record(0.5, 0)).toBe(true);
      expect(trail.count).toBe(2);
    });

    it("handles wrap-around correctly up to 60 capacity", () => {
      const trail = new BreadcrumbTrail(60, 0.5);
      // Record 70 distinct points spaced by 0.5m
      for (let i = 0; i <= 70; i++) {
        trail.record(i * 0.5, 0);
      }

      expect(trail.count).toBe(60);
      expect(trail.totalRecorded).toBe(71);

      const points = trail.getPoints();
      expect(points.length).toBe(60);

      // Oldest points should be overwritten: points should start from index 11 (x = 5.5)
      expect(points[0].x).toBeCloseTo(5.5, 2);
      expect(points[59].x).toBeCloseTo(35.0, 2);
    });

    it("clears all points on clear()", () => {
      const trail = new BreadcrumbTrail(60, 0.5);
      trail.record(0, 0);
      trail.record(1.0, 0);
      expect(trail.count).toBe(2);
      trail.clear();
      expect(trail.count).toBe(0);
      expect(trail.getPoints()).toEqual([]);
    });
  });

  // 2. Heading Flip Instruction for Backward Route
  describe("2. Heading Flip Guidance", () => {
    it("emits 'Turn around to face the route' when direction is backward and heading diff > 135 deg", () => {
      // Path heading North: (0, 0) -> (0, -5) (yaw 0)
      const path: NavGridPoint[] = [{ x: 0, z: 0 }, { x: 0, z: -5 }];
      const proj: PathProjection = {
        nearestPoint: { x: 0, z: 0 },
        distanceOffPathM: 0,
        segmentIndex: 0,
        segmentT: 0,
        distanceAlongPathM: 0,
        remainingDistanceM: 5.0,
      };

      // Player facing South (yaw = Math.PI, 180 degrees away)
      const backwardInst = generateInstruction(
        path,
        proj,
        5.0,
        "Origin",
        Math.PI,
        undefined,
        undefined,
        undefined,
        "backward"
      );
      expect(backwardInst.type).toBe("turn-around");
      expect(backwardInst.text).toBe("Turn around to face the route");

      // For forward route, it emits standard "Turn around"
      const forwardInst = generateInstruction(
        path,
        proj,
        5.0,
        "Destination",
        Math.PI,
        undefined,
        undefined,
        undefined,
        "forward"
      );
      expect(forwardInst.type).toBe("turn-around");
      expect(forwardInst.text).toBe("Turn around");
    });
  });

  // 3. Spawn Free-Cell Verification & Floorplan Report
  describe("3. Spawn and Door Cell Walkability Verification", () => {
    it("verifies scene.json spawn (1.771, 3.523) is a free cell in occupancy grid", () => {
      const spawnCheck = checkSpawnFree(grid, { x: 1.771, z: 3.523 });
      expect(spawnCheck.isFree).toBe(true);
      expect(spawnCheck.col).toBe(76);
      expect(spawnCheck.row).toBe(82);
    });

    it("reports that floorplan.json door / sketch origin lands on a non-walkable cell", () => {
      // Raw door POI position (2.736, 5.999) before snapping
      const doorCell = grid.worldToCell(2.736, 5.999);
      const isDoorDirectlyWalkable = grid.isCellWalkable(doorCell.col, doorCell.row);
      // Raw door cell is on the perimeter / state >= 2 (blocked)
      expect(isDoorDirectlyWalkable).toBe(false);

      // But snapped door anchor is walkable
      const doorPOI = pois.find((p) => p.name === "door");
      expect(doorPOI).toBeDefined();
      expect(grid.isWalkable(doorPOI!.anchor.x, doorPOI!.anchor.z)).toBe(true);
    });
  });

  // 4. Origin Snapping
  describe("4. Origin Snapping", () => {
    it("snaps a near-obstacle position to the nearest free cell", () => {
      // Slightly outside walkable border
      const rawPos = { x: 2.736, z: 5.999 };
      const snapped = grid.snapToWalkable(rawPos.x, rawPos.z, 1.5);
      expect(snapped).not.toBeNull();
      expect(grid.isWalkable(snapped!.x, snapped!.z)).toBe(true);
    });
  });

  // 5. Reversed Route Collision-Free Sampling
  describe("5. Reversed Route Collision Check (5 cm sampling)", () => {
    it("verifies that reversed route is 100% collision-free at 5 cm sampling", () => {
      const poiA = pois.find((p) => p.name === "bench")!;
      const poiB = pois.find((p) => p.name === "door")!;
      expect(poiA).toBeDefined();
      expect(poiB).toBeDefined();

      const forwardRes = findPath(grid, poiA.anchor, poiB.anchor, {
        playerRadius: 0.08,
        snapStart: true,
        snapGoal: true,
      }) as PathSuccess;

      expect(forwardRes.points).toBeDefined();
      expect(forwardRes.points.length).toBeGreaterThan(1);

      // Reverse the path
      const reversed = reverseRoute(forwardRes.points);
      expect(reversed.length).toBe(forwardRes.points.length);
      expect(reversed[0].x).toBeCloseTo(forwardRes.points[forwardRes.points.length - 1].x, 3);
      expect(reversed[reversed.length - 1].x).toBeCloseTo(forwardRes.points[0].x, 3);

      // Sample along reversed path at 5 cm intervals
      let collisionCount = 0;
      let totalSamples = 0;
      for (let s = 0; s < reversed.length - 1; s++) {
        const p1 = reversed[s];
        const p2 = reversed[s + 1];
        const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
        const numSteps = Math.max(1, Math.ceil(segLen / 0.05));

        for (let step = 0; step <= numSteps; step++) {
          const t = step / numSteps;
          const sx = p1.x + t * (p2.x - p1.x);
          const sz = p1.z + t * (p2.z - p1.z);
          totalSamples++;
          if (isCircleBlocked(occData, sx, sz, 0.08, false, false)) {
            collisionCount++;
          }
        }
      }

      expect(totalSamples).toBeGreaterThan(50);
      expect(collisionCount).toBe(0);
    });
  });

  // 6. Plan Return Route from Arbitrary Free Cells
  describe("6. Plan Return Route from Arbitrary Free Cells", () => {
    it("successfully plans return route from 3 arbitrary free cells to origin", () => {
      // Choose 3 distinct free cells across the room
      const testCells: NavGridPoint[] = [
        { x: 1.0, z: 2.0 },
        { x: -1.0, z: -1.0 },
        { x: 0.5, z: 4.0 },
      ];

      const origin: NavGridPoint = { x: 1.771, z: 3.523 }; // spawn as origin
      const spawnPos: NavGridPoint = { x: 1.771, z: 3.523 };

      for (const cell of testCells) {
        const snappedStart = grid.snapToWalkable(cell.x, cell.z, 1.5);
        expect(snappedStart).not.toBeNull();

        const plan = planReturnRoute(grid, snappedStart!, origin, spawnPos);
        expect("path" in plan).toBe(true);
        if ("path" in plan) {
          expect(plan.path.length).toBeGreaterThan(1);
          expect(plan.usedFallback).toBe(false);
          expect(plan.fallbackTarget).toBe("origin");
        }
      }
    });
  });

  // 7. Fallback to Spawn when Origin is Unreachable
  describe("7. Fallback to Spawn", () => {
    it("falls back to spawn when origin is unreachable or outside bounds", () => {
      const startPos: NavGridPoint = { x: 0.0, z: 1.0 };
      // Origin placed way outside room bounds
      const unreachableOrigin: NavGridPoint = { x: 999.0, z: 999.0 };
      const spawnPos: NavGridPoint = { x: 1.771, z: 3.523 };

      const plan = planReturnRoute(grid, startPos, unreachableOrigin, spawnPos);
      expect("path" in plan).toBe(true);
      if ("path" in plan) {
        expect(plan.usedFallback).toBe(true);
        expect(plan.fallbackTarget).toBe("spawn");
        expect(plan.path.length).toBeGreaterThan(1);
      }
    });
  });

  // 8. Forward vs Return Route Length Symmetry
  describe("8. Forward vs Return Route Length Symmetry", () => {
    it("verifies forward and return routes between POIs have length within 10%", () => {
      const poiPairs: Array<[string, string]> = [
        ["bench", "door"],
        ["study table", "measuring tape"],
        ["black table", "stage left"],
      ];

      for (const [idA, idB] of poiPairs) {
        const pA = pois.find((p) => p.name === idA || p.id === idA)!;
        const pB = pois.find((p) => p.name === idB || p.id === idB)!;
        if (!pA || !pB) continue;

        // Forward: A -> B
        const forward = findPath(grid, pA.anchor, pB.anchor) as PathSuccess;
        // Return: B -> A
        const returnPlan = planReturnRoute(grid, pB.anchor, pA.anchor, { x: 1.771, z: 3.523 });

        expect("path" in returnPlan).toBe(true);
        if ("path" in returnPlan) {
          const fLen = forward.lengthM;
          const rLen = returnPlan.lengthM;
          const diffPct = Math.abs(fLen - rLen) / Math.max(fLen, rLen);

          // Path lengths should be within 10% (slight differences exist due to directional string-pulling)
          expect(diffPct).toBeLessThanOrEqual(0.10);
        }
      }
    });
  });

  // 9. Capture Loop Route
  describe("9. Capture Loop Route Handling", () => {
    it("gracefully reports missing metric capture waypoints", () => {
      const loop = captureLoopRoute(grid, "forward");
      expect("error" in loop).toBe(true);
      if ("error" in loop) {
        expect(loop.error).toBe("unreachable");
        expect(loop.details).toContain("floorplan.json lacks metric waypoints");
      }
    });
  });
});
