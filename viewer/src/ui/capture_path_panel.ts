/**
 * capture_path_panel.ts
 * "Capture Path" HUD panel with:
 *   - Direction chips: Forward / Backward / Both
 *   - "Follow capture path" (key X, A -> D) and "Follow in reverse" (key Y, D -> A)
 *   - "Keep capture gaze" toggle (default OFF; camera looks in original capture direction while moving backward)
 *   - Leg readout: "Leg B to C", distance & ETA per leg and total
 *   - Clear button (C)
 */

import {
  CapturePathDirection,
  CapturePathStatus,
  CapturePathViewMode,
  LegInfo,
} from "../nav/capture_path";

export interface CapturePathPanelCallbacks {
  onFollowForward?: () => void;
  onFollowReverse?: () => void;
  onViewModeChange?: (mode: CapturePathViewMode) => void;
  onToggleAutoWalk?: () => void;
  onClear?: () => void;
  onToggleKeepGaze?: () => void;
}

export class CapturePathPanel {
  readonly container: HTMLDivElement;
  private _callbacks: CapturePathPanelCallbacks;

  private _statusEl: HTMLElement;
  private _legRowEl: HTMLElement;
  private _legTextEl: HTMLElement;
  private _totalTextEl: HTMLElement;
  private _btnFwd: HTMLButtonElement;
  private _btnRev: HTMLButtonElement;
  private _btnClear: HTMLButtonElement;
  private _btnGaze: HTMLButtonElement;
  private _gazeIndicatorEl: HTMLElement;
  private _arrivalEl: HTMLElement;
  private _arrivalTextEl: HTMLElement;
  private _progressFillEl: HTMLElement;

  private _chipForwardEl: HTMLButtonElement;
  private _chipBackwardEl: HTMLButtonElement;
  private _chipBothEl: HTMLButtonElement;

  constructor(callbacks: CapturePathPanelCallbacks = {}) {
    this._callbacks = callbacks;

    this.container = document.createElement("div");
    this.container.id = "capture-path-panel";
    this.container.className = "capture-path-panel hidden";

    this.container.innerHTML = `
      <div class="cp-card" id="cp-card">
        <div class="cp-header">
          <span class="cp-icon" aria-hidden="true">🧭</span>
          <span class="cp-title">Capture Path</span>
        </div>

        <div class="guidance-direction-chips" id="cp-direction-chips">
          <button type="button" class="guidance-chip active" id="cp-chip-forward" data-dir="forward">Forward</button>
          <button type="button" class="guidance-chip" id="cp-chip-backward" data-dir="backward">Backward</button>
          <button type="button" class="guidance-chip" id="cp-chip-both" data-dir="both">Both</button>
        </div>

        <div class="cp-status-row">
          <span class="cp-status-text" id="cp-status-text">Loaded</span>
        </div>

        <div class="cp-leg-row hidden" id="cp-leg-row">
          <div class="cp-leg-text" id="cp-leg-text">Leg A to B</div>
          <div class="cp-leg-text" id="cp-total-text">Total: 0.0 m</div>
        </div>

        <div class="cp-progress-track">
          <div class="cp-progress-fill" id="cp-progress-fill" style="width:0%"></div>
        </div>

        <div class="cp-actions-row">
          <button type="button" class="btn-cp btn-cp-fwd" id="btn-cp-fwd" title="Follow capture path A to D (Key X)">
            <span class="btn-label">Follow capture path</span>
            <kbd class="btn-kbd">X</kbd>
          </button>
          <button type="button" class="btn-cp btn-cp-rev" id="btn-cp-rev" title="Follow in reverse D to A (Key Y)">
            <span class="btn-label">Follow in reverse</span>
            <kbd class="btn-kbd">Y</kbd>
          </button>
          <button type="button" class="btn-cp btn-cp-clear" id="btn-cp-clear" title="Clear (Key C)">
            <span class="btn-label">Clear</span>
            <kbd class="btn-kbd">C</kbd>
          </button>
        </div>

        <div class="cp-gaze-row">
          <button type="button" class="btn-cp-gaze" id="btn-cp-gaze" title="Keep capture gaze: look in original capture direction while moving backward">
            <span id="cp-gaze-indicator">[OFF] Keep capture gaze (reverse look-ahead)</span>
          </button>
        </div>

        <div class="cp-arrival-banner hidden" id="cp-arrival-banner">
          <span class="arrival-icon">🏁</span>
          <span id="cp-arrival-text">Arrived!</span>
        </div>
      </div>
    `;

    document.body.appendChild(this.container);

    this._statusEl = this.container.querySelector("#cp-status-text") as HTMLElement;
    this._legRowEl = this.container.querySelector("#cp-leg-row") as HTMLElement;
    this._legTextEl = this.container.querySelector("#cp-leg-text") as HTMLElement;
    this._totalTextEl = this.container.querySelector("#cp-total-text") as HTMLElement;
    this._progressFillEl = this.container.querySelector("#cp-progress-fill") as HTMLElement;
    this._btnFwd = this.container.querySelector("#btn-cp-fwd") as HTMLButtonElement;
    this._btnRev = this.container.querySelector("#btn-cp-rev") as HTMLButtonElement;
    this._btnClear = this.container.querySelector("#btn-cp-clear") as HTMLButtonElement;
    this._btnGaze = this.container.querySelector("#btn-cp-gaze") as HTMLButtonElement;
    this._gazeIndicatorEl = this.container.querySelector("#cp-gaze-indicator") as HTMLElement;
    this._arrivalEl = this.container.querySelector("#cp-arrival-banner") as HTMLElement;
    this._arrivalTextEl = this.container.querySelector("#cp-arrival-text") as HTMLElement;

    this._chipForwardEl = this.container.querySelector("#cp-chip-forward") as HTMLButtonElement;
    this._chipBackwardEl = this.container.querySelector("#cp-chip-backward") as HTMLButtonElement;
    this._chipBothEl = this.container.querySelector("#cp-chip-both") as HTMLButtonElement;

    this._setupEvents();
  }

  private _setupEvents(): void {
    this._btnFwd.addEventListener("click", (e) => {
      e.stopPropagation();
      this._callbacks.onFollowForward?.();
    });
    this._btnRev.addEventListener("click", (e) => {
      e.stopPropagation();
      this._callbacks.onFollowReverse?.();
    });
    this._btnClear.addEventListener("click", (e) => {
      e.stopPropagation();
      this._callbacks.onClear?.();
    });
    this._btnGaze.addEventListener("click", (e) => {
      e.stopPropagation();
      this._callbacks.onToggleKeepGaze?.();
    });

    const chips: Array<{ el: HTMLButtonElement; mode: CapturePathViewMode }> = [
      { el: this._chipForwardEl, mode: "forward" },
      { el: this._chipBackwardEl, mode: "backward" },
      { el: this._chipBothEl, mode: "both" },
    ];
    for (const { el, mode } of chips) {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setViewChip(mode);
        this._callbacks.onViewModeChange?.(mode);
      });
    }
  }

  show(): void {
    this.container.classList.remove("hidden");
  }

  hide(): void {
    this.container.classList.add("hidden");
  }

  setViewChip(mode: CapturePathViewMode): void {
    this._chipForwardEl.classList.toggle("active", mode === "forward");
    this._chipBackwardEl.classList.toggle("active", mode === "backward");
    this._chipBothEl.classList.toggle("active", mode === "both");
  }

  setLoaded(totalLengthM: number, waypointCount: number): void {
    this._statusEl.textContent = `${waypointCount} waypoints | ${totalLengthM.toFixed(1)} m total`;
    this._statusEl.style.color = "";
    this._progressFillEl.style.width = "0%";
    this._arrivalEl.classList.add("hidden");
    this._legRowEl.classList.add("hidden");
  }

  updateFollowing(
    status: CapturePathStatus,
    direction: CapturePathDirection,
    viewMode: CapturePathViewMode,
    legInfo: LegInfo | null,
    keepGaze: boolean
  ): void {
    this.setViewChip(viewMode);

    if (legInfo) {
      const pct =
        legInfo.totalDistanceM > 0
          ? Math.min(100, (100 * (legInfo.totalDistanceM - legInfo.remainingM)) / legInfo.totalDistanceM)
          : 0;
      this._progressFillEl.style.width = `${pct.toFixed(1)}%`;
      this._legTextEl.textContent =
        `Leg ${legInfo.fromLabel} to ${legInfo.toLabel} (${legInfo.legIndex + 1}/${legInfo.totalLegs}) | ` +
        `${legInfo.legRemainingM.toFixed(1)} m (~${Math.ceil(legInfo.legRemainingEtaS)} s)`;
      this._totalTextEl.textContent =
        `Total remaining: ${legInfo.remainingM.toFixed(1)} m / ${legInfo.totalDistanceM.toFixed(1)} m (~${Math.ceil(legInfo.remainingEtaS)} s)`;
      this._legRowEl.classList.remove("hidden");
    } else {
      this._legRowEl.classList.add("hidden");
    }

    if (status === "following") {
      const dirLabel = direction === "forward" ? "Forward" : "Reverse";
      this._statusEl.textContent = `Following (${dirLabel}) -- G to pause`;
      this._statusEl.style.color = direction === "forward" ? "#00e5ff" : "#ffb000";
    } else if (status === "paused") {
      this._statusEl.textContent = "Paused -- G to continue across legs";
      this._statusEl.style.color = "#cbd5e1";
    } else if (status === "arrived") {
      this._statusEl.textContent = "Arrived!";
      this._statusEl.style.color = "#22c55e";
    } else {
      this._statusEl.textContent = "Ready";
      this._statusEl.style.color = "";
    }

    if (status === "arrived") {
      this._arrivalEl.classList.remove("hidden");
      this._arrivalTextEl.textContent =
        direction === "forward"
          ? "Arrived at end! Press Y to follow in reverse."
          : "Returned to start! Press X to follow forward.";
    } else {
      this._arrivalEl.classList.add("hidden");
    }

    this._gazeIndicatorEl.textContent = keepGaze
      ? "[ON] Keep capture gaze (original camera view)"
      : "[OFF] Keep capture gaze (reverse look-ahead)";
    this._gazeIndicatorEl.style.color = keepGaze ? "#ffb000" : "#94a3b8";
  }
}
