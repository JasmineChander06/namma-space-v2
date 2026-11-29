/**
 * characterization_ui.test.ts
 * Characterization tests written BEFORE removing the "Both" route view.
 * Verifies preserved behaviours:
 *  - On first load / Esc (unlock), start overlay shows; on lock it hides
 *  - POI card opens next to the controls overlay (z-index 80 > 30) with Jump / Navigate
 *  - Navigate starts a forward route, shows Forward chip & green beacon, and hides overlay
 *  - After arriving, Return (K) switches to the Backward chip and shows the amber return route
 */

import { describe, it, expect, vi } from "vitest";
import * as THREE from "three";
import * as fs from "fs";
import * as path from "path";

const mockElements = new Map<string, MockElement>();

class MockElement {
  id = "";
  className = "";
  tagName = "DIV";
  textContent = "";
  disabled = false;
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
doc.body = doc.body || new MockElement();
doc.getElementById = (id: string) => mockElements.get(id) ?? null;

const win = ((global as any).window = (global as any).window || {});
win.addEventListener = win.addEventListener || (() => {});
win.removeEventListener = win.removeEventListener || (() => {});

import { POICard } from "../src/ui/poi_card";
import { GuidanceHUD } from "../src/ui/guidance_hud";
import { NavigationController } from "../src/ui/navigation_controller";
import { RouteRenderer } from "../src/ui/route_renderer";
import { NavGrid } from "../src/nav/navgrid";
import { loadPOIs } from "../src/poi/loader";
import { OccupancyGrid } from "../src/collision";

const occPath = path.resolve(__dirname, "../public/scene/occupancy.json");
const occData = JSON.parse(fs.readFileSync(occPath, "utf-8")) as OccupancyGrid;
const poiPath = path.resolve(__dirname, "../public/scene/poi.json");
const rawPoiData = JSON.parse(fs.readFileSync(poiPath, "utf-8"));

const SPAWN_COORDS: [number, number] = [1.771, 3.523];
const grid = new NavGrid(occData, SPAWN_COORDS);
const { pois } = loadPOIs(rawPoiData, grid);

describe("Characterization: Preserved Viewer & Route HUD Behaviours", () => {
  it("1. Start overlay shows on first load and on Esc (unlock), and hides when locked", () => {
    const htmlSrc = fs.readFileSync(path.resolve(__dirname, "../index.html"), "utf-8");
    const mainSrc = fs.readFileSync(path.resolve(__dirname, "../src/main.ts"), "utf-8");

    // #start-overlay is visible by default in HTML (no hidden class)
    expect(htmlSrc).toContain('<div id="start-overlay">');
    // main.ts hides #start-overlay when locked and shows it when unlocked
    expect(mainSrc).toContain('startOverlay.classList.add("hidden")');
    expect(mainSrc).toContain('startOverlay.classList.remove("hidden")');

    // Simulate controls.onLockChange
    const startOverlay = new MockElement();
    const crosshair = new MockElement();
    const onLockChange = (locked: boolean) => {
      if (locked) {
        startOverlay.classList.add("hidden");
        crosshair.classList.add("visible");
      } else {
        startOverlay.classList.remove("hidden");
        crosshair.classList.remove("visible");
      }
    };

    expect(startOverlay.classList.contains("hidden")).toBe(false);
    onLockChange(true);
    expect(startOverlay.classList.contains("hidden")).toBe(true);
    expect(crosshair.classList.contains("visible")).toBe(true);

    // Pressing Esc releases pointer lock -> overlay shows again
    onLockChange(false);
    expect(startOverlay.classList.contains("hidden")).toBe(false);
    expect(crosshair.classList.contains("visible")).toBe(false);
  });

  it("2. POI card opens next to the controls overlay with Jump Here / Navigate", () => {
    const styleSrc = fs.readFileSync(path.resolve(__dirname, "../src/style.css"), "utf-8");
    // POI card has z-index: 80 above #start-overlay z-index: 30 so it renders next to/above it
    expect(styleSrc).toMatch(/#start-overlay\s*\{[\s\S]*?z-index:\s*30;/);
    expect(styleSrc).toMatch(/\.poi-info-card\s*\{[\s\S]*?z-index:\s*80;/);

    const card = new POICard();
    const benchPOI = pois.find((p) => p.name === "bench")!;
    card.show(benchPOI, { x: 1.771, z: 3.523 }, false);

    expect(card.isOpen()).toBe(true);
    expect(document.getElementById("poi-card-jump-btn")).not.toBeNull();
    expect(document.getElementById("poi-card-nav-btn")).not.toBeNull();
  });

  it("3. Navigate starts a forward route, shows Forward chip, and hides overlay", () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(1.771, 1.45, 3.523);

    const routeRenderer = new RouteRenderer();
    let navCtrl: NavigationController;
    const guidanceHUD = new GuidanceHUD({
      onDirectionChange: (dir) => navCtrl.setDirectionMode(dir),
      onReturnRoute: () => navCtrl.planReturnRoute(),
      onFollowRoute: () => navCtrl.toggleAutoWalk(),
      onClearRoute: () => navCtrl.clearRoute(),
    });
    navCtrl = new NavigationController({
      navGrid: () => grid,
      occupancy: () => occData,
      camera,
      controls: { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any,
      minimap: { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any,
      routeRenderer,
      guidanceHUD,
      showToast: vi.fn(),
    });

    const card = new POICard();
    const benchPOI = pois.find((p) => p.name === "bench")!;
    const startOverlay = new MockElement();
    startOverlay.classList.remove("hidden");

    card.onNavigate = (poi) => {
      card.hide();
      navCtrl.startNavigation(poi);
      startOverlay.classList.add("hidden"); // roaming resumes
    };

    card.show(benchPOI, { x: 1.771, z: 3.523 }, false);
    document.getElementById("poi-card-nav-btn")?.click();

    expect(card.isOpen()).toBe(false);
    expect(startOverlay.classList.contains("hidden")).toBe(true);
    expect(navCtrl.isActive()).toBe(true);
    expect(guidanceHUD.isVisible).toBe(true);
    expect(guidanceHUD.getDirectionChip()).toBe("forward");
    expect(routeRenderer.isForwardVisible).toBe(true);
    expect(routeRenderer.isReturnVisible).toBe(false);
  });

  it("4. After arriving, Return (K) switches to the Backward chip and renders the amber backward route", () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(1.771, 1.45, 3.523);

    const routeRenderer = new RouteRenderer();
    let navCtrl: NavigationController;
    const guidanceHUD = new GuidanceHUD({
      onDirectionChange: (dir) => navCtrl.setDirectionMode(dir),
      onReturnRoute: () => navCtrl.planReturnRoute(),
      onFollowRoute: () => navCtrl.toggleAutoWalk(),
      onClearRoute: () => navCtrl.clearRoute(),
    });
    navCtrl = new NavigationController({
      navGrid: () => grid,
      occupancy: () => occData,
      camera,
      controls: { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any,
      minimap: { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any,
      routeRenderer,
      guidanceHUD,
      showToast: vi.fn(),
    });

    const benchPOI = pois.find((p) => p.name === "bench")!;
    expect(navCtrl.startNavigation(benchPOI)).toBe(true);

    // Arrive at bench
    camera.position.set(benchPOI.anchor.x, 1.45, benchPOI.anchor.z);
    navCtrl.update(0.016, 1000);
    expect(navCtrl.getState().status).toBe("arrived");

    // Return (K)
    expect(navCtrl.planReturnRoute()).toBe(true);
    expect(navCtrl.getDirectionMode()).toBe("backward");
    expect(guidanceHUD.getDirectionChip()).toBe("backward");
    expect(routeRenderer.isReturnVisible).toBe(true);
    expect(routeRenderer.isForwardVisible).toBe(false);
    expect(document.getElementById("chip-both")).toBeNull();
  });

  it("5. Follow Route (G) is disabled in arrived state and re-enabled after Return (K)", () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(1.771, 1.45, 3.523);

    const routeRenderer = new RouteRenderer();
    let navCtrl: NavigationController;
    const guidanceHUD = new GuidanceHUD({
      onDirectionChange: (dir) => navCtrl.setDirectionMode(dir),
      onReturnRoute: () => navCtrl.planReturnRoute(),
      onFollowRoute: () => navCtrl.toggleAutoWalk(),
      onClearRoute: () => navCtrl.clearRoute(),
    });
    navCtrl = new NavigationController({
      navGrid: () => grid,
      occupancy: () => occData,
      camera,
      controls: { teleportTo: vi.fn(), currentYawRad: 0, currentYawDeg: 0 } as any,
      minimap: { setRoute: vi.fn(), setDebugOverlay: vi.fn(), pulsePOI: vi.fn() } as any,
      routeRenderer,
      guidanceHUD,
      showToast: vi.fn(),
    });

    const benchPOI = pois.find((p) => p.name === "bench")!;
    navCtrl.startNavigation(benchPOI);
    const followBtn = document.getElementById("btn-guidance-follow") as MockElement;
    expect(followBtn.disabled).toBe(false);

    // Arrive at bench -> Follow Route disabled
    camera.position.set(benchPOI.anchor.x, 1.45, benchPOI.anchor.z);
    navCtrl.update(0.016, 1000);
    expect(navCtrl.getState().status).toBe("arrived");
    expect(followBtn.disabled).toBe(true);

    // Return (K) -> Follow Route re-enabled and G activates auto-walk
    expect(navCtrl.planReturnRoute()).toBe(true);
    expect(navCtrl.isActive()).toBe(true);
    expect(followBtn.disabled).toBe(false);
    navCtrl.toggleAutoWalk();
    expect(navCtrl.isAutoWalking()).toBe(true);
  });
});
