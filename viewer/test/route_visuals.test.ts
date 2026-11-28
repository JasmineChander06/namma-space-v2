/**
 * route_visuals.test.ts
 * Tests for Phase 15 & 15b: Route visual polish in route_renderer.ts
 * - Thinner destination light beacon and distance-based fade within ~3m
 * - Opaque, unlit chevrons with ~0.60 m arc-length spacing
 * - Thin faint centre line (~0.04 m wide, 35% opacity) under chevrons
 * - Both routes rendering simultaneously in Both mode in two lanes 0.16 m apart
 * - 1 cm height difference and different renderOrder to prevent z-fighting
 * - Lane offset clamped to free cells via isCircleBlocked
 * - Arrow orientation points along travel direction (backward arrows point opposite)
 * - Skipping chevrons within 0.5 m of destination beacon
 * - A/B material configuration (transparent vs opaque, depthTest on vs off)
 */

import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { RouteRenderer, FORWARD_CHEVRON_COLOR, BACKWARD_CHEVRON_COLOR } from "../src/ui/route_renderer";
import { NavGridPoint } from "../src/nav/navgrid";
import { OccupancyGrid, isPointBlocked } from "../src/collision";

describe("Phase 15b: Route Visual Polish", () => {
  const samplePath: NavGridPoint[] = [
    { x: 1.0, z: 2.0 },
    { x: 1.0, z: 5.0 },
    { x: 4.0, z: 5.0 },
  ];
  const sampleAnchor: NavGridPoint = { x: 4.0, z: 5.0 };

  it("1. Initializes with unlit, opaque chevrons and thin faint centre lines", () => {
    const rr = new RouteRenderer();

    // Chevrons should be unlit (MeshBasicMaterial) and opaque
    expect(rr.chevronMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.chevronMaterial.transparent).toBe(false);
    expect(rr.chevronMaterial.opacity).toBe(1.0);
    expect(rr.chevronMaterial.depthTest).toBe(false);

    // Return chevrons should be unlit and opaque
    expect(rr.returnChevronMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.returnChevronMaterial.transparent).toBe(false);
    expect(rr.returnChevronMaterial.opacity).toBe(1.0);

    // Thin faint centre lines should be unlit and ~35% opacity
    expect(rr.ribbonMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.ribbonMaterial.transparent).toBe(true);
    expect(rr.ribbonMaterial.opacity).toBeCloseTo(0.35, 2);
    expect(rr.ribbonMaterial.depthTest).toBe(false);
    expect(rr.ribbonMaterial.color.getHex()).toBe(FORWARD_CHEVRON_COLOR);
    expect(FORWARD_CHEVRON_COLOR).toBe(0x22d3ee);

    expect(rr.returnRibbonMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.returnRibbonMaterial.transparent).toBe(true);
    expect(rr.returnRibbonMaterial.opacity).toBeCloseTo(0.35, 2);
    expect(rr.returnRibbonMaterial.color.getHex()).toBe(BACKWARD_CHEVRON_COLOR);
    expect(BACKWARD_CHEVRON_COLOR).toBe(0xffb000);
  });

  it("2. Builds thin continuous floor centre line (~0.04 m wide) on setRoute", () => {
    const rr = new RouteRenderer();
    rr.setRoute(samplePath, sampleAnchor, "forward");

    expect(rr.isForwardVisible).toBe(true);
    expect(rr.isRibbonVisible).toBe(true);

    // Inspect ribbon mesh geometry
    const ribbonMesh = (rr as any)._ribbonMesh as THREE.Mesh;
    const geo = ribbonMesh.geometry as THREE.BufferGeometry;
    const posAttr = geo.getAttribute("position");
    expect(posAttr).toBeDefined();

    // 3 path points -> 6 vertices (left and right for each path point)
    expect(posAttr.count).toBe(6);

    // Check vertex heights: forward ribbon at floorY ~0.024
    for (let i = 0; i < posAttr.count; i++) {
      expect(posAttr.getY(i)).toBeCloseTo(0.024, 3);
    }

    // Check width at first path point (x = 1.0, z = 2.0; direction is along +Z, normal is along -X / +X)
    const leftX = posAttr.getX(0);
    const rightX = posAttr.getX(1);
    const width = Math.abs(leftX - rightX);
    expect(width).toBeCloseTo(0.04, 2);
  });

  it("3. Lays out chevrons with ~0.60 m arc-length spacing and destination skip zone", () => {
    const rr = new RouteRenderer();
    // Straight 6.0 m segment along Z
    const straightPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 6.0 },
    ];
    // With destination anchor at (0, 6.0), the 10th chevron at 6.0 m is within 0.5 m of the beacon -> skipped (9 chevrons)
    rr.setRoute(straightPath, { x: 0, z: 6.0 }, "forward");
    const chevronMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    expect(chevronMesh.count).toBe(9);

    // If destination anchor is beyond 0.5 m from 6.0 m (e.g. at z = 7.0), all 10 chevrons are placed
    rr.setRoute(straightPath, { x: 0, z: 7.0 }, "forward");
    expect(chevronMesh.count).toBe(10);
  });

  it("4. Renders both ribbons and chevrons simultaneously in Both mode", () => {
    const rr = new RouteRenderer();
    rr.setRoute(samplePath, sampleAnchor, "forward");
    rr.setRoute(
      [
        { x: 4.0, z: 5.0 },
        { x: 1.0, z: 2.0 },
      ],
      { x: 1.0, z: 2.0 },
      "backward"
    );

    // Set Both mode
    rr.setVisibleDirection("both");
    expect(rr.isForwardVisible).toBe(true);
    expect(rr.isReturnVisible).toBe(true);
    expect(rr.isRibbonVisible).toBe(true);
    expect(rr.isReturnRibbonVisible).toBe(true);

    // Set Backward mode
    rr.setVisibleDirection("backward");
    expect(rr.isForwardVisible).toBe(false);
    expect(rr.isReturnVisible).toBe(true);
    expect(rr.isRibbonVisible).toBe(false);
    expect(rr.isReturnRibbonVisible).toBe(true);

    // Set Forward mode
    rr.setVisibleDirection("forward");
    expect(rr.isForwardVisible).toBe(true);
    expect(rr.isReturnVisible).toBe(false);
    expect(rr.isRibbonVisible).toBe(true);
    expect(rr.isReturnRibbonVisible).toBe(false);
  });

  it("5. Destination beacon fades scale and opacity when camera is within 3 m", () => {
    const rr = new RouteRenderer();
    const anchor: NavGridPoint = { x: 10.0, z: 10.0 };
    rr.setRoute(samplePath, anchor, "forward");

    const beaconGroup = (rr as any)._beaconGroup as THREE.Group;
    const beaconMat = (rr as any)._beaconMaterial as THREE.MeshBasicMaterial;

    // 1. Far away (camera at distance 5 m from beacon)
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 5.0 });
    expect(beaconGroup.scale.x).toBeCloseTo(1.0, 2);
    expect(beaconGroup.scale.y).toBeCloseTo(1.0, 2);
    expect(beaconGroup.scale.z).toBeCloseTo(1.0, 2);
    const fullOpacity = beaconMat.opacity;
    expect(fullOpacity).toBeGreaterThan(0.3);

    // 2. Near (camera at distance 1.5 m from beacon -> 50% fade)
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 8.5 });
    expect(beaconGroup.scale.x).toBeCloseTo(0.5, 2);
    expect(beaconGroup.scale.y).toBeCloseTo(0.5, 2);
    expect(beaconMat.opacity).toBeCloseTo(fullOpacity * 0.5, 2);

    // 3. Very close (camera at distance 0.3 m from beacon -> 10% fade)
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 9.7 });
    expect(beaconGroup.scale.x).toBeCloseTo(0.1, 2);
    expect(beaconMat.opacity).toBeCloseTo(fullOpacity * 0.1, 2);
  });

  it("6. Return beacon also fades scale and opacity within 3 m", () => {
    const rr = new RouteRenderer();
    const returnAnchor: NavGridPoint = { x: 2.0, z: 3.0 };
    rr.setRoute(samplePath, returnAnchor, "backward");

    const returnBeaconGroup = (rr as any)._returnBeaconGroup as THREE.Group;
    const returnBeaconMat = (rr as any)._returnBeaconMaterial as THREE.MeshBasicMaterial;

    // Far away (4 m from return anchor)
    rr.update(0, 1000, 0, { x: 2.0, y: 1.45, z: 7.0 });
    expect(returnBeaconGroup.scale.x).toBeCloseTo(1.0, 2);
    const basePulse = returnBeaconMat.opacity;

    // Within 3m (1.5 m from return anchor -> 50% fade)
    rr.update(0, 1000, 0, { x: 2.0, y: 1.45, z: 4.5 });
    expect(returnBeaconGroup.scale.x).toBeCloseTo(0.5, 2);
    expect(returnBeaconMat.opacity).toBeCloseTo(basePulse * 0.5, 2);
  });

  it("7. setMaterialConfig dynamically switches transparent and depthTest for A/B testing", () => {
    const rr = new RouteRenderer();

    // Default: chevrons opaque, ribbon faint transparent
    expect(rr.chevronMaterial.transparent).toBe(false);
    expect(rr.ribbonMaterial.depthTest).toBe(false);

    // Switch to transparent: true
    rr.setMaterialConfig({ transparent: true });
    expect(rr.chevronMaterial.transparent).toBe(true);
    expect(rr.ribbonMaterial.transparent).toBe(true);

    // Switch to transparent: false
    rr.setMaterialConfig({ transparent: false });
    expect(rr.chevronMaterial.transparent).toBe(false);
    expect(rr.ribbonMaterial.transparent).toBe(false);

    // Switch ribbon depthTest: true
    rr.setMaterialConfig({ ribbonDepthTest: true });
    expect(rr.ribbonMaterial.depthTest).toBe(true);
    expect(rr.returnRibbonMaterial.depthTest).toBe(true);

    // Switch ribbon depthTest: false
    rr.setMaterialConfig({ ribbonDepthTest: false });
    expect(rr.ribbonMaterial.depthTest).toBe(false);
    expect(rr.returnRibbonMaterial.depthTest).toBe(false);
  });

  it("8. Arrow orientation points along direction of travel per direction (backward points opposite)", () => {
    const rr = new RouteRenderer();
    // Forward path along +Z
    const forwardPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 4.0 },
    ];
    // Return path along -Z (opposite direction of travel)
    const returnPath: NavGridPoint[] = [
      { x: 0, z: 4.0 },
      { x: 0, z: 0 },
    ];

    rr.setRoute(forwardPath, { x: 0, z: 5.0 }, "forward");
    rr.setRoute(returnPath, { x: 0, z: -1.0 }, "backward");

    const fwdMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    const retMesh = (rr as any)._returnChevronMesh as THREE.InstancedMesh;

    expect(fwdMesh.count).toBeGreaterThan(0);
    expect(retMesh.count).toBeGreaterThan(0);

    const matFwd = new THREE.Matrix4();
    const matRet = new THREE.Matrix4();
    const posFwd = new THREE.Vector3();
    const posRet = new THREE.Vector3();
    const quatFwd = new THREE.Quaternion();
    const quatRet = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    fwdMesh.getMatrixAt(0, matFwd);
    retMesh.getMatrixAt(0, matRet);

    matFwd.decompose(posFwd, quatFwd, scale);
    matRet.decompose(posRet, quatRet, scale);

    // Forward heading along +Z: transform local heading (0, 0, -1) by quatFwd
    const headingFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(quatFwd);
    const headingRet = new THREE.Vector3(0, 0, -1).applyQuaternion(quatRet);

    // Forward traveling +Z: heading vector points along +Z (z ≈ 1)
    expect(headingFwd.z).toBeCloseTo(1.0, 2);
    expect(Math.abs(headingFwd.x)).toBeCloseTo(0, 2);

    // Return traveling -Z: heading vector points along -Z (z ≈ -1)
    expect(headingRet.z).toBeCloseTo(-1.0, 2);
    expect(Math.abs(headingRet.x)).toBeCloseTo(0, 2);

    // They point in opposite directions
    expect(headingFwd.dot(headingRet)).toBeCloseTo(-1.0, 2);
  });

  it("9. Spaces chevrons strictly by arc length without bunching at sharp corners", () => {
    const rr = new RouteRenderer();
    // Segment 1: 0.3 m along +Z, Segment 2: 0.9 m along +X (total 1.2 m, corner at (0, 0.3))
    const cornerPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 0.3 },
      { x: 0.9, z: 0.3 },
    ];
    // Anchor far away so no skip near end
    rr.setRoute(cornerPath, { x: 2.0, z: 0.3 }, "forward");

    const fwdMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    // Total 1.2 m at 0.6 m spacing -> exactly 2 chevrons (at arc length 0.6 m and 1.2 m)
    expect(fwdMesh.count).toBe(2);

    const mat0 = new THREE.Matrix4();
    const mat1 = new THREE.Matrix4();
    const pos0 = new THREE.Vector3();
    const pos1 = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    fwdMesh.getMatrixAt(0, mat0);
    fwdMesh.getMatrixAt(1, mat1);
    mat0.decompose(pos0, quat, scale);
    mat1.decompose(pos1, quat, scale);

    // First chevron at arc length 0.6 m:
    // 0.3 m is on segment 1, remaining 0.3 m is along +X on segment 2 -> pos0 = (0.3, 0.030, 0.3)
    expect(pos0.x).toBeCloseTo(0.3, 2);
    expect(pos0.z).toBeCloseTo(0.3, 2);

    // Second chevron at arc length 1.2 m -> end of segment 2: pos1 = (0.9, 0.030, 0.3)
    expect(pos1.x).toBeCloseTo(0.9, 2);
    expect(pos1.z).toBeCloseTo(0.3, 2);
  });

  it("10. Both mode renders forward and return chevrons in two lanes 0.16 m apart with 1 cm height difference", () => {
    const rr = new RouteRenderer();
    // Forward along +Z from (0, 0) to (0, 4.0)
    const fwdPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 4.0 },
    ];
    // Return along -Z from (0, 4.0) to (0, 0)
    const retPath: NavGridPoint[] = [
      { x: 0, z: 4.0 },
      { x: 0, z: 0 },
    ];

    rr.setVisibleDirection("both");
    rr.setRoute(fwdPath, { x: 0, z: 5.0 }, "forward");
    rr.setRoute(retPath, { x: 0, z: -1.0 }, "backward");

    const fwdMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    const retMesh = (rr as any)._returnChevronMesh as THREE.InstancedMesh;

    expect(fwdMesh.count).toBeGreaterThan(0);
    expect(retMesh.count).toBeGreaterThan(0);

    const matFwd = new THREE.Matrix4();
    const matRet = new THREE.Matrix4();
    const posFwd = new THREE.Vector3();
    const posRet = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    fwdMesh.getMatrixAt(0, matFwd);
    matFwd.decompose(posFwd, quat, scale);

    retMesh.getMatrixAt(0, matRet);
    matRet.decompose(posRet, quat, scale);

    // Height difference is exactly 1 cm (forward y = 0.030, return y = 0.040)
    expect(posFwd.y).toBeCloseTo(0.030, 3);
    expect(posRet.y).toBeCloseTo(0.040, 3);
    expect(posRet.y - posFwd.y).toBeCloseTo(0.010, 3);

    // RenderOrder differs to eliminate z-fighting
    expect(fwdMesh.renderOrder).toBe(9999);
    expect(retMesh.renderOrder).toBe(9998);

    // Lane offset: forward is -0.08 m (left), return is +0.08 m (right of shared centreline)
    // Distance between lanes along X is 0.16 m
    expect(Math.abs(posFwd.x - posRet.x)).toBeCloseTo(0.16, 2);
  });

  it("11. Verifies every arrow centre is free and lane offset shrinks if blocked", () => {
    const rr = new RouteRenderer();

    // Mock an occupancy grid large enough to contain the route points
    const mockGrid: OccupancyGrid = {
      width: 200,
      height: 200,
      cell_size: 0.05,
      origin: [-5.0, -5.0],
      data: new Uint8Array(200 * 200).fill(0), // 0 = free
    };

    // Mark cell around x = -0.08, z = 0.6 as occupied (1 in fallback)
    const cellCol = Math.floor((-0.08 - (-5.0)) / 0.05);
    const cellRow = Math.floor((0.6 - (-5.0)) / 0.05);
    mockGrid.data[cellRow * mockGrid.width + cellCol] = 1;

    rr.setOccupancy(mockGrid);
    rr.setVisibleDirection("both");

    const fwdPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 3.0 },
    ];
    rr.setRoute(fwdPath, { x: 0, z: 4.0 }, "forward");

    const fwdMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    // Verify first chevron at z = 0.6 shrank its offset from -0.08 toward 0
    fwdMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    expect(pos.z).toBeCloseTo(0.6, 2);
    // x shrank from -0.08 to centreline (0.0) because -0.08 was blocked
    expect(Math.abs(pos.x)).toBeLessThan(0.08);

    for (let i = 0; i < fwdMesh.count; i++) {
      fwdMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      // Every arrow centre must be in a free cell
      const blocked = isPointBlocked(mockGrid, pos.x, pos.z);
      expect(blocked).toBe(false);
    }
  });

  it("12. Skips chevrons within 0.5 m of destination beacon", () => {
    const rr = new RouteRenderer();
    const path: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 2.0 },
    ];
    // Destination anchor at (0, 2.0)
    // Chevrons would be at 0.6, 1.2, 1.8 m
    // At 1.8 m, distance to (0, 2.0) is 0.2 m < 0.5 m -> skipped!
    // So only chevrons at 0.6 and 1.2 are placed (count = 2)
    rr.setRoute(path, { x: 0, z: 2.0 }, "forward");
    const chevronMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    expect(chevronMesh.count).toBe(2);
  });
});
