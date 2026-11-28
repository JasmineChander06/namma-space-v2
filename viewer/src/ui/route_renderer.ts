/**
 * route_renderer.ts
 * 3D floor route chevrons, thin faint centre line, and vertical destination light beacon.
 * Pre-allocated Three.js instances with zero heap allocations during the render loop.
 * Visible through splats (depthTest: false, high renderOrder, unlit opaque materials).
 * Supports forward (cyan #22d3ee) and backward (amber #FFB000) rendering simultaneously.
 *
 * Phase 15b changes:
 *  - Forward colour: #22d3ee (spec) instead of #00e5ff
 *  - Arc-length chevron spacing (no corner bunching), 0.5 m skip zone near destination
 *  - Both mode: forward 0.08 m left lane, backward 0.08 m right lane
 *    (renderOrder + 1 cm height offset to avoid z-fighting; offset clamped via isCircleBlocked)
 *  - Wide ribbon replaced with thin faint centre line (~0.04 m, 35% opacity)
 *  - Beacons: green at destination, amber at origin, fade within 3 m (unchanged)
 *  - setOccupancy(occ) for lane-offset collision clamping
 */

import * as THREE from "three";
import { NavGridPoint } from "../nav/navgrid";
import { RouteDirection } from "../nav/route_state";
import { isCircleBlocked, OccupancyGrid } from "../collision";

const MAX_CHEVRON_INSTANCES = 350;
const CHEVRON_SPACING_M = 0.60;   // arc-length spacing between chevrons
const FADE_START_M = 12.0;        // full opacity up to 12 m from player
const FADE_END_M = 16.0;          // completely faded beyond 16 m
const RIBBON_HALF_WIDTH_M = 0.02; // 0.04 m total (thin faint centre line)
const BEACON_SKIP_M = 0.5;        // skip chevrons this close to destination anchor
const LANE_OFFSET_M = 0.08;       // Both mode: 0.08 m lane offset
const LANE_STEP_M = 0.02;         // step to try when clamping offset for blocked cells

export const FORWARD_CHEVRON_COLOR = 0x22d3ee;  // Cyan #22d3ee
export const BACKWARD_CHEVRON_COLOR = 0xffb000; // Amber #FFB000

export class RouteRenderer {
  readonly group: THREE.Group;

  // Shared chevron geometry (slightly larger arrow in XZ plane)
  private readonly _chevronGeometry: THREE.BufferGeometry;

  // 1. Forward Instanced Chevrons on Floor (y = 0.030, Cyan)
  private readonly _chevronMesh: THREE.InstancedMesh;
  private readonly _chevronMaterial: THREE.MeshBasicMaterial;
  private readonly _baseColor = new THREE.Color(FORWARD_CHEVRON_COLOR);
  private readonly _dimColor = new THREE.Color(0x0284c7); // Darker cyan for fade
  private _activeCount = 0;
  private _pathPoints: NavGridPoint[] = [];
  private _destinationAnchor: NavGridPoint | null = null;
  private _lastProjectedProgressM = -999;
  private readonly _instanceDistAlongPath = new Float32Array(MAX_CHEVRON_INSTANCES);

  // 1b. Forward thin faint centre line (~0.04 m wide, 35% opacity, y = 0.024)
  private readonly _ribbonMesh: THREE.Mesh;
  private readonly _ribbonMaterial: THREE.MeshBasicMaterial;

  // 2. Return / Backward Instanced Chevrons (y = 0.040, Amber #FFB000)
  private readonly _returnChevronMesh: THREE.InstancedMesh;
  private readonly _returnChevronMaterial: THREE.MeshBasicMaterial;
  private readonly _returnBaseColor = new THREE.Color(BACKWARD_CHEVRON_COLOR);
  private readonly _returnDimColor = new THREE.Color(0x92400e); // Dark amber for fade
  private _returnActiveCount = 0;
  private _returnPathPoints: NavGridPoint[] = [];
  private _returnDestinationAnchor: NavGridPoint | null = null;
  private _returnLastProjectedProgressM = -999;
  private readonly _returnInstanceDistAlongPath = new Float32Array(MAX_CHEVRON_INSTANCES);

  // 2b. Return thin faint centre line (~0.04 m wide, 35% opacity, y = 0.026)
  private readonly _returnRibbonMesh: THREE.Mesh;
  private readonly _returnRibbonMaterial: THREE.MeshBasicMaterial;

  // 3. Forward Destination Light Beacon (Green, thin, fades within 3m)
  private readonly _beaconGroup: THREE.Group;
  private readonly _beaconCylinder: THREE.Mesh;
  private readonly _beaconCore: THREE.Mesh;
  private readonly _beaconMaterial: THREE.MeshBasicMaterial;
  private readonly _beaconCoreMaterial: THREE.MeshBasicMaterial;

  // 4. Return Destination Light Beacon (Amber, thin, fades within 3m)
  private readonly _returnBeaconGroup: THREE.Group;
  private readonly _returnBeaconCylinder: THREE.Mesh;
  private readonly _returnBeaconCore: THREE.Mesh;
  private readonly _returnBeaconMaterial: THREE.MeshBasicMaterial;
  private readonly _returnBeaconCoreMaterial: THREE.MeshBasicMaterial;

  // Pre-allocated temporaries for instance transforms & colors (ZERO per-frame allocation)
  private readonly _dummy = new THREE.Object3D();
  private readonly _tempColor = new THREE.Color();

  // Current direction mode (needed for lane offsets during rebuild)
  private _visibleDir: "forward" | "backward" | "both" = "forward";

  // Occupancy grid for lane-offset clamping
  private _occupancy: OccupancyGrid | null = null;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = "route_renderer_group";

    // Build Chevron 2D Arrow Geometry in XZ plane
    // Tip at (0, 0, -0.12), wings at (-0.085, 0, 0.075) and (0.085, 0, 0.075), notch at (0, 0, 0.025)
    const positions = new Float32Array([
      // Left triangle: tip, left wing, notch
      0, 0, -0.12,
      -0.085, 0, 0.075,
      0, 0, 0.025,
      // Right triangle: tip, notch, right wing
      0, 0, -0.12,
      0, 0, 0.025,
      0.085, 0, 0.075,
    ]);

    this._chevronGeometry = new THREE.BufferGeometry();
    this._chevronGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this._chevronGeometry.computeVertexNormals();

    // 1. Forward chevrons mesh (Cyan, unlit, opaque, renderOrder 9999)
    this._chevronMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: false,
      opacity: 1.0,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._chevronMesh = new THREE.InstancedMesh(
      this._chevronGeometry,
      this._chevronMaterial,
      MAX_CHEVRON_INSTANCES
    );
    this._chevronMesh.renderOrder = 9999;
    this._chevronMesh.frustumCulled = false;
    this._chevronMesh.count = 0;
    this.group.add(this._chevronMesh);

    for (let i = 0; i < MAX_CHEVRON_INSTANCES; i++) {
      this._chevronMesh.setColorAt(i, this._baseColor);
    }
    if (this._chevronMesh.instanceColor) {
      this._chevronMesh.instanceColor.needsUpdate = true;
    }

    // 1b. Forward thin faint centre line (0.04 m wide, 35% opacity, renderOrder 9997)
    this._ribbonMaterial = new THREE.MeshBasicMaterial({
      color: FORWARD_CHEVRON_COLOR,
      transparent: true,
      opacity: 0.35,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._ribbonMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._ribbonMaterial);
    this._ribbonMesh.renderOrder = 9997;
    this._ribbonMesh.frustumCulled = false;
    this._ribbonMesh.visible = false;
    this.group.add(this._ribbonMesh);

    // 2. Return chevrons mesh (Amber #FFB000, unlit, opaque, renderOrder 9998)
    this._returnChevronMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: false,
      opacity: 1.0,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnChevronMesh = new THREE.InstancedMesh(
      this._chevronGeometry,
      this._returnChevronMaterial,
      MAX_CHEVRON_INSTANCES
    );
    this._returnChevronMesh.renderOrder = 9998;
    this._returnChevronMesh.frustumCulled = false;
    this._returnChevronMesh.count = 0;
    this.group.add(this._returnChevronMesh);

    for (let i = 0; i < MAX_CHEVRON_INSTANCES; i++) {
      this._returnChevronMesh.setColorAt(i, this._returnBaseColor);
    }
    if (this._returnChevronMesh.instanceColor) {
      this._returnChevronMesh.instanceColor.needsUpdate = true;
    }

    // 2b. Return thin faint centre line (0.04 m wide, 35% opacity, renderOrder 9996)
    this._returnRibbonMaterial = new THREE.MeshBasicMaterial({
      color: BACKWARD_CHEVRON_COLOR,
      transparent: true,
      opacity: 0.35,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnRibbonMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._returnRibbonMaterial);
    this._returnRibbonMesh.renderOrder = 9996;
    this._returnRibbonMesh.frustumCulled = false;
    this._returnRibbonMesh.visible = false;
    this.group.add(this._returnRibbonMesh);

    // 3. Forward Beacon (Green, thinner: radius 0.025..0.05, height 2.8)
    this._beaconGroup = new THREE.Group();
    this._beaconGroup.name = "destination_beacon_forward";
    this._beaconGroup.visible = false;

    const cylGeo = new THREE.CylinderGeometry(0.025, 0.05, 2.8, 16, 1, true);
    this._beaconMaterial = new THREE.MeshBasicMaterial({
      color: 0x22c55e, // Bright green
      transparent: true,
      opacity: 0.45,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._beaconCylinder = new THREE.Mesh(cylGeo, this._beaconMaterial);
    this._beaconCylinder.position.y = 1.4;
    this._beaconCylinder.renderOrder = 9998;
    this._beaconGroup.add(this._beaconCylinder);

    const coreGeo = new THREE.CylinderGeometry(0.008, 0.016, 2.8, 8, 1, true);
    this._beaconCoreMaterial = new THREE.MeshBasicMaterial({
      color: 0xa7f3d0, // Mint / white-green
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._beaconCore = new THREE.Mesh(coreGeo, this._beaconCoreMaterial);
    this._beaconCore.position.y = 1.4;
    this._beaconCore.renderOrder = 9999;
    this._beaconGroup.add(this._beaconCore);
    this.group.add(this._beaconGroup);

    // 4. Return Beacon (Amber, thinner: radius 0.025..0.05, height 2.8)
    this._returnBeaconGroup = new THREE.Group();
    this._returnBeaconGroup.name = "destination_beacon_return";
    this._returnBeaconGroup.visible = false;

    this._returnBeaconMaterial = new THREE.MeshBasicMaterial({
      color: BACKWARD_CHEVRON_COLOR, // Amber #FFB000
      transparent: true,
      opacity: 0.45,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnBeaconCylinder = new THREE.Mesh(cylGeo, this._returnBeaconMaterial);
    this._returnBeaconCylinder.position.y = 1.4;
    this._returnBeaconCylinder.renderOrder = 9998;
    this._returnBeaconGroup.add(this._returnBeaconCylinder);

    this._returnBeaconCoreMaterial = new THREE.MeshBasicMaterial({
      color: 0xfef08a, // Warm light yellow core
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnBeaconCore = new THREE.Mesh(coreGeo, this._returnBeaconCoreMaterial);
    this._returnBeaconCore.position.y = 1.4;
    this._returnBeaconCore.renderOrder = 9999;
    this._returnBeaconGroup.add(this._returnBeaconCore);
    this.group.add(this._returnBeaconGroup);
  }

  // ─── Getters ─────────────────────────────────────────────────────────────

  get isVisible(): boolean {
    return this.isForwardVisible || this.isReturnVisible;
  }

  get isForwardVisible(): boolean {
    return this._chevronMesh.visible && this._activeCount > 0;
  }

  get isReturnVisible(): boolean {
    return this._returnChevronMesh.visible && this._returnActiveCount > 0;
  }

  get isRibbonVisible(): boolean {
    return this._ribbonMesh.visible;
  }

  get isReturnRibbonVisible(): boolean {
    return this._returnRibbonMesh.visible;
  }

  get chevronMaterial(): THREE.MeshBasicMaterial {
    return this._chevronMaterial;
  }

  get returnChevronMaterial(): THREE.MeshBasicMaterial {
    return this._returnChevronMaterial;
  }

  get ribbonMaterial(): THREE.MeshBasicMaterial {
    return this._ribbonMaterial;
  }

  get returnRibbonMaterial(): THREE.MeshBasicMaterial {
    return this._returnRibbonMaterial;
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * Provide the occupancy grid so lane offsets in Both mode can be clamped
   * to avoid blocked cells.
   */
  setOccupancy(occ: OccupancyGrid | null): void {
    this._occupancy = occ;
    if (this._visibleDir === "both") {
      if (this._pathPoints.length >= 2 && this._destinationAnchor) {
        this._activeCount = this._buildChevrons(this._pathPoints, this._destinationAnchor, false);
      }
      if (this._returnPathPoints.length >= 2 && this._returnDestinationAnchor) {
        this._returnActiveCount = this._buildChevrons(this._returnPathPoints, this._returnDestinationAnchor, true);
      }
    }
  }

  /**
   * Sets transparency and depthTest configuration for A/B testing.
   */
  setMaterialConfig(opts: {
    transparent?: boolean;
    chevronsTransparent?: boolean;
    ribbonTransparent?: boolean;
    chevronsDepthTest?: boolean;
    ribbonDepthTest?: boolean;
  }): void {
    if (opts.transparent !== undefined) {
      this._chevronMaterial.transparent = opts.transparent;
      this._returnChevronMaterial.transparent = opts.transparent;
      this._ribbonMaterial.transparent = opts.transparent;
      this._returnRibbonMaterial.transparent = opts.transparent;
      this._chevronMaterial.opacity = opts.transparent ? 0.90 : 1.0;
      this._returnChevronMaterial.opacity = opts.transparent ? 0.90 : 1.0;
      this._ribbonMaterial.opacity = opts.transparent ? 0.35 : 1.0;
      this._returnRibbonMaterial.opacity = opts.transparent ? 0.35 : 1.0;
    }
    if (opts.chevronsTransparent !== undefined) {
      this._chevronMaterial.transparent = opts.chevronsTransparent;
      this._returnChevronMaterial.transparent = opts.chevronsTransparent;
      this._chevronMaterial.opacity = opts.chevronsTransparent ? 0.90 : 1.0;
      this._returnChevronMaterial.opacity = opts.chevronsTransparent ? 0.90 : 1.0;
    }
    if (opts.ribbonTransparent !== undefined) {
      this._ribbonMaterial.transparent = opts.ribbonTransparent;
      this._returnRibbonMaterial.transparent = opts.ribbonTransparent;
      this._ribbonMaterial.opacity = opts.ribbonTransparent ? 0.35 : 1.0;
      this._returnRibbonMaterial.opacity = opts.ribbonTransparent ? 0.35 : 1.0;
    }
    if (opts.chevronsDepthTest !== undefined) {
      this._chevronMaterial.depthTest = opts.chevronsDepthTest;
      this._returnChevronMaterial.depthTest = opts.chevronsDepthTest;
    }
    if (opts.ribbonDepthTest !== undefined) {
      this._ribbonMaterial.depthTest = opts.ribbonDepthTest;
      this._returnRibbonMaterial.depthTest = opts.ribbonDepthTest;
    }
    this._chevronMaterial.needsUpdate = true;
    this._returnChevronMaterial.needsUpdate = true;
    this._ribbonMaterial.needsUpdate = true;
    this._returnRibbonMaterial.needsUpdate = true;
  }

  /**
   * Sets visibility of forward and backward route meshes, ribbons, and beacons.
   * Also stores the direction so chevron layout can apply lane offsets.
   */
  setVisibleDirection(dir: "forward" | "backward" | "both"): void {
    const prevDir = this._visibleDir;
    this._visibleDir = dir;

    if (prevDir !== dir) {
      if (this._pathPoints.length >= 2 && this._destinationAnchor) {
        this._activeCount = this._buildChevrons(this._pathPoints, this._destinationAnchor, false);
      }
      if (this._returnPathPoints.length >= 2 && this._returnDestinationAnchor) {
        this._returnActiveCount = this._buildChevrons(this._returnPathPoints, this._returnDestinationAnchor, true);
      }
    }

    if (dir === "forward") {
      this._chevronMesh.visible = this._activeCount > 0;
      this._ribbonMesh.visible = this._activeCount > 0;
      this._beaconGroup.visible = this._destinationAnchor !== null;
      this._returnChevronMesh.visible = false;
      this._returnRibbonMesh.visible = false;
      this._returnBeaconGroup.visible = false;
    } else if (dir === "backward") {
      this._chevronMesh.visible = false;
      this._ribbonMesh.visible = false;
      this._beaconGroup.visible = false;
      this._returnChevronMesh.visible = this._returnActiveCount > 0;
      this._returnRibbonMesh.visible = this._returnActiveCount > 0;
      this._returnBeaconGroup.visible = this._returnDestinationAnchor !== null;
    } else {
      // both
      this._chevronMesh.visible = this._activeCount > 0;
      this._ribbonMesh.visible = this._activeCount > 0;
      this._beaconGroup.visible = this._destinationAnchor !== null;
      this._returnChevronMesh.visible = this._returnActiveCount > 0;
      this._returnRibbonMesh.visible = this._returnActiveCount > 0;
      this._returnBeaconGroup.visible = this._returnDestinationAnchor !== null;
    }
  }

  /**
   * Builds the thin centre-line ribbon geometry.
   * Total width is 2 * halfWidth (~0.04 m at default RIBBON_HALF_WIDTH_M = 0.02).
   */
  private buildRibbonGeometry(path: NavGridPoint[], floorY: number, halfWidth = RIBBON_HALF_WIDTH_M): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    const n = path.length;
    if (n < 2) return geo;

    const vertexCount = n * 2;
    const positions = new Float32Array(vertexCount * 3);
    const indexCount = (n - 1) * 6;
    const indices = new Uint16Array(indexCount);

    for (let i = 0; i < n; i++) {
      let dx = 0;
      let dz = 0;
      if (i === 0) {
        dx = path[1].x - path[0].x;
        dz = path[1].z - path[0].z;
      } else if (i === n - 1) {
        dx = path[n - 1].x - path[n - 2].x;
        dz = path[n - 1].z - path[n - 2].z;
      } else {
        dx = path[i + 1].x - path[i - 1].x;
        dz = path[i + 1].z - path[i - 1].z;
      }

      const len = Math.hypot(dx, dz);
      let nx = 0;
      let nz = 1;
      if (len > 1e-5) {
        // Normal perpendicular to tangent on XZ plane
        nx = -dz / len;
        nz = dx / len;
      }

      const p = path[i];
      const idxLeft = i * 2;
      positions[idxLeft * 3] = p.x + nx * halfWidth;
      positions[idxLeft * 3 + 1] = floorY;
      positions[idxLeft * 3 + 2] = p.z + nz * halfWidth;

      const idxRight = i * 2 + 1;
      positions[idxRight * 3] = p.x - nx * halfWidth;
      positions[idxRight * 3 + 1] = floorY;
      positions[idxRight * 3 + 2] = p.z - nz * halfWidth;
    }

    let ptr = 0;
    for (let i = 0; i < n - 1; i++) {
      const v0 = i * 2;
      const v1 = i * 2 + 1;
      const v2 = (i + 1) * 2;
      const v3 = (i + 1) * 2 + 1;
      indices[ptr++] = v0;
      indices[ptr++] = v1;
      indices[ptr++] = v2;
      indices[ptr++] = v1;
      indices[ptr++] = v3;
      indices[ptr++] = v2;
    }

    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sets route points and destination anchor for forward or backward direction.
   * Rebuilds chevrons and centre-line ribbon.
   */
  setRoute(
    path: NavGridPoint[] | null,
    anchor: NavGridPoint | null,
    direction: RouteDirection = "forward"
  ): void {
    if (!path || path.length < 2 || !anchor) {
      this.clear(direction);
      return;
    }

    if (direction === "backward") {
      this._returnPathPoints = path;
      this._returnDestinationAnchor = anchor;
      this._returnBeaconGroup.position.set(anchor.x, 0, anchor.z);
      this._returnBeaconGroup.visible = true;
      this._returnActiveCount = this._buildChevrons(
        path,
        anchor,
        true /* isReturn */
      );
      this._returnRibbonMesh.geometry.dispose();
      this._returnRibbonMesh.geometry = this.buildRibbonGeometry(path, 0.026);
      this._returnRibbonMesh.visible = this._returnActiveCount > 0;
      this._returnLastProjectedProgressM = -999;
    } else {
      this._pathPoints = path;
      this._destinationAnchor = anchor;
      this._beaconGroup.position.set(anchor.x, 0, anchor.z);
      this._beaconGroup.visible = true;
      this._activeCount = this._buildChevrons(
        path,
        anchor,
        false /* isReturn */
      );
      this._ribbonMesh.geometry.dispose();
      this._ribbonMesh.geometry = this.buildRibbonGeometry(path, 0.024);
      this._ribbonMesh.visible = this._activeCount > 0;
      this._lastProjectedProgressM = -999;
    }
  }

  /**
   * Convenience helper to set backward / return route.
   */
  setReturnRoute(path: NavGridPoint[] | null, anchor: NavGridPoint | null): void {
    this.setRoute(path, anchor, "backward");
  }

  /**
   * Clears route of specified direction (or both if unspecified).
   */
  clear(direction?: RouteDirection): void {
    if (direction === "forward" || direction === undefined) {
      this._pathPoints = [];
      this._destinationAnchor = null;
      this._activeCount = 0;
      this._chevronMesh.count = 0;
      this._ribbonMesh.geometry.dispose();
      this._ribbonMesh.geometry = new THREE.BufferGeometry();
      this._ribbonMesh.visible = false;
      this._beaconGroup.visible = false;
      this._beaconGroup.scale.set(1, 1, 1);
      this._lastProjectedProgressM = -999;
    }

    if (direction === "backward" || direction === undefined) {
      this._returnPathPoints = [];
      this._returnDestinationAnchor = null;
      this._returnActiveCount = 0;
      this._returnChevronMesh.count = 0;
      this._returnRibbonMesh.geometry.dispose();
      this._returnRibbonMesh.geometry = new THREE.BufferGeometry();
      this._returnRibbonMesh.visible = false;
      this._returnBeaconGroup.visible = false;
      this._returnBeaconGroup.scale.set(1, 1, 1);
      this._returnLastProjectedProgressM = -999;
    }
  }

  /**
   * Clears only the return route.
   */
  clearReturn(): void {
    this.clear("backward");
  }

  /**
   * For backwards compatibility with test mocks.
   */
  updateProgress(progressM: number): void {
    this.update(progressM, performance.now());
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /**
   * Computes lane offset for Both mode.
   * Forward lane is offset left, backward lane is offset right of forward centreline.
   * (Each travels in its own left lane: perp = left of travel).
   * Clamps via isCircleBlocked to ensure the offset point is walkable.
   * Returns [offsetX, offsetZ].
   */
  private _computeLaneOffset(
    cx: number,
    cz: number,
    perpX: number,
    perpZ: number
  ): [number, number] {
    if (!this._occupancy) {
      return [cx + perpX * LANE_OFFSET_M, cz + perpZ * LANE_OFFSET_M];
    }

    let offset = LANE_OFFSET_M;
    while (offset > 0.001) {
      const ox = cx + perpX * offset;
      const oz = cz + perpZ * offset;
      if (!isCircleBlocked(this._occupancy, ox, oz, 0.01)) {
        return [ox, oz];
      }
      offset -= LANE_STEP_M;
    }
    // Fully blocked — fall back to centreline
    return [cx, cz];
  }

  /**
   * Lays out chevrons along path using arc-length spacing.
   * - First chevron at CHEVRON_SPACING_M from start along arc
   * - Skips chevrons within BEACON_SKIP_M of destination anchor
   * - Both mode: applies lane offset (forward left, backward right: 0.16 m apart)
   * - Forward y = 0.030 (renderOrder 9999), backward y = 0.040 (renderOrder 9998)
   */
  private _buildChevrons(
    path: NavGridPoint[],
    anchor: NavGridPoint,
    isReturn: boolean
  ): number {
    const mesh = isReturn ? this._returnChevronMesh : this._chevronMesh;
    const color = isReturn ? this._returnBaseColor : this._baseColor;
    const distBuffer = isReturn ? this._returnInstanceDistAlongPath : this._instanceDistAlongPath;
    // Forward 0.030, backward 0.040 (1 cm higher → no z-fight in Both mode)
    const floorY = isReturn ? 0.040 : 0.030;

    const isBothMode = this._visibleDir === "both";
    let instanceIdx = 0;
    let arcLen = 0;
    let nextEmitDist = CHEVRON_SPACING_M;

    for (let seg = 0; seg < path.length - 1; seg++) {
      const p1 = path[seg];
      const p2 = path[seg + 1];
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1e-4) continue;

      const dirX = dx / segLen;
      const dirZ = dz / segLen;
      // Perpendicular to direction of travel (left of travel: (-dirZ, dirX))
      const perpX = -dirZ;
      const perpZ = dirX;

      // Yaw: tip of chevron points along travel direction (dirX, dirZ)
      const yaw = Math.atan2(-dirX, -dirZ);

      // Walk segment and emit chevrons at arc-length intervals
      let distIntoSeg = nextEmitDist - arcLen;
      while (distIntoSeg <= segLen) {
        if (instanceIdx >= MAX_CHEVRON_INSTANCES) break;

        const t = distIntoSeg / segLen;
        let cx = p1.x + t * dx;
        let cz = p1.z + t * dz;

        // Skip chevron near destination anchor
        const dToAnchor = Math.hypot(cx - anchor.x, cz - anchor.z);
        if (dToAnchor >= BEACON_SKIP_M) {
          // Apply lane offset in Both mode
          let fx = cx;
          let fz = cz;
          if (isBothMode) {
            [fx, fz] = this._computeLaneOffset(cx, cz, perpX, perpZ);
          }

          const distAlong = arcLen + distIntoSeg;
          this._dummy.position.set(fx, floorY, fz);
          this._dummy.rotation.set(0, yaw, 0);
          this._dummy.scale.set(1, 1, 1);
          this._dummy.updateMatrix();

          mesh.setMatrixAt(instanceIdx, this._dummy.matrix);
          mesh.setColorAt(instanceIdx, color);
          distBuffer[instanceIdx] = distAlong;
          instanceIdx++;
        }

        nextEmitDist += CHEVRON_SPACING_M;
        distIntoSeg = nextEmitDist - arcLen;
      }

      arcLen += segLen;
      if (instanceIdx >= MAX_CHEVRON_INSTANCES) break;
    }

    mesh.count = instanceIdx;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    return instanceIdx;
  }

  /**
   * Render loop update:
   * - Animates beacon rotation and gentle breathing pulse
   * - Fades out beacon (scale & opacity) within ~3m so it never blocks camera view
   * - Fades chevrons beyond 12 m from player's progress
   * - ZERO heap allocation per frame.
   */
  update(
    playerProgressM: number,
    nowMs: number,
    returnProgressM?: number,
    cameraPos?: { x: number; y: number; z: number }
  ): void {
    const spinAngle = (nowMs * 0.001) % (Math.PI * 2);
    const pulse = 0.45 + 0.15 * Math.sin(nowMs * 0.004);

    // 1. Forward route update
    if (this._activeCount > 0) {
      this._beaconCylinder.rotation.y = spinAngle;
      this._beaconCore.rotation.y = -spinAngle * 1.5;

      // Beacon proximity fade: fade out within ~3 m
      let fwdDist = 999;
      if (cameraPos && this._destinationAnchor) {
        fwdDist = Math.hypot(cameraPos.x - this._destinationAnchor.x, cameraPos.z - this._destinationAnchor.z);
      }
      const fwdFade = fwdDist < 3.0 ? Math.max(0, Math.min(1, fwdDist / 3.0)) : 1.0;
      const fwdScale = Math.max(0.001, fwdFade);
      this._beaconGroup.scale.set(fwdScale, fwdScale, fwdScale);
      this._beaconMaterial.opacity = pulse * fwdFade;
      this._beaconCoreMaterial.opacity = 0.85 * fwdFade;

      const distDelta = Math.abs(playerProgressM - this._lastProjectedProgressM);
      if (distDelta >= 0.15 || this._lastProjectedProgressM < 0) {
        this._lastProjectedProgressM = playerProgressM;
        this.updateMeshColors(
          this._chevronMesh,
          this._activeCount,
          this._instanceDistAlongPath,
          playerProgressM,
          this._baseColor,
          this._dimColor
        );
      }
    }

    // 2. Return route update
    if (this._returnActiveCount > 0) {
      this._returnBeaconCylinder.rotation.y = spinAngle;
      this._returnBeaconCore.rotation.y = -spinAngle * 1.5;

      // Return beacon proximity fade: fade out within ~3 m
      let retDist = 999;
      if (cameraPos && this._returnDestinationAnchor) {
        retDist = Math.hypot(cameraPos.x - this._returnDestinationAnchor.x, cameraPos.z - this._returnDestinationAnchor.z);
      }
      const retFade = retDist < 3.0 ? Math.max(0, Math.min(1, retDist / 3.0)) : 1.0;
      const retScale = Math.max(0.001, retFade);
      this._returnBeaconGroup.scale.set(retScale, retScale, retScale);
      this._returnBeaconMaterial.opacity = pulse * retFade;
      this._returnBeaconCoreMaterial.opacity = 0.85 * retFade;

      const retProgress = returnProgressM !== undefined ? returnProgressM : playerProgressM;
      const retDelta = Math.abs(retProgress - this._returnLastProjectedProgressM);
      if (retDelta >= 0.15 || this._returnLastProjectedProgressM < 0) {
        this._returnLastProjectedProgressM = retProgress;
        this.updateMeshColors(
          this._returnChevronMesh,
          this._returnActiveCount,
          this._returnInstanceDistAlongPath,
          retProgress,
          this._returnBaseColor,
          this._returnDimColor
        );
      }
    }
  }

  /**
   * Updates instance colors according to distance from progress along route.
   */
  private updateMeshColors(
    mesh: THREE.InstancedMesh,
    count: number,
    distBuffer: Float32Array,
    progressM: number,
    baseColor: THREE.Color,
    dimColor: THREE.Color
  ): void {
    if (!mesh.instanceColor) return;

    for (let i = 0; i < count; i++) {
      const distFromPlayer = distBuffer[i] - progressM;

      if (distFromPlayer < -1.0) {
        this._tempColor.copy(dimColor).multiplyScalar(0.25);
      } else if (distFromPlayer <= FADE_START_M) {
        this._tempColor.copy(baseColor);
      } else if (distFromPlayer >= FADE_END_M) {
        this._tempColor.copy(dimColor).multiplyScalar(0.08);
      } else {
        const factor = (FADE_END_M - distFromPlayer) / (FADE_END_M - FADE_START_M);
        this._tempColor.lerpColors(dimColor, baseColor, factor).multiplyScalar(0.2 + 0.8 * factor);
      }

      mesh.setColorAt(i, this._tempColor);
    }

    mesh.instanceColor.needsUpdate = true;
  }
}
