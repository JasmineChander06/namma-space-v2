/**
 * route_visuals.test.ts
 * Tests for Phase 15c: Restored 0effa97 (Phase 14b) route visuals in route_renderer.ts
 * - Wide destination light beacon (outer 0.08..0.16, inner 0.025..0.04), no proximity fade
 * - Transparent, unlit chevrons (opacity 0.90), 0.20 m per-segment spacing
 * - No ribbon, no lane offsets in Both mode (shared centreline)
 * - Both routes rendering simultaneously in Both mode
 * - Forward y = 0.030, return y = 0.032, both renderOrder 9999
 * - Beacon constant world-space scale (grows in screen space as user approaches)
 * - Arrow orientation points along travel direction (backward arrows point opposite)
 * - 12–16 m distance fade on chevrons
 */

import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { RouteRenderer, FORWARD_CHEVRON_COLOR, BACKWARD_CHEVRON_COLOR } from "../src/ui/route_renderer";
import { NavGridPoint } from "../src/nav/navgrid";

describe("Phase 15c: Restored 0effa97 Route Visuals", () => {
  const samplePath: NavGridPoint[] = [
    { x: 1.0, z: 2.0 },
    { x: 1.0, z: 5.0 },
    { x: 4.0, z: 5.0 },
  ];
  const sampleAnchor: NavGridPoint = { x: 4.0, z: 5.0 };

  it("1. Initializes with transparent chevrons (opacity 0.90), depthTest false", () => {
    const rr = new RouteRenderer();

    // Chevrons should be unlit (MeshBasicMaterial) and transparent 0.90
    expect(rr.chevronMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.chevronMaterial.transparent).toBe(true);
    expect(rr.chevronMaterial.opacity).toBeCloseTo(0.90, 2);
    expect(rr.chevronMaterial.depthTest).toBe(false);

    // Return chevrons same
    expect(rr.returnChevronMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.returnChevronMaterial.transparent).toBe(true);
    expect(rr.returnChevronMaterial.opacity).toBeCloseTo(0.90, 2);
    expect(rr.returnChevronMaterial.depthTest).toBe(false);

    // Colours
    expect(FORWARD_CHEVRON_COLOR).toBe(0x00e5ff);
    expect(BACKWARD_CHEVRON_COLOR).toBe(0xffb000);
  });

  it("2. No ribbon (isRibbonVisible and isReturnRibbonVisible always false)", () => {
    const rr = new RouteRenderer();
    rr.setRoute(samplePath, sampleAnchor, "forward");
    rr.setRoute(
      [{ x: 4.0, z: 5.0 }, { x: 1.0, z: 2.0 }],
      { x: 1.0, z: 2.0 },
      "backward"
    );

    // No ribbon in Phase 15c
    expect(rr.isRibbonVisible).toBe(false);
    expect(rr.isReturnRibbonVisible).toBe(false);

    rr.setVisibleDirection("both");
    expect(rr.isRibbonVisible).toBe(false);
    expect(rr.isReturnRibbonVisible).toBe(false);
  });

  it("3. Lays out chevrons with 0.20 m per-segment spacing", () => {
    const rr = new RouteRenderer();
    // Straight 1.0 m segment -> floor(1.0 / 0.20) = 5 chevrons
    const straightPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 1.0 },
    ];
    rr.setRoute(straightPath, { x: 0, z: 2.0 }, "forward");
    const chevronMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    expect(chevronMesh.count).toBe(5);
  });

  it("3b. No beacon skip zone — chevrons run all the way to anchor", () => {
    const rr = new RouteRenderer();
    // 1.0 m path, anchor at z=1.0 (end of path), no skip zone -> 5 chevrons
    const path: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 1.0 },
    ];
    rr.setRoute(path, { x: 0, z: 1.0 }, "forward");
    const chevronMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    // Phase 15c: no skip zone, all 5 chevrons are placed
    expect(chevronMesh.count).toBe(5);
  });

  it("4. Renders forward and return chevrons simultaneously in Both mode (centreline, no offsets)", () => {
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

    // Set Backward mode
    rr.setVisibleDirection("backward");
    expect(rr.isForwardVisible).toBe(false);
    expect(rr.isReturnVisible).toBe(true);

    // Set Forward mode
    rr.setVisibleDirection("forward");
    expect(rr.isForwardVisible).toBe(true);
    expect(rr.isReturnVisible).toBe(false);
  });

  it("5. Beacon is constant scale (no proximity fade) — grows in screen space as user approaches", () => {
    const rr = new RouteRenderer();
    const anchor: NavGridPoint = { x: 10.0, z: 10.0 };
    rr.setRoute(samplePath, anchor, "forward");

    const beaconGroup = (rr as any)._beaconGroup as THREE.Group;
    const beaconMat = (rr as any)._beaconMaterial as THREE.MeshBasicMaterial;

    // Far away (5 m from beacon)
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 5.0 });
    expect(beaconGroup.scale.x).toBeCloseTo(1.0, 3);
    expect(beaconGroup.scale.y).toBeCloseTo(1.0, 3);
    expect(beaconGroup.scale.z).toBeCloseTo(1.0, 3);

    // Near (1.5 m from beacon) — still scale 1.0
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 8.5 });
    expect(beaconGroup.scale.x).toBeCloseTo(1.0, 3);
    expect(beaconGroup.scale.y).toBeCloseTo(1.0, 3);
    expect(beaconGroup.scale.z).toBeCloseTo(1.0, 3);

    // Very close (0.3 m from beacon) — still scale 1.0
    rr.update(0, 1000, undefined, { x: 10.0, y: 1.45, z: 9.7 });
    expect(beaconGroup.scale.x).toBeCloseTo(1.0, 3);
    expect(beaconGroup.scale.y).toBeCloseTo(1.0, 3);

    // Opacity is a breathing pulse (0.30..0.60), always above 0
    expect(beaconMat.opacity).toBeGreaterThan(0.0);
    expect(beaconMat.opacity).toBeLessThanOrEqual(0.65);
  });

  it("6. Return beacon also has constant scale (no proximity fade)", () => {
    const rr = new RouteRenderer();
    const returnAnchor: NavGridPoint = { x: 2.0, z: 3.0 };
    rr.setRoute(samplePath, returnAnchor, "backward");

    const returnBeaconGroup = (rr as any)._returnBeaconGroup as THREE.Group;

    // Far away
    rr.update(0, 1000, 0, { x: 2.0, y: 1.45, z: 7.0 });
    expect(returnBeaconGroup.scale.x).toBeCloseTo(1.0, 3);

    // Within 3 m — still scale 1.0
    rr.update(0, 1000, 0, { x: 2.0, y: 1.45, z: 4.5 });
    expect(returnBeaconGroup.scale.x).toBeCloseTo(1.0, 3);
  });

  it("7. setMaterialConfig switches transparent and depthTest (ribbon opts are accepted silently)", () => {
    const rr = new RouteRenderer();

    // Default: transparent true, opacity 0.90
    expect(rr.chevronMaterial.transparent).toBe(true);
    expect(rr.chevronMaterial.depthTest).toBe(false);

    // Switch to transparent: false (bench mode)
    rr.setMaterialConfig({ transparent: false });
    expect(rr.chevronMaterial.transparent).toBe(false);
    expect(rr.returnChevronMaterial.transparent).toBe(false);

    // Switch back to transparent: true
    rr.setMaterialConfig({ transparent: true });
    expect(rr.chevronMaterial.transparent).toBe(true);
    expect(rr.chevronMaterial.opacity).toBeCloseTo(0.90, 2);

    // ribbonDepthTest is a no-op (no ribbon), must not throw
    expect(() => rr.setMaterialConfig({ ribbonDepthTest: true })).not.toThrow();
    expect(() => rr.setMaterialConfig({ ribbonDepthTest: false })).not.toThrow();
  });

  it("8. Arrow orientation points along direction of travel (backward arrows point opposite)", () => {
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

  it("9. Floor heights: forward y=0.030, return y=0.032; both renderOrder 9999", () => {
    const rr = new RouteRenderer();
    const fwdPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 2.0 },
    ];
    const retPath: NavGridPoint[] = [
      { x: 0, z: 2.0 },
      { x: 0, z: 0 },
    ];

    rr.setRoute(fwdPath, { x: 0, z: 3.0 }, "forward");
    rr.setRoute(retPath, { x: 0, z: -1.0 }, "backward");

    const fwdMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
    const retMesh = (rr as any)._returnChevronMesh as THREE.InstancedMesh;

    expect(fwdMesh.count).toBeGreaterThan(0);
    expect(retMesh.count).toBeGreaterThan(0);

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const sc = new THREE.Vector3();

    fwdMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, sc);
    expect(pos.y).toBeCloseTo(0.030, 3);

    retMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, sc);
    expect(pos.y).toBeCloseTo(0.032, 3);

    // Both renderOrder 9999
    expect(fwdMesh.renderOrder).toBe(9999);
    expect(retMesh.renderOrder).toBe(9999);
  });

  it("10. Both mode: forward and return chevrons both on shared centreline (no lane offset)", () => {
    const rr = new RouteRenderer();
    // Straight path along +Z
    const fwdPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 4.0 },
    ];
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

    // Both on centreline (x ≈ 0), no 0.08 m offset
    expect(Math.abs(posFwd.x)).toBeCloseTo(0.0, 2);
    expect(Math.abs(posRet.x)).toBeCloseTo(0.0, 2);

    // X distance between lanes is ~0 (same centreline, not 0.16 m)
    expect(Math.abs(posFwd.x - posRet.x)).toBeLessThan(0.01);
  });

  it("11. setOccupancy is a no-op and does not throw", () => {
    const rr = new RouteRenderer();
    // Should accept and silently ignore occupancy grid
    expect(() => rr.setOccupancy(null)).not.toThrow();
    expect(() =>
      rr.setOccupancy({
        width: 10,
        height: 10,
        cell_size: 0.05,
        origin: [0, 0],
        data: new Uint8Array(100),
      })
    ).not.toThrow();
  });

  it("12. Beacon dimensions: outer CylinderGeometry(0.08, 0.16), inner (0.025, 0.04)", () => {
    const rr = new RouteRenderer();
    const beaconCylinder = (rr as any)._beaconCylinder as THREE.Mesh;
    const beaconCore = (rr as any)._beaconCore as THREE.Mesh;

    // Check outer beacon geometry parameters
    const outerGeo = beaconCylinder.geometry as THREE.CylinderGeometry;
    expect(outerGeo.parameters.radiusTop).toBeCloseTo(0.08, 3);
    expect(outerGeo.parameters.radiusBottom).toBeCloseTo(0.16, 3);
    expect(outerGeo.parameters.height).toBeCloseTo(2.8, 3);

    // Check inner core geometry parameters
    const coreGeo = beaconCore.geometry as THREE.CylinderGeometry;
    expect(coreGeo.parameters.radiusTop).toBeCloseTo(0.025, 3);
    expect(coreGeo.parameters.radiusBottom).toBeCloseTo(0.04, 3);
  });

  it("13. Return beacon dimensions match forward beacon (0.08..0.16 outer, 0.025..0.04 inner)", () => {
    const rr = new RouteRenderer();
    const retCylinder = (rr as any)._returnBeaconCylinder as THREE.Mesh;
    const retCore = (rr as any)._returnBeaconCore as THREE.Mesh;

    const outerGeo = retCylinder.geometry as THREE.CylinderGeometry;
    expect(outerGeo.parameters.radiusTop).toBeCloseTo(0.08, 3);
    expect(outerGeo.parameters.radiusBottom).toBeCloseTo(0.16, 3);

    const coreGeo = retCore.geometry as THREE.CylinderGeometry;
    expect(coreGeo.parameters.radiusTop).toBeCloseTo(0.025, 3);
    expect(coreGeo.parameters.radiusBottom).toBeCloseTo(0.04, 3);
  });
});
