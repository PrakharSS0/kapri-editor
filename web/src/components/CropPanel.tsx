import { useState } from "react";
import {
  Check,
  Crop,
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
          className="flex items-center gap-1.5 text-xs font-medium text-ink-200 group-hover:text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>{label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 bg-white inline-block" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`text-xs font-mono tabular-nums ${
              isModified ? "text-white font-medium" : "text-ink-400"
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
              className="p-0.5 rounded-xs hover:bg-ink-800 text-ink-400 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <div
          className="pointer-events-none absolute h-1 bg-white/85"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        <div
          className="pointer-events-none absolute w-px h-2.5 bg-ink-500"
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
          className="kapri-slider w-full disabled:opacity-40"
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
    const next = Math.min(
      1,
      Math.max(-1, Number((crop.translateZ + deltaZ).toFixed(2)))
    );
    onChangeTransform("translateZ", next);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3.5 border-b border-ink-800 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-mono tabular-nums text-ink-300">
          {croppedDimensions.width} × {croppedDimensions.height} px
        </span>
        <button
          type="button"
          disabled={disabled || !hasCropChanges}
          onClick={onResetCrop}
          className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-35"
        >
          Reset
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-4">
        <section>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Mode
            </h3>
            {isFreeShapeClosed && (
              <span className="font-mono tabular-nums text-[11px] text-ink-300">
                {freePoints.length} pts
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectCropTool("box")}
              className={`py-1.5 px-2 flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                cropTool === "box" ? "retro-btn-active font-semibold" : "retro-btn"
              }`}
            >
              <Crop className="w-3.5 h-3.5 shrink-0" />
              <span>Box Crop</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectCropTool("pen")}
              className={`py-1.5 px-2 flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                cropTool === "pen" ? "retro-btn-active font-semibold" : "retro-btn"
              }`}
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Pen Tool</span>
            </button>
          </div>

          {(cropTool === "pen" || freePoints.length > 0) && (
            <div className="mt-2.5 retro-card p-2.5 space-y-2.5">
              {freePoints.length === 0 ? (
                <p className="text-xs text-ink-400 leading-relaxed">
                  Click points on the image to trace a polygon, then click the
                  first point or press Enter.
                </p>
              ) : !isFreeShapeClosed ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-100 font-medium">
                      {freePoints.length}{" "}
                      {freePoints.length === 1 ? "point" : "points"}
                    </span>
                    <span className="text-[11px] text-ink-400">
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
                      className="retro-btn-primary flex-1 inline-flex items-center justify-center gap-1 py-1 px-2 text-xs font-semibold cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Close Shape</span>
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
                      className="retro-btn px-2 py-1 text-xs font-medium cursor-pointer disabled:opacity-40"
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
                      className="retro-btn p-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-100">
                    Shape closed ({freePoints.length} pts)
                  </span>
                  <div className="flex items-center gap-1">
                    {cropTool !== "pen" && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onSelectCropTool("pen")}
                        className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        onSelectCropTool("pen");
                        onChangeFreeCrop({ freeCropClosed: false });
                      }}
                      className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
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
                      className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-ink-800">
                <div className="text-[11px] font-medium text-ink-300 mb-1.5">
                  Region
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropMode: "inside" })
                    }
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      crop.freeCropMode === "inside"
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Keep Inside
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropMode: "outside" })
                    }
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      crop.freeCropMode === "outside"
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Keep Outside
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-ink-800">
                <div className="text-[11px] font-medium text-ink-300 mb-1.5">
                  Bounds
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropTrimBounds: true })
                    }
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      crop.freeCropTrimBounds
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Trim to Shape
                  </button>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeFreeCrop({ freeCropTrimBounds: false })
                    }
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      !crop.freeCropTrimBounds
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Mask Only
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Aspect Ratio
          </h3>

          <div className="grid grid-cols-4 gap-1.5">
            {CROP_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePresetClick(preset.id)}
                  className={`py-1.5 px-1 text-center text-xs font-medium cursor-pointer disabled:opacity-40 ${
                    isSelected ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                  title={`${preset.label} (${preset.sublabel})`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleApplyCustom} className="mt-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="kapri-custom-ratio"
                className="text-xs font-medium text-ink-300"
              >
                Custom Ratio
              </label>
              {activePreset === "custom" && customRatioLabel && (
                <span className="font-mono text-[11px] text-ink-200">
                  {customRatioLabel}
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
                className="retro-well flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono text-white placeholder:text-ink-600 focus:outline-none focus:border-ink-500 disabled:opacity-40"
              />
              <button
                type="submit"
                disabled={disabled || !customInput.trim()}
                className="retro-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
            </div>

            {customError && (
              <p role="alert" className="mt-1 text-[11px] text-red-400">
                {customError}
              </p>
            )}
          </form>

          <div className="mt-3 pt-2.5 border-t border-ink-800 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-200 truncate">
              Preview Isolated Crop
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={previewCropped}
              disabled={disabled}
              onClick={() => onSetPreviewCropped(!previewCropped)}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 shrink-0 ${
                previewCropped ? "retro-btn-active font-semibold" : "retro-btn"
              }`}
            >
              {previewCropped ? "On" : "Off"}
            </button>
          </div>
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Rotation
            </h3>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(-90)}
                title="Rotate 90° counter-clockwise"
                className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>-90°</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(90)}
                title="Rotate 90° clockwise"
                className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono cursor-pointer disabled:opacity-40"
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
            hint="Rotate image around center"
            disabled={disabled}
            onChange={(val) => onChangeTransform("rotationDeg", val)}
            onReset={() => onChangeTransform("rotationDeg", 0)}
          />
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Position
          </h3>

          <div>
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
              hint="Translate image horizontally"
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
              hint="Translate image vertically"
              disabled={disabled}
              onChange={(val) => onChangeTransform("translateY", val)}
              onReset={() => onChangeTransform("translateY", 0)}
            />
          </div>
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Zoom
            </h3>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled || crop.translateZ <= -1}
                onClick={() => stepZoomZ(-0.15)}
                title="Zoom out"
                className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3 h-3" />
                <span>Out</span>
              </button>
              <button
                type="button"
                disabled={disabled || Math.abs(crop.translateZ) < 1e-4}
                onClick={() => onChangeTransform("translateZ", 0)}
                title="Reset zoom to 1.00×"
                className="retro-btn px-2 py-0.5 text-[11px] font-mono cursor-pointer disabled:opacity-40"
              >
                1.0×
              </button>
              <button
                type="button"
                disabled={disabled || crop.translateZ >= 1}
                onClick={() => stepZoomZ(0.15)}
                title="Zoom in"
                className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3 h-3" />
                <span>In</span>
              </button>
            </div>
          </div>

          <TransformSlider
            label="Scale"
            value={crop.translateZ}
            min={-1}
            max={1}
            step={0.01}
            neutral={0}
            formatValue={(v) => `${Math.pow(2, v).toFixed(2)}×`}
            hint="Zoom in or out (0.50× to 2.00×)"
            disabled={disabled}
            onChange={(val) => onChangeTransform("translateZ", val)}
            onReset={() => onChangeTransform("translateZ", 0)}
          />
        </section>
      </div>
    </div>
  );
}
