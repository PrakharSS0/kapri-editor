import { useState } from "react";
import {
  Check,
  Crop,
  Eye,
  Move,
  PenTool,
  RotateCcw,
  RotateCw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  CROP_PRESETS,
  hasActiveFreeCrop,
  isNeutralCropParams,
  parseCustomAspectRatio,
  type CropParamsData,
  type CropPresetId,
  type CropToolMode,
  type CropTransformKey,
} from "../types/crop";

interface CropPanelProps {
  crop: CropParamsData;
  cropTool: CropToolMode;
  activePreset: CropPresetId;
  customRatioLabel: string;
  croppedDimensions: { width: number; height: number };
  previewCropped: boolean;
  disabled: boolean;
  onSelectCropTool: (tool: CropToolMode) => void;
  onChangeFreeCrop: (
    patch: Partial<
      Pick<
        CropParamsData,
        | "freeCropPoints"
        | "freeCropClosed"
        | "freeCropMode"
        | "freeCropTrimBounds"
      >
    >
  ) => void;
  onSelectPreset: (preset: CropPresetId) => void;
  onApplyCustomRatio: (ratio: number, label: string) => void;
  onSetPreviewCropped: (enabled: boolean) => void;
  onChangeTransform: <K extends CropTransformKey>(
    key: K,
    value: CropParamsData[K]
  ) => void;
  onStepRotation90: (deltaDeg: -90 | 90) => void;
  onResetCrop: () => void;
}

function TransformSlider({
  label,
  value,
  min,
  max,
  step,
  neutral,
  formatValue,
  hint,
  disabled,
  onChange,
  onReset,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  neutral: number;
  formatValue: (v: number) => string;
  hint: string;
  disabled: boolean;
  onChange: (val: number) => void;
  onReset: () => void;
}) {
  const isModified = Math.abs(value - neutral) > 1e-4;
  const pct = ((value - min) / (max - min)) * 100;
  const neutralPct = ((neutral - min) / (max - min)) * 100;
  const fillLeft = Math.min(pct, neutralPct);
  const fillWidth = Math.abs(pct - neutralPct);

  return (
    <div className="group py-2">
      <div className="flex items-center justify-between mb-1.5">
        <button
          type="button"
          disabled={disabled}
          onDoubleClick={onReset}
          title={`${hint} (Double-click to reset)`}
          className="flex items-center gap-1.5 text-xs font-medium text-ink-300 group-hover:text-ink-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>{label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 rounded-full bg-accent-400" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`text-xs font-mono tabular-nums ${
              isModified ? "text-accent-300 font-medium" : "text-ink-500"
            }`}
          >
            {formatValue(value)}
          </span>
          {isModified && (
            <button
              type="button"
              disabled={disabled}
              onClick={onReset}
              title={`Reset ${label}`}
              className="p-0.5 rounded hover:bg-ink-800 text-ink-500 hover:text-ink-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <div
          className="pointer-events-none absolute h-1.5 rounded-full bg-accent-500/75"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        <div
          className="pointer-events-none absolute w-0.5 h-2.5 bg-ink-600 rounded-full"
          style={{ left: `${neutralPct}%`, transform: "translateX(-50%)" }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onDoubleClick={onReset}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          aria-label={label}
          className="kapri-slider w-full bg-ink-800 disabled:opacity-40"
        />
      </div>
    </div>
  );
}

export function CropPanel({
  crop,
  cropTool,
  activePreset,
  customRatioLabel,
  croppedDimensions,
  previewCropped,
  disabled,
  onSelectCropTool,
  onChangeFreeCrop,
  onSelectPreset,
  onApplyCustomRatio,
  onSetPreviewCropped,
  onChangeTransform,
  onStepRotation90,
  onResetCrop,
}: CropPanelProps) {
  const [customInput, setCustomInput] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);

  const hasCropChanges = !isNeutralCropParams(crop);
  const freePoints = crop.freeCropPoints;
  const isFreeShapeClosed = hasActiveFreeCrop(crop);

  const handlePresetClick = (presetId: CropPresetId) => {
    setCustomError(null);
    onSelectPreset(presetId);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCustomAspectRatio(customInput);
    if (!parsed.ok) {
      setCustomError(parsed.error);
      return;
    }
    setCustomError(null);
    setCustomInput(parsed.label);
    onApplyCustomRatio(parsed.ratio, parsed.label);
  };

  const stepZoomZ = (deltaZ: number) => {
    const next = Math.min(1, Math.max(-1, Number((crop.translateZ + deltaZ).toFixed(2))));
    onChangeTransform("translateZ", next);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Sub-header Bar */}
      <div className="h-10 px-4 border-b border-ink-800/70 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-mono text-ink-400">
          Output: {croppedDimensions.width} × {croppedDimensions.height} px
        </span>
        <button
          type="button"
          disabled={disabled || !hasCropChanges}
          onClick={onResetCrop}
          className="text-[11px] font-medium text-ink-400 hover:text-accent-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          Reset Crop
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* 0. Free Crop (Pen Tool) & Crop Tool Selector */}
        <section>
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
              <PenTool className="w-3.5 h-3.5 text-ink-400" />
              <span>Free Crop · Pen Tool</span>
            </div>
            {isFreeShapeClosed && (
              <span className="px-1.5 py-0.5 rounded bg-accent-500/15 border border-accent-500/35 text-[10px] font-mono text-accent-300">
                {freePoints.length} pts
              </span>
            )}
          </div>

          {/* Tool Mode Switcher: Box Crop vs Pen Tool */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectCropTool("box")}
              className={`py-2 px-2.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                cropTool === "box"
                  ? "bg-accent-500/15 border-accent-500 text-accent-300 shadow-xs"
                  : "bg-ink-900/60 border-ink-800 hover:border-ink-700 text-ink-300"
              }`}
            >
              <Crop className="w-3.5 h-3.5 shrink-0" />
              <span>Box Crop</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectCropTool("pen")}
              className={`py-2 px-2.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                cropTool === "pen"
                  ? "bg-accent-500/15 border-accent-500 text-accent-300 shadow-xs"
                  : "bg-ink-900/60 border-ink-800 hover:border-ink-700 text-ink-300"
              }`}
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Pen Tool</span>
            </button>
          </div>

          {/* Pen Tool Workflow & Inside / Outside + Crop / Mask Controls */}
          {(cropTool === "pen" || freePoints.length > 0) && (
            <div className="mt-2.5 p-3 rounded-xl bg-ink-900/50 border border-ink-800/85 space-y-3">
              {/* Path Drawing / Completion Status */}
              {freePoints.length === 0 ? (
                <p className="text-[11px] text-ink-400 leading-relaxed">
                  Click points on the active layer or base image to draw a custom
                  shape, then click the first point to complete it.
                </p>
              ) : !isFreeShapeClosed ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-ink-300 font-medium">
                      Drawing shape ({freePoints.length}{" "}
                      {freePoints.length === 1 ? "point" : "points"})
                    </span>
                    <span className="text-[10px] text-ink-500">
                      {freePoints.length < 3
                        ? `Add ${3 - freePoints.length} more`
                        : "Ready to close"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disabled || freePoints.length < 3}
                      onClick={() => onChangeFreeCrop({ freeCropClosed: true })}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-accent-500 hover:bg-accent-400 text-ink-950 transition-colors disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Complete Shape</span>
                    </button>

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onChangeFreeCrop({
                          freeCropPoints: freePoints.slice(0, -1),
                          freeCropClosed: false,
                        })
                      }
                      title="Undo last point"
                      className="px-2 py-1.5 rounded-lg bg-ink-800 hover:bg-ink-700 border border-ink-700 text-[11px] font-medium text-ink-200 transition-colors cursor-pointer disabled:opacity-40"
                    >
                      Undo
                    </button>

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onChangeFreeCrop({
                          freeCropPoints: [],
                          freeCropClosed: false,
                        })
                      }
                      title="Clear shape"
                      className="p-1.5 rounded-lg bg-ink-800 hover:bg-red-950/70 border border-ink-700 hover:border-red-800/70 text-ink-400 hover:text-red-300 transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-accent-300">
                      Shape complete ({freePoints.length} pts)
                    </span>
                    <div className="flex items-center gap-1">
                      {cropTool !== "pen" && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onSelectCropTool("pen")}
                          className="px-2 py-1 rounded-lg bg-ink-800 hover:bg-ink-700 border border-ink-700 text-[10px] font-medium text-ink-200 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          Edit Points
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          onSelectCropTool("pen");
                          onChangeFreeCrop({ freeCropClosed: false });
                        }}
                        title="Reopen shape to append more points"
                        className="px-2 py-1 rounded-lg bg-ink-800 hover:bg-ink-700 border border-ink-700 text-[10px] font-medium text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        Reopen
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          onChangeFreeCrop({
                            freeCropPoints: [],
                            freeCropClosed: false,
                          })
                        }
                        title="Remove free crop shape"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ink-800 hover:bg-red-950/70 border border-ink-700 hover:border-red-800/70 text-[10px] font-medium text-ink-300 hover:text-red-300 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    </div>
                  </div>
                  {cropTool === "pen" && (
                    <p className="text-[10px] text-ink-500">
                      Drag points to adjust · Click an edge to add a point ·
                      Right-click point to delete
                    </p>
                  )}
                </div>
              )}

              {/* Original (Inside) vs Inverted (Outside) Cropping */}
              <div className="pt-1 border-t border-ink-800/75">
                <div className="text-[11px] font-medium text-ink-300 mb-1.5">
                  Cropping Region
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropMode: "inside" })
                    }
                    className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-40 ${
                      crop.freeCropMode === "inside"
                        ? "bg-accent-500/15 border-accent-500 text-accent-300"
                        : "bg-ink-950/60 border-ink-800 hover:border-ink-700 text-ink-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">
                      Original (Inside)
                    </div>
                    <div className="text-[9px] text-ink-500 mt-0.5">
                      Keep inside shape
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropMode: "outside" })
                    }
                    className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-40 ${
                      crop.freeCropMode === "outside"
                        ? "bg-accent-500/15 border-accent-500 text-accent-300"
                        : "bg-ink-950/60 border-ink-800 hover:border-ink-700 text-ink-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">
                      Inverted (Outside)
                    </div>
                    <div className="text-[9px] text-ink-500 mt-0.5">
                      Keep outside shape
                    </div>
                  </button>
                </div>
              </div>

              {/* Crop Bounds (Trim to Shape) vs Mask Only (Keep Full Frame) */}
              <div className="pt-1 border-t border-ink-800/75">
                <div className="text-[11px] font-medium text-ink-300 mb-1.5">
                  Crop vs Mask Framing
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropTrimBounds: true })
                    }
                    className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-40 ${
                      crop.freeCropTrimBounds
                        ? "bg-accent-500/15 border-accent-500 text-accent-300"
                        : "bg-ink-950/60 border-ink-800 hover:border-ink-700 text-ink-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">
                      Crop to Shape
                    </div>
                    <div className="text-[9px] text-ink-500 mt-0.5">
                      Trim tight bounds
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropTrimBounds: false })
                    }
                    className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-40 ${
                      !crop.freeCropTrimBounds
                        ? "bg-accent-500/15 border-accent-500 text-accent-300"
                        : "bg-ink-950/60 border-ink-800 hover:border-ink-700 text-ink-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">
                      Mask in Place
                    </div>
                    <div className="text-[9px] text-ink-500 mt-0.5">
                      Keep full frame
                    </div>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 1. Cropping & Aspect Ratio Presets */}
        <section>
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
              <Crop className="w-3.5 h-3.5 text-ink-400" />
              <span>Aspect Ratio</span>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {CROP_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePresetClick(preset.id)}
                  className={`py-2 px-1.5 rounded-xl border text-center transition-all cursor-pointer disabled:opacity-40 ${
                    isSelected
                      ? "bg-accent-500/15 border-accent-500 text-accent-300 shadow-xs"
                      : "bg-ink-900/60 border-ink-800 hover:border-ink-700 text-ink-300"
                  }`}
                >
                  <div className="text-xs font-semibold leading-tight">
                    {preset.label}
                  </div>
                  <div className="text-[9px] text-ink-500 mt-0.5 truncate">
                    {preset.sublabel}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Ratio Input (e.g. 1:2, 21:9, 2.39:1) */}
          <form onSubmit={handleApplyCustom} className="mt-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="kapri-custom-ratio"
                className="text-[11px] font-medium text-ink-400"
              >
                Custom Ratio
              </label>
              {activePreset === "custom" && customRatioLabel && (
                <span className="px-1.5 py-0.5 rounded bg-accent-500/15 border border-accent-500/35 text-[10px] font-mono text-accent-300">
                  Active {customRatioLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                id="kapri-custom-ratio"
                type="text"
                value={customInput}
                disabled={disabled}
                onChange={(e) => {
                  setCustomInput(e.target.value);
                  if (customError) setCustomError(null);
                }}
                placeholder="e.g. 1:2 or 21:9"
                aria-label="Custom aspect ratio"
                className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-ink-900 border text-xs font-mono text-ink-100 placeholder:text-ink-600 focus:outline-none transition-colors disabled:opacity-40 ${
                  customError
                    ? "border-red-500/70 focus:border-red-400"
                    : activePreset === "custom"
                      ? "border-accent-500/70 focus:border-accent-400"
                      : "border-ink-800 focus:border-accent-500"
                }`}
              />
              <button
                type="submit"
                disabled={disabled || !customInput.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-ink-800 hover:bg-accent-500 hover:text-white text-ink-200 border border-ink-700 hover:border-accent-400 transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
            </div>

            {customError && (
              <p role="alert" className="mt-1 text-[10px] text-red-400">
                {customError}
              </p>
            )}
          </form>

          {/* Toggle between Interactive Framing Overlay vs Isolated Cropped View */}
          <div className="mt-3 flex items-center justify-between gap-2 p-2.5 rounded-xl bg-ink-900/40 border border-ink-800/80">
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-3.5 h-3.5 text-ink-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-ink-200">
                  Preview Isolated Crop
                </div>
                <div className="text-[10px] text-ink-500">
                  Hide outer handles to inspect trimmed frame
                </div>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={previewCropped}
              disabled={disabled}
              onClick={() => onSetPreviewCropped(!previewCropped)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 ${
                previewCropped
                  ? "bg-accent-500 border-accent-400"
                  : "bg-ink-800 border-ink-700"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                  previewCropped
                    ? "translate-x-4 bg-ink-950"
                    : "translate-x-0.5 bg-ink-300"
                }`}
              />
            </button>
          </div>
        </section>

        {/* 2. Rotation (About Central Point) */}
        <section>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
              <RotateCw className="w-3.5 h-3.5 text-ink-400" />
              <span>Central Rotation</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(-90)}
                title="Rotate 90° counter-clockwise around center"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-medium text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>-90°</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(90)}
                title="Rotate 90° clockwise around center"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-medium text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCw className="w-3 h-3" />
                <span>+90°</span>
              </button>
            </div>
          </div>

          <TransformSlider
            label="Angle"
            value={crop.rotationDeg}
            min={-180}
            max={180}
            step={0.5}
            neutral={0}
            formatValue={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`}
            hint="Rotate image around its central pivot point"
            disabled={disabled}
            onChange={(val) => onChangeTransform("rotationDeg", val)}
            onReset={() => onChangeTransform("rotationDeg", 0)}
          />
        </section>

        {/* 3. Planar Translation (2D Image Plane X & Y) */}
        <section>
          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
            <Move className="w-3.5 h-3.5 text-ink-400" />
            <span>Planar Translation</span>
          </div>

          <div className="divide-y divide-ink-900/70">
            <TransformSlider
              label="Horizontal (X)"
              value={crop.translateX}
              min={-1}
              max={1}
              step={0.01}
              neutral={0}
              formatValue={(v) => {
                const pct = Math.round(v * 100);
                return `${pct > 0 ? "+" : ""}${pct}%`;
              }}
              hint="Translate image horizontally along the X axis"
              disabled={disabled}
              onChange={(val) => onChangeTransform("translateX", val)}
              onReset={() => onChangeTransform("translateX", 0)}
            />

            <TransformSlider
              label="Vertical (Y)"
              value={crop.translateY}
              min={-1}
              max={1}
              step={0.01}
              neutral={0}
              formatValue={(v) => {
                const pct = Math.round(v * 100);
                return `${pct > 0 ? "+" : ""}${pct}%`;
              }}
              hint="Translate image vertically along the Y axis"
              disabled={disabled}
              onChange={(val) => onChangeTransform("translateY", val)}
              onReset={() => onChangeTransform("translateY", 0)}
            />
          </div>
        </section>

        {/* 4. Zoom (Z-Axis Translation) */}
        <section>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
              <ZoomIn className="w-3.5 h-3.5 text-ink-400" />
              <span>Zoom (Z-Axis)</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled || crop.translateZ <= -1}
                onClick={() => stepZoomZ(-0.15)}
                title="Zoom out around center (-0.15 Z)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-medium text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3 h-3" />
                <span>Out</span>
              </button>
              <button
                type="button"
                disabled={disabled || Math.abs(crop.translateZ) < 1e-4}
                onClick={() => onChangeTransform("translateZ", 0)}
                title="Reset zoom to 1.00×"
                className="px-2 py-1 rounded-lg bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-mono text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                1.0×
              </button>
              <button
                type="button"
                disabled={disabled || crop.translateZ >= 1}
                onClick={() => stepZoomZ(0.15)}
                title="Zoom in around center (+0.15 Z)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-medium text-ink-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3 h-3" />
                <span>In</span>
              </button>
            </div>
          </div>

          <TransformSlider
            label="Zoom (Z)"
            value={crop.translateZ}
            min={-1}
            max={1}
            step={0.01}
            neutral={0}
            formatValue={(v) => `${Math.pow(2, v).toFixed(2)}×`}
            hint="Zoom in or out along the Z axis (0.50× to 2.00×)"
            disabled={disabled}
            onChange={(val) => onChangeTransform("translateZ", val)}
            onReset={() => onChangeTransform("translateZ", 0)}
          />
        </section>
      </div>
    </div>
  );
}
