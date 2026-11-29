import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { FirstPersonControls, EYE_HEIGHT_M } from "./controls";
import { OccupancyGrid, SceneBounds, isPointInUnknownCell } from "./collision";
import { Minimap } from "./minimap";
import { NavGrid } from "./nav/navgrid";
import { POI } from "./poi/poi_types";
import { loadPOIs, resolvePOIDataSource } from "./poi/loader";
import { SpatialIndex } from "./poi/spatial_index";
import { POIOverlay } from "./ui/poi_overlay";
import { POICard } from "./ui/poi_card";
import { POIAuthoring, LOCAL_STORAGE_POI_DRAFT_KEY } from "./ui/poi_authoring";
import { SearchBar } from "./ui/search_bar";
import { JumpController } from "./ui/jump_controller";
import { DistanceFieldGate } from "./poi/jump_math";
import { dijkstraFrom } from "./nav/distanceField";
import { isCircleBlocked } from "./collision";
import { RouteRenderer } from "./ui/route_renderer";
import { GuidanceHUD } from "./ui/guidance_hud";
import { NavigationController } from "./ui/navigation_controller";
import { BreadcrumbTrail } from "./nav/route_state";
import { BreadcrumbRenderer } from "./ui/breadcrumb_renderer";
import {
  AutoQualityMonitor,
  BRIGHTNESS_STEP,
  clampBrightness,
  DEFAULT_BRIGHTNESS,
  DEFAULT_QUALITY_TIER,
  QUALITY_PRESETS,
  QualityTier,
} from "./quality";

// Asset base from Vite env (default empty = same origin)
const ASSET_BASE = (import.meta.env.VITE_ASSET_BASE || "/scene").replace(/\/+$/, "");

export interface SceneManifest {
  scene: string;
  units: string;
  coordinate_convention: string;
  bounds: SceneBounds;
  floor_y: number;
  ceiling_y: number;
  spawn_position: [number, number, number];
  spawn_yaw: number;
  spawn_yaw_deg?: number;
  splat_count: number;
  splat_file: string;
  splat_files?: {
    splat: string;
    spz?: string;
  };
  splat_rotation_euler: [number, number, number];
  splat_rotation_note?: string;
}

export type { QualityTier };

const STORAGE_KEY_QUALITY = "namma_space_quality";
const STORAGE_KEY_BRIGHTNESS = "namma_space_brightness";

function loadSavedQuality(): QualityTier {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_QUALITY);
    if (saved === "low" || saved === "med" || saved === "high") {
      return saved;
    }
  } catch (err) {
    console.warn("[Viewer] Failed to read quality from localStorage", err);
  }
  return DEFAULT_QUALITY_TIER;
}

function saveQuality(quality: QualityTier): void {
  try {
    localStorage.setItem(STORAGE_KEY_QUALITY, quality);
  } catch (err) {
    console.warn("[Viewer] Failed to write quality to localStorage", err);
  }
}

function loadSavedBrightness(): number {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_BRIGHTNESS);
    if (saved !== null) {
      const parsed = Number(saved);
      if (Number.isFinite(parsed)) {
        return clampBrightness(parsed);
      }
    }
  } catch (err) {
    console.warn("[Viewer] Failed to read brightness from localStorage", err);
  }
  return DEFAULT_BRIGHTNESS;
}

function saveBrightness(value: number): void {
  try {
    localStorage.setItem(STORAGE_KEY_BRIGHTNESS, value.toFixed(2));
  } catch (err) {
    console.warn("[Viewer] Failed to write brightness to localStorage", err);
  }
}

// DOM Elements
const canvasContainer = document.getElementById("canvas-container") as HTMLDivElement;
const crosshair = document.getElementById("crosshair") as HTMLDivElement;
const hudUnreconstructed = document.getElementById("hud-unreconstructed") as HTMLDivElement;
const minimapContainer = document.getElementById("minimap-container") as HTMLDivElement;
const joystickContainer = document.getElementById("joystick-container") as HTMLDivElement;
const joystickThumb = document.getElementById("joystick-thumb") as HTMLDivElement;

const startOverlay = document.getElementById("start-overlay") as HTMLDivElement;
const startBtn = document.getElementById("start-btn") as HTMLButtonElement;
const startBtnTitle = document.getElementById("start-btn-title") as HTMLSpanElement;
const startBtnSub = document.getElementById("start-btn-sub") as HTMLSpanElement;
const controlsList = document.getElementById("controls-list") as HTMLDivElement;

const btnQualityLow = document.getElementById("btn-quality-low") as HTMLButtonElement;
const btnQualityMed = document.getElementById("btn-quality-med") as HTMLButtonElement;
const btnQualityHigh = document.getElementById("btn-quality-high") as HTMLButtonElement;

const brightnessSlider = document.getElementById("brightness-slider") as HTMLInputElement | null;
const brightnessValueLabel = document.getElementById("brightness-value") as HTMLSpanElement | null;
const btnBrightnessReset = document.getElementById("btn-brightness-reset") as HTMLButtonElement | null;

const statsPanel = document.getElementById("stats-panel") as HTMLDivElement;
const statsFpsVal = document.getElementById("stats-fps") as HTMLSpanElement;
const statsFrameTimeVal = document.getElementById("stats-frametime") as HTMLSpanElement;
const statsSplatsVal = document.getElementById("stats-splats") as HTMLSpanElement;
const statsFileVal = document.getElementById("stats-file") as HTMLSpanElement;
const statsLoadTimeVal = document.getElementById("stats-loadtime") as HTMLSpanElement;
const statsPosVal = document.getElementById("stats-pos") as HTMLSpanElement;
const statsYawVal = document.getElementById("stats-yaw") as HTMLSpanElement;
const statsQualityVal = document.getElementById("stats-quality") as HTMLSpanElement;
const statsBrightnessVal = document.getElementById("stats-brightness") as HTMLSpanElement | null;
const statsWalkableVal = document.getElementById("stats-walkable") as HTMLSpanElement;
const statsCollisionVal = document.getElementById("stats-collision") as HTMLSpanElement;
const statsHeadbobVal = document.getElementById("stats-headbob") as HTMLSpanElement;
const statsMinimapVal = document.getElementById("stats-minimap") as HTMLSpanElement;
const statsExploreVal = document.getElementById("stats-explore") as HTMLSpanElement;

const loadingOverlay = document.getElementById("loading-overlay") as HTMLDivElement;
const loadingSubtitle = document.getElementById("loading-subtitle") as HTMLDivElement;
const progressTrack = document.getElementById("progress-track") as HTMLDivElement;
const progressBar = document.getElementById("progress-bar") as HTMLDivElement;

const errorOverlay = document.getElementById("error-overlay") as HTMLDivElement;
const errorMessage = document.getElementById("error-message") as HTMLDivElement;
const errorUrl = document.getElementById("error-url") as HTMLDivElement;
const retryBtn = document.getElementById("retry-btn") as HTMLButtonElement;

// Three.js Core Variables
let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
let renderer: THREE.WebGLRenderer;
let spark: SparkRenderer;
let controls: FirstPersonControls;
let minimap: Minimap;
let clock: THREE.Clock;

let currentSplatMesh: SplatMesh | null = null;
let currentManifest: SceneManifest | null = null;
let currentOccupancy: OccupancyGrid | null = null;
let activeQualityTier: QualityTier = loadSavedQuality();
let activeBrightness: number = loadSavedBrightness();
const autoQualityMonitor = new AutoQualityMonitor(45, 3000, 2500);
let autoDowngradeEnabled = true;

let poiOverlay: POIOverlay;
let poiCard: POICard;
let poiAuthoring: POIAuthoring;
let searchBar: SearchBar;
let jumpController: JumpController;
let distanceGate: DistanceFieldGate;
let routeRenderer: RouteRenderer;
let guidanceHUD: GuidanceHUD;
let navController: NavigationController;
let breadcrumbTrail: BreadcrumbTrail;
let breadcrumbRenderer: BreadcrumbRenderer;
let navGrid: NavGrid | null = null;
let spatialIndex: SpatialIndex | null = null;
let activePOIs: POI[] = [];

/**
 * Single exported navigation callback for Phase 5.
 * Begins path guidance to target POI.
 */
export function onNavigateRequested(poi: POI, distanceM?: number): void {
  const distText = distanceM !== undefined ? ` (Distance: ${distanceM.toFixed(1)} m)` : "";
  console.log(`[Navigation] Requested navigation to "${poi.name}"${distText}`);
  if (searchBar && searchBar.isOpen()) {
    searchBar.close(true);
  }
  if (poiCard && poiCard.isOpen()) {
    poiCard.hide();
  }
  if (navController) {
    navController.startNavigation(poi);
  }
}

let loadedFileName = "—";
let loadDurationMs = 0;
let loadedSplatsCount = 0;
let expectedSplatsCount = 0;

let statsPanelVisible = false;
let lastStatsUpdateTime = 0;
let frameCount = 0;
let lastFpsTime = performance.now();
let currentFps = 60;
let currentFrameTimeMs = 16.6;

// Progress Helpers
function updateProgress(fileName: string, event: ProgressEvent) {
  if (event.lengthComputable && event.total > 0) {
    const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
    progressTrack.classList.remove("indeterminate");
    progressBar.style.width = `${pct}%`;
    const loadedMB = (event.loaded / (1024 * 1024)).toFixed(1);
    const totalMB = (event.total / (1024 * 1024)).toFixed(1);
    loadingSubtitle.textContent = `Downloading ${fileName}: ${pct}% (${loadedMB} / ${totalMB} MB)`;
  } else if (event.loaded > 0) {
    progressTrack.classList.add("indeterminate");
    const loadedMB = (event.loaded / (1024 * 1024)).toFixed(1);
    loadingSubtitle.textContent = `Downloading ${fileName}: ${loadedMB} MB`;
  } else {
    progressTrack.classList.add("indeterminate");
    loadingSubtitle.textContent = `Loading ${fileName}...`;
  }
}

function showLoading(fileName: string) {
  loadingOverlay.classList.remove("hidden");
  errorOverlay.classList.add("hidden");
  progressBar.style.width = "0%";
  progressTrack.classList.add("indeterminate");
  loadingSubtitle.textContent = `Connecting to ${fileName}...`;
}

function hideLoading() {
  loadingOverlay.classList.add("hidden");
}

function showError(url: string, message: string) {
  loadingOverlay.classList.add("hidden");
  errorOverlay.classList.remove("hidden");
  errorUrl.textContent = url;
  errorMessage.textContent = message;
}

// Quality & Resolution Scaling
function applyQualitySettings(tier: QualityTier, persist = true) {
  activeQualityTier = tier;
  if (persist) {
    saveQuality(tier);
  }
  autoQualityMonitor.reset(true);
  const cfg = QUALITY_PRESETS[tier];

  // Update button active state
  btnQualityLow.classList.toggle("active", tier === "low");
  btnQualityMed.classList.toggle("active", tier === "med");
  btnQualityHigh.classList.toggle("active", tier === "high");

  const baseDpr = Math.min(window.devicePixelRatio, cfg.dprCap);
  const finalPixelRatio = baseDpr * cfg.resScale;
  renderer.setPixelRatio(finalPixelRatio);

  // Apply Spark LOD / Splat Detail API properties if available
  if (spark) {
    const sparkAny = spark as unknown as {
      lodSplatScale?: number;
      lodRenderScale?: number;
      maxStdDev?: number;
      blurAmount?: number;
      enableLod?: boolean;
    };
    if ("lodSplatScale" in spark) {
      sparkAny.lodSplatScale = cfg.sparkLodSplatScale;
    }
    if ("lodRenderScale" in spark) {
      sparkAny.lodRenderScale = cfg.sparkLodRenderScale;
    }
    if ("maxStdDev" in spark) {
      sparkAny.maxStdDev = cfg.sparkMaxStdDev;
    }
    if ("blurAmount" in spark) {
      sparkAny.blurAmount = cfg.sparkBlurAmount;
    }
    if ("enableLod" in spark) {
      sparkAny.enableLod = cfg.sparkEnableLod;
    }
    spark.setDirty();
  }

  console.log(`[Viewer] Quality switched to: ${cfg.label} (DPR: ${finalPixelRatio.toFixed(2)}, blur: ${cfg.sparkBlurAmount})`);
  statsQualityVal.textContent = cfg.label;
}

function applyBrightness(value: number, showToast = false) {
  activeBrightness = clampBrightness(value);
  saveBrightness(activeBrightness);

  if (currentSplatMesh) {
    currentSplatMesh.recolor.setScalar(activeBrightness);
    spark?.setDirty();
  }
  const label = `${activeBrightness.toFixed(1)}x`;
  if (brightnessSlider) {
    brightnessSlider.value = activeBrightness.toFixed(1);
  }
  if (brightnessValueLabel) {
    brightnessValueLabel.textContent = label;
  }
  if (statsBrightnessVal) {
    statsBrightnessVal.textContent = label;
  }
  if (showToast && searchBar) {
    searchBar.showToast(`Brightness: ${label}`);
  }
}

// Initialize Three.js, SparkRenderer, FirstPersonControls, and Minimap
function initGraphics() {
  scene = new THREE.Scene();
  // Keep dark background color (#0b0d12) so empty space does not look broken
  scene.background = new THREE.Color(0x0b0d12);

  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 1000);
  clock = new THREE.Clock();

  // WebGLRenderer: antialias false for 3DGS performance (dev benchmark can pass ?aa=1)
  const devBenchAA = import.meta.env.DEV && window.location.search.includes("aa=1");
  renderer = new THREE.WebGLRenderer({ antialias: devBenchAA, powerPreference: "high-performance" });
  renderer.setSize(window.innerWidth, window.innerHeight);
  canvasContainer.replaceChildren(renderer.domElement);

  // SparkRenderer integration into Three.js scene with quality presets
  const initialQuality = QUALITY_PRESETS[activeQualityTier];
  spark = new SparkRenderer({
    renderer,
    maxStdDev: initialQuality.sparkMaxStdDev,
    lodSplatScale: initialQuality.sparkLodSplatScale,
    lodRenderScale: initialQuality.sparkLodRenderScale,
    blurAmount: initialQuality.sparkBlurAmount,
    enableLod: initialQuality.sparkEnableLod,
  });
  scene.add(spark);
  applyBrightness(activeBrightness);

  // Minimap initialization
  minimap = new Minimap(minimapContainer);

  // POI 3D Overlay, Card, and Authoring initialization
  poiOverlay = new POIOverlay();
  scene.add(poiOverlay.group);

  poiCard = new POICard();
  poiAuthoring = new POIAuthoring({
    onPOIsChange: (updated) => {
      activePOIs = updated;
      spatialIndex = new SpatialIndex(activePOIs, 1.0);
      poiOverlay.setPOIs(activePOIs);
      minimap.setPOIs(activePOIs);
      if (searchBar) {
        searchBar.setPOIs(activePOIs);
      }
    },
    onSelectPOI: (poi) => {
      poiOverlay.setSelectedPOI(poi ? poi.id : null);
      minimap.setSelectedPOI(poi ? poi.id : null);
      if (poi) {
        poiCard.show(poi, { x: camera.position.x, z: camera.position.z }, poiAuthoring.isActive());
      } else {
        poiCard.hide();
      }
    },
  });

  poiCard.onEdit = (poi) => {
    poiAuthoring.editPOI(poi);
  };
  poiCard.onDelete = (poi) => {
    poiAuthoring.deletePOI(poi.id);
    poiCard.hide();
  };
  poiCard.onClose = () => {
    poiOverlay.setSelectedPOI(null);
    minimap.setSelectedPOI(null);
  };

  // Minimap interactions
  minimap.onPOIClick = (poi) => {
    controls.unlock();
    poiOverlay.setSelectedPOI(poi.id);
    minimap.setSelectedPOI(poi.id);
    poiCard.show(poi, { x: camera.position.x, z: camera.position.z }, poiAuthoring.isActive());
  };
  minimap.onMapClick = (worldPos) => {
    if (poiAuthoring.isActive()) {
      controls.unlock();
      poiAuthoring.dropNewPin(worldPos.x, worldPos.z);
    }
  };
  minimap.onPOIDrag = (poi, newPos) => {
    if (poiAuthoring.isActive()) {
      poiAuthoring.movePOI(poi.id, newPos.x, newPos.z);
    }
  };

  // Apply active quality resolution scale and Spark LOD settings
  applyQualitySettings(activeQualityTier);

  // FirstPersonControls attached to canvas
  controls = new FirstPersonControls(camera, renderer.domElement, {
    eyeHeightM: EYE_HEIGHT_M,
    pitchLimitDeg: 70,
    joystickContainer,
    joystickThumb,
  });

  // Telemetry callbacks
  controls.onHeadBobChange = (enabled) => {
    statsHeadbobVal.textContent = enabled ? "ON (Key H)" : "OFF (Key H)";
  };
  controls.onWalkableLimitChange = (enabled) => {
    statsWalkableVal.textContent = enabled ? "ON" : "OFF";
  };
  controls.onExploreUnknownChange = (enabled) => {
    statsExploreVal.textContent = enabled ? "ON (Key U)" : "OFF (Key U)";
  };

  // Lock / touch state listener: toggle overlay & crosshair
  controls.onLockChange = (locked) => {
    if (locked) {
      startOverlay.classList.add("hidden");
      crosshair.classList.add("visible");
    } else {
      startOverlay.classList.remove("hidden");
      crosshair.classList.remove("visible");
    }
  };

  // Phase 4: Spatial Search UI, Distance Field Gate, and Jump Transition Controller
  distanceGate = new DistanceFieldGate(0.5);
  jumpController = new JumpController();

  const triggerJumpToPOI = (poi: POI) => {
    if (!navGrid || !currentOccupancy) {
      console.warn("[Jump] Cannot jump: NavGrid or Occupancy is not initialized.");
      return;
    }

    const radius = controls.playerRadius;
    const passesCircle = !isCircleBlocked(currentOccupancy, poi.anchor.x, poi.anchor.z, radius);
    const cell = navGrid.worldToCell(poi.anchor.x, poi.anchor.z);
    const isWalkable = navGrid.isCellWalkable(cell.col, cell.row);

    console.log(
      `[Jump] Target POI: "${poi.name}" at anchor (${poi.anchor.x.toFixed(3)}, ${poi.anchor.z.toFixed(3)}), ` +
      `cell=[${cell.col}, ${cell.row}], walkable=${isWalkable}, circleFree=${passesCircle}`
    );

    if (!passesCircle || !isWalkable) {
      const reason = !isWalkable ? "anchor cell not walkable" : `fails circle test at r=${radius}m`;
      console.warn(`[Jump] Blocked: POI "${poi.name}" anchor ${reason}`);
      searchBar.showToast(`Cannot jump: Anchor for "${poi.name}" ${reason}`);
      return;
    }

    jumpController.startJump(controls, navGrid, poi, {
      durationS: 0.8,
      playerRadius: radius,
      onComplete: (p) => {
        const endCell = navGrid!.worldToCell(camera.position.x, camera.position.z);
        const endWalkable = navGrid!.isCellWalkable(endCell.col, endCell.row);
        const endCircleFree = !isCircleBlocked(currentOccupancy!, camera.position.x, camera.position.z, radius);
        console.log(
          `[Jump] Jump landed at "${p.name}": cell=[${endCell.col}, ${endCell.row}], ` +
          `walkable=${endWalkable}, circleFree=${endCircleFree}`
        );
        searchBar.showToast(`Jumped to "${p.name}"`);
      },
      onCancel: (p) => {
        console.log(`[Jump] Jump to "${p.name}" cancelled by user input.`);
      },
    });
  };

  searchBar = new SearchBar(distanceGate, {
    onOpen: () => {
      controls.unlock();
      const playerPos = { x: camera.position.x, z: camera.position.z };
      if (navGrid && distanceGate.shouldRecompute(playerPos, true)) {
        const playerCell = navGrid.worldToCell(playerPos.x, playerPos.z);
        if (navGrid.isValidCell(playerCell.col, playerCell.row)) {
          const field = dijkstraFrom(navGrid, playerCell);
          distanceGate.updateField(playerPos, field);
        }
      }
    },
    onClose: (resumePointerLock) => {
      if (resumePointerLock && !controls.isTouch && startOverlay.classList.contains("hidden")) {
        controls.requestLock();
      }
    },
    onSelectPOI: (poi) => {
      if (poi) {
        poiOverlay.setSelectedPOI(poi.id);
        minimap.setSelectedPOI(poi.id);
        poiOverlay.pulsePOI(poi.id, 2000);
        minimap.pulsePOI(poi.id, 2000);
      } else {
        poiOverlay.setSelectedPOI(null);
        minimap.setSelectedPOI(null);
      }
    },
    onJumpRequested: (poi) => {
      triggerJumpToPOI(poi);
    },
    onNavigateRequested: (poi, distanceM) => {
      onNavigateRequested(poi, distanceM);
    },
    onCategoryFilter: (category) => {
      poiOverlay.setCategoryFilter(category);
      minimap.setCategoryFilter(category);
    },
  });

  poiCard.onJump = (poi) => {
    poiCard.hide();
    triggerJumpToPOI(poi);
  };
  poiCard.onNavigate = (poi) => {
    poiCard.hide();
    onNavigateRequested(poi);
  };

  // Phase 5: 3D Route Display, Guidance HUD, and Navigation Controller
  routeRenderer = new RouteRenderer();
  scene.add(routeRenderer.group);

  guidanceHUD = new GuidanceHUD({
    onFollowRoute: () => {
      navController.toggleAutoWalk();
    },
    onClearRoute: () => {
      navController.clearRoute();
    },
    onReturnRoute: () => {
      navController.planReturnRoute();
    },
    onToggleDebug: () => {
      navController.toggleDebugOverlay();
    },
    onDirectionChange: (dir) => {
      navController.setDirectionMode(dir);
    },
  });

  navController = new NavigationController({
    navGrid: () => navGrid,
    occupancy: () => currentOccupancy,
    camera,
    controls,
    minimap,
    routeRenderer,
    guidanceHUD,
    showToast: (msg) => {
      if (searchBar) {
        searchBar.showToast(msg);
      }
    },
  });

  // Breadcrumb Trail and Visualizer (dim dotted line, hidden by default)
  breadcrumbTrail = new BreadcrumbTrail(60, 0.5);
  breadcrumbRenderer = new BreadcrumbRenderer(scene);

  // Dev hook: expose window.__nav only when import.meta.env.DEV
  if (import.meta.env.DEV) {
    (window as any).__nav = {
      planReturn: () => navController?.planReturnRoute(),
      loop: (dir: "forward" | "backward" = "forward") => {
        console.warn(
          "[__nav.loop] captureLoopRoute not available: floorplan.json has no metric waypoints mapped to occupancy grid cells."
        );
        return null;
      },
      getTrail: () => breadcrumbTrail?.getPoints() ?? [],
      toggleBreadcrumbs: () => {
        const next = !breadcrumbRenderer.getVisible();
        breadcrumbRenderer.setVisible(next);
        return next;
      },
    };
  }

  controls.onUserActivity = () => {
    if (jumpController.isActive()) {
      jumpController.cancelJump("user input");
    }
    if (navController && navController.isAutoWalking()) {
      navController.cancelAutoWalk("user input");
    }
  };

  // Touch device adaptations (detected via pointer: coarse / ontouchstart)
  if (controls.isTouch) {
    console.log("[Viewer] Touch device detected: configuring touch-friendly UI and virtual joystick");
    const touchBar = document.getElementById("touch-controls-bar");
    if (touchBar) {
      touchBar.classList.remove("hidden");
      const btnTouchReturn = document.getElementById("btn-touch-return");
      const btnTouchLookback = document.getElementById("btn-touch-lookback");

      btnTouchReturn?.addEventListener("click", (e) => {
        e.stopPropagation();
        navController.planReturnRoute();
      });

      btnTouchLookback?.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (!navController.isAutoWalking()) {
          controls.setLookBack(true);
        }
      });

      const releaseLook = (e: Event) => {
        e.stopPropagation();
        controls.setLookBack(false);
      };
      btnTouchLookback?.addEventListener("pointerup", releaseLook);
      btnTouchLookback?.addEventListener("pointercancel", releaseLook);
    }
    if (startBtnTitle) startBtnTitle.textContent = "Tap to Start";
    if (startBtnSub) startBtnSub.textContent = "Left 1/3: Move • Right 2/3: Look";
    if (controlsList) {
      controlsList.innerHTML = `
        <div class="control-row">
          <span class="key-badge">Left 1/3 Screen</span>
          <span class="control-desc">Virtual joystick to move</span>
        </div>
        <div class="control-row">
          <span class="key-badge">Right 2/3 Screen</span>
          <span class="control-desc">Drag to look around</span>
        </div>
        <div class="control-row">
          <span class="key-badge">Tap Anywhere</span>
          <span class="control-desc">Start exploring scene</span>
        </div>
      `;
    }
  }

  // Canvas click / tap with Click-to-Reveal and Authoring Pin Placement
  renderer.domElement.addEventListener("click", (e: MouseEvent) => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const screenX = controls.isLocked ? w / 2 : e.clientX;
    const screenY = controls.isLocked ? h / 2 : e.clientY;

    if (poiAuthoring.isActive()) {
      // Check existing pin/zone hit in authoring mode
      const hit = poiOverlay.hitTest(screenX, screenY, w, h, camera, spatialIndex ?? undefined);
      if (hit) {
        poiOverlay.setSelectedPOI(hit.id);
        minimap.setSelectedPOI(hit.id);
        poiCard.show(hit, { x: camera.position.x, z: camera.position.z }, true);
        return;
      }

      // Raycast floor to drop new pin
      const floorHit = poiOverlay.raycastFloor(screenX, screenY, w, h, camera);
      if (floorHit) {
        controls.unlock();
        poiAuthoring.dropNewPin(floorHit.x, floorHit.z);
        return;
      }
      return;
    }

    // Normal mode: Click-to-Reveal
    if (searchBar.isOpen()) {
      searchBar.close(true);
      return;
    }

    const hit = poiOverlay.hitTest(screenX, screenY, w, h, camera, spatialIndex ?? undefined);
    if (hit) {
      controls.unlock();
      poiOverlay.setSelectedPOI(hit.id);
      minimap.setSelectedPOI(hit.id);
      poiCard.show(hit, { x: camera.position.x, z: camera.position.z }, false);
      return;
    }

    // If card was open, close it
    if (poiCard.isOpen()) {
      poiCard.hide();
      poiOverlay.setSelectedPOI(null);
      minimap.setSelectedPOI(null);
      return;
    }

    // Otherwise acquire pointer lock
    if (!controls.isLocked) {
      controls.requestLock();
    }
  });

  // Start button click / tap
  startBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    controls.requestLock();
  });

  // Quality & brightness control listeners
  btnQualityLow.addEventListener("click", (e) => {
    e.stopPropagation();
    applyQualitySettings("low", true);
  });
  btnQualityMed.addEventListener("click", (e) => {
    e.stopPropagation();
    applyQualitySettings("med", true);
  });
  btnQualityHigh.addEventListener("click", (e) => {
    e.stopPropagation();
    applyQualitySettings("high", true);
  });

  brightnessSlider?.addEventListener("click", (e) => e.stopPropagation());
  brightnessSlider?.addEventListener("input", (e) => {
    e.stopPropagation();
    applyBrightness(Number(brightnessSlider.value), false);
  });
  btnBrightnessReset?.addEventListener("click", (e) => {
    e.stopPropagation();
    applyBrightness(DEFAULT_BRIGHTNESS, true);
  });

  // Keyboard shortcut listener
  window.addEventListener("keydown", (e: KeyboardEvent) => {
    // Form input isolation: never trigger movement or viewer hotkeys while typing in forms
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
      return;
    }

    if (e.code === "Slash" || ((e.ctrlKey || e.metaKey) && e.code === "KeyK")) {
      e.preventDefault();
      if (poiCard.isOpen()) {
        poiCard.hide();
        poiOverlay.setSelectedPOI(null);
        minimap.setSelectedPOI(null);
      }
      searchBar.open({ x: camera.position.x, z: camera.position.z });
      return;
    }

    if (e.code === "Digit1" || e.key === "1") {
      applyQualitySettings("low", true);
    } else if (e.code === "Digit2" || e.key === "2") {
      applyQualitySettings("med", true);
    } else if (e.code === "Digit3" || e.key === "3") {
      applyQualitySettings("high", true);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "Minus" || e.key === "-")) {
      applyBrightness(activeBrightness - BRIGHTNESS_STEP, true);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "Equal" || e.key === "=" || e.key === "+")) {
      applyBrightness(activeBrightness + BRIGHTNESS_STEP, true);
    } else if (e.code === "KeyB") {
      const isVisible = minimap.toggle();
      statsMinimapVal.textContent = isVisible ? "ON (Key B)" : "OFF (Key B)";
    } else if (e.code === "KeyH") {
      statsHeadbobVal.textContent = controls.headBobEnabled ? "ON (Key H)" : "OFF (Key H)";
    } else if (e.code === "KeyL") {
      const visible = poiOverlay.toggleLabels();
      console.log(`[Viewer] POI Labels toggled: ${visible ? "ON" : "OFF"}`);
    } else if (e.code === "KeyP") {
      const active = poiAuthoring.toggle();
      poiOverlay.setAuthoringMode(active);
      minimap.setAuthoringMode(active);
      if (active) {
        controls.unlock();
      }
    } else if (e.code === "KeyU") {
      statsExploreVal.textContent = controls.exploreUnknown ? "ON (Key U)" : "OFF (Key U)";
    } else if (e.code === "KeyG") {
      navController.toggleAutoWalk();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === "KeyK") {
      navController.planReturnRoute();
    } else if (e.code === "KeyC") {
      navController.clearRoute();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === "KeyT") {
      const isVisible = !breadcrumbRenderer.getVisible();
      breadcrumbRenderer.setVisible(isVisible);
      if (searchBar) {
        searchBar.showToast(`Breadcrumbs: ${isVisible ? "ON" : "OFF"} (Key T)`);
      }
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === "KeyV" && !e.repeat) {
      if (!navController.isAutoWalking()) {
        controls.setLookBack(true);
      }
    } else if (e.code === "KeyO") {
      navController.toggleDebugOverlay();
    } else if (e.code === "Escape") {
      if (searchBar.isOpen()) {
        searchBar.close(true);
      }
      if (poiCard.isOpen()) {
        poiCard.hide();
      }
      searchBar.clearCategory();
      poiOverlay.setSelectedPOI(null);
      minimap.setSelectedPOI(null);
      poiOverlay.setCategoryFilter(null);
      minimap.setCategoryFilter(null);
      if (navController.isActive()) {
        navController.clearRoute();
      }
    } else if (e.code === "F3" || e.key === "F3") {
      e.preventDefault();
      statsPanelVisible = !statsPanelVisible;
      statsPanel.classList.toggle("hidden", !statsPanelVisible);
      if (statsPanelVisible) {
        updateStatsDOM();
      }
    }
  });

  // Keyup listener for hold-actions (Hold V Look-Back)
  window.addEventListener("keyup", (e: KeyboardEvent) => {
    if (e.code === "KeyV") {
      controls.setLookBack(false);
    }
  });

  window.addEventListener("blur", () => {
    controls.setLookBack(false);
  });

  // Window resize handler
  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    const cfg = QUALITY_PRESETS[activeQualityTier];
    const baseDpr = Math.min(window.devicePixelRatio, cfg.dprCap);
    renderer.setPixelRatio(baseDpr * cfg.resScale);
  });

  // Render loop: ZERO allocations per frame and stops while tab is hidden
  renderer.setAnimationLoop(() => {
    // If tab is hidden, flush clock delta and return immediately
    if (document.hidden) {
      clock.getDelta();
      return;
    }

    const dt = Math.min(clock.getDelta(), 0.05);
    const now = performance.now();

    controls.update(dt);
    jumpController.update(dt);
    navController.update(dt, now);

    breadcrumbTrail.record(camera.position.x, camera.position.z);
    breadcrumbRenderer.update(breadcrumbTrail);
    poiOverlay.update(camera);
    renderer.render(scene, camera);

    // Update unreconstructed area HUD badge (Key U Explore Mode)
    if (controls.exploreUnknown && currentOccupancy) {
      const inUnknown = isPointInUnknownCell(
        currentOccupancy,
        camera.position.x,
        camera.position.z
      );
      hudUnreconstructed.classList.toggle("hidden", !inUnknown);
    } else {
      hudUnreconstructed.classList.add("hidden");
    }

    // Update minimap player heading and dot at most 10 times per second
    minimap.update(camera.position.x, camera.position.z, controls.currentYawRad, now);

    // Frame rate measurement & sustained low-FPS auto-downgrade
    frameCount++;
    const elapsedFps = now - lastFpsTime;
    if (elapsedFps >= 500) {
      currentFps = Math.round((frameCount * 1000) / elapsedFps);
      currentFrameTimeMs = elapsedFps / frameCount;
      frameCount = 0;
      lastFpsTime = now;

      if (autoDowngradeEnabled && currentSplatMesh) {
        const nextTier = autoQualityMonitor.update(currentFps, elapsedFps, activeQualityTier);
        if (nextTier) {
          applyQualitySettings(nextTier, false);
          const nextLabel = QUALITY_PRESETS[nextTier].label;
          searchBar?.showToast(`FPS below 45 for 3s — lowered quality to ${nextLabel}`);
        }
      }
    }

    // Update stats DOM at most 4 times per second (>= 250 ms)
    if (statsPanelVisible && now - lastStatsUpdateTime >= 250) {
      lastStatsUpdateTime = now;
      updateStatsDOM();
    }
  });
}

function updateStatsDOM(): void {
  statsFpsVal.textContent = `${currentFps} FPS`;
  statsFrameTimeVal.textContent = `${currentFrameTimeMs.toFixed(1)} ms`;
  statsSplatsVal.textContent = expectedSplatsCount > 0
    ? `${loadedSplatsCount.toLocaleString()} / ${expectedSplatsCount.toLocaleString()}`
    : `${loadedSplatsCount.toLocaleString()}`;
  statsFileVal.textContent = loadedFileName;
  statsLoadTimeVal.textContent = loadDurationMs < 1000
    ? `${Math.round(loadDurationMs)} ms`
    : `${(loadDurationMs / 1000).toFixed(2)} s`;
  statsPosVal.textContent = `X: ${camera.position.x.toFixed(2)}, Y: ${camera.position.y.toFixed(2)}, Z: ${camera.position.z.toFixed(2)}`;
  statsYawVal.textContent = `${controls.currentYawDeg.toFixed(1)}° (North = -Z)`;
  statsQualityVal.textContent = QUALITY_PRESETS[activeQualityTier].label;
  if (statsBrightnessVal) {
    statsBrightnessVal.textContent = `${activeBrightness.toFixed(1)}x`;
  }
  statsWalkableVal.textContent = controls.limitToWalkable ? "ON" : "OFF";
  statsCollisionVal.textContent = currentOccupancy ? `ON (r=${controls.playerRadius}m)` : "OFF";
  statsHeadbobVal.textContent = controls.headBobEnabled ? "ON (Key H)" : "OFF (Key H)";
  statsMinimapVal.textContent = minimap.isVisible ? "ON (Key B)" : "OFF (Key B)";
  statsExploreVal.textContent = controls.exploreUnknown ? "ON (Key U)" : "OFF (Key U)";
  const statsPoisVal = document.getElementById("stats-pois");
  if (statsPoisVal && poiOverlay) {
    statsPoisVal.textContent = `${activePOIs.length} (Labels: ${poiOverlay.labelsVisible ? "ON" : "OFF"})`;
  }
}

// Fetch Manifest, Load Occupancy Grid, and Load Splat Assets
async function loadScene() {
  const sceneJsonUrl = `${ASSET_BASE}/scene.json`;
  showLoading("scene.json");

  let manifest: SceneManifest;
  try {
    const res = await fetch(sceneJsonUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    manifest = await res.json();
    currentManifest = manifest;
    expectedSplatsCount = manifest.splat_count || 0;
    controls.setSceneBounds(manifest.bounds);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Viewer] Failed to fetch scene manifest from ${sceneJsonUrl}:`, err);
    showError(sceneJsonUrl, `Failed to fetch scene.json: ${msg}`);
    return;
  }

  // Load Occupancy Grid for Phase 8 Movement Constraints and Minimap
  const occJsonUrl = `${ASSET_BASE}/occupancy.json`;
  try {
    console.log(`[Viewer] Loading occupancy grid from ${occJsonUrl}`);
    const occRes = await fetch(occJsonUrl);
    if (occRes.ok) {
      const occData = await occRes.json();
      currentOccupancy = occData as OccupancyGrid;
      controls.setGrid(currentOccupancy);
      minimap.setGrid(currentOccupancy);
      routeRenderer.setOccupancy(currentOccupancy);
      console.log(
        `[Viewer] Occupancy grid loaded: ${occData.width}x${occData.height} cells, ` +
        `cell_size=${occData.cell_size}m, origin=[${occData.origin.join(", ")}], ` +
        `inflation=${occData.inflation_radius_m}m`
      );
    } else {
      console.warn(`[Viewer] Occupancy grid not found at ${occJsonUrl} (HTTP ${occRes.status}). Proceeding without collision.`);
    }
  } catch (occErr) {
    console.warn(`[Viewer] Failed to load occupancy grid from ${occJsonUrl}:`, occErr);
  }

  // Initialize FirstPersonControls spawn:
  // Use spawn_position x and z, eye height for y (floor_y + EYE_HEIGHT_M = 0 + 1.45 = 1.45m), and spawn_yaw
  const spawnX = manifest.spawn_position[0];
  const spawnZ = manifest.spawn_position[2];
  const spawnYaw = manifest.spawn_yaw;
  controls.setSpawn(spawnX, manifest.floor_y, spawnZ, spawnYaw);

  // Initialize NavGrid from occupancy and spawn point
  if (currentOccupancy) {
    navGrid = new NavGrid(currentOccupancy, [spawnX, spawnZ]);
    poiAuthoring.setNavGrid(navGrid);
    if (searchBar) {
      searchBar.setGrid(navGrid);
    }
  }

  // Load POI Dataset (graceful fallback if missing or invalid)
  const poiJsonUrl = `${ASSET_BASE}/poi.json`;
  try {
    console.log(`[Viewer] Loading POIs from ${poiJsonUrl}`);
    const poiRes = await fetch(poiJsonUrl);
    let serverPoiData: unknown = null;
    if (poiRes.ok) {
      try {
        serverPoiData = await poiRes.json();
      } catch (jsonErr) {
        console.warn(`[Viewer] Failed to parse poi.json from ${poiJsonUrl}:`, jsonErr);
      }
    } else {
      console.warn(`[Viewer] poi.json not found at ${poiJsonUrl} (HTTP ${poiRes.status}). Proceeding without POIs.`);
    }

    // Read optional localStorage draft
    let draftData: unknown = null;
    try {
      const draftStr = localStorage.getItem(LOCAL_STORAGE_POI_DRAFT_KEY);
      if (draftStr) {
        draftData = JSON.parse(draftStr);
      }
    } catch (err) {
      console.warn("[Viewer] Could not read localStorage POI draft:", err);
    }

    // Resolution: published poi.json wins in normal viewing.
    // Drafts are only used during authoring or when poi.json is missing or invalid.
    const isAuthoring = poiAuthoring ? poiAuthoring.isActive() : false;
    const { data: rawPoiData, source } = resolvePOIDataSource(serverPoiData, draftData, isAuthoring);

    if (source === "server") {
      console.log("[Viewer] Loaded official POI definitions from server poi.json");
    } else if (source === "draft") {
      console.log("[Viewer] Loaded POI draft from localStorage (fallback or authoring mode)");
    }

    if (rawPoiData && navGrid) {
      const loadResult = loadPOIs(rawPoiData, navGrid);
      if (loadResult.errors.length > 0) {
        console.warn(`[Viewer] poi.json validation errors:`, loadResult.errors);
      }
      if (loadResult.warnings.length > 0) {
        console.warn(`[Viewer] poi.json warnings:`, loadResult.warnings);
      }
      activePOIs = loadResult.pois;
      console.log(`[Viewer] Successfully loaded ${activePOIs.length} POI(s).`);
    }
  } catch (poiErr) {
    console.warn(`[Viewer] Failed to load/parse poi.json:`, poiErr);
  }

  spatialIndex = new SpatialIndex(activePOIs, 1.0);
  poiOverlay.setPOIs(activePOIs);
  minimap.setPOIs(activePOIs);
  poiAuthoring.setPOIs(activePOIs);
  if (searchBar) {
    searchBar.setPOIs(activePOIs);
  }

  // Identify splat file candidates (dev benchmark can pass ?splatUrl=...)
  const devParams = import.meta.env.DEV ? new URLSearchParams(window.location.search) : null;
  const devSplatUrl = devParams?.get("splatUrl");
  const devLodParam = devParams?.get("lod");
  const devLodOpt = devLodParam === "true" ? true : devLodParam === "quality" ? ("quality" as const) : undefined;

  const spzFileName = manifest.splat_files?.spz || "scene.spz";
  const splatFileName = manifest.splat_files?.splat || manifest.splat_file || "scene.splat";

  const spzUrl = devSplatUrl || `${ASSET_BASE}/${spzFileName}`;
  const splatUrl = `${ASSET_BASE}/${splatFileName}`;

  if (currentSplatMesh) {
    scene.remove(currentSplatMesh);
    currentSplatMesh.dispose();
    currentSplatMesh = null;
  }

  // Attempt 1: Load .spz first
  showLoading(devSplatUrl || spzFileName);
  let loadedMesh: SplatMesh | null = null;
  let fileLoaded = "";
  let durationMs = 0;
  let lastAttemptedUrl = spzUrl;

  const tStartSpz = performance.now();
  try {
    console.log(`[Viewer] Attempting to load primary format .spz from: ${spzUrl}`);
    const mesh = new SplatMesh({
      url: spzUrl,
      ...(devLodOpt !== undefined ? { lod: devLodOpt } : {}),
      onProgress: (ev) => updateProgress(devSplatUrl || spzFileName, ev),
    });
    await mesh.initialized;
    loadedMesh = mesh;
    fileLoaded = devSplatUrl ? devSplatUrl.split("/").pop() || spzFileName : spzFileName;
    durationMs = performance.now() - tStartSpz;
    console.log(`[Viewer] Successfully loaded .spz in ${durationMs.toFixed(1)} ms`);
  } catch (spzError) {
    console.warn(`[Viewer] .spz loading failed from ${spzUrl}.`, spzError);

    // Keep .splat fallback only for local dev (when ASSET_BASE is local "/scene" and not production)
    const isLocalDev = !import.meta.env.PROD && (ASSET_BASE === "/scene" || !ASSET_BASE.startsWith("http"));
    if (!isLocalDev) {
      console.error(`[Viewer] .spz loading failed in production from ${spzUrl}:`, spzError);
      const msg = spzError instanceof Error ? spzError.message : String(spzError);
      showError(spzUrl, `Failed to load scene splat (.spz): ${msg}`);
      return;
    }

    // Attempt 2: Fall back to .splat
    showLoading(splatFileName);
    lastAttemptedUrl = splatUrl;
    const tStartSplat = performance.now();
    try {
      console.log(`[Viewer] Attempting to load fallback format .splat from: ${splatUrl}`);
      const fallbackMesh = new SplatMesh({
        url: splatUrl,
        onProgress: (ev) => updateProgress(splatFileName, ev),
      });
      await fallbackMesh.initialized;
      loadedMesh = fallbackMesh;
      fileLoaded = splatFileName;
      durationMs = performance.now() - tStartSplat;
      console.log(`[Viewer] Successfully loaded fallback .splat in ${durationMs.toFixed(1)} ms`);
    } catch (splatError) {
      console.error(`[Viewer] Both .spz and .splat failed to load.`, splatError);
      const msg = splatError instanceof Error ? splatError.message : String(splatError);
      showError(lastAttemptedUrl, `Failed to load splat files (${spzFileName} and fallback ${splatFileName}): ${msg}`);
      return;
    }
  }

  hideLoading();

  if (!loadedMesh) {
    showError(lastAttemptedUrl, "Unknown error: Splat mesh was not created.");
    return;
  }

  currentSplatMesh = loadedMesh;

  // Apply splat_rotation_euler from scene.json (never negate axes)
  const euler = manifest.splat_rotation_euler || [0, 0, 0];
  currentSplatMesh.rotation.set(euler[0], euler[1], euler[2], "XYZ");
  console.log(`[Viewer] Applied splat_rotation_euler: [${euler.join(", ")}]`);

  // Add splat to scene and apply saved brightness + quality
  scene.add(currentSplatMesh);
  applyBrightness(activeBrightness);
  applyQualitySettings(activeQualityTier, false);

  // Splat count verification
  const count = currentSplatMesh.numSplats ?? (currentSplatMesh.splats ? currentSplatMesh.splats.getNumSplats() : 0);
  loadedSplatsCount = count;
  loadedFileName = fileLoaded;
  loadDurationMs = durationMs;

  console.log(`[Viewer] Loaded Gaussian count: ${count.toLocaleString()} (scene.json expected: ${expectedSplatsCount.toLocaleString()})`);

  // Update stats panel values
  updateStatsDOM();

  // Route Visuals A/B Test automated runner (Phase 15)
  if (typeof window !== "undefined") {
    (window as any).__runRouteVisualsTest = async () => {
      console.log("[RouteVisuals] Starting automated A/B route visual tests...");
      controls.teleportTo(1.771, 1.45, 3.523, 0.45, -0.25);

      const targetPOI = activePOIs.find((p) => p.name === "bench") || activePOIs[0];
      if (targetPOI && navController) {
        navController.startNavigation(targetPOI);
      }

      const captureCanvas = (): string => {
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL("image/png");
      };

      const save = async (name: string, dataUrl: string) => {
        try {
          await fetch("/api/save-screenshot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, data: dataUrl }),
          });
          console.log(`[RouteVisuals] Saved ${name}`);
        } catch (e) {
          console.error(`[RouteVisuals] Failed to save ${name}`, e);
        }
      };

      await new Promise((r) => setTimeout(r, 600));

      // A. Chevrons: transparent = true vs false at same camera pose
      routeRenderer.setMaterialConfig({ transparent: true, ribbonDepthTest: false });
      renderer.render(scene, camera);
      await save("chevrons_transparent_true.png", captureCanvas());

      routeRenderer.setMaterialConfig({ transparent: false, ribbonDepthTest: false });
      renderer.render(scene, camera);
      await save("chevrons_transparent_false.png", captureCanvas());

      // B. Ribbon: depthTest = true vs false at same camera pose
      routeRenderer.setMaterialConfig({ transparent: false, ribbonDepthTest: true });
      renderer.render(scene, camera);
      await save("ribbon_depthTest_on.png", captureCanvas());

      routeRenderer.setMaterialConfig({ transparent: false, ribbonDepthTest: false });
      renderer.render(scene, camera);
      await save("ribbon_depthTest_off.png", captureCanvas());

      // C. Both routes rendered together (cyan forward + amber return)
      if (navController) {
        navController.setDirectionMode("both");
      }
      renderer.render(scene, camera);
      await save("both_routes_overview.png", captureCanvas());

      // D. Beacon proximity fade (< 3m from destination)
      if (targetPOI) {
        controls.teleportTo(targetPOI.anchor.x, 1.45, targetPOI.anchor.z - 1.8, 0, -0.1);
        routeRenderer.update(10, performance.now(), undefined, camera.position);
      }
      renderer.render(scene, camera);
      await save("beacon_proximity_fade.png", captureCanvas());

      // Save Telemetry report
      try {
        await fetch("/api/save-screenshot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "telemetry.json",
            json: {
              fps: currentFps,
              frameTimeMs: currentFrameTimeMs,
              splats: loadedSplatsCount,
              quality: QUALITY_PRESETS[activeQualityTier].label,
              timestamp: new Date().toISOString(),
            },
          }),
        });
      } catch (e) {
        console.error("[RouteVisuals] Failed to save telemetry.json", e);
      }

      // Restore preferred crisper settings: transparent: false, depthTest: false
      routeRenderer.setMaterialConfig({ transparent: false, ribbonDepthTest: false });
      if (navController) {
        navController.setDirectionMode("forward");
      }
      controls.teleportTo(1.771, 1.45, 3.523, 0, 0);
      console.log("[RouteVisuals] All A/B test screenshots and telemetry saved successfully!");
    };

    if (window.location.search.includes("routeTests=true")) {
      setTimeout(() => {
        (window as any).__runRouteVisualsTest();
      }, 1500);
    }

    // Phase 15b: Forward / Backward / Both same-pose screenshots & F3 telemetry
    (window as any).__runRouteArrowScreenshots = async (tag: "before" | "after") => {
      const targetPOI = activePOIs.find((p) => p.name === "bench") || activePOIs[0];
      if (!targetPOI || !navController) return;

      const pose: [number, number, number, number, number] = [1.771, 1.45, 3.523, 0.45, -0.25];
      const save = async (name: string, payload: { data?: string; json?: unknown }) => {
        await fetch("/api/save-screenshot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, ...payload }),
        });
      };

      // 1. Plan forward from spawn (1.771, 3.523) -> bench
      controls.teleportTo(...pose);
      navController.startNavigation(targetPOI);
      // Plan return from bench -> spawn so return path exists without changing camera origin
      navController.planReturnRoute({ x: targetPOI.anchor.x, z: targetPOI.anchor.z });

      // Forward
      navController.setDirectionMode("forward");
      controls.teleportTo(...pose);
      await new Promise((r) => setTimeout(r, 400));
      renderer.render(scene, camera);
      await save(`${tag}_forward.png`, { data: renderer.domElement.toDataURL("image/png") });

      // Backward
      navController.setDirectionMode("backward");
      controls.teleportTo(...pose);
      await new Promise((r) => setTimeout(r, 400));
      renderer.render(scene, camera);
      await save(`${tag}_backward.png`, { data: renderer.domElement.toDataURL("image/png") });

      // Both
      navController.setDirectionMode("both");
      controls.teleportTo(...pose);
      await new Promise((r) => setTimeout(r, 400));
      renderer.render(scene, camera);
      await save(`${tag}_both.png`, { data: renderer.domElement.toDataURL("image/png") });

      // Wait briefly to sample fresh FPS under Both rendering
      await new Promise((r) => setTimeout(r, 700));
      await save(`telemetry_${tag}.json`, {
        json: {
          tag,
          fps: currentFps,
          frameTimeMs: currentFrameTimeMs,
          splats: loadedSplatsCount,
          quality: QUALITY_PRESETS[activeQualityTier].label,
          timestamp: new Date().toISOString(),
        },
      });
      console.log(`[ArrowBench] Captured ${tag}_forward/backward/both and telemetry_${tag}.json`);
    };

    if (window.location.search.includes("arrowBench=before")) {
      setTimeout(() => (window as any).__runRouteArrowScreenshots("before"), 1800);
    } else if (window.location.search.includes("arrowBench=after")) {
      setTimeout(() => (window as any).__runRouteArrowScreenshots("after"), 1800);
    }

    if (import.meta.env.DEV) {
      (window as any).__qualityBench = {
        getState: () => {
          const gl = renderer.getContext();
          const attrs = gl.getContextAttributes();
          const bg = scene.background instanceof THREE.Color ? `#${scene.background.getHexString()}` : "";
          return {
            fps: currentFps,
            frameTimeMs: Number(currentFrameTimeMs.toFixed(2)),
            qualityTier: activeQualityTier,
            pixelRatio: renderer.getPixelRatio(),
            devicePixelRatio: window.devicePixelRatio,
            drawingBuffer: [renderer.domElement.width, renderer.domElement.height],
            renderSize: [spark.renderSize.x, spark.renderSize.y],
            activeSplats: spark.activeSplats,
            numSplats: currentSplatMesh?.numSplats ?? 0,
            hasLodSplats: Boolean(currentSplatMesh?.packedSplats?.lodSplats),
            lodInstancesSize: spark.lodInstances.size,
            enableLod: spark.enableLod,
            lodSplatScale: spark.lodSplatScale,
            lodRenderScale: spark.lodRenderScale,
            lodInflate: spark.lodInflate,
            maxStdDev: spark.maxStdDev,
            blurAmount: spark.blurAmount,
            preBlurAmount: spark.preBlurAmount,
            focalAdjustment: spark.focalAdjustment,
            minSortIntervalMs: spark.minSortIntervalMs,
            sortRadial: spark.sortRadial,
            sorting: spark.sorting,
            maxSh: currentSplatMesh?.maxSh ?? -1,
            fileLoaded: loadedFileName,
            loadDurationMs: Math.round(loadDurationMs),
            antialias: Boolean(attrs?.antialias),
            outputColorSpace: renderer.outputColorSpace,
            toneMapping: renderer.toneMapping,
            toneMappingExposure: renderer.toneMappingExposure,
            bgHex: bg,
            recolor: currentSplatMesh ? [currentSplatMesh.recolor.r, currentSplatMesh.recolor.g, currentSplatMesh.recolor.b] : null,
          };
        },
        setFreeRoamPose: (x: number, y: number, z: number, yaw: number, pitch: number) => {
          startOverlay.classList.add("hidden");
          crosshair.classList.remove("visible");
          if (poiOverlay.labelsVisible) poiOverlay.toggleLabels();
          controls.teleportTo(x, y, z, yaw, pitch);
          renderer.render(scene, camera);
        },
        setQuality: (tier: QualityTier, dprCap?: number) => {
          applyQualitySettings(tier);
          if (dprCap !== undefined) {
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap) * QUALITY_PRESETS[tier].resScale);
          }
          renderer.render(scene, camera);
        },
        setSparkParams: (opts: {
          maxStdDev?: number;
          blurAmount?: number;
          preBlurAmount?: number;
          focalAdjustment?: number;
          lodInflate?: boolean;
          enableLod?: boolean;
          lodSplatScale?: number;
          lodRenderScale?: number;
          maxSh?: number;
          recolorScalar?: number;
          bgHex?: number;
          uExposure?: number;
          uGamma?: number;
          toneMappingExposure?: number;
          toneMapping?: THREE.ToneMapping;
        }) => {
          if (opts.maxStdDev !== undefined) spark.maxStdDev = opts.maxStdDev;
          if (opts.blurAmount !== undefined) spark.blurAmount = opts.blurAmount;
          if (opts.preBlurAmount !== undefined) spark.preBlurAmount = opts.preBlurAmount;
          if (opts.focalAdjustment !== undefined) spark.focalAdjustment = opts.focalAdjustment;
          if (opts.lodInflate !== undefined) spark.lodInflate = opts.lodInflate;
          if (opts.enableLod !== undefined) spark.enableLod = opts.enableLod;
          if (opts.lodSplatScale !== undefined) spark.lodSplatScale = opts.lodSplatScale;
          if (opts.lodRenderScale !== undefined) spark.lodRenderScale = opts.lodRenderScale;
          if (opts.maxSh !== undefined && currentSplatMesh) {
            currentSplatMesh.maxSh = opts.maxSh;
            currentSplatMesh.updateGenerator();
          }
          if (opts.recolorScalar !== undefined && currentSplatMesh) {
            currentSplatMesh.recolor.setScalar(opts.recolorScalar);
          }
          if (opts.bgHex !== undefined) {
            scene.background = new THREE.Color(opts.bgHex);
          }
          if (opts.uExposure !== undefined && (spark.uniforms as any).uExposure) {
            (spark.uniforms as any).uExposure.value = opts.uExposure;
          }
          if (opts.uGamma !== undefined && (spark.uniforms as any).uGamma) {
            (spark.uniforms as any).uGamma.value = opts.uGamma;
          }
          if (opts.toneMapping !== undefined) renderer.toneMapping = opts.toneMapping;
          if (opts.toneMappingExposure !== undefined) renderer.toneMappingExposure = opts.toneMappingExposure;
          spark.setDirty();
          renderer.render(scene, camera);
        },
        dispatchWalkKey: (down: boolean) => {
          window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code: "KeyW", key: "w" }));
        },
        captureAndAnalyze: async (saveName?: string) => {
          renderer.render(scene, camera);
          // Read 2D offscreen copy BEFORE any async await so the WebGL backbuffer is still populated
          const c = document.createElement("canvas");
          const w = Math.min(640, renderer.domElement.width);
          const h = Math.round((w * renderer.domElement.height) / Math.max(1, renderer.domElement.width));
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(renderer.domElement, 0, 0, w, h);
          const d = ctx.getImageData(0, 0, w, h).data;
          const dataUrl = renderer.domElement.toDataURL("image/png");
          if (saveName) {
            await fetch("/api/save-screenshot", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: saveName, data: dataUrl, dir: "quality-tests" }),
            });
          }
          let sum = 0;
          let fgSum = 0;
          let fgCnt = 0;
          let lapSum = 0;
          let lapCnt = 0;
          const luma = new Float32Array(w * h);
          for (let i = 0; i < w * h; i++) {
            const r = d[i * 4];
            const g = d[i * 4 + 1];
            const b = d[i * 4 + 2];
            const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            luma[i] = y;
            sum += (r + g + b) / 3;
            if (r > 20 || g > 20 || b > 20) {
              fgSum += (r + g + b) / 3;
              fgCnt++;
            }
          }
          for (let py = 1; py < h - 1; py++) {
            for (let px = 1; px < w - 1; px++) {
              const idx = py * w + px;
              const lap = 4 * luma[idx] - luma[idx - 1] - luma[idx + 1] - luma[idx - w] - luma[idx + w];
              lapSum += lap * lap;
              lapCnt++;
            }
          }
          return {
            meanRgb: Number((sum / (w * h)).toFixed(2)),
            fgMeanRgb: fgCnt ? Number((fgSum / fgCnt).toFixed(2)) : 0,
            fgPct: Number(((fgCnt * 100) / (w * h)).toFixed(1)),
            laplacianVar: Number((lapSum / Math.max(1, lapCnt)).toFixed(2)),
          };
        },
        waitFrames: async (n = 30) => {
          for (let i = 0; i < n; i++) {
            await new Promise((r) => requestAnimationFrame(r));
          }
        },
      };
    }
  }
}

// Setup Retry Button
retryBtn.addEventListener("click", () => {
  if (window.location.search) {
    window.history.replaceState({}, "", window.location.pathname);
  }
  errorOverlay.classList.add("hidden");
  loadScene();
});

// Start Application
initGraphics();
loadScene();
