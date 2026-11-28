/**
 * capture_path.ts
 * Capture-path data types, geometry helpers, and pure-logic CapturePathController
 * that follows (or reverses) the original camera capture path (A, B, C, D -> D, C, B, A).
 *
 * Design rules (AGENTS.md):
 *  - Pure TypeScript -- NO Three.js, NO DOM imports.
 *  - Reuses NavGridPoint from navgrid.ts and collision.ts directly.
 *  - Forward = cyan, Reverse = amber.
 *  - Reverse walks the SAME polyline in exact reverse order (no A* shortcuts).
 *  - "Keep capture gaze" = during reverse auto-walk the camera looks in the
 *    original capture direction while moving backward (default OFF).
 */

import { NavGridPoint } from "./navgrid";
import { isCircleBlocked, OccupancyGrid } from "../collision";
import { WALK_SPEED_MPS } from "./instructions";

export interface CapturePathSample {
  x: number;
  z: number;
  heading_rad: number; // original forward-travel capture gaze heading (radians)
}

export interface CapturePathWaypoint {
  label: string; // "A", "B", "C", "D", ...
  sample_index: number;
  x: number;
  z: number;
}

export interface CapturePathData {
  version: 1;
  total_length_m: number;
  samples: CapturePathSample[];
  waypoints: CapturePathWaypoint[];
}

export type CapturePathDirection = "forward" | "reverse";
export type CapturePathViewMode = "forward" | "backward" | "both";

export type CapturePathStatus =
  | "idle"
  | "following" // auto-walking
  | "paused"    // paused / manual walking along path
  | "arrived";  // reached final waypoint

export interface CapturePathState {
  status: CapturePathStatus;
  direction: CapturePathDirection;
  viewMode: CapturePathViewMode;
  activePath: NavGridPoint[];
  /** Travel headings along walk direction. */
  activeHeadings: number[];
  /** Original capture gaze headings along active samples (un-reversed). */
  captureGazeHeadings: number[];
  activeWaypoints: CapturePathWaypoint[];
  /** Index into activeWaypoints of the waypoint we are currently heading toward. */
  nextWaypointRank: number;
  progressSampleIdx: number;
  progressM: number;
  totalLengthM: number;
  keepCaptureGaze: boolean;
}

export interface LegInfo {
  fromLabel: string;
  toLabel: string;
  legIndex: number;
  totalLegs: number;
  legDistanceM: number;
  legEtaS: number;
  legRemainingM: number;
  legRemainingEtaS: number;
  totalDistanceM: number;
  totalEtaS: number;
  remainingM: number;
  remainingEtaS: number;
}

export interface CaptureAutoWalkStep {
  x: number;
  z: number;
  targetYaw: number;
  progressM: number;
  blocked: boolean;
  arrived: boolean;
}

export const CAPTURE_ARRIVAL_RADIUS_M = 0.6;
export const CAPTURE_FINAL_ARRIVAL_RADIUS_M = 0.6;

// ---------------------------------------------------------------------------
// Corner detection (Douglas-Peucker) -- exported for tests
// ---------------------------------------------------------------------------

function _pointLineDist(p: NavGridPoint, a: NavGridPoint, b: NavGridPoint): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const abLenSq = abx * abx + abz * abz;
  if (abLenSq < 1e-12) return Math.hypot(p.x - a.x, p.z - a.z);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / abLenSq));
  return Math.hypot(p.x - (a.x + t * abx), p.z - (a.z + t * abz));
}

function _rdpInner(pts: NavGridPoint[], eps: number, out: number[], lo: number, hi: number): void {
  if (hi <= lo + 1) return;
  let maxD = 0;
  let maxI = lo;
  for (let i = lo + 1; i < hi; i++) {
    const d = _pointLineDist(pts[i], pts[lo], pts[hi]);
    if (d > maxD) {
      maxD = d;
      maxI = i;
    }
  }
  if (maxD >= eps) {
    _rdpInner(pts, eps, out, lo, maxI);
    out.push(maxI);
    _rdpInner(pts, eps, out, maxI, hi);
  }
}

export function detect_corners_ts(pts: NavGridPoint[], epsM: number): number[] {
  if (pts.length < 2) return pts.map((_, i) => i);
  const out: number[] = [0];
  _rdpInner(pts, epsM, out, 0, pts.length - 1);
  out.push(pts.length - 1);
  return [...new Set(out)].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export function dist2D(a: NavGridPoint, b: NavGridPoint): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function buildArcLengths(pts: NavGridPoint[]): Float64Array {
  const n = pts.length;
  const arcs = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    arcs[i] = arcs[i - 1] + dist2D(pts[i - 1], pts[i]);
  }
  return arcs;
}

export function nearestSampleIndex(pts: NavGridPoint[], x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - x, pts[i].z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function samplePathCollisionRate(
  pts: NavGridPoint[],
  occ: OccupancyGrid,
  playerRadius: number,
  stepM = 0.05
): { freeFraction: number; totalSamples: number; blockedCount: number } {
  let total = 0;
  let blocked = 0;

  for (let seg = 0; seg < pts.length - 1; seg++) {
    const p1 = pts[seg];
    const p2 = pts[seg + 1];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const steps = Math.max(1, Math.ceil(len / stepM));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const sx = p1.x + t * dx;
      const sz = p1.z + t * dz;
      total++;
      if (isCircleBlocked(occ, sx, sz, playerRadius)) blocked++;
    }
  }

  if (pts.length > 0) {
    const last = pts[pts.length - 1];
    total++;
    if (isCircleBlocked(occ, last.x, last.z, playerRadius)) blocked++;
  }

  return {
    freeFraction: total > 0 ? (total - blocked) / total : 1,
    totalSamples: total,
    blockedCount: blocked,
  };
}

// ---------------------------------------------------------------------------
// CapturePathController
// ---------------------------------------------------------------------------

export interface CapturePathControllerCallbacks {
  onLegChanged?: (legInfo: LegInfo) => void;
  onArrived?: (direction: CapturePathDirection) => void;
  onToast?: (msg: string) => void;
}

export class CapturePathController {
  private _data: CapturePathData | null = null;
  private _state: CapturePathState = _makeIdleState();
  private readonly _callbacks: CapturePathControllerCallbacks;
  private _arcLengths: Float64Array = new Float64Array(0);
  private _originLabel = "Start";
  private _autoWalkDistAlongM = 0;
  private _autoWalkStartTimeMs = 0;

  constructor(callbacks: CapturePathControllerCallbacks = {}) {
    this._callbacks = callbacks;
  }

  loadData(data: unknown): boolean {
    if (!_isValidData(data)) {
      this._callbacks.onToast?.("Capture path data is invalid or missing.");
      return false;
    }
    this._data = data as CapturePathData;
    this._state = _makeIdleState();
    this._arcLengths = new Float64Array(0);
    return true;
  }

  get isLoaded(): boolean {
    return this._data !== null;
  }

  get data(): CapturePathData | null {
    return this._data;
  }

  get state(): CapturePathState {
    return this._state;
  }

  get isActive(): boolean {
    return this._state.status === "following" || this._state.status === "paused";
  }

  get isAutoWalking(): boolean {
    return this._state.status === "following";
  }

  getForwardPolyline(): NavGridPoint[] {
    if (!this._data) return [];
    return this._data.samples.map((s) => ({ x: s.x, z: s.z }));
  }

  getReversePolyline(): NavGridPoint[] {
    if (!this._data) return [];
    return [...this._data.samples].reverse().map((s) => ({ x: s.x, z: s.z }));
  }

  getWaypoints(direction: CapturePathDirection = "forward"): CapturePathWaypoint[] {
    if (!this._data) return [];
    const n = this._data.samples.length;
    if (direction === "forward") {
      return [...this._data.waypoints];
    }
    return [...this._data.waypoints].reverse().map((wp) => ({
      ...wp,
      sample_index: n - 1 - wp.sample_index,
    }));
  }

  setViewMode(mode: CapturePathViewMode): void {
    this._state = { ...this._state, viewMode: mode };
  }

  /**
   * Starts following the capture path in forward (A->D) or reverse (D->A).
   * If playerX/playerZ are provided, snaps to the nearest point on the path and
   * continues from there to the end.
   */
  start(
    direction: CapturePathDirection,
    playerX?: number,
    playerZ?: number
  ): boolean {
    if (!this._data) {
      this._callbacks.onToast?.("Capture path not loaded.");
      return false;
    }

    const fwdSamples = this._data.samples;
    const fwdWaypoints = this._data.waypoints;
    const n = fwdSamples.length;

    const orderedSamples: CapturePathSample[] =
      direction === "forward" ? fwdSamples : [...fwdSamples].reverse();
    const orderedWaypoints: CapturePathWaypoint[] =
      direction === "forward"
        ? [...fwdWaypoints]
        : [...fwdWaypoints].reverse().map((wp) => ({
            ...wp,
            sample_index: n - 1 - wp.sample_index,
          }));

    const fullPath: NavGridPoint[] = orderedSamples.map((s) => ({ x: s.x, z: s.z }));
    const fullTravelHeadings: number[] = orderedSamples.map((s) =>
      direction === "forward" ? s.heading_rad : _reverseHeading(s.heading_rad)
    );
    const fullCaptureGazeHeadings: number[] = orderedSamples.map((s) => s.heading_rad);

    if (fullPath.length < 2) {
      this._callbacks.onToast?.("Capture path is too short to follow.");
      return false;
    }

    let startSampleIdx = 0;
    if (playerX !== undefined && playerZ !== undefined) {
      startSampleIdx = nearestSampleIndex(fullPath, playerX, playerZ);
      if (startSampleIdx >= fullPath.length - 1) {
        this._callbacks.onToast?.("You are already at the end of the capture path.");
        return false;
      }
    }

    const truncatedPath = fullPath.slice(startSampleIdx);
    const truncatedTravelHeadings = fullTravelHeadings.slice(startSampleIdx);
    const truncatedGazeHeadings = fullCaptureGazeHeadings.slice(startSampleIdx);

    // Track preceding waypoint label for leg display when snapping mid-leg
    let originLabel = "Start";
    for (const wp of orderedWaypoints) {
      if (wp.sample_index <= startSampleIdx) {
        originLabel = wp.label;
      }
    }
    this._originLabel = originLabel;

    const truncatedWaypoints = orderedWaypoints
      .filter((wp) => wp.sample_index >= startSampleIdx)
      .map((wp) => ({ ...wp, sample_index: wp.sample_index - startSampleIdx }));

    // First target waypoint is the first waypoint strictly ahead of start (index > 0),
    // or rank 0 if snapping strictly between two waypoints.
    let initialRank = 0;
    if (
      truncatedWaypoints.length >= 2 &&
      truncatedWaypoints[0].sample_index === 0
    ) {
      initialRank = 1;
    }

    this._arcLengths = buildArcLengths(truncatedPath);
    const totalLen = this._arcLengths[this._arcLengths.length - 1] ?? 0;
    this._autoWalkDistAlongM = 0;
    this._autoWalkStartTimeMs = typeof performance !== "undefined" ? performance.now() : 0;

    const prevViewMode = this._state.viewMode;
    const nextViewMode: CapturePathViewMode =
      prevViewMode === "both" ? "both" : direction === "forward" ? "forward" : "backward";

    this._state = {
      status: "following",
      direction,
      viewMode: nextViewMode,
      activePath: truncatedPath,
      activeHeadings: truncatedTravelHeadings,
      captureGazeHeadings: truncatedGazeHeadings,
      activeWaypoints: truncatedWaypoints,
      nextWaypointRank: initialRank,
      progressSampleIdx: 0,
      progressM: 0,
      totalLengthM: totalLen,
      keepCaptureGaze: this._state.keepCaptureGaze,
    };

    this._fireLegChanged();
    return true;
  }

  pause(): void {
    if (this._state.status === "following") {
      this._state = { ...this._state, status: "paused" };
    }
  }

  resume(): void {
    if (this._state.status === "paused") {
      this._autoWalkDistAlongM = this._state.progressM;
      this._autoWalkStartTimeMs = typeof performance !== "undefined" ? performance.now() : 0;
      this._state = { ...this._state, status: "following" };
    }
  }

  cancelAutoWalk(reason = "input"): void {
    if (this._state.status !== "following") return;
    if (
      reason === "user input" &&
      typeof performance !== "undefined" &&
      performance.now() - this._autoWalkStartTimeMs < 350
    ) {
      return;
    }
    this.pause();
  }

  toggleAutoWalk(): void {
    if (this._state.status === "following") {
      this.pause();
      this._callbacks.onToast?.("Capture auto-walk paused (Key G to continue)");
    } else if (this._state.status === "paused") {
      this.resume();
      this._callbacks.onToast?.("Resuming capture path (Key G to pause)");
    } else if (this._state.status === "arrived") {
      this._callbacks.onToast?.("Arrived at end of capture path. Press X/Y to restart or C to clear.");
    }
  }

  clear(): void {
    this._state = {
      ..._makeIdleState(),
      keepCaptureGaze: this._state.keepCaptureGaze,
    };
    this._arcLengths = new Float64Array(0);
    this._autoWalkDistAlongM = 0;
    this._originLabel = "Start";
  }

  toggleKeepCaptureGaze(): boolean {
    this._state = {
      ...this._state,
      keepCaptureGaze: !this._state.keepCaptureGaze,
    };
    return this._state.keepCaptureGaze;
  }

  /**
   * Advances auto-walk by dt seconds along activePath, updating progress,
   * leg auto-advance, collision check, and desired yaw (respecting Keep capture gaze).
   */
  stepAutoWalk(dt: number, occ: OccupancyGrid | null = null): CaptureAutoWalkStep | null {
    if (this._state.status !== "following" || this._state.activePath.length < 2) {
      return null;
    }

    const path = this._state.activePath;
    const totalLen = this._state.totalLengthM;
    this._autoWalkDistAlongM = Math.min(totalLen, this._autoWalkDistAlongM + WALK_SPEED_MPS * dt);

    // Locate sample point along polyline at _autoWalkDistAlongM
    let targetX = path[path.length - 1].x;
    let targetZ = path[path.length - 1].z;
    let sampleIdx = path.length - 1;
    let segYaw = this._state.activeHeadings[0] ?? 0;

    for (let i = 0; i < path.length - 1; i++) {
      const arcStart = this._arcLengths[i];
      const arcEnd = this._arcLengths[i + 1];
      if (this._autoWalkDistAlongM <= arcEnd || i === path.length - 2) {
        const segLen = arcEnd - arcStart;
        const t = segLen > 1e-6 ? Math.max(0, Math.min(1, (this._autoWalkDistAlongM - arcStart) / segLen)) : 0;
        const p1 = path[i];
        const p2 = path[i + 1];
        targetX = p1.x + t * (p2.x - p1.x);
        targetZ = p1.z + t * (p2.z - p1.z);
        sampleIdx = t < 0.5 ? i : i + 1;
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        if (Math.hypot(dx, dz) > 1e-5) {
          segYaw = Math.atan2(-dx, -dz);
        }
        break;
      }
    }

    if (occ && isCircleBlocked(occ, targetX, targetZ, 0.07, false, true)) {
      this.pause();
      this._callbacks.onToast?.("Capture auto-walk paused: obstacle ahead");
      return {
        x: targetX,
        z: targetZ,
        targetYaw: segYaw,
        progressM: this._state.progressM,
        blocked: true,
        arrived: false,
      };
    }

    // Update progress & leg advancement
    this.update(targetX, targetZ, dt, sampleIdx);

    // Choose yaw: Keep capture gaze in reverse looks in original capture direction
    const useCaptureGaze =
      this._state.keepCaptureGaze && this._state.direction === "reverse";
    const targetYaw = useCaptureGaze
      ? (this._state.captureGazeHeadings[sampleIdx] ?? _reverseHeading(segYaw))
      : segYaw;

    const arrived = (this._state.status as CapturePathStatus) === "arrived";
    return {
      x: targetX,
      z: targetZ,
      targetYaw,
      progressM: this._state.progressM,
      blocked: false,
      arrived,
    };
  }

  /**
   * Updates progress and leg advancement given current player position (x, z).
   */
  update(
    playerX: number,
    playerZ: number,
    _dt: number,
    hintSampleIdx?: number
  ): { target: NavGridPoint | null; heading: number; remainingM: number } {
    if (this._state.status !== "following" && this._state.status !== "paused") {
      return { target: null, heading: 0, remainingM: 0 };
    }

    const { activePath, activeHeadings, captureGazeHeadings, activeWaypoints } = this._state;
    const nearest = hintSampleIdx !== undefined ? hintSampleIdx : nearestSampleIndex(activePath, playerX, playerZ);

    // Monotonic progression while auto-walking
    const newProgress =
      this._state.status === "following"
        ? Math.max(this._state.progressSampleIdx, nearest)
        : nearest;

    this._state.progressSampleIdx = newProgress;
    this._state.progressM = this._arcLengths[newProgress] ?? 0;

    const totalLen = this._state.totalLengthM;
    const remainingM = Math.max(0, totalLen - this._state.progressM);

    // Check waypoint arrival & auto-advance across legs
    while (this._state.nextWaypointRank < activeWaypoints.length) {
      const rank = this._state.nextWaypointRank;
      const wp = activeWaypoints[rank];
      const distToWp = Math.hypot(playerX - wp.x, playerZ - wp.z);
      const isLast = rank === activeWaypoints.length - 1;
      const arrivedAtWp = isLast
        ? distToWp <= CAPTURE_FINAL_ARRIVAL_RADIUS_M && (newProgress >= wp.sample_index - 2 || this._state.progressM >= totalLen - CAPTURE_FINAL_ARRIVAL_RADIUS_M)
        : distToWp <= CAPTURE_ARRIVAL_RADIUS_M || newProgress >= wp.sample_index;

      if (!arrivedAtWp) break;

      if (isLast) {
        this._state = { ...this._state, status: "arrived", progressM: totalLen };
        this._callbacks.onArrived?.(this._state.direction);
        const hdg =
          this._state.keepCaptureGaze && this._state.direction === "reverse"
            ? (captureGazeHeadings[newProgress] ?? 0)
            : (activeHeadings[newProgress] ?? 0);
        return { target: null, heading: hdg, remainingM: 0 };
      }

      this._state.nextWaypointRank++;
      this._fireLegChanged();
    }

    const heading =
      this._state.keepCaptureGaze && this._state.direction === "reverse"
        ? (captureGazeHeadings[newProgress] ?? 0)
        : (activeHeadings[newProgress] ?? 0);

    const targetIdx = Math.min(newProgress + 1, activePath.length - 1);
    const target = newProgress < activePath.length - 1 ? activePath[targetIdx] : null;
    return { target, heading, remainingM };
  }

  getLegInfo(): LegInfo | null {
    const { activeWaypoints, nextWaypointRank, totalLengthM, progressM } = this._state;
    if (activeWaypoints.length === 0) return null;

    const toRank = Math.min(nextWaypointRank, activeWaypoints.length - 1);
    const toWp = activeWaypoints[toRank];
    const fromWp = toRank > 0 ? activeWaypoints[toRank - 1] : null;
    const fromLabel = fromWp ? fromWp.label : this._originLabel;
    const fromArcM = fromWp ? (this._arcLengths[fromWp.sample_index] ?? 0) : 0;
    const toArcM = this._arcLengths[toWp.sample_index] ?? totalLengthM;

    const legLen = Math.max(0, toArcM - fromArcM);
    const legRemainingM = Math.max(0, toArcM - progressM);
    const remainingM = Math.max(0, totalLengthM - progressM);

    const totalLegs = fromWp ? Math.max(1, activeWaypoints.length - 1) : activeWaypoints.length;
    const legIndex = fromWp ? Math.max(0, toRank - 1) : toRank;

    return {
      fromLabel,
      toLabel: toWp.label,
      legIndex,
      totalLegs,
      legDistanceM: legLen,
      legEtaS: legLen / WALK_SPEED_MPS,
      legRemainingM,
      legRemainingEtaS: legRemainingM / WALK_SPEED_MPS,
      totalDistanceM: totalLengthM,
      totalEtaS: totalLengthM / WALK_SPEED_MPS,
      remainingM,
      remainingEtaS: remainingM / WALK_SPEED_MPS,
    };
  }

  private _fireLegChanged(): void {
    const info = this.getLegInfo();
    if (info) {
      this._callbacks.onLegChanged?.(info);
    }
  }
}

function _makeIdleState(): CapturePathState {
  return {
    status: "idle",
    direction: "forward",
    viewMode: "forward",
    activePath: [],
    activeHeadings: [],
    captureGazeHeadings: [],
    activeWaypoints: [],
    nextWaypointRank: 0,
    progressSampleIdx: 0,
    progressM: 0,
    totalLengthM: 0,
    keepCaptureGaze: false,
  };
}

function _reverseHeading(h: number): number {
  let r = h + Math.PI;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}

function _isValidData(d: unknown): d is CapturePathData {
  if (!d || typeof d !== "object") return false;
  const obj = d as Record<string, unknown>;
  return (
    obj.version === 1 &&
    Array.isArray(obj.samples) &&
    obj.samples.length >= 2 &&
    Array.isArray(obj.waypoints) &&
    typeof obj.total_length_m === "number"
  );
}
