export type QualityTier = "low" | "med" | "high";

export interface QualityConfig {
  name: QualityTier;
  label: string;
  resScale: number;
  dprCap: number;
  sparkLodSplatScale: number;
  sparkLodRenderScale: number;
  sparkMaxStdDev: number;
  sparkBlurAmount: number;
  sparkEnableLod: boolean;
}

export const DEFAULT_QUALITY_TIER: QualityTier = "high";

export const QUALITY_PRESETS: Record<QualityTier, QualityConfig> = {
  low: {
    name: "low",
    label: "Low (0.5x)",
    resScale: 0.5,
    dprCap: 1.5,
    sparkLodSplatScale: 0.5,
    sparkLodRenderScale: 2.0,
    sparkMaxStdDev: 2.0,
    sparkBlurAmount: 0.3,
    sparkEnableLod: true,
  },
  med: {
    name: "med",
    label: "Med (0.75x)",
    resScale: 0.75,
    dprCap: 1.5,
    sparkLodSplatScale: 0.75,
    sparkLodRenderScale: 1.5,
    sparkMaxStdDev: 2.45,
    sparkBlurAmount: 0.22,
    sparkEnableLod: true,
  },
  high: {
    name: "high",
    label: "High (1.0x)",
    resScale: 1.0,
    dprCap: 2.0,
    sparkLodSplatScale: 1.0,
    sparkLodRenderScale: 1.0,
    sparkMaxStdDev: Math.sqrt(8), // Spark default ~2.828
    sparkBlurAmount: 0.15, // Sharper without subpixel shimmer
    sparkEnableLod: false, // Keep all splats at full detail on High
  },
};

export const DEFAULT_BRIGHTNESS = 1.8;
export const MIN_BRIGHTNESS = 0.6;
export const MAX_BRIGHTNESS = 2.4;
export const BRIGHTNESS_STEP = 0.1;

export function clampBrightness(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BRIGHTNESS;
  const clamped = Math.max(MIN_BRIGHTNESS, Math.min(MAX_BRIGHTNESS, value));
  return Math.round(clamped * 100) / 100;
}

export function stepQualityDown(tier: QualityTier): QualityTier | null {
  if (tier === "high") return "med";
  if (tier === "med") return "low";
  return null;
}

/**
 * Monitors frame rate and triggers a one-step quality downgrade if FPS stays
 * strictly below threshold (default 45 FPS) continuously for sustainedMs (default 3000 ms).
 */
export class AutoQualityMonitor {
  readonly lowFpsThreshold: number;
  readonly sustainedMs: number;
  readonly graceMs: number;

  private _lowFpsAccumMs = 0;
  private _graceRemainingMs: number;

  constructor(
    lowFpsThreshold = 45,
    sustainedMs = 3000,
    graceMs = 2000
  ) {
    this.lowFpsThreshold = lowFpsThreshold;
    this.sustainedMs = sustainedMs;
    this.graceMs = graceMs;
    this._graceRemainingMs = graceMs;
  }

  get lowFpsAccumulatedMs(): number {
    return this._lowFpsAccumMs;
  }

  reset(withGrace = true): void {
    this._lowFpsAccumMs = 0;
    this._graceRemainingMs = withGrace ? this.graceMs : 0;
  }

  /**
   * Advance monitor by elapsed intervalMs at measured fps.
   * Returns the downgraded tier if a downgrade should occur, otherwise null.
   */
  update(fps: number, intervalMs: number, currentTier: QualityTier): QualityTier | null {
    if (intervalMs <= 0 || !Number.isFinite(fps)) return null;

    if (this._graceRemainingMs > 0) {
      this._graceRemainingMs = Math.max(0, this._graceRemainingMs - intervalMs);
      return null;
    }

    if (currentTier === "low") {
      this._lowFpsAccumMs = 0;
      return null;
    }

    if (fps < this.lowFpsThreshold) {
      this._lowFpsAccumMs += intervalMs;
      if (this._lowFpsAccumMs >= this.sustainedMs) {
        const next = stepQualityDown(currentTier);
        this.reset(true);
        return next;
      }
    } else {
      this._lowFpsAccumMs = 0;
    }

    return null;
  }
}
