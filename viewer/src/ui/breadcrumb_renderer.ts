/**
 * breadcrumb_renderer.ts
 * Visualizer for player breadcrumb trail ring buffer.
 * Pre-allocated geometry with zero heap allocations during the render loop.
 * Rendered as a dim dotted/dashed line, hidden by default.
 */

import * as THREE from "three";
import { BreadcrumbTrail, DEFAULT_BREADCRUMB_CAPACITY } from "../nav/route_state";

export class BreadcrumbRenderer {
  readonly line: THREE.Line;
  private readonly _geometry: THREE.BufferGeometry;
  private readonly _material: THREE.LineDashedMaterial;
  private readonly _positions: Float32Array;
  private readonly _posAttr: THREE.BufferAttribute;
  private readonly _capacity: number;
  private _visible = false;

  constructor(scene: THREE.Scene, capacity = DEFAULT_BREADCRUMB_CAPACITY) {
    this._capacity = Math.max(2, capacity);
    this._positions = new Float32Array(this._capacity * 3);

    this._geometry = new THREE.BufferGeometry();
    this._posAttr = new THREE.BufferAttribute(this._positions, 3);
    this._geometry.setAttribute("position", this._posAttr);
    this._geometry.setDrawRange(0, 0);

    this._material = new THREE.LineDashedMaterial({
      color: 0x94a3b8, // Dim slate
      opacity: 0.50,
      transparent: true,
      depthTest: false,
      dashSize: 0.15,
      gapSize: 0.15,
    });

    this.line = new THREE.Line(this._geometry, this._material);
    this.line.name = "breadcrumb_trail_line";
    this.line.renderOrder = 9990;
    this.line.frustumCulled = false;
    this.line.visible = false; // Hidden by default

    scene.add(this.line);
  }

  getVisible(): boolean {
    return this._visible;
  }

  setVisible(visible: boolean): void {
    this._visible = visible;
    this.line.visible = visible;
  }

  /**
   * Updates line geometry from BreadcrumbTrail ring buffer.
   * If not visible, does nothing (zero overhead).
   */
  update(trail: BreadcrumbTrail): void {
    if (!this._visible) return;

    const points = trail.getPoints();
    if (points.length < 2) {
      this._geometry.setDrawRange(0, 0);
      return;
    }

    const count = Math.min(points.length, this._capacity);
    for (let i = 0; i < count; i++) {
      const pt = points[i];
      const idx = i * 3;
      this._positions[idx] = pt.x;
      this._positions[idx + 1] = 0.02; // Just above floor
      this._positions[idx + 2] = pt.z;
    }

    this._posAttr.needsUpdate = true;
    this._geometry.setDrawRange(0, count);
    this.line.computeLineDistances();
  }

  dispose(): void {
    if (this.line.parent) {
      this.line.parent.remove(this.line);
    }
    this._geometry.dispose();
    this._material.dispose();
  }
}
