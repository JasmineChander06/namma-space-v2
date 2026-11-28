/**
 * backward_ui.test.ts
 * Tests for Phase 14: Direction chips, arrival prompt, return fallback,
 * dual-route metrics, tour route logic, and auto-walk route selection.
 */

import { describe, it, expect, vi, beforeAll } from "vitest";
import * as THREE from "three";
import * as fs from "fs";
import * as path from "path";

// Lightweight DOM mock for testing GuidanceHUD and NavigationController in node environment
const mockElements = new Map<string, MockElement>();

class MockElement {
  id: string = "";
  className: string = "";
  tagName: string = "DIV";
  textContent: string = "";
  style: Record<string, string> = {};
  classList = {
    _classes: new Set<string>(),
    add: (c: string) => this.classList._classes.add(c),
    remove: (c: string) => this.classList._classes.delete(c),
    toggle: (c: string, force?: boolean) => {
      const active = force !== undefined ? force : !this.classList._classes.has(c);
      if (active) this.classList._classes.add(c);
      else this.classList._classes.delete(c);
      return active;
    },
    contains: (c: string) => this.classList._classes.has(c),
  };
  children: MockElement[] = [];
  listeners: Record<string, Function[]> = {};

  addEventListener(event: string, fn: Function) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(fn);
  }

  removeEventListener(event: string, fn: Function) {
    if (this.listeners[event]) {
      this.listeners[event] = this.listeners[event].filter((f) => f !== fn);
    }
  }

  click() {
    this.listeners["click"]?.forEach((fn) => fn({ stopPropagation: () => {} }));
  }

  querySelector(sel: string): MockElement | null {
    const id = sel.startsWith("#") ? sel.slice(1) : sel;
    return mockElements.get(id) ?? null;
  }

  querySelectorAll(): MockElement[] {
    return [];
  }

  appendChild(child: any) {
    this.children.push(child);
    return child;
  }

  set innerHTML(html: string) {
    const matches = html.matchAll(/id="([^"]+)"/g);
    for (const match of matches) {
      const id = match[1];
      if (!mockElements.has(id)) {
        const el = new MockElement();
        el.id = id;
        mockElements.set(id, el);
      }
    }
  }
}

const doc = ((global as any).document = (global as any).document || {});
doc.createElement = (tag: string) => {
  const el = new MockElement();
  el.tagName = tag.toUpperCase();
  return el;
};
doc.body = new MockElement();
doc.getElementById = (id: string) => mockElements.get(id) ?? null;

const win = ((global as any).window = (global as any).window || {});
win.addEventListener = () => {};
win.removeEventListener = () => {};

import { GuidanceHUD } from "../src/ui/guidance_hud";
import { NavigationController } from "../src/ui/navigation_controller";
import { RouteRenderer } from "../src/ui/route_renderer";
import { NavGrid, NavGridPoint } from "../src/nav/navgrid";
import { planReturnRoute, tourRoute } from "../src/nav/return_route";
import { loadPOIs } from "../src/poi/loader";
import { OccupancyGrid } from "../src/collision";
import { POI } from "../src/poi/poi_types";

const occPath = path.resolve(__dirname, "../public/scene/occupancy.json");
const occData = JSON.parse(fs.readFileSync(occPath, "utf-8")) as OccupancyGrid;
const poiPath = path.resolve(__dirname, "../public/scene/poi.json");
const rawPoiData = JSON.parse(fs.readFileSync(poiPath, "utf-8"));

const SPAWN_COORDS: [number, number] = [1.771, 3.523];
const grid = new NavGrid(occData, SPAWN_COORDS);
const { pois } = loadPOIs(rawPoiData, grid);

describe("Phase 14: Backward Path UI and Control Logic", () => {
  // 1. Direction Chips State & UI
  describe("1. Direction Chips & Dual Metrics", () => {
    it("initializes with 'forward' chip active and switches correctly", () => {
      const onDirChange = vi.fn();
      const hud = new GuidanceHUD({ onDirectionChange: onDirChange });

      expect(hud.getDirectionChip()).toBe("forward");

      // Switch to backward
      hud.setDirectionChip("backward");
      expect(hud.getDirectionChip()).toBe("backward");

      // Switch to both
      hud.setDirectionChip("both");
      expect(hud.getDirectionChip()).toBe("both");

      // Switch back to forward
      hud.setDirectionChip("forward");
      expect(hud.getDirectionChip()).toBe("forward");
    });

    it("updates dual metrics in both mode", () => {
      const hud = new GuidanceHUD();
      hud.show();
      hud.setDirectionChip("both");

      hud.updateDualMetrics(10.5, 8, 11.2, 9);
      const fwdDistEl = document.getElementById("guidance-metric-fwd-dist");
      const retDistEl = document.getElementById("guidance-metric-ret-dist");

      expect(fwdDistEl?.textContent).toBe("10.5 m");
      expect(retDistEl?.textContent).toBe("11.2 m");
    });
  });

  // 2. Arrival Prompt Behavior
  describe("2. Arrival Prompt with Return & Clear", () => {
    it("displays arrival prompt with Return (Key K) and Clear (Key C)", () => {
      const onReturn = vi.fn();
      const onClear = vi.fn();
      const hud = new GuidanceHUD({ onReturnRoute: onReturn, onClearRoute: onClear });

      hud.showArrivalPrompt("bench");
      expect(hud.isVisible).toBe(true);

      const destNameEl = document.getElementById("guidance-dest-name");
      expect(destNameEl?.textContent).toBe("bench");

      const instructionEl = document.getElementById("guidance-instruction-text");
      expect(instructionEl?.textContent).toContain("Arrived at bench");

      // Trigger return button
      const btnReturn = document.getElementById("btn-guidance-return");
      btnReturn?.click();
      expect(onReturn).toHaveBeenCalledTimes(1);

      // Trigger clear button
      const btnClear = document.getElementById("btn-guidance-clear");
      btnClear?.click();
      expect(onClear).toHaveBeenCalledTimes(1);
    });
  });

  // 3. Return Fallback Chain
  describe("3. Return Route Fallback Chain", () => {
    it("falls back to spawn [1.771, 3.523] when origin is null or unreachable", () => {
      const startPos: NavGridPoint = { x: 0, z: 0 };
      const nullOrigin = null;
      const spawnPos: NavGridPoint = { x: 1.771, z: 3.523 };

      const res = planReturnRoute(grid, startPos, nullOrigin, spawnPos);
      expect("path" in res).toBe(true);
      if ("path" in res) {
        expect(res.usedFallback).toBe(true);
        expect(res.fallbackTarget).toBe("spawn");
        expect(res.path.length).toBeGreaterThan(1);
      }
    });

    it("falls back to door anchor when origin is unreachable and spawn is unreachable", () => {
      const startPos: NavGridPoint = { x: 0, z: 0 };
      const unreachableOrigin: NavGridPoint = { x: 9999, z: 9999 };
      const unreachableSpawn: NavGridPoint = { x: 9999, z: 9999 };
      const doorPOI = pois.find((p) => p.name === "door")!;
      expect(doorPOI).toBeDefined();

      const res = planReturnRoute(grid, startPos, unreachableOrigin, unreachableSpawn, doorPOI.anchor);
      expect("path" in res).toBe(true);
      if ("path" in res) {
        expect(res.usedFallback).toBe(true);
        expect(res.fallbackTarget).toBe("door");
      }
    });
  });

  // 4. Tour Route Chaining
  describe("4. Tour Route Logic", () => {
    it("chains A* between consecutive POIs in forward order", () => {
      const tourIds = ["bench", "study table", "door"];
      const res = tourRoute(grid, pois, tourIds, "forward");

      expect("path" in res).toBe(true);
      if ("path" in res) {
        expect(res.path.length).toBeGreaterThan(2);
        expect(res.lengthM).toBeGreaterThan(5.0);
        expect(res.computeMs).toBeGreaterThan(0);
      }
    });

    it("chains A* in reversed order when direction is backward", () => {
      const tourIds = ["bench", "study table", "door"];
      const fwdRes = tourRoute(grid, pois, tourIds, "forward");
      const bwdRes = tourRoute(grid, pois, tourIds, "backward");

      expect("path" in fwdRes && "path" in bwdRes).toBe(true);
      if ("path" in fwdRes && "path" in bwdRes) {
        // Forward start matches first POI, backward start matches last POI
        const bench = pois.find((p) => p.name === "bench")!;
        const door = pois.find((p) => p.name === "door")!;

        expect(fwdRes.path[0].x).toBeCloseTo(bench.anchor.x, 2);
        expect(bwdRes.path[0].x).toBeCloseTo(door.anchor.x, 2);

        // Path lengths should be symmetric within 10%
        const diffPct = Math.abs(fwdRes.lengthM - bwdRes.lengthM) / fwdRes.lengthM;
        expect(diffPct).toBeLessThan(0.10);
      }
    });
  });

  // 5. NavigationController Route Mode Switching
  describe("5. NavigationController Mode Switching & Auto-Walk Routing", () => {
    it("switches direction mode and renders corresponding routes", () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const routeRenderer = new RouteRenderer();
      const guidanceHUD = new GuidanceHUD();
      const mockControls = {
        teleportTo: vi.fn(),
        currentYawRad: 0,
        currentYawDeg: 0,
      } as any;
      const mockMinimap = {
        setRoute: vi.fn(),
        setDebugOverlay: vi.fn(),
        pulsePOI: vi.fn(),
      } as any;

      const navCtrl = new NavigationController({
        navGrid: () => grid,
        occupancy: () => occData,
        camera,
        controls: mockControls,
        minimap: mockMinimap,
        routeRenderer,
        guidanceHUD,
        showToast: vi.fn(),
      });

      const benchPOI = pois.find((p) => p.name === "bench")!;
      camera.position.set(1.771, 1.45, 3.523);

      // Start navigation
      expect(navCtrl.startNavigation(benchPOI)).toBe(true);
      expect(navCtrl.getDirectionMode()).toBe("forward");
      expect(routeRenderer.isForwardVisible).toBe(true);

      // Move camera to a walkable location far from origin so planReturnRoute
      // produces a non-trivial path (> 0.5 m) and does not hit the "already at start" guard
      camera.position.set(2.5, 1.45, 1.0);

      // Switch to backward
      navCtrl.setDirectionMode("backward");
      expect(navCtrl.getDirectionMode()).toBe("backward");
      expect(routeRenderer.isReturnVisible).toBe(true);

      // Switch to both
      navCtrl.setDirectionMode("both");
      expect(navCtrl.getDirectionMode()).toBe("both");

      // Clear route clears everything
      navCtrl.clearRoute();
      expect(navCtrl.isActive()).toBe(false);
      expect(routeRenderer.isForwardVisible).toBe(false);
      expect(routeRenderer.isReturnVisible).toBe(false);
    });
  });

  // 6. Item 2b: "Already at start" guard
  describe("6. Item 2b: Already-At-Start Guard", () => {
    it("shows toast and returns false when return route length < 0.5 m", () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const routeRenderer = new RouteRenderer();
      const guidanceHUD = new GuidanceHUD();
      const toastMock = vi.fn();
      const mockControls = { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any;
      const mockMinimap = { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any;

      const navCtrl = new NavigationController({
        navGrid: () => grid,
        occupancy: () => occData,
        camera,
        controls: mockControls,
        minimap: mockMinimap,
        routeRenderer,
        guidanceHUD,
        showToast: toastMock,
      });

      const benchPOI = pois.find((p) => p.name === "bench")!;

      // Navigate to bench from spawn — route origin is stored as spawn position
      camera.position.set(1.771, 1.45, 3.523);
      expect(navCtrl.startNavigation(benchPOI)).toBe(true);

      // Now position camera at the EXACT route origin (spawn). The return route
      // from origin back to origin will be < 0.5 m — should trigger the guard.
      camera.position.set(1.771, 1.45, 3.523);
      const result = navCtrl.planReturnRoute({ x: 1.771, z: 3.523 });

      // Should have returned false and shown the toast
      expect(result).toBe(false);
      const toastCalls = toastMock.mock.calls.map((c: string[]) => c[0]);
      expect(toastCalls.some((msg: string) => msg.includes("already at the start"))).toBe(true);
    });
  });

  // 7. Item 2c: Route origin persists after arrival (clear) until new Navigate
  describe("7. Item 2c: Route Origin Persists Through Clear", () => {
    it("planReturnRoute after clear goes to original origin, not spawn fallback", () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const routeRenderer = new RouteRenderer();
      const guidanceHUD = new GuidanceHUD();
      const toastMock = vi.fn();
      const mockControls = { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any;
      const mockMinimap = { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any;

      const navCtrl = new NavigationController({
        navGrid: () => grid,
        occupancy: () => occData,
        camera,
        controls: mockControls,
        minimap: mockMinimap,
        routeRenderer,
        guidanceHUD,
        showToast: toastMock,
      });

      // 1. Navigate from a non-spawn origin to bench
      const benchPOI = pois.find((p) => p.name === "bench")!;
      // Position camera at a walkable cell far from spawn
      camera.position.set(2.5, 1.45, 2.0);
      expect(navCtrl.startNavigation(benchPOI)).toBe(true);

      // 2. Simulate arrival: clear the route (as if user pressed C after arriving)
      navCtrl.clearRoute();
      expect(navCtrl.isActive()).toBe(false);

      // 3. Now move camera to bench location (arrived there)
      camera.position.set(benchPOI.anchor.x, 1.45, benchPOI.anchor.z);

      // 4. planReturnRoute should use the stored origin (not spawn fallback)
      const returnResult = navCtrl.planReturnRoute();
      expect(returnResult).toBe(true);

      const toastCalls = toastMock.mock.calls.map((c: string[]) => c[0]);
      // Confirm it navigated to origin (not spawn fallback)
      const usedOriginMsg = toastCalls.some(
        (msg: string) => msg.includes("Origin") || msg.includes("Navigating return")
      );
      expect(usedOriginMsg).toBe(true);

      // Confirm it did NOT show "already at start" (the return path is non-trivial)
      const alreadyAtStart = toastCalls.some((msg: string) => msg.includes("already at the start"));
      expect(alreadyAtStart).toBe(false);

      // The return path must exist and be non-trivial
      expect(navCtrl.isActive()).toBe(true);
    });

    it("G key (toggleAutoWalk) in arrived state shows correct hint toast", () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const routeRenderer = new RouteRenderer();
      const guidanceHUD = new GuidanceHUD();
      const toastMock = vi.fn();
      const mockControls = { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any;
      const mockMinimap = { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any;

      const navCtrl = new NavigationController({
        navGrid: () => grid,
        occupancy: () => occData,
        camera,
        controls: mockControls,
        minimap: mockMinimap,
        routeRenderer,
        guidanceHUD,
        showToast: toastMock,
      });

      // Manually force the arrived state via the route state
      const benchPOI = pois.find((p) => p.name === "bench")!;
      camera.position.set(1.771, 1.45, 3.523);
      navCtrl.startNavigation(benchPOI);

      // Simulate arrived by directly setting internal state status
      (navCtrl as any)._state.status = "arrived";

      // Pressing G while arrived should show the arrived hint
      navCtrl.toggleAutoWalk();
      const toastCalls = toastMock.mock.calls.map((c: string[]) => c[0]);
      expect(toastCalls.some((msg: string) => msg.includes("You have arrived"))).toBe(true);
    });

    it("G key with no route shows 'No route yet' message", () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const routeRenderer = new RouteRenderer();
      const guidanceHUD = new GuidanceHUD();
      const toastMock = vi.fn();
      const mockControls = { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any;
      const mockMinimap = { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any;

      const navCtrl = new NavigationController({
        navGrid: () => grid,
        occupancy: () => occData,
        camera,
        controls: mockControls,
        minimap: mockMinimap,
        routeRenderer,
        guidanceHUD,
        showToast: toastMock,
      });

      // No navigation started at all — idle state
      navCtrl.toggleAutoWalk();
      const toastCalls = toastMock.mock.calls.map((c: string[]) => c[0]);
      expect(
        toastCalls.some((msg: string) => msg.includes("No route yet"))
      ).toBe(true);
    });
  });

});