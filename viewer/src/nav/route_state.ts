/**
 * route_state.ts
 * Pure TypeScript navigation state machine for POI route guidance.
 * States: idle -> selected -> navigating -> arrived (plus reroute handling).
 * Pure functions only: NO Three.js and NO DOM imports.
 */

import { POI } from "../poi/poi_types";
import { NavGridPoint } from "./navgrid";

export type RouteStatus = "idle" | "selected" | "navigating" | "rerouting" | "arrived";
export type RouteDirection = "forward" | "backward";

export interface ExploredCell {
  col: number;
  row: number;
}

export interface RouteState {
  status: RouteStatus;
  direction?: RouteDirection;
  routeOrigin?: NavGridPoint | null;
  routeDestination?: POI | null;
  targetPOI: POI | null;
  path: NavGridPoint[] | null;
  rawPath: NavGridPoint[] | null;
  exploredCells: ExploredCell[] | null;
  totalLengthM: number;
  computeMs: number;
  expandedNodes: number;
  lastRerouteTimeMs: number;
  arrivalDistanceThresholdM: number;
  offPathThresholdM: number;
  minRerouteIntervalMs: number;
  autoWalkActive: boolean;
  debugOverlayActive: boolean;
}

export const DEFAULT_BREADCRUMB_CAPACITY = 60;
export const DEFAULT_BREADCRUMB_STEP_M = 0.5;

/**
 * Fixed-capacity ring buffer of recent 2D player positions sampled every ~0.5 m.
 * Stores up to 60 entries (~30 m) and overwrites the oldest entry on wrap-around.
 */
export class BreadcrumbTrail {
  readonly capacity: number;
  readonly sampleStepM: number;
  private readonly _buffer: Array<NavGridPoint | null>;
  private _head = 0;
  private _count = 0;
  private _lastPoint: NavGridPoint | null = null;
  private _totalRecorded = 0;

  constructor(
    capacity = DEFAULT_BREADCRUMB_CAPACITY,
    sampleStepM = DEFAULT_BREADCRUMB_STEP_M
  ) {
    this.capacity = Math.max(1, capacity);
    this.sampleStepM = Math.max(0.01, sampleStepM);
    this._buffer = new Array<NavGridPoint | null>(this.capacity).fill(null);
  }

  get count(): number {
    return this._count;
  }

  get totalRecorded(): number {
    return this._totalRecorded;
  }

  /**
   * Records (x, z) if trail is empty or player moved >= sampleStepM from last entry.
   * Returns true if a new sample was added.
   */
  record(x: number, z: number): boolean {
    if (this._lastPoint) {
      const d = Math.hypot(x - this._lastPoint.x, z - this._lastPoint.z);
      if (d < this.sampleStepM) {
        return false;
      }
    }

    const pt: NavGridPoint = { x, z };
    this._buffer[this._head] = pt;
    this._head = (this._head + 1) % this.capacity;
    if (this._count < this.capacity) {
      this._count++;
    }
    this._lastPoint = pt;
    this._totalRecorded++;
    return true;
  }

  /**
   * Exposes buffered points in chronological order (oldest to newest).
   */
  getPoints(): NavGridPoint[] {
    if (this._count === 0) return [];
    const out: NavGridPoint[] = new Array(this._count);
    const startIdx = (this._head - this._count + this.capacity) % this.capacity;
    for (let i = 0; i < this._count; i++) {
      const entry = this._buffer[(startIdx + i) % this.capacity]!;
      out[i] = { x: entry.x, z: entry.z };
    }
    return out;
  }

  clear(): void {
    this._buffer.fill(null);
    this._head = 0;
    this._count = 0;
    this._lastPoint = null;
    this._totalRecorded = 0;
  }
}

/**
 * Creates a clean initial idle route state.
 */
export function createInitialRouteState(): RouteState {
  return {
    status: "idle",
    direction: "forward",
    routeOrigin: null,
    routeDestination: null,
    targetPOI: null,
    path: null,
    rawPath: null,
    exploredCells: null,
    totalLengthM: 0,
    computeMs: 0,
    expandedNodes: 0,
    lastRerouteTimeMs: 0,
    arrivalDistanceThresholdM: 0.6,
    offPathThresholdM: 0.8,
    minRerouteIntervalMs: 500, // 2 reroutes per second limit
    autoWalkActive: false,
    debugOverlayActive: false,
  };
}

/**
 * Transition: Select a target POI without starting navigation yet (idle -> selected).
 */
export function selectPOIDestination(state: RouteState, poi: POI): RouteState {
  return {
    ...state,
    status: "selected",
    targetPOI: poi,
    path: null,
    rawPath: null,
    exploredCells: null,
    totalLengthM: 0,
    computeMs: 0,
    expandedNodes: 0,
    autoWalkActive: false,
  };
}

/**
 * Transition: Begin navigating along a computed path (selected/idle -> navigating).
 */
export function startNavigationRoute(
  state: RouteState,
  targetPOI: POI,
  path: NavGridPoint[],
  totalLengthM: number,
  computeMs: number,
  expandedNodes: number,
  rawPath?: NavGridPoint[] | null,
  exploredCells?: ExploredCell[] | null,
  direction: RouteDirection = "forward",
  routeOrigin?: NavGridPoint | null,
  routeDestination?: POI | null
): RouteState {
  return {
    ...state,
    status: "navigating",
    direction,
    routeOrigin: routeOrigin !== undefined ? routeOrigin : state.routeOrigin ?? null,
    routeDestination: routeDestination !== undefined ? routeDestination : state.routeDestination ?? null,
    targetPOI,
    path,
    rawPath: rawPath ?? null,
    exploredCells: exploredCells ?? null,
    totalLengthM,
    computeMs,
    expandedNodes,
    lastRerouteTimeMs: performance.now(),
  };
}

/**
 * Checks if enough time has elapsed to trigger a reroute (debounce <= 2/sec).
 */
export function canTriggerReroute(state: RouteState, nowMs: number): boolean {
  if (state.status !== "navigating" && state.status !== "rerouting") {
    return false;
  }
  return nowMs - state.lastRerouteTimeMs >= state.minRerouteIntervalMs;
}

/**
 * Transition: Mark state as rerouting if debounced window has passed.
 */
export function beginReroute(
  state: RouteState,
  nowMs: number
): { canReroute: boolean; nextState: RouteState } {
  if (!canTriggerReroute(state, nowMs)) {
    return { canReroute: false, nextState: state };
  }
  return {
    canReroute: true,
    nextState: {
      ...state,
      status: "rerouting",
      lastRerouteTimeMs: nowMs,
    },
  };
}

/**
 * Transition: Update path after successful reroute.
 */
export function applyReroutedPath(
  state: RouteState,
  path: NavGridPoint[],
  totalLengthM: number,
  computeMs: number,
  expandedNodes: number,
  nowMs: number,
  rawPath?: NavGridPoint[] | null,
  exploredCells?: ExploredCell[] | null
): RouteState {
  return {
    ...state,
    status: "navigating",
    path,
    rawPath: rawPath ?? null,
    exploredCells: exploredCells ?? null,
    totalLengthM,
    computeMs,
    expandedNodes,
    lastRerouteTimeMs: nowMs,
  };
}

/**
 * Transition: Checks if the player is within arrival distance (<= 0.6 m from anchor).
 */
export function checkArrivalState(
  state: RouteState,
  distanceToAnchorM: number
): RouteState {
  if (state.status !== "navigating" && state.status !== "rerouting") {
    return state;
  }
  if (distanceToAnchorM <= state.arrivalDistanceThresholdM) {
    return {
      ...state,
      status: "arrived",
      autoWalkActive: false,
    };
  }
  return state;
}

/**
 * Transition: Clears active navigation and returns to idle.
 */
export function clearActiveRoute(state: RouteState): RouteState {
  return {
    ...state,
    status: "idle",
    targetPOI: null,
    path: null,
    rawPath: null,
    exploredCells: null,
    totalLengthM: 0,
    computeMs: 0,
    expandedNodes: 0,
    autoWalkActive: false,
  };
}

/**
 * Toggles or sets auto-walk state.
 */
export function setAutoWalkState(state: RouteState, active: boolean): RouteState {
  return {
    ...state,
    autoWalkActive: active,
  };
}

/**
 * Toggles or sets debug overlay state.
 */
export function setDebugOverlayState(state: RouteState, active: boolean): RouteState {
  return {
    ...state,
    debugOverlayActive: active,
  };
}
