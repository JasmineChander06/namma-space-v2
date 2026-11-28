/**
 * return_route.ts
 * Backward / return route planning, route reversal, spawn free-cell check,
 * and fallback chain (origin -> spawn -> door).
 *
 * Pure TypeScript: NO Three.js and NO DOM imports.
 */

import { NavGrid, NavGridPoint } from "./navgrid";
import { findPath, FindPathOptions, PathSuccess, PathResult } from "./pathfinder";
import { RouteDirection } from "./route_state";

export interface ReturnRouteResult {
  path: NavGridPoint[];
  lengthM: number;
  computeMs: number;
  expandedNodes: number;
  usedFallback: boolean;
  fallbackTarget: "origin" | "spawn" | "door";
  rawPoints?: NavGridPoint[];
  exploredCells?: Array<{ col: number; row: number }>;
}

export interface ReturnRouteError {
  error: "unreachable" | "start-blocked" | "goal-blocked" | "no-target";
  details?: string;
}

export type ReturnRoutePlan = ReturnRouteResult | ReturnRouteError;

/**
 * Pure route reversal: reverses the vertex order of an existing path.
 */
export function reverseRoute(route: NavGridPoint[]): NavGridPoint[] {
  if (route.length <= 1) return [...route];
  const reversed: NavGridPoint[] = new Array(route.length);
  const n = route.length;
  for (let i = 0; i < n; i++) {
    reversed[i] = { x: route[n - 1 - i].x, z: route[n - 1 - i].z };
  }
  return reversed;
}

/**
 * Checks whether the given spawn position maps to a walkable cell in the navigation grid.
 */
export function checkSpawnFree(
  grid: NavGrid,
  spawnPos: NavGridPoint = { x: 1.771, z: 3.523 }
): { isFree: boolean; col: number; row: number; worldPos: NavGridPoint; note?: string } {
  const cell = grid.worldToCell(spawnPos.x, spawnPos.z);
  const isFree = grid.isCellWalkable(cell.col, cell.row);
  return {
    isFree,
    col: cell.col,
    row: cell.row,
    worldPos: { x: spawnPos.x, z: spawnPos.z },
    note: isFree
      ? `Spawn at (${spawnPos.x}, ${spawnPos.z}) is walkable (col: ${cell.col}, row: ${cell.row})`
      : `Spawn at (${spawnPos.x}, ${spawnPos.z}) is BLOCKED (col: ${cell.col}, row: ${cell.row})`,
  };
}

/**
 * Plans a return route from the current player position back to the route origin,
 * falling back to spawn and door coordinates if the origin is unavailable or unreachable.
 *
 * Fallback chain:
 *   1. routeOrigin (if provided and reachable)
 *   2. spawnPos (default: [1.771, 3.523] from scene.json)
 *   3. doorPos (if provided, default: [2.736, 5.999] snapped to walkable)
 */
export function planReturnRoute(
  grid: NavGrid,
  currentPos: NavGridPoint,
  routeOrigin: NavGridPoint | null,
  spawnPos: NavGridPoint = { x: 1.771, z: 3.523 },
  doorPos?: NavGridPoint | null,
  opts?: FindPathOptions
): ReturnRoutePlan {
  const defaultOpts: FindPathOptions = {
    playerRadius: 0.08,
    snapStart: true,
    snapGoal: true,
    sampleStepM: 0.05,
    ...opts,
  };

  // 1. Try route origin if provided
  if (routeOrigin) {
    const originRes = findPath(grid, currentPos, routeOrigin, defaultOpts);
    if ("points" in originRes) {
      const s = originRes as PathSuccess;
      return {
        path: s.points,
        lengthM: s.lengthM,
        computeMs: s.computeMs,
        expandedNodes: s.expandedNodes,
        usedFallback: false,
        fallbackTarget: "origin",
        rawPoints: s.rawPoints,
        exploredCells: s.exploredCells,
      };
    }
  }

  // 2. Fallback to scene spawn
  const spawnRes = findPath(grid, currentPos, spawnPos, defaultOpts);
  if ("points" in spawnRes) {
    const s = spawnRes as PathSuccess;
    return {
      path: s.points,
      lengthM: s.lengthM,
      computeMs: s.computeMs,
      expandedNodes: s.expandedNodes,
      usedFallback: true,
      fallbackTarget: "spawn",
      rawPoints: s.rawPoints,
      exploredCells: s.exploredCells,
    };
  }

  // 3. Fallback to door POI position if provided
  if (doorPos) {
    const doorRes = findPath(grid, currentPos, doorPos, defaultOpts);
    if ("points" in doorRes) {
      const s = doorRes as PathSuccess;
      return {
        path: s.points,
        lengthM: s.lengthM,
        computeMs: s.computeMs,
        expandedNodes: s.expandedNodes,
        usedFallback: true,
        fallbackTarget: "door",
        rawPoints: s.rawPoints,
        exploredCells: s.exploredCells,
      };
    }
  }

  return {
    error: "unreachable",
    details: "Failed to find path to origin, spawn, or door fallback targets.",
  };
}

/**
 * Capture-loop route:
 * Connects capture waypoints with A* paths (consecutive waypoints).
 * If floorplan.json lacks metric waypoints mapped to occupancy free cells, reports failure.
 */
export function captureLoopRoute(
  grid: NavGrid,
  direction: RouteDirection = "forward"
): ReturnRoutePlan {
  // floorplan.json contains sketch-unit coordinates that map to obstacle cells in occupancy grid.
  // There are no metric capture waypoints available.
  return {
    error: "unreachable",
    details:
      "floorplan.json lacks metric waypoints mapped to occupancy free cells; capture loop route cannot be constructed.",
  };
}
