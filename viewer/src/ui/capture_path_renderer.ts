/**
 * capture_path_renderer.ts
 * Renders the capture path reusing RouteRenderer:
 *   - Lettered waypoint markers (A, B, C, D) via THREE.Sprite
 *   - Direction-aware chevrons & ribbon via RouteRenderer (cyan forward, amber reverse)
 *   - Supports "forward" | "backward" | "both" display modes
 */

import * as THREE from "three";
import { NavGridPoint } from "../nav/navgrid";
import { CapturePathWaypoint, CapturePathViewMode } from "../nav/capture_path";
import { RouteRenderer } from "./route_renderer";
import { RouteDirection } from "../nav/route_state";

const MARKER_SPRITE_SCALE = 0.35;
const MARKER_HEIGHT_M = 0.75;

function makeWaypointSprite(label: string, color: string): THREE.Sprite {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;

  if (ctx) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "white";
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.fillStyle = "white";
    ctx.font = `bold ${Math.round(size * 0.44)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, size / 2, size / 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    depthTest: false,
    transparent: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 9995;
  sprite.scale.set(MARKER_SPRITE_SCALE, MARKER_SPRITE_SCALE, 1);
  return sprite;
}

export class CapturePathRenderer {
  readonly group: THREE.Group;

  private _waypointSprites: THREE.Sprite[] = [];
  private readonly _routeRenderer: RouteRenderer;

  constructor(routeRenderer: RouteRenderer) {
    this.group = new THREE.Group();
    this.group.name = "capture_path_renderer_group";
    this._routeRenderer = routeRenderer;
  }

  /**
   * Populates forward and/or reverse paths in RouteRenderer, sets visibility mode
   * ("forward" | "backward" | "both"), and displays lettered waypoint markers (A, B, C, D).
   */
  setCaptureRoutes(
    fwdPath: NavGridPoint[] | null,
    revPath: NavGridPoint[] | null,
    waypoints: CapturePathWaypoint[],
    viewMode: CapturePathViewMode
  ): void {
    this._clearSprites();

    if (fwdPath && fwdPath.length >= 2) {
      this._routeRenderer.setRoute(fwdPath, fwdPath[fwdPath.length - 1], "forward");
    } else {
      this._routeRenderer.clear("forward");
    }

    if (revPath && revPath.length >= 2) {
      this._routeRenderer.setRoute(revPath, revPath[revPath.length - 1], "backward");
    } else {
      this._routeRenderer.clear("backward");
    }

    this._routeRenderer.setVisibleDirection(viewMode);

    const markerColor = viewMode === "backward" ? "#FFB000" : "#00e5ff";
    for (const wp of waypoints) {
      const sprite = makeWaypointSprite(wp.label, markerColor);
      sprite.position.set(wp.x, MARKER_HEIGHT_M, wp.z);
      this.group.add(sprite);
      this._waypointSprites.push(sprite);
    }
  }

  setVisibleDirection(viewMode: CapturePathViewMode): void {
    this._routeRenderer.setVisibleDirection(viewMode);
  }

  clearDirection(direction: RouteDirection): void {
    this._routeRenderer.clear(direction);
  }

  clearAll(): void {
    this._clearSprites();
    this._routeRenderer.clear();
  }

  private _clearSprites(): void {
    for (const sp of this._waypointSprites) {
      this.group.remove(sp);
      (sp.material as THREE.SpriteMaterial).map?.dispose();
      sp.material.dispose();
    }
    this._waypointSprites = [];
  }

  dispose(): void {
    this.clearAll();
  }
}
