/**
 * route_renderer.ts
 * 3D floor route chevrons and vertical destination light beacon.
 * Pre-allocated Three.js instances with zero heap allocations during the render loop.
 * Visible through splats (depthTest: false, high renderOrder, unlit materials).
 * Supports forward (cyan #00e5ff) and backward (amber #FFB000) rendering simultaneously.
 *
 * Phase 15c: Restored to 0effa97 (Phase 14b) visual parameters:
 *  - Wider beacon cylinders (outer 0.08..0.16, inner 0.025..0.04)
 *  - No beacon proximity fade or scale-down; beacon grows in screen space as user approaches
 *  - Smaller, denser chevrons: 0.20 m spacing, tip -0.09, wings ±0.065, notch 0.02
 *  - Transparent chevron material: opacity 0.90
 *  - Forward colour: #00e5ff; backward: #FFB000; both renderOrder 9999
 *  - Forward y = 0.030, return y = 0.032 (no ribbon, no lane offsets)
 *  - Both mode: dual-route rendered simultaneously on the shared centreline
 */

import * as THREE from "three";
import { NavGridPoint } from "../nav/navgrid";
import { RouteDirection } from "../nav/route_state";
import { OccupancyGrid } from "../collision";

const MAX_CHEVRON_INSTANCES = 350;
const CHEVRON_SPACING_M = 0.20;   // per-segment dense spacing
const FADE_START_M = 12.0;        // full opacity up to 12 m from player
const FADE_END_M = 16.0;          // completely faded beyond 16 m

export const FORWARD_CHEVRON_COLOR = 0x00e5ff;  // Cyan #00e5ff
export const BACKWARD_CHEVRON_COLOR = 0xffb000; // Amber #FFB000

export class RouteRenderer {
  readonly group: THREE.Group;

  // Shared chevron geometry in XZ plane
  private readonly _chevronGeometry: THREE.BufferGeometry;

  // 1. Forward Instanced Chevrons on Floor (y = 0.030, Cyan, renderOrder 9999)
  private readonly _chevronMesh: THREE.InstancedMesh;
  private readonly _chevronMaterial: THREE.MeshBasicMaterial;
  private readonly _baseColor = new THREE.Color(FORWARD_CHEVRON_COLOR);
  private readonly _dimColor = new THREE.Color(0x0284c7); // Darker cyan for fade
  private _activeCount = 0;
  private _pathPoints: NavGridPoint[] = [];
  private _destinationAnchor: NavGridPoint | null = null;
  private _lastProjectedProgressM = -999;
  private readonly _instanceDistAlongPath = new Float32Array(MAX_CHEVRON_INSTANCES);

  // 2. Return / Backward Instanced Chevrons (y = 0.032, Amber, renderOrder 9999)
  private readonly _returnChevronMesh: THREE.InstancedMesh;
  private readonly _returnChevronMaterial: THREE.MeshBasicMaterial;
  private readonly _returnBaseColor = new THREE.Color(BACKWARD_CHEVRON_COLOR);
  private readonly _returnDimColor = new THREE.Color(0x92400e); // Dark amber for fade
  private _returnActiveCount = 0;
  private _returnPathPoints: NavGridPoint[] = [];
  private _returnDestinationAnchor: NavGridPoint | null = null;
  private _returnLastProjectedProgressM = -999;
  private readonly _returnInstanceDistAlongPath = new Float32Array(MAX_CHEVRON_INSTANCES);

  // 3. Forward Destination Light Beacon (Green, outer 0.08..0.16, inner 0.025..0.04)
  private readonly _beaconGroup: THREE.Group;
  private readonly _beaconCylinder: THREE.Mesh;
  private readonly _beaconCore: THREE.Mesh;
  private readonly _beaconMaterial: THREE.MeshBasicMaterial;
  private readonly _beaconCoreMaterial: THREE.MeshBasicMaterial;

  // 4. Return Destination Light Beacon (Amber, same radii)
  private readonly _returnBeaconGroup: THREE.Group;
  private readonly _returnBeaconCylinder: THREE.Mesh;
  private readonly _returnBeaconCore: THREE.Mesh;
  private readonly _returnBeaconMaterial: THREE.MeshBasicMaterial;
  private readonly _returnBeaconCoreMaterial: THREE.MeshBasicMaterial;

  // Pre-allocated temporaries (ZERO per-frame allocation)
  private readonly _dummy = new THREE.Object3D();
  private readonly _tempColor = new THREE.Color();

  // Current direction mode
  private _visibleDir: "forward" | "backward" | "both" = "forward";

  constructor() {
    this.group = new THREE.Group();
    this.group.name = "route_renderer_group";

    // Build Chevron 2D Arrow Geometry in XZ plane (0effa97 dimensions)
    // Tip at (0, 0, -0.09), wings at (±0.065, 0, 0.065), notch at (0, 0, 0.02)
    const positions = new Float32Array([
      // Left triangle: tip, left wing, notch
      0, 0, -0.09,
      -0.065, 0, 0.065,
      0, 0, 0.02,
      // Right triangle: tip, notch, right wing
      0, 0, -0.09,
      0, 0, 0.02,
      0.065, 0, 0.065,
    ]);

    this._chevronGeometry = new THREE.BufferGeometry();
    this._chevronGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this._chevronGeometry.computeVertexNormals();

    // 1. Forward chevrons mesh (Cyan, unlit, transparent 0.90, renderOrder 9999)
    this._chevronMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.90,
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

    // 2. Return chevrons mesh (Amber, unlit, transparent 0.90, renderOrder 9999)
    this._returnChevronMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.90,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnChevronMesh = new THREE.InstancedMesh(
      this._chevronGeometry,
      this._returnChevronMaterial,
      MAX_CHEVRON_INSTANCES
    );
    this._returnChevronMesh.renderOrder = 9999;
    this._returnChevronMesh.frustumCulled = false;
    this._returnChevronMesh.count = 0;
    this.group.add(this._returnChevronMesh);

    for (let i = 0; i < MAX_CHEVRON_INSTANCES; i++) {
      this._returnChevronMesh.setColorAt(i, this._returnBaseColor);
    }
    if (this._returnChevronMesh.instanceColor) {
      this._returnChevronMesh.instanceColor.needsUpdate = true;
    }

    // 3. Forward Beacon (Green, outer 0.08..0.16, inner 0.025..0.04, height 2.8)
    this._beaconGroup = new THREE.Group();
    this._beaconGroup.name = "destination_beacon_forward";
    this._beaconGroup.visible = false;

    const cylGeo = new THREE.CylinderGeometry(0.08, 0.16, 2.8, 16, 1, true);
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

    const coreGeo = new THREE.CylinderGeometry(0.025, 0.04, 2.8, 8, 1, true);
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

    // 4. Return Beacon (Amber, same radii as forward)
    this._returnBeaconGroup = new THREE.Group();
    this._returnBeaconGroup.name = "destination_beacon_return";
    this._returnBeaconGroup.visible = false;

    // Reuse cylinder geometry (same radii for return beacon)
    const retCylGeo = new THREE.CylinderGeometry(0.08, 0.16, 2.8, 16, 1, true);
    this._returnBeaconMaterial = new THREE.MeshBasicMaterial({
      color: BACKWARD_CHEVRON_COLOR, // Amber #FFB000
      transparent: true,
      opacity: 0.45,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnBeaconCylinder = new THREE.Mesh(retCylGeo, this._returnBeaconMaterial);
    this._returnBeaconCylinder.position.y = 1.4;
    this._returnBeaconCylinder.renderOrder = 9998;
    this._returnBeaconGroup.add(this._returnBeaconCylinder);

    const retCoreGeo = new THREE.CylinderGeometry(0.025, 0.04, 2.8, 8, 1, true);
    this._returnBeaconCoreMaterial = new THREE.MeshBasicMaterial({
      color: 0xfef08a, // Warm light yellow core
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this._returnBeaconCore = new THREE.Mesh(retCoreGeo, this._returnBeaconCoreMaterial);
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

  /** Ribbon is never shown in Phase 15c (no ribbon). Always returns false. */
  get isRibbonVisible(): boolean {
    return false;
  }

  /** Return ribbon is never shown in Phase 15c (no ribbon). Always returns false. */
  get isReturnRibbonVisible(): boolean {
    return false;
  }

  get chevronMaterial(): THREE.MeshBasicMaterial {
    return this._chevronMaterial;
  }

  get returnChevronMaterial(): THREE.MeshBasicMaterial {
    return this._returnChevronMaterial;
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * No-op stub kept for backwards compatibility with main.ts bench runner.
   * Lane offsets were removed in Phase 15c.
   */
  setOccupancy(_occ: OccupancyGrid | null): void {
    // No-op: lane offset clamping removed in Phase 15c (restored to 0effa97)
  }

  /**
   * No-op stub kept for backwards compatibility with main.ts bench runner.
   * Material A/B testing still works for opacity/depthTest switching.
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
      this._chevronMaterial.opacity = opts.transparent ? 0.90 : 1.0;
      this._returnChevronMaterial.opacity = opts.transparent ? 0.90 : 1.0;
    }
    if (opts.chevronsTransparent !== undefined) {
      this._chevronMaterial.transparent = opts.chevronsTransparent;
      this._returnChevronMaterial.transparent = opts.chevronsTransparent;
      this._chevronMaterial.opacity = opts.chevronsTransparent ? 0.90 : 1.0;
      this._returnChevronMaterial.opacity = opts.chevronsTransparent ? 0.90 : 1.0;
    }
    if (opts.chevronsDepthTest !== undefined) {
      this._chevronMaterial.depthTest = opts.chevronsDepthTest;
      this._returnChevronMaterial.depthTest = opts.chevronsDepthTest;
    }
    // ribbonTransparent and ribbonDepthTest are accepted but ignored (no ribbon)
    this._chevronMaterial.needsUpdate = true;
    this._returnChevronMaterial.needsUpdate = true;
  }

  /**
   * Sets visibility of forward and backward route meshes and beacons.
   */
  setVisibleDirection(dir: "forward" | "backward" | "both"): void {
    this._visibleDir = dir;

    if (dir === "forward") {
      this._chevronMesh.visible = this._activeCount > 0;
      this._beaconGroup.visible = this._destinationAnchor !== null;
      this._returnChevronMesh.visible = false;
      this._returnBeaconGroup.visible = false;
    } else if (dir === "backward") {
      this._chevronMesh.visible = false;
      this._beaconGroup.visible = false;
      this._returnChevronMesh.visible = this._returnActiveCount > 0;
      this._returnBeaconGroup.visible = this._returnDestinationAnchor !== null;
    } else {
      // both
      this._chevronMesh.visible = this._activeCount > 0;
      this._beaconGroup.visible = this._destinationAnchor !== null;
      this._returnChevronMesh.visible = this._returnActiveCount > 0;
      this._returnBeaconGroup.visible = this._returnDestinationAnchor !== null;
    }
  }

  /**
   * Sets route points and destination anchor for forward or backward direction.
   * Rebuilds chevrons using per-segment dense spacing (0effa97 style).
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
      this._returnActiveCount = this._buildChevrons(path, true /* isReturn */);
      this._returnLastProjectedProgressM = -999;
    } else {
      this._pathPoints = path;
      this._destinationAnchor = anchor;
      this._beaconGroup.position.set(anchor.x, 0, anchor.z);
      this._beaconGroup.visible = true;
      this._activeCount = this._buildChevrons(path, false /* isReturn */);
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
      this._beaconGroup.visible = false;
      this._beaconGroup.scale.set(1, 1, 1);
      this._lastProjectedProgressM = -999;
    }

    if (direction === "backward" || direction === undefined) {
      this._returnPathPoints = [];
      this._returnDestinationAnchor = null;
      this._returnActiveCount = 0;
      this._returnChevronMesh.count = 0;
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
   * Lays out chevrons along path using per-segment dense spacing (0effa97 style).
   * - Chevrons spread evenly per segment: Math.max(1, floor(segLen / 0.20))
   * - No beacon skip zone (chains run directly to anchor)
   * - Forward y = 0.030, return y = 0.032
   * - Both routes use the shared centreline (no lane offsets)
   */
  private _buildChevrons(
    path: NavGridPoint[],
    isReturn: boolean
  ): number {
    const mesh = isReturn ? this._returnChevronMesh : this._chevronMesh;
    const color = isReturn ? this._returnBaseColor : this._baseColor;
    const distBuffer = isReturn ? this._returnInstanceDistAlongPath : this._instanceDistAlongPath;
    const floorY = isReturn ? 0.032 : 0.030;

    let instanceIdx = 0;
    let arcLen = 0;

    for (let seg = 0; seg < path.length - 1; seg++) {
      const p1 = path[seg];
      const p2 = path[seg + 1];
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1e-4) continue;

      const dirX = dx / segLen;
      const dirZ = dz / segLen;

      // Yaw: tip of chevron points along travel direction
      const yaw = Math.atan2(-dirX, -dirZ);

      // Per-segment count (0effa97 style)
      const count = Math.max(1, Math.floor(segLen / CHEVRON_SPACING_M));
      const step = segLen / count;

      for (let k = 0; k < count; k++) {
        if (instanceIdx >= MAX_CHEVRON_INSTANCES) break;

        const t = (k + 0.5) * step / segLen;
        const cx = p1.x + t * dx;
        const cz = p1.z + t * dz;
        const distAlong = arcLen + (k + 0.5) * step;

        this._dummy.position.set(cx, floorY, cz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.scale.set(1, 1, 1);
        this._dummy.updateMatrix();

        mesh.setMatrixAt(instanceIdx, this._dummy.matrix);
        mesh.setColorAt(instanceIdx, color);
        distBuffer[instanceIdx] = distAlong;
        instanceIdx++;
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
   * - Beacon constant world-space scale (no proximity fade) — grows on screen as user approaches
   * - Fades chevrons beyond 12 m from player's progress along the route
   * - ZERO heap allocation per frame.
   */
  update(
    playerProgressM: number,
    nowMs: number,
    returnProgressM?: number,
    _cameraPos?: { x: number; y: number; z: number }
  ): void {
    const spinAngle = (nowMs * 0.001) % (Math.PI * 2);
    const pulse = 0.45 + 0.15 * Math.sin(nowMs * 0.004);

    // 1. Forward route update
    if (this._activeCount > 0) {
      this._beaconCylinder.rotation.y = spinAngle;
      this._beaconCore.rotation.y = -spinAngle * 1.5;

      // No proximity fade: constant scale (grows in screen space as user approaches)
      this._beaconGroup.scale.set(1, 1, 1);
      this._beaconMaterial.opacity = pulse;
      this._beaconCoreMaterial.opacity = 0.85;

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

      // No proximity fade: constant scale
      this._returnBeaconGroup.scale.set(1, 1, 1);
      this._returnBeaconMaterial.opacity = pulse;
      this._returnBeaconCoreMaterial.opacity = 0.85;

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
   * Chevrons ahead (0..12 m): full base colour.
   * Chevrons beyond 12 m: fade to dim colour.
   * Chevrons behind (< -1 m): very dim.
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
