import { describe, expect, it } from "vitest";
import {
  AutoQualityMonitor,
  clampBrightness,
  DEFAULT_BRIGHTNESS,
  DEFAULT_QUALITY_TIER,
  MAX_BRIGHTNESS,
  MIN_BRIGHTNESS,
  QUALITY_PRESETS,
  stepQualityDown,
} from "../src/quality";

describe("Phase 15d: Render Quality Presets, Brightness & Auto-Downgrade", () => {
  it("defaults to High quality with crisp High preset values", () => {
    expect(DEFAULT_QUALITY_TIER).toBe("high");
    const high = QUALITY_PRESETS.high;
    expect(high.resScale).toBe(1.0);
    expect(high.dprCap).toBe(2.0);
    expect(high.sparkEnableLod).toBe(false);
    expect(high.sparkBlurAmount).toBe(0.15);
    expect(high.sparkMaxStdDev).toBeCloseTo(Math.sqrt(8), 4);
  });

  it("clamps brightness safely around default 1.8x", () => {
    expect(DEFAULT_BRIGHTNESS).toBe(1.8);
    expect(clampBrightness(0.1)).toBe(MIN_BRIGHTNESS);
    expect(clampBrightness(5.0)).toBe(MAX_BRIGHTNESS);
    expect(clampBrightness(1.4)).toBe(1.4);
    expect(clampBrightness(Number.NaN)).toBe(DEFAULT_BRIGHTNESS);
  });

  it("steps quality down high -> med -> low -> null", () => {
    expect(stepQualityDown("high")).toBe("med");
    expect(stepQualityDown("med")).toBe("low");
    expect(stepQualityDown("low")).toBeNull();
  });

  it("auto-lowers one step only after FPS stays below 45 for 3s past grace window", () => {
    const mon = new AutoQualityMonitor(45, 3000, 1000);

    // Grace period (1000 ms) ignored even at low FPS
    expect(mon.update(20, 500, "high")).toBeNull();
    expect(mon.update(20, 500, "high")).toBeNull();
    expect(mon.lowFpsAccumulatedMs).toBe(0);

    // Accumulate 2.5 s (< 3 s)
    expect(mon.update(38, 1500, "high")).toBeNull();
    expect(mon.update(44, 1000, "high")).toBeNull();
    expect(mon.lowFpsAccumulatedMs).toBe(2500);

    // Hit 3.0 s -> downgrade high -> med
    expect(mon.update(40, 500, "high")).toBe("med");
    expect(mon.lowFpsAccumulatedMs).toBe(0);

    // After downgrade, grace period resets; another 1000ms + 3000ms low triggers med -> low
    expect(mon.update(30, 1000, "med")).toBeNull();
    expect(mon.update(30, 3000, "med")).toBe("low");
    expect(mon.update(10, 5000, "low")).toBeNull();
  });

  it("resets sustained low-FPS timer when FPS recovers >= 45", () => {
    const mon = new AutoQualityMonitor(45, 3000, 0);
    expect(mon.update(35, 2500, "high")).toBeNull();
    expect(mon.lowFpsAccumulatedMs).toBe(2500);

    // Recovery frame >= 45 clears accumulator
    expect(mon.update(45, 500, "high")).toBeNull();
    expect(mon.lowFpsAccumulatedMs).toBe(0);

    // Another 2500ms low does not trigger yet
    expect(mon.update(30, 2500, "high")).toBeNull();
    expect(mon.lowFpsAccumulatedMs).toBe(2500);
  });
});
