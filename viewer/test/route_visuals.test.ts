/**
 * route_visuals.test.ts
 * Tests for Phase 15: Route visual polish in route_renderer.ts
 * - Thinner destination light beacon and distance-based fade within ~3m
 * - Opaque, unlit, larger chevrons with ~0.60 m spacing
 * - Continuous floor ribbon (~0.12 m wide) under chevrons
 * - Both routes rendering simultaneously in Both mode
 * - A/B material configuration (transparent vs opaque, depthTest on vs off)
 */

import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { RouteRenderer, FORWARD_CHEVRON_COLOR, BACKWARD_CHEVRON_COLOR } from "../src/ui/route_renderer";
import { NavGridPoint } from "../src/nav/navgrid";

describe("Phase 15: Route Visual Polish", () => {
  const samplePath: NavGridPoint[] = [
    { x: 1.0, z: 2.0 },
    { x: 1.0, z: 5.0 },
    { x: 4.0, z: 5.0 },
  ];
  const sampleAnchor: NavGridPoint = { x: 4.0, z: 5.0 };

  it("1. Initializes with unlit, opaque chevrons and floor ribbons", () => {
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

    // Continuous floor ribbons should be unlit and opaque
    expect(rr.ribbonMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.ribbonMaterial.transparent).toBe(false);
    expect(rr.ribbonMaterial.opacity).toBe(1.0);
    expect(rr.ribbonMaterial.depthTest).toBe(false);
    expect(rr.ribbonMaterial.color.getHex()).toBe(FORWARD_CHEVRON_COLOR);

    expect(rr.returnRibbonMaterial).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(rr.returnRibbonMaterial.color.getHex()).toBe(BACKWARD_CHEVRON_COLOR);
  });

  it("2. Builds continuous floor ribbon (~0.12 m wide) on setRoute", () => {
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
    expect(width).toBeCloseTo(0.12, 2);
  });

  it("3. Lays out chevrons with ~0.60 m spacing", () => {
    const rr = new RouteRenderer();
    // Straight 6.0 m segment along Z
    const straightPath: NavGridPoint[] = [
      { x: 0, z: 0 },
      { x: 0, z: 6.0 },
    ];
    rr.setRoute(straightPath, { x: 0, z: 6.0 }, "forward");

    // 6.0 m / 0.60 m = 10 chevrons
    const chevronMesh = (rr as any)._chevronMesh as THREE.InstancedMesh;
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

    // Default: opaque, depthTest false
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
});
